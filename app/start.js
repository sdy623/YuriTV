boot();
// The native window covers the first WebView frame. NavigationCompleted and
// image decode can both precede rasterisation, especially on a cold GPU.
if(document.body.classList.contains('studioStarting')){
  const layer=$('studioLaunch'),plate=layer.firstElementChild,art=$('billboard');
  const animations=[];
  let requested=false,finished=false;
  let cancelWait=afterHomePaint(
    ()=>plate.complete&&(!art||art.querySelector('.scene img')?.naturalWidth),
    ()=>{
      window.studioSurfaceReady=true;
      if(requested)present();
    },1150);
  function present(){
    // Bringing WebView to the front can trigger its own texture uploads.
    // Start the timeline after those frames, not under the native surface.
    // Three callbacks alone can be as short as 12 ms at 240 Hz.
    cancelWait=afterHomePaint(()=>!document.querySelector('.sourcePrimer'),reveal,680,90);
  }
  function finish(){
    if(finished)return;
    finished=true;
    window.studioSurfaceReady=true;
    cancelWait();
    for(const a of animations)a.cancel();
    layer.remove();
    document.body.classList.remove('studioStarting');
    window.removeEventListener('pointerdown',interrupt,true);
    delete front.interruptOpening;
    window.dispatchEvent(new Event('studio-presented'));
  }
  function interrupt(){
    // Input always reaches the real control. Shorten the remaining motion
    // from here, without restarting it or replaying the input.
    if(!animations.length)return finish();
    for(const a of animations)if(a.playState==='running')a.updatePlaybackRate(5);
  }
  function reveal(){
    if(finished||animations.length)return;
    const simple=reduced.matches;
    function cue(el,frames,ms,delay=0,easing=uiMotion.settle){
      const a=el.animate(frames,{duration:ms,delay,easing,fill:'both'});
      animations.push(a);
      return a;
    }
    // Fade the mark ahead of the copy so the two wordmarks never compete.
    // The first plate under it is the real Home, not a frozen screenshot.
    const dissolve=cue(layer,{opacity:[.999,0]},simple?165:780,0,'cubic-bezier(.36,0,.25,1)');
    cue(plate,{opacity:[1,0]},simple?100:280,0,'cubic-bezier(.36,0,.52,1)');
    if(!simple&&!$('home').hidden&&!document.querySelector('dialog[open]')){
      cue($('copy'),{opacity:[.002,1],translate:['0 12px','0 0']},535,180);
      // Leave the viewport and rail transforms to navigation and layout.
      cue($('channelsRow').parentElement,{opacity:[.18,1],translate:['0 14px','0 0']},550,205);
    }
    dissolve.finished.then(finish,finish);
  }
  window.studioEntrance=()=>{
    if(!requested&&!finished){
      requested=true;
      if(window.studioSurfaceReady)present();
    }
    return true;
  };
  window.addEventListener('pointerdown',interrupt,true);
  // Home consumes arrow keys in its capture handler, before other listeners.
  front.interruptOpening=interrupt;
}
