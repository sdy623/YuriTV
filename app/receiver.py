"""Studio receiver entry. Desktop supports paired and local tuners. Browsing never tunes."""
from contextlib import ExitStack, suppress
from functools import lru_cache
from pathlib import Path
import json
import math
import re
import sys
import time
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import urlopen

import receiver_dvr
import receiver_epg
import receiver_listings
import receiver_ground as dtt
import receiver_link as link
import receiver_bon as bon
import receiver_scan as scanner

PORT = 48761
ROOT = link.ROOT


@lru_cache(maxsize=1)
def reference_data():
    # Use the installed, non-personal station data only. A public build has
    # no forecast station IDs, archived area data, listings or local settings.
    path = ROOT / "receiver-reference.json"
    if not path.is_file():
        return {}, []
    refs = json.loads(path.read_bytes())
    return {int(k): tuple(v) for k, v in refs["logos"].items()}, refs["areas"]


def service_info(r, *, allow_nhk=False):
    ground = r.get("band") == "Terrestrial"
    route = (r["tsid"], None if ground else r["if_hz"])
    logos = reference_data()[0]
    logo_id = r["sid"]
    if ground and logo_id not in logos:
        logo_id &= ~7
    mark = logos.get(logo_id, ())
    known = r["onid"] == (r["tsid"] if ground else 4) and (mark[:2] == route or
            "space" in r and mark[:1] == route[:1])
    row = dict(r, logo=known and (ROOT / f"media/{logo_id}.png").is_file())
    if ground:
        if row["logo"]:
            row["logoSid"] = logo_id
        elif r["onid"] == r["tsid"] == 32327 and logo_id == 27704:
            row["stationMark"] = "チバテレ"
        row = dtt.identify(row, allow_nhk=allow_nhk)
        preset = int(row.get("number", "00")[:2])
        if 1 <= preset <= 12:
            row["remote_no"] = preset
    elif (allow_nhk and row["tsid"] == 0x40F1 and row["sid"] in (101, 102, 103)
          and row["name"] in (f"SID {row['sid']}", f"Service {row['sid']}")):
        row["name"] = "NHK BS"
    elif known and len(mark) > 2 and row["name"] in (f"SID {row['sid']}", f"Service {row['sid']}"):
        row["name"] = mark[2]
    return row


class Refused(Exception):
    pass


def signal_observation(status):
    """Expose only bounded, current-run demodulator samples to the web view."""
    result = {}
    observe = status.get("observe")
    if observe in ("waiting", "available", "unsupported"):
        result["observe"] = observe
    fpga = status.get("fpga")
    if (status.get("state") != "playing" or status.get("locked") is not True
            or not isinstance(fpga, dict) or fpga.get("valid") is not True
            or type(fpga.get("epoch")) is not int):
        return result
    epoch = fpga["epoch"]
    ground = status.get("standard") == "ISDB-T"

    def finite(value):
        return type(value) in (int, float) and -1e12 <= value <= 1e12 and math.isfinite(value)

    def valid(sample, age):
        return (isinstance(sample, dict) and type(sample.get("epoch")) is int
                and sample["epoch"] == epoch and finite(age) and 0 <= age <= 1500)

    symbols, age = status.get("symbols"), status.get("symbol_age_ms")
    if valid(symbols, age):
        source = symbols.get("source")
        correct_standard = ((source == "TST2" and symbols.get("modulation") == "64QAM"
                             and symbols.get("layer") == "B") if ground else
                            (source == "SYM1" and symbols.get("modulation") in (None, "8PSK")))
        points = symbols.get("points")
        if correct_standard and isinstance(points, list) and 0 < len(points) <= 1024 and all(
                isinstance(p, list) and len(p) == 2 and all(finite(v) and abs(v) <= 16 for v in p)
                for p in points):
            info = dict(source=source, epoch=epoch, modulation="64QAM" if ground else "8PSK", points=points)
            if ground:
                info["layer"] = "B"
            for field in ("mer_db", "evm_percent", "first", "last"):
                val = symbols.get(field)
                if finite(val) and (field == "mer_db" or val >= 0):
                    info[field] = val
            result.update(symbols=info, symbol_age_ms=age)

    ber, age = status.get("ber"), status.get("ber_age_ms")
    if valid(ber, age):
        errors, bits, stage = (ber.get(k) for k in ("bit_errors", "bits", "stage"))
        if (stage in ("pre-viterbi", "post-viterbi", "pre-trellis", "post-trellis", "pre-rs", "post-rs")
                and type(errors) is int and type(bits) is int and 0 <= errors <= bits <= 2**53-1 and bits > 0):
            info = dict(stage=stage, bit_errors=errors, bits=bits, epoch=epoch)
            if ground and ber.get("layer") in ("A", "B", "C"):
                info["layer"] = ber["layer"]
            result.update(ber=info, ber_age_ms=age)
    return result


class Receiver:
    def __init__(self, device=link, scan=scanner.scan, ground_scan=dtt.scan, *, sources=None):
        self.device, self.scan, self.ground_scan = device, scan, ground_scan
        self.sources = sources
        self.status, self.probes = {}, ()
        self.lock = threading.RLock()
        self.rev = 0
        self.stop = threading.Event()
        self.job = None
        self.owner = None
        self.stream_lock = threading.Lock()
        self.stack = self.broadcast = self.captions = self.module_cache = None
        self.guide = receiver_epg.Guide()
        self.dvr = receiver_dvr.DVR(self,getattr(device,'STATE',link.STATE)/'Recordings') if device is link or getattr(device,'test_dvr',False) else None
        self.last_guide_token = None
        self.last_events = {}
        self.known = ()
        self.allow_nhk = False
        self.discovery = None
        self.hidden_channels = {}
        self.telemetry = dict(status={}, live=False, timing={}, bytes=0)
        self.channels = {"BS": [], "Terrestrial": []}
        self.terrestrial = []
        self.view = dict(phase="initial", connected=False, available=False,
                         total=len(scanner.BS), dual=False, listed=0,
                         tScan="", tTotal=0, importing=False, keep=0)

    def sample(self, status, live):
        fields = ("rf", "stream", "transport", "transport_total", "fpga", "switch", "locked",
                  "requested_rf_hz", "requested_if_hz", "actual_if_hz", "session", "tsid", "sid",
                  "state", "drained", "signal_db", "standard", "scanning", "backend", "driverLevel",
                  "source_seq_skips", "source_seq_duplicates")
        snapshot = {k: status[k] for k in fields if k in status}
        if live:
            snapshot.update(signal_observation(status))
        self.telemetry.update(status=snapshot, sampledAt=int(time.time()*1000), live=live)

    def broadcast_data(self, request):
        with self.lock:
            replay = self.dvr and self.dvr.replays.get(request.get("owner"))
            if replay:
                reply=replay[0].snapshot(since=request.get('since'),carousel=True,cursor=request.get('cursor'))
                if reply.get('data'):
                    reply['data']=dict(reply['data'],recorded=request['owner'] not in self.dvr.viewers)
                if request['owner'] not in self.dvr.viewers:
                    reply['weather']=None
                return reply
            if not self.owner or self.owner != request.get("owner") or self.view["phase"] != "playing":
                return dict(state="unavailable", revision=0, data=None, weather=None)
            if self.broadcast is None:
                return dict(state="waiting", revision=0, data=None, weather=None)
            reply = self.broadcast.snapshot(since=request.get("since"), carousel=request.get("carousel") is True,
                                            cursor=request.get("cursor"))
            if request.get("prime") is True:
                reply["primer"] = self.broadcast.primer()
            return reply

    def subtitle_data(self, request):
        with self.lock:
            replay = self.dvr and self.dvr.replays.get(request.get("owner"))
            if replay:
                return replay[1].snapshot()
            if not self.owner or self.owner != request.get("owner") or self.view["phase"] != "playing":
                return dict(state="waiting", cues=[])
            return self.captions.snapshot() if self.captions else dict(state="waiting", cues=[])

    def state(self, cached=None, *, incremental=False):
        # snapshot() merges up to a week of SI. Never hold the live output
        # lock across it. A tune/inspect during the merge invalidates the
        # channel binding, so retry before publishing any delta.
        while True:
            with self.lock:
                source, rev = self.guide, self.rev
                token = f"{rev}:{source.token()}"
                if token == cached:
                    return self._state_locked(cached, token, incremental, {})
            guide = {(g["band"], g["onid"], g["tsid"], g["sid"]): g for g in source.snapshot()}
            with self.lock:
                if source is self.guide and rev == self.rev:
                    return self._state_locked(cached, token, incremental, guide)

    def _state_locked(self, cached, token, incremental, guide):
        def with_logos(rows):
            return [service_info(r, allow_nhk=self.allow_nhk) for r in rows]

        channels = {key: with_logos(rows) for key, rows in self.channels.items()}
        # A guide can be several MiB. Send changed stations only to a
        # viewer that has the exact preceding snapshot, on the same JST day.
        day = (int(token.rsplit(":", 1)[1]) + 9*60) // 1440
        delta = incremental and cached and (cached,day) == self.last_guide_token
        current = {}
        for band, rows in channels.items():
            for row in rows:
                match = guide.get((band, row["onid"], row["tsid"], row["sid"]))
                if match:
                    row["events"] = match["events"]
                    if match.get("name"):
                        row["name"] = match["name"]
                if incremental and token != cached:
                    key = (band, *route(row))
                    current[key] = row.get("events", [])
                    if delta and self.last_events.get(key) == current[key]:
                        row.pop("events",None)
                        row["keepEvents"] = True
        if incremental and token != cached:
            self.last_events = current
            self.last_guide_token = token,day
        return dict(self.view, rev=self.rev, recordingRoute=self.telemetry.get('route') if self.dvr and self.dvr.writers else None, channels=channels, imports=len(self.terrestrial),
                    localTuner=self.local, drivers=self.sources.info() if self.sources else None,
                    bdaDevices=[dict(id=k,name=v[0],capture=v[2]=="C")
                                for k,v in self.sources.candidates.items()] if self.sources else [],
                    tunerBlocked=bool(self.dvr and (self.dvr.needed() or self.dvr.blocked)),
                    guideDelta=bool(delta), guideToken=token, guideUnchanged=token == cached,
                    carousel=(self.broadcast.counters() if self.view['phase']=='playing' and self.broadcast else None),
                    telemetry=dict(self.telemetry, timing=self.telemetry["timing"].copy()),
                    draft=with_logos(self.view.get("draft", [])))

    def change(self, phase, **fields):
        with self.lock:
            self.rev += 1
            self.view.update(fields, phase=phase)

    def store(self, channels):
        self.file.parent.mkdir(parents=True, exist_ok=True)
        # Saving commercial scan results while NHK is hidden must not
        # destroy a verified route the viewer may enable again later.
        channels = {band: rows + self.hidden_channels.get(band, []) for band, rows in channels.items()}
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(dict(version=1, host=self.host, channels=channels),
                                  ensure_ascii=False), encoding="utf-8")
        tmp.replace(self.file)

    @property
    def local(self):
        return self.sources is not None and self.sources.active

    def load_local(self):
        with self.lock:
            src = self.sources
            channels = src.library()
            if getattr(self, "host", "") != "BonDriver" or self.allow_nhk != src.include_nhk:
                self.guide = receiver_epg.Guide(allow_nhk=src.include_nhk)
            self.host, self.channels = "BonDriver", channels
            self.guide.bind(src.file.with_name("guide-bon.json"), channels)
            self.allow_nhk, self.discovery = src.include_nhk, None
            self.known = self.probes = self.terrestrial = ()
            self.hidden_channels, self.module_cache = {}, None
            backend = "BDA" if all(s.get("kind")=="BDA" for s in src.slots.values()) else "BonDriver"
            self.telemetry = dict(status={"backend":backend}, live=False, timing={}, bytes=0)
            count = sum(map(len,channels.values()))
            self.change("ready", connected=True, available=True, dual="Terrestrial" in src.slots,
                        chooseTuner=False,
                        identity={"backend":backend}, saved=bool(count), listed=count,
                        total=0, tScan="driver", tTotal=0, tKnown=0, usingHistory=False,
                        lastScan=None, unverified=[], withheld=[], importing=False, keep=0,
                        includeNHK=self.allow_nhk, nhkRestored=0,
                        nhkAvailable=any(dtt.is_nhk(r) for rows in channels.values() for r in rows),
                        draft=[], band="", error="", failedAt="")

    def inspect(self):
        if self.local:
            return self.load_local()
        if self.sources and self.sources.invalid:
            raise bon.DriverError("Choose a tuner to restore your settings.")
        with link.checking("pairing"):
            host = self.device.paired_host()
        with link.checking("status"):
            snapshot = link.read_device(host) if self.device is link else self.device.discover(host)
        with link.checking("library"):
            option = self.device.STATE / f"nhk-{host}.json"
            try:
                settings = json.loads(option.read_bytes())
                enabled = settings.get("host") == host and settings.get("enabled") is True
            except (OSError, ValueError, AttributeError):
                enabled = False
            self.refresh_library(host, snapshot, enabled)

    def refresh_library(self, host, snapshot, enabled, *, save_choice=False):
        # A preference change uses the last LIST and local ST-02 library.
        # It never initiates a scan, tunes a service or opens a card reader.
        if self.device is link:
            s, bs, ground, count = link.discover(host, snapshot=snapshot, allow_nhk=enabled)
        else:
            s, bs, ground, count = snapshot
            bs = link.eligible(bs, "BS", allow_nhk=enabled)
            ground = link.eligible(ground, "Terrestrial", allow_nhk=enabled)
        file = self.device.STATE / f"channels-{host}.json"
        # The installed ST-02 channel library is already a usable local list.
        # Do not ask for a second import, or copy anything just by browsing.
        library = {"BS": bs, "Terrestrial": ground}
        hidden = {}
        restored = 0
        if file.exists():
            saved = json.loads(file.read_bytes())
            if saved["host"] != host or saved["version"] != 1:
                raise ValueError("Unknown channel library")
            for band, discovered in library.items():
                stored = link.eligible(saved["channels"][band], band, allow_nhk=True)
                if enabled:
                    # Older Studio versions discarded NHK before saving.
                    # Only recover observed services, never regional RF hints.
                    keys = {(r["onid"], r["sid"]) for r in stored}
                    extra = [r for r in discovered if dtt.is_nhk(r) and (r["onid"], r["sid"]) not in keys]
                    restored += len(extra)
                    library[band] = stored + extra
                else:
                    hidden[band] = [r for r in stored if dtt.is_nhk(r)]
                    library[band] = [r for r in stored if not dtt.is_nhk(r)]
        mode, probes = dtt.plan(s, library["Terrestrial"], ground, allow_nhk=enabled)
        known = dtt.known_plan(s, library["Terrestrial"], ground, allow_nhk=enabled)
        if enabled:
            for row in library["Terrestrial"]:
                if dtt.is_nhk(row):
                    dtt.identify(dict(row), allow_nhk=True)
        with self.lock:
            guide = self.guide
            if getattr(self, "host", host) != host or self.allow_nhk != enabled:
                guide = receiver_epg.Guide(allow_nhk=enabled)
            guide.bind(file.with_name(f"guide-{host}.json"), library)
            if save_choice:
                file.parent.mkdir(parents=True, exist_ok=True)
                option = file.with_name(f"nhk-{host}.json")
                tmp = option.with_suffix(".tmp")
                tmp.write_text(json.dumps(dict(host=host, enabled=enabled)), encoding="utf-8")
                tmp.replace(option)
            else:
                self.sample(s, False)
            if getattr(self, "host", host) != host:
                self.module_cache = None
            self.guide, self.allow_nhk = guide, enabled
            self.discovery, self.hidden_channels = snapshot, hidden
            self.status, self.probes = s, probes
            self.known = known
            self.host, self.file = host, file
            self.channels, self.terrestrial = library, ground
            self.change("ready", connected=True, dual=link.dual(s), available=link.ready(s),
                        includeNHK=enabled, nhkRestored=restored,
                        nhkAvailable=any(dtt.is_nhk(r) for rows in library.values() for r in rows),
                        identity=s.get("identity", {}), listed=count, saved=file.exists(), total=len(scanner.BS),
                        tScan=mode, tTotal=len(probes), tKnown=len(self.known), importing=False, keep=0,
                        tIndividual=scanner.individual(s), unverified=[],
                        usingHistory=bool(ground and library["Terrestrial"] == ground),
                        draft=[], band="", error="", failedAt="")

    def terrestrial_results(self, detected):
        # One selectable route per service. Prefer a freshly re-confirmed
        # saved route if the same station is carried on more than one RF.
        saved = {(r["onid"], r["sid"]): r for r in self.channels["Terrestrial"]}
        draft = {}
        for candidate in detected:
            for row in link.eligible([candidate], "Terrestrial", allow_nhk=self.allow_nhk):
                key = row["onid"], row["sid"]
                old = saved.get(key)
                if key not in draft or old and route(old) == route(row):
                    if old and "remote_no" in old:
                        row.setdefault("remote_no", old["remote_no"])
                    draft[key] = row
        return list(draft.values()), len(saved.keys() - draft.keys())

    def operation(self, action):
        def failure(message, code, **extra):
            if action == "scan":
                failed = {k: self.view[k] for k in ("band", "carrier", "done")}
                failed.update(total=self.view["scanTotal"], error=message, code=code)
                extra["lastScan"] = failed
            self.change("error", available=False, error=message, **extra)

        try:
            if action == "inspect":
                self.inspect()
                return
            if not self.local and self.device.paired_host() != self.host:
                raise OSError("Pairing changed")
            unverified, withheld = [], []
            if action == "listings":
                with (self.sources.session() if self.local else self.device.relay(self.host)) as port:
                    plan = receiver_listings.plan(self.channels,self.view["band"],self.view["dual"])
                    def report_listing(index, label):
                        with self.lock:
                            station = service_info(plan[index], allow_nhk=self.allow_nhk)
                            self.view.update(guideIndex=index, guideStation=station["name"], guideSource=plan[index]["band"])
                    if self.local:
                        missing = port.collect(plan, self.guide, self.stop, report_listing)
                    else:
                        missing = receiver_listings.collect(port, plan, self.guide, self.stop, report_listing)
                self.change("ready", available=True, note="guide-finished", guideMissing=missing,
                            guideIndex=len(plan), guideStation="")
                return
            with (self.sources.session() if self.local else self.device.relay(self.host)) as port:
                if self.local:
                    rows = port.scan(self.view["band"], self.progress, self.stop)
                    keep = 0
                elif self.view["band"] == "Terrestrial":
                    known = self.view["scanMode"] == "known"
                    detect = dtt.scan_known if known else self.ground_scan
                    options = dict(unverified=unverified, withheld=withheld, allow_nhk=self.allow_nhk) if detect is dtt.scan else {}
                    if detect in (dtt.scan, dtt.scan_known):
                        options["guide"] = self.guide
                    def report(done, total, label, found):
                        self.progress(done, total, label, found, unverified=unverified.copy())

                    detected = detect(port, self.status, self.known if known else self.probes,
                                      report, self.stop, **options)
                    rows, keep = self.terrestrial_results(detected)
                else:
                    rows = link.eligible(self.scan(port, "BS", self.progress, self.stop), "BS", allow_nhk=self.allow_nhk)
                    keep = 0
            with self.lock:
                if not self.stop.is_set():
                    self.change("review" if rows else "empty", draft=rows, keep=keep, lastScan=None,
                                unverified=unverified, withheld=withheld)
                else:
                    self.change("ready", draft=[], note="cancelled")
        except link.ConnectionIssue as exc:
            failure(str(exc), "connection_" + exc.stage, connected=False, failedAt=exc.stage)
        except scanner.ScanCancelled:
            self.change("ready", draft=[], available=True, note="cancelled")
        except scanner.ScanError as exc:
            failure(str(exc), exc.code)
        except TimeoutError:
            failure(bon.FAILED if self.local else "Receiver timed out.", "tune_timeout")
        except Exception:
            reason = {"inspect": "Check the paired receiver and its network connection.",
                      "listings": "Could not finish updating the guide. Check the receiver.",
                      "scan": "Could not confirm the scan. Check the receiver before trying again."}
            failure(reason[action], "scan_failed", connected=False)

    def stream(self, data, start, write):
        # Only the tab with the current unguessable token can transfer the lease.
        # Reject invalid/stale requests BEFORE interrupting the old service.
        began = time.monotonic()
        with self.lock:
            band, token = data["band"], data["owner"]
            transfer = (self.owner is not None and self.owner == data.get("previous")
                        and self.view["phase"] == "playing" and not self.stop.is_set())
            fresh = (self.owner is None and data.get("previous") is None
                     and self.rev == data.get("rev") and self.view["phase"] == "ready"
                     and not (self.job and self.job.is_alive()))
            if (data.get("action") != "watch" or not re.fullmatch(r"[a-f0-9]{32}", token)
                    or self.owner == token or not (fresh or transfer) or not self.view["available"]):
                raise Refused("Check the receiver before starting live TV.")
            if band == "Terrestrial" and not self.view["dual"]:
                raise Refused("Terrestrial reception is not available.")
            selected = next((r for r in self.channels[band] if route(r) == data.get("route")), None)
            if selected is None:
                raise Refused("Choose a saved channel.")
            if transfer:
                if self.dvr and self.dvr.writers:
                    raise Refused("Recording in progress")
                self.stop.set()
            stop = self.stop = threading.Event()
            self.job = threading.current_thread()
            self.owner = token
            self.telemetry = dict(status={}, live=False, timing={}, bytes=0, route=route(selected))
            self.change("opening", band=band, station=selected["name"], note="")

        def report(status, *, milestone=None, **timing):
            if milestone:
                timing[milestone] = round((time.monotonic()-began)*1000)
            with self.lock:
                if self.owner != token:
                    return
                if status:
                    self.sample(status, True)
                peaks = timing.pop("supply", None)
                metrics = self.telemetry["timing"]
                metrics.update(timing)
                if peaks:
                    for key, ms in peaks.items():
                        metrics[key] = max(metrics.get(key, 0), ms)

        last_write = None
        def send_chunk(chunk):
            nonlocal last_write
            before = time.monotonic()
            with self.lock:
                if stop.is_set() or self.owner != token:
                    return
                metrics = self.telemetry["timing"]
                if last_write is not None:
                    metrics["maxSupplyMs"] = max(metrics.get("maxSupplyMs", 0), round((before-last_write)*1000))
                    metrics["maxLockMs"] = max(metrics.get("maxLockMs", 0), round((time.monotonic()-before)*1000))
                if self.view["phase"] == "opening":
                    self.change("playing")
                if not self.telemetry["bytes"]:
                    report(None, avPacketMs=round((time.monotonic()-began)*1000))
                self.telemetry["bytes"] += len(chunk)
            if self.dvr and self.dvr.background==token:
                return
            try:
                writing = time.monotonic()
                write(chunk)
                last_write = time.monotonic()
                duration = round((last_write-writing)*1000)
                if duration > metrics.get("maxWriteMs", -1):
                    with self.lock:
                        metrics["maxWriteMs"] = duration
            except OSError:
                with self.lock:
                    if self.dvr and self.dvr.detach(token):
                        return
                    stop.set()
                raise

        with self.stream_lock:
            report(None, milestone="handoffMs", transfer=transfer)
            error = ""
            try:
                start()
                if stop.is_set():
                    return
                if not self.local and self.device.paired_host() != self.host:
                    raise OSError("Pairing changed")
                if transfer and not self.view["available"]:
                    raise OSError("Previous stream did not close")
                if self.stack is None:
                    self.stack = ExitStack()
                    if self.local:
                        self.lease = self.stack.enter_context(self.sources.session())
                    else:
                        self.port = self.stack.enter_context(self.device.relay(self.host))
                    if self.device is link and not self.local:
                        self.lease = self.stack.enter_context(link.LiveSession(self.port))
                report(None, relayMs=0 if transfer else round((time.monotonic()-began)*1000))
                if self.device is link:
                    import receiver_bml
                    import receiver_captions
                    if self.module_cache is None:
                        self.module_cache = receiver_bml.ModuleCache()
                    self.broadcast = receiver_bml.Broadcast(cache=self.module_cache)
                    def watching():
                        with self.lock:
                            return self.owner == token and not stop.is_set() and self.view["phase"] == "playing"
                    self.captions = receiver_captions.Captions()
                    with (self.guide.capture(selected) as si,
                          self.broadcast.capture(selected, watching=watching) as carousel,
                          self.captions.capture(selected, link.ffmpeg_path()) as subtitles):
                        def decoded(chunk):
                            self.dvr.feed(selected,chunk)
                            carousel(chunk)
                            subtitles(chunk)
                        if self.local:
                            self.lease.play(selected, send_chunk, stop, si, decoded, report)
                        else:
                            self.device.stream_live(self.port, selected, send_chunk, stop, lease=self.lease, allow_nhk=self.allow_nhk,
                                                    feed_si=si, feed_clear=decoded, report=report)
                else:
                    self.device.stream_live(self.port, selected, send_chunk, stop)
            except bon.DriverError as exc:
                if not stop.is_set():
                    error = str(exc)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                if not stop.is_set():
                    error = "The broadcast connection closed."
            except (link.ScrambledVideo, link.ReaderFailure) as issue:
                access = link.reader_access() if self.device is link and not stop.is_set() else "unknown"
                if isinstance(issue, link.ReaderStartupStall) and access in ("unknown", "present"):
                    access = "decoder_stalled"
                with self.lock:
                    if self.owner == token:
                        self.telemetry["access"] = access
                        self.telemetry["scrambled"] = isinstance(issue, link.ScrambledVideo)
                if not stop.is_set():
                    error = link.READER_MESSAGES.get(access, "Check the smart card reader and viewing access.")
            except Exception as exc:
                error = ("NHK reception is not enabled on the receiver."
                         if isinstance(exc, RuntimeError) and str(exc) == "opt_in_required" and dtt.is_nhk(selected)
                         else "Check the receiver, antenna, card reader and local decoder.")
            finally:
                with self.lock:
                    handing_off = self.owner != token and not error
                    if not handing_off and self.owner == token:
                        self.change("closing")
                if not handing_off:
                    try:
                        if self.stack:
                            self.stack.close()
                    except Exception:
                        error = "Could not confirm receiver release. Check the receiver."
                    finally:
                        self.stack = None
                        with self.lock:
                            if error:
                                self.change("error", available=False, error=error)
                            if self.owner == token:
                                self.telemetry["live"] = False
                                if not error:
                                    self.change("ready", note="closed")
                                self.owner = self.job = None

    def progress(self, done, total, label, found, *, unverified=None):
        with self.lock:
            field = "tTotal" if self.view["band"] == "Terrestrial" else "total"
            self.view.update(done=done, carrier=label, found=found if self.local or field == "tTotal" else None,
                             scanTotal=total, unverified=unverified or [])

    def command(self, data, *, selected_driver=None):
        with self.lock:
            op = data["action"]
            phase = self.view["phase"]
            if op == "stop":
                # EOF can win the race with the tab's abort message.
                if self.owner is None:
                    return
                if data.get("owner") != self.owner:
                    raise Refused("Another window owns this stream.")
                if not self.dvr or not self.dvr.detach(self.owner):
                    self.stop.set()
                return
            if data.get("rev") != self.rev:
                raise Refused("The receiver changed in another window.")
            if op == "cancelListings" and phase == "collecting":
                self.stop.set()
                self.change("endingGuide")
                return
            if op == "cancel" and phase == "scanning":
                self.stop.set()
                self.change("stopping")
                return
            if self.job and self.job.is_alive():
                raise Refused("Another action is still in progress.")
            if op in ("chooseDriver", "useReceiver", "useDrivers", "listBDA", "chooseBDA"):
                if not self.sources or phase not in ("ready", "error", "initial") or self.owner:
                    raise Refused("Tuner selection is unavailable.")
                if self.dvr and (self.dvr.needed() or self.dvr.blocked):
                    raise Refused("Finish or cancel scheduled recordings before changing tuners.")
                if op in ("listBDA", "chooseBDA"):
                    try:
                        if op == "listBDA":
                            self.sources.discover_bda()
                            self.change(phase)
                            return
                        self.sources.select_bda(data.get("band"),data.get("mode"),data.get("id"),data.get("capture"))
                    except bon.DriverError as exc:
                        raise Refused(str(exc)) from exc
                    return self.load_local()
                self.sources.candidates = {}
                if op == "chooseDriver":
                    if not selected_driver:
                        raise Refused("Choose the driver in the Windows file dialog.")
                    try:
                        self.sources.select(data.get("band"), selected_driver)
                    except bon.DriverError as exc:
                        raise Refused(str(exc)) from exc
                    return self.load_local()
                if op == "useDrivers":
                    if not self.sources.slots:
                        raise Refused("Choose a driver first.")
                    self.sources.save()
                    return self.load_local()
                self.sources.save(active=False)
                self.channels = {"BS": [], "Terrestrial": []}
                self.view.update(chooseTuner=False, connected=False, available=False, lastScan=None, identity={})
                self.telemetry = dict(status={}, live=False, timing={}, bytes=0)
                op = "inspect"
            if op == "includeNHK":
                enabled = data.get("enabled")
                if (phase != "ready" or self.owner or (not self.local and self.discovery is None) or
                        type(enabled) is not bool or not self.view.get("available")):
                    raise Refused("Check the receiver before changing channels.")
                if self.local:
                    self.sources.save(enabled=enabled)
                    return self.load_local()
                if self.allow_nhk != enabled:
                    try:
                        self.refresh_library(self.host, self.discovery, enabled, save_choice=True)
                    except (OSError, ValueError, KeyError, link.ConnectionIssue):
                        raise Refused("Could not save channel preferences.")
                return
            if op == "discard" and phase in ("review", "empty"):
                self.change("ready", draft=[], note="discarded")
                return
            if op == "save" and phase == "review" and self.view["draft"] and not self.stop.is_set():
                band, rows = self.view["band"], self.view["draft"]
                if self.local:
                    self.sources.replace(band, rows)
                    self.load_local()
                    self.view["note"] = "saved"
                    return
                if band == "Terrestrial" and not self.view["importing"]:
                    merged = {(r["onid"], r["sid"]): r for r in self.channels[band]}
                    merged.update({(r["onid"], r["sid"]): r for r in rows})
                    rows = list(merged.values())
                revised = {**self.channels, band: rows}
                mode, probes = dtt.plan(self.status, revised["Terrestrial"], self.terrestrial, allow_nhk=self.allow_nhk)
                self.store(revised)
                self.channels, self.probes = revised, probes
                self.guide.bind(self.file.with_name(f"guide-{self.host}.json"), revised)
                self.known = dtt.known_plan(self.status, revised['Terrestrial'], self.terrestrial, allow_nhk=self.allow_nhk)
                self.change("ready", draft=[], saved=True, note="saved", tKnown=len(self.known), tScan=mode, tTotal=len(probes),
                            nhkRestored=0, nhkAvailable=any(dtt.is_nhk(r) for rows in revised.values() for r in rows),
                            usingHistory=bool(self.terrestrial and revised["Terrestrial"] == self.terrestrial))
                return
            if phase in ("review", "empty"):
                raise Refused("Review your results first.")
            if op == "inspect":
                self.change("reading", note="", error="", failedAt="")
            elif phase != "ready":
                raise Refused("Reconnect to your receiver first.")
            elif op == "import" and self.terrestrial:
                self.stop.clear()
                self.change("review", band="Terrestrial", draft=self.terrestrial, unverified=[], importing=True, keep=0, note="")
                return
            elif not self.view["available"]:
                raise Refused("The receiver is busy.")
            elif op == "listings" and data.get("band") in ("BS","Terrestrial","All"):
                band = data["band"]
                plan = receiver_listings.plan(self.channels,band,self.view["dual"])
                if not plan or band=="Terrestrial" and not self.view["dual"]:
                    raise Refused("No saved channels for this guide.")
                self.stop.clear()
                self.change("collecting", available=False, band=band, guideTotal=len(plan),
                            guideStation="", guideSource=plan[0]["band"], guideIndex=0, guideMissing=0, note="", error="")
            elif op == "scan" and data.get("band") in ("Terrestrial", "BS"):
                band = data["band"]
                if self.local and band not in self.sources.slots:
                    raise Refused("Choose a driver first.")
                if not self.local and band == "Terrestrial" and not (self.view["dual"] and self.probes):
                    raise Refused("Terrestrial scanning is not available.")
                known = data.get("mode") == "known"
                if known and (band != "Terrestrial" or not self.known):
                    raise Refused("Known frequencies are unavailable.")
                total = len(self.known if known else self.probes) if band == "Terrestrial" else len(scanner.BS)
                # LIST on the board can change immediately after SCAN. Pin the
                # previous local list, including the empty case, until Save.
                if self.local:
                    total = 0  # Populated by the driver only after explicit Scan.
                elif band == "BS" and not self.file.exists():
                    self.store(self.channels)
                self.stop.clear()
                self.change("scanning", band=band, done=0, carrier="", draft=[], note="", unverified=[], withheld=[],
                            importing=False, keep=0, found=None, scanTotal=total, scanMode='known' if known else 'full')
            else:
                raise Refused("Unknown action.")
            self.job = threading.Thread(target=self.operation, args=(op,), daemon=False)
            self.job.start()


def route(row):
    return [row[k] for k in ("onid", "tsid", "sid", "if_hz")]


# Restrict the Studio origin to only shipped UI bundles and the media directory.
# Do not expose source, scan files, logs, reports or directory listings.
MEDIA = re.compile(r"media/(?:events/(?:BS|Terrestrial)(?:-\d+){4}-\d{8}T\d{6}-\d+\.jpg|\d+\.(?:jpg|png|mp4)|replay-\d+\.js|asahi/[\d-]+\.(?:jpg|png))$")
STATIC = {"assets/yuri-ts.wasm", "ts-worker.js", "assets/weather-animations.esm.js", "index.html", "assets/inter.woff2", "assets/app-icon-256.png",
          "assets/NotoSansJP.ttf", "assets/glass-normal.png", "art/orbit-v2.jpg", "art/quiet-orbit.jpg", "art/flyby.jpg",
          "art/lenses/portrait.jpg", "art/lenses/standard.jpg", "art/scope/wide.jpg",
          "art/scope/cinema.jpg", "media/japan.jpg", "media/sky-dither.png", "media/grain.png",
          "media/yoko.jpg", "media/miyama.jpg", "media/urawa.jpg"}
MIME = dict(wasm="application/wasm", html="text/html; charset=utf-8", js="text/javascript", css="text/css", png="image/png",
            jpg="image/jpeg", ico="image/x-icon", mp4="video/mp4", woff2="font/woff2", ttf="font/ttf")


class Studio(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send(self, status, data):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            with suppress(ConnectionError):
                self.wfile.write(body)

    def allowed(self):
        return self.headers.get("Host") == self.server.address

    def do_POST(self):
        if (not self.allowed() or self.path not in ("/api/receiver", "/api/stream", "/api/broadcast", "/api/captions", "/api/dvr", "/api/replay") or
                self.headers.get("Origin") != "http://" + self.server.address or
                self.headers.get("Sec-Fetch-Site") != "same-origin" or
                self.headers.get("Content-Type") != "application/json" or
                self.headers.get("X-Yuri") != "Studio"):
            return self.send(403, {})
        receiver = self.server.receiver
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= (16384 if self.path=="/api/dvr" else 512):
                return self.send(400, {})
            request = json.loads(self.rfile.read(length))
            if self.path in ("/api/dvr","/api/replay"):
                if not receiver.dvr:
                    return self.send(404,{})
                self.server.recent=time.monotonic()
                if self.path=="/api/replay":
                    run = receiver.dvr.follow if request.get("follow") else receiver.dvr.replay
                    return run(request,self.start_stream,self.wfile.write)
                try:
                    return self.send(200,receiver.dvr.command(request))
                except ValueError as exc:
                    return self.send(409,dict(message=str(exc)))
            if self.path == "/api/captions":
                return self.send(200, receiver.subtitle_data(request))
            if self.path == "/api/broadcast":
                return self.send(200, receiver.broadcast_data(request))
            if self.path == "/api/stream":
                return receiver.stream(request, self.start_stream, self.wfile.write)
            if request["action"] != "state":
                if request["action"] == "chooseDriver":
                    receiver.command(request, selected_driver=getattr(self,"selected_driver",None))
                else:
                    receiver.command(request)
                if request["action"] == "stop" and request.get("ackOnly") is True:
                    self.server.recent = time.monotonic()
                    return self.send(200, dict(accepted=True))
        except Refused as exc:
            if request.get("action") == "stop" and request.get("ackOnly") is True:
                return self.send(409, dict(message=str(exc)))
            return self.send(409, dict(receiver.state(), message=str(exc)))
        except (ValueError, KeyError, TypeError):
            return self.send(400, {})
        except OSError:
            return self.send(500, dict(receiver.state(), message="Can't save your changes. Check local storage."))
        self.server.recent = time.monotonic()
        self.send(200, receiver.state(request.get("guideToken") if request["action"]=="state" or request.get("guideDelta") is True else None,
                                      incremental=request.get("guideDelta") is True))

    def start_stream(self):
        self.connection.settimeout(12)
        self.send_response(200)
        self.send_header("Content-Type", "video/mp2t")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True

    def do_GET(self):
        if not self.allowed():
            return self.send(403, {})
        file = self.path.partition("?")[0][1:] or "index.html"
        if file == "receiver.html":
            file = "index.html"
        if file == "health":
            self.server.recent = time.monotonic()
            return self.send(200, {"app": "Yuri TV"})
        if file=="recording" and self.server.receiver.dvr and self.headers.get("Sec-Fetch-Site")=="same-origin":
            dvr=self.server.receiver.dvr
            key=self.path.partition("?")[2]
            if key not in dvr.jobs or not dvr.jobs[key].get("bytes"):
                return self.send(404,{})
            import shutil
            with dvr.path(key).open("rb") as f:
                self.send_response(200)
                self.send_header("Content-Type","video/mp2t")
                self.send_header("Content-Disposition",'attachment; filename="Yuri-'+key+'.ts"')
                self.send_header("Content-Length",str(dvr.path(key).stat().st_size))
                self.end_headers()
                shutil.copyfileobj(f,self.wfile)
            return
        if file not in self.server.files and not re.fullmatch(r"media/\d+\.png", file):
            return self.send(404, {})
        path = ROOT / file
        if not path.is_file() or not path.resolve().is_relative_to(ROOT):
            return self.send(404, {})
        self.server.recent = time.monotonic()
        if file == "index.html":
            # Only this loopback origin has device capabilities. The identical
            # file:// Studio build keeps its original connect-src 'none'.
            page = self.server.page.replace("connect-src 'none'", "connect-src 'self'")
            page = page.replace("<head>", '<head><meta name="studio-receiver" content="local">')
            if self.server.receiver.dvr:
                page = page.replace("<head>", '<head><meta name="studio-dvr" content="ts">')
            body = page.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Content-Type", MIME["html"])
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)
            return
        size = path.stat().st_size
        first, last = 0, size - 1
        part = re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range", ""))
        if part:
            first = int(part[1])
            last = min(last, int(part[2])) if part[2] else last
            if first > last:
                return self.send(416, {})
        self.send_response(206 if part else 200)
        if part:
            self.send_header("Content-Range", f"bytes {first}-{last}/{size}")
        self.send_header("Content-Length", str(last - first + 1))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Type", MIME[path.suffix[1:]])
        self.end_headers()
        if self.command == "HEAD":
            return
        try:
            with path.open("rb") as src:
                src.seek(first)
                while first <= last:
                    chunk = src.read(min(131072, last + 1 - first))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    first += len(chunk)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    do_HEAD = do_GET


def static_files(page=None):
    files = STATIC.copy()
    files.update(re.findall(r'(?:href|src)="((?:assets/)?[-\w.]+\.(?:js|css|png|ico))"',
                            page if page is not None else (ROOT / 'index.html').read_text(encoding='utf-8')))
    return files


def live_page():
    page = (ROOT / "index.html").read_text(encoding="utf-8")
    return re.sub(r"<!--offline-->.*?<!--/offline-->", "", page, flags=re.S)


def configure(http, receiver):
    page = live_page()
    # Only preload on the app origin. A crossorigin preload on file://
    # is rejected by Edge, even though the replay stylesheet can use the font.
    font = '<link rel="preload" href="assets/NotoSansJP.ttf" as="font" type="font/ttf" crossorigin>'
    page = page.replace('<link rel="stylesheet"', font + '<link rel="stylesheet"', 1)
    locations = json.dumps(reference_data()[1]).replace("<", r"\u003c")
    http.page = page.replace("</head>", '<script id="areaNames" type="application/json">' + locations + '</script></head>')
    http.files = static_files(page)
    http.address = f"127.0.0.1:{http.server_port}"
    http.receiver = receiver or Receiver()
    http.recent = time.monotonic()
    if http.receiver.dvr:
        dvr=http.receiver.dvr
        threading.Thread(target=dvr.run,daemon=True).start()
    return http


def server(port=PORT, receiver=None):
    return configure(ThreadingHTTPServer(("127.0.0.1", port), Studio), receiver)


def desktop_host(receiver=None):
    # Preserve the WebView storage origin without binding that TCP port.
    # The packaged app passes each request on stdin and owns its return pipe.
    from types import SimpleNamespace
    from desktop_pipe import serve
    if "--check" in sys.argv:
        # No adapter, no reading timers, no device operations in the self-test.
        receiver = Receiver(device=object())
        receiver.change("error", error="Offline playback check")
    elif receiver is None:
        receiver = Receiver(sources=bon.Sources(link.STATE))
        # New installs should not need to fail an SSH connection before using
        # an existing TVTest tuner. Existing paired users keep auto-discovery.
        if (link._INSTALLED and not receiver.sources.file.exists() and
                not (receiver.dvr.needed() or receiver.dvr.blocked) and
                not any(link.STATE.glob("channels-*.json")) and
                not (link.STATE / "yuri-host.txt").exists() and
                not Path(link.CONFIG["legacy_pairing"]).exists()):
            receiver.view.update(chooseTuner=True)
    context = configure(SimpleNamespace(server_port=48763), receiver)
    if "--check" in sys.argv:
        context.sample = ROOT.parent / "Runtime/check.ts"
    else:
        context.page = context.page.replace("<body>", '<body class="studioStarting">', 1)
    serve(Studio, context)


def launch():
    if "--desktop-host" in sys.argv:
        return desktop_host()
    url = f"http://127.0.0.1:{PORT}/"
    try:
        http = server()
    except OSError:
        with urlopen(url + "health", timeout=2) as reply:
            if json.load(reply).get("app") != "Yuri TV":
                raise
        if "--serve" not in sys.argv:
            webbrowser.open(url)
        return
    with http:
        http.timeout = 2
        if "--serve" not in sys.argv:
            webbrowser.open(url)
        # A tab sends a small state heartbeat; an active scan or inline stream
        # keeps its owner alive even if the Studio tab has closed.
        while True:
            job = http.receiver.job
            if time.monotonic() - http.recent >= 1800 and not (job and job.is_alive()) and not (http.receiver.dvr and http.receiver.dvr.busy):
                break
            http.handle_request()


if __name__ == "__main__":
    launch()
