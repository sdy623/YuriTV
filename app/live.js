'use strict';
// Only the loopback Studio response enables hardware. File previews remain offline.
window.studioReceiver=(()=>{
  const setupRequested=location.hash==='#setup';
  const enabled=!!document.querySelector('meta[name=studio-receiver]');
  const headers={'Content-Type':'application/json','X-Yuri':'Studio'};
  const delay=ms=>new Promise(done=>setTimeout(done,ms));
  let state={phase:enabled?'initial':'error',connected:false,channels:{BS:[],Terrestrial:[]},
    error:'Open Yuri TV in connected mode to set up channels.'};
  let timer,queue=Promise.resolve(),started=false,inspection,leaving=false;
  const route=c=>[c.onid,c.tsid,c.sid,c.if_hz];
  const rows=source=>state.channels[source];
  function decorate(c){
    c.live=true;c.profile='receiver-'+c.if_hz;c.key=c.remote_no;
    const today=Math.floor((Date.now()+9*3600000)/86400000);
    // EIT start/end belong to the programme's JST date, not the browser timezone.
    c.events=(c.events||[]).map(e=>{
      const offset=(Date.parse(e.date+'T00:00Z')/86400000-today)*1440;
      return {...e,start:e.start+offset,end:e.end+offset};
    }).filter(e=>Number.isFinite(e.start)&&e.end>e.start);
  }
  function channel(ref){
    if(!ref)return;
    return rows(bandOf(ref)).find(r=>r===ref||stationKey(r)===stationKey(ref));
  }
  function status(){
    if(!enabled)return 'Offline';
    if(state.phase==='reading'||(state.phase==='initial'&&state.rev==null))return 'Connecting';
    if(!state.connected||state.phase==='error')return 'Offline';
    if(['collecting','endingGuide'].includes(state.phase))return 'Updating Guide';
    if(['scanning','stopping'].includes(state.phase))return 'Scanning';
    if(state.phase==='playing')return 'In use';
    return state.available&&state.phase==='ready'?'Connected':'Busy';
  }
  const post=(data,options={})=>fetch('/api/receiver',{method:'POST',headers,body:JSON.stringify(data),...options});
  function command(action='state',data={}){
    if(!enabled||leaving)return Promise.resolve(state);
    const inspect=action==='inspect';
    if(inspect&&inspection)return inspection;
    const read=async(action,rev)=>{
      const reply=await post({action,rev,guideToken:state.guideToken,guideDelta:true,...data},
        action==='chooseDriver'?{}:{signal:AbortSignal.timeout(8000)});
      const next=await reply.json();
      if(!next.phase||!Number.isInteger(next.rev))throw Error();
      return next;
    };
    const run=async()=>{
      clearTimeout(timer);
      if(leaving)return state;
      const before=state;
      const changedBands=new Set();
      try{
        // Refresh the local revision before a check, including after loss of the local host.
        // Never resend an inspect that may already have reached the receiver.
        let next=await read(inspect?'state':action,state.rev);
        if(!leaving&&inspect&&!next.chooseTuner&&['initial','ready','error'].includes(next.phase))next=await read('inspect',next.rev);
        if(leaving)return state;
        const preferred=[151,161,171,142,181,211,222];
        const rank=c=>c.band==='BS'?(preferred.includes(c.sid)?preferred.indexOf(c.sid):100+c.sid):
          (c.number?Number(c.number):1000+c.sid);
        for(const [source,list] of Object.entries(next.channels)){
          if(next.guideUnchanged){next.channels[source]=before.channels[source];continue}
          const old=before.channels[source];
          for(const c of list){
            decorate(c);
            if(c.keepEvents){
              c.events=old.find(v=>stationKey(v)===stationKey(c))?.events??[];
              delete c.keepEvents;
            }
          }
          list.sort((a,b)=>rank(a)-rank(b));
          // A heartbeat must not break focus or the playing object's identity.
          if(list.length===old.length&&list.every((c,i)=>stationKey(c)===stationKey(old[i]))){
            list.forEach((c,i)=>{
              const station=old[i];
              if(!next.guideDelta&&c.events!==station.events&&JSON.stringify(c.events)===JSON.stringify(station.events))c.events=station.events;
              if(c.name!==station.name||c.events!==station.events)changedBands.add(source);
              Object.assign(station,c);
            });
            next.channels[source]=old;
          }
        }
        next.draft?.forEach(decorate);
        state=next;
        installReceiverChannels(next.channels);
      }catch{
        state={...before,rev:undefined,connected:false,phase:'error',available:false,message:'',
          error:'Yuri TV could not reach its local receiver service. Check again or reopen Yuri TV.'};
      }
      const changed=before.rev!==state.rev||before.phase!==state.phase||before.error!==state.error||state.message;
      if(changed||action!=='state'||state.phase==='scanning')channelSetup.update(state);
      if(changed||changedBands.size)front.receiverChanged(changedBands);
      if(changedBands.size)refreshLiveProgram();
      if(s.mode==='guide'&&s.guide)guideUpdateState();
      if(['collecting','endingGuide'].includes(before.phase)&&!['collecting','endingGuide'].includes(state.phase)){
        const missing=state.guideMissing||0;
        tell(state.phase==='error'?safe(state.error):state.note==='cancelled'?'Guide update stopped':
          missing?'No listings received on '+missing+' transports':'Guide update finished',3500);
      }
      window.liveDiagnostics?.update();
      if(autoSetup&&needsSetup()){
        autoSetup=false;
        // A modal lives above every page layer, including the launch plate.
        // Defer only automatic setup. Explicit actions remain immediate.
        if(document.body.classList.contains('studioStarting')){
          window.addEventListener('studio-presented',()=>{
            if(!leaving&&!$('home').hidden&&needsSetup())channelSetup.open('setup',state.band||'BS');
          },{once:true});
        }else channelSetup.open('setup',state.band||'BS');
      }
      if(state.phase==='ready'||state.phase==='error')autoSetup=false;
      if(!leaving)timer=setTimeout(()=>command(),['reading','scanning','stopping'].includes(state.phase)?350:['opening','playing','closing','collecting','endingGuide'].includes(state.phase)?1000:30000);
      return state;
    };
    queue=queue.then(run,run);
    return inspect?(inspection=queue.finally(()=>{inspection=null})):queue;
  }
  let autoSetup=true;
  function needsSetup(){
    return !document.querySelector('dialog[open]')&&
      (state.chooseTuner||['review','scanning','stopping','empty'].includes(state.phase)||
       (state.phase==='ready'&&!rows('BS').length&&!rows('Terrestrial').length));
  }
  function start(){
    if(started)return;
    started=true;
    if(enabled){command('inspect');if(tsPlayer.available())tsPlayer.prepare().catch(()=>{})}
    if(setupRequested)channelSetup.open('setup','BS');
  }
  function panel(view,band,{check=false}={}){
    channelSetup.open(view,band);
    if(enabled)command(check?'inspect':'state');
  }
  function watch(ref,activate){
    if(!ref||s.pending?.c.live)return;
    const c=channel(ref);
    if(state.recordingRoute&&c){
      if([0,1,3].some(i=>route(c)[i]!==state.recordingRoute[i]))return tell('Recording on another frequency · P for Planner');
      return activate(c);
    }
    if(window.yuriBusyRecording?.())return tell('Recording in progress · P for Planner');
    const ready=state.phase==='ready'&&state.available;
    // Only the owner of the existing stream can select another service while
    // the receiver reports playing. A valid handoff transfers the same lease.
    const ownsStream=['opening','playing'].includes(state.phase)&&current?.sent&&s.playing?.live;
    if(!c||!state.connected||(!ready&&!ownsStream)||c.band!=='BS'&&!state.dual)
      return panel('device',bandOf(ref));
    return activate(c);
  }
  // A session token is private to the owning tab. Abort and explicit stop
  // cover both an active HTTP response and cancellation before first bytes.
  let current,draining=Promise.resolve();
  const stops=new Set();
  function stopOwner(owner){
    // A STOP never consumes the guide. Wait for the short acknowledgement
    // before navigating away from WebView2's intercepted origin.
    const task=post({action:'stop',owner,ackOnly:true},{keepalive:!leaving,signal:AbortSignal.timeout(5000)})
      .then(r=>r.arrayBuffer()).catch(()=>null);
    stops.add(task);
    task.then(()=>stops.delete(task));
    return task;
  }
  function release(session){
    if(!session||session!==current)return;
    current=null;
    stationLayer.retire();
    const {owner,abort,sent}=session;
    abort.abort();
    if(session.recording||session.follow)return;
    if(session.previous){
      const old=session.previous;
      old.abort.abort();
      stopOwner(old.owner);
    }
    if(!sent)return;
    const closed=stopOwner(owner);
    draining=(async()=>{
      await closed;
      for(let i=0;i<100&&!leaving;i++){
        const now=await command();
        if(now.recordingRoute||!['opening','playing','closing'].includes(now.phase))return;
        await delay(180);
      }
    })();
  }
  addEventListener('pagehide',()=>release(current));
  const freeSeen=new Set();
  function accessMessage(c,{access:status,scrambled}){
    if(status==='unresponsive')return "Windows couldn't get a response from the card reader. Reconnect the USB reader and try again.";
    if(status==='decoder_stalled')return 'The local decoder stopped responding before the first picture. Check the card reader and try again.';
    const restricted=eventAt(c)?.restricted;
    const paid=restricted??(c.band==='BS'&&[191,192,193].includes(c.sid));
    if(scrambled&&paid&&[...freeSeen].some(key=>key!==stationKey(c)))
      return 'This program may require a subscription. Check your viewing plan.';
    return ({missing:'Windows could not find the configured smart card reader.',
      empty:'No card detected. Insert your viewing card.',
      present:'Card detected. Check viewing rights for this channel.'})[status]||
      'Check the smart card reader and viewing card.';
  }
  function stream(c,video,lost){
    if(!tsPlayer.available())throw Error('Live TV needs an updated WebView2 or Edge runtime.');
    stationLayer.retire();
    const follow=!c.recording&&!!state.recordingRoute;
    if(current?.recording||current?.follow||c.recording)release(current);
    const previous=current;
    const abort=new AbortController(),signal=abort.signal;
    const session=current={follow,recording:c.recording,previous,owner:crypto.randomUUID().replaceAll('-',''),abort};
    video.release=()=>release(session);
    video.requestVideoFrameCallback(()=>{
      if(current!==session||signal.aborted)return;
      const free=eventAt(c)?.restricted===false;
      if(free)freeSeen.add(stationKey(c));
    });
    const fail=message=>{
      if(current!==session)return;
      release(session);
      lost(message);
    };
    video.onerror=()=>fail('Live video could not be decoded.');
    video.onended=()=>fail('Broadcast ended.');
    const output=tsPlayer.open(video,c.sid,signal,fail);
    (async()=>{
      try{
        // Start the decoder and the HTTP handoff concurrently. No playback
        // data enter the worker until its private instance is ready.
        await draining;
        if(signal.aborted)return;
        if(follow){
          await output.init();
          const reply=await fetch('/api/replay',{method:'POST',headers,signal,body:JSON.stringify({
            follow:true,band:c.band,route:route(c),owner:session.owner})});
          if(!reply.ok)return fail('Recording transport unavailable');
          if(previous){
            previous.abort.abort();session.previous=null;
            if(previous.sent)stopOwner(previous.owner);
          }
          return await output.play(reply);
        }
        if(c.recording){
          await output.init();
          const reply=await fetch('/api/replay',{method:'POST',headers,signal,body:JSON.stringify({
            id:c.recording.id,owner:session.owner,track:c.track||0,offset:c.offset||0})});
          if(!reply.ok)return fail('Recording unavailable');
          try{await output.play(reply)}catch(error){
            if(signal.aborted)return;
            if(error.message!=='TS ended')throw error;
            if(s.bml)disposeBroadcast(s.bml);
            cancel();endLive();front.open();tuner.key('files');
          }
          return;
        }
        if(!previous&&(state.phase!=='ready'||!state.available))return fail('Receiver unavailable. Check the connection.');
        session.sent=true;
        const [,response]=await Promise.all([output.init(),fetch('/api/stream',{method:'POST',headers,signal,
          body:JSON.stringify({action:'watch',owner:session.owner,previous:previous?.owner,rev:state.rev,band:c.band,route:route(c)})})]);
        if(!response.ok)return fail('The receiver changed. Check the connection before retrying.');
        if(previous){
          previous.abort.abort();
          session.previous=null;
        }
        command();
        if(!signal.aborted)await output.play(response);
      }catch(e){
        if(signal.aborted||current!==session)return;
        const info=(await command()).telemetry;
        fail(info?.access&&info.route?.every((n,i)=>n===route(c)[i])?accessMessage(c,info):
          state.localTuner&&state.error?state.error:'Live connection interrupted. Check the receiver.');
      }
    })();
  }
  let captionSession,captionState;
  function captions(video){
    if(video&&captionSession?.video===video)return;
    if(captionSession){
      clearTimeout(captionSession.poll);
      clearInterval(captionSession.paint);
      captionSession.abort.abort();
      captionSession=null;
    }
    const layer=$('caption');
    layer.textContent='';
    captionState='waiting';
    if(!video||!current)return;
    const owner=current.owner;
    const session=captionSession={owner,video,abort:new AbortController(),cues:[]};
    const refresh=async()=>{
      try{
        const res=await fetch('/api/captions',{method:'POST',headers,body:JSON.stringify({owner}),signal:session.abort.signal});
        const data=await res.json();
        if(session!==captionSession||owner!==current?.owner)return;
        captionState=data.state;
        session.cues=data.cues||[];
        if(data.state==='unavailable'){tell('No captions available for this service',1800);return}
      }catch{if(session!==captionSession)return}
      session.poll=setTimeout(refresh,300);
    };
    session.paint=setInterval(()=>{
      const t=video.wave?.pts??video.currentTime;
      const line=session.cues.find(c=>c.start<=t&&t<c.end)?.text||'';
      if(layer.textContent!==line)layer.textContent=line;
    },70);
    refresh();
  }
  function shutdown(){
    leaving=true;
    clearTimeout(timer);
    captions(null);
    release(current);
    Promise.allSettled([queue,tsPlayer.drain(),...stops]).then(()=>{window.studioDrained=true});
  }
  return {enabled,start,captions,shutdown,get captionState(){return captionState},get owner(){return current?.owner},get state(){return state},get drained(){return draining},command,rows,channel,status,panel,watch,stream};
})();
