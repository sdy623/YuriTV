'use strict';
// One instance per tune. Only the immutable compiled module survives a switch.
let api,ptr,carry=0;
const block=188*128;
// Studio supplies only the chosen service's audio and video. Read the ADTS
// profile at an audio PES boundary, never infer LC from the EIT codec alone.
let aac;
function profile(ts){
  for(let i=0;i<ts.length;i+=188){
    if(!(ts[i+1]&64)||!(ts[i+3]&16))continue;
    const end=i+188,p=i+4+((ts[i+3]&32)?1+ts[i+4]:0);
    if(p+9>end||ts[p]||ts[p+1]||ts[p+2]!==1||(ts[p+3]&224)!==192)continue;
    const j=p+9+ts[p+8];
    if(j+7<=end&&ts[j]===255&&(ts[j+1]&246)===240)
      return ['AAC Main','AAC-LC','AAC SSR','AAC'][ts[j+2]>>6];
  }
}
function decode(bytes){
  let at=0;
  while(at<bytes.length){
    const n=Math.min(block-carry,bytes.length-at);
    new Uint8Array(api.memory.buffer,ptr+carry,n).set(bytes.subarray(at,at+n));
    carry+=n;at+=n;
    const count=carry-carry%188;
    if(!count)continue;
    aac??=profile(new Uint8Array(api.memory.buffer,ptr,count));
    const size=api.push_ts(count);
    if(size<0)throw Error('Invalid transport');
    carry-=count;
    const memory=api.memory.buffer;
    if(carry)new Uint8Array(memory,ptr,carry).set(new Uint8Array(memory,ptr+count,carry));
    const base=api.decoded(),v=new DataView(memory,base,size);
    for(let pos=0;pos<size;){
      const kind=v.getUint32(pos),length=v.getUint32(pos+4,true);
      const stamp=Number(v.getBigInt64(pos+8,true));
      const width=v.getUint16(pos+16,true),height=v.getUint16(pos+18,true),arg=v.getUint32(pos+20,true);
      pos+=24;
      if(length>size-pos)throw Error('Incomplete decoder output');
      if(kind===0x59563031){
        const frame=new VideoFrame(new Uint8Array(memory,base+pos,length),{
          format:'I420',codedWidth:width,codedHeight:height,displayWidth:arg,displayHeight:height,
          timestamp:stamp,colorSpace:{matrix:height>=720?'bt709':'smpte170m',fullRange:false}
        });
        postMessage({frame,pts:stamp/1e6},[frame]);
      }else if(kind===0x59413031){
        const pcm=memory.slice(base+pos,base+pos+length);
        postMessage({pcm,aac,rate:arg,pts:stamp/1e6},[pcm]);
      }else throw Error('Unknown decoded frame');
      pos+=length;
    }
  }
}
onmessage=({data})=>{
  if(data.module){
    api=new WebAssembly.Instance(data.module).exports;
    ptr=api.open_service(data.sid);
    postMessage({ready:true});
  }else{
    decode(data);
    postMessage({consumed:true});
  }
};
