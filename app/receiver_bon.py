"""Local Windows TV tuners. No driver is loaded by discovery or by the web server."""
from collections import deque
import csv
import ctypes
import hashlib
import json
import math
from pathlib import Path
import queue
import re
import struct
import subprocess
import threading
from time import monotonic
import unicodedata

import receiver_ground as ground
import receiver_link as link
import receiver_scan as scan
import receiver_bda as bda

BANDS = ("Terrestrial", "BS")
RUNTIME = link.ROOT.parent / "Runtime" if link._PACKAGED else link.ROOT / "windows/bin/BonDriver"
INVALID = "Choose a trusted local BonDriver DLL for Windows x86 or x64."
CHANGED = "The driver is missing or has changed. Select it again."
NO_TS = "No matching TV service. Check the antenna or scan this driver again."
FAILED = "The tuner driver stopped responding. Check the device and driver."


class DriverError(scan.ScanError):
    def __init__(self, message=FAILED):
        super().__init__(message, code="driver_error")


def identify(path):
    # Selection is a private native file-dialog result, never a URL or web field.
    if (not isinstance(path, str) or not re.fullmatch(r"[A-Za-z]:[\\/][^:]*", path)
            or not re.fullmatch(r"BonDriver[^\\/]*\.dll", Path(path).name, re.I)):
        raise DriverError(INVALID)
    p = Path(path)
    if ctypes.windll.kernel32.GetDriveTypeW(p.anchor) != 3:
        raise DriverError(INVALID)
    try:
        if any(q.is_symlink() or q.is_junction() for q in (p, *p.parents)) or not 64 <= p.stat().st_size <= 128 << 20:
            raise DriverError(INVALID)
        with p.open("rb") as f:
            if f.read(2) != b"MZ":
                raise DriverError(INVALID)
            f.seek(60)
            f.seek(int.from_bytes(f.read(4), "little"))
            pe = f.read(24)
            if len(pe) != 24 or pe[:4] != b"PE\0\0" or not pe[23] & 0x20:
                raise DriverError(INVALID)
            arch = {0x14c: "x86", 0x8664: "x64"}.get(int.from_bytes(pe[4:6], "little"))
            if not arch:
                raise DriverError(INVALID)
            f.seek(0)
            return dict(path=str(p), arch=arch, digest=hashlib.file_digest(f, "sha256").hexdigest())
    except OSError as exc:
        raise DriverError(CHANGED) from exc


def channel(band, name, space, index, remote, typ, sid, onid, tsid):
    # Tuning space/index are opaque. Never invent a centre frequency, nor
    # turn a BS index into a service number or a terrestrial index into UHF.
    if (not isinstance(name, str) or not 0 < len(name.strip()) <= 160 or any(ord(c) < 32 for c in name)
            or any(type(x) is not int for x in (space, index, remote, typ, sid, onid, tsid))
            or not (0 <= space < 64 and 0 <= index < 4096 and typ in (0, 1)
                    and all(0 < x < 65536 for x in (sid, tsid, onid)))):
        return
    if band == "BS":
        if onid != 4 or 700 <= sid < 710 or tsid == 0x40f1 and sid not in (101, 102, 103):
            return
    elif band != "Terrestrial" or not 0x7880 <= onid <= 0x7fef or sid & 0x180:
        return
    row = dict(band=band, name=name.strip(), onid=onid, tsid=tsid, sid=sid, if_hz=None,
               standard="ISDB-S" if band == "BS" else "ISDB-T", space=space, channel=index, service_type=typ)
    if 1 <= remote <= 12:
        row["remote_no"] = remote
        if band == "Terrestrial":
            row["number"] = f"{remote:02}{1 + (sid & 7)}"
    return row


def _key(row):
    return row["onid"], row["tsid"], row["sid"]


def read_ch2(path, band):
    """TVTest .ch2 (not .ch or ChSet4). Only enabled, fully identified TV services."""
    if not path.exists():
        return []
    if path.is_symlink() or path.stat().st_size > 2 << 20:
        raise DriverError("Invalid TVTest channel list.")
    data = path.read_bytes()
    for codec in ("utf-8-sig", "utf-16", "cp932") if data.startswith((b'\xff\xfe', b'\xfe\xff')) else ("utf-8-sig", "cp932"):
        try:
            text = data.decode(codec)
            break
        except UnicodeError:
            continue
    else:
        raise DriverError("Invalid TVTest channel list.")
    result = {}
    for line in text.splitlines():
        if not line.strip() or line.lstrip().startswith(";") or len(line) > 2048:
            continue
        try:
            fields = next(csv.reader([line], skipinitialspace=True, strict=True))
            if len(fields) not in (8, 9) or len(fields) == 9 and fields[8].strip() != "1":
                continue
            if not fields[1].strip() or not fields[2].strip():
                continue
            row = channel(band, fields[0], *(int(n.strip() or "0") for n in fields[1:8]))
            if row:
                result.setdefault(_key(row), row)
        except (ValueError, csv.Error):
            continue
    return list(result.values())


def profile(path, band):
    """Inspect only the sidecars of the explicitly chosen local DLL, without loading it."""
    path = Path(path)
    pt3 = re.fullmatch(r"BonDriver_PT3-([ST])\d?", path.stem, re.I)
    family, expected, required = "BonDriver", None, []
    if pt3:
        suffix = pt3[1].upper()
        expected = "BS" if suffix=="S" else "Terrestrial"
        family = "PT3"
        required = ["PT3Ctrl.exe", f"BonDriver_PT3-{suffix}.ChSet.txt"]
    else:
        ini = path.with_suffix(".ini")
        cfg = {}
        if ini.is_file() and not ini.is_symlink() and ini.stat().st_size <= 2 << 20:
            raw = ini.read_bytes()
            for codec in (("utf-16",) if raw.startswith((b"\xff\xfe", b"\xfe\xff")) else ("utf-8-sig","cp932")):
                try:
                    text = raw.decode(codec)
                    break
                except UnicodeError:
                    text = ""
            section = ""
            for line in text.splitlines():
                part = line.partition(";")[0].strip()
                if part.startswith("[") and part.endswith("]"):
                    section = part[1:-1].casefold()
                elif "=" in part:
                    key, value = part.split("=",1)
                    cfg[section,key.strip().casefold()] = value.strip().strip('"')
        if ("bondriver","driverhostpath") in cfg or path.stem.upper().startswith("BONDRIVER_PX4-"):
            family = "PX4 · WinUSB"
            expected = {"ISDB-T":"Terrestrial","ISDB-S":"BS"}.get(cfg.get(("bondriver","system"),"").upper())
            system = "isdb-s" if band=="BS" else "isdb-t"
            required = [ini.name, cfg.get(("bondriver","driverhostpath"),"DriverHost_PX4.exe"),
                        cfg.get(("bondriver."+system,"chsetpath"),"")]
        elif ("tuner","dvbsystemtype") in cfg or path.stem.upper().startswith("BONDRIVER_BDA"):
            special = cfg.get(("tuner","usespecial"),"").upper()
            family = "BDA · IT35" if special=="IT35" else "BonDriver_BDA"
            # DVBSystemType may be DVB-T even for a satellite filter on PX-W3U4.
            network = cfg.get(("tuner","defaultnetwork"),"").upper()
            expected = {"UHF/CATV":"Terrestrial","BS/CS110":"BS"}.get(network)
            required = [ini.name] + (["IT35.dll"] if special=="IT35" else [])
    if expected and band!=expected:
        raise DriverError("This driver is for a different broadcast source.")
    # Do not follow a profile to inspect unrelated folders or network shares.
    missing = []
    for file in required:
        sidecar = Path(file)
        if (sidecar.name and sidecar.parent == Path(".") and ":" not in file
                and not path.with_name(sidecar.name).is_file()):
            missing.append(sidecar.name)
    return dict(family=family, missing=missing)


class Sources:
    """Persist only a native choice. Local and network catalogues never overwrite each other."""
    def __init__(self, state, runtime=RUNTIME):
        self.file, self.runtime = state / "bon-tuners.json", runtime
        self.candidates = {}
        self.slots, self.active, self.include_nhk, self.invalid = {}, False, False, False
        if not self.file.exists():
            return
        try:
            obj = json.loads(self.file.read_bytes())
            if obj["version"] != 1 or not set(obj["slots"]) <= set(BANDS):
                raise ValueError()
            for band, driver in obj["slots"].items():
                if driver.get("kind") == "BDA":
                    info = bda.validate(driver,band)
                else:
                    if not isinstance(driver["path"], str) or driver["arch"] not in ("x64", "x86") or not isinstance(driver["digest"], str):
                        raise ValueError()
                    info = {k:driver[k] for k in ("path","arch","digest")}
                    info.update(family=driver.get("family","BonDriver"), missing=driver.get("missing",[]))
                rows = [channel(band, r["name"], r["space"], r["channel"], r.get("remote_no", 0),
                                r["service_type"], r["sid"], r["onid"], r["tsid"]) for r in driver["rows"]]
                if not all(rows):
                    raise ValueError()
                if info.get("kind")=="BDA":
                    valid={(s,c) for s,c,_ in bda.plan(band)}
                    if any((row["space"],row["channel"]) not in valid for row in rows):
                        raise ValueError()
                self.slots[band] = dict(info, rows=rows)
            self.active = obj["active"] is True and bool(self.slots)
            self.include_nhk = obj.get("includeNHK") is True
        except (KeyError, TypeError, OSError, ValueError, AttributeError):
            self.invalid, self.slots = True, {}

    def save(self, *, slots=None, active=True, enabled=None):
        slots = self.slots if slots is None else slots
        enabled = self.include_nhk if enabled is None else enabled
        self.file.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(dict(version=1, active=active, includeNHK=enabled, slots=slots)), encoding="utf8")
        tmp.replace(self.file)
        self.slots, self.active, self.include_nhk, self.invalid = slots, active, enabled, False

    def select(self, band, path):
        if band not in BANDS:
            raise DriverError(INVALID)
        info = identify(path)
        info.update(profile(path,band))
        rows = read_ch2(Path(path).with_suffix(".ch2"), band)
        old = self.slots.get(band, {})
        if not rows and old.get("path") == info["path"] and old.get("digest") == info["digest"]:
            rows = old["rows"]
        self.save(slots={**self.slots, band:dict(info, rows=rows)})

    def discover_bda(self):
        self.candidates = {}
        try:
            self.candidates = bda.enumerate_devices(self.runtime)
        except (OSError, subprocess.SubprocessError, ValueError) as exc:
            raise DriverError(bda.DISCOVERY_ERROR) from exc

    def select_bda(self, band, mode, token, capture=None):
        try:
            label, key, category = self.candidates[token]
            if category!="T":
                raise ValueError()
            slot = dict(device=key, name=label, mode=mode)
            if capture is not None:
                output, device, category = self.candidates[capture]
                if category!="C":
                    raise ValueError()
                slot.update(capture=device,captureName=output)
            info = bda.validate(slot,band)
        except (KeyError, TypeError, ValueError) as exc:
            raise DriverError(bda.CHOOSE) from exc
        old = self.slots.get(band,{})
        rows = old["rows"] if all(old.get(k)==info.get(k) for k in ("device","mode","capture")) else []
        self.save(slots={**self.slots, band:dict(info,rows=rows)})
        self.candidates = {}

    def replace(self, band, rows):
        slot = self.slots[band]
        hidden = [] if self.include_nhk else [r for r in slot["rows"] if ground.is_nhk(r)]
        self.save(slots={**self.slots, band:dict(slot, rows=rows+hidden)})

    def info(self):
        return {band:dict(name=slot["name"] if slot.get("kind")=="BDA" else Path(slot["path"]).name,
                          family="Windows BDA" if slot.get("kind")=="BDA" else slot.get("family","BonDriver"),
                          mode=slot.get("mode"), captureName=slot.get("captureName"), missing=slot.get("missing",[]),
                          arch=slot["arch"], count=len(slot["rows"])) for band,slot in self.slots.items()}

    def library(self):
        return {band:[row for row in self.slots.get(band, {}).get("rows", ())
                      if self.include_nhk or not ground.is_nhk(row)] for band in BANDS}

    def session(self):
        return Session(self)


def check(stop):
    if stop.is_set():
        raise scan.ScanCancelled("Cancelled.")


class Host:
    """One reader drains a bounded binary pipe. A wedged DLL cannot hang Studio."""
    def __init__(self, runtime, slot):
        self.native = slot.get("kind")=="BDA"
        if self.native:
            args = ["--bda",slot["mode"],slot["device"]]
            if "capture" in slot:
                args.append(slot["capture"])
            cwd = runtime
        else:
            identity = identify(slot["path"])
            if any(slot.get(k) != v for k,v in identity.items()):
                raise DriverError(CHANGED)
            args = [slot["path"]]
            cwd = Path(slot["path"]).parent
        exe = runtime / ("BonHost-" + slot["arch"] + ".exe")
        try:
            self.proc = subprocess.Popen([exe.resolve(), *args], cwd=cwd, stdin=subprocess.PIPE,
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
        except OSError as exc:
            raise DriverError("Reinstall Yuri TV to restore the tuner bridge.") from exc
        self.seq, self.level = 0, None
        self.queue = queue.Queue(maxsize=24)
        self.closing = threading.Event()
        self.reader = threading.Thread(target=self._reader, daemon=True, name="bon-ts")
        self.reader.start()

    def _reader(self):
        try:
            while True:
                header = self.proc.stdout.read(12)
                if len(header) != 12:
                    break
                seq, code, size = struct.unpack("<III", header)
                if size > 4 << 20 or code > 127:
                    break
                data = self.proc.stdout.read(size)
                if len(data) != size:
                    break
                # Keep draining during STOP, otherwise the driver cannot close.
                while not self.closing.is_set():
                    try:
                        self.queue.put((seq, chr(code), data), timeout=.05)
                        break
                    except queue.Full:
                        pass
        except OSError:
            pass

    def failure(self):
        try:
            code = self.proc.wait(timeout=.15)
        except subprocess.TimeoutExpired:
            code = None
        return DriverError({**bda.ERRORS,11:"The driver or one of its dependencies could not be loaded.",
                            12:"Choose a driver that supports IBonDriver2.",
                            13:"The tuner could not open. Close other viewers and check the device."}.get(code, FAILED))

    def close(self):
        self.closing.set()
        try:
            self.proc.stdin.close()
        except OSError:
            pass
        try:
            self.proc.wait(timeout=1.5)
        except subprocess.TimeoutExpired:
            link._kill(self.proc)
        self.reader.join(timeout=1)
        self.proc.stdout.close()

    def request(self, space, index):
        self.seq += 1
        self.level = None
        # A partial TS packet belongs to the physical driver stream, not a
        # viewer. Keep it across same-mux service changes; drop on retune.
        self.rest = b""
        self.align = self.native
        try:
            self.proc.stdin.write(struct.pack("<III", self.seq, space, index))
            self.proc.stdin.flush()
        except OSError as exc:
            raise self.failure() from exc

    def read(self, stop, end):
        while True:
            check(stop)
            remaining = end - monotonic()
            if remaining <= 0:
                raise TimeoutError()
            try:
                seq, kind, data = self.queue.get(timeout=min(remaining, .05))
            except queue.Empty:
                if not self.reader.is_alive():
                    raise self.failure()
                continue
            if seq != self.seq:
                continue
            if kind == "L" and len(data) == 4:
                level, = struct.unpack("<f", data)
                self.level = level if math.isfinite(level) else None
                continue
            return kind, data

    def channels(self, band, stop):
        if self.native:
            return bda.plan(band)
        self.request(0xffffffff, 0)
        spaces = []
        end = monotonic() + 12
        while True:
            kind, data = self.read(stop, end)
            if kind == "E":
                break
            if kind not in ("S", "C") or len(data) > 512:
                raise DriverError()
            name = unicodedata.normalize("NFKC", data.decode("utf-16-le", "replace")).strip()
            if kind == "S":
                spaces.append((name, []))
            elif spaces:
                spaces[-1][1].append(name)
        plan = []
        for s, (label, entries) in enumerate(spaces):
            title = label.upper()
            sat = "BS" in title or "衛星" in title or "ISDB-S" in title
            ter = any(t in title for t in ("地上", "地デジ", "UHF", "ISDB-T", "TERRESTRIAL", "CATV"))
            if "CS" in title and not sat or ("BS" == band and ter) or (band != "BS" and sat):
                continue
            if len(spaces) > 1 and not (sat or ter):
                continue
            for c, entry in enumerate(entries):
                if entry.strip("- ") and not entry.upper().startswith("CS"):
                    plan.append((s,c,entry))
        if not plan:
            raise DriverError("No matching tuning space. Select the correct driver or use its TVTest .ch2 list.")
        return plan


class Transport:
    """Packet framing and first service verification for one driver channel."""
    def __init__(self, driver, stop):
        self.driver, self.stop = driver, stop
        self.done = threading.Event()
        self.prefix = deque()
        self.stats = None
        self.error = None

    def packets(self, end):
        while not self.done.is_set():
            kind, chunk = self.driver.read(self.stop, end)
            if kind != 'D':
                raise DriverError()
            buf = self.driver.rest + chunk
            if self.driver.align:
                # DirectShow may start anywhere in a packet. Require three sync
                # markers, only once per tune. Later corruption must surface.
                if len(buf) < 3*188:
                    self.driver.rest = buf
                    continue
                start = next((i for i in range(188) if buf[i:i+377:188]==b"GGG"), None)
                if start is None:
                    raise DriverError("This driver did not return a TS188 stream.")
                self.driver.align = False
                buf = buf[start:]
            size = len(buf)//188*188
            self.driver.rest = buf[size:]
            if not size:
                continue
            if buf[:size:188] != b'G' * (size//188):
                raise DriverError("This driver did not return a TS188 stream.")
            if self.stats:
                self.stats(size//188)
            return buf[:size]
        return b""

    def shutdown(self, _how):
        self.done.set()

    def read(self, _size):
        if self.stop.is_set() or self.done.is_set():
            return b""
        if self.prefix:
            return self.prefix.popleft()
        try:
            return self.packets(monotonic()+8)
        except scan.ScanCancelled:
            return b""
        except (DriverError, TimeoutError) as exc:
            self.error = exc
            raise EOFError() from exc

    def verify(self, row):
        """Check the actual TS and selected PMT before passing any A/V to Studio."""
        tables = ground.psi().Tables()
        end = monotonic()+7
        video, kept = set(), 0
        try:
            while True:
                chunk = self.packets(end)
                start = 0
                for at in range(0, len(chunk), 188):
                    pid = (chunk[at+1]&31)*256 + chunk[at+2]
                    if pid in (0, 17, tables.programs.get(row['sid'])):
                        tables.feed(chunk[at:at+188])
                        if tables.tsid != row['tsid'] or tables.onid not in (None, row["onid"]):
                            video.clear()
                            self.prefix.clear()
                            kept = 0
                            start = at + 188
                            continue
                        pmt = tables.pmts.get(row['sid'])
                        video = {s["pid"] for s in pmt['streams'] if s["stream_type"] in (1,2,27,36)} if pmt else set()
                    elif pid in video and chunk[at+3]&16 and not chunk[at+1]&128:
                        self.prefix.append(chunk[start:])
                        return bool(chunk[at+3]&192)
                if tables.tsid == row["tsid"] and tables.onid in (None, row["onid"]):
                    self.prefix.append(chunk[start:])
                    kept += len(chunk) - start
                    while kept > 4 << 20:
                        kept -= len(self.prefix.popleft())
        except TimeoutError as exc:
            raise DriverError(NO_TS) from exc


class Session:
    """Reuse the driver across switches; tune only when the driver route changes."""
    def __init__(self, sources):
        self.sources = sources
        self.host = self.path = self.tuned = None

    def __enter__(self):
        return self

    def __exit__(self, *args):
        if self.host:
            self.host.close()
            self.host = self.path = self.tuned = None

    def driver(self, band):
        slot = self.sources.slots[band]
        identity = (slot["mode"],slot["device"],slot.get("capture")) if slot.get("kind")=="BDA" else slot["path"]
        if self.path != identity:
            self.__exit__()
            self.host = Host(self.sources.runtime, slot)
            self.path = identity
        return self.host

    def tune(self, band, space, index, stop, *, reuse=False):
        check(stop)
        driver = self.driver(band)
        key = band, space, index
        if not reuse or key != self.tuned:
            self.tuned = None
            driver.request(space, index)
            kind, _ = driver.read(stop, monotonic()+12)
            if kind == "X":
                return None
            if kind != "A":
                raise DriverError()
            self.tuned = key
        return Transport(driver, stop)

    def scan(self, band, progress, stop, seconds=3.0):
        plan = self.driver(band).channels(band, stop)
        accepted = False
        known = {_key(r): r for r in self.sources.slots[band]["rows"]}
        results = {}
        for n,(space,index,label) in enumerate(plan):
            progress(n,len(plan),label,len(results))
            stream = self.tune(band, space, index, stop)
            if stream:
                accepted = True
                tables = ground.psi().Tables()
                end = monotonic()+seconds
                while monotonic() < end:
                    try:
                        chunk = stream.packets(end)
                    except TimeoutError:
                        break
                    for at in range(0,len(chunk),188):
                        pid = (chunk[at+1]&31)*256 + chunk[at+2]
                        if pid in (0,17) or pid in tables.programs.values():
                            tables.feed(chunk[at:at+188])
                    if tables.sdt and tables.pmts.keys() >= tables.programs.keys():
                        break
                for r in tables.services():
                    if self.host.native and band=="BS" and r["tsid"] != 0x4000 | index:
                        continue
                    if not any(s["stream_type"] in (1,2,27,36) for s in r["streams"]):
                        continue
                    item = channel(band, r["name"] if r["name_complete"] else f"SID {r['service_id']}",
                        space, index, 0, r["service_type"] or 0, r["service_id"], r["original_network_id"], r["tsid"])
                    if not item:
                        continue
                    # The driver's new space/index wins. Retain TVTest's remote
                    # number and fallback name only for the exact same service.
                    old = known.get(_key(item))
                    if old:
                        if not r["name_complete"]:
                            item["name"] = old["name"]
                        for key in ("remote_no", "number"):
                            if key in old:
                                item[key] = old[key]
                    if self.sources.include_nhk or not ground.is_nhk(item):
                        results.setdefault(_key(item), item)
            progress(n+1,len(plan),label,len(results))
        if self.host.native and not accepted:
            raise DriverError(bda.ERRORS[22])
        return list(results.values())

    def collect(self, plan, guide, stop, progress, seconds=30):
        missing = 0
        for n,row in enumerate(plan):
            progress(n,row["name"])
            stream = self.tune(row["band"],row["space"],row["channel"],stop)
            if not stream:
                missing += 1
                continue
            before = guide.stats().get("local_listings",0)
            with guide.capture(row, wait=True) as feed:
                for _ in range(2):
                    end = monotonic()+seconds
                    try:
                        while monotonic() < end:
                            feed(stream.packets(end))
                    except TimeoutError:
                        pass
                    if guide.has_week(row):
                        break
            if before == guide.stats().get("local_listings",0):
                missing += 1
        return missing

    def play(self, row, output, stop, feed_si, feed_clear, report):
        try:
            stream = self.tune(row["band"],row["space"],row["channel"],stop,reuse=True)
            if not stream:
                raise DriverError(NO_TS)
            report(None, milestone="tuneMs")
            packets, update = 0, 0
            def stats(count):
                nonlocal packets, update
                packets += count
                if monotonic() >= update:
                    report(dict(state="playing", backend="BDA" if self.host.native else "BonDriver", standard=row["standard"],
                           tsid=row["tsid"],sid=row["sid"],driverLevel=self.host.level,
                           transport=dict(packets=packets)), milestone="transportMs" if not update else None)
                    update = monotonic()+1
            stream.stats = stats
            protected = stream.verify(row)
            check(stop)
            if protected:
                # Same local viewing path as the existing paired receiver.
                try:
                    link._pipe(stream, stream, link.reader_command(), row["sid"], output, stop,
                               feed_si, feed_clear, report)
                finally:
                    if stream.error:
                        raise DriverError() from stream.error
                return
            selector = link.AVTransport(row["sid"])
            report(None, milestone="clearMs")
            last_av = monotonic()
            while not stop.is_set():
                chunk = stream.read(link.MPEGTS_BATCH)
                if not chunk:
                    if stop.is_set():
                        break
                    raise DriverError() from stream.error
                feed_si(chunk)
                feed_clear(chunk)
                av = selector.feed(chunk)
                if av:
                    output(av)
                    last_av = monotonic()
                elif monotonic() - last_av > 12:
                    raise DriverError(NO_TS)
        except scan.ScanCancelled:
            if not stop.is_set():
                raise
        except TimeoutError as exc:
            raise DriverError() from exc
