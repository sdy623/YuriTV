'use strict';
// D opens the station layer from the playing service. The archive Reader remains replay-only.
const categories=['Highlights','Events','ANN News','Weather'];
const archiveLists=receiverMode?[]:[asahi.recommend,asahi.event,asahi.news];
const colors=['#399cff','#ff545a','#54dd84','#ffd34e'];
const remoteGlyph='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><rect x="6.5" y="1.5" width="11" height="21" rx="4"/><circle cx="12" cy="8" r="3"/><path d="M9.5 14h2m1 0h2m-5 3h2m1 0h2"/></svg>';
function openBroadcast(saved=false,back,settings=false){
  if(receiverMode&&!saved&&!s.playing?.live)return;
  if(!receiverMode&&settings&&!weatherDesk.available)weatherDesk.receive(window.yuriWeatherArchive);
  if(!receiverMode&&saved&&!weatherDesk.available)return tell('No saved forecast · Play BS 151 to receive one');
  if(!receiverMode&&!saved&&(bandOf(s.playing)!=='BS'||s.playing.sid!==151))return tell('No data broadcast archive for '+stationLabel(s.playing));
  const previous=s.bml,trigger=document.activeElement;
  if(receiverMode)weatherBackdrop.stop();
  const anchor=trigger?.closest(saved?'#homeWeather,[data-key=weather],[data-go=weather]':'[data-key=d]')||
    document.querySelector(saved?(desktop?'#deskWeather':'#tvWeather'):(desktop?'#toolbar [data-key=d]':'#tools [data-key=d]'));
  const rect=back?.anchor||anchor?.getBoundingClientRect();
  previous?.motion?.stop();
  if(previous?.native)stationLayer.stop();
  dismiss();clearTimeout(hideTools);$('screen').style.cursor='';
  const b=s.bml={index:saved?3:0,row:0,reading:false,last:'D',saved,back,native:!saved,settings,
    remote:!saved&&innerWidth>=750&&innerHeight>=500,returnFocus:previous?.returnFocus||trigger,
    restoreTools:previous?.restoreTools||(!desktop&&!!trigger?.closest('#tools,#tvMenuHost,#tvWeather'))};
  weatherDesk.start(b);
  b.picking=settings;
  $('bml').replaceChildren();
  render();
  if(receiverMode&&!reduced.matches)b.motion=animateBroadcast(b,rect);
}
function animateBroadcast(b,anchor){
  const root=$('bml'),sheet=root.firstElementChild,box=sheet.getBoundingClientRect();
  if(b.native){
    const timing={duration:420,easing:'cubic-bezier(.28,.08,.18,1)',fill:'both'};
    const slide=(el,from)=>el.animate([{translate:from,opacity:0},{translate:'0 0',opacity:1}],timing);
    const bar=slide(root.querySelector('.stationBar'),'0 13vh');
    const remote=slide($('dataRemote'),'115% -50%');
    // The narrow overlay uses translate for centering; animate transform instead.
    remote.effect.setKeyframes([{transform:'translateX(125%)',opacity:0},{transform:'none',opacity:1}]);
    root.dataset.motion='opening';
    bar.onfinish=()=>{
      if(s.bml!==b)return;
      if(b.closing)finishBroadcast(b);else root.dataset.motion='open';
    };
    return {turn(closing){
      b.closing=closing;root.dataset.motion=closing?'closing':'opening';
      if(closing)stationLayer.layout(false);else stationLayer.bounds();
      for(const a of [bar,remote])if((a.playbackRate>0)===closing)a.reverse();
    },stop(){bar.onfinish=null;bar.cancel();remote.cancel();delete root.dataset.motion}};
  }
  const x=anchor?.width?(anchor.left+anchor.width/2)-(box.left+box.width/2):innerWidth*.88-(box.left+box.width/2);
  const y=anchor?.height?(anchor.top+anchor.height/2)-(box.top+box.height/2):innerHeight*.18-(box.top+box.height/2);
  const duration=b.saved?380:355,curve='cubic-bezier(.34,.08,.22,1)';
  const fade=root.animate([{opacity:0},{opacity:1}],{duration,easing:'linear',fill:'both'});
  const grow=sheet.animate([{transform:'translate('+x+'px,'+y+'px) scale('+(b.saved ? .58 : .91)+')',opacity:.28},
    {transform:'none',opacity:1}],{duration,easing:curve,fill:'both'});
  let frame;
  const follow=()=>{if(b.native)stationLayer.bounds();if(grow.playState==='running')frame=requestAnimationFrame(follow)};
  const finish=()=>{
    if(s.bml!==b)return;
    if(b.closing){finishBroadcast(b);return}
    root.dataset.motion='open';
  };
  grow.onfinish=finish;
  root.dataset.motion='opening';follow();
  return {
    turn(closing){
      b.closing=closing;root.dataset.motion=closing?'closing':'opening';
      if((grow.playbackRate>0)===closing){grow.reverse();fade.reverse()}
      cancelAnimationFrame(frame);follow();
    },
    stop(){grow.onfinish=null;grow.cancel();fade.cancel();cancelAnimationFrame(frame);delete root.dataset.motion}
  };
}
function closeBroadcast(){
  const b=s.bml;
  if(!b||b.closing)return;
  if(!b.motion||reduced.matches)return finishBroadcast(b);
  b.motion.turn(true);
}
function disposeBroadcast(b,keep=false){
  b.motion?.stop();stationLayer.stop(keep&&b.native);if(receiverMode)weatherBackdrop.stop();s.bml=null;
  if($('wxQuery'))$('wxQuery').value='';
  $('home').classList.remove('weatherBackdrop');
}
function finishBroadcast(b){
  if(s.bml!==b)return;
  const {back,returnFocus,restoreTools}=b;
  disposeBroadcast(b,true);
  render();
  if(back)return front.open(back);
  if(desktop&&s.mode==='watch')controls();
  else if(restoreTools&&typeof revealTvControls==='function')revealTvControls();
  if(returnFocus?.isConnected&&returnFocus.offsetWidth)returnFocus.focus({preventScroll:true});
}
const bKey=(code,label,content=label,cls='')=>'<button class="'+cls+'" data-bkey="'+code+'" title="'+label+'" aria-label="'+label+'">'+content+'</button>';
function remotePad(){
  const arrow=(code,label,cls)=>bKey('Arrow'+code,label,icon('ChevronRight'),cls);
  return '<aside id="dataRemote" aria-label="Remote">'+
    '<div class="padHead">'+bKey('Escape','Back',icon('ArrowLeft'))+bKey('remote','Hide remote',icon('X'),'padHide')+bKey('d','Data','d','padD')+'</div>'+
    '<div class="directionPad">'+arrow('Up','Up','up')+arrow('Left','Left','left')+bKey('Enter','OK','OK','padOK')+
    arrow('Right','Right','right')+arrow('Down','Down','down')+'</div>'+
    '<div class="padColors">'+colors.map((c,i)=>bKey('F'+(i+1),receiverMode?['Blue','Red','Green','Yellow'][i]:categories[i],
       '<i style="background:'+c+'"></i><small>F'+(i+1)+'</small>')).join('')+'</div>'+
    '<div class="padNumbers">'+[1,2,3,4,5,6,7,8,9].map(x=>bKey(String(x),String(x))).join('')+
      bKey('l','Weather area',icon('Search'))+bKey('0','0')+bKey('Backspace','Delete','⌫')+'</div></aside>';
}
function archivePage(b){
  const items=archiveLists[b.index],item=items[b.row];
  if(!b.reading)return '<div id="archiveList">'+items.map((v,i)=>'<button data-article="'+i+'" aria-pressed="'+(i===b.row)+'">'+
    (v.image?'<img alt="" src="media/asahi/'+v.image+'">':'<small>'+String(i+1).padStart(2,'0')+'</small>')+
    '<span lang="ja">'+safe(v.title)+'</span>'+icon('ChevronRight')+'</button>').join('')+'</div>';
  const stamp=item.date?item.date.replace(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d).*/,'$1.$2.$3　$4:$5'):(item.slot||'Dec 12 archive');
  return '<div id="articleText" lang="ja">'+(item.image?'<img src="media/asahi/'+item.image+'" alt="">':'')+
    '<small>'+safe(stamp)+'</small><h3>'+safe(item.title)+'</h3><p>'+safe(item.body)+'</p></div>';
}
function dataPage(){
  $('dvrToast').hidden=true;
  const b=s.bml,root=$('bml'),wx=b.index===3;
  root.classList.toggle('nativePage',b.native);
  root.classList.toggle('savedWeather',b.saved);
  if(b.native)return stationLayer.renderPage(root,b);
  if(receiverMode){
    root.dataset.sky=b.picking?'plain':weatherDesk.sky||'plain';
    root.dataset.light=b.picking?'':weatherDesk.phase;
    root.setAttribute('aria-label',b.picking?'Weather Area':'Weather');
    const heading=b.settings?'Settings':'Weather';
    let panel=root.querySelector('.dataPanel');
    if(!panel){panel=document.createElement('section');panel.className='dataPanel';root.replaceChildren(panel)}
    panel.innerHTML='<div class="dHead"><div><h2>'+heading+'</h2>'+
      (!b.picking&&weatherDesk.available?'<small>Received · '+safe(weatherDesk.receipt)+'</small>':'')+
      '</div>'+bKey('x','Close',icon('X'))+'</div><div id="dataBody">'+weatherDesk.panel(b)+'</div>'+
      (b.picking?'':'<div class="dataFoot">'+bKey('Escape','Back',icon('ChevronLeft')+'Back')+
        bKey('l','Change area','Area')+(weatherDesk.available&&!b.reading?bKey('Enter','National Outlook','Outlook'):'')+
        (s.playing?.live&&!b.settings?bKey('station','Station data · D','Data Broadcast'):'')+
        '<small>'+(weatherDesk.saved?'Saved offline':'From the antenna')+'</small></div>');
    weatherBackdrop.sync(panel,b.picking||b.closing?null:weatherDesk.atmosphere());
    weatherDesk.after(b);
    return;
  }
  if(!root.firstElementChild){
    const tabs=b.saved?'':'<nav aria-label="Sections">'+categories.map((t,i)=>bKey('F'+(i+1),t,
      '<i style="background:'+colors[i]+'"></i>'+t)).join('')+'</nav>';
    const title=b.saved?'Weather':'Data Broadcast';
    root.setAttribute('aria-label',title);
    root.innerHTML='<section class="dataPanel"><div class="dHead">'+logo(bands.BS.find(c=>c.sid===151))+
      '<div><h2>'+title+'</h2><small></small></div>'+
      (b.saved?'':bKey('a','Station view','d','stationToggle'))+bKey('remote','Remote',remoteGlyph,'remoteToggle')+bKey('x','Close',icon('X'))+
      '</div>'+tabs+'<div id="dataBody"></div><div class="dataFoot"></div></section>'+remotePad();
    installPad();
  }
  root.dataset.sky=wx&&!b.picking&&!b.reading?weatherDesk.sky:'plain';
  root.querySelector('.dHead small').textContent='BS 151 · '+(wx?weatherDesk.date:'Dec 12, 2026')+' · Archive';
  root.querySelectorAll('nav button').forEach((el,i)=>el.setAttribute('aria-pressed',i===b.index));
  showRemote();
  const body=$('dataBody'),keep=body.contains(document.activeElement);
  body.innerHTML=wx?weatherDesk.panel(b):archivePage(b);
  const selected=$('archiveList')?.querySelector('[aria-pressed=true]');
  if(selected){
    const box=$('archiveList');
    box.scrollTop=Math.max(0,selected.offsetTop-(box.clientHeight-selected.offsetHeight)/2);
  }
  if(wx)weatherDesk.after(b);
  if(keep&&!b.picking)root.focus({preventScroll:true});
  const hint=wx?(b.picking?'Enter to select':b.reading?'National Outlook':weatherDesk.saved?'Saved offline':'Session only'):
    (b.row+1)+' / '+archiveLists[b.index].length;
  root.querySelector('.dataFoot').innerHTML=bKey('Escape','Back',icon('ChevronLeft')+'Back')+
    (wx&&!b.picking&&!b.reading?bKey('l','Change area','Area')+bKey('Enter','National Outlook','Outlook','wxOutlook'+(b.zone===2?' chosen':'')):
      b.reading?'↑ ↓　Scroll':bKey('Enter',b.picking?'Select':'Read'))+'<small>'+hint+'</small>';
}
function showRemote(){
  const b=s.bml;
  $('bml').classList.toggle('remoteOpen',b.remote);
  $('bml').querySelector('.remoteToggle').setAttribute('aria-expanded',b.remote);
  $('dataRemote').inert=!b.remote;
  stationLayer.bounds();
}
function installPad(){
  // Resolve a click or a swipe once, on release. Keyboard activation stays native.
  const pad=$('dataRemote').querySelector('.directionPad');
  let start;
  pad.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0)return;
    start={id:e.pointerId,x:e.clientX,y:e.clientY};
    e.target.setPointerCapture(e.pointerId);
  };
  pad.onpointercancel=()=>{start=null};
  pad.onpointerup=e=>{
    if(e.pointerId!==start?.id)return;
    const x=e.clientX-start.x,y=e.clientY-start.y;start=null;
    if(Math.max(Math.abs(x),Math.abs(y))<24)return;
    const stop=ev=>{if(ev.pointerId===e.pointerId){ev.stopImmediatePropagation();ev.preventDefault()}};
    pad.addEventListener('click',stop,{once:true,capture:true});
    setTimeout(()=>pad.removeEventListener('click',stop,true),0);
    dataKey(Math.abs(x)>Math.abs(y)?x>0?'ArrowRight':'ArrowLeft':y>0?'ArrowDown':'ArrowUp');
  };
}
function dataKey(k){
  const b=s.bml;
  if(!b)return;
  if(k==='x')return closeBroadcast();
  if(b.closing){
    if(k===(b.saved?'w':'d'))b.motion.turn(false);
    return;
  }
  if(receiverMode&&!b.native){
    if(!b.settings&&!b.picking&&s.playing?.live&&(k==='station'||k==='d'))return openBroadcast(false,b.back);
    if(k==='w'&&!b.settings&&!b.picking)return closeBroadcast();
    if(!b.picking&&['Escape','d','Backspace'].includes(k)){
      if(b.reading){b.reading=false;return dataPage()}
      return closeBroadcast();
    }
    if(!b.picking&&!weatherDesk.available&&k!=='l')return;
    if(weatherDesk.navigate(b,k)){
      if(b.settings&&!b.picking)return closeBroadcast();
      dataPage();
    }
    return;
  }
  if(k==='remote'){b.remote=!b.remote;showRemote();if(b.picking)$('wxQuery')?.focus();return}
  if(receiverMode&&['l','w'].includes(k))return k==='w'?openBroadcast(true,b.back):openBroadcast(true,b.back,true);
  if(!receiverMode&&!b.saved&&(k==='a'||b.native&&['l','w'].includes(k))){
    stationLayer.stop();
    b.native=!b.native;b.reading=false;b.row=0;b.index=k==='a'?0:3;
    weatherDesk.start(b);b.picking=k==='l'&&weatherDesk.available;
    $('bml').replaceChildren();dataPage();
    if(!b.picking)$('bml').focus({preventScroll:true});
    return;
  }
  const color=/^F[1-4]$/.test(k);
  if(b.native){
    if(color)b.index=Number(k[1])-1;
    b.last=k==='Escape'?'Back':k;
    return stationLayer.key(k);
  }
  if(b.index===3&&!b.picking&&!b.reading&&/^\d$/.test(k)&&weatherDesk.available){
    b.picking=true;dataPage();
  }
  const dx=+(k==='ArrowRight')-(k==='ArrowLeft'),dy=+(k==='ArrowDown')-(k==='ArrowUp');
  const previous=b.index,reading=b.reading,area=b.picking;
  if(color){
    if(b.saved&&k!=='F4')return;
    b.index=Number(k[1])-1;b.row=0;b.reading=false;weatherDesk.start(b);
  }else if(b.index===3&&b.picking){
    if(!weatherDesk.navigate(b,k))return;
  }else if(k==='Escape'||k==='d'||k==='Backspace'){
    if(!b.reading)return closeBroadcast();
    b.reading=false;b.zone=1;
  }else if(dy&&b.reading){$('articleText').scrollTop+=dy*$('articleText').clientHeight*.72;return}
  else if(k==='l'&&weatherDesk.available){
    b.index=3;b.reading=false;b.picking=true;
  }else if(b.index===3){
    if(b.reading||!weatherDesk.navigate(b,k))return;
  }else{
    const n=archiveLists[b.index].length;
    if(dx&&!b.reading){b.index=(b.index+dx+4)%4;b.row=0;weatherDesk.start(b)}
    else if(dx||dy)b.row=(b.row+dx+dy+n)%n;
    else if(k==='Enter')b.reading=true;
    else if(/^[1-9]$/.test(k)&&Number(k)<=n){b.row=Number(k)-1;b.reading=true}
    else return;
  }
  b.last=k==='Escape'?'Back':k;
  dataPage();
  if(previous!==b.index||reading!==b.reading||area!==b.picking){
    enter($('dataBody'),{opacity:[.35,1],y:[10,0]},.35);
  }
}
function dataKeyboard(e){
  const k=e.key,field=e.target.id==='wxQuery',button=e.target.closest('#bml button');
  if(k==='Tab'){
    const all=[...$('bml').querySelectorAll('input,button')].filter(x=>x.offsetWidth&&!x.closest('[inert]')&&!x.disabled);
    const n=all.indexOf(document.activeElement);
    e.preventDefault();all[(n+(e.shiftKey?-1:1)+all.length)%all.length]?.focus();return true;
  }
  if(e.isComposing||field&&!['Enter','Escape','ArrowUp','ArrowDown','F1','F2','F3','F4'].includes(k))return true;
  if(button&&button.matches(':focus-visible')&&['Enter',' '].includes(k)){
    e.preventDefault();if(!e.repeat)button.click();return true;
  }
  if(k==='a'||k==='A'){e.preventDefault();if(!e.repeat)dataKey('a');return true}
  if(['l','L','Backspace'].includes(k)){
    e.preventDefault();if(!e.repeat)dataKey(k==='Backspace'?k:'l');return true;
  }
  return false;
}
$('bml').addEventListener('click',e=>{
  if(!s.bml)return;
  const el=e.target.closest('button');
  e.stopPropagation();
  if(!el)return;
  const b=s.bml,d=el.dataset;
  if(e.detail>0)$('bml').focus({preventScroll:true});
  if(d.article!=null){b.row=+d.article;return dataKey('Enter')}
  if(d.place!=null){weatherDesk.pick(b,+d.place);return dataPage()}
  if(d.hour!=null){b.hour=+d.hour;b.zone=1;return dataPage()}
  if(el.classList.contains('wxOutlook'))b.zone=2;
  if(d.bkey)dataKey(d.bkey);
});
