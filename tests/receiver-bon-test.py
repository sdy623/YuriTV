"""Offline Windows ABI acceptance. No installed driver, tuner, USB card or user directory."""
import json
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import threading
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "app"),str(ROOT)]
import receiver as app
from receiver import bon, link, route
from windows.build_bon import bridges, compile_host

OUT = Path(__file__).resolve().parent / "proof/bon"
SAMPLES = {"Terrestrial":("ground",32739,32739,1048), "BS":("bs",4,16400,151)}


def fixture(root, runtime):
    bridges(runtime)
    choices = {}
    for arch,band in zip(("x86", "x64"), bon.BANDS):
        path = compile_host(root/("テスト "+arch), arch, fixture=True)
        choices[band] = path
        path.with_suffix(".ch2").write_text(
            ';SPACE(0,地上デジタル)\nＴＢＳ１,0,0,6,1,1048,32739,32739,1\nＴＢＳ２,0,0,6,1,1049,32739,32739,1\n'
            'OneSeg,0,0,6,192,1432,32739,32739,1\n非表示,0,0,6,1,1050,32739,32739,0\n'
            'Missing channel,0,,6,1,1051,32739,32739,1\n'
            'BS朝日１,1,0,5,1,151,4,16400,1\nBS朝日２,1,0,5,1,152,4,16400,1\n'
            'CS,2,0,0,1,301,6,16,1\n', encoding="cp932" if arch=="x86" else "utf-16")
        for name, onid, tsid, sid in SAMPLES.values():
            target = path.parent / (name+".ts")
            if arch=="x64":
                shutil.copyfile(choices["Terrestrial"].parent/target.name, target)
                continue
            subprocess.run([shutil.which("ffmpeg"), "-nostdin", "-v", "error",
                "-f","lavfi","-i","testsrc2=size=352x240:rate=30",
                "-f","lavfi","-i","anullsrc=r=48000:cl=stereo",
                "-f","lavfi","-i","testsrc=size=256x144:rate=30",
                "-map","0:v","-map","1:a","-map","2:v","-map","1:a","-t","4",
                "-program",f"program_num={sid}:st=0:st=1","-program",f"program_num={sid+1}:st=2:st=3",
                "-mpegts_original_network_id",str(onid),"-mpegts_transport_stream_id",str(tsid),
                "-c:v","mpeg2video","-pix_fmt","yuv420p","-g","10","-c:a","aac","-muxrate","4800000",
                "-f","mpegts",target],check=True)
    return choices


def trace(path):
    log = path.parent/"trace.log"
    return log.read_text().splitlines() if log.exists() else []


def bda_fixture(runtime, drivers):
    compile_host(runtime, "x64", bda_test=True)
    for name in ("ground.ts","bs.ts"):
        shutil.copyfile(drivers["Terrestrial"].parent/name, runtime/name)


def fake_rx(root, runtime):
    # Never touch a real pairing even if an assertion or a UI path is wrong.
    link.STATE = root
    link.paired_host = lambda: (_ for _ in ()).throw(AssertionError("unexpected hardware access"))
    link.reader_command = lambda: (_ for _ in ()).throw(AssertionError("unexpected card access"))
    return app.Receiver(sources=bon.Sources(root, runtime))


class Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        OUT.mkdir(parents=True,exist_ok=True)
        cls.tmp = TemporaryDirectory(dir=OUT)
        cls.addClassCleanup(cls.tmp.cleanup)
        cls.runtime = Path(cls.tmp.name)/"runtime"
        cls.drivers = fixture(Path(cls.tmp.name), cls.runtime)

    def setUp(self):
        self.state = Path(self.tmp.name)/self._testMethodName
        self.rx = fake_rx(self.state, self.runtime)
        for driver in self.drivers.values():
            (driver.parent/"trace.log").unlink(missing_ok=True)
        self.stop = threading.Event()

    def command(self, action, band="Terrestrial", **kw):
        self.rx.command(dict(action=action,rev=self.rx.rev,band=band,**kw),
                        selected_driver=str(self.drivers[band]) if action=="chooseDriver" else None)
        if self.rx.job:
            self.rx.job.join(8)
            self.assertFalse(self.rx.job.is_alive())

    def flag(self, name, band="Terrestrial"):
        path = self.drivers[band].parent/name
        path.touch()
        self.addCleanup(path.unlink, missing_ok=True)
        return path

    def test_no_autoload_no_untrusted_path(self):
        with self.assertRaises(app.Refused):
            self.rx.command(dict(action="chooseDriver", band="BS", rev=0,
                                 selectedDriver=str(self.drivers["BS"])))
        with self.assertRaises(bon.DriverError):
            bon.identify(r"\\server\share\BonDriver_X.dll")
        for band in bon.BANDS:
            self.command("chooseDriver",band)
        self.rx = fake_rx(self.state, self.runtime)
        self.command("inspect")
        view = self.rx.state()
        self.assertEqual(view["drivers"]["BS"]["arch"],"x64")
        self.assertEqual(view["drivers"]["Terrestrial"]["arch"],"x86")
        self.assertNotIn("テスト",json.dumps(view,ensure_ascii=False))
        self.assertEqual([r["sid"] for r in view["channels"]["BS"]],[151,152])
        self.assertEqual([r["sid"] for r in view["channels"]["Terrestrial"]],[1048,1049])
        self.assertEqual(view["channels"]["Terrestrial"][0]["number"],"061")
        self.assertTrue(all(not trace(p) for p in self.drivers.values()))
        with patch.object(self.rx.dvr,"needed",return_value=True),self.assertRaises(app.Refused):
            self.command("useReceiver")
        self.assertTrue(self.rx.local)
        with patch.object(self.rx,"inspect",side_effect=lambda:self.rx.change("error",connected=False)) as network:
            self.command("useReceiver")
            network.assert_called_once()
            self.assertFalse(self.rx.local)
        self.command("useDrivers")
        self.assertTrue(self.rx.local)

    def test_bda_profiles_scan_restart_and_delivery(self):
        runtime = Path(self.tmp.name)/"bda-host"
        bda_fixture(runtime,self.drivers)
        self.rx = fake_rx(self.state, runtime)
        for band, mode, pos, total in (("Terrestrial","ISDB-T",0,40),("BS","BS",1,26)):
            with self.assertRaises(app.Refused):
                self.command("chooseBDA",band,mode=mode,id="test-ts")
            self.command("listBDA")
            state = self.rx.state()
            self.assertNotIn("test-ts",json.dumps(state))
            self.assertEqual(len(state["bdaDevices"]),3)
            output, = (r["id"] for r in state["bdaDevices"] if r["capture"])
            key = state["bdaDevices"][pos]["id"]
            with self.assertRaises(app.Refused):
                self.command("chooseBDA",band,mode="bad",id=key)
            with self.assertRaises(app.Refused):
                self.command("chooseBDA",band,mode=mode,id=output)
            with self.assertRaises(app.Refused):
                self.command("chooseBDA",band,mode=mode,id=key,capture=key)
            self.command("chooseBDA",band,mode=mode,id=key,capture=output if pos else None)
            self.assertEqual(self.rx.state()["bdaDevices"],[])
            self.command("scan",band)
            self.assertEqual(self.rx.view["phase"],"review",self.rx.view)
            self.assertEqual(self.rx.view["scanTotal"],total)
            self.assertEqual(len(self.rx.view["draft"]),2)
            self.command("save")
        self.rx = fake_rx(self.state,runtime)
        self.command("inspect")
        self.assertEqual(self.rx.state()["identity"]["backend"],"BDA")
        self.assertEqual(self.rx.state()["drivers"]["BS"]["captureName"],"Yuri TV Capture")
        self.assertNotIn("test-capture",json.dumps(self.rx.state()))
        for band in bon.BANDS:
            row = self.rx.channels[band][0]
            blocks = []
            def send(data):
                blocks.append(data)
                if len(blocks)==9:
                    self.rx.command(dict(action="stop",owner="1"*32))
            self.rx.stream(dict(action="watch", band=band,route=route(row), owner="1"*32,rev=self.rx.rev),
                           lambda:None,send)
            self.assertEqual(len(blocks),9,self.rx.view)
            self.assertEqual(self.rx.telemetry["status"]["backend"],"BDA")
            self.assertIsNone(self.rx.owner)
        self.command("listBDA")
        self.command("chooseBDA",mode="6MHz",id=self.rx.state()["bdaDevices"][0]["id"])
        self.assertFalse(self.rx.channels["Terrestrial"])
        self.command("scan")
        self.assertEqual(len(self.rx.view["draft"]),2)
        self.command("discard")
        stored = self.rx.sources.slots["BS"]
        stored["capture"] = "removed-test-capture"
        with self.rx.sources.session() as session, self.assertRaisesRegex(bon.DriverError,"capture filter"):
            session.tune("BS",4,16,self.stop)
        stored.pop("capture")
        stored["device"] = "disconnected-tuner"
        with self.rx.sources.session() as session, self.assertRaisesRegex(bon.DriverError,"not found"):
            session.tune("BS",4,16,self.stop)

    def test_bda_plan_and_packet_sync(self):
        ids = {16400, 16401, 16402, 16528, 16530, 18224, 17969, 18225, 18227, 16432, 17970, 18226, 16592, 17489, 18130, 16593, 17488, 18256, 18257, 18258, 18288, 16625, 16626, 18675, 18801, 18803}
        self.assertEqual({0x4000|n for _,n,_ in bon.bda.plan("BS")},ids)
        self.assertEqual([n for _,n,_ in bon.bda.plan("Terrestrial")],list(range(13,53)))
        packet=b"\x47"+bytes(187)
        data=b"\x47"+bytes(166)+packet*4
        parts=iter([data[:80],data[80:200],data[200:],bytes(188)])
        class Driver:
            rest,align=b"",True
            def read(self,*_):
                return "D",next(parts)
        stream=bon.Transport(Driver(),self.stop)
        self.assertEqual(stream.packets(None),packet*4)
        with self.assertRaisesRegex(bon.DriverError,"TS188"):
            stream.packets(None)

    def test_sparse_tuning_space(self):
        host=object.__new__(bon.Host)
        host.native=False
        host.request=lambda *_:None
        labels=iter([("S","-"),("S","BS"),("C","----"),("C","BS01"),("S","CS110"),("C","CS1"),("E","")])
        def read(*_):
            k,label=next(labels)
            return k,label.encode("utf-16-le")
        host.read=read
        self.assertEqual(host.channels("BS",self.stop),[(1,1,"BS01")])

    def test_bda_no_devices_and_guard(self):
        with patch.object(bon.bda,"enumerate_devices",return_value={}) as enum:
            with patch.object(self.rx.dvr,"needed",return_value=True), self.assertRaises(app.Refused):
                self.command("listBDA")
            enum.assert_not_called()
            self.command("listBDA")
            self.assertEqual(self.rx.state()["bdaDevices"],[])
            enum.side_effect = OSError()
            with self.assertRaisesRegex(app.Refused,"could not list"):
                self.command("listBDA")

    def test_scan_no_ch2_and_restart(self):
        for band in bon.BANDS:
            drv = self.drivers[band]
            old = drv.with_suffix(".ch2").read_bytes()
            drv.with_suffix(".ch2").unlink()
            try:
                self.command("chooseDriver",band)
                self.assertFalse(self.rx.channels[band])
                self.command("scan",band)
                self.assertEqual(self.rx.view["phase"],"review",self.rx.view)
                self.assertEqual(len(self.rx.view["draft"]),2)
                self.assertEqual(self.rx.view["scanTotal"],1)
                self.command("discard")
                self.assertFalse(self.rx.channels[band])
                self.command("scan",band)
                self.command("save")
                self.rx = fake_rx(self.state,self.runtime)
                self.command("inspect")
                self.assertEqual(len(self.rx.channels[band]),2)
                self.assertNotIn("tune-other",trace(drv))
                self.assertEqual(trace(drv).count("close"),2)
            finally:
                drv.with_suffix(".ch2").write_bytes(old)

    def test_scan_keeps_matching_remote_numbers(self):
        self.command("chooseDriver")
        self.command("scan")
        self.assertEqual([(r["sid"],r.get("number")) for r in self.rx.view["draft"]],[(1048,"061"),(1049,"062")])

    def test_driver_epg_to_disk(self):
        helper = runpy.run_path(str(Path(__file__).with_name("receiver-epg-test.py")))
        for band, dll in self.drivers.items():
            self.command("chooseDriver",band)
            row = self.rx.channels[band][0]
            eit = helper["schedule"](row,"Report",table=0x50,start=helper["datetime"].now(helper["JST"]))
            packet = helper["PSI"].packetize(18,eit)[0]
            path = dll.parent / (SAMPLES[band][0]+".ts")
            data = path.read_bytes()
            try:
                path.write_bytes(data[:188*150]+packet+data[188*150:])
                with self.rx.sources.session() as session:
                    missing = session.collect([row],self.rx.guide,self.stop,lambda *_:None,seconds=.48)
                self.assertEqual(missing,0,self.rx.guide.stats())
            finally:
                path.write_bytes(data)
        self.rx = fake_rx(self.state,self.runtime)
        self.command("inspect")
        for band in bon.BANDS:
            events = helper["station"](self.rx.guide,self.rx.channels[band][0])["events"]
            self.assertEqual(events[0]["id"],42)
            self.assertTrue(events[0]["title"])

    def test_scheduled_same_transport_two_services(self):
        self.command("chooseDriver")
        dvr = self.rx.dvr
        now = app.receiver_dvr.now()
        for n,row in enumerate(self.rx.channels["Terrestrial"]):
            dvr.command(dict(op="add",id=str(n)*36,band="Terrestrial",route=route(row),due=now-10,
                             until=now+2000,station=row["name"],channel=row["number"],title="Test",
                             archiveDate="",event=42,start=0,end=1,manual=False))
        end = time.monotonic()+6
        while time.monotonic()<end and dvr.needed():
            dvr.tick()
            time.sleep(.05)
        self.assertIsNotNone(dvr.thread)
        dvr.thread.join(4)
        self.assertFalse(dvr.thread.is_alive())
        self.assertIsNone(self.rx.owner)
        self.assertEqual(trace(self.drivers["Terrestrial"]).count("tune-t"),1)
        for key,job in dvr.jobs.items():
            self.assertEqual(job["state"],"done",job)
            raw = subprocess.check_output([shutil.which("ffprobe"),"-v","error","-show_programs",
                          "-of","json",dvr.path(key)])
            programs = json.loads(raw)["programs"]
            self.assertEqual([p["program_id"] for p in programs],[job["sid"]])
            self.assertEqual([s["codec_name"] for s in programs[0]["streams"]],["mpeg2video","aac"])

    def test_play_verified_service_and_handoff(self):
        for band in bon.BANDS:
            self.command("chooseDriver",band)
        with self.rx.sources.session() as session:
            for band in bon.BANDS:
                for row in self.rx.channels[band]:
                    av,si,full,stats = [],[],[],[]
                    stop = threading.Event()
                    def out(data):
                        av.append(data)
                        if len(av)>35:
                            stop.set()
                    session.play(row,out,stop,si.append,full.append,lambda s,**kw: stats.append(s) if s else None)
                    self.assertTrue(si and full and av and stats)
                    self.assertEqual(stats[0]["driverLevel"],19.25)
                    self.assertGreater(len(b''.join(full)),len(b''.join(av)))
                    raw = subprocess.check_output([shutil.which("ffprobe"),"-v","error","-show_programs",
                          "-of","json","-i","pipe:0"],input=b''.join(av))
                    programs = json.loads(raw)["programs"]
                    self.assertEqual([p["program_id"] for p in programs],[row["sid"]])
                    self.assertEqual([s["codec_name"] for s in programs[0]["streams"]],["mpeg2video","aac"])
                    video = programs[0]["streams"][0]
                    self.assertEqual((video["width"],video["height"]),(352,240) if row["sid"] in (1048,151) else (256,144))
        for band,dll in self.drivers.items():
            self.assertEqual(trace(dll),["create","open","tune-t" if band=="Terrestrial" else "tune-bs","purge","close","release"])

    def test_real_receiver_callbacks_and_stop(self):
        for band in bon.BANDS:
            self.command("chooseDriver",band)
            row = self.rx.channels[band][0]
            owner = "1"*32
            blocks = []
            def send(data):
                blocks.append(data)
                if len(blocks)==9:
                    self.rx.command(dict(action="stop",owner=owner))
            with patch.object(self.rx.dvr,"feed",wraps=self.rx.dvr.feed) as feed:
                self.rx.stream(dict(action="watch", band=band,route=route(row), owner=owner,rev=self.rx.rev),
                               lambda:None,send)
                self.assertTrue(feed.called)
            self.assertEqual(len(blocks),9,self.rx.view)
            self.assertEqual(self.rx.view["phase"],"ready")
            self.assertEqual(self.rx.telemetry["status"]["backend"],"BonDriver")
            self.assertIsNone(self.rx.owner)
            self.assertEqual(trace(self.drivers[band])[-2:],["close","release"])

    def test_guide_stop_without_playback(self):
        self.command("chooseDriver","BS")
        self.rx.command(dict(action="listings",band="BS",rev=self.rx.rev))
        job=self.rx.job
        time.sleep(.5)
        self.assertEqual(self.rx.view['guideTotal'],1)
        self.command("cancelListings")
        self.assertFalse(job.is_alive())
        self.assertEqual(self.rx.view['note'],"cancelled")
        self.assertEqual(trace(self.drivers["BS"])[-2:],["close","release"])

    def test_cancel_and_dll_errors(self):
        self.command("chooseDriver")
        for failure in ("busy","crash","hang","silent"):
            flag=self.flag(failure)
            start=time.monotonic()
            self.rx.command(dict(action="scan",band="Terrestrial",rev=self.rx.rev))
            if failure in ("hang","silent"):
                time.sleep(.35)
                self.rx.command(dict(action="cancel",rev=self.rx.rev))
            self.rx.job.join(5)
            self.assertFalse(self.rx.job.is_alive())
            self.assertLess(time.monotonic()-start,4.5)
            self.assertEqual(self.rx.view["phase"],"error" if failure in ("busy","crash") else "ready")
            self.assertEqual(len(self.rx.channels["Terrestrial"]),2)
            flag.unlink()
            self.command("inspect")

    def test_changed_driver_and_wrong_transport(self):
        self.command("chooseDriver")
        row = self.rx.channels["Terrestrial"][0]
        with self.rx.sources.session() as session:
            with self.assertRaises(bon.DriverError):
                session.play({**row,"tsid":9999},self.fail,self.stop,self.fail,self.fail,lambda *a,**kw:None)
        slot = self.rx.sources.slots["Terrestrial"]
        with self.assertRaises(bon.DriverError):
            bon.Host(self.runtime,dict(slot,digest="changed"))


def ui_fixture():
    """Use only these two compiled fixture DLLs in lieu of a native dialog."""
    OUT.mkdir(parents=True,exist_ok=True)
    with TemporaryDirectory(dir=OUT) as tmp:
        root = Path(tmp)
        drivers = fixture(root,root/"runtime")
        if "--bda" in sys.argv:
            bda_fixture(root/"runtime",drivers)
        rx = fake_rx(root,root/"runtime")
        rx.view.update(chooseTuner=True)
        command = rx.command
        def native(req, **kwargs):
            path = drivers.get(req.get("band")) if req["action"]=="chooseDriver" else None
            return command(req, selected_driver=str(path) if path else None)
        rx.command = native
        with app.server(0,rx) as server:
            worker=threading.Thread(target=server.serve_forever,daemon=True)
            worker.start()
            print("READY",server.server_port,flush=True)
            try:
                for line in sys.stdin:
                    if line.strip()=="done":
                        break
            finally:
                rx.stop.set()
                rx.dvr.shutdown.set()
                server.shutdown()
                worker.join()
                if rx.job:
                    rx.job.join(6)
                for band,path in drivers.items():
                    print(band,trace(path))


if __name__ == "__main__":
    if sys.argv[1:] in (["--serve"],["--serve","--bda"]):
        ui_fixture()
    else:
        unittest.main(verbosity=2)
