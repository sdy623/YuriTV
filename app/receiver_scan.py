"""Board-side scan protocol for the paired Yuri receiver relay."""

import json
import socket
import sys
from time import monotonic, sleep


# First-generation Japanese BS, right-hand polarization, 10.678 GHz LNB.
# Source: tools/isdbs-b2/service/stations/bs-if.tsv.
BS = {
    1_049_480_000: "BS-01", 1_087_840_000: "BS-03", 1_126_200_000: "BS-05",
    1_202_920_000: "BS-09", 1_279_640_000: "BS-13", 1_318_000_000: "BS-15",
    1_394_720_000: "BS-19", 1_433_080_000: "BS-21", 1_471_440_000: "BS-23",
}
POLL = 0.25
STATUS_TIMEOUT = 5
DRAIN_TIMEOUT = 35
MAX_RESPONSE = 2**21  # Same line limit as the Windows receiver SDK.


class ScanError(RuntimeError):
    """The scan did not produce a valid complete result."""

    def __init__(self, message="Scan failed.", *, code="scan_failed"):
        super().__init__(message)
        self.code = code


class ScanCancelled(ScanError):
    """Cancelled by the caller; the previously saved catalog remains usable."""


class ScanDrainError(ScanError):
    """Could not verify the receiver is idle; do not start another job yet."""

    def __init__(self, message, *, code="drain_unconfirmed"):
        super().__init__(message, code=code)


# Known v1 codes from the receiver. Free-form worker reasons can include
# machine-local paths and arguments and must not be sent to the browser.
_RECEIVER_ERRORS = {
    "opt_in_required": "NHK reception is not enabled on the receiver.",
    "busy": "Yuri was taken by another receiver session.",
    "invalid_t_sync": "The receiver sent invalid terrestrial transport packets.",
    "isdbt_media_error": "The receiver lost the terrestrial transport while scanning.",
    "isdbt_preroll_overflow": "The receiver’s terrestrial transport buffer filled during startup.",
    "if_readback": "The receiver did not confirm the requested frequency.",
    "tune_timeout": "The receiver did not finish tuning in time.",
    "waiting_for_hardware_release": "The receiver is still releasing its hardware. Check again before scanning.",
    "invalid_scan_length": "The receiver rejected the number of frequencies in this scan.",
    "invalid_uhf_carrier": "The receiver rejected a UHF frequency in this scan plan.",
    "unsupported_standard": "The receiver no longer supports this broadcast source. Check again.",
    "unsupported_transport": "The receiver does not support terrestrial TS188.",
    "invalid_stream": "The receiver refused the terrestrial transport stream.",
    "wrong_tsid": "The received broadcast has a different transport ID.",
}


def scan_rejection(reason):
    if isinstance(reason, str):
        if reason.startswith("backend: "):
            return ScanError("The tuner backend stopped while checking this frequency.", code="backend_failure")
        if reason in _RECEIVER_ERRORS:
            return ScanError(_RECEIVER_ERRORS[reason], code=reason)
    return ScanError("The receiver rejected the scan without a recognized reason.", code="receiver_rejected")


def confirm_stopped(port, failure):
    try:
        _wait_idle(port)
    except ScanDrainError as drain:
        if isinstance(failure, ScanError) and not isinstance(failure, ScanCancelled):
            raise ScanDrainError(
                f"{failure} The receiver has not confirmed that it stopped; check before retrying.",
                code=failure.code,
            ) from drain
        raise


# Same channel centres as LibreYuriDTV ReceiverRegionControl.cs (13..52).
UHF = {473_142_857 + 6_000_000 * i: f"UHF {i + 13}" for i in range(40)}


def plans(status=None):
    result = {"BS": list(BS)}
    if (status and status.get("t_scan") == "rf-v1" and status.get("t_transport") == "TS188"
            and "ISDB-T" in status.get("standards", [])):
        result["Terrestrial"] = list(UHF)
    return result


class _Wire:
    """Small line reader: unlike socket.makefile, a timed read can be resumed."""

    def __init__(self, port):
        self.socket = socket.create_connection(("127.0.0.1", port), timeout=STATUS_TIMEOUT)
        self.buffer = bytearray()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.socket.close()

    def send(self, command):
        self.socket.settimeout(STATUS_TIMEOUT)
        self.socket.sendall(command.encode("ascii") + b"\n")

    def receive(self, deadline):
        """A complete response, or None on timeout (keep partial bytes)."""
        while True:
            end = self.buffer.find(b"\n")
            if end >= 0:
                line = bytes(self.buffer[:end])
                del self.buffer[:end + 1]
                try:
                    response = json.loads(line)
                except (ValueError, UnicodeError) as exc:
                    raise ScanError("The receiver sent an invalid scan response.", code="invalid_response") from exc
                if not isinstance(response, dict) or type(response.get("ok")) is not bool:
                    raise ScanError("The receiver sent an invalid scan response.", code="invalid_response")
                return response
            remaining = deadline - monotonic()
            if remaining <= 0:
                return None
            if len(self.buffer) >= MAX_RESPONSE:
                raise ScanError("The receiver response exceeded the supported size.", code="invalid_response")
            self.socket.settimeout(remaining)
            try:
                data = self.socket.recv(min(65536, MAX_RESPONSE - len(self.buffer)))
            except TimeoutError:
                return None
            if not data:
                raise EOFError("Receiver connection ended before replying.")
            self.buffer.extend(data)

    def status(self):
        self.send("STATUS")
        state = self.receive(monotonic() + STATUS_TIMEOUT)
        if (not state or not state["ok"]
                or state.get("project") != "LibreYuriTuner"
                or state.get("version") != 1
                or state.get("backend") != "b2"):
            raise ScanError("Could not read a compatible receiver status reply.", code="invalid_status")
        return state


def _idle(state, *, fresh_ok=False):
    # Matches the existing Windows relay preflight. After a scan only a
    # confirmed drain counts, not a reset to the daemon's initial state.
    if (state.get("state") != "idle" or state.get("scanning") is not False
            or (state.get("stream") or {}).get("connected") is not False):
        return False
    if state.get("drained") is True:
        return True
    return (fresh_ok and state.get("session") == 0
            and (state.get("fpga") or {}).get("valid") is False
            and (state.get("transport_total") or {}).get("packets") == 0
            and (state.get("stream_total") or {}).get("payload_bytes_sent") == 0)


def _wait_idle(port):
    deadline = monotonic() + DRAIN_TIMEOUT
    while monotonic() < deadline:
        try:
            with _Wire(port) as check:
                while monotonic() < deadline:
                    if _idle(check.status()):
                        return
                    sleep(POLL)
        except (OSError, EOFError, ScanError):
            sleep(POLL)
    raise ScanDrainError("Yuri has not confirmed that it stopped. Check receiver status before trying again.")


def individual(status):
    # Legacy B2 ends an entire rf-v1 transaction on any worker media error.
    # Newer firmware can isolate the same condition within a single batch.
    return ("Terrestrial" in plans(status) and status.get("daemon") == "yuritunerd"
            and "t_scan_sync" not in status)


def _zero(values, keys):
    return all(type(values.get(k)) is int and values[k] == 0 for k in keys)


def _pre_ts_fault(before, after):
    """Only for a single, drained rf-v1 request. Never infer this from Z alone."""
    old, fpga = before.get("fpga"), after.get("fpga")
    if (after.get("reason") != "isdbt_media_error" or after.get("locked") is not False
            or not isinstance(old, dict) or not isinstance(fpga, dict)
            or type(old.get("valid")) is not bool or fpga.get("valid") is not True
            or type(fpga.get("flags")) is not int or fpga["flags"] != 1
            or not _zero(fpga, ("fifo_peak", "fifo_level", "ddr_occupancy"))):
        return False
    for key in ("epoch", "unexpected_epochs", "ambiguous_gaps"):
        if any(type(f.get(key)) is not int or f[key] < 0 for f in (old, fpga)):
            return False
        if key == "epoch":
            if old["valid"] and fpga[key] == old[key]:
                return False
        elif old[key] != fpga[key]:
            return False
    # ST-02 maps the sticky terrestrial media mask to debug bank 3. Despite
    # the shared satellite field name, 0x10 means marker_bad, not 16 losses.
    run = fpga.get("run")
    if (not isinstance(run, dict) or type(run.get("sync_losses")) is not int
            or type(run.get("rs_bad")) is not int or type(run.get("cycles")) is not int or run["cycles"] <= 0
            or not _zero(run, ("d", "e", "adc_losses", "tmcc_errors", "packets",
                               "head", "tail", "fifo_drops", "malformed", "accepted", "filtered",
                               "ts_drops", "ts_errors", "rx_overruns", "adc_restarts"))):
        return False
    # TSF2 mirrors the single sticky FEC flag into the RS slot. A different
    # pair (or nonempty ring) does not identify the pre-output FEC failure.
    return {(0x10, 0): "marker", (0x02, 1): "fec"}.get((run["sync_losses"], run["rs_bad"]))


def _rows(response, plan, *, terrestrial=False, unverified=None, withheld=None):
    attempts, rows = response.get("attempts"), response.get("channels")
    if not isinstance(attempts, list) or not isinstance(rows, list):
        raise ScanError("The scan ended without complete carrier results.", code="incomplete_results")
    # rf-v1 reports normal misses per frequency, even in a complete scan.
    misses = ("no_lock", "no_pat", "pat_tsid_mismatch", "no_confirmed_network",
              "no_services", "services_not_authorized") if terrestrial else ()
    if len(attempts) != len(plan):
        raise ScanError("The scan ended without complete carrier results.", code="incomplete_results")
    uncertain, restricted = [], []
    for hz, item in zip(plan, attempts):
        if (not isinstance(item, dict) or type(item.get("locked")) is not bool
                or type(item.get("if_hz")) is not int or item["if_hz"] != hz):
            raise ScanError("The receiver returned an invalid frequency result.", code="incomplete_results")
        error = item.get("error")
        if (terrestrial and unverified is not None and error == "sync_unverified"
                and not item["locked"] and _zero(item, ("services", "withheld", "read_packets"))
                and type(item.get("actual_if_hz")) is int and abs(item["actual_if_hz"] - hz) <= 100):
            if item.get("fault") not in (None,"fec"):
                raise ScanError("Unknown signal acquisition fault.", code="incomplete_results")
            uncertain.append(UHF[hz] + (" (FEC)" if item.get("fault") else ""))
        elif terrestrial and error == "services_not_authorized" and withheld is not None:
            restricted.append(UHF[hz])
        elif error and error not in misses:
            raise ScanError("The receiver could not verify a frequency result.", code="incomplete_results")
    locks = {item["if_hz"] for item in attempts if item["locked"] and not item.get("error")}
    out, seen = [], set()
    for row in rows:
        if not isinstance(row, dict):
            raise ScanError("The scan returned an invalid service.", code="invalid_service")
        fields = ("onid", "tsid", "sid", "if_hz", "name")
        onid, tsid, sid, hz, name = (row.get(k) for k in fields)
        if (type(hz) is not int or hz not in locks
                or any(type(x) is not int or not 1 <= x <= 65535 for x in (tsid, sid))):
            raise ScanError("The scan returned an invalid service.", code="invalid_service")
        if onid is None:  # Do not invent an identity or merge it from a stale catalog.
            continue
        if (type(onid) is not int or not 1 <= onid <= 65535
                or not isinstance(name, str) or not name.strip()
                or any(ord(ch) < 32 or ord(ch) == 127 for ch in name)):
            raise ScanError("The scan returned an invalid service.", code="invalid_service")
        if terrestrial and (onid == 4 or row.get("standard", "ISDB-T") != "ISDB-T"):
            raise ScanError("The terrestrial scan returned a different broadcast standard.", code="invalid_service")
        key = (onid, tsid, sid, hz) if terrestrial else (onid, tsid, sid)
        if key in seen:  # Same service is selectable only with an unambiguous route.
            raise ScanError("The scan returned duplicate service identities.", code="invalid_service")
        seen.add(key)
        service = {k: row[k] for k in fields}
        if type(row.get("service_type")) is int and 0 <= row["service_type"] <= 255:
            service["service_type"] = row["service_type"]
        if terrestrial:
            service["standard"] = "ISDB-T"
            if type(row.get("remote_no")) is int and 1 <= row["remote_no"] <= 12:
                service["remote_no"] = row["remote_no"]
        out.append(service)
    if uncertain:
        unverified.extend(uncertain)
    if restricted:
        withheld.extend(restricted)
    return out


def _capture(owner, observer, plan, progress, cancel, labels, *, deadline=None):
    started = monotonic()
    if deadline is None:
        deadline = started + (65 if labels is UHF else 35) * len(plan) + 30
    last_done = 0
    next_poll = started + POLL
    pending_status = False
    observer_ready = observer is not None
    while True:
        if cancel.is_set():
            raise ScanCancelled("Scan cancelled.")
        if monotonic() >= deadline:
            raise ScanError("The channel scan did not finish before the receiver deadline.", code="scan_timeout")
        result = owner.receive(min(deadline, monotonic() + POLL))
        if result is not None:
            return result
        if not observer_ready:
            continue
        # Allow at most one in-flight STATUS, so a slow shared connection
        # doesn't delay cancellation or enqueue background requests.
        try:
            if not pending_status and monotonic() >= next_poll:
                observer.send("STATUS")
                pending_status = True
            if not pending_status:
                continue
            state = observer.receive(monotonic() + 0.02)
        except (OSError, EOFError, ScanError):
            observer_ready = False  # A monitor failure is not a SCAN failure.
            continue
        if state is None:
            continue
        pending_status = False
        next_poll = monotonic() + POLL
        hz = state.get("requested_rf_hz" if labels is UHF else "requested_if_hz")
        if state.get("scanning") is not True or hz not in plan:
            continue
        done = plan.index(hz)
        if done > last_done:
            last_done = done
            progress(done, len(plan), labels[hz], None if labels is UHF else 0)
        if labels is UHF and state.get("t_recovering") is True and done==last_done:
            progress(done, len(plan), labels[hz]+" · Reacquiring", None)


def _media_failure(after):
    # Preserve the last acquisition's evidence before the next check or tune
    # replaces it. The web UI receives bounded numeric data, never raw STATUS.
    error = scan_rejection("isdbt_media_error")
    fpga = after.get("fpga")
    if not isinstance(fpga, dict) or fpga.get("valid") is not True:
        return error
    run = fpga.get("run")
    if not isinstance(run, dict):
        return error
    values = []
    for key, title in (("sync_losses", "T flags"), ("packets", "TS packets"),
                       ("fifo_drops", "FIFO drops"), ("malformed", "Bad records")):
        value = run.get(key)
        if type(value) is int and 0 <= value < 2**64:
            values.append(f"{title}: " + (f"0x{value:02X}" if key == "sync_losses" else str(value)))
    return ScanError(f"{error} " + " · ".join(values), code=error.code) if values else error


def _probe_uhf(owner, status, hz, progress, cancel, deadline, withheld):
    if cancel.is_set():
        raise ScanCancelled("Scan cancelled.")
    owner.send(f"SCAN T {hz}")
    reply = _capture(owner, None, [hz], progress, cancel, UHF, deadline=deadline)
    if not reply["ok"] and reply.get("error") != "isdbt_media_error":
        raise scan_rejection(reply.get("error"))
    # A SCAN reply follows STOP / final DMA drain / ACK. Confirm that the
    # status belongs to our request before any subsequent SCAN (even retry).
    after = owner.status()
    if not _idle(after):
        raise ScanDrainError("The receiver did not confirm release after checking this frequency.")
    if (not individual(after) or not _zero(after, ("session", "tsid", "sid"))
            or after.get("requested_if_hz") != hz or after.get("requested_rf_hz") not in (None, hz)):
        raise ScanError("The receiver status no longer matches this scan.", code="invalid_status")
    if reply["ok"]:
        return after, _rows(reply, [hz], terrestrial=True, withheld=withheld), None
    fault = _pre_ts_fault(status, after)
    if not fault or reply.get("channels") or reply.get("attempts"):
        raise _media_failure(after)
    return after, [], fault


def _single_uhf(owner, status, plan, progress, cancel, unverified, withheld):
    """Older rf-v1 releases T on STOP. Do not request another full DFX cycle."""
    rows = []
    for index, hz in enumerate(plan):
        progress(index, len(plan), UHF[hz], len(rows))
        status, found, fault = _probe_uhf(owner, status, hz, progress, cancel, monotonic()+95, withheld)
        if fault:
            unverified.append(UHF[hz] + (" (FEC)" if fault=="fec" else ""))
        rows.extend(found)
    return rows


def scan(port, band, progress, cancel, *, capabilities=None, unverified=None, withheld=None):
    """Return complete discovered rows, or raise ScanCancelled/ScanError.

    port is the authenticated loopback relay already owned by Studio.
    progress(done, total, carrier_label, found) reports 0-based carriers
    completed and the current carrier. Pass a list for unverified to opt in
    to reporting isolated sync faults separately from ordinary misses.
    The caller owns persistence and must still honor cancel before committing.
    """
    if band not in plans(capabilities):
        raise ScanError("This receiver has not advertised this scan mode.", code="unsupported_scan")
    if type(port) is not int or not 1 <= port <= 65535:
        raise ValueError("The receiver relay needs a local TCP port.")
    if cancel.is_set():
        raise ScanCancelled("Scan cancelled.")
    terrestrial = band == 'Terrestrial'
    labels = UHF if terrestrial else BS
    plan = list(labels)
    attempted = False
    rejected = False
    try:
        with _Wire(port) as owner:
            status = owner.status()
            if band not in plans(status):
                raise ScanError("Receiver scan capabilities changed. Check again.", code="unsupported_scan")
            if not _idle(status, fresh_ok=True):
                raise ScanError("Yuri is busy or has not drained. Stop the other receiver session first.", code="busy")
            if terrestrial and unverified is not None and individual(status):
                attempted = True
                try:
                    rows = _single_uhf(owner, status, plan, progress, cancel, unverified, withheld)
                except ScanError as exc:
                    rejected = exc.code == "busy"
                    raise
                attempted = False  # Release checked on every completed carrier.
            else:
                progress(0, len(plan), labels[plan[0]], None if terrestrial else 0)
                if cancel.is_set():
                    raise ScanCancelled("Scan cancelled.")
                with _Wire(port) as observer:
                    if cancel.is_set():
                        raise ScanCancelled("Scan cancelled.")
                    attempted = True
                    owner.send(("SCAN T " if terrestrial else "SCAN ") + " ".join(map(str, plan)))
                    result = _capture(owner, observer, plan, progress, cancel, labels)
                if not result["ok"]:
                    reason = result.get("error")
                    # Another owner may have acquired the daemon after preflight.
                    rejected = reason == "busy"
                    raise scan_rejection(reason)
                isolated = terrestrial and status.get("t_scan_sync") == "isolated-v1"
                rows = _rows(result, plan, terrestrial=terrestrial, withheld=withheld,
                             unverified=unverified if isolated else None)
    except (OSError, EOFError) as exc:
        raise ScanError("Lost the connection to the receiver during channel setup.", code="connection_lost") from exc
    finally:
        if attempted and not rejected:
            # Closing the owner stops its operation without a global STOP on a new socket.
            confirm_stopped(port, sys.exc_info()[1])
    if cancel.is_set():
        raise ScanCancelled("Scan cancelled.")
    progress(len(plan), len(plan), "", len(rows))
    return rows
