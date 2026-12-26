'use strict';
// Read only the Yuri TV state feed and committed video. This view never asks the tuner to act.
window.liveDiagnostics=(()=>{
  const tabs=['Receiver','Transport','Timing','Playback','Service'];
  const defaults=new Set(['constellation','rf','integrity','changes','windows','render','channel','carousel']);
  const signalTTL=2500;
  const expanded=new Map();
  const numbers=new Intl.NumberFormat('en-US');
  const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const str=value=>typeof value==='string'&&value.trim()?value:'—';
  const n=value=>Number.isFinite(value)?numbers.format(value):'—';
  const dec=(value,digits,unit)=>Number.isFinite(value)?value.toFixed(digits)+unit:'—';
  const hex=value=>Number.isInteger(value)&&value>=0?'0x'+value.toString(16).toUpperCase().padStart(4,'0'):'—';
  const yn=value=>typeof value==='boolean'?(value?'Yes':'No'):'—';
  const mhz=value=>value>0?dec(value/1e6,6,' MHz'):'—';
  const ms=value=>value>=0&&value!==null?dec(value,1,' ms'):'—';
  const bytes=value=>Number.isFinite(value)?n(value)+' B':'—';
  const count=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)?n(a)+' / '+n(b):'—';
  const statusName=v=>({idle:'Idle',playing:'Playing',stopping:'Stopping',starting:'Starting',acquiring:'Acquiring'})[v]||str(v);
  const rows=(object,cls='ldRows')=>'<dl class="'+cls+'">'+Object.entries(object).map(([k,v])=>
    '<div><dt>'+esc(k)+'</dt><dd>'+esc(v??'—')+'</dd></div>').join('')+'</dl>';
  const overview=object=>rows(object,'ldOverview');
  const note=message=>'<p class="ldNote">'+esc(message)+'</p>';
  const detail=(key,label,summary,body)=>'<details data-group="'+key+'"'+
    ((expanded.get(key)??defaults.has(key))?' open':'')+'><summary><span>'+esc(label)+'</span>'+
    (summary?'<small>'+esc(summary)+'</small>':'')+'</summary><div class="ldValues">'+body+'</div></details>';
  const counters=source=>Object.fromEntries(Object.entries(source||{}).filter(([,v])=>Number.isFinite(v)).map(([k,v])=>
    [k.replaceAll('_',' ').replace(/^./,c=>c.toUpperCase()),n(v)]));
  function fpgaCounters(source,terrestrial,total=false){
    const values=counters(source);
    if('Sync losses' in values){
      // ST-02 uses the same field for two different quantities. A mixed
      // lifetime total can't be interpreted as a satellite loss count.
      if(total){
        delete values['Sync losses'];
      }else if(terrestrial){
        delete values['Sync losses'];
        const mask=source.sync_losses;
        values['T media flags']=hex(mask)+(mask===0x10?' · TMCC marker':mask===2?' · FEC':'');
      }
    }
    return rows(values);
  }
  const section=(key,label,summary,c,data)=>detail(key,label,summary,Object.values(data).some(v=>v!=='—')?rows(data):note(c));
  let root,scroll,content,station,tab=0,prior,closing=false,finishTimer,signalTimer,report;
  let videoSample,tsSample;

  function browser(video){
    if(!video)return videoSample=undefined,{};
    const quality=video.getVideoPlaybackQuality?.()||{}, at=performance.now(), pts=video.currentTime;
    let ahead=Number.isFinite(pts)&&!video.wave?0:null;
    for(let i=0;i<video.buffered.length;i++){
      if(video.buffered.start(i)<=pts&&pts<=video.buffered.end(i)){ahead=video.buffered.end(i)-pts;break}
    }
    let fps;
    if(videoSample?.video===video){
      const dt=at-videoSample.at;
      if(dt>=650){
        const delta=quality.totalVideoFrames-videoSample.total;
        const dropped=quality.droppedVideoFrames-videoSample.dropped;
        if(dt<=3000&&!video.paused&&pts>videoSample.pts&&delta>0&&dropped>=0&&dropped<=delta)
          fps=(delta-dropped)*1000/dt;
      }else fps=videoSample.fps;
      if(dt<650)return {fps,total:quality.totalVideoFrames,drop:quality.droppedVideoFrames,ahead};
    }
    videoSample={video,at,pts,total:quality.totalVideoFrames,dropped:quality.droppedVideoFrames,fps};
    return {fps,total:quality.totalVideoFrames,drop:quality.droppedVideoFrames,ahead};
  }

  function throughput(tel,st,active){
    const {packets}=st.transport||{}, prefix=st.fpga?.epoch;
    const driver=st.backend==='BonDriver'||st.backend==='BDA';
    if(!active||!Number.isFinite(packets)||(!driver&&(!st.locked||!st.session||!Number.isFinite(prefix))))
      return tsSample=undefined,undefined;
    const t=tel.sampledAt, current=tsSample;
    const key=JSON.stringify([st.session,st.tsid,st.sid,prefix]);
    if(current?.key===key&&t===current.t)return current.rate;
    const dt=t-current?.t, delta=packets-current?.packets;
    const rate=current?.key===key&&dt>=250&&dt<=4000&&delta>=0?delta*188*8/dt/1000:undefined;
    tsSample={t,key,packets,rate};
    return rate;
  }

  function data(){
    const app=window.studioReceiver?.state||{}, tel=app.telemetry||{};
    const state=typeof s==='undefined'?{}:s;
    const channel=state.pending?.c?.live?state.pending.c:state.playing?.live?state.playing:null;
    const video=typeof player==='undefined'||!state.playing?.live||state.pending?.c?.live?null:player;
    const vid=browser(video), st=tel.status||{}, age=Number.isFinite(tel.sampledAt)?Math.max(0,Date.now()-tel.sampledAt):null;
    const observed=age!==null&&age<=5000;
    const sameRoute=channel&&Array.isArray(tel.route)&&[channel.onid,channel.tsid,channel.sid,channel.if_hz]
      .every((value,i)=>value===tel.route[i]);
    const local=channel?.band==='Terrestrial'&&sameRoute&&tel.timing?.localMux;
    const matches=!!channel&&st.tsid===channel.tsid&&st.sid===(local?tel.timing.carrierSid:channel.sid);
    // Ignore a previous service's counters during a switch; idle STATUS is only an identity/state sample.
    const active=observed&&tel.live===true&&matches&&(!tel.route||sameRoute);
    const live=active?st:{};
    const log=channel&&typeof stationKey==='function'?[...(state.requests||[])].reverse().find(x=>x.live&&x.station===stationKey(channel)):{};
    // Local startup milestones may arrive before the first remote sample.
    const windowTiming=sameRoute||active||(!channel&&observed&&!tel.live)?tel.timing||{}:{};
    const onAir=active&&live.state==='playing'&&live.locked===true&&live.fpga?.valid===true&&
      Number.isInteger(live.fpga.epoch)&&live.session>0;
    const ground=channel?.band==='Terrestrial';
    const fresh=(value,elapsed)=>onAir&&value?.epoch===live.fpga.epoch&&Number.isFinite(elapsed)&&
      elapsed>=0&&age+elapsed<signalTTL;
    const z=live.symbols,b=live.ber;
    const symbols=fresh(z,live.symbol_age_ms)&&(ground?
      z.source==='TST2'&&z.modulation==='64QAM'&&z.layer==='B':z.source==='SYM1'&&z.modulation==='8PSK')?z:null;
    const ber=fresh(b,live.ber_age_ms)&&Number.isSafeInteger(b.bit_errors)&&Number.isSafeInteger(b.bits)&&
      b.bits>0&&b.bit_errors>=0&&b.bit_errors<=b.bits?b:null;
    return {app,tel,st,live,age,active,channel,video,vid,sameRoute,log:log||{},windowTiming,
      bitrate:throughput(tel,live,active),packet:live.transport||{},onAir,ground,symbols,ber};
  }

  function iqGraph(z){
    const points=z?.points||[];
    const ideal=!z?[]:z.modulation==='64QAM'?
      [-7,-5,-3,-1,1,3,5,7].flatMap(i=>[-7,-5,-3,-1,1,3,5,7].map(q=>[i/Math.sqrt(42),q/Math.sqrt(42)])):
      Array.from({length:8},(_,i)=>[Math.cos(i*Math.PI/4),Math.sin(i*Math.PI/4)]);
    const peak=points.reduce((v,[i,q])=>Math.max(v,Math.abs(i),Math.abs(q)),1.25);
    const scale=84/(Math.ceil(peak*4)/4), x=i=>(100+i*scale).toFixed(2), y=q=>(100-q*scale).toFixed(2);
    const guides=ideal.map(([i,q])=>'<circle cx="'+x(i)+'" cy="'+y(q)+'" r="2.65"/>').join('');
    const samples=points.map(([i,q])=>'M'+x(i)+' '+y(q)+'h.02').join('');
    const description=points.length?z.modulation+' live constellation, '+points.length+' I/Q pairs':'Constellation not available';
    return '<svg class="ldIq" role="img" aria-label="'+esc(description)+'" viewBox="0 0 200 200">'+
      '<path class="ldAxes" d="M12 100h176 M100 12v176 M12 54h176 M12 146h176 M54 12v176 M146 12v176"/>'+
      '<text class="ldAxisLabel" x="183" y="94">I</text><text class="ldAxisLabel" x="105" y="20">Q</text>'+
      (points.length?'<g class="ldIdeal">'+guides+'</g><path class="ldPoints" d="'+samples+'"/>':
        '<text class="ldEmptyIq" x="100" y="128" text-anchor="middle">No live symbols</text>')+'</svg>';
  }

  function signal(d){
    const {channel,ground,live,onAir,age,symbols:z,ber:b}=d;
    const mode=z?.modulation==='64QAM'?'64-QAM · Layer B':z?.modulation==='8PSK'?'8PSK · SYM1':
      channel?(ground?'Terrestrial':'BS'):'Waiting for live TV';
    const berStage=b?.stage?.replace(/(^|-)rs$/,'$1RS').replace('viterbi','Viterbi');
    const berValue=b?(b.bit_errors/b.bits).toExponential(3):'—';
    const signalRows=rows({
      'MER estimate':dec(z?.mer_db,2,' dB'),
      'RMS EVM':dec(z?.evm_percent,2,'%'),
      'I/Q pairs':n(z?.points?.length),
      'Sample age':z?ms(live.symbol_age_ms+age):'—',
      'BER':berValue
    });
    const seal=z?(ground?'Soft-decision estimate from demodulator LLRs. Not raw I/Q.':
      'SYM1 decision-directed estimate against the nearest unit 8PSK symbol. Not C/N.'):
      !channel?'Start live TV to see demodulator measurements.':
      !onAir?'Waiting for signal lock and a current receiver sample.':
      live.observe==='unsupported'?'This receiver does not support live symbol observation.':
      ground?'This receiver has not reported fresh terrestrial symbol estimates.':
      'No fresh SYM1 symbol window from the receiver.';
    const bitNote=b?('BER · '+berStage+(b.layer?' · Layer '+b.layer:'')+' · '+n(b.bit_errors)+' / '+n(b.bits)+' bits in the reported window.'):
      'BER unavailable: no stage-specific bit-error count and denominator for this sample.';
    return detail('constellation','Constellation',mode,'<div class="ldSignal">'+iqGraph(z)+signalRows+'</div>'+
      note(seal)+'<p class="ldBerNote">'+esc(bitNote)+'</p>');
  }

  function receiver(d){
    const {live,app,st,age}=d, f=live.fpga?.valid?live.fpga:{}, rf=live.rf||{};
    if(app.localTuner){
      const device=app.drivers?.[d.channel?.band];
      return overview({Receiver:device?.family||st.backend||'BonDriver','Signal level':dec(live.driverLevel,2,''),
        'TS packets':n(live.transport?.packets)})+detail('connection','TV Tuners',device?.arch||'',
        rows({'Terrestrial':app.drivers.Terrestrial?.name,'BS':app.drivers.BS?.name,
          ...(device?.mode?{'Broadcast source':device.mode,'TSID':n(live.tsid)}:
            {'Tuning space':n(d.channel?.space),'Driver channel':n(d.channel?.channel)}),'Service ID':n(live.sid)})+
        note(device?.mode?'Signal level is not available for this BDA profile.':'Signal level is reported by the driver. Units vary by tuner.'));
    }
    return overview({'Receiver':!app.connected?'Offline':age===null?'Online':statusName(st.state),'RF lock':yn(live.locked),'IIO RSSI':dec(rf.rssi_db,1,' dB')})+
      signal(d)+
      section('rf','RF front end',live.requested_rf_hz?'ISDB-T · RF':'Demodulator','RF readings are available when a matching live service is tuned.',{
        'Requested RF':mhz(live.requested_rf_hz),'Requested IF':mhz(live.requested_if_hz),'Reported IF':mhz(live.actual_if_hz),
        'IIO RSSI':dec(rf.rssi_db,2,' dB'),'Gain':dec(rf.gain_db,2,' dB'),'Carrier offset':dec(rf.cfo_hz,1,' Hz'),
        'C/N':dec(rf.cn_db,2,' dB')
      })+
      section('fpga','FPGA & DMA',Number.isFinite(f.epoch)?'Epoch '+n(f.epoch):'','No valid FPGA sample for this service.',{
        'Sample age on receiver':ms(f.age_ms),'Flags':hex(f.flags),'FIFO level / peak':count(f.fifo_level,f.fifo_peak),
        'DDR occupancy':n(f.ddr_occupancy),'Cycle wraps':n(f.cycle_wraps),'Unexpected epochs':n(f.unexpected_epochs),'Ambiguous gaps':n(f.ambiguous_gaps)
      })+
      (f.run?detail('fpga-run','Sync & error correction','Current acquisition',fpgaCounters(f.run,live.standard==='ISDB-T')):'')+
      (f.total?detail('fpga-total','FPGA totals','Across acquisitions',fpgaCounters(f.total,live.standard==='ISDB-T',true)):'')+
      detail('connection','Connection','Yuri TV',rows({
        'Receiver state':age===null?'—':statusName(st.state),'Snapshot age':age===null?'—':dec(age/1000,1,' s'),
        'Session drained':yn(st.drained),'Backend':str(st.backend??app.identity?.backend),
        'Available to tune':yn(app.available)
      }));
  }

  function transport(d){
    const {packet:p,live:l,bitrate}=d, stream=l.stream||{};
    const labels={0:'PAT',16:'NIT',17:'SDT',18:'EIT',20:'TDT / TOT',8191:'Null'};
    const pids=Array.isArray(p.pids)?p.pids.filter(x=>x&&Number.isInteger(x.pid)).sort((a,b)=>(b.packets||0)-(a.packets||0)):[];
    const pidRows=pids.map(x=>'<tr>'+[hex(x.pid),x.pid===p.pmt_pid?'PMT':labels[x.pid]||str(x.role),
      n(x.packets),count(x.cc,x.tei),n(x.encrypted)].map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('');
    return overview({'TS rate':dec(bitrate,2,' Mbps'),'Packets':n(p.packets),'Continuity errors':n(p.cc)})+
      section('integrity','Transport integrity','188-byte TS','Waiting for a live transport snapshot.',{
        'Continuity errors':n(p.cc),'TEI packets':n(p.tei),'PSI CRC errors':n(p.psi_crc_errors),
        'Signalled discontinuities':n(p.signalled_discontinuities),'Duplicates / malformed':count(p.duplicates,p.malformed),
        'Scrambled packets':n(p.encrypted),'Post-CA scramble':n(p.post_ca_scramble),'RS bad tags':n(p.rs_bad_tags),
        'RS corrected symbols / packets':count(p.rs_corrected_symbols,p.rs_corrected_packets),
        'RS bad / corrected ppm':count(p.rs_bad_ppm,p.rs_corrected_packet_ppm),
        'Source skips / duplicates':count(l.source_seq_skips,l.source_seq_duplicates)
      })+
      detail('pids','PID distribution',pids.length?pids.length+' PIDs':'',
        pids.length?'<table class="ldTable" aria-label="PID distribution"><thead><tr><th>PID</th><th>Role</th><th>Packets</th><th>CC / TEI</th><th>Scrambled</th></tr></thead><tbody>'+pidRows+'</tbody></table>':note('No PID counters reported.'))+
      section('stream','Stream & throughput','Receiver output','No receiver stream statistics.',{
        'Stream connected':yn(stream.connected),'Payload sent':bytes(stream.payload_bytes_sent),
        'Queue high-water mark':bytes(stream.queue_high_bytes),'Slow receiver disconnects':n(stream.slow_disconnects)
      })+(l.transport_total?detail('transport-total','Transport totals','Across acquisitions',rows(counters(l.transport_total))):'');
  }

  // Request objects are unique even when the viewer returns to a station.
  // Freeze the first matching startup trace; a later relock isn't a new tune.
  const recent=[];
  function rememberSwitch({log,active,live}){
    if(!log.route||!Number.isFinite(log.frame)||log.error)return;
    let entry=recent.find(r=>r.log===log);
    if(!entry){
      entry={log};recent.unshift(entry);
      if(recent.length>5)recent.pop();
    }
    if(active&&live.state==='playing'&&live.switch&&!entry.trace)entry.trace=live.switch;
  }
  function switchHistory(){
    if(!recent.length)return '';
    const value=v=>Number.isFinite(v)&&v>=0?Math.round(v):'—';
    const delta=(end,start)=>Number.isFinite(end)&&Number.isFinite(start)?value(end-start):'—';
    const body=recent.map(({log,trace:z={}})=>'<tr><td>'+esc(log.route)+'</td><td>'+value(z.worker_ack_ms)+
      '</td><td>'+delta(z.first_ts_ms,z.worker_ack_ms)+'</td><td>'+delta(z.pmt_ready_ms,z.first_ts_ms)+
      '</td><td>'+delta(log.frame,log.key)+'</td></tr>').join('');
    return detail('changes','Recent tunes','Milliseconds',
      '<table class="ldTable ldChanges" aria-label="Recent channel timings"><thead><tr><th>Channel</th><th>Worker</th><th>TS wait</th><th>PSI</th><th>Frame</th></tr></thead><tbody>'+
      body+'</tbody></table>'+note('Worker start, wait for first TS, then program tables. Frame is the total from selection to first picture.'));
  }
  function workerTiming(w){
    if(!w)return '';
    return section('worker','Receiver startup',w.mode_change?'Mode change':w.warm_rf?'RF reused':'Same mode','Timing unavailable.',{
      'Stop and drain':ms(w.drain_ms),'Release and prepare':ms(w.prepare_ms),
      'Mode switch and checks':ms(w.mode_ms),'Configure and start':ms(w.start_ms)
    });
  }
  function timing(d){
    const {live,log,windowTiming:w}=d, z=live.switch||{};
    const elapsed=(end,start)=>Number.isFinite(start)&&end>=start?ms(end-start):'—';
    const open=w.tuneStartMs+w.tuneMs+w.streamMs;
    return overview({'Request to frame':ms(log.frame-log.key),'Tune':w.localMux?'Same RF':ms(w.tuneMs),'First A/V packets':ms(w.avPacketMs)})+
      switchHistory()+workerTiming(z.worker)+
      detail('windows','Yuri TV pipeline',w.transfer?'Channel change':'Windows clock',rows({
        'Previous channel released':w.transfer?ms(w.handoffMs):'—',
        'Prepare tuner connection':elapsed(w.tuneStartMs,w.handoffMs),
        'Tune acknowledged':ms(w.tuneMs),'Open stream':ms(w.streamMs),
        'Stream to first TS':elapsed(w.transportMs,open),
        'TS to clear packets':elapsed(w.clearMs,w.transportMs),
        'Select A/V packets':elapsed(w.avPacketMs,w.clearMs),
        'Preconnected stream':yn(w.warmStream),
        'Local service change':yn(!!w.localMux),
        'First frame media time':dec(log.firstPTS,3,' s'),
        'First to second picture':ms(d.video?.wave?.firstHoldMs)
      })+note('Each row shows one stage. Totals above start at the viewer request (frame) or local server request (A/V packets).'))+
      section('switch','Receiver switch timing',z.path?str(z.path).toUpperCase():'','No switch timing reported by the receiver for this service.',{
        'Worker ACK':ms(z.worker_ack_ms),'Lock observed':ms(z.lock_observed_ms),'First TS':ms(z.first_ts_ms),
        'PAT':ms(z.pat_ms),'PMT ready':ms(z.pmt_ready_ms),'First send':ms(z.first_send_ms),'Old prefix packets':n(z.old_prefix_packets)
      });
  }

  function playback(d){
    const {video:v,vid:b,active,tel,channel,windowTiming:w}=d;
    const drop=b.total>0?dec(100*b.drop/b.total,2,'%'):'—';
    return overview({'Displayed FPS':dec(b.fps,1,' fps'),'Dropped frames':n(b.drop),[v?.wave?'Picture queue':'Buffered ahead']:v?.wave?n(v.wave.queued)+' frames':dec(b.ahead,2,' s')})+
      section('render','Playback quality','Browser counters',channel?'Waiting for the first frame.':'Start live TV to see playback counters.',{
        'State':v?(v.ended?'Ended':v.paused?'Paused':'Playing'):'—',
        'Readiness':v?['Nothing','Metadata','Current data','Future data','Enough data'][v.readyState]??'—':'—',
        'Playhead':dec(v?.currentTime,2,' s'),'Video frames':n(b.total),'Dropped / total':count(b.drop,b.total),
        'Dropped share':drop,'Playback rate':dec(v?.playbackRate,2,'×'),
        ...v?.wave?{'Frame callbacks >75 ms':n(v.wave.stalls),'Longest callback interval':ms(v.wave.maxGapMs),
          'Only one frame in gap':n(v.wave.singleFrameGaps),'Submissions >75 ms':n(v.wave.writeGaps),
          'Longest submission interval':ms(v.wave.maxWriteGapMs),'Fallback submissions':n(v.wave.rescued),
          'Longest UI interval':ms(v.wave.maxUiGapMs),'Longest decoder interval':ms(v.wave.maxDecodeGapMs),
          'Longest TS read interval':ms(v.wave.maxReadGapMs),'Video PTS gaps >60 ms':n(v.wave.ptsGaps),
          'TS pull wait · max':ms(v.wave.maxPullMs),'Decoder credit wait · max':ms(v.wave.maxCreditMs),
          'Receiver read · max':ms(w.maxInputMs),'SI + pipe input · max':ms(w.maxFeedMs),
          'Clear stream read · max':ms(w.maxClearMs),'Service selection + data · max':ms(w.maxSelectMs),
          'Selected A/V wait · max':ms(w.maxSupplyMs),'State lock · max':ms(w.maxLockMs),
          'Host pipe write · max':ms(w.maxWriteMs),
          'Peak picture queue':n(v.wave.peakQueue),'Peak video lead':ms(v.wave.maxLeadMs),
          'Pressure skips':n(v.wave.trimmed),'PTS resets':n(v.wave.resets),
          'Submission lateness (− early)':dec(v.wave.syncMs,0,' ms'),'Peak submission offset':ms(v.wave.maxSyncMs),
          'Skipped before display':n(v.wave.skipped),'Audio underrun time':ms(v.wave.starvedMs),
          'Decoded audio PTS gaps':n(v.wave.sourceGaps)}:{'Buffer ahead':dec(b.ahead,2,' s')},
        'Output volume':v?.muted?'Muted':dec(v?.volume*100,0,'%')
      })+
      section('output','Decoded output','Yuri TV player','Output statistics are not available until the stream opens.',{
        'Coded dimensions':v?.wave?.codedWidth?v.wave.codedWidth+' × '+v.wave.codedHeight:'—',
        'Display dimensions':v?.videoWidth&&v.videoHeight?v.videoWidth+' × '+v.videoHeight:'—',
        'Playback path':v?.wave?'ZeroWave · WASM':'—',
        'Selected TS bytes':active?bytes(tel.bytes):'—',
        'Picture queue':n(v?.wave?.queued),'Skipped before display':n(v?.wave?.skipped),
        'Audio blocks':n(v?.wave?.audio),'Audio resyncs':n(v?.wave?.late),
        'Audio queued at last write':ms(v?.wave?.audioAheadMs),
        'Audio underrun time':ms(v?.wave?.starvedMs),
        'Decoded audio PTS gaps':n(v?.wave?.sourceGaps),
        'Missing audio by PTS':ms(v?.wave?.sourceGapMs)
      });
  }

  function service(d){
    const {app,channel,packet}=d,c=channel||{};
    const list=app.channels||{}, bs=list.BS?.length, terrestrial=list.Terrestrial?.length, scan=app.lastScan;
    const onAir=Array.isArray(c.events)?c.events.length:null;
    const b=d.sameRoute&&app.carousel;
    return overview({'Terrestrial saved':n(terrestrial),'BS saved':n(bs),'Receiver list':n(app.listed)})+
      section('channel','Channel identity',str(c.band)==='—'?'':str(c.band),'No selected live service.',{
        'Station':str(c.name),'Service ID':n(c.sid),'Transport stream ID':hex(c.tsid),'Original network ID':hex(c.onid),
        'Programme map PID':hex(packet.pmt_pid),'Multiplex centre':mhz(c.if_hz),'EPG entries':n(onAir)
      })+(b?section('carousel','Data broadcast',str(b.stage),'Waiting for service identity.',{
        'Entry PID':hex(b.pid),'Entry blocks':count(b.received,b.total),'Complete modules':count(b.modules,b.announced),
        'Data blocks processed':n(b.blocks),'Reused blocks':n(b.restored),'CRC failures':n(b.crc),
        'Continuity gaps':n(b.gaps),'Scrambled / damaged packets':n(b.errors),'Skipped input buffers':n(b.dropped),
        ...(b.sampleStatus?{'BS 161 · One-time sample':str(b.sampleStatus),'Data files saved':n(b.sampleFiles)}:{})
      }):'')+(scan?detail('scan','Last channel scan',str(scan.band)==='—'?'':str(scan.band),rows({
        'Last carrier':str(scan.carrier),'Frequencies checked':count(scan.done,scan.total),'Result':str(scan.error),'Receiver code':str(scan.code)
      })): '');
  }

  const pages=[receiver,transport,timing,playback,service];
  function ensureDialog(){
    if(root)return;
    root=document.createElement('dialog');
    root.id='liveDiagnostics';root.setAttribute('aria-labelledby','ldTitle');
    root.innerHTML='<div class="ldShell"><div class="ldHead"><div><span class="ldEyebrow">Yuri TV</span>'+
      '<h2 id="ldTitle">Live Diagnostics</h2><p class="ldStation"></p></div>'+
      '<button class="ldClose" type="button" aria-label="Close diagnostics">'+
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15"/></svg></button></div>'+
      '<div class="ldTabs" role="tablist" aria-label="Diagnostics categories">'+tabs.map((label,i)=>
        '<button type="button" role="tab" id="ldTab'+i+'" aria-controls="ldPanel">'+label+'</button>').join('')+'</div>'+
      '<div class="ldScroll"><div id="ldPanel" role="tabpanel" tabindex="0"></div></div>'+
      '<div class="ldFooter">← → Tabs · ↑ ↓ Browse · Enter Expand · Esc Close</div></div>';
    document.body.append(root);
    scroll=root.querySelector('.ldScroll');content=root.querySelector('#ldPanel');station=root.querySelector('.ldStation');
    root.querySelector('.ldClose').onclick=close;
    root.addEventListener('cancel',e=>{e.preventDefault();close()});
    root.addEventListener('click',e=>{
      if(e.target===root)close();
      const btn=e.target.closest('[role="tab"]');
      if(btn)choose(Array.from(root.querySelectorAll('[role="tab"]')).indexOf(btn));
    });
    content.addEventListener('toggle',e=>{
      if(e.target.matches('details[data-group]'))expanded.set(e.target.dataset.group,e.target.open);
    },true);
  }

  // Keep headers and details nodes stable between receiver polls. A user may
  // be scrolling inside a long PID list while new samples come in.
  function paint(){
    const d=report, c=d.channel;
    station.textContent=c?[c.band==='BS'?'BS '+c.sid:'Terrestrial '+(c.number||c.sid),c.name].filter(Boolean).join(' · '):
      (d.app.connected?'Receiver connected':'Receiver offline');
    const savedScroll=scroll.scrollTop;
    const template=document.createElement('template');
    const label=d.active?'Receiver and browser · Live':
      d.age!==null&&d.age>5000?'Last receiver snapshot · '+dec(d.age/1000,0,' s ago'):
      c?'Waiting for a matching live snapshot':d.app.connected?'Yuri TV · No active live service':'Yuri TV · Receiver offline';
    template.innerHTML='<p class="ldSource">'+esc(label)+'</p>'+pages[tab](d);
    studioLanguage.apply(template.content);
    const nodes=[...template.content.children];
    const old=new Map([...content.querySelectorAll(':scope > details')].map(x=>[x.dataset.group,x]));
    nodes.forEach((fresh,i)=>{
      const placed=content.children[i];
      const keep=fresh.dataset.group?old.get(fresh.dataset.group):placed?.className===fresh.className?placed:null;
      if(keep){
        if(keep.matches('details')){
          // Leave the native summary focused and the current expansion intact.
          const summary=keep.querySelector('summary'), updated=fresh.querySelector('summary');
          if(summary.innerHTML!==updated.innerHTML)summary.innerHTML=updated.innerHTML;
          const vals=keep.querySelector('.ldValues'), markup=fresh.querySelector('.ldValues').innerHTML;
          if(vals.innerHTML!==markup)vals.innerHTML=markup;
        }else if(keep.innerHTML!==fresh.innerHTML)keep.innerHTML=fresh.innerHTML;
        if(keep!==placed)content.insertBefore(keep,placed||null);
      }else content.insertBefore(fresh,placed||null);
    });
    while(content.children.length>nodes.length)content.lastElementChild.remove();
    scroll.scrollTop=savedScroll;
  }

  const tabButton=()=>root.querySelector('#ldTab'+tab);
  function choose(i,focus=true){
    if(tab!==i||!content.firstChild){
      const bar=root.querySelector('.ldTabs'),direction=Math.sign(i-tab);
      const from=root.open&&direction?uiMotion.origin(bar):null;
      tab=i;
      root.querySelectorAll('[role="tab"]').forEach((b,j)=>{
        b.setAttribute('aria-selected',String(j===tab));b.tabIndex=j===tab?0:-1;
      });
      content.setAttribute('aria-labelledby',tabButton().id);
      content.replaceChildren();paint();scroll.scrollTop=0;
      if(from){
        uiMotion.glide(bar,from);
        uiMotion.arrive(content,18*direction);
      }
    }
    if(focus)tabButton().focus({preventScroll:true});
  }
  function update(){
    // Keep two consecutive samples during playback, even when the drawer is closed.
    report=data();rememberSwitch(report);
    if(root?.open&&!closing){paint();expireSignal()}
  }
  function expireSignal(){
    clearTimeout(signalTimer);
    const remaining=[report.symbols?report.live.symbol_age_ms:null,report.ber?report.live.ber_age_ms:null]
      .filter(age=>age!==null).map(age=>Math.max(0,signalTTL-report.age-age));
    if(remaining.length)signalTimer=setTimeout(update,Math.min(...remaining)+10);
  }
  function open(){
    if(root?.open)return;
    ensureDialog();report=data();rememberSwitch(report);
    prior=document.activeElement;
    content.replaceChildren();choose(0,false);
    root.showModal();tabButton().focus({preventScroll:true});expireSignal();
  }
  function close(){
    if(!root?.open||closing)return;
    clearTimeout(signalTimer);
    const finish=()=>{
      clearTimeout(finishTimer);
      root.removeEventListener('animationend',finished);
      root.close();
      delete root.dataset.closing;closing=false;
      if(prior?.isConnected&&prior.getClientRects().length)prior.focus({preventScroll:true});
      prior=null;
    };
    const finished=e=>{if(e.target===root&&!e.pseudoElement&&e.animationName==='ld-out')finish()};
    closing=true;
    if(matchMedia('(prefers-reduced-motion: reduce)').matches)return finish();
    root.addEventListener('animationend',finished);
    root.dataset.closing='';
    finishTimer=setTimeout(finish,370);
  }
  window.addEventListener('keydown',e=>{
    if(!root?.open||e.altKey||e.ctrlKey||e.metaKey)return;
    e.stopImmediatePropagation();
    if(closing){e.preventDefault();return}
    const accept=()=>e.preventDefault(), keys=['Escape','Backspace','i','I'];
    const summaries=[...content.querySelectorAll('summary')], summaryAt=summaries.indexOf(document.activeElement);
    if(keys.includes(e.key)){accept();if(!e.repeat)close();return}
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
      accept();choose((tab+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length);return;
    }
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      accept();
      const step=e.key==='ArrowDown'?1:-1, next=summaries[summaryAt+step];
      if(summaryAt<0){(step>0?summaries[0]:tabButton())?.focus();return}
      // Browse long expanded lists before jumping to the next disclosure below the viewport.
      const current=summaries[summaryAt], view=scroll.getBoundingClientRect(), box=current.getBoundingClientRect();
      if(step>0&&current.parentElement.open&&current.parentElement.getBoundingClientRect().bottom>view.bottom+12&&
          (!next||next.getBoundingClientRect().top>view.bottom)){
        scroll.scrollTop+=scroll.clientHeight*.7;return;
      }
      if(step<0&&box.top<view.top-4){scroll.scrollTop-=Math.min(view.top-box.top,scroll.clientHeight*.7);return}
      (next||tabButton()).focus();return;
    }
    if(e.key==='PageDown'||e.key==='PageUp'){accept();scroll.scrollTop+=scroll.clientHeight*.82*(e.key==='PageDown'?1:-1);return}
    if(e.key==='Home'||e.key==='End'){accept();scroll.scrollTop=e.key==='Home'?0:scroll.scrollHeight;return}
    if((e.key==='Enter'||e.key===' ')&&e.repeat)accept();
  },true);
  return {open,close,update,get opened(){return root?.open===true}};
})();
