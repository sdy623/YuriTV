"""Selected-service DVR. Only the receiver host owns timers and files."""
from collections import Counter
import json
import os
import re
import secrets
import queue
from datetime import datetime
import struct
import threading
import time

from receiver_bml import library, Broadcast, JST
from receiver_captions import Captions
import receiver_link as link


def route(c):
    return [c[k] for k in ('onid','tsid','sid','if_hz')]


def mux(r):
    # The current STREAM contract confirms one TSID. Equal IF alone is
    # insufficient: never silently record the wrong transport.
    return r[0],r[1],r[3]


class Service:
    """Retain original ES, PCR, descriptor-bearing PMT, SI and clock. No AV re-encode."""
    def __init__(self, row):
        self.psi = library('psi')
        self.t = self.psi.Tables()
        self.cc, self.keep, self.partial = {}, set(), b''
        self.onid,self.tsid,self.sid,_ = route(row)
        long = type('EIT',(self.psi._Assembler,),{'max_length':4093})
        self.eit = {pid:long(Counter()) for pid in (18,38,39)}
        self.video = set()
        self.audio = []
        self.aligned = False
        self.frames = 0
        self.scrambled = set()

    def feed(self, chunk):
        buf = self.partial + chunk
        if not self.aligned:
            # Pipe reads can split a TS packet. A timer may attach mid-read.
            for i in range(len(buf)-376):
                if buf[i]==buf[i+188]==buf[i+376]==71:
                    buf=buf[i:]
                    self.aligned=True
                    break
            else:
                self.partial=buf[-376:]
                return b''
        end = len(buf)//188*188
        self.partial = buf[end:]
        out = bytearray()
        def section(pid, body):
            packets,self.cc[pid] = self.psi.packetize(pid,body,self.cc.get(pid,0))
            out.extend(packets)
        t,sid = self.t,self.sid
        for at in range(0,end,188):
            if buf[at]!=71:
                raise ValueError('TS alignment lost')
            pid = ((buf[at+1]&31)<<8)|buf[at+2]
            if buf[at+1]&128:
                continue
            if pid in self.keep:
                if buf[at+3]&192:
                    self.scrambled.add(pid)
                    continue
                if pid in self.video and buf[at+3]&16:
                    self.frames += 1
                out.extend(buf[at:at+188])
            elif pid in (0,17,t.programs.get(sid)):
                t.feed(buf[at:at+188])
                if t.tsid not in (None,self.tsid) or t.onid not in (None,self.onid):
                    raise ValueError('Different transport')
                if sid not in t.pmts:
                    self.keep.clear()
                    continue
                if pid==0 or not self.keep:
                    section(0,self.psi.section(0,t.tsid,t.pat_version,struct.pack('>HH',sid,0xe000|t.programs[sid])))
                p = t.pmts[sid]
                if pid!=17 or not self.keep:
                    section(t.programs[sid],p['section'])
                    self.keep = ({s['pid'] for s in p['streams']}|{p['pcr_pid']})-set(p['ca_pids'])-{8191}
                    self.video = {s['pid'] for s in p['streams'] if s['stream_type'] in (1,2,27,36)}
                    self.audio = [s['pid'] for s in p['streams'] if s['stream_type']==15]
                if pid in (0,17) and sid in t.sdt and t.onid is not None:
                    section(17,self.psi.section(0x42,t.tsid,t.sdt_version,struct.pack('>HB',t.onid,255)+t.sdt[sid]['raw']))
            elif pid in self.eit:
                pkt = buf[at:at+188]
                for sec in self.eit[pid].feed(pkt,self.psi._packet(pkt)):
                    if len(sec)>=18 and struct.unpack_from('>H3xHH',sec,3)==(sid,self.tsid,self.onid):
                        section(pid,sec)
            elif pid in (16,20,36) and not buf[at+3]&192:
                out.extend(buf[at:at+188])
        return out


def now():
    return int(time.time()*1000)


class DVR:
    def __init__(self, rx, root):
        self.rx,self.root = rx,root
        self.index = root/'timers.json'
        # Never replace a damaged index with an empty one on next save.
        self.blocked = False
        self.jobs = {}
        if self.index.exists():
            try:
                rows = json.loads(self.index.read_text('utf8'))
                if not isinstance(rows,dict):
                    raise ValueError('Invalid index')
                for key,j in rows.items():
                    if (not re.fullmatch('[a-f0-9-]{36}',key) or j['id']!=key
                        or j['state'] not in ('waiting','recording','failed','partial','done')
                        or not isinstance(j['due'],int) or not isinstance(j['until'],int)
                        or j['route']!=route(j['row']) or j['sid']!=j['row']['sid']
                        or j['band'] not in ('BS','Terrestrial')):
                        raise ValueError('Invalid reservation')
                self.jobs = rows
            except (OSError,ValueError,KeyError,TypeError):
                self.blocked=True
        self.writers = {}
        self.background = None
        self.thread = None
        self.replays = {}
        self.viewers = {}
        self.pending = threading.Event()
        self.shutdown = threading.Event()
        self.notify = lambda busy: None
        for key,j in self.jobs.items():
            if j['state']=='recording':
                j.update(state='partial',error='Interrupted recording')
                if self.path(key).exists():
                    stat=self.path(key).stat()
                    j.update(bytes=stat.st_size,duration=max(.1,stat.st_mtime-j['created']/1000))
        self.busy = self.needed()

    def path(self,key):
        return self.root/(key+'.ts')

    def needed(self):
        return any(j['state'] in ('waiting','recording') for j in self.jobs.values())

    def save(self):
        self.root.mkdir(parents=True,exist_ok=True)
        tmp = self.index.with_suffix('.tmp')
        tmp.write_text(json.dumps(self.jobs,ensure_ascii=False),'utf8')
        os.replace(tmp,self.index)
        if self.busy!=self.needed():
            self.busy = self.needed()
            self.notify(self.busy)
        self.pending.set()

    def command(self,d):
        with self.rx.lock:
            if self.blocked:
                raise ValueError('Recording index unreadable. Existing files were preserved.')
            op,key = d['op'],d.get('id')
            if op=='add':
                if not re.fullmatch('[a-f0-9-]{36}',key) or key in self.jobs:
                    raise ValueError('Unknown or duplicate reservation')
                row = next((c for c in self.rx.channels[d['band']] if route(c)==d['route']),None)
                if not row:
                    raise ValueError('Channel unavailable')
                a,b = d['due'],d['until']
                if not (type(a)==type(b)==int and a<b and now()<b<=now()+14*86400000):
                    raise ValueError('Invalid recording time')
                for j in self.jobs.values():
                    if j['state'] in ('waiting','recording') and j['due']<b and a<j['until'] and mux(j['route'])!=mux(d['route']):
                        raise ValueError('Recording conflict · '+j['channel'])
                j = {k:d[k] for k in ('id','band','route','due','until','station','channel','title','archiveDate','event','start','end','manual')}
                j.update(state='waiting',live=True,kind='record',sid=row['sid'],row=dict(row),extension='ts',slot=not j['manual'])
                self.jobs[key]=j
                try:
                    self.save()
                except OSError:
                    del self.jobs[key]
                    raise
            elif op=='cancel':
                j = self.jobs[key]
                if key in self.writers:
                    self.finish(j,manual=True)
                elif j['state']=='waiting':
                    del self.jobs[key]
                    self.save()
            elif op=='delete':
                j = self.jobs[key]
                if j['state'] in ('waiting','recording'):
                    raise ValueError('Recording in progress')
                self.path(key).unlink(missing_ok=True)
                j['bytes']=0
                self.save()
            elif op!='list':
                raise ValueError('Unknown action')
            return list(self.jobs.values())

    def finish(self,j,error='',manual=False):
        key = j['id']
        if key in self.writers:
            writer,service = self.writers.pop(key)
            try:
                writer.close()
            except OSError:
                error = 'Storage unavailable'
            if not service.frames:
                error = 'No clear video for this service'
            elif service.scrambled & service.keep:
                error = error or 'Some components were scrambled'
            elif not manual and j['created']>j['due']+10000:
                error = error or 'Recording started late'
            j.update(duration=(now()-j['created'])/1000,bytes=self.path(key).stat().st_size if service.frames else 0,
                     tracks=len(service.audio))
        j.update(state=('partial' if j.get('bytes') else 'failed') if error else 'done',error=error)
        self.save()

    def feed(self,row,chunk):
        if not self.writers and not self.viewers:
            return
        with self.rx.lock:
            for q,stop in self.viewers.values():
                try:
                    q.put_nowait(chunk)
                except queue.Full:
                    stop.set()  # Slow viewers must never block recording.
            for key,(f,service) in list(self.writers.items()):
                job = self.jobs[key]
                if mux(job['route'])!=mux(route(row)):
                    continue
                try:
                    f.write(service.feed(chunk))
                except (ValueError,OSError):
                    self.finish(job,'Transport or storage failure')

    def detach(self,owner):
        if not (self.writers or self.viewers) or owner!=self.rx.owner:
            return False
        self.background = owner
        return True

    def run_stream(self,j,rev,owner):
        try:
            self.rx.stream(dict(action='watch',owner=owner,band=j['band'],route=j['route'],rev=rev),
                           lambda:None,lambda data:None)
        except Exception:
            with self.rx.lock:
                if j['id'] in self.writers:
                    self.finish(j,'Receiver unavailable')
        finally:
            with self.rx.lock:
                if self.background==owner:
                    self.background=None

    def tick(self):
        r = self.rx
        with r.lock:
            stamp=now()
            for j in list(self.jobs.values()):
                if j['state']=='recording':
                    if stamp>=j['until']:
                        self.finish(j)
                    elif not r.owner and not (self.thread and self.thread.is_alive()):
                        self.finish(j,'Broadcast interrupted')
                    continue
                if j['state']!='waiting' or stamp<j['due']:
                    continue
                if stamp>=j['until']:
                    self.finish(j,'Recording window missed')
                    continue
                if self.thread and self.thread.is_alive() and not r.owner:
                    continue
                if r.owner:
                    if mux(r.telemetry['route'])!=mux(j['route']):
                        self.finish(j,'Tuner busy on another transport')
                        continue
                    if r.stop.is_set():
                        continue
                elif r.view['phase']!='ready' or not r.view['available']:
                    if stamp>j['due']+15000:
                        self.finish(j,'Receiver unavailable')
                    continue
                try:
                    service=Service(j['row'])
                    self.writers[j['id']]=(self.path(j['id']).open('xb'),service)
                except OSError:
                    self.finish(j,'Cannot create recording')
                    continue
                j.update(state='recording',created=stamp)
                self.save()
                if not r.owner:
                    self.background=secrets.token_hex(16)
                    self.thread=threading.Thread(target=self.run_stream,args=(j,r.rev,self.background),daemon=True)
                    self.thread.start()
            if self.background and not self.writers and not self.viewers and self.background==r.owner:
                r.stop.set()

    def run(self):
        while not self.shutdown.is_set():
            self.pending.wait(.25)
            self.pending.clear()
            if self.busy or self.background:
                try:
                    self.tick()
                except OSError:
                    # A full disk must not leave a hidden receiver running.
                    with self.rx.lock:
                        for key,(f,_) in list(self.writers.items()):
                            try:
                                f.close()
                            except OSError:
                                pass
                            self.jobs[key].update(state='failed',error='Recording storage unavailable')
                        self.writers.clear()
                        if self.background and self.background==self.rx.owner:
                            self.rx.stop.set()
                        self.blocked=True
                        self.busy=False
                        self.notify(False)
                    return

    def follow(self,d,start,write):
        # Independent read-only subscription to the already tuned multiplex.
        owner=d['owner']
        r=self.rx
        with r.lock:
            row=next((c for c in r.channels[d['band']] if route(c)==d['route']),None)
            if (not row or not r.owner or r.stop.is_set() or not self.writers
                or mux(route(row))!=mux(r.telemetry['route']) or owner in self.replays
                or not re.fullmatch('[a-f0-9]{32}',owner)):
                raise ValueError('Recording transport unavailable')
            lease=r.owner
            bml,cc,stop=Broadcast(),Captions(),threading.Event()
            q=queue.Queue(128)
            self.viewers[owner]=(q,stop)
            self.replays[owner]=(bml,cc,stop)
        try:
            with bml.capture(row) as pages,cc.capture(row,link.ffmpeg_path()) as subs:
                av=link.AVTransport(row['sid'])
                start()
                while not stop.is_set() and r.owner==lease:
                    try:
                        block=q.get(timeout=.25)
                    except queue.Empty:
                        continue
                    if not av.tables.programs and not av.partial:
                        offset=next((n for n in range(min(188,len(block)-376)) if block[n]==block[n+188]==block[n+376]==71),None)
                        if offset is None:
                            continue
                        block=block[offset:]
                    pages(block)
                    subs(block)
                    data=av.feed(block)
                    if data:
                        write(data)
        except (ConnectionError,ValueError,link.ScrambledVideo):
            pass
        finally:
            with r.lock:
                self.viewers.pop(owner,None)
                self.replays.pop(owner,None)
                self.pending.set()

    def replay(self,d,start,write):
        key,owner = d['id'],d['owner']
        with self.rx.lock:
            j=self.jobs[key]
            if not j.get('bytes') or not re.fullmatch('[a-f0-9]{32}',owner) or owner in self.replays:
                raise ValueError('Recording unavailable')
            seconds=max(0,min(float(d.get('offset',0)),j.get('duration',0)))
            epoch=j['created']/1000+seconds
            bml=Broadcast(clock=lambda:datetime.fromtimestamp(epoch,JST),queue_size=512)
            cc,stop=Captions(),threading.Event()
            self.replays[owner]=(bml,cc,stop)
        try:
            with self.path(key).open('rb') as f, bml.capture(j['row']) as pages, cc.capture(j['row'],link.ffmpeg_path()) as subs:
                av=link.AVTransport(j['sid'])
                av.audio_index=int(d.get('track',0))
                start()
                if seconds and j.get('duration'):
                    # Rebuild BML from prior packets only. Do not seek to future pages.
                    dest=int(seconds/j['duration']*j['bytes']/188)*188
                    f.seek(max(0,dest-188*240000))
                    while f.tell()<dest:
                        block=f.read(min(dest-f.tell(),188*768))
                        if not block:
                            break
                        pages(block)
                first=time.monotonic()
                rate=j['bytes']/max(.1,j.get('duration',0))
                size=0
                while not stop.is_set() and (block:=f.read(188*128)):
                    pages(block)
                    subs(block)
                    data=av.feed(block)
                    if data:
                        write(data)
                    size+=len(block)
                    stop.wait(max(0,first+size/rate-time.monotonic()-.35))
                stop.wait(.6)
        except ConnectionError:
            pass  # Closing or seeking the player cancels the previous response.
        finally:
            with self.rx.lock:
                self.replays.pop(owner,None)
