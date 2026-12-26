'use strict';
// The unmodified ZeroWave Layer plugin lives in a disposable worker. The only
// host data are received or replayed sections, a font, a clock, a forecast zone and keys.
// No host filesystem, network, tuner, raw location or persistent NVRAM.
function broadcastWorker(){
  const encode=new TextEncoder(),decode=new TextDecoder();
  const from64=s=>Uint8Array.fromBase64?Uint8Array.fromBase64(s):Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  async function inflate(s){
    const stream=new Blob([from64(s)]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const buffers=new Map();
  let plugin,handle,serial=0,started,recordedAt,clock,recorded=true,hasFrame=false,requested=false;
  const put=bytes=>{buffers.set(++serial,bytes);return serial};
  const take=id=>{const value=buffers.get(id);buffers.delete(id);return value};
  const json=v=>put(encode.encode(JSON.stringify(v)));
  const memory=(ptr,len)=>new Uint8Array(plugin.memory.buffer,ptr>>>0,len>>>0);
  function imports(font,area){
    const deny=()=>0,noFile=()=>8;
    const unixMs=()=>recordedAt*1000+(performance.now()-started);
    const wasi={
      random_get(ptr,n){crypto.getRandomValues(memory(ptr,n));return 0},
      clock_time_get(id,_,dst){
        const time=id===0?unixMs():performance.now();
        new DataView(plugin.memory.buffer).setBigUint64(dst,BigInt(Math.trunc(time*1e6)),true);return 0;
      },
      environ_sizes_get(n,len){memory(n,4).fill(0);memory(len,4).fill(0);return 0},
      environ_get:deny,fd_close:noFile,fd_fdstat_get:noFile,fd_filestat_get:noFile,fd_prestat_get:noFile,
      fd_prestat_dir_name:noFile,fd_read:noFile,fd_write:noFile,path_filestat_get:noFile,path_open:noFile,
      poll_oneoff:()=>52,sched_yield:deny,proc_exit:()=>{throw Error('Plugin stopped')}
    };
    return {
      wasi_snapshot_preview1:wasi,
      zw_buf_v1:{
        len:id=>buffers.get(id)?.length||0,drop:id=>buffers.delete(id),
        create:(ptr,n)=>put(memory(ptr,n).slice()),
        read(id,off,ptr,len){
          const a=buffers.get(id)?.subarray(off>>>0,(off>>>0)+(len>>>0));
          if(!a)return 0;memory(ptr,a.length).set(a);return a.length;
        }
      },
      zw_font_v1:{get:()=>put(font)},zw_cfg_v1:{get:(p,n)=>area&&decode.decode(memory(p,n))==='receiver.zipcode'?put(encode.encode(area)):0},zw_log_v1:{log:deny},
      zw_net_v1:{has_ip:deny,resolve:deny,reach:deny,request:deny,add_root_certificate:deny},
      zw_clock_v1:{monotonic_ms:()=>performance.now(),unix_ms:unixMs},
      zw_draw_v1:{shrink:deny} // Ask the SDK to use its own resampler.
    };
  }
  function send(message,bytes){
    const id=json(message),data=bytes?put(bytes):0;
    plugin.zw_layer_message(handle,id,data);
    buffers.delete(id);buffers.delete(data);
  }
  let standby=false,wakeTimer;
  function tick(){
    const now=recordedAt+Math.floor((performance.now()-started)/1000);
    if(now!==clock){clock=now;send({Clock:{unix:now,recorded}})}
    const changes=JSON.parse(decode.decode(take(plugin.zw_layer_tick(handle))));
    // Broadcast documents cannot tune, change host audio or access the network.
    take(plugin.zw_layer_events(handle));
    if(standby||(!changes.dirty&&hasFrame))return;
    const packet=take(plugin.zw_layer_frame(handle));
    if(!packet)return;
    if(!packet.length){if(hasFrame)postMessage({closed:true});return}
    const i=packet.indexOf(10),frame=JSON.parse(decode.decode(packet.subarray(0,i)));
    if(!frame.width||!frame.height||frame.waiting)return;
    // The first D opens the entry service; BS Asahi then starts a second
    // invisible/transparent document. Deliver D to it once the handoff finishes.
    if(frame.invisible)return;
    if(!hasFrame&&!requested&&frame.video?.w===frame.size[0]){
      requested=true;send({Key:'DataButton'});return;
    }
    if(frame.source!=='rgba'||frame.width*frame.height*4!==packet.length-i-1)throw Error('Invalid layer frame');
    const pixels=new Uint8ClampedArray(packet.buffer,i+1);
    // An invisible launcher can emit a valid, completely transparent RGBA
    // frame before its linked page. Keep the picture full size until ink exists.
    if(!hasFrame){
      let painted=0;
      for(let p=3;p<pixels.length&&painted<32;p+=4)if(pixels[p]>16)painted++;
      if(painted<32)return;
    }
    hasFrame=true;
    postMessage({frame,pixels},[packet.buffer]);
  }
  let painting;
  function openPage(){
    clearInterval(wakeTimer);
    standby=false;
    tick();
    if(!hasFrame&&!requested)send({Key:'DataButton'});
    tick();
    postMessage({started:true});
    // Avoid an 80 ms idle interval between the entry document and its
    // first visible child. Return to the steady cadence even on bad pages.
    let budget=12;
    painting=setInterval(()=>{
      tick();
      if(hasFrame||!--budget){clearInterval(painting);painting=setInterval(tick,80)}
    },20);
  }
  async function load({runtime,data,area,hd,prime}){
    recordedAt=data.unix;recorded=data.recorded!==false;started=performance.now();
    const [wasm,font]=await Promise.all([inflate(runtime.wasm),inflate(runtime.font)]);
    plugin=(await WebAssembly.instantiate(wasm,imports(font,area))).instance.exports;
    const size=hd?[1920,1080]:[960,540],config=json({size,nvram:[]});
    handle=plugin.zw_layer_new(config);buffers.delete(config);
    send({Area:{width:size[0],height:size[1]}});
    send({Broadcast:data.broadcast});send({Streams:data.streams});
    send({Clock:{unix:recordedAt,recorded}});
    for(const [pid,data64] of data.sections)send({Section:{pid}},from64(data64));
    if(!prime){
      return openPage();
    }
    // Respect the station's auto-start timer, without sending keys, exporting
    // frames or running a background render loop for the whole programme.
    standby=true;
    tick();
    postMessage({primed:true});
    wakeTimer=setInterval(()=>{
      tick();
      if(performance.now()-started>3500)clearInterval(wakeTimer);
    },250);
  }
  // Real handsets deliver discrete presses, not multiple transitions in a
  // single JS frame. Let the BML page's own key-release timer run first.
  const presses=[];
  let next=0;
  function dispatch(){
    next=0;
    if(!presses.length)return;
    send({Key:presses.shift()});tick();
    next=setTimeout(dispatch,120);
  }
  self.onmessage=({data})=>{
    if(data.suspend){clearInterval(painting);standby=true}
    else if(data.resume){standby=false;clearInterval(painting);painting=setInterval(tick,80);tick()}
    else if(data.runtime)load(data).catch(()=>postMessage({error:true}));
    else if(handle&&data.sections){
      for(const [pid,data64] of data.sections)send({Section:{pid}},from64(data64));
      if(data.activate&&standby)openPage();else tick();
    }else if(handle&&data.key&&presses.length<16){presses.push(data.key);if(!next)dispatch()}
  };
}
