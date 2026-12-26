'use strict';
// The video element remains Studio's surface (PiP, preview, remote and DVR).
// A worker decodes the selected programme. Web Audio is the presentation clock.
const tsPlayer=(()=>{
  let compiled;
  const available=()=>typeof MediaStreamTrackGenerator==='function'&&typeof VideoFrame==='function'&&
    typeof AudioContext==='function'&&typeof WebAssembly==='object';
  function prepare(){
    if(!compiled)compiled=WebAssembly.compileStreaming(fetch('assets/yuri-ts.wasm')).catch(e=>{
      compiled=null;throw e;
    });
    return compiled;
  }
  const pending=new Set();
  async function pull(key){
    const response=await fetch('/api/'+key,{headers:{'X-Yuri':'Studio'}});
    if(!response.ok)throw Error('Stream disconnected');
    const value=new Uint8Array(await response.arrayBuffer());
    return {done:!value.length,value};
  }
  function transfer(key){
    const task=pull(key);
    pending.add(task);
    const done=()=>pending.delete(task);
    task.then(done,done);
    return task;
  }
  function open(video,sid,signal,fail){
    const worker=new Worker('ts-worker.js');
    const clock=new AudioContext({sampleRate:48000,latencyHint:'interactive'});
    const destination=clock.createMediaStreamDestination();
    const track=new MediaStreamTrackGenerator({kind:'video'});
    const writer=track.writable.getWriter();
    const stream=new MediaStream([track,...destination.stream.getAudioTracks()]);
    const frames=[],audio=[],scheduled=new Set();
    const stats=video.wave={frames:0,skipped:0,audio:0,queued:0,late:0,sourceGaps:0,sourceGapMs:0,starvedMs:0,
      stalls:0,maxGapMs:0,maxDecodeGapMs:0,maxReadGapMs:0,maxUiGapMs:0,ptsGaps:0,rescued:0,
      singleFrameGaps:0,maxWriteGapMs:0,writeGaps:0,trimmed:0,peakQueue:0,
      maxLeadMs:0,maxCreditMs:0,maxPullMs:0,maxSyncMs:0,resets:0};
    let queuedBytes=0;
    let previousCount;
    let first,base,nextSound,lastPicture,lastAudio,timeout,ready,credit;
    let raf,previousTick,clockOffset,previousRead,previousDisplay,frameCallback,backup,lastWrite;
    // Keep the first picture immediate. Reserve enough audio for bursty PES
    // delivery and UI tasks. Never restart the sound clock to shed video.
    const reserve=.33;
    let expected,pace=1;
    let outstanding=0,watchdog,lastFrameAt;
    document.addEventListener('visibilitychange',()=>{
      lastFrameAt=performance.now();
      previousTick=clockOffset=previousDisplay=undefined;
    },{signal});
    // Measure compositor callbacks, not just frames accepted by the generator.
    function displayed(now,meta){
      if(signal.aborted)return;
      const at=meta.expectedDisplayTime;
      if(previousDisplay!==undefined&&stats.frames>15&&!document.hidden){
        const gap=at-previousDisplay;
        stats.maxGapMs=Math.max(stats.maxGapMs,Math.round(gap));
        if(gap>75){
          stats.stalls++;
          if(meta.presentedFrames===previousCount+1)stats.singleFrameGaps++;
        }
      }
      previousDisplay=at;
      previousCount=meta.presentedFrames;
      frameCallback=video.requestVideoFrameCallback(displayed);
    }
    frameCallback=video.requestVideoFrameCallback(displayed);
    function checkPictures(){
      if(!document.hidden&&performance.now()-lastFrameAt>15000)
        fail('Video signal lost. Check the receiver.');
    }
    const initialized=new Promise(resolve=>{ready=resolve});
    function close(){
      clearTimeout(timeout);clearInterval(watchdog);
      cancelAnimationFrame(raf);video.cancelVideoFrameCallback(frameCallback);
      clearTimeout(backup);
      worker.terminate();credit?.();ready();
      for(const {frame} of frames)frame.close();
      for(const t of stream.getTracks())t.stop();
      writer.close().catch(()=>{});
      clock.close().catch(()=>{});
    }
    signal.addEventListener('abort',close,{once:true});
    function error(e){
      if(signal.aborted)return;
      console.error('TS playback:',e.message);
      fail('The broadcast could not be decoded.');
    }
    video.srcObject=stream;
    clock.resume().catch(error);
    video.play().catch(error);
    function present({frame,pts}){
      const now=performance.now(),gap=now-lastWrite;
      if(stats.frames===1)stats.firstHoldMs=Math.round(gap);
      if(stats.frames>15&&!document.hidden&&previousTick!==undefined){
        stats.maxWriteGapMs=Math.max(stats.maxWriteGapMs,Math.round(gap));
        if(gap>75)stats.writeGaps++;
      }
      lastWrite=now;
      stats.frames++; stats.pts=pts;
      stats.codedWidth=frame.codedWidth;stats.codedHeight=frame.codedHeight;
      if(base!==undefined){
        stats.syncMs=Math.round((clock.currentTime-base-pts)*1000);
        stats.maxSyncMs=Math.max(stats.maxSyncMs,Math.abs(stats.syncMs));
      }
      writer.write(frame).catch(error).finally(()=>frame.close());
      clearTimeout(backup);
      backup=setTimeout(fallback,22);
    }
    function reset(){
      stats.resets++;queuedBytes=0;
      for(const source of scheduled)source.stop();
      scheduled.clear();audio.length=0;
      for(const f of frames)f.frame.close();
      frames.length=0;first=base=nextSound=lastPicture=lastAudio=undefined;
      expected=undefined;pace=1;
      previousTick=clockOffset=previousDisplay=undefined;
      clearTimeout(backup);
      clearTimeout(timeout);timeout=null;
    }
    function take(index=0){
      const item=index?frames.splice(index,1)[0]:frames.shift();
      queuedBytes-=item.bytes;
      return item;
    }
    function enqueue(item){
      // I420 fields. Bound memory without blocking the audio behind a video PES.
      item.bytes=item.frame.codedWidth*item.frame.codedHeight*1.5;
      frames.push(item);queuedBytes+=item.bytes;
      // Never shed the next presentation deadline just because later fields
      // arrived early. Under extreme pressure thin the densest future group.
      while(frames.length>2&&(frames.length>180||queuedBytes>320*1024**2)){
        let at=frames.length-2,span=Infinity;
        for(let i=at;i>=Math.max(1,Math.min(25,frames.length-2));i--){
          const width=frames[i+1].pts-frames[i-1].pts;
          if(width<span-1e-6){at=i;span=width}
        }
        take(at).frame.close();stats.skipped++;stats.trimmed++;
      }
      stats.peakQueue=Math.max(stats.peakQueue,frames.length);
    }
    // Worker deliveries and AudioContext updates come in bursts. Quantize video
    // to one submission per display refresh; never flush a burst from pump().
    // Filter clock quantization without letting A/V drift across a discontinuity.
    function submit(media){
      if(base===undefined||!frames.length)return;
      while(frames.length>1&&frames[1].pts<=media-.010){
        take().frame.close();stats.skipped++;
      }
      if(frames[0].pts<=media+.007&&writer.desiredSize>0)present(take());
      stats.queued=frames.length;
    }
    // rAF can miss a refresh even with a full queue. Arm from each submission,
    // not an unrelated 20 ms poll: that used to wait up to 60 ms to intervene.
    // Audio time determines eligibility; never submit a burst when rAF resumes.
    function fallback(){
      if(signal.aborted)return;
      const now=performance.now(),age=now-lastWrite;
      if(base!==undefined&&frames.length&&age>=10&&
          (document.hidden||previousTick===undefined||now-previousTick>=20)){
        const before=stats.frames;
        submit(clock.currentTime-base);
        if(stats.frames!==before){
          stats.rescued++;
          clearTimeout(backup);
          const next=frames[0]?.pts??(stats.pts+1/60);
          backup=setTimeout(fallback,Math.max(10,Math.min(22,(next+base-clock.currentTime)*1000)));
          return;
        }
      }
      backup=setTimeout(fallback,base===undefined||!frames.length?20:8);
    }
    function paint(tick){
      if(signal.aborted)return;
      raf=requestAnimationFrame(paint);
      const offset=clock.currentTime-performance.now()/1000;
      if(clockOffset===undefined||Math.abs(offset-clockOffset)>.05)clockOffset=offset;
      else clockOffset+=(offset-clockOffset)*.04;
      if(previousTick!==undefined&&stats.frames>15)
        stats.maxUiGapMs=Math.max(stats.maxUiGapMs,Math.round(tick-previousTick));
      previousTick=tick;
      if(base!==undefined&&performance.now()-lastWrite>8)
        submit(tick/1000+clockOffset-base);
    }
    function pump(){
      if(signal.aborted||first===undefined)return;
      const now=clock.currentTime;
      // Show the first decoded picture immediately. Audio packets often trail
      // the corresponding picture in TS order; align them by PTS, not arrival.
      if(base===undefined){
        if((lastAudio===undefined||lastAudio<first)&&lastPicture-first<.52)return;
        base=now+reserve-first;
      }
      while(audio.length&&audio[0].pts+base<now+.4){
        const {pcm,rate,pts}=audio.shift();
        const count=pcm.byteLength/8;
        if(pts+count/rate<=first)continue;
        const skip=Math.max(0,first-pts);
        const delta=expected===undefined?0:pts-expected;
        let when=nextSound??(base+pts+skip);
        if(delta>.003){
          // Never label missing broadcast samples as a browser underrun.
          stats.sourceGaps++;stats.sourceGapMs+=Math.round(delta*1000);
          when+=delta;
        }
        if(when<now){
          stats.late++;stats.starvedMs+=Math.round((now-when)*1000);
          when=now+reserve;
        }
        // Use the exact PCM sample count, not a fresh wall-clock deadline
        // for each PES. Nudge only under sustained clock drift. At normal
        // occupancy the original sample rate stays unchanged.
        const ahead=when-now;
        const target=1+Math.max(-.018,Math.min(.006,
          ahead<.24?(ahead-.24)*.14:ahead>.37?(ahead-.37)*.12:0));
        pace+=(target-pace)*.065;
        if(target===1&&Math.abs(1-pace)<.0001)pace=1;
        const buf=clock.createBuffer(2,count,rate);
        for(let i=0;i<2;i++)buf.copyToChannel(new Float32Array(pcm,i*count*4,count),i);
        const src=clock.createBufferSource();
        src.buffer=buf;src.connect(destination);
        src.onended=()=>scheduled.delete(src);
        src.playbackRate.value=pace;
        scheduled.add(src);src.start(when,skip);
        expected=stats.soundEnd=pts+buf.duration;
        nextSound=when+(buf.duration-skip)/src.playbackRate.value;
        base=nextSound-expected;
        stats.audioAheadMs=Math.round((nextSound-now)*1000);
      }
      stats.queued=frames.length;
      if(audio.length&&!timeout)timeout=setTimeout(()=>{timeout=null;pump()},20);
    }
    worker.onerror=error;
    worker.onmessage=({data})=>{
      if(signal.aborted){data.frame?.close();return}
      if(data.ready){ready();return}
      if(data.consumed){outstanding--;credit?.();return}
      const {frame,pts}=data,previous=frame?lastPicture:lastAudio;
      // A receiver recovery can establish a different 90 kHz time base.
      if(previous!==undefined&&(pts-previous>1.5||pts<previous-.25))reset();
      if(frame){
        if(lastPicture!==undefined&&stats.frames>15){
          if(pts-lastPicture>.060)stats.ptsGaps++;
          stats.maxDecodeGapMs=Math.max(stats.maxDecodeGapMs,Math.round(performance.now()-lastFrameAt));
        }
        lastPicture=pts;lastFrameAt=performance.now();
        watchdog??=setInterval(checkPictures,2000);
        raf??=requestAnimationFrame(paint);
        if(first===undefined){first=pts;present(data)}
        else enqueue(data);
      }else{
        lastAudio=pts;stats.audio++;stats.aac=data.aac;stats.rate=data.rate;audio.push(data);
        if(audio.length>96)audio.shift();
      }
      pump();
      if(frame&&base!==undefined)
        stats.maxLeadMs=Math.max(stats.maxLeadMs,Math.round((pts+base-clock.currentTime)*1000));
    };
    async function init(){
      const module=await prepare();
      if(signal.aborted)return;
      worker.postMessage({module,sid});
      await initialized;
    }
    async function play(response){
      // Native WebView2 cannot stream an unbounded COM response without
      // blocking the UI. Pull from the host pipe using the same decoder credit.
      const pipe=response.headers.get('X-Studio-Stream');
      // Release a blocked pull by closing the host pipe, not by cancelling
      // the intercepted fetch (WebView2 can then retry it on the network).
      const reader=pipe?{read:()=>transfer('read/'+pipe)}:response.body.getReader();
      if(pipe)signal.addEventListener('abort',()=>{
        transfer('close/'+pipe).catch(()=>{});
      },{once:true});
      while(!signal.aborted){
        if(outstanding>=5){
          const wait=performance.now();
          await new Promise(resolve=>credit=resolve);
          if(stats.frames>15)stats.maxCreditMs=Math.max(stats.maxCreditMs,Math.round(performance.now()-wait));
        }
        credit=null;
        if(signal.aborted)return;
        const start=performance.now();
        const {done,value}=await reader.read();
        const now=performance.now();
        if(stats.frames>15)stats.maxPullMs=Math.max(stats.maxPullMs,Math.round(now-start));
        if(stats.frames>15&&previousRead!==undefined)
          stats.maxReadGapMs=Math.max(stats.maxReadGapMs,Math.round(now-previousRead));
        previousRead=now;
        if(done)throw Error('TS ended');
        if(!signal.aborted){outstanding++;worker.postMessage(value,[value.buffer])}
      }
    }
    return {init,play};
  }
  return {open,available,prepare,drain:()=>Promise.allSettled([...pending])};
})();
