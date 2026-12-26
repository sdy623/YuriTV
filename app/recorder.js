'use strict';
// MP4 assets are packaged locally. file: media elements cannot supply captureStream tracks.
// Decode only the requested recording input, independently of the muted/paused viewer.
const recorder=(()=>{
  const store=receiverMode?'yuri-tv-live-recordings':'yuri-tv-recordings',pending=new Map();
  const format='video/mp4;codecs=avc1.420028,mp4a.40.2';
  // Chromium's MP4 encoder can reject a captured MSE stream even when the
  // advertised capability check succeeds. VP8 + Opus works on the live path.
  const liveFormat='video/webm;codecs=vp8,opus';
  const canCapture=()=>!!(window.MediaRecorder?.isTypeSupported(liveFormat)&&HTMLVideoElement.prototype.captureStream&&navigator.storage?.getDirectory);
  let session=null, db;
  window.loadReplay=(sid,encoded)=>{
    const callback=pending.get(sid);
    if(!callback)return;
    try{
      const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(encoded):Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
      callback.resolve(new Blob([bytes],{type:'video/mp4'}));
    }catch(e){callback.reject(e)}
  };
  function asset(sid){
    return new Promise((resolve,reject)=>{
      const tag=document.createElement('script');
      pending.set(sid,{resolve,reject});
      tag.src='media/replay-'+sid+'.js';
      tag.onload=tag.onerror=()=>{pending.delete(sid);tag.remove();reject(Error('Recording source unavailable'))};
      document.head.append(tag);
    });
  }
  async function access(mode,fn){
    if(!db)db=await new Promise((resolve,reject)=>{
      const req=indexedDB.open(store,1);
      req.onupgradeneeded=()=>req.result.createObjectStore('clips',{keyPath:'id'});
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(Error('Recording storage unavailable'));
    });
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('clips',mode);
      const req=fn(tx.objectStore('clips'));
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=()=>reject(Error('Recording storage failed'));
    });
  }
  // Keep the version-1 object store and original Blob. Only extend readable
  // metadata for legacy recordings whose station can be identified.
  const playable=clip=>clip?.extension==="ts"&&clip.bytes>0||clip?.file instanceof Blob&&clip.file.size>0;
  async function all(reservation=()=>null){
    const files=await access('readonly',x=>x.getAll());
    if(receiverMode){
      const dir=await navigator.storage.getDirectory();
      return Promise.all(files.map(async(item)=>{
        try{
          const handle=await dir.getFileHandle(item.entry);
          return {...item,file:await handle.getFile()};
        }catch{return item}
      }));
    }
    const resolveMetadata=clip=>{
      if(clip.station||!playable(clip)||!Number.isFinite(clip.created)||
        !Number.isFinite(clip.duration)||clip.duration<=0||clip.bytes!==clip.file.size)return clip;
      const job=reservation(clip.id);
      const linked=job?.sid===clip.sid&&job?.slot===clip.slot&&job.station;
      const c=linked?stationByKey(linked):at(clip.sid);
      if(!c)return clip;
      return {...clip,station:stationKey(c),...(linked&&job.event?{event:job.event,archiveDate:job.archiveDate}:{})};
    };
    const updated=files.map(resolveMetadata);
    if(updated.every((item,i)=>item===files[i]))return files;
    try{
      return await access('readwrite',store=>{
        // Re-read in the write transaction so a concurrent deletion stays
        // deleted and independently added recordings are retained.
        const req=store.getAll();
        req.onsuccess=()=>{
          try{
            req.result.forEach((item,i)=>{
              const next=resolveMetadata(item);
              if(next!==item){store.put(next);req.result[i]=next}
            });
          }catch{store.transaction.abort()}
        };
        return req;
      });
    }catch{
      // A read-only or full store must still allow playing/exporting old clips.
      return updated;
    }
  }
  const get=id=>access('readonly',x=>x.get(id));
  async function remove(id){
    const item=receiverMode?await get(id):null;
    if(item?.entry){
      const dir=await navigator.storage.getDirectory();
      await dir.removeEntry(item.entry).catch(err=>{if(err.name!=='NotFoundError')throw err});
    }
    return access('readwrite',x=>x.delete(id));
  }
  function stop(){
    if(!session)return;
    session.stop=true;
    session.rec?.state==='recording'&&session.rec.stop();
  }
  async function record(job,offset,onstart){
    if(session)throw Error('Recorder busy');
    const video=document.createElement('video'),chunks=[];
    const run=session={job,video};
    try{
      if(!window.MediaRecorder||!MediaRecorder.isTypeSupported(format)||!video.captureStream)
        throw Error('MP4 recording requires Edge or Chrome');
      const blob=await asset(job.sid);
      if(run.stop)throw Error('Recording canceled');
      video.muted=true;video.playsInline=true;video.hidden=true;
      video.src=URL.createObjectURL(blob);
      document.body.append(video);
      await new Promise((resolve,reject)=>{
        video.onerror=()=>reject(Error('Unable to load replay'));
        video.onloadedmetadata=resolve;
      });
      if(offset>0&&video.duration-offset>1){
        await new Promise(resolve=>{video.onseeked=resolve;video.currentTime=offset});
      }
      if(run.stop)throw Error('Recording canceled');
      await video.play();
      const stream=video.captureStream();
      if(!stream.getAudioTracks().length||!stream.getVideoTracks().length)throw Error('Missing audio or video');
      const rec=run.rec=new MediaRecorder(stream,{mimeType:format,videoBitsPerSecond:6800000,audioBitsPerSecond:160000});
      await new Promise((resolve,reject)=>{
        rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
        rec.onerror=()=>reject(Error('Encoder error'));
        rec.onstop=resolve;
        video.onended=()=>{if(rec.state==='recording')rec.stop()};
        video.onerror=()=>reject(Error('Replay interrupted'));
        rec.start(500);
        run.start=performance.now();onstart();
        run.timeout=setTimeout(()=>reject(Error('Recording timed out')),(video.duration+10)*1000);
      });
      const file=new Blob(chunks,{type:'video/mp4'});
      if(!file.size)throw Error('Clip too short to save');
      const item={id:job.id,sid:job.sid,slot:job.slot,station:job.station,event:job.event,archiveDate:job.archiveDate,
        created:Date.now(),file,bytes:file.size};
      // Only expose finalized recordings which actually have a decodable frame.
      const test=document.createElement('video');
      test.src=URL.createObjectURL(file);
      try{
        await new Promise((resolve,reject)=>{
          test.onloadeddata=resolve;
          test.onerror=()=>reject(Error('Recorded file is not playable'));
        });
        if(!test.videoWidth||!Number.isFinite(test.duration)||test.duration<=0)throw Error('Invalid recording');
        item.duration=test.duration;
      }finally{URL.revokeObjectURL(test.src);test.removeAttribute('src');test.load()}
      await access('readwrite',x=>x.add(item));
      return item;
    }finally{
      clearTimeout(run.timeout);
      if(run.rec?.state==='recording')run.rec.stop();
      video.pause();
      if(video.src)URL.revokeObjectURL(video.src);
      video.removeAttribute('src');video.load();video.remove();
      session=null;
    }
  }
  // The live Recorder taps the committed player. Never select another receiver
  // service here, and never substitute a replay. Spill chunks to disk as they
  // arrive so recording a program cannot accumulate hours of video in RAM.
  async function capture(job,source,onstart){
    if(session)throw Error('Recorder busy');
    if(!canCapture())throw Error('Live recording is unavailable on this player');
    const run=session={job,source};
    const entry='recording-'+job.id+'.webm';
    let root,writer,stream,stopped,saved=false;
    try{
      root=await navigator.storage.getDirectory();
      const handle=await root.getFileHandle(entry,{create:true});
      writer=await handle.createWritable();
      if(run.stop||!source.isConnected||source.paused||source.ended||source.readyState<2)
        throw Error('Start live playback before recording');
      stream=source.srcObject instanceof MediaStream?source.srcObject.clone():source.captureStream();
      if(!stream.getAudioTracks().length||!stream.getVideoTracks().length)
        throw Error('The live picture or sound is not ready');
      const rec=run.rec=new MediaRecorder(stream,{mimeType:liveFormat,videoBitsPerSecond:4500000,audioBitsPerSecond:128000});
      const end=()=>{if(rec.state==='recording')rec.stop()};
      const lifecycle=new AbortController();
      source.addEventListener('ended',end,{signal:lifecycle.signal});
      source.addEventListener('emptied',end,{signal:lifecycle.signal});
      const started=performance.now();
      let writes=Promise.resolve(),failure=null,queued=0;
      try{
        await new Promise((resolve,reject)=>{
          rec.ondataavailable=e=>{
            if(!e.data.size||failure)return;
            queued+=e.data.size;
            if(queued>32*1024*1024){failure=Error('Storage was too slow to save the recording');end();return}
            writes=writes.then(()=>writer.write(e.data)).catch(()=>{
              failure=Error('Recording storage is full or unavailable');end();
            }).finally(()=>queued-=e.data.size);
          };
          rec.onerror=e=>{failure=Error(e.error?.message||'Live recording encoder stopped');end()};
          rec.onstop=resolve;
          try{rec.start(500);onstart()}catch(err){reject(err)}
        });
        stopped=performance.now();
        await writes;
        if(failure)throw failure;
      }finally{lifecycle.abort();end()}
      await writer.close();writer=null;
      const file=await handle.getFile();
      if(!file.size)throw Error('Recording is too short to save');
      const duration=(stopped-started)/1000;
      const item={id:job.id,sid:job.sid,slot:job.slot,station:job.station,event:job.event,
        archiveDate:job.archiveDate,live:true,title:job.title,channel:job.channel,
        created:Date.now(),entry,extension:'webm',bytes:file.size,duration};
      const test=document.createElement('video');
      test.src=URL.createObjectURL(file);
      try{
        await new Promise((resolve,reject)=>{
          const timer=setTimeout(()=>reject(Error('Could not check the recording')),4000);
          test.onloadeddata=()=>{clearTimeout(timer);resolve()};
          test.onerror=()=>{clearTimeout(timer);reject(Error('Recorded file is not playable'))};
        });
      }finally{URL.revokeObjectURL(test.src);test.removeAttribute('src');test.load()}
      await access('readwrite',x=>x.add(item));
      saved=true;
      return {...item,file};
    }finally{
      if(run.rec?.state==='recording')run.rec.stop();
      stream?.getTracks().forEach(track=>track.stop());
      if(writer)await writer.abort().catch(()=>{});
      if(root&&!saved)await root.removeEntry(entry).catch(()=>{});
      session=null;
    }
  }
  function start(job,offset,onstart,source){
    const run=()=>source?capture(job,source,onstart):record(job,offset,onstart);
    if(!navigator.locks)return run();
    return navigator.locks.request('yuri-tv-dvr',{ifAvailable:true},async lock=>{
      if(!lock)throw Error('Recorder busy');
      if(await get(job.id))throw Error('Already saved');
      return run();
    });
  }
  addEventListener('beforeunload',e=>{if(session){e.preventDefault();e.returnValue=true}});
  window.yuriFinishRecording=video=>{if(session?.source===video)stop()};
  return {start,stop,all,remove,playable,canCapture,get recording(){return !!session}};
})();
