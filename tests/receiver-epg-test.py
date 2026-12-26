from datetime import datetime
from receiver_epg import JST, decoder
PSI = decoder()._psi
WHEN = datetime(2026, 12, 12, 0, 51, 45, tzinfo=JST)


def station(guide, route, sid=None):
    key = route["band"], route["onid"], route["tsid"], sid or route["sid"]
    return next((r for r in guide.snapshot()
                 if tuple(r[k] for k in ("band", "onid", "tsid", "sid")) == key), {})


def num(v):
    return v.to_bytes(2, "big")


def schedule(route, title, *, version=0, table=0x4e, num_section=0, start=WHEN, duration=3600, summary="", extra=b""):
    """A short CRC-valid ARIB EIT row for control-path tests."""
    start = num((start.date() - datetime(1858, 11, 17).date()).days) + bytes.fromhex(start.strftime("%H%M%S"))
    duration = bytes.fromhex(f"{duration // 3600:02d}{duration // 60 % 60:02d}{duration % 60:02d}")
    text = title if isinstance(title, bytes) else (b"\x0e" + title.encode("ascii") if title else b"")
    summary = b"\x0e" + summary.encode("ascii") if summary else b""
    desc = b"jpn" + bytes((len(text),)) + text + bytes((len(summary),)) + summary
    desc = bytes((0x4d, len(desc))) + desc + extra
    slot_end = num_section if table in (0x4e, 0x4f) else 7
    event = num(42) + start + duration + num(0x8000 | len(desc)) + desc
    body = num(route["tsid"]) + num(route["onid"]) + bytes((slot_end, table)) + event
    return PSI.section(table, route["sid"], version, body, number=num_section, last=slot_end)
