'use strict';
// The lens is persistent. Its position is in button widths, so a resize doesn't
// invalidate an in-flight spring. Neither the lettering nor the artwork moves with it.
function sourceLens(nav,commit){
  const tabs=[...nav.querySelectorAll('button')],lens=nav.querySelector('.lens');
  const source=t=>t.dataset.band||t.dataset.gsource;
  const chosen=()=>tabs.findIndex(t=>t.getAttribute('aria-pressed')==='true');
  if(tabs.length<2)return ()=>{};
  const position=springValue(chosen(),{stiffness:255,damping:28,mass:1});
  let grab;
  function paint(x){
    const speed=reduced.matches?0:clamp(position.getVelocity()/11,-1,1);
    const stretch=(grab&&!reduced.matches ? .046:0)+Math.abs(speed)*.105;
    lens.style.transform='translate3d('+100*clamp(x,-.025,1.025)+'%,0,0) scale('+(1+stretch)+','+(1-stretch*.44)+')';
    lens.style.setProperty('--shine',50+speed*46+'%');
  }
  position.on('change',paint);
  const settle=()=>{
    if(reduced.matches)position.jump(chosen());else position.set(chosen());
    paint(position.get());
  };
  paint(chosen());
  reduced.addEventListener('change',settle);
  const ratio=e=>{const r=tabs[0].getBoundingClientRect();return clamp((e.clientX-r.left)/r.width-.5,0,1)};
  nav.addEventListener('pointerdown',e=>{
    if(!e.isPrimary||e.button!==0)return;
    const tab=e.target.closest('button');
    if(!tab)return;
    grab={id:e.pointerId,x:e.clientX,drag:false};
    tab.setPointerCapture(e.pointerId);
    nav.classList.add('pressing');paint(position.get());
  });
  nav.addEventListener('pointermove',e=>{
    if(!e.isPrimary)return;
    const r=nav.getBoundingClientRect();
    nav.style.setProperty('--glint',clamp((e.clientX-r.left)/r.width,0,1)*100+'%');
    if(!grab||e.pointerId!==grab.id)return;
    if(Math.abs(e.clientX-grab.x)>5)grab.drag=true;
    if(grab.drag)position.jump(ratio(e));
  });
  function release(e){
    if(!grab||grab.id!==e.pointerId)return;
    const drag=grab.drag;
    grab=null;nav.classList.remove('pressing');
    if(drag&&e.type==='pointerup'){
      // A captured click would otherwise re-select the tab the drag started on.
      nav.addEventListener('click',suppress,{capture:true,once:true});
      setTimeout(()=>nav.removeEventListener('click',suppress,true),0);
      commit(source(tabs[Math.round(ratio(e))]));
    }
    settle();
  }
  function suppress(e){e.preventDefault();e.stopPropagation()}
  for(const event of ['pointerup','pointercancel','lostpointercapture'])nav.addEventListener(event,release);
  return band=>{
    tabs.forEach(t=>t.setAttribute('aria-pressed',source(t)===band));
    settle();
  };
}

// A shared cut for arrow keys, pointer, gestures and the transmitter timer.
// The satellite plate stays pinned even during a transition. Only title,
// channel photos and tower photos have horizontal travel.
// Wait out the first expensive raster/upload before starting a timed dissolve.
// Missing images must not hold the UI indefinitely.
function afterHomePaint(ready,show,limit,quietMs=0){
  const start=performance.now();
  let last=start,since=start,stable=0,frame;
  function tick(){
    const now=performance.now();
    stable=ready()&&now-last<55?stable+1:0;
    if(!stable)since=now;
    last=now;
    if((stable>=3&&now-since>=quietMs)||now-start>=limit)return show();
    frame=requestAnimationFrame(tick);
  }
  frame=requestAnimationFrame(tick);
  return ()=>cancelAnimationFrame(frame);
}
const manualCutSeconds=.46;
function revealPlate(box,layer,direction,automatic=false,seconds=manualCutSeconds){
  const old=box.lastElementChild;
  if(!old||!direction||reduced.matches){box.replaceChildren(layer);return}
  // Keep the dominant layer on immediate reversal instead of stacking dissolves.
  const keep=box.childElementCount>1&&Number(getComputedStyle(old).opacity)<.45?box.firstElementChild:old;
  keep.getAnimations({subtree:true}).forEach(a=>a.cancel());
  box.replaceChildren(keep,layer);
  const duration=automatic ? .78:seconds;
  const photo=layer.querySelector('.sceneArt:not(.fixed),.rfPhoto');
  if(photo)enter(photo,{x:[direction*(automatic?2.6:4.2)+'%','0%'],scale:[automatic?1.058:1.09,1]},duration);
  const blend=enter(layer,{opacity:[0,1]},duration*.86);
  blend?.then(()=>{if(box.lastElementChild===layer)keep.remove()});
}

function holdPlate(board){
  const top=board.lastElementChild;
  if(board.childElementCount===1)return top;
  const still=Number(getComputedStyle(top).opacity)<.5?board.firstElementChild:top;
  board.getAnimations({subtree:true}).forEach(a=>a.cancel());
  board.replaceChildren(still);
  return still;
}

function revealTitle(holder,html,direction,automatic=false,seconds=manualCutSeconds){
  const scale=seconds/manualCutSeconds;
  const old=holder.firstElementChild;
  const label=document.createElement('div');
  label.innerHTML=html;
  holder.replaceChildren(label);
  if(!old||!direction||reduced.matches)return;
  old.getAnimations().forEach(a=>a.cancel());
  old.className='pastTitle';old.setAttribute('aria-hidden','true');
  holder.append(old);
  enter(old,{opacity:[1,0],x:[0,-direction*20]},automatic ? .24:.135*scale)?.then(()=>old.remove());
  enter(label,{x:[direction*34,0],opacity:[0,1]},automatic ? .57:.34*scale,automatic ? .13:.065*scale);
}

// Browsing changes copy now; only a settled focus can contribute a still.
// Decoding is not cancelable, so the active sequence owns the result.
function settledThumbnail(){
  let sequence=0,timer;
  const cancel=()=>{sequence++;clearTimeout(timer)};
  return {cancel,show(holder,src,key,fallback){
    cancel();holder.dataset.key=key;
    holder.innerHTML=fallback||'';
    const token=sequence;
    timer=setTimeout(async()=>{
      const image=new Image();
      image.alt='';image.src=src;
      try{await image.decode()}catch{return}
      if(token===sequence)holder.replaceChildren(image);
    },130);
  }};
}

// Release input now; remove the surface only after its own transition ends.
// Reopening the same node reverses the CSS transition, not a second copy.
function retire(node,finish){
  node.inert=true;
  const exits=node.getAnimations().filter(a=>a instanceof CSSTransition);
  if(!exits.length)return finish();
  Promise.allSettled(exits.map(a=>a.finished)).then(()=>{
    if(node.inert&&!node.getAnimations().some(a=>a instanceof CSSTransition))finish();
  });
}

// Animate between committed layouts, including an interrupted transition.
const settleCurve=uiMotion.settle;
const layouts=new WeakMap();
function moveView(node,frames,ms=440){
  layouts.get(node)?.cancel();
  if(reduced.matches||!node.offsetWidth)return;
  layouts.set(node,node.animate(frames,{duration:ms,easing:settleCurve}));
}
function reframe(nodes,apply,ms=540){
  if(reduced.matches)return apply();
  const before=nodes.map(n=>n.getBoundingClientRect());
  apply();
  nodes.forEach((node,i)=>{
    layouts.get(node)?.cancel();
    const a=before[i],b=node.getBoundingClientRect();
    if(!b.width||!b.height)return;
    if(!a.width)return moveView(node,{opacity:[0,1],translate:['-18px 0','0 0']});
    const x=a.left-b.left+(a.width-b.width)/2,y=a.top-b.top+(a.height-b.height)/2;
    moveView(node,{translate:[x+'px '+y+'px','0 0']},ms);
  });
}
