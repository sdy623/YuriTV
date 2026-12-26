"""Windows Yuri TV adapter: paired receiver, channel catalogue, and selected-service TS playback."""
import os
import ipaddress
import json
import queue
import shutil
import socket
import subprocess
import struct
import sys
import threading
from contextlib import ExitStack, contextmanager, suppress
from pathlib import Path
from tempfile import TemporaryFile
from time import monotonic

ROOT = Path(__file__).resolve().parent
_VENDOR = ROOT / "_receiver"
_PACKAGED = True
_BASE = ROOT
CONFIG = json.loads((_BASE / "launcher.json").read_text(encoding="utf-8-sig"))
_INSTALLED = _PACKAGED and CONFIG.get("installed") == 1
if _INSTALLED:
    data = Path(os.environ["LOCALAPPDATA"]) / "LibreYuriTV" / "Studio"
    runtime = ROOT.parent / "Runtime"
    CONFIG = dict(library=str(data / "Receiver"), state=str(data / "Receiver"),
                  legacy_pairing=str(data / "yuri-host.txt"), cas=str(runtime / "B25/b25.exe"),
                  ffmpeg=str(runtime / "FFmpeg/ffmpeg.exe"))
    # Existing R5 users can keep their recordings, timers and EPG in place.
    # The installer only records a local data directory, never executable paths.
    old = data / "receiver-directory.txt"
    if old.is_file():
        previous = Path(old.read_text(encoding="utf-8-sig").strip())
        if previous.is_absolute() and previous.is_dir() and previous.name == ".receiver":
            CONFIG["state"] = str(previous)
STATE = Path(CONFIG["state"])
sys.path.insert(0, str(_VENDOR))
from collections import Counter
from receiver_ground import is_nhk
from receiver_status import ready_status, wait_for_drain
from yurituner.client import Tuner


class ConnectionIssue(Exception):
    """Only fixed local messages can reach the receiver panel."""
    messages = {
        "pairing": "Yuri TV can't read the receiver pairing for this Windows account.",
        "openssh": "Windows OpenSSH Client is missing. Install it in Windows Optional Features.",
        "relay": "Yuri TV couldn't start the local connection helper. Check the app folder.",
        "status": "No valid status from the paired receiver. Check its power and network connection.",
        "list": "The receiver answered, but Yuri TV couldn't read its channel list.",
        "library": "Yuri TV couldn't load the saved channel list on this PC.",
    }

    def __init__(self, stage):
        super().__init__(self.messages[stage])
        self.stage = stage


@contextmanager
def checking(stage):
    try:
        yield
    except ConnectionIssue:
        raise
    except (OSError, ValueError, KeyError, TypeError, RuntimeError, queue.Empty, subprocess.SubprocessError) as exc:
        raise ConnectionIssue(stage) from exc


def paired_host():
    library = Path(CONFIG["library"])
    file = library / "yuri-host.txt"
    if not file.is_file():
        file = Path(CONFIG["legacy_pairing"]) if _PACKAGED else _BASE / "last-paired-host.txt"
    if _INSTALLED and not file.is_file():
        saved = list(STATE.glob("channels-*.json"))
        if len(saved) == 1:
            candidate = saved[0].stem.removeprefix("channels-")
            with suppress(ValueError):
                return str(ipaddress.IPv4Address(candidate))
        return "libresdr-yuri.local"
    host = file.read_text(encoding="utf-8-sig").strip()
    return host if host == "libresdr-yuri.local" else str(ipaddress.IPv4Address(host))


@contextmanager
def relay(host):
    # The installed app runs the linked relay directly. Source-only and
    # standalone Python packages keep their existing PowerShell entry.
    app = ROOT.parent / "Yuri TV.exe"
    cmd = ([str(app), "--receiver-relay", host] if _PACKAGED and app.is_file() else
           ["pwsh.exe", "-NoProfile", "-File", str(ROOT / "receiver-relay.ps1"), "-Address", host])
    with subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          creationflags=subprocess.CREATE_NO_WINDOW) as proc:
        port = queue.Queue()
        threading.Thread(target=lambda: port.put(proc.stdout.readline()), daemon=True).start()
        try:
            line = port.get(timeout=16).strip()
            if line in (b"pairing", b"openssh"):
                raise ConnectionIssue(line.decode("ascii"))
            if not line.isdigit() or not 1024 <= int(line) <= 65535:
                raise ConnectionIssue("relay")
            yield int(line)
        finally:
            proc.stdin.close()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.terminate()
                raise


def dual(status):
    return "ISDB-T" in status.get("standards", []) and status.get("t_transport") == "TS188"


def checked_status(s):
    if (s.get("project"), s.get("version"), s.get("backend")) != ("LibreYuriTuner", 1, "b2"):
        raise ValueError("Unrecognized receiver")
    return s


def check(tuner):
    return checked_status(tuner.request("STATUS", 11))


def ready(s):
    return ready_status(s) and not s.get("scanning") and s.get("stream", {}).get("connected") is False


def eligible(rows, band, *, allow_nhk=False):
    """Keep the ONID/SID contract of the existing Mirakurun bridge."""
    valid = {}
    for row in rows:
        if not isinstance(row, dict) or row.get("enabled", True) is not True:
            continue
        name = row.get("name")
        if (not isinstance(name, str) or not 0 < len(name.strip()) <= 160 or
                any(ord(c) < 32 for c in name) or
                any(type(row.get(k)) is not int or not 1 <= row[k] <= 65535 for k in ("onid", "tsid", "sid")) or
                type(row.get("if_hz")) is not int or not 70_000_000 <= row["if_hz"] <= 6_000_000_000):
            continue
        if band == "BS":
            if row["onid"] != 4 or row.get("standard", "ISDB-S") != "ISDB-S":
                continue
            # The two BS-15 NHK DATA entries can arrive with only SID
            # placeholders. They aren't TV channels, even without SDT names.
            if 700 <= row["sid"] < 710 or (row["tsid"] == 0x40F1 and row["sid"] not in (101,102,103)):
                continue
        elif (row.get("standard") != "ISDB-T" or row["onid"] == 4 or
              # TR-B14 service category bits, not the three subchannel bits.
              # rf-v1 may enumerate PAT programmes without any SDT type.
              row["sid"] & 0x0180 or row.get("service_type") not in (None, 1)):
            continue
        if is_nhk(row) and not allow_nhk:
            continue
        key = tuple(row[k] for k in ("onid", "tsid", "sid", "if_hz"))
        item = dict(zip(("onid", "tsid", "sid", "if_hz"), key))
        item.update(band=band, name=name.strip(), standard="ISDB-S" if band == "BS" else "ISDB-T")
        if type(row.get("remote_no")) is int and 1 <= row["remote_no"] <= 12:
            item["remote_no"] = row["remote_no"]
        if type(row.get("service_type")) is int and 1 <= row["service_type"] <= 255:
            item["service_type"] = row["service_type"]
        valid.setdefault(key, item)
    counts = Counter((r["onid"], r["sid"]) for r in valid.values())
    return [r for r in valid.values() if counts[r["onid"], r["sid"]] == 1]


def terrestrial_history(*, allow_nhk=False):
    if not CONFIG.get("terrestrial"):
        return []
    source = Path(CONFIG["terrestrial"])
    if not source.is_file():
        return []
    return eligible([r for r in json.loads(source.read_bytes()) if r.get("source") == "historical_t"],
                    "Terrestrial", allow_nhk=allow_nhk)


def read_device(host):
    # STATUS and LIST do not reserve the tuner. Never infer a scan from LIST:
    # it is only the daemon's most recently published catalogue.
    with checking("relay"), relay(host) as port:
        with checking("status"), Tuner(port) as tuner:
            status = check(tuner)
            with checking("list"):
                listed = tuner.request("LIST", 6)["channels"]
                if not isinstance(listed, list):
                    raise ValueError("Incomplete LIST")
    status["identity"] = {k: status.get(k) for k in ("project", "backend", "version", "daemon")}
    return status, listed


def discover(host, *, snapshot=None, allow_nhk=False):
    # Re-filter the last STATUS/LIST locally when preferences change.
    status, listed = snapshot if snapshot is not None else read_device(host)
    with checking("library"):
        # The receiver merges its persisted, host-scoped catalogue in load_channels.
        sat = eligible(listed, "BS", allow_nhk=allow_nhk)
        ground = terrestrial_history(allow_nhk=allow_nhk) if dual(status) else []
    return status, sat, ground, len(listed)


CHUNK = 64 * 1024
MPEGTS_BATCH = 188 * 128
# Only a blocked write to the local reader before any output, never time
# waiting for tuning, transport, programme tables or the first picture.
READER_WRITE_LIMIT = 2.5
READER_MESSAGES = {
    "unresponsive": "Windows couldn't get a response from the card reader. Reconnect the USB reader and try again.",
    "decoder_stalled": "The local decoder stopped responding before the first picture. Check the card reader and try again.",
}


def check_reader():
    """Check presence on the previously verified receiver, without opening cards."""
    import ctypes as ct, ctypes.wintypes as wt, re
    class State(ct.Structure):
        _fields_ = [("reader", wt.LPCWSTR), ("user", wt.LPVOID),
                    ("current", wt.DWORD), ("event", wt.DWORD),
                    ("size", wt.DWORD), ("atr", wt.BYTE * 36)]

    pcsc = ct.WinDLL("winscard")
    ctx = wt.HANDLE()

    def require(rc):
        if rc:
            raise RuntimeError(f"PC/SC failed: 0x{rc & 0xffffffff:08x}")

    require(pcsc.SCardEstablishContext(0, None, None, ct.byref(ctx)))
    try:
        names, size = ct.create_unicode_buffer(4096), wt.DWORD(4096)
        rc = pcsc.SCardListReadersW(ctx, None, names, ct.byref(size))
        if rc & 0xffffffff == 0x8010002e:  # SCARD_E_NO_READERS_AVAILABLE
            return {"reader": False, "present": False}
        require(rc)
        readers = [name for name in names[:size.value].split("\0")
                   if re.search("M-5[02]0U", name, re.I)]
        if len(readers)>1:
            raise RuntimeError("Ambiguous reader")
        if not readers:
            return {"reader": False, "present": False}
        state = State(reader=readers[0])
        require(pcsc.SCardGetStatusChangeW(ctx, 0, ct.byref(state), 1))
        if state.event & 0x0c:
            raise RuntimeError("Reader unavailable")
        return {"reader": True, "present": bool(state.event & 0x20)}
    finally:
        pcsc.SCardReleaseContext(ctx)


def reader_access(timeout=1.8):
    """Error path only. Windows ListReaders can block indefinitely even
    when GetStatusChange has a zero timeout. Isolate that RPC from Yuri TV.
    """
    try:
        result = subprocess.run(
            [sys.executable, "-B", str(Path(__file__).resolve()), "--reader-presence"],
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), timeout=timeout)
    except subprocess.TimeoutExpired as exc:
        return "unresponsive" if (exc.stdout or b"").strip() == b"checking" else "unknown"
    except OSError:
        return "unknown"
    lines = result.stdout.splitlines()
    if not result.returncode and len(lines) == 2 and lines[0] == b"checking" and lines[1] in (b"missing", b"empty", b"present"):
        return lines[1].decode("ascii")
    return "unknown"


class ReaderFailure(RuntimeError):
    pass


class ReaderStartupStall(ReaderFailure):
    """No output while the local decoder's input pipe is blocked."""


class ScrambledVideo(RuntimeError):
    pass


class AVTransport:
    """Pass only the chosen audio/video packets, never the full multiplex.

    Reuse the receiver's CRC-checked tables. Rebuild minimal PSI without CA,
    private data or other programmes. A short prefix retains the first GOP.
    """
    def __init__(self, sid):
        from receiver_bml import library
        self.psi = library("psi")
        self.tables = self.psi.Tables()
        self.sid = sid
        self.cc = 0
        self.video_pid = self.encrypted_since = None
        self.encrypted = 0
        self.prefix = []
        self.partial = b""
        self.selection = None

    def feed(self, chunk):
        t, sid = self.tables, self.sid
        buf = self.partial + chunk
        end = len(buf) // 188 * 188
        self.partial = buf[end:]
        packets = []
        for at in range(0, end, 188):
            if buf[at] != 71:
                raise ValueError("Misaligned descrambler output")
            if buf[at+1] & 128:
                continue
            pid = ((buf[at+1] & 31) << 8) | buf[at+2]
            flags = buf[at+3]
            if self.selection and pid == self.video_pid and flags & 16:
                if flags & 128:
                    now = monotonic()
                    if not self.encrypted:
                        self.encrypted_since = now
                    self.encrypted += 1
                    if self.encrypted >= 48 and now-self.encrypted_since >= 2:
                        raise ScrambledVideo("Selected video remains scrambled")
                else:
                    self.encrypted = 0
            if flags & 192:
                continue
            if pid == 0 or pid == t.programs.get(sid):
                t.feed(buf[at:at+188])
                pmt = t.pmts.get(sid)
                if not pmt:
                    self.selection = None
                    continue
                if self.selection and self.selection[0] is pmt:
                    continue
                streams = pmt["streams"]
                def first(types):
                    return next(((s["stream_type"], s["pid"]) for s in streams
                                 if s["stream_type"] in types and 32 <= s["pid"] < 8191), None)
                video, audio = first((1, 2, 27, 36)), first((15,))
                tracks = [s["pid"] for s in streams if s["stream_type"]==15 and 32<=s["pid"]<8191]
                if tracks:
                    audio = (15,tracks[getattr(self,'audio_index',0)%len(tracks)])
                if not video:
                    self.selection = None
                    continue
                av = [video] + ([audio] if audio else [])
                pids = {pid for _, pid in av}
                if pids & set(t.programs.values()) or pids & set(pmt["ca_pids"]):
                    raise ValueError("Ambiguous A/V PID")
                if self.video_pid != video[1]:
                    self.video_pid, self.encrypted = video[1], 0
                self.selection = pmt, pids
                pmt_pid = t.programs[sid]
                pat = struct.pack(">HH", sid, 0xe000 | pmt_pid)
                body = struct.pack(">HH", 0xe000 | video[1], 0xf000) + b"".join(
                    struct.pack(">BHH", typ, 0xe000 | ep, 0xf000) for typ, ep in av)
                for table, ext, version, output_pid, payload in (
                        (0, t.tsid, t.pat_version, 0, pat), (2, sid, pmt["version"], pmt_pid, body)):
                    section = self.psi.section(table, ext, version, payload)
                    packets.append(self.psi.packetize(output_pid, section, self.cc)[0])
                self.cc = (self.cc + 1) % 16
                packets.extend(data for old, data in self.prefix if old in pids)
                self.prefix.clear()
            elif self.selection:
                if pid in self.selection[1]:
                    packets.append(buf[at:at+188])
            elif pid != 8191 and len(self.prefix) < 4096:
                self.prefix.append((pid, buf[at:at+188]))
        return b"".join(packets)


def _kill(proc):
    if proc.poll() is None:
        with suppress(ProcessLookupError):
            proc.kill()
    proc.wait(timeout=4)


def _abort_data(data):
    with suppress(OSError):
        data.shutdown(socket.SHUT_RDWR)


def _pipe(data, stream, cas, sid, output, stop, feed_si=None, feed_clear=None, report=None, *, selector=None):
    """Transfer one service. Only the data socket and child processes are interruptible."""
    closing = threading.Event()
    media = queue.Queue(maxsize=4)
    errors = queue.SimpleQueue()
    pending_write = None
    got_output = threading.Event()
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    with ExitStack() as stack:
        # Local temporary logs prevent a chatty decoder from blocking the data path.
        error_log = stack.enter_context(TemporaryFile(mode="w+b"))
        descrambler = stack.enter_context(subprocess.Popen(
            cas, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=error_log,
            bufsize=0, creationflags=flags))
        stack.callback(_kill, descrambler)
        selected = selector or AVTransport(sid)

        # Publish only high-water marks; never take the UI lock on every
        # packet. Scope measurements to one view even on a shared T transport.
        def measure():
            peaks = {}
            owner = None
            def sample(name, since):
                nonlocal owner
                view = getattr(selected, "view", selected)
                if owner is not view:
                    owner = view
                    peaks.clear()
                    return
                ms = round((monotonic()-since)*1000)
                if report and ms > peaks.get(name, -1):
                    peaks[name] = ms
                    report(None, supply={name:ms})
            return sample

        def feed():
            nonlocal pending_write
            first = True
            note = measure()
            try:
                while not closing.is_set():
                    before = monotonic()
                    chunk = stream.read(MPEGTS_BATCH)
                    note("maxInputMs",before)
                    if not chunk:
                        return
                    if len(chunk) % 188:
                        raise EOFError("Truncated receiver transport packet")
                    if first and report:
                        report(None, milestone="transportMs")
                        first = False
                    before = monotonic()
                    if feed_si:
                        feed_si(chunk)
                    remaining = memoryview(chunk)
                    while remaining and not closing.is_set():
                        if not got_output.is_set():
                            pending_write = monotonic()
                        written = descrambler.stdin.write(remaining)
                        pending_write = None
                        if not written:
                            raise BrokenPipeError("Descrambler stopped accepting transport")
                        remaining = remaining[written:]
                    note("maxFeedMs",before)
            except (OSError, EOFError) as exc:
                errors.put(exc)
            finally:
                with suppress(OSError):
                    descrambler.stdin.close()

        def tell(item):
            while not closing.is_set():
                try:
                    media.put(item, timeout=.2)
                    return
                except queue.Full:
                    pass

        def receive():
            try:
                first = True
                note = measure()
                while not closing.is_set():
                    before = monotonic()
                    chunk = descrambler.stdout.read(CHUNK)
                    if chunk and first:
                        got_output.set()
                    note("maxClearMs",before)
                    if not chunk:
                        break
                    before = monotonic()
                    if first and report:
                        report(None, milestone="clearMs")
                        first = False
                    if feed_clear:
                        feed_clear(chunk)
                    av = selected.feed(chunk)
                    note("maxSelectMs",before)
                    if av:
                        tell(av)
            except (OSError, ValueError, ScrambledVideo) as exc:
                errors.put(exc)
            finally:
                tell(None)

        workers = [threading.Thread(target=feed, daemon=True),
                   threading.Thread(target=receive, daemon=True)]
        for worker in workers:
            worker.start()
        sent = False
        expiry = monotonic() + 25
        try:
            while not stop.is_set():
                try:
                    chunk = media.get(timeout=.015 if sent else .05)
                except queue.Empty:
                    since = pending_write
                    if (since is not None and not got_output.is_set() and
                            monotonic() - since >= READER_WRITE_LIMIT and not stop.is_set()):
                        raise ReaderStartupStall("Local reader did not consume the first transport blocks.")
                    if monotonic() >= expiry:
                        raise TimeoutError("Waiting for selected audio/video packets timed out.")
                    continue
                if chunk is None:
                    failure = errors.get_nowait() if not errors.empty() else None
                    if isinstance(failure, ScrambledVideo):
                        raise failure
                    if failure or descrambler.wait(timeout=4) or not sent:
                        error_log.seek(0, 2)
                        error_log.seek(max(0, error_log.tell() - 1200))
                        detail = error_log.read().decode("utf-8", errors="replace").strip()
                        if any(label in detail.lower() for label in ("scard", "pc/sc", "card reader", "b_cas_card", "b-cas card")):
                            raise ReaderFailure("Check the local viewing card")
                        raise RuntimeError(f"Could not decode the selected broadcast service: {detail}")
                    return
                output(chunk)
                sent = True
                expiry = monotonic() + 15
        finally:
            closing.set()
            _abort_data(data)
            # End the pipe consumers before joining an ingest thread that may
            # be blocked in WriteFile. ExitStack also covers partial launch.
            _kill(descrambler)
            for worker in workers:
                worker.join(timeout=5)
                if worker.is_alive():
                    raise RuntimeError("Could not stop a broadcast pipe worker.")


class LiveReadback:
    """One read-only monitor socket, ready for the next STREAM between samples."""

    def __init__(self, lease, row, session, report):
        self.lease, self.row, self.session, self.report = lease, row, session, report
        self.done = threading.Event()
        self.lock = threading.Lock()
        self.ready = None
        self.reading = None
        threading.Thread(target=self.run, daemon=True).start()

    def handoff(self):
        with self.lock:
            self.done.set()
            ready, self.ready = self.ready, None
            if self.reading is not None:
                # The monitor still owns this socket and will close it.
                # Never wait for diagnostics or reuse a socket with a pending reply.
                _abort_data(self.reading.sock)
            return ready

    def run(self):
        while not self.done.is_set():
            peer, last = None, None
            try:
                with self.lock:
                    if self.done.is_set():
                        return
                    if self.ready is not None:
                        peer, last = self.ready
                        self.ready = None
                        self.reading = peer
                if peer is None:
                    peer = Tuner(self.lease.port)
                    with self.lock:
                        if self.done.is_set():
                            return
                        self.reading = peer
                    status = dict(check(peer), observe="waiting" if self.lease.observes else "unsupported")
                elif self.lease.observes:
                    try:
                        status = dict(checked_status(peer.request("OBSERVE", .35)), observe="available")
                    except RuntimeError as exc:
                        if str(exc) not in ("invalid_command", "unsupported_command"):
                            raise
                        self.lease.observes = False
                        # The original STATUS validated this idle connection.
                        # Do not stamp the previous reception as a new sample.
                        status = None
                else:
                    status = dict(checked_status(peer.request("STATUS", .35)), observe="unsupported")
                with self.lock:
                    if self.done.is_set():
                        return
                    self.ready = (peer, status or last)
                    self.reading = peer = None
                if status and status.get("session") == self.session and (
                        status.get("tsid"), status.get("sid")) == (self.row["tsid"], self.row["sid"]):
                    self.report(status)
            except (OSError, ValueError, RuntimeError, KeyError, TypeError):
                pass  # Telemetry failure never interrupts the current picture.
            finally:
                if peer is not None:
                    with self.lock:
                        self.reading = None
                    peer.__exit__(None, None, None)
            self.done.wait(1)


class TerrestrialMux:
    """One TS188 acquisition per owner and RF. Never forward the entire TS to HTTP."""
    def __init__(self, lease, row, cas):
        self.lease, self.row, self.cas = lease, row, cas
        self.stop = threading.Event()
        self.worker = threading.Thread(target=self.run, daemon=True, name="studio-terrestrial")
        self.view = self.error = None
        self.last = self.offset = 0
        self.verified = set()

    def reusable(self, row, cas):
        return (self.worker.is_alive() and not self.stop.is_set() and self.cas == cas
                and all(row[k] == self.row[k] for k in ("band","onid","tsid","if_hz"))
                and monotonic()-self.last < .5 and row["sid"] in self.verified)

    def report(self, status, **fields):
        view = self.view
        if view and view.report:
            if status and view.local:
                # RF counters belong to this transport. Do not show the
                # original tune as a new PS switch or relabel the board SID.
                status = dict(status, switch=None)
            view.report(status, **fields)

    def si(self, chunk):
        view = self.view
        if view and view.si:
            view.si(chunk)

    def feed(self, chunk):
        # CAS reads need not be multiples of 188. Start the next selector at
        # the first whole packet, then require fresh PAT and PMT for that SID.
        view = self.view
        skip = (-self.offset) % 188
        self.offset += len(chunk)
        if not view:
            return
        if not view.started:
            chunk = chunk[skip:]
            if not chunk:
                return
            view.started = True
            if view.local and view.report:
                view.report(None, milestone="clearMs")
        if view.clear:
            view.clear(chunk)
        av = view.feed(chunk)
        tables = view.tables
        if tables.tsid is not None and tables.tsid != self.row["tsid"]:
            raise ValueError("Terrestrial multiplex changed")
        if av:
            self.last = monotonic()
            self.verified = set(tables.programs)
            return view, av

    def deliver(self, item):
        view, av = item
        while self.view is view and not self.stop.is_set():
            try:
                view.queue.put(av, timeout=.02)
                return
            except queue.Full:
                pass

    def run(self):
        try:
            self.lease._play(self.row, self.deliver, self.stop, self.cas, self.si, None,
                             self.report if self.monitor else None, selector=self)
        except Exception as exc:
            self.error = exc

    def watch(self, row, output, stop, si, clear, report):
        view = AVTransport(row["sid"])
        view.si, view.clear, view.report = si, clear, report
        view.queue = queue.Queue(maxsize=4)
        view.started = False
        view.local = self.worker.ident is not None
        self.view = view
        try:
            if not view.local:
                self.monitor = report is not None
                self.worker.start()
            elif report:
                report(None, localMux=True, carrierSid=self.row["sid"], warmStream=True)
            deadline = monotonic()+25
            while not stop.is_set():
                try:
                    chunk = view.queue.get(timeout=.015)
                except queue.Empty:
                    if not self.worker.is_alive():
                        if self.error:
                            raise self.error
                        return
                    if monotonic() >= deadline:
                        raise TimeoutError("No video for this terrestrial service.")
                    continue
                output(chunk)
                deadline = monotonic()+15
        finally:
            self.view = None

    def close(self):
        self.stop.set()
        if self.worker.ident is not None:
            self.worker.join()  # TUNE/STREAM and decoder teardown have their own deadlines
        if self.error and self.lease.uncertain:
            raise self.error


class LiveSession:
    """One owner socket from explicit Watch until Stop. STREAM sockets are disposable."""

    def __init__(self, port):
        self.port = port
        self.active = self.uncertain = False
        self.spare = None
        self.mux = None
        self.observes = True

    def __enter__(self):
        self.control = Tuner(self.port)
        try:
            self.status = check(self.control)
            if not ready(self.status):
                raise RuntimeError("Receiver is busy. Close the other viewer first.")
        except BaseException:
            self.control.__exit__(*sys.exc_info())
            raise
        return self

    def discard_spare(self):
        if self.spare:
            self.spare[0].__exit__(None, None, None)
            self.spare = None

    def __exit__(self, kind, exc, tb):
        try:
            try:
                if self.mux:
                    self.mux.close()
                self.discard_spare()
                # Only the owner sends STOP, and only after an acknowledged tune.
                if self.active and not self.uncertain:
                    self.uncertain = True
                    self.control.request("STOP", 35)
                    wait_for_drain(self.control)
                    self.uncertain = False
            finally:
                self.control.__exit__(kind, exc, tb)
        finally:
            if self.uncertain:
                with Tuner(self.port) as observer:
                    wait_for_drain(observer)

    def play(self, row, output, stop, cas, feed_si=None, feed_clear=None, report=None):
        if self.mux and not self.mux.reusable(row, cas):
            self.mux.close()
            self.mux = None
        if row["band"] == "Terrestrial":
            if not self.mux:
                self.mux = TerrestrialMux(self, row, cas)
            return self.mux.watch(row, output, stop, feed_si, feed_clear, report)
        return self._play(row, output, stop, cas, feed_si, feed_clear, report)

    def _play(self, row, output, stop, cas, feed_si, feed_clear, report, *, selector=None):
        hz, tsid, sid = (row[k] for k in ("if_hz", "tsid", "sid"))
        ground = row["band"] == "Terrestrial"
        if ground and not dual(self.status):
            raise RuntimeError("Terrestrial TS188 is not available from this receiver.")
        tune = f"TUNE T {hz} {tsid} {sid} TS188" if ground else f"TUNE {hz} {tsid} {sid}"
        hot, self.spare = self.spare, None
        with (hot[0] if hot else Tuner(self.port)) as data:
            ack = hot[1] if hot else check(data)
            if ground and not dual(ack):
                raise RuntimeError("Data connection does not support terrestrial TS188.")
            if stop.is_set():
                return
            self.uncertain = True
            if report:
                report(None, milestone="tuneStartMs", warmStream=bool(hot))
            start = monotonic()
            try:
                result = self.control.request(tune, 35)
            except RuntimeError:
                self.uncertain = self.active  # lost previous ownership? close and observe
                raise
            session = result.get("session")
            if type(session) is not int or not 1 <= session <= 0xFFFFFFFF:
                raise RuntimeError("Receiver did not return a confirmed session.")
            self.uncertain, self.active = False, True
            actual = tuple(result.get(k) for k in ("rf_hz" if ground else "if_hz", "tsid", "sid"))
            if (actual != (hz, tsid, sid) or result.get("locked") is False
                    or (result.get("onid") is not None and result["onid"] != row["onid"])
                    or (ground and (result.get("standard"), result.get("transport")) != ("ISDB-T", "TS188"))):
                raise RuntimeError("The receiver returned a different channel.")
            if stop.is_set():
                return
            tuned = monotonic()
            data.request(f"STREAM {session}", 11)
            monitor = None
            if report:
                report(None, tuneMs=round(1000*(tuned-start)), streamMs=round(1000*(monotonic()-tuned)))
                monitor = LiveReadback(self, row, session, report)
            try:
                _pipe(data.sock, data.reader, cas, row["sid"], output, stop, feed_si, feed_clear, report,
                      selector=selector)
            finally:
                _abort_data(data.sock)
                if monitor:
                    self.spare = monitor.handoff()


def _stream_owned(port, row, output, stop, cas):
    with LiveSession(port) as lease:
        lease.play(row, output, stop, cas)


def ffmpeg_path():
    saved = CONFIG.get("ffmpeg") if _PACKAGED else None
    if saved and Path(saved).is_absolute() and Path(saved).is_file():
        return saved
    return None


def reader_command():
    b25 = CONFIG["cas"]
    if not Path(b25).is_file():
        raise OSError("Local broadcast descrambler is missing.")
    return [b25, "-r", "4", "-s", "0", "-m", "0", "-p", "0", "-v", "0", "-", "-"]


def stream_live(port, selected, output, stop, *, lease=None, allow_nhk=False, **feeds):
    """Send selected TS188 audio/video to the authorized Yuri TV HTTP stream until closed."""
    if stop.is_set():
        return
    band = selected.get("band")
    selected_rows = eligible([selected], band, allow_nhk=allow_nhk) if band in ("BS", "Terrestrial") else []
    if not selected_rows:
        raise ValueError("Channel is not eligible for this receiver.")
    row = selected_rows[0]
    cas = reader_command()
    if lease is None:
        return _stream_owned(port, row, output, stop, cas)
    lease.play(row, output, stop, cas, **feeds)


if __name__ == "__main__" and sys.argv[1:] == ["--reader-presence"]:
    print("checking", flush=True)
    state = check_reader()
    print("present" if state["present"] else "empty" if state["reader"] else "missing")
