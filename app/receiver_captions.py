"""ARIB captions from the current Studio session's clear TS, never from a replay."""

from collections import deque
from contextlib import contextmanager, suppress
from html import unescape
from queue import Empty, Full, Queue
import re
import subprocess
from threading import Event, Lock, Thread
from time import monotonic

CHUNK = 64 * 1024  # Receiver's clear-TS output block.
BUFFER = 96  # Up to 6 MiB while the Windows decoder spawns and probes input.
MAX_CUES = 96
MAX_DURATION = 8.0
HISTORY_SECONDS = 30.0
MAX_LINE = 4096
_TIME = re.compile(rb"(\d{2,6}):(\d{2}):(\d{2}),(\d{3})")
_DECORATION = re.compile(r"<[^>]*>|\{\\[^}]*\}")


def _seconds(stamp):
    match = _TIME.fullmatch(stamp)
    if not match:
        return None
    hours, minutes, seconds, millis = map(int, match.groups())
    return (((hours * 60 + minutes) * 60 + seconds) * 1000 + millis) / 1000


def _srt(source):
    """Parse bounded SubRip records; an empty text record clears the display."""
    parts = []
    oversized = False
    while True:
        line = source.readline(MAX_LINE + 1)
        if line and (len(line) > MAX_LINE or not line.endswith(b"\n")):
            oversized = True
            if len(line) > MAX_LINE:
                while line and not line.endswith(b"\n"):
                    line = source.readline(MAX_LINE + 1)
        if not line.strip():
            if not oversized and len(parts) >= 2 and parts[0].isdigit():
                limits = parts[1].split(b" --> ")
                if len(limits) == 2:
                    a, b = map(_seconds, limits)
                    if a is not None and b is not None and b >= a:
                        body = b"\n".join(parts[2:]).decode("utf-8", errors="replace")
                        clean = unescape(_DECORATION.sub("", body))
                        clean = "".join(c for c in clean if c.isprintable() or c == "\n").strip()
                        yield a, min(b, a + MAX_DURATION), clean
            parts.clear()
            oversized = False
            if not line:
                return
        elif len(parts) < 10 and not oversized:
            parts.append(line.strip())
        else:
            oversized = True


def _command(ffmpeg, sid):
    # Keep the longer subtitle probe for sparse caption streams. Its input
    # starts at the same TS byte as A/V, with the same timestamp rebasing.
    # Select this program's caption stream, never a different program's stream
    # or a private data/superimpose stream. With no mapped track FFmpeg exits.
    return [
        str(ffmpeg), "-hide_banner", "-loglevel", "error", "-nostdin",
        "-protocol_whitelist", "pipe", "-c:s", "libaribcaption",
        "-fflags", "+genpts+discardcorrupt", "-f", "mpegts",
        "-analyzeduration", "600000", "-probesize", "1600000", "-i", "pipe:0",
        "-map", f"0:p:{sid}:s:0", "-c:s", "srt", "-flush_packets", "1", "-f", "srt", "pipe:1",
    ]


def _kill(proc):
    if proc is not None and proc.poll() is None:
        with suppress(OSError):
            proc.kill()


class _Capture:
    def __init__(self, sid, ffmpeg):
        self._chunks = Queue(maxsize=BUFFER)
        self._lock = Lock()
        self._stop = Event()
        self._proc = None
        self._cues = deque(maxlen=MAX_CUES)
        self._first_data = None
        self._latest = 0.0
        self._state = "waiting" if ffmpeg else "unavailable"
        self._thread = None
        if ffmpeg:
            self._thread = Thread(target=self._run, args=(sid, ffmpeg), daemon=True,
                                  name="studio-captions")
            self._thread.start()

    def feed(self, chunk):
        if self._state == "unavailable" or self._stop.is_set() or not chunk:
            return
        try:
            self._chunks.put_nowait(chunk)
        except Full:
            # A skipped block can cut a PES in half and rebase captions to
            # the wrong timeline. End optional captions, keep A/V running.
            self._stop.set()
            _kill(self._proc)

    def _cue(self, start, end, text):
        with self._lock:
            self._latest = max(start, self._latest)
            if self._cues and self._cues[-1]["start"] < start < self._cues[-1]["end"]:
                self._cues[-1]["end"] = start
            if text and end > start:
                if self._cues and start == self._cues[-1]["start"]:
                    c = self._cues[-1]
                    if c["text"] != text:
                        c.update(text=(c["text"] + "\n" + text)[:MAX_LINE], end=max(end, c["end"]))
                elif not self._cues or start >= self._cues[-1]["start"]:
                    self._cues.append(dict(start=start, end=end, text=text[:MAX_LINE]))
                self._state = "ready"

    def _read(self, stdout):
        try:
            for cue in _srt(stdout):
                if self._stop.is_set():
                    break
                self._cue(*cue)
        except OSError:
            pass

    def _run(self, sid, ffmpeg):
        proc = reader = None
        try:
            # Do not start FFmpeg for a session that never receives clear TS.
            while not self._stop.is_set():
                try:
                    block = self._chunks.get(timeout=.1)
                    break
                except Empty:
                    continue
            else:
                return
            if self._stop.is_set():
                return
            self._first_data = monotonic()
            proc = subprocess.Popen(
                _command(ffmpeg, sid), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            self._proc = proc
            if self._stop.is_set():
                return
            reader = Thread(target=self._read, args=(proc.stdout,), daemon=True,
                            name="studio-caption-cues")
            reader.start()
            while not self._stop.is_set() and proc.poll() is None:
                view = memoryview(block)
                while view:
                    # Buffered Windows writes can block here, never in feed().
                    count = proc.stdin.write(view)
                    if not count:
                        raise BrokenPipeError("Caption input closed")
                    view = view[count:]
                proc.stdin.flush()
                try:
                    block = self._chunks.get(timeout=.1)
                except Empty:
                    block = b""
        except (OSError, ValueError):
            pass
        finally:
            _kill(proc)
            if proc is not None:
                with suppress(OSError, subprocess.TimeoutExpired):
                    proc.wait(timeout=1)
                if reader is not None:
                    reader.join(timeout=.5)
                with suppress(OSError):
                    proc.stdin.close()
                if reader is None or not reader.is_alive():
                    proc.stdout.close()
            self._proc = None
            with self._lock:
                self._cues.clear()
                self._state = "unavailable"

    def snapshot(self):
        with self._lock:
            estimated_head = monotonic() - self._first_data if self._first_data is not None else 0
            cutoff = max(estimated_head, self._latest) - HISTORY_SECONDS
            while self._cues and self._cues[0]["end"] <= cutoff:
                self._cues.popleft()
            return dict(state=self._state, cues=[dict(cue) for cue in self._cues])

    def close(self):
        self._stop.set()
        # A caption reader can still be unwinding FFmpeg after kill. It owns
        # no tuner or shared pipe and has already been detached from the UI.
        # Wake its queue and let its own finally reap the process off-path.
        with suppress(Full):
            self._chunks.put_nowait(b"")
        _kill(self._proc)
        if self._thread is not None:
            self._thread.join(timeout=.01)


class Captions:
    def __init__(self):
        self._lock = Lock()
        self._capture = None

    @contextmanager
    def capture(self, selected, ffmpeg_path):
        if type(selected.get("sid")) is not int or not 0 < selected["sid"] <= 65535:
            raise ValueError("Invalid caption service ID")
        capture = _Capture(selected["sid"], ffmpeg_path)
        with self._lock:
            self._capture = capture
        try:
            yield capture.feed
        finally:
            with self._lock:
                if self._capture is capture:
                    self._capture = None
            capture.close()

    def snapshot(self):
        with self._lock:
            capture = self._capture
        return capture.snapshot() if capture is not None else dict(state="unavailable", cues=[])
