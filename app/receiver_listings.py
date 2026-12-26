"""Shared saved-route planning, plus the paired receiver's idle-only guide refresh."""
import sys
from time import monotonic

import receiver_ground as dtt
import receiver_scan as wire


def routes(rows):
    # Subchannels share one TS. BS can carry different transports on one IF.
    unique = {}
    for row in rows:
        key = row["band"], row["onid"], row["tsid"]
        if key not in unique or row["sid"] < unique[key]["sid"]:
            unique[key] = row
    return sorted(unique.values(), key=lambda r: (r["if_hz"], r["tsid"]))


def plan(channels, band, dual):
    # One contiguous terrestrial pass first. Do not bounce between standards.
    bands = ("Terrestrial","BS") if band == "All" else (band,)
    return [row for source in bands if dual or source == "BS"
            for row in routes(channels[source])]


def receive_tables(data, feed, cancel, seconds):
    # STREAM can share a read with the first TS packets.
    buf = data.buffer
    end = monotonic()+seconds
    data.socket.settimeout(wire.POLL)
    while monotonic() < end:
        if cancel.is_set():
            raise wire.ScanCancelled("Guide update stopped.")
        size = len(buf)//188*188
        if size:
            if buf[0] != 0x47:
                raise wire.ScanError("Invalid guide transport.", code="invalid_t_sync")
            feed(bytes(buf[:size]))
            del buf[:size]
        try:
            more = data.socket.recv(65536)
        except TimeoutError:
            continue
        if not more:
            raise wire.ScanError("Guide stream closed.", code="connection_lost")
        buf.extend(more)


def collect(port, rows, guide, cancel, progress, *, seconds=None):
    """No player or card. Hold one control lease, check release even on cancellation."""
    pending = False
    missed = 0
    try:
        with wire._Wire(port) as owner:
            state = owner.status()
            if not wire._idle(state, fresh_ok=True):
                raise wire.ScanError("Receiver is busy.", code="busy")
            for index, row in enumerate(rows):
                if cancel.is_set():
                    raise wire.ScanCancelled("Guide update stopped.")
                progress(index, row["name"])
                hz,tsid,sid = row["if_hz"], row["tsid"], row["sid"]
                ground = row["band"] == "Terrestrial"
                with wire._Wire(port) as data:
                    check = data.status()
                    if ground and not (dtt.supported(state) and dtt.supported(check)):
                        raise wire.ScanError("Terrestrial reception unavailable.", code="unsupported_standard")
                    if cancel.is_set():
                        raise wire.ScanCancelled("Guide update stopped.")
                    pending = True
                    owner.send(f"TUNE T {hz} {tsid} {sid} TS188" if ground else f"TUNE {hz} {tsid} {sid}")
                    answer = dtt._receive(owner,cancel,65)
                    if not answer["ok"]:
                        reason = answer.get("error")
                        if reason == "busy":
                            pending = False
                        if reason in ("no_lock","service_not_found") and wire._idle(owner.status()):
                            pending = False
                            missed += 1
                            continue
                        raise wire.scan_rejection(reason)
                    session = answer.get("session")
                    if (type(session) is not int or not 1 <= session <= 0xffffffff or
                        answer.get("locked") is False or answer.get("onid") not in (None, row["onid"]) or
                        (answer.get("rf_hz" if ground else "if_hz"),answer.get("tsid"),answer.get("sid")) != (hz,tsid,sid)
                        or ground and (answer.get("standard"), answer.get("transport")) != ("ISDB-T","TS188")):
                        raise wire.ScanError("Guide transport mismatch.", code="invalid_session")
                    data.send(f"STREAM {session}")
                    ready = dtt._receive(data,cancel,6)
                    if not ready["ok"]:
                        raise wire.scan_rejection(ready.get("error"))
                    before = guide.stats().get("local_listings",0)
                    with guide.capture(row, wait=True) as feed:
                        receive_tables(data,feed,cancel,30 if seconds is None else seconds)
                        # Only explicit guide updates can extend their dwell.
                        # Keep this same STREAM, without a second tune or card access.
                        if seconds is None and not cancel.is_set() and not guide.has_week(row):
                            receive_tables(data,feed,cancel,30)
                    if guide.stats().get("local_listings",0)==before:
                        missed += 1
            if pending:
                owner.send("STOP")
                if not dtt._receive(owner,cancel,35)["ok"]:
                    raise wire.ScanDrainError("Receiver did not acknowledge stopping.")
    except (OSError,EOFError,ValueError) as exc:
        raise wire.ScanError("Guide reception interrupted.", code="connection_lost") from exc
    finally:
        if pending:
            wire.confirm_stopped(port,sys.exc_info()[1])
    return missed
