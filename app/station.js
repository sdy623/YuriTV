'use strict';
// Station view: ZeroWave owns the pixels and keys; the original video remains
// in #stage, under the layer's transparent video aperture.
const dataBroadcastState=(()=>{
  const headers={'X-Yuri':'Studio','Content-Type':'application/json'};
  async function read(owner,since,carousel,signal,cursor,prime=false){
    if(!owner)return;
    const res=await fetch('/api/broadcast',{method:'POST',headers,signal,body:JSON.stringify({owner,since,carousel,cursor,prime})});
    if(!res.ok||studioReceiver.owner!==owner)return;
    return res.json();
  }
  let revision,stationOwner,busy=false;
  function refreshWeather(){
    if(!s.bml?.saved||s.bml.picking||s.bml.reading)return;
    const focused=document.activeElement;
    const button=focused.closest('#bml button')?.dataset.bkey;
    dataPage();
    if(button)$('bml').querySelector('[data-bkey="'+CSS.escape(button)+'"]')?.focus({preventScroll:true});
    if(!document.activeElement.closest('#bml'))$('bml').focus({preventScroll:true});
  }
  async function weather(){
    const owner=studioReceiver.owner;
    if(!owner||busy||s.pending||s.playing?.recording||studioReceiver.state.phase!=='playing'||s.bml?.native||!s.playing?.live)return;
    if(stationOwner!==owner){stationOwner=owner;revision=undefined}
    busy=true;
    try{
      const entry=stationLayer.prepared(owner);
      const reply=await read(owner,entry&&!entry.cursor?undefined:revision,!!entry,AbortSignal.timeout(3500),entry?.cursor,stationLayer.canPrime(owner));
      if(!reply||studioReceiver.owner!==owner)return;
      revision=reply.revision;
      if(reply.primer)stationLayer.prepare(owner,reply.primer);
      if(entry&&entry===stationLayer.prepared(owner)){
        if((reply.data&&reply.data.generation!==entry.data.generation)||['waiting','receiving','unavailable'].includes(reply.state))stationLayer.retire();
        else{
          if(reply.data?.sections.length)entry.worker.postMessage({sections:reply.data.sections});
          if(reply.data){
            if(entry.cursor!==reply.data.cursor)entry.updated=performance.now();
            entry.cursor=reply.data.cursor;
          }
          // Cache just one painted page in the networkless runtime. Suspend
          // immediately, with a bounded wait even for a broken document.
          // Allow the linked BS-TBS document to subscribe to D first.
          if(!entry.prefetch&&entry.cursor&&performance.now()-entry.began>=4100&&
             (reply.progress?.modules===reply.progress?.announced||performance.now()-entry.updated>3200)){
            entry.prefetch=true;
            entry.worker.postMessage({activate:true,sections:[]});
            entry.limit=setTimeout(()=>{if(entry===stationLayer.prepared(owner)&&!entry.page)stationLayer.retire()},6000);
          }
        }
      }
      const changed=weatherDesk.progress(reply.state);
      const received=reply.weather&&weatherDesk.receive(reply.weather);
      if(received||changed&&!weatherDesk.received)refreshWeather();
    }catch{
      if(studioReceiver.owner===owner&&weatherDesk.progress('error')&&!weatherDesk.received)refreshWeather();
    }finally{busy=false}
  }
  if(receiverMode)setInterval(weather,1500);
  return {read};
})();
const stationLayer=(()=>{
  const keyCodes={ArrowUp:'Up',ArrowDown:'Down',ArrowLeft:'Left',ArrowRight:'Right',Enter:'Enter',
    Escape:'Back',Backspace:'Back',F1:'Blue',F2:'Red',F3:'Green',F4:'Yellow'};
  let worker,timeout,observer,startup,view;
  const sources=new Map();
  function load(src){
    if(!sources.has(src))sources.set(src,new Promise((resolve,reject)=>{
      const el=document.createElement('script');
      el.src=src;el.onload=resolve;el.onerror=()=>{sources.delete(src);el.remove();reject()};
      document.head.append(el);
    }));
    return sources.get(src);
  }
  let standby,attempted,parked;
  function makeWorker(){
    const url=URL.createObjectURL(new Blob(['('+broadcastWorker.toString()+')()'],{type:'text/javascript'}));
    try{return new Worker(url)}finally{URL.revokeObjectURL(url)}
  }
  function retire(){
    parked?.worker.terminate();parked=null;
    clearTimeout(standby?.limit);standby?.worker?.terminate();
    standby=null;
  }
  const canPrime=owner=>receiverMode&&!startup&&!standby&&!parked&&attempted!==owner&&!document.hidden;
  const prepared=owner=>!startup&&standby?.ready&&standby.owner===owner?standby:null;
  const options=()=>({area:weatherDesk.stationArea(),hd:innerWidth*devicePixelRatio>960});
  async function prepare(owner,data){
    if(!canPrime(owner)||owner!==studioReceiver.owner)return;
    attempted=owner;
    const entry=standby={owner,data,...options()};
    try{
      await load('assets/bml-runtime.js');
      if(standby!==entry||startup||owner!==studioReceiver.owner)return;
      const w=entry.worker=makeWorker();
      w.onerror=e=>{e.preventDefault();if(standby===entry)retire()};
      w.onmessage=({data})=>{
        if(standby!==entry)return;
        if(data.primed){entry.ready=true;entry.began=performance.now()}
        else if(data.frame){
          if(!entry.page)w.postMessage({suspend:true});
          clearTimeout(entry.limit);entry.page=data;
        }
        else if(data.started)return;
        else retire();
      };
      w.postMessage({runtime:window.yuriBmlRuntime,data,prime:true,area:entry.area,hd:entry.hd});
    }catch{if(standby===entry)retire()}
  }
  function stop(keep=false){
    if(keep&&receiverMode&&view&&worker&&startup.owner===studioReceiver.owner&&startup.cursor){
      parked={worker,view,owner:startup.owner,canvas:$('stationPage'),cursor:startup.cursor,
              generation:startup.generation,...options()};
      worker.onmessage=null;worker.postMessage({suspend:true});worker=null;
    }
    startup?.abort?.abort();clearTimeout(startup?.poll);
    clearTimeout(timeout);observer?.disconnect();worker?.terminate();
    view=worker=observer=startup=null;
    if(!keep){zoom?.cancel();aperture?.cancel()}
    $('screen').classList.remove('stationVideo');
  }
  let zoom,aperture;
  // Keep station graphics outside the moving video. The overlay and video
  // live in separate stacking contexts; lifting the stage would hide the remote.
  function cutout(page,from,to,timing){
    const rect=page.getBoundingClientRect();
    if(!rect.width||!rect.height)return;
    const w=page.offsetWidth,h=page.offsetHeight;
    const hole=box=>{
      const l=(box.left-rect.left-1)*w/rect.width,t=(box.top-rect.top-1)*h/rect.height;
      const r=(box.right-rect.left+1)*w/rect.width,b=(box.bottom-rect.top+1)*h/rect.height;
      const d=Math.min(14,(r-l)/2,(b-t)/2);
      const path='M0 0H'+w+'V'+h+'H0Z M'+(l+d)+' '+t+'H'+(r-d)+'Q'+r+' '+t+' '+r+' '+(t+d)+
        'V'+(b-d)+'Q'+r+' '+b+' '+(r-d)+' '+b+'H'+(l+d)+'Q'+l+' '+b+' '+l+' '+(b-d)+
        'V'+(t+d)+'Q'+l+' '+t+' '+(l+d)+' '+t+'Z';
      return {clipPath:'path(evenodd, "'+path+'")'};
    };
    return page.animate([hole(from),hole(to)],timing);
  }
  function layout(active){
    const stage=$('stage'),screen=$('screen');
    if(screen.classList.contains('stationVideo')===active)return;
    // Capture the current interpolated box before reversing mid-flight.
    const a=stage.getBoundingClientRect();
    zoom?.cancel();aperture?.cancel();
    screen.classList.toggle('stationVideo',active);
    const b=stage.getBoundingClientRect();
    if(!receiverMode||reduced.matches||!a.width||!a.height||!b.width||!b.height)return;
    const start='translate('+(a.left-b.left)+'px,'+(a.top-b.top)+'px) scale('+a.width/b.width+','+a.height/b.height+')';
    const edge={borderRadius:'0',boxShadow:'0 0 0 0 #fff0'},inset={borderRadius:'10px',boxShadow:'0 0 0 1px #ffffff70'};
    const frames=[{transform:start,...(active?edge:inset)},
      {offset:active?.18:.82,borderRadius:'16px',boxShadow:'0 0 0 2px #ffffffac,0 12px 42px #0006'},
      {transform:'none',...(active?inset:edge)}];
    const timing={duration:active?420:340,easing:'cubic-bezier(.28,.08,.18,1)'};
    zoom=stage.animate(frames.map(f=>({...f,transformOrigin:'0 0',overflow:'hidden'})),timing);
    aperture=cutout($('stationPage'),a,b,timing);
  }
  function bounds(){
    if(!view)return;
    const {size:[w,h],video:v}=view;
    const r=$('stationPage').getBoundingClientRect(),sx=r.width/w,sy=r.height/h;
    const box=v||{x:0,y:0,w,h};
    const dims={x:r.left+box.x*sx,y:r.top+box.y*sy,w:box.w*sx,h:box.h*sy};
    for(const [key,value] of Object.entries(dims))$('screen').style.setProperty('--station-'+key,value+'px');
    if(!s.bml?.closing)layout(true);
  }
  function retryFailed(session){
    if(!receiverMode||session.retries>=3)return fail();
    worker?.terminate();worker=null;session.loaded=true;
    session.activateAt=0;session.cursor=undefined;session.failures=(session.failures||0)+1;
    if(session.failures>3)return fail();
    status('Waiting for complete station resources…');
  }
  function fail(){
    stop();
    const note=$('stationStatus');
    if(note){note.hidden=false;note.textContent=receiverMode?'Could not display this station’s data broadcast.':'Station view unavailable · Open Reader to browse this archive.'}
  }
  addEventListener('resize',bounds);
  async function mount(){
    const session=startup={queue:[],abort:new AbortController(),owner:receiverMode?studioReceiver.owner:null};
    try{
      const files=$('bmlFiles').content.querySelectorAll('script');
      await Promise.all([...files].map(el=>load(el.getAttribute('src'))));
      if(startup!==session)return;
      if(receiverMode)return poll(session);
      spawn(session,window.yuriBmlData);
    }catch{if(startup===session)fail()}
  }
  function status(message){
    const note=$('stationStatus');
    if(note){note.hidden=false;note.textContent=message}
  }
  function progress(reply){
    if(reply.state==='unavailable')return 'No supported data broadcast on this channel';
    const p=reply.progress||{};
    if(p.stage==='linked')return 'Receiving linked page · '+p.received+' of '+p.total+' blocks';
    if(p.stage==='entry')return 'Receiving station page · '+p.received+' of '+p.total+' blocks';
    if(p.stage==='pages')return p.modules<p.announced?'Receiving pages · '+p.modules+' of '+p.announced+' modules':'Opening station page…';
    if(p.errors)return 'Waiting for clear data · '+p.errors+' transport errors';
    if(p.stage==='manifest')return 'Waiting for the station’s data directory…';
    return 'Checking the data service…';
  }
  async function poll(session){
    if(startup!==session)return;
    if(!session.owner||session.owner!==studioReceiver.owner)return closeBroadcast();
    if(worker&&!session.loaded){session.poll=setTimeout(()=>poll(session),80);return}
    try{
      // An early DataButton may precede the station's event subscription.
      // Rebuild only on new complete modules, never loop on an unchanged carousel.
      const activate=session.activateAt&&performance.now()>=session.activateAt;
      const retry=!session.activateAt&&worker&&!view&&session.retryAt&&performance.now()>=session.retryAt&&
        session.modules>session.openedWith&&session.retries<3;
      const reply=await dataBroadcastState.read(session.owner,(retry||activate)?undefined:session.revision,true,
        AbortSignal.any([session.abort.signal,AbortSignal.timeout(4500)]),(retry||activate)?undefined:session.cursor);
      if(startup!==session)return;
      if(reply){
        if(!s.playing?.recording)weatherDesk.progress(reply.state);
        if(reply.weather)weatherDesk.receive(reply.weather);
        session.modules=reply.progress?.modules||0;
        const data=reply.data;
        if(data){
          if(worker && data.generation!==session.generation && session.cursor!=null && !retry && !activate){
            // Cursor deltas are only meaningful inside a single carousel.
            session.revision=session.cursor=undefined;
            session.poll=setTimeout(()=>poll(session),0);return;
          }
          if(retry||!worker||data.generation!==session.generation){
            session.retries=retry?session.retries+1:0;
            session.openedWith=session.modules;
            session.prime=data.streams.some(r=>r.coding===12)||data.broadcast.service===161;
            session.retryAt=performance.now()+(session.prime?3200:8500);
            spawn(session,data);
          }
          else if(activate){
            session.activateAt=0;
            session.retryAt=performance.now()+2000;
            worker.postMessage({activate:true,sections:data.sections});
          }
          else if(data.sections.length)worker.postMessage({sections:data.sections});
          session.cursor=data.cursor;
        }else if(worker&&['waiting','receiving','unavailable'].includes(reply.state)){
          clearTimeout(timeout);worker.terminate();worker=view=null;observer?.disconnect();
          session.cursor=undefined;
          $('screen').classList.remove('stationVideo');
          const canvas=$('stationPage');
          canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);
        }
        if(!view)status(progress(reply));
        session.revision=reply.revision;
      }
    }catch{if(startup===session&&!view)status('Waiting for the station’s data broadcast…')}
    if(startup===session)session.poll=setTimeout(()=>poll(session),view?550:160);
  }
  function spawn(session,payload){
      worker?.terminate();observer?.disconnect();view=null;session.loaded=false;
      $('screen').classList.remove('stationVideo');
      const canvas=$('stationPage');canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);
      session.activateAt=0;session.generation=payload.generation;
      if(receiverMode){
        status('Opening data broadcast…');
      }
      clearTimeout(timeout);
      timeout=setTimeout(()=>receiverMode?status('Waiting for the station’s data broadcast…'):fail(),14000);
      const {area,hd}=options(),entry=standby;
      const resume=parked&&parked.owner===session.owner&&parked.area===area&&parked.hd===hd&&
        parked.generation===payload.generation&&parked.cursor<=payload.cursor?parked:null;
      if(resume)parked=null;
      const reuse=!resume&&entry?.ready&&entry.owner===session.owner&&entry.area===area&&entry.hd===hd&&
        entry.data.generation===payload.generation&&
        payload.sections.find(row=>row[0]===entry.data.sections[0][0])?.[1]===entry.data.sections[0][1];
      if(reuse){clearTimeout(entry.limit);standby=null}else retire();
      const current=worker=resume?resume.worker:reuse?entry.worker:makeWorker();
      worker.onerror=e=>{e.preventDefault();if(session===startup&&worker===current)retryFailed(session)};
      worker.onmessage=({data})=>{
        if(session!==startup||worker!==current)return;
        if(data.primed){
          session.loaded=true;
          // Use the same primed runtime for early D and background loading.
          // Deliver D with a fresh, coherent snapshot after auto-start.
          session.activateAt=performance.now()+3750;
          return;
        }
        if(data.started){session.loaded=true;return}
        if(data.error)return retryFailed(session);
        if(data.closed)return closeBroadcast();
        const {frame,pixels}=data,canvas=$('stationPage');
        if(!canvas)return;
        const first=!view;
        view=frame;
        if(first){
          session.homeRect=frame.video;
          clearTimeout(timeout);$('stationStatus').hidden=true;
          observer=new ResizeObserver(bounds);observer.observe(canvas);
          canvas.width=frame.width;canvas.height=frame.height;
        }
        canvas.getContext('2d').putImageData(new ImageData(pixels,frame.width,frame.height),0,0);
        bounds();
        if(first)for(const key of session.queue.splice(0))worker.postMessage({key});
      };
      if(resume){
        session.loaded=true;view=resume.view;session.homeRect=view.video;
        canvas.width=view.width;canvas.height=view.height;
        canvas.getContext('2d').drawImage(resume.canvas,0,0);
        observer=new ResizeObserver(bounds);observer.observe(canvas);
        clearTimeout(timeout);$('stationStatus').hidden=true;bounds();
        if(payload.cursor!==resume.cursor)worker.postMessage({sections:payload.sections});
        worker.postMessage({resume:true});
      }else if(reuse){
        if(entry.page){
          worker.onmessage({data:entry.page});
          worker.postMessage({resume:true});
        }
        // D can arrive partway through the BS-TBS 3 s launch timer.
        // Taking over the worker must not cancel the clock or send the key
        // into the invisible first document. Wait only the remaining time.
        const linked=payload.broadcast.service===161&&!entry.page;
        const due=entry.began+3750;
        const defer=linked&&!entry.prefetch&&performance.now()<due;
        session.loaded=!!entry.prefetch||defer;
        if(defer)session.activateAt=due;
        worker.postMessage({activate:!entry.prefetch&&!defer,
          sections:entry.cursor===payload.cursor&&(!linked||defer)?[]:payload.sections});
      }
      else worker.postMessage({runtime:window.yuriBmlRuntime,data:payload,area,hd,prime:session.prime});
  }
  function key(k){
    const code=/^[0-9]$/.test(k)?{Digit:Number(k)}:keyCodes[k];
    const home=startup?.homeRect;
    if(k==='d'||code==='Back'&&(!view||home&&view.video?.x===home.x&&view.video?.w===home.w))return closeBroadcast();
    if(!code||!startup)return;
    if(view)worker.postMessage({key:code});
    else if(startup.queue.length<16)startup.queue.push(code);
  }
  function renderPage(root,b){
    if(!root.firstElementChild){
      root.setAttribute('aria-label','Data Broadcast · Station view');
      const label=receiverMode?stationLabel(s.playing)+(s.playing.recording?' · Recording':' · Live'):'BS 151 · Dec 12 archive'+(weatherDesk.sample?' · Sample area':'');
      root.innerHTML='<div class="stationWrap"><div class="stationFrame">'+
        '<canvas id="stationPage" aria-label="Station data broadcast" width="960" height="540"></canvas>'+
        '<div id="stationStatus" role="status">'+(receiverMode?'Receiving data broadcast…':'Opening BS Asahi…')+'</div></div>'+
        '<div class="stationBar"><small>'+safe(label)+'</small>'+
        (receiverMode?bKey('l','Weather area',icon('MapPin')+'Area'):bKey('a','Reader',icon('BookOpen')+'Reader'))+
        bKey('w','Weather',weatherDesk.glyph+(receiverMode&&s.playing?.sid!==151&&weatherDesk.saved?'Saved Weather':'Weather'))+
        bKey('remote','Remote',remoteGlyph,'remoteToggle')+bKey('x','Close',icon('X'))+
        '</div></div>'+remotePad();
      installPad();mount();
    }
    showRemote();
  }
  return {stop,key,renderPage,layout,bounds,retire,canPrime,prepare,prepared};
})();
