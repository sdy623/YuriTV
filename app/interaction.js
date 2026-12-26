'use strict';
// Visual feedback only. No playback, selection, focus or visibility callbacks
// wait for a transition. Under Reduce Motion the underlying UI is already final.
const uiMotion=(()=>{
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  const running=new Set(),effects=new WeakMap();
  const settle=getComputedStyle(document.documentElement).getPropertyValue('--travel').trim()||'ease-out';
  function play(node,frames,ms,options={}){
    if(!node||reduce.matches)return;
    const key=options.pseudoElement||'content';
    let channels=effects.get(node);
    if(!channels)effects.set(node,channels=new Map());
    channels.get(key)?.cancel();
    const animation=node.animate(frames,{duration:ms,easing:settle,...options});
    running.add(animation);
    channels.set(key,animation);
    const release=()=>{
      running.delete(animation);
      if(channels.get(key)===animation)channels.delete(key);
    };
    animation.finished.then(release,release);
  }
  reduce.addEventListener('change',()=>{
    if(reduce.matches)for(const a of running)a.cancel();
  });

  // A change of text should read immediately, even on a held arrow.
  function arrive(node,offset,vertical=false,ms=420,alpha=.58,delay=0){
    if(!node||reduce.matches)return;
    if(effects.get(node)?.has('content')){
      // Repeated input must never flash back to the first dim frame.
      offset*=.38;alpha=Math.max(alpha,.86);delay=0;ms=Math.min(ms,285);
    }
    play(node,{translate:[vertical?'0 '+offset+'px':offset+'px 0','0 0'],opacity:[alpha,1]},
      ms,{delay,fill:'backwards'});
  }
  function cascade(track,first){
    // Limit work to the leading visible cards, never the whole weekly EPG.
    if(reduce.matches)return;
    for(let i=0;i<5;i++){
      const card=track.children[first+i];
      if(!card)break;
      if(card!==document.activeElement)arrive(card,10,true,410,.73,i*22);
    }
  }

  // Shared pill, drawn by the selected control itself. Work in local CSS pixels:
  // Planner is scaled, the date track scrolls and the drawer can still be sliding.
  // On reversal start at the currently rendered centre, not the previous target.
  const active=bar=>bar?.querySelector('[aria-pressed=true],[aria-selected=true]');
  function origin(bar,pseudo='::before'){
    if(reduce.matches)return;
    const button=active(bar);
    if(!button||!button.offsetWidth)return;
    const transform=new DOMMatrixReadOnly(getComputedStyle(button,pseudo).transform);
    return {x:button.offsetLeft+button.offsetWidth/2+transform.e,
            y:button.offsetTop+button.offsetHeight+transform.f,
            w:button.offsetWidth*transform.a,pseudo};
  }
  function glide(bar,from){
    if(!from||reduce.matches)return;
    const button=active(bar);
    if(!button?.offsetWidth)return;
    const dx=from.x-button.offsetLeft-button.offsetWidth/2;
    const dy=from.y-button.offsetTop-button.offsetHeight;
    if(Math.abs(dx)<.5&&Math.abs(dy)<.5)return;
    const stretch=Math.min(.07,Math.abs(dx)/button.offsetWidth*.055);
    play(button,[
      {transform:'translate('+dx+'px,'+dy+'px) scaleX('+from.w/button.offsetWidth+')',easing:'cubic-bezier(.34,.04,.64,.48)'},
      {transform:'translate('+dx*.47+'px,'+dy*.47+'px) scaleX('+(1+stretch)+')',offset:.4,easing:'cubic-bezier(.20,.49,.26,1)'},
      {transform:'none'}
    ],480,{easing:'linear',pseudoElement:from.pseudo});
  }

  // One light *behind* a list, not a fresh animation on every crossed row.
  // Local coordinates keep it attached while the panel scrolls or slides.
  // The keyboard has its own immediate focus indicator; neither selects a page.
  const rows='#libraryItems button,#library .bottom button,#guideDrawer .drawerList button[data-go],#guideDrawer .bottom button,#stations button,#sideFoot button,#filters button';
  const excluded=':disabled,.current,[aria-current=page],[aria-pressed=true],[data-go=search],[data-go=back],[data-go=channelSetup],[data-go=area]';
  let host,row,leave,y;
  const paint=value=>host?.style.setProperty('--hover-y',value+'px');
  function hide(){
    if(!row)return;
    clearTimeout(leave);
    y.stop();
    host?.classList.remove('hoverHost');
    row=null;
  }
  function follow(e){
    if(reduce.matches||e.pointerType==='touch'||e.buttons)return;
    const target=e.target.closest(rows);
    if(!target||target.matches(excluded))return;
    clearTimeout(leave);
    if(target===row)return;
    const group=target.offsetParent;
    if(!group)return;
    const top=target.offsetTop,height=target.offsetHeight;
    if(!y){
      y=fx.springValue(top,{stiffness:330,damping:34,mass:1});
      y.on('change',paint);
    }
    // Never sweep through intervening headings or the selected page.
    const adjacent=host===group&&row?.isConnected&&Math.abs(row.offsetTop-top)<1.45*height;
    if(!adjacent){
      hide();
      host?.classList.remove('hoverTrack');
      host=group;
      const radius=getComputedStyle(target).borderRadius;
      host.style.setProperty('--hover-x',target.offsetLeft+'px');
      host.style.setProperty('--hover-w',target.offsetWidth+'px');
      host.style.setProperty('--hover-h',height+'px');
      host.style.setProperty('--hover-r',radius);
      y.jump(top);paint(top);
    }else y.set(top);
    row=target;
    host.classList.add('hoverTrack','hoverHost');
  }
  document.addEventListener('pointerover',follow);
  document.addEventListener('pointerout',e=>{
    if(!row||!row.contains(e.target)||row.contains(e.relatedTarget))return;
    // Bridge the narrow gap between neighbouring rows, not the next group.
    clearTimeout(leave);leave=setTimeout(hide,48);
  });
  document.addEventListener('keydown',hide,true);
  document.addEventListener('pointerdown',hide,true);
  for(const event of ['blur','resize'])window.addEventListener(event,hide);
  reduce.addEventListener('change',hide);
  return {arrive,cascade,origin,glide,settle};
})();
