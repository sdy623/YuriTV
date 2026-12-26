"""Idle and drain checks from the LibreYuriTuner adapter."""
from time import monotonic, sleep


def ready_status(s, *, require_drain=False):
    fresh = (not s.get("session") and not s.get("fpga", {}).get("valid")
             and not s.get("transport_total", {}).get("packets")
             and not s.get("stream_total", {}).get("payload_bytes_sent"))
    return (s.get("project") == "LibreYuriTuner" and s.get("version") == 1
            and s.get("backend") == "b2" and s.get("state") == "idle"
            and not s.get("stream", {}).get("connected")
            and (s.get("drained") is True or (not require_drain and fresh)))


def wait_for_drain(tuner):
    until = monotonic() + 10
    while monotonic() < until:
        status = tuner.request("STATUS", 3)
        if ready_status(status, require_drain=True):
            return
        sleep(.2)
    raise RuntimeError("Yuri did not confirm drain; do not start another receiving session")
