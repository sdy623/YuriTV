"""ST-02 terrestrial discovery. Hints are probe targets, never results.

Legacy service: tune a known programme per RF, let the board recover the full
TS, read just the PSI, and advance on the same control connection. New service:
submit one UHF batch only if explicitly advertised. Neither path runs the player.
"""
import csv
from functools import lru_cache
import importlib.util
import json
import sys
import unicodedata
from pathlib import Path
from time import monotonic

import receiver_scan as wire

ROOT = Path(__file__).resolve().parent
VENDOR = ROOT / "_receiver"
INDEX = "LibreYuriDTV-terrestrial-service-index.tsv"
SUPPLEMENT = "LibreYuriDTV-terrestrial-service-index-supplement.tsv"


def nhk_service(onid, tsid, sid, name=""):
    # The Tokyo and BS entries often arrive as "SID n" before SDT.
    label = unicodedata.normalize("NFKC", name).upper().replace(" ", "")
    return ("NHK" in label or "日本放送協会" in label or tsid in (32736, 32737)
            or onid == 4 and (tsid == 0x40F1 or 100 <= sid < 110 or 700 <= sid < 710))


def is_nhk(row):
    return nhk_service(row["onid"], row["tsid"], row["sid"], row.get("name", ""))


def regional_seeds():
    return json.loads((VENDOR / "regional.json").read_bytes())


@lru_cache(maxsize=2)
def _labels(index=INDEX):
    directory = VENDOR
    with (directory / index).open(encoding="utf-8-sig") as src:
        records = csv.DictReader((line for line in src if not line.startswith("#")), delimiter="\t")
        return {(int(r["network_id"]), int(r["transport_stream_id"]), int(r["service_id"])):
                (r["service_name"], r["logical_channel_number"]) for r in records}


def identify(row, *, allow_nhk=False):
    """Only decorate an already observed service, never infer a tune route."""
    key = row["onid"], row["tsid"], row["sid"]
    name, number = _labels().get(key, ("", ""))
    if allow_nhk and not name:
        # The optional reference identifies observed services only; never
        # create a route or deduce unobserved secondary channels from it.
        name, number = _labels(SUPPLEMENT).get(key, ("", ""))
    # Some indexes only contain the main service. The low three bits select
    # the television service within this exact terrestrial broadcaster.
    sub = row["sid"] & 7
    if sub and not row["sid"] & 0x180 and (not name or not number):
        main, first = _labels().get((row["onid"], row["tsid"], row["sid"] - sub), ("", ""))
        if len(first) == 3 and first.isdecimal() and first.endswith("1"):
            name = name or main
            number = number or f"{int(first) + sub:03}"
    if name and row["name"] in (f"SID {row['sid']}", f"Service {row['sid']}"):
        row["name"] = name
    if number.isdecimal() and len(number) == 3:
        row["number"] = number
    return row


@lru_cache(maxsize=1)
def psi():
    # Directly reuse ST-02's streaming assembler, current-table versioning,
    # CRC-32/MPEG checks, PAT/PMT/SDT and ARIB text decoder. No CAS or playback.
    path = VENDOR / "_psi.py"
    spec = importlib.util.spec_from_file_location("_psi", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def plan(status, saved, history, *, allow_nhk=False):
    if "Terrestrial" in wire.plans(status):
        return "uhf", tuple(wire.UHF)
    probes = known_plan(status, saved, history, allow_nhk=allow_nhk)
    return ("known", probes) if probes else ("", ())


def known_plan(status, saved, history, *, allow_nhk=False):
    if not supported(status):
        return ()
    # Do not retune every subchannel. Preserve actual tuned centres in preference
    # to nominal hints (e.g. J:COM's 503.153514 vs 503.143731 MHz).
    probes = {}
    for source in (saved, history, regional_seeds()):
        for row in sorted(source, key=lambda r: r["sid"]):
            hz = row["if_hz"]
            if not 90_000_000 <= hz <= 770_000_000 or (not allow_nhk and is_nhk(row)):
                continue
            key = (round(hz / 1_000_000), row["tsid"])
            probes.setdefault(key, row)
    return tuple(probes[k] for k in sorted(probes))


def supported(status):
    return status.get("t_transport") == "TS188" and "ISDB-T" in status.get("standards", [])


def _receive(conn, cancel, seconds):
    deadline = monotonic() + seconds
    while monotonic() < deadline:
        if cancel.is_set():
            raise wire.ScanCancelled("Scan cancelled.")
        answer = conn.receive(min(deadline, monotonic() + wire.POLL))
        if answer is not None:
            return answer
    raise wire.ScanError("The receiver did not finish checking a frequency.", code="tune_timeout")


def _tables(data, cancel, expected, feed=None):
    """Record SI only. Stop after two seconds of stable TS or the byte bound."""
    tables = psi().Tables()
    buffer = data.buffer  # STREAM header and the first packets may share a read.
    data.socket.settimeout(wire.POLL)
    deadline, settle, packets = monotonic() + 7, None, 0
    while monotonic() < deadline and packets < 65536:
        if cancel.is_set():
            raise wire.ScanCancelled("Scan cancelled.")
        full = len(buffer) // 188 * 188
        for off in range(0, full, 188):
            if buffer[off] != 0x47:
                raise wire.ScanError("Invalid terrestrial transport sync.", code="invalid_t_sync")
            pid = (buffer[off+1] & 31) << 8 | buffer[off+2]
            if pid in (0, 17) or pid in tables.programs.values():
                tables.feed(bytes(buffer[off:off+188]))
                if tables.tsid not in (None, expected["tsid"]) or tables.onid not in (None, expected["onid"]):
                    raise wire.ScanError("The received transport has a different identity.", code="wrong_tsid")
        if feed and full:
            feed(bytes(buffer[:full]))
        packets += full // 188
        del buffer[:full]
        if tables.onid and expected["sid"] in tables.pmts and settle is None:
            settle = monotonic() + 2
        if settle and monotonic() >= settle:
            break
        try:
            body = data.socket.recv(65536)
        except TimeoutError:
            continue
        if not body:
            raise wire.ScanError("The receiver stream ended during discovery.", code="connection_lost")
        buffer.extend(body)
    if tables.onid is None or expected["sid"] not in tables.pmts:
        raise wire.ScanError("Could not verify the terrestrial service tables. Check reception and retry.", code="unconfirmed_service_tables")
    return tables


def services(tables, anchor):
    for r in tables.services():
        # Omit data-only and one-seg entries from the full-seg TV grid.
        if r["service_type"] not in (None, 1) or not any(
                s["stream_type"] in (0x01, 0x02, 0x10, 0x1b, 0x24) for s in r["streams"]):
            continue
        sid = r["service_id"]
        item = dict(if_hz=anchor["if_hz"], standard="ISDB-T", tsid=r["tsid"],
                    onid=r["original_network_id"], sid=sid, service_type=1,
                    name=r["name"] if r["name_complete"] else f"SID {sid}")
        if sid == anchor["sid"] and anchor.get("remote_no"):
            item["remote_no"] = anchor["remote_no"]
        yield identify(item)


def _known(port, probes, progress, cancel, guide=None):
    pending = False
    results = []
    try:
        with wire._Wire(port) as owner:
            status = owner.status()
            if not supported(status):
                raise wire.ScanError("Terrestrial reception is unavailable. Check again.", code="unsupported_standard")
            if not wire._idle(status, fresh_ok=True):
                raise wire.ScanError("Another viewer is using the receiver or it is still releasing hardware.", code="busy")
            for i, row in enumerate(probes):
                hz, tsid, sid = row["if_hz"], row["tsid"], row["sid"]
                progress(i, len(probes), f"{hz/1e6:.3f} MHz", len(results))
                if cancel.is_set():
                    raise wire.ScanCancelled("Scan cancelled.")
                with wire._Wire(port) as data:
                    # Validate and pre-warm the independent STREAM connection.
                    if not supported(data.status()):
                        raise wire.ScanError("Terrestrial reception is unavailable.", code="unsupported_standard")
                    if cancel.is_set():
                        raise wire.ScanCancelled("Scan cancelled.")
                    pending = True
                    owner.send(f"TUNE T {hz} {tsid} {sid} TS188")
                    answer = _receive(owner, cancel, 65)
                    if not answer["ok"]:
                        reason = answer.get("error")
                        if reason == "busy":
                            pending = False
                            raise wire.scan_rejection(reason)
                        if reason in ("no_lock", "service_not_found", "pat_tsid_mismatch"):
                            if not wire._idle(owner.status()):
                                raise wire.ScanDrainError("Receiver did not finish the previous frequency.")
                            pending = False
                            continue
                        raise wire.scan_rejection(reason)
                    session = answer.get("session")
                    if (type(session) is not int or not 1 <= session <= 0xffffffff or
                            (answer.get("standard"), answer.get("transport")) != ("ISDB-T", "TS188") or
                            (answer.get("rf_hz"), answer.get("tsid"), answer.get("sid")) != (hz, tsid, sid)
                            or answer.get("locked") is False):
                        raise wire.ScanError("The receiver returned a different terrestrial session.", code="invalid_session")
                    data.send(f"STREAM {session}")
                    stream = _receive(data, cancel, 6)
                    if not stream["ok"]:
                        raise wire.scan_rejection(stream.get("error"))
                    if guide:
                        with guide.capture(dict(row,band="Terrestrial")) as feed:
                            results.extend(services(_tables(data, cancel, row, feed), row))
                    else:
                        results.extend(services(_tables(data, cancel, row), row))
            if pending:
                owner.send("STOP")
                if not _receive(owner, cancel, 35)["ok"]:
                    raise wire.ScanDrainError("The receiver did not acknowledge stopping.")
    except (OSError, EOFError, ValueError) as exc:
        raise wire.ScanError("The terrestrial scan was interrupted.", code="connection_lost") from exc
    finally:
        # On loss or cancellation, close our owner, never STOP on a second socket.
        if pending:
            wire.confirm_stopped(port, sys.exc_info()[1])
    progress(len(probes), len(probes), "", len(results))
    return results


def scan_known(port, status, probes, progress, cancel, *, guide=None):
    if cancel.is_set():
        raise wire.ScanCancelled("Scan cancelled.")
    if not supported(status) or not probes:
        raise wire.ScanError("No known terrestrial frequencies are available.", code="unsupported_scan")
    return _known(port, probes, progress, cancel, guide)


def scan(port, status, probes, progress, cancel, *, unverified=None, guide=None, allow_nhk=False, withheld=None):
    if cancel.is_set():
        raise wire.ScanCancelled("Scan cancelled.")
    if "Terrestrial" in wire.plans(status):
        rows = wire.scan(port, "Terrestrial", progress, cancel, capabilities=status, unverified=unverified, withheld=withheld)
        return [identify(r, allow_nhk=allow_nhk) for r in rows if allow_nhk or not is_nhk(r)]
    return scan_known(port, status, probes, progress, cancel, guide=guide)
