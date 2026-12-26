"""Read station names and EIT from an already tuned TS. Never open a tuner.

The live ingest thread only offers immutable, aligned blocks to a bounded queue.
The StationGuide decoder validates sections, continuity, CRC and ARIB text.
No recordings, guessed programme rows or remote services fill this guide.
"""
from collections import Counter, OrderedDict
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from importlib.util import module_from_spec, spec_from_file_location
import json
import logging
from tempfile import NamedTemporaryFile
from pathlib import Path
from queue import Empty, Full, Queue
from threading import Event, Lock, Thread
from time import monotonic
from receiver_ground import nhk_service


ROOT = Path(__file__).resolve().parent
JST = timezone(timedelta(hours=9))
MAX_SLOTS = 16384
EIT = (0x12, 0x26, 0x27)
PIDS = (0, 0x11, *EIT)
MAX_NAMES = 256
LOOKAHEAD = timedelta(days=8)
LOGGER = logging.getLogger(__name__)

# STD-B24 additional Kanji and symbols. 0 = unassigned or legacy PUA only.
# Code point data adapted from libaribcaption b24_gaiji_table.hpp:
# Copyright (C) 2021 magicxqq <xqq@xqq.im>. All rights reserved.
#
# Permission to use, copy, modify, and distribute this software for any
# purpose with or without fee is hereby granted, provided that the above
# copyright notice and this permission notice appear in all copies.
#
# THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
# WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
# MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
# ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
# WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
# ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
# OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
ADDITIONAL_KANJI = (
    "㐂𠅘份仿侚俉傜儞冼㔟匇卡"
    "卬詹𠮷呍咖咜咩唎啊噲囤圳"
    "圴塚墀姤娣婕寬﨑㟢庬弴彅"
    "德怗恵愰昤曈曙曺曻桒鿄椑"
    "椻橅檑櫛𣏌𣏾𣗄毱泠洮海涿"
    "淊淸渚潞濹灤𤋮𤋮煇燁爀玟"
    "玨珉珖琛琡琢琦琪琬琹瑋㻚"
    "畵疁睲䂓磈磠祇禮鿆䄃鿅秚"
    "稞筿簱䉤綋羡脘脺舘芮葛蓜"
    "蓬蕙藎蝕蟬蠋裵角諶跎辻迶"
    "郝鄧鄭醲鈳銈錡鍈閒雞餃饀"
    "髙鯖鷗麴麵"
)
ADDITIONAL_SYMBOLS = (
    # Row 90
    0x26CC, 0x26CD, 0x2757, 0x26CF, 0x26D0, 0x26D1, 0, 0x26D2, 0x26D5, 0x26D3, 0x26D4, 0,
    0, 0, 0, 0x1F17F, 0x1F18A, 0, 0, 0x26D6, 0x26D7, 0x26D8, 0x26D9, 0x26DA,
    0x26DB, 0x26DC, 0x26DD, 0x26DE, 0x26DF, 0x26E0, 0x26E1, 0x2B55, 0x3248, 0x3249, 0x324A, 0x324B,
    0x324C, 0x324D, 0x324E, 0x324F, 0, 0, 0, 0, 0x2491, 0x2492, 0x2493, 0x1F14A,
    0x1F14C, 0x1F13F, 0x1F146, 0x1F14B, 0x1F210, 0x1F211, 0x1F212, 0x1F213, 0x1F142, 0x1F214, 0x1F215, 0x1F216,
    0x1F14D, 0x1F131, 0x1F13D, 0x2B1B, 0x2B24, 0x1F217, 0x1F218, 0x1F219, 0x1F21A, 0x1F21B, 0x26BF, 0x1F21C,
    0x1F21D, 0x1F21E, 0x1F21F, 0x1F220, 0x1F221, 0x1F222, 0x1F223, 0x1F224, 0x1F225, 0x1F14E, 0x3299, 0x1F200,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    # Row 91
    0x26E3, 0x2B56, 0x2B57, 0x2B58, 0x2B59, 0x2613, 0x328B, 0x3012, 0x26E8, 0x3246, 0x3245, 0x26E9,
    0xFD6, 0x26EA, 0x26EB, 0x26EC, 0x2668, 0x26ED, 0x26EE, 0x26EF, 0x2693, 0x2708, 0x26F0, 0x26F1,
    0x26F2, 0x26F3, 0x26F4, 0x26F5, 0x1F157, 0x24B9, 0x24C8, 0x26F6, 0x1F15F, 0x1F18B, 0x1F18D, 0x1F18C,
    0x1F179, 0x26F7, 0x26F8, 0x26F9, 0x26FA, 0x1F17B, 0x260E, 0x26FB, 0x26FC, 0x26FD, 0x26FE, 0x1F17C,
    0x26FF, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    # Row 92
    0x27A1, 0x2B05, 0x2B06, 0x2B07, 0x2B2F, 0x2B2E, 0x5E74, 0x6708, 0x65E5, 0x5186, 0x33A1, 0x33A5,
    0x339D, 0x33A0, 0x33A4, 0x1F100, 0x2488, 0x2489, 0x248A, 0x248B, 0x248C, 0x248D, 0x248E, 0x248F,
    0x2490, 0x6C0F, 0x526F, 0x5143, 0x6545, 0x524D, 0x65B0, 0x1F101, 0x1F102, 0x1F103, 0x1F104, 0x1F105,
    0x1F106, 0x1F107, 0x1F108, 0x1F109, 0x1F10A, 0x3233, 0x3236, 0x3232, 0x3231, 0x3239, 0x3244, 0x25B6,
    0x25C0, 0x3016, 0x3017, 0x27D0, 0xB2, 0xB3, 0x1F12D, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0x1F12C, 0x1F12B, 0x3247, 0x1F190, 0x1F226, 0x213B, 0, 0, 0,
    # Row 93
    0x322A, 0x322B, 0x322C, 0x322D, 0x322E, 0x322F, 0x3230, 0x3237, 0x337E, 0x337D, 0x337C, 0x337B,
    0x2116, 0x2121, 0x3036, 0x26BE, 0x1F240, 0x1F241, 0x1F242, 0x1F243, 0x1F244, 0x1F245, 0x1F246, 0x1F247,
    0x1F248, 0x1F12A, 0x1F227, 0x1F228, 0x1F229, 0x1F214, 0x1F22A, 0x1F22B, 0x1F22C, 0x1F22D, 0x1F22E, 0x1F22F,
    0x1F230, 0x1F231, 0x2113, 0x338F, 0x3390, 0x33CA, 0x339E, 0x33A2, 0x3371, 0, 0, 0xBD,
    0x2189, 0x2153, 0x2154, 0xBC, 0xBE, 0x2155, 0x2156, 0x2157, 0x2158, 0x2159, 0x215A, 0x2150,
    0x215B, 0x2151, 0x2152, 0x2600, 0x2601, 0x2602, 0x26C4, 0x2616, 0x2617, 0x26C9, 0x26CA, 0x2666,
    0x2665, 0x2663, 0x2660, 0x26CB, 0x2A00, 0x203C, 0x2049, 0x26C5, 0x2614, 0x26C6, 0x2603, 0x26C7,
    0x26A1, 0x26C8, 0, 0x269E, 0x269F, 0x266C, 0x260E, 0, 0, 0,
    # Row 94
    0x2160, 0x2161, 0x2162, 0x2163, 0x2164, 0x2165, 0x2166, 0x2167, 0x2168, 0x2169, 0x216A, 0x216B,
    0x2470, 0x2471, 0x2472, 0x2473, 0x2474, 0x2475, 0x2476, 0x2477, 0x2478, 0x2479, 0x247A, 0x247B,
    0x247C, 0x247D, 0x247E, 0x247F, 0x3251, 0x3252, 0x3253, 0x3254, 0x1F110, 0x1F111, 0x1F112, 0x1F113,
    0x1F114, 0x1F115, 0x1F116, 0x1F117, 0x1F118, 0x1F119, 0x1F11A, 0x1F11B, 0x1F11C, 0x1F11D, 0x1F11E, 0x1F11F,
    0x1F120, 0x1F121, 0x1F122, 0x1F123, 0x1F124, 0x1F125, 0x1F126, 0x1F127, 0x1F128, 0x1F129, 0x3255, 0x3256,
    0x3257, 0x3258, 0x3259, 0x325A, 0x2460, 0x2461, 0x2462, 0x2463, 0x2464, 0x2465, 0x2466, 0x2467,
    0x2468, 0x2469, 0x246A, 0x246B, 0x246C, 0x246D, 0x246E, 0x246F, 0x2776, 0x2777, 0x2778, 0x2779,
    0x277A, 0x277B, 0x277C, 0x277D, 0x277E, 0x277F, 0x24EB, 0x24EC, 0x325B, 0,
)


@lru_cache(maxsize=1)
def decoder():
    local = ROOT / "_receiver/_guide_si.py"
    spec = spec_from_file_location("_studio_guide_si", local)
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    # Extend only Studio's private SI decoder. JIS X 0213 planes and DRCS
    # keep their existing designations, even when their byte pairs coincide.
    module._MARKS.update({(0x75 + i // 94) * 256 + 0x21 + i % 94: ord(char)
                          for i, char in enumerate(ADDITIONAL_KANJI)})
    for i, point in enumerate(ADDITIONAL_SYMBOLS):
        if point:
            module._MARKS.setdefault((0x7A + i // 94) * 256 + 0x21 + i % 94, point)
    # _guide_si has its own private PSI module. Use the same native-speed
    # MPEG checksum as DSM-CC, including when restoring a week of listings.
    from receiver_bml import mpeg_crc
    module._psi.crc32 = mpeg_crc
    return module


def _components(section):
    """Video and common-event targets from the same EIT section, including old caches."""
    offset = 14
    end = len(section) - 4
    source = int.from_bytes(section[3:5], "big")
    result = {}
    while offset + 12 <= end:
        eid = int.from_bytes(section[offset:offset+2], "big")
        stop = offset + 12 + (int.from_bytes(section[offset+10:offset+12], "big") & 4095)
        if stop > end:
            raise ValueError("Invalid event descriptors")
        meta = {"restricted":bool(section[offset+10] & 16)}
        for tag, body in decoder()._psi._descriptors(section[offset+12:stop]):
            if tag == 0x54:
                meta.setdefault("codes", []).extend(body[i:i+2].hex() for i in range(0,len(body)-1,2))
            if tag == 0x50 and len(body) >= 6 and body[0] & 15 == 1 and body[2] == 0:
                mode = {0:"480i", 0xA:"480p", 0xB:"1080i", 0xC:"720p", 0xE:"1080p"}.get(body[1] >> 4)
                if mode and 1 <= (body[1] & 15) <= 4:
                    meta["video"] = mode
                    meta["shape"] = body[1] & 15
            if tag == 0xc4 and len(body)>=9 and body[0]&15 == 2:
                meta.setdefault("audio",[]).append(dict(mode=body[1]&31,main=bool(body[5]&64),
                    rate=(None,16,22.05,24,None,32,44.1,48)[body[5]>>1&7],codec=body[3]))
            # STD-B10 0xD6 type 1 only. Relay/movement groups are not simulcasts.
            if tag == 0xD6 and body and body[0] >> 4 == 1 and len(body) >= 1+4*(body[0]&15):
                members = [(int.from_bytes(body[i:i+2],"big"), int.from_bytes(body[i+2:i+4],"big"))
                           for i in range(1, 1+4*(body[0]&15), 4)]
                if (source, eid) in members and len(members)>1:
                    meta["shared"] = [(sid, ident) for sid, ident in members if sid != source]
        result[eid] = meta
        offset = stop
    return result


def midnight(now):
    return now.astimezone(JST).replace(hour=0, minute=0, second=0, microsecond=0)


def _event(raw, now):
    title = (raw["title"] or "").strip()
    start = raw["start_jst"]
    duration = raw["duration_s"]
    desc = (raw["description"] or "").strip()
    if not title.strip("\ufffd "):
        title = ""
    if (not title and not desc) or not start or not duration:
        return None
    begin = datetime.fromisoformat(start)
    finish = begin + timedelta(seconds=duration)
    if finish <= midnight(now) or begin >= now + LOOKAHEAD:
        return None
    minute = begin.hour * 60 + begin.minute
    return (
        begin, finish, {
            "id": raw["event_id"],
            "date": begin.date().isoformat(),
            "start": minute,
            "end": minute + (begin.second + duration + 59) // 60,
            "title": title,
            "description": desc,
            "text": desc,
            "textComplete": raw["text_complete"],
            "codes": raw.get("codes", []),
            **{field:raw[field] for field in ("video","shared","shape","audio","restricted") if field in raw},
            "source": raw["kind"],
            "actual": raw["actual"],
        },
    )


class Guide:
    """Rolling broadcast guide, scoped to one paired receiver."""

    def __init__(self, *, clock=lambda: datetime.now(JST), queue_size=32, allow_nhk=False):
        self.allow_nhk = allow_nhk
        self._clock = clock
        self._queue_size = queue_size
        self._lock = Lock()
        self._sections = OrderedDict()
        self._versions = {}
        self._names = OrderedDict()
        self._blocked = set()
        self._stats = Counter()
        self._catalog = None
        self._file = None
        self._writing = Lock()
        self._saved = self._revision = 0
        self._next_write = 0

    def _allowed(self, onid, tsid, sid, name=""):
        if not nhk_service(onid, tsid, sid, name):
            return True
        band = "BS" if onid == 4 else "Terrestrial"
        return self.allow_nhk and (band, onid, tsid, sid) in (self._catalog or ())

    def bind(self, file, channels):
        # Only exact catalogue matches may contribute EIT-other on terrestrial.
        catalog = frozenset((band, r["onid"], r["tsid"], r["sid"])
                            for band, rows in channels.items() for r in rows)
        previous, self._catalog = self._catalog, catalog
        if self._file == file:
            if previous != catalog and self._sections:
                self._revision += 1
                self.save(final=True)
            return
        self._file = file
        if not file.is_file():
            return
        try:
            if file.stat().st_size > 64*1024*1024:
                raise ValueError("guide cache too large")
            saved = json.loads(file.read_bytes())
            now = self._clock()
            if saved["schema"] != 1 or not 0 <= now.timestamp()-saved["at"] < LOOKAHEAD.total_seconds():
                return
            sections, versions = OrderedDict(), {}
            for key, version, raw, items in saved["sections"][-MAX_SLOTS:]:
                key = tuple(key)
                band,onid,tsid,sid,pid,tid,num = key
                if key[:4] not in self._catalog or not self._allowed(onid,tsid,sid) or pid not in EIT:
                    continue
                data = bytes.fromhex(raw)
                if len(data)<18 or decoder()._psi.crc32(data):
                    continue
                metadata = _components(data)
                recovered = {}
                if any("\ufffd" in e["title"] or "\ufffd" in e["description"] for _, _, e in items):
                    # Repair only from the original CRC-checked EIT. Never infer
                    # spelling from other services, programme titles or names.
                    dec = decoder()
                    try:
                        hdr, rows = dec._eit(data, dec._header(data, 0))
                        if (hdr["onid"], hdr["tsid"], hdr["sid"]) == (onid, tsid, sid):
                            for row in rows:
                                parsed = _event(row, now)
                                if parsed:
                                    begin, finish, item = parsed
                                    recovered[begin, finish, item["id"]] = item
                    except ValueError:
                        pass  # Retain the previously parsed listing.
                entries = []
                for a,b,event in items:
                    start, end = datetime.fromisoformat(a),datetime.fromisoformat(b)
                    if not start < end or end <= midnight(now) or start >= now+LOOKAHEAD:
                        continue
                    if (event["date"] != start.date().isoformat() or
                        not all(isinstance(event[k],str) for k in ("description","text","title")) or
                        not all(type(event[k]) is int for k in ("id","start","end")) or
                        not all(type(event[k]) is bool for k in ("actual","textComplete")) or
                        not isinstance(event["codes"],list) or event["source"] not in ("schedule","pf")):
                        raise ValueError("invalid event")
                    original = recovered.get((start, end, event["id"]))
                    if original and ("\ufffd" in event["title"] or "\ufffd" in event["description"]):
                        for field in ("title", "description"):
                            if event[field].count("\ufffd") > original[field].count("\ufffd") and original[field]:
                                if field == "description" and event["text"] == event[field]:
                                    event["text"] = original[field]
                                event[field] = original[field]
                        event["textComplete"] = original["textComplete"] and "\ufffd" not in (
                            event["title"] + event["description"] + event["text"])
                    event.pop("shared",None)
                    event.pop("video",None)
                    event.update(metadata.get(event["id"], {}))
                    entries.append((start,end,event))
                if entries:
                    sections[key] = (data,tuple(entries))
                    versions[key[:-1]] = (int(version),float("-inf"))
            self._sections, self._versions = sections, versions
            self._revision = self._saved = int(bool(sections))
        except (OSError,ValueError,KeyError,TypeError,OverflowError):
            self._stats["cache_errors"] += 1

    def token(self):
        return f"{self._revision}:{int(self._clock().timestamp()//60)}"

    def save(self, *, final=False):
        if not self._file or self._saved == self._revision or not final and monotonic()<self._next_write:
            return
        # Only background guide consumers write. Never serialize under the player lock.
        with self._writing:
            if self._saved == self._revision:
                return
            self._next_write = monotonic()+15
            with self._lock:
                revision = self._revision
                sections = [(k,self._versions[k[:-1]][0],raw,items)
                            for k,(raw,items) in self._sections.items()
                            if items and k[:4] in self._catalog and k[:4] not in self._blocked]
            now = self._clock()
            today = midnight(now)
            try:
                self._file.parent.mkdir(parents=True,exist_ok=True)
                with NamedTemporaryFile(mode="w",encoding="utf-8",dir=self._file.parent,
                                        prefix=".guide-",delete=False) as tmp:
                    # The C JSON encoder holds the GIL throughout dumps().
                    # Bound each call, not just the file write, so a large
                    # EIT cache doesn't suspend transport and audio delivery.
                    tmp.write('{"schema":1,"at":'+json.dumps(now.timestamp())+',"sections":[')
                    for i in range(0,len(sections),32):
                        group = [(k,v,raw.hex(),[(a.isoformat(),b.isoformat(),e)
                                  for a,b,e in items if b>today]) for k,v,raw,items in sections[i:i+32]]
                        if i:
                            tmp.write(',')
                        tmp.write(json.dumps(group,ensure_ascii=False,separators=(",",":"))[1:-1])
                    tmp.write(']}')
                Path(tmp.name).replace(self._file)
                self._saved = revision
            except OSError:
                self._stats["cache_errors"] += 1

    def _name(self, key, row):
        name = (row["name"] or "").strip()
        with self._lock:
            if not self._allowed(*key[1:], name):
                if key not in self._blocked:
                    self._revision += 1
                self._blocked.add(key)
                self._names.pop(key, None)
                return
            if not row["name_complete"] or not name:
                return
            before = self._names.get(key)
            if before and before[0] and not row["actual"]:
                return
            if not before or before[1] != name:
                self._revision += 1
            self._names[key] = (row["actual"], name)
            self._names.move_to_end(key)
            if len(self._names) > MAX_NAMES:
                self._names.popitem(last=False)

    def _update(self, key, header, values, raw, pid):
        # Actual/other streams are separate subtables. A late repeat of the old
        # version cannot resurrect a removed event. Same-version contradictions
        # invalidate only the section in conflict.
        table = (*key, pid, header["table_id"])
        slot = (*table, header["section_number"])
        now = self._clock().astimezone(JST)
        events = tuple(x for value in values if (x := _event(value, now)))
        version = header["version"]
        with self._lock:
            changed = False
            before = self._versions.get(table)
            if before is not None:
                prev, last = before
                delta = (version - prev) & 31
                if delta > 15 and monotonic() - last < 120:
                    return
                if version != prev:
                    # P/F rolls every show. Retain only finished events from
                    # superseded versions in non-broadcast (negative) slots.
                    cutoff = midnight(now)
                    for saved in [s for s in self._sections if s[:-1] == table]:
                        body, old = self._sections.pop(saved)
                        changed |= bool(old)
                        past = tuple(x for x in old if cutoff < x[1] <= now)
                        if past:
                            key = (*table, -1 - int(past[0][0].timestamp()) * 256 - (saved[-1] % 256)) if saved[-1]>=0 else saved
                            self._sections[key] = body, past
            self._versions[table] = (version, monotonic())
            previous = self._sections.get(slot)
            if previous and previous[0] == raw:
                self._sections.move_to_end(slot)
                return any(e['title'] for _, _, e in events)
            changed |= bool(previous and previous[1])
            if previous and previous[0] != raw:
                self._stats["section_conflicts"] += 1
                raw, events = b"", ()
            self._sections[slot] = (raw, events)
            self._sections.move_to_end(slot)
            if len(self._sections) > MAX_SLOTS:
                old, removed = self._sections.popitem(last=False)
                changed |= bool(removed[1])
                if not any(s[:-1] == old[:-1] for s in self._sections):
                    self._versions.pop(old[:-1], None)
            if changed or events:
                self._revision += 1
            return any(e['title'] for _, _, e in events)

    def snapshot(self):
        """Currently airing and future events, keyed to real broadcast identities.

        Timestamps are from received ARIB EIT, not derived from the playback
        cursor. End minutes may extend past midnight relative to event.date.
        """
        now = self._clock().astimezone(JST)
        with self._lock:
            names = dict(self._names)
            sections = [(s[:4], s[4], items) for s, (_, items) in self._sections.items() if items]
            blocked = set(self._blocked)

        start, limit = midnight(now), now + LOOKAHEAD
        stations = {}
        for key, pid, candidates in sections:
            if key in blocked:
                continue
            for begin, finish, data in candidates:
                if finish <= start or begin >= limit:
                    continue
                target = stations.setdefault(key, {})
                event_key = data["id"], begin
                rank = (bool(data["title"]), data["source"] == "pf", data["actual"], -EIT.index(pid), data["textComplete"])
                previous = target.get(event_key)
                best = (rank, begin, finish, data)
                alt = previous
                if previous and previous[0] > rank:
                    best, alt = previous, best
                if alt:
                    rank, begin, finish, data = best
                    for field in ("video", "shared","shape","audio","restricted"):
                        if field not in data and field in alt[3]:
                            data = {**data, field:alt[3][field]}
                    if not data["codes"] and alt[3]["codes"]:
                        data = {**data, "codes": alt[3]["codes"]}
                    extra = alt[3]["description"]
                    desc = data["description"]
                    # Extended-only EIT can complete a separately received short
                    # event. Match exactly; don't fill a missing title by guesswork.
                    if extra and (not desc or desc in extra):
                        data = {**data, "description": extra, "text": extra,
                                "textComplete": data["textComplete"] and "\ufffd" not in extra}
                    best = (rank, begin, finish, data)
                target[event_key] = best

        def events_for(key):
            vals = [item for item in stations.get(key, {}).values() if item[0][0]]
            pf_windows = [(a, b) for rank, a, b, _ in vals if rank[1]]
            # A confirmed p/f change supersedes the overlapping schedule row
            # until its next broadcast update.
            return [dict(data) for rank, begin, finish, data in sorted(vals, key=lambda x: (x[1], x[3]["id"]))
                    if rank[1] or not any(begin < b and a < finish for a, b in pf_windows)]

        # A subchannel often carries only p/f. Use explicitly signalled common
        # events within its own multiplex, never a copy of an entire main guide.
        direct = {key:events_for(key) for key in stations}
        shared = {}
        for key, events in direct.items():
            for event in events:
                for sid, eid in event.pop("shared", ()):
                    target = (*key[:3], sid)
                    if target in (self._catalog or ()) and target not in blocked:
                        # The same programme may be HD on one service and SD on another.
                        common = dict(event, id=eid, sharedFrom=key[3])
                        for field in ("video","audio","shape","restricted"):
                            common.pop(field, None)
                        shared.setdefault(target, {})[(event["date"],event["start"],eid)] = common
        result = []
        for band, onid, tsid, sid in sorted((set(stations) | set(names) | set(shared)) - blocked):
            key = band, onid, tsid, sid
            events = direct.get(key, [])
            if key in shared:
                def minute(e):
                    return datetime.fromisoformat(e["date"]).toordinal() * 1440 + e["start"]
                def interval(e):
                    return minute(e), minute(e) + e["end"] - e["start"]
                occupied = [interval(e) for e in events]
                for e in shared[key].values():
                    start, end = interval(e)
                    if not any(start < b and end > a for a,b in occupied):
                        events.append(e)
                events.sort(key=minute)
            if key not in names and not events:
                continue
            row = dict(band=band, onid=onid, tsid=tsid, sid=sid, events=events)
            if key in names:
                row["name"] = names[key][1]
            result.append(row)
        return result

    def has_week(self, row):
        """Dwell hint only: dates with listings do not prove full SI coverage."""
        identity = (row["band"], row["onid"], row["tsid"], row["sid"])
        now = self._clock().astimezone(JST)
        with self._lock:
            sections = [items for key, (_, items) in self._sections.items() if key[:4] == identity]
        dates = {a.date() for items in sections for a, b, e in items if b > now and e["title"]}
        return all(now.date()+timedelta(days=d) in dates for d in range(8))

    def stats(self):
        """Aggregated, small diagnostic counters. Valid sections need not contain a usable event."""
        with self._lock:
            return dict(self._stats)

    def _worker(self, queue, closed, identity):
        band, onid, tsid = identity
        counts = Counter()
        recent = OrderedDict()
        seen_pat = False
        try:
            dec = decoder()
            read = dec.PacketReader(PIDS, counts)
            while True:
                try:
                    block = queue.get(timeout=.1)
                except Empty:
                    if closed.is_set():
                        break
                    continue
                try:
                    for pid, pos, sec in read.block(block):
                        if len(sec) < 12 or not sec[5] & 1 or sec[6] > sec[7]:
                            continue
                        tid = sec[0]
                        if pid == 0 and tid == 0:
                            seen_pat = int.from_bytes(sec[3:5], "big") == tsid
                            if not seen_pat:
                                counts["identity_mismatch"] += 1
                                return
                        if not seen_pat:
                            continue
                        if pid == 0x11 and tid in (0x42, 0x46):
                            target = int.from_bytes(sec[8:10], "big"), int.from_bytes(sec[3:5], "big")
                            sid_bytes = b""
                            actual = tid == 0x42
                        elif pid in EIT and 0x4e <= tid <= 0x6f:
                            target = int.from_bytes(sec[10:12], "big"), int.from_bytes(sec[8:10], "big")
                            sid_bytes = sec[3:5]
                            actual = tid == 0x4e or 0x50 <= tid <= 0x5f
                            if not self._allowed(*target, int.from_bytes(sid_bytes, "big")):
                                continue
                        else:
                            continue
                        if not all(target):
                            continue
                        if actual and target != (onid, tsid):
                            continue
                        if not actual and band == "BS" and target[0] != onid:
                            continue
                        if not actual and band == "Terrestrial" and target != (onid, tsid):
                            if not self._catalog or pid == 0x11 or (band,*target,int.from_bytes(sid_bytes,"big")) not in self._catalog:
                                continue
                        sig = (pid, tid, *target, sid_bytes, sec[6])
                        if recent.get(sig) == sec:
                            continue
                        try:
                            if pid == 0x11:
                                _, rows = dec._station(sec, dec._header(sec, pos))
                                for row in rows:
                                    self._name((band, *target, row["sid"]), row)
                                counts["sdt_sections"] += 1
                            else:
                                hdr, rows = dec._eit(sec, dec._header(sec, pos))
                                metadata = _components(sec)
                                for row in rows:
                                    row.update(metadata.get(row["event_id"], {}))
                                usable = self._update((band, *target, hdr["sid"]), hdr, rows, sec, pid)
                                if usable and target == (onid, tsid):
                                    counts['local_listings'] += 1
                                counts["eit_sections"] += 1
                        except ValueError:
                            counts["section_syntax"] += 1
                            continue
                        recent[sig] = sec
                        recent.move_to_end(sig)
                        if len(recent) > MAX_SLOTS:
                            recent.popitem(last=False)
                    self.save()
                except ValueError:
                    # An isolated damaged block is not a playback failure;
                    # restarting assemblers also prevents joining through loss.
                    counts["framing"] += 1
                    read = dec.PacketReader(PIDS, counts)
        except Exception:
            LOGGER.exception("Local guide extraction stopped")
            counts["worker_failures"] += 1
        finally:
            with self._lock:
                self._stats.update(counts)
            self.save(final=True)

    @contextmanager
    def capture(self, selected, *, wait=False):
        """Offer TS188 blocks before video remux; never wait on the guide thread."""
        identity = selected["band"], selected["onid"], selected["tsid"]
        queue = Queue(maxsize=self._queue_size)
        closed = Event()
        d = 0

        def feed(chunk):
            nonlocal d
            if not closed.is_set() and chunk:
                try:
                    queue.put_nowait(chunk)
                except Full:
                    d += 1

        try:
            worker = Thread(target=self._worker, args=(queue, closed, identity),
                            daemon=not bool(self._file), name="yuri-guide")
            worker.start()
        except RuntimeError:
            worker = None
            closed.set()
        try:
            yield feed
        finally:
            closed.set()
            if wait and worker:
                worker.join()
            if d:
                with self._lock:
                    self._stats["dropped_blocks"] += d
