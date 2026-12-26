"""Receive a selected service's BML and forecast from the local clear TS.

The AV writer never waits on the parser. This module collects only CRC-checked
PMT-declared BML sections. The optional BS-TBS diagnostic export requires a
one-use local grant outside the app and a matching live viewing session.
"""
from base64 import b64encode
from binascii import crc32
from collections import Counter, OrderedDict
from contextlib import contextmanager
from datetime import datetime, timedelta
from functools import lru_cache
from importlib.util import module_from_spec, spec_from_file_location
import logging
import json
import zlib
import re
from pathlib import Path
from queue import Empty, Full, Queue
from threading import Event, Lock, Thread
from time import monotonic

from pack_weather import JST, forecast_from_modules

ROOT = Path(__file__).resolve().parent
EPOCH = datetime(1858, 11, 17, tzinfo=JST)
SAMPLE_SERVICE = (4, 16400, 151)  # Exact identity of the supported BS Asahi format.
TS = 188
MAX_SECTIONS = 8192
MAX_SECTION_BYTES = 10 * 1024 * 1024
MAX_PIDS = 64
LOGGER = logging.getLogger(__name__)


# CRC-32/MPEG-2 uses the same polynomial as binascii but no reflection or
# final XOR. Reflect bytes (not their order) so the large DSM-CC sections
# spend their checksum time in C rather than contending with audio in Python.
_REVERSE = bytes(int(f"{b:08b}"[::-1], 2) for b in range(256))


def mpeg_crc(data):
    reflected = crc32(data.translate(_REVERSE)) ^ 0xffffffff
    return int.from_bytes(reflected.to_bytes(4, "little").translate(_REVERSE), "big")


@lru_cache(maxsize=None)
def library(name):
    package = {"psi":"_psi.py", "carousel":"_bml_carousel.py", "parts":"_bml_parts.py"}[name]
    path = ROOT / "_receiver" / package
    spec = spec_from_file_location("_studio_bml_" + name, path)
    target = module_from_spec(spec)
    spec.loader.exec_module(target)
    if name == 'psi':  # private BML parser instance only
        target.crc32 = mpeg_crc
    return target


def uint(data):
    return int.from_bytes(data, "big")


def streams(pmt):
    """Copy the PMT's BML streams only; never export CA, PES or other private streams."""
    body = pmt[8:-4]
    pos = 4 + (uint(body[2:4]) & 4095)
    result, audio, captions = [], None, False
    psi = library("psi")
    while pos < len(body):
        row = body[pos:]
        n = uint(row[3:5]) & 4095
        if len(row) < 5 + n:
            return [], None, False
        pos += 5 + n
        descs = dict(psi._descriptors(row[5:5+n]))
        tag, coding = descs.get(0x52), descs.get(0xfd, b"")
        if not tag or len(tag) != 1:
            continue
        if row[0] == 0x0f and audio is None:
            audio = tag[0]
        if row[0] == 0x06 and coding[:2] == b"\x00\x08":
            captions = True
        pid = uint(row[1:3]) & 8191
        if not 32 <= pid < 8191:
            continue
        kind = uint(coding[:2])
        if row[0] == 0x0d and len(coding) >= 3 and kind in (0x0007, 0x000c):
            entry = bool(coding[2] & 0x20)
            result.append(dict(pid=pid, tag=tag[0], coding=kind, entry=entry,
                               auto_start=entry and bool(coding[2] & 0x10), mmt=False))
    if len(result) > MAX_PIDS or not any(r["entry"] for r in result):
        result = []
    return result, audio, captions


def time_of_broadcast(payload, start):
    """A complete CRC-checked ARIB TOT uses JST on the received service."""
    if not start or not payload or payload[0] + 1 >= len(payload):
        return None
    head = payload[payload[0] + 1:]
    if len(head) < 14 or head[0] != 0x73:
        return None
    end = 3 + (uint(head[1:3]) & 4095)
    if end > len(head) or end != 14 + (uint(head[8:10]) & 4095) or library("psi").crc32(head[:end]):
        return None
    clock = head[5:8]
    h, m, s = ((v >> 4) * 10 + (v & 15) for v in clock)
    if any(v >> 4 > 9 or v & 15 > 9 for v in clock) or h > 23 or m > 59 or s > 59:
        return None
    return EPOCH + timedelta(days=uint(head[3:5]), hours=h, minutes=m, seconds=s)


class ModuleCache:
    """Session memory only. Reuse complete blocks only after an identical fresh DII."""
    LIMIT = 12 << 20
    TTL = 600

    def __init__(self):
        self.entries = OrderedDict()
        self.lock = Lock()
        self.size = 0

    def put(self, key, blocks):
        size = sum(map(len, blocks))
        if not size or size > self.LIMIT:
            return
        with self.lock:
            if key in self.entries:
                self.size -= self.entries.pop(key)[1]
            self.entries[key] = monotonic(), size, blocks
            self.size += size
            while self.size > self.LIMIT or len(self.entries) > 256:
                self.size -= self.entries.popitem(last=False)[1][1]

    def get(self, key):
        with self.lock:
            found = self.entries.get(key)
            return found[2] if found and monotonic()-found[0] < self.TTL else ()


class _Capture:
    def __init__(self, selected, clock, cache=None):
        self.key = tuple(selected[k] for k in ("onid", "tsid", "sid"))
        self.clock, self.tot = clock, None
        self.psi = library("psi")
        self.tables = self.psi.Tables()
        self.eit_match = False
        self.assembler_type = type("_LongSection", (self.psi._Assembler,), {"max_length": 4093})
        self.eit = self.assembler_type(Counter())
        self.verified = False
        self.cache = cache
        self.early = {}
        self.early_bytes = 0
        self.cursor = 0
        self.restored = 0
        self.carousel_type = library("carousel").Carousel
        self.mapping = None
        self.rows = []
        self.carousel = self.carousel_type()
        self.assemblers = {}
        self.sections = {}
        self.size = 0
        self.plan = None
        self.weather = None
        self.ready = False
        self.dirty = False
        self.generation = 0
        self.partial = b""
        self.aligned = False
        self.offset = 0
        self.state = "waiting"
        self.weather_objects = None

    def set_mapping(self, mapping, table, verified):
        # PAT + PMT can precede the SDT by seconds. Assemble in quarantine,
        # never publish a page or a forecast before the network matches.
        if mapping == self.mapping:
            if verified and not self.verified:
                self.verified = self.dirty = True
                self.state = ("ready" if self.ready else "receiving") if self.rows else "unavailable"
                if self.key == SAMPLE_SERVICE:
                    self.forecast(self.carousel.complete.get(1244, {}))
            return
        self.verified = verified
        self.weather = self.weather_objects = None
        self.early.clear()
        self.early_bytes = self.restored = 0
        self.mapping = mapping
        self.generation += 1
        self.ready = False
        self.sections.clear()
        self.size = 0
        self.carousel = self.carousel_type()
        self.rows, audio, captions = streams(table["section"]) if mapping else ([], None, False)
        # Even if a broken PMT marks an ECM PID as data, never ingest its bytes.
        self.rows = [r for r in self.rows if r["pid"] not in table["ca_pids"]] if mapping else []
        onid, tsid, sid = self.key
        self.plan = dict(network=onid, transport=tsid, service=sid, event=0,
                         start=None, duration=None, name="", captions=captions,
                         next=None, audio=audio) if self.rows else None
        self.assemblers = {r["pid"]: self.assembler_type(Counter()) for r in self.rows}
        self.state = ("receiving" if self.rows else "unavailable") if verified else "waiting"
        self.dirty = True

    def cache_key(self, pid, dii):
        return self.key, self.mapping, pid, dii

    def remember(self):
        if not self.verified or self.cache is None:
            return
        for pid, group in self.sections.items():
            # Never re-date a forecast on a subsequent tune or renew the TTL
            # of a module that only came from the cache.
            if not group or (self.key == SAMPLE_SERVICE and pid == 1244):
                continue
            dii = next(iter(group))
            complete = self.carousel.complete.get(pid, {})
            blocks = tuple(sec for sec in group if sec[0] == 0x3c and
                           uint(sec[20+sec[17]:22+sec[17]]) in complete)
            key = self.cache_key(pid, dii)
            if not self.cache.get(key):
                self.cache.put(key, blocks)

    def pending_target(self):
        # BS-TBS ES 0x40 is an invisible timed launch of ES 0x60.
        # Wait for both startup documents before starting that timer.
        if self.key != (4,16401,161):
            return None
        target = next((r['pid'] for r in self.rows if r['tag']==0x60),None)
        if target is not None and 0 not in self.carousel.complete.get(target,{}):
            return target

    def entry_ready(self):
        if self.pending_target() is not None:
            return False
        for row in self.rows:
            complete = self.carousel.complete.get(row["pid"])
            if row["entry"] and complete:
                announced = self.carousel.manifests[row["pid"]][2]
                if 0 not in announced or 0 in complete:
                    return True
        # Some multiplexes carry the first usable startup document on a
        # secondary component (e.g. BS 171). Preserve that path too.
        return any(kind == b"text/x-arib-bml" for group in self.carousel.complete.values()
                   for value in group.values() for _, kind, _ in library("parts").parts(value))

    def add(self, pid, section):
        if len(section) < 24 or section[0] not in (0x3b, 0x3c) or not section[5] & 1:
            return
        c = self.carousel
        before = c.manifests.get(pid)
        # A viewer may tune halfway through a carousel. Retain a bounded
        # window of valid DDBs and revalidate each against the first DII.
        if before is None and section[0] == 0x3c:
            if self.early_bytes+len(section) <= 512*1024:
                group = self.early.setdefault(pid, {})
                if section not in group:
                    group[section] = None
                    self.early_bytes += len(section)
            return
        before_complete = len(c.complete.get(pid, ()))
        rejected = ("over_budget", "malformed", "unmatched", "stale", "conflict")
        old_errors = tuple(c.counts[x] for x in rejected)
        c.section(pid, section)
        current = c.manifests.get(pid)
        data = self.sections.setdefault(pid, {})
        if before != current:
            self.size -= sum(map(len, data))
            data.clear()
            self.dirty = True
            self.ready = self.entry_ready()
            self.state = ('ready' if self.ready else 'receiving') if self.verified else 'waiting'
        if current is None or any(old != c.counts[x] for old, x in zip(old_errors, rejected)) or section in data:
            return
        # Modules remain bounded by the first-party carousel collector too.
        if self.size + len(section) > MAX_SECTION_BYTES or sum(map(len, self.sections.values())) >= MAX_SECTIONS:
            return
        self.cursor += 1
        data[section] = self.cursor, b64encode(section).decode('ascii')
        self.size += len(section)
        self.dirty = True
        if before != current:
            early = self.early.pop(pid, {})
            self.early_bytes -= sum(map(len, early))
            for block in early:
                self.add(pid, block)
            if self.cache is not None and before is None:
                for block in self.cache.get(self.cache_key(pid, section)):
                    old = self.cursor
                    self.add(pid, block)
                    self.restored += self.cursor != old
        if len(c.complete.get(pid, ())) != before_complete:
            # The native ZeroWave renderer owns MIME parsing. The weather
            # extractor's stricter multipart syntax is not a display gate.
            if not self.ready and self.entry_ready():
                self.ready = True
                if self.verified:
                    self.state = "ready"
            if self.verified and self.key == SAMPLE_SERVICE and pid == 1244:
                self.forecast(c.complete[pid])

    def forecast(self, modules):
        versions = tuple(modules.get(n) for n in (4096, 4097, 4098))
        if not all(versions) or (self.weather_objects is not None and
                                all(a is b for a, b in zip(versions, self.weather_objects))):
            return
        self.weather_objects = versions
        captured = self.tot or self.clock().astimezone(JST)
        try:
            value, _ = forecast_from_modules(modules, captured.date(), library("parts"),
                                             captured_at=captured, include_today=True)
        except (ValueError, IndexError):
            return
        value["origin"] = "broadcast"
        self.weather = value

    def process(self, offset, data):
        gap = offset != self.offset
        self.offset = offset + len(data)
        if gap:
            # Do not join sections over an omitted producer buffer.
            self.partial = b""
            self.aligned = False
            for a in self.assemblers.values():
                a.buf.clear()
                a.cc = a.previous = None
            self.tables._assemblers.clear()
            self.tables._pending.clear()
            self.eit = self.assembler_type(Counter())
        buf = self.partial + data
        pos, end = 0, len(buf)
        onid, tsid, sid = self.key
        while pos + TS <= end:
            if not self.aligned or buf[pos] != 0x47:
                self.aligned = False
                limit = end - TS * 2
                while pos < limit:
                    if (buf[pos] == buf[pos + TS] == buf[pos + TS * 2] == 0x47
                            and all(buf[pos + i * TS + 3] & 0x30 for i in range(2))):
                        self.aligned = True
                        break
                    pos += 1
                if not self.aligned:
                    break
            pid = ((buf[pos+1] & 31) << 8) | buf[pos+2]
            interesting = pid in (0, 0x11, 0x12, 0x14) or pid == self.tables.programs.get(sid) or pid in self.assemblers
            if interesting:
                packet = buf[pos:pos + TS]
                try:
                    if pid in (0, 0x11, 0x12) or pid == self.tables.programs.get(sid):
                        if pid == 0x12:
                            if not self.eit_match and self.tables.onid is None:
                                for sec in self.eit.feed(packet, self.psi._packet(packet)):
                                    # Actual-TS EIT can identify the current service when SDT
                                    # is missing (e.g. a service-filtered transport).
                                    if (len(sec) >= 18 and (sec[0] == 0x4e or 0x50 <= sec[0] <= 0x5f)
                                            and sec[5] & 1 and uint(sec[3:5]) == sid
                                            and (uint(sec[8:10]), uint(sec[10:12])) == (tsid, onid)):
                                        self.eit_match = True
                        else:
                            before = self.tables.tsid
                            self.tables.feed(packet)
                            if before is not None and self.tables.tsid != before:
                                self.eit_match = False
                        pmt = self.tables.pmts.get(sid)
                        same_network = (self.eit_match if self.tables.onid is None else
                                        self.tables.onid == onid and sid in self.tables.sdt)
                        candidate = self.tables.tsid == tsid and pmt and (same_network or self.tables.onid is None)
                        mapping = (self.tables.programs[sid], pmt["section"]) if candidate else None
                        self.set_mapping(mapping, pmt, bool(mapping and same_network))
                    elif pid == 0x14:
                        if not (packet[1] & 128 or packet[3] & 192):
                            _, _, first, payload, _ = self.psi._packet(packet)
                            self.tot = time_of_broadcast(payload, first) or self.tot
                    elif self.rows:
                        fields = self.psi._packet(packet)
                        for section in self.assemblers[pid].feed(packet, fields):
                            self.add(pid, section)
                except ValueError:
                    # Corrupt TS is normal at tune/antenna dropout boundaries.
                    pass
            pos += TS
        self.partial = buf[pos:]

    def progress(self):
        if not self.verified:
            return dict(stage="identity")
        if not self.rows:
            return dict(stage="unavailable")
        counts = sum((a.count for a in self.assemblers.values()), Counter())
        status = dict(modules=sum(map(len, self.carousel.complete.values())),
                      announced=sum(len(m[2]) for m in self.carousel.manifests.values()),
                      errors=counts["transport_error"], crc=counts["crc"], gaps=counts["continuity"],
                      restored=self.restored, blocks=self.carousel.counts['ddb'])
        for row in self.rows:
            if not row["entry"]:
                continue
            pid = row["pid"]
            manifest = self.carousel.manifests.get(pid)
            if not manifest or 0 not in manifest[2]:
                continue
            _, unit, modules = manifest
            total = (modules[0][0]+unit-1)//unit
            received = total if 0 in self.carousel.complete[pid] else len(self.carousel.blocks[pid].get(0, {}))
            target = self.pending_target()
            if received==total and target is not None:
                extra = self.carousel.manifests.get(target)
                if extra and 0 in extra[2]:
                    count = (extra[2][0][0]+extra[1]-1)//extra[1]
                    return dict(stage="linked",received=len(self.carousel.blocks[target].get(0,{})),
                                total=count,pid=target,**status)
                return dict(stage='manifest',**status)
            return dict(stage="entry" if received<total else "pages", received=received,
                        total=total, pid=pid, **status)
        return dict(stage='manifest', **status)

    def data(self):
        if not self.ready or not self.verified:
            return None
        captured = self.tot or self.clock().astimezone(JST)
        return dict(streams=self.rows, cursor=self.cursor, sections=[[pid, body] for pid, group in self.sections.items()
                    for _, body in group.values()], broadcast=self.plan, unix=int(captured.timestamp()),
                    generation=self.generation, recorded=False)


class TbsSample:
    """One viewing only. No TS, media, rendered pages, viewer settings or return data."""
    service = (4, 16401, 161)
    marker = "bs161-weather.once"
    filename = "bs161-weather.jsonl"

    @classmethod
    def pending(cls, folder, selected):
        if (folder is not None and selected.get("band") == "BS"
                and tuple(selected[k] for k in ("onid","tsid","sid")) == cls.service
                and (folder / cls.marker).is_file() and not (folder / cls.filename).exists()
                and not (folder / "bs161-weather.used").exists()):
            return cls(folder)

    def __init__(self, folder):
        self.folder = folder
        self.end = monotonic() + 90
        self.remaining = 6 * 1024 * 1024
        self.seen = set()
        self.file = None
        self.saved = 0
        self.status = "Waiting for service identity"

    def close(self):
        self.remaining = 0
        self.status = "Finished"
        if self.file:
            self.file.close()
            self.file = None

    @staticmethod
    def documents(module):
        if module.startswith(b'x'):
            try:
                decoder=zlib.decompressobj()
                module=decoder.decompress(module, 2<<20)
                if not decoder.eof or decoder.unused_data:
                    return
            except zlib.error:
                return
        # DATA_BROADCAST boundaries can also be unquoted. Parse only bounded
        # MIME parts with an exact length. Never use station names as paths.
        header, sep, rest = module.partition(b"\r\n\r\n")
        match = re.search(rb'boundary\s*=\s*"?([\w.-]{1,70})"?(?:\s|;|$)', header[:2048], re.I)
        if not sep or not match:
            return
        boundary = b"--" + match[1]
        if not rest.startswith(boundary) or rest.count(boundary)>512:
            return
        for part in rest.split(boundary)[1:-1]:
            head, sep, body = part.partition(b"\r\n\r\n")
            if not sep or len(head)>2048 or not body.endswith(b"\r\n"):
                continue
            fields = {k.lower():v.strip() for k,_,v in
                      (line.partition(b":") for line in head.strip().split(b"\r\n"))}
            name = fields.get(b"content-location",b"")
            kind = fields.get(b"content-type",b"").split(b";")[0].lower()
            if (not re.fullmatch(rb'[\w.-]{1,96}', name)
                    or fields.get(b"content-length") != str(len(body)-2).encode()):
                continue
            if (kind in (b"text/x-arib-bml", b"application/x-arib-btable", b"application/x-arib-bml")
                    or (kind.startswith((b"text/", b"application/")) and
                        name.lower().endswith((b".bml",b".btb",b".btd",b".bts",b".js",b".csv",b".xml",b".txt")))):
                yield dict(name=name.decode("ascii"), data=b64encode(body[:-2]).decode("ascii"))

    def update(self, receiver, watching):
        if not self.remaining:
            return
        if monotonic() >= self.end:
            self.close()
            return
        if not receiver.verified or receiver.key != self.service or receiver.restored or not watching():
            return
        try:
            if not self.file:
                # Rename before writing: a crash or a channel change cannot
                # grant permission again. Exclusive creation also protects old data.
                (self.folder/self.marker).rename(self.folder/"bs161-weather.used")
                self.file = (self.folder/self.filename).open("xb")
                self.status = "Collecting locally"
            for row in receiver.rows:
                pid = row["pid"]
                for mid, module in receiver.carousel.complete.get(pid, {}).items():
                    version = receiver.carousel.manifests[pid][2][mid][1]
                    key = (pid, mid, version)
                    if key in self.seen:
                        continue
                    self.seen.add(key)
                    record = dict(pid=pid, tag=row["tag"], module=mid, version=version,
                                  files=list(self.documents(module)))
                    line = (json.dumps(record)+"\n").encode("ascii")
                    if len(line)>self.remaining or monotonic()>=self.end or not watching():
                        self.close()
                        return
                    self.file.write(line)
                    self.file.flush()
                    self.saved += len(record["files"])
                    self.remaining -= len(line)
        except OSError:
            LOGGER.warning("BS-TBS sample unavailable")
            self.close()
            self.status = "Could not save"


class Broadcast:
    def __init__(self, *, clock=lambda: datetime.now(JST), queue_size=64, cache=None, sample_dir=None):
        self.sample_dir = sample_dir
        self.cache = cache
        self.progress = {}
        self.numbers = ()
        self.clock, self.queue_size = clock, queue_size
        self.lock = Lock()
        self.token = None
        self.revision = 0
        self.weather_revision = -1
        self.state = "waiting"
        self.data = self.weather = None

    def primer(self):
        # Some stations read secondary components during auto-start.
        with self.lock:
            data = self.data
            if not data or self.progress.get("stage") != "pages":
                return None
            pid = self.progress.get("pid")
            if not any(r["pid"] == pid and r["auto_start"] for r in data["streams"]):
                return None
            if data["broadcast"]["service"]==161 or any(r["coding"]==12 for r in data["streams"]):
                return data
            entry = [row for row in data["sections"] if row[0] == pid]
            if not entry or sum(len(row[1]) for row in entry) > 256*1024:
                return None
            return dict(data, sections=entry)

    def counters(self):
        with self.lock:
            return dict(self.progress)

    def snapshot(self, since=None, carousel=True, cursor=None):
        with self.lock:
            data = self.data if carousel and since != self.revision else None
            if data and type(cursor) is int and 0 < cursor <= data["cursor"]:
                data = dict(data, sections=[row for n,row in zip(self.numbers,data["sections"]) if n>cursor])
            return dict(state=self.state, revision=self.revision, progress=self.progress, data=data,
                        weather=self.weather if isinstance(since, int) and since < self.weather_revision
                        or since is None else None)

    @contextmanager
    def capture(self, selected, *, watching=None):
        sample = TbsSample.pending(self.sample_dir, selected) if watching is not None else None
        queue, stop, token = Queue(self.queue_size), Event(), object()
        with self.lock:
            self.token = token
            self.progress = {}
            self.revision += 1
            self.data, self.weather, self.state = None, None, "waiting"
        offset = queue_drops = 0

        def feed(chunk):
            nonlocal offset, queue_drops
            if stop.is_set():
                return
            pos = offset
            offset += len(chunk)
            try:
                queue.put_nowait((pos, bytes(chunk)))
            except Full:
                queue_drops += 1  # Never trade the AV path for DSM-CC; the data repeats.

        def work():
            try:
                receiver = _Capture(selected, self.clock, None if sample else self.cache)
                next_publish = monotonic()
                while not stop.is_set():
                    try:
                        pos, chunk = queue.get(timeout=.25)
                    except Empty:
                        pass
                    else:
                        if stop.is_set():
                            break
                        receiver.process(pos, chunk)
                    if monotonic() < next_publish:
                        continue
                    next_publish = monotonic() + .12
                    if sample and not stop.is_set():
                        sample.update(receiver, watching)
                    progress = dict(receiver.progress(), dropped=queue_drops)
                    if sample:
                        progress.update(sampleStatus=sample.status, sampleFiles=sample.saved)
                    if receiver.dirty or progress != self.progress:
                        data = receiver.data()
                        numbers = tuple(n for group in receiver.sections.values() for n,_ in group.values()) if data else ()
                        with self.lock:
                            if self.token is not token:
                                break
                            self.revision += 1
                            self.numbers, self.progress = numbers, progress
                            self.data, self.state = data, receiver.state
                            if receiver.weather is not self.weather:
                                self.weather_revision = self.revision
                                self.weather = receiver.weather
                        receiver.dirty = False
                receiver.remember()
            except Exception:
                LOGGER.exception("Could not read data broadcast")
                with self.lock:
                    if self.token is token:
                        self.data, self.state = None, "unavailable"
                        self.revision += 1
            finally:
                if sample:
                    sample.close()

        worker = Thread(target=work, daemon=True, name="broadcast-carousel")
        worker.start()
        try:
            yield feed
        finally:
            stop.set()
            if sample:
                # Wake idle readers so Windows releases the one-shot file
                # before the next session. Do not wait for a slow disk.
                try:
                    queue.put_nowait((0, b""))
                except Full:
                    pass
                worker.join(timeout=.08)
            # A retired worker cannot publish into the new viewing session.
            with self.lock:
                if self.token is token:
                    self.token = None
                    self.progress = {}
                    self.data, self.weather, self.state = None, None, "waiting"
                    self.revision += 1
