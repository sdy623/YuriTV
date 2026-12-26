'use strict';
const $ = id => document.getElementById(id);
// Presets belong to the committed player. Home, rail, sidebar and guide
// each have an independent browsing source until a video frame arrives.
const stationCode=c=>c.key?String(c.key).padStart(2,'0'):String(c.sid);
// Display numbers are separate from service IDs, physical UHF and remote presets.
// These six archived terrestrial services are main channels (subchannel 1).
const groundNumbers={1024:'011',27704:'031',1040:'041',1048:'061',1056:'081',23608:'091'};
const channelNumber=c=>c.number??(!c.live&&bandOf(c)==='Terrestrial'&&groundNumbers[c.sid]||String(c.sid));
const stationLabel=c=>c.live&&c.band==='Terrestrial'&&!c.number?'SID '+c.sid:
  (bandOf(c)==='Terrestrial'?'CH':'BS ')+channelNumber(c);
const bsPresets={1:101,4:142,5:151,6:161,7:171,8:181};
const remoteOf=c=>c.key||(bandOf(c)==='BS'?Object.keys(bsPresets).find(key=>bsPresets[key]===c.sid):undefined);
const clipDay=c=>c.day||'Dec 12';
const guideDay=c=>bandOf(c)==='Terrestrial'?'Sep 12':'Dec 16';
let channels=bands.BS.length?bands.BS:bands.Terrestrial;
let listBand=bandOf(channels[0]);
// The confirmed playback ring is immutable while browsing, even if recents reorder.
let playScope=[];
function playableScope(c,rows){
  return Object.freeze((rows?.includes(c)?rows:bands[bandOf(c)]).filter(item=>stationActions(item).clip));
}
function rememberPresented(c){
  lastOn[bandOf(c)]=c;
  libraryState.record(c);
}
function selectList(band,group='all'){
  listBand=band;filter=group;$('search').value='';list();$('stations').scrollTop=0;
}
function listTarget(){
  if(!desktop||!panel)return s.playing;
  const rows=filterChannels(listBand,filter,$('search').value,filter==='live'?studioReceiver.rows(listBand):bands[listBand]);
  const focused=document.activeElement.closest('#stations [data-sid]');
  return rows.find(c=>stationKey(c)===focused?.dataset.station)||
    (rows.includes(lastOn[listBand])?lastOn[listBand]:rows[0]);
}
// A listing is never proof that the file is an excerpt of that programme.
function stationActions(c,e,now=NOW){
  const clip=!!c?.clip,details=!!e,future=details&&e.start>now;
  return {clip,details,future,remind:future,schedule:future&&clip};
}
function clipStamp(c){
  const slot=replayOf(c).slot;
  return slot?slot+' JST':clipDay(c)+' · Recording';
}
const jstMinute=()=>Math.floor(Date.now()/60000+540)%1440;
let NOW=receiverMode?jstMinute():9*60+35; // Only the archive has a fixed cursor.
if(receiverMode)setInterval(()=>{
  const t=jstMinute();
  if(t===NOW)return;
  const follow=s.guide?.t===NOW;
  NOW=t;
  if(s.mode!=='guide'){refreshLiveProgram();return}
  if(s.bml||menuDrawer.open||document.querySelector('dialog[open]'))return;
  if(follow){s.guide.t=t;s.guide.start=guideStart(t,s.guide.span)}
  guide();
},10000);
const eventAt = (c,t=NOW) => c.events.find(e=>e.start<=t && t<e.end);
const time = t => [((Math.floor(t/60)%24)+24)%24,(t%60+60)%60].map(n=>String(n).padStart(2,'0')).join(':');
const safe = s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
// Extract only marked attributes, not words in a synopsis ("HDR", 「新」,
// episode numbers…). Keep the archive unchanged for scheduling and search.
const broadcastFacts=receiverMode?{}:JSON.parse($('broadcastFacts').textContent);
const programme=mediaBadges.parse;
const title=e=>safe(programme(e).title);
let badgeLanguage=document.documentElement.lang.startsWith('ja')?'ja':'en';
try{
  const saved=localStorage.getItem('yuri-badge-language');
  if(saved==='en'||saved==='ja')badgeLanguage=saved;
}catch{}
function badgeText(id){return mediaBadges.get(id,badgeLanguage)}
function setBadgeLanguage(lang){
  badgeLanguage=lang;
  lastStation=null;
  for(const row of document.querySelectorAll('.programAttrs[lang]')){
    row.lang=lang;
    for(const badge of row.querySelectorAll('[data-attr]')){
      const {label,help}=badgeText(badge.dataset.attr);
      badge.textContent=label;badge.title=help;badge.setAttribute('aria-label',help);
    }
  }
  try{localStorage.setItem('yuri-badge-language',lang);return true}catch{return false}
}
function badges(ids){
  if(!ids.length)return '';
  return '<span class="programAttrs" lang="'+badgeLanguage+'">'+ids.map(id=>{
    const {label,help}=badgeText(id);
    return '<i role="img" data-attr="'+id+'" aria-label="'+help+'" title="'+help+'">'+label+'</i>';
  }).join('')+'</span>';
}
function signalBadges(c,e,attrs){
  const wave=s.playing===c?player?.wave:null;
  const picture=e?.video||({480:'480i',1080:'1080i',1088:'1080i',720:'720p'})[wave?.codedHeight];
  attrs=attrs.filter(id=>id!=='SDR'&&id!==picture);
  const sound=e?.audio?.find(a=>a.main)||e?.audio?.[0];
  const rate=wave?.rate?wave.rate/1000:sound?.rate;
  const labels=[picture,wave?.aac||(sound?.codec===15?'AAC':''),rate&&rate+' kHz'].filter(Boolean);
  return '<span class="programAttrs">'+labels.map(label=>'<i>'+safe(label)+'</i>').join('')+'</span>'+badges(attrs);
}
function replayAttributes(c,compact=false){
  if(c.live)return signalBadges(c,eventAt(c),programme(eventAt(c)).attrs);
  const info=broadcastFacts[c.sid];
  if(!info)return '';
  const attrs=mediaBadges.format(info);
  // Combine in the short sign only. Never advertise the original HDR or
  // surround track as a capability of the downconverted replay.
  if(compact){
    const features=['二','多','多言語','吹','双','デ','d','新','再','終','初','無','前','後','映'];
    attrs.push(...programme(info).attrs.filter(id=>mediaBadges.group(id)==='Accessibility'||features.includes(id)));
  }
  return badges(attrs);
}
const name = c=>safe(c.name);
const logo = c=>c.logo ? '<img class="logo" alt="" src="media/'+(c.logoSid||c.sid)+'.png">' :
  c.stationMark?'<span class="logo stationType" lang="ja">'+safe(c.stationMark)+'</span>':'';
const key = (code,text,label=code)=>'<button tabindex="-1" class="key" data-key="'+code+'"><kbd>'+label+'</kbd>'+text+'</button>';
const pair = (a,b)=>'<div class="row"><span>'+a+'</span><b>'+b+'</b></div>';
const progress = e=>e?'<span class="bar"><i style="width:'+100*(NOW-e.start)/(e.end-e.start)+'%"></i></span>':'';
const wave = '<span class="wave"><i></i><i></i><i></i><i></i></span>';
const clamp = (n,a,b)=>Math.min(b,Math.max(a,n));
let browseRows=channels, browseGroup='all';
const wrap = n=>(n+browseRows.length)%browseRows.length;
let presets=bsPresets;
const s={mode:'watch',playing:null,focus:0,left:0,guide:null,diag:false,cc:false,
  muted:true,bml:null,fault:0,pending:null,failed:false,requests:[],broken:false};
let player, noticeTimer, introTimer, hideTools;
function size(){
  const scale=Math.min(innerWidth/1920,innerHeight/1080);
  $('screen').style.setProperty('--scale',scale);
  // Keep the inspector legible in tall windows, independent of video letterboxing.
  const drawer=Math.min(innerWidth/940,innerHeight/1080,Math.max(.62,scale));
  $('screen').style.setProperty('--drawer-zoom',drawer/scale);
}
size(); addEventListener('resize',size);

function tell(html,ms=2000){
  clearTimeout(noticeTimer);
  $('notice').innerHTML=html;
  $('notice').hidden=!html;
  if(ms)noticeTimer=setTimeout(()=> $('notice').hidden=true,ms);
}
function replayOf(c){
  if(c.recording)return {title:c.recording.title||c.name,slot:'Recording · '+clock(c.recording.duration)};
  if(c.live){
    const e=eventAt(c);
    return {title:e?programme(e).title:c.name,slot:e?time(e.start)+'–'+time(e.end):''};
  }
  return replayPrograms[c.sid]||{title:'Program information unavailable'};
}
function channelHeading(c){
  const key=remoteOf(c);
  return (key?'<strong class="smallKey">'+key+'</strong>':'')+'<b>'+stationLabel(c)+'</b><bdi lang="ja">'+name(c)+'</bdi>';
}
function replayInfo(c){
  if(c.live){
    const p=replayOf(c),e=eventAt(c);
    return '<div class="station">'+channelHeading(c)+replayAttributes(c)+'<span>'+(c.recording?'Recording':'Live')+'</span></div>'+
      '<h1 lang="ja">'+safe(p.title)+'</h1>'+(e?'<h2>'+p.slot+' JST</h2>':'')+
      '<div class="line">'+(e?key('o','Program Details','O'):key('e','TV Guide','E'))+key('ArrowDown','Channels','↓')+'</div>';
  }
  const p=replayOf(c),marks=programme(broadcastFacts[c.sid]).attrs;
  return '<div class="station">'+channelHeading(c)+'<span>Replay</span></div>'+
    '<h1 lang="ja">'+p.title+'</h1>'+(p.detail?'<h2 lang="ja">'+p.detail+'</h2>':'')+
    '<div class="line">'+(p.slot?p.slot+' JST':clipDay(c))+replayAttributes(c)+'</div>'+
    (marks.length?'<p class="broadcastNote">Original broadcast'+badges(marks)+'</p>':'');
}
const intro=$('intro');
let introMotion;
function clearIntro(){
  clearTimeout(introTimer);
  if(introMotion){introMotion.onfinish=null;introMotion.cancel();introMotion=null}
  intro.hidden=true;
}
function paintSign(c){
  const p=replayOf(c),key=remoteOf(c);
  intro.dataset.sid=c.sid;
  intro.classList.toggle('inset',!!p.inset);
  const number=key||(c.live?channelNumber(c):'');
  intro.innerHTML=(number?'<div class="tuneKey" aria-label="'+(key?'Remote key ':'Channel ')+number+'">'+number+'</div>':'')+
    '<div class="tuneCopy"><div class="tuneService">'+logo(c)+'<b>'+stationLabel(c)+'</b>'+(c.live&&!p.slot?'':'<span lang="ja">'+name(c)+'</span>')+'<small>'+(c.live&&!c.recording?'Live':'Replay')+'</small></div>'+
    '<strong lang="ja">'+safe(p.title)+'</strong>'+
    '<div class="tuneMeta">'+(p.slot?'<time>'+p.slot.split(' · ').pop()+'</time>':'')+replayAttributes(c,true)+'</div></div>';
}
function refreshLiveProgram(){
  if(!receiverMode||s.pending)return;
  const c=s.playing;
  if(c){
    previousHero='';
    refreshTrackLabels();
    if(!intro.hidden)paintSign(c);
    if(desktop&&$('upNextList')?.hidden!==false){
      $('meta').innerHTML=nowPlaying(c);
      const label=$('toolbar').querySelector('.deskStation span');
      if(label)label.textContent=c.name;
    }
  }
  if(!s.bml&&s.mode==='guide'&&s.guide){
    const focused=guideRows.contains(document.activeElement),y=guideRows.scrollTop;
    guide();guideRows.scrollTop=y;
    if(focused)guideRows.querySelector('.pick')?.focus({preventScroll:true});
  }else if(!s.bml&&['browse','info'].includes(s.mode))osd();
}
function syncCaptions(){
  document.querySelectorAll('#tools [data-key=c],#controls [data-key=c]').forEach(b=>b.setAttribute('aria-pressed',!!s.cc));
  studioReceiver.captions(s.cc&&player&&!s.pending?player:null);
}
// Never announce a candidate. The hold starts when the animation has settled,
// not while waiting for media, or while Home is fading out above it.
function welcome(delay=0){
  clearIntro();
  const c=s.playing;
  if(!c||desktop&&!c.live||s.failed||s.pending||s.broken||!$('home').hidden||s.mode!=='watch'||plannerOpen()||s.bml||s.diag)return;
  paintSign(c);
  intro.hidden=false;
  function hold(){
    introTimer=setTimeout(()=>{
      function finish(){
        clearIntro();
        if(!c.live&&player?.ended&&c===s.playing)tell('End of clip · Press R to replay',2200);
      }
      if(reduced.matches)return finish();
      introMotion=intro.animate({opacity:[1,0],transform:['none','translateY(-9px) scale(.985)']},
        {duration:240,easing:'cubic-bezier(.36,0,.52,1)'});
      introMotion.onfinish=finish;
    },2800);
  }
  if(reduced.matches)return hold();
  introMotion=intro.animate({opacity:[0,1],transform:['translateY(-16px) scale(.965)','none']},
    {duration:280,delay,easing:settleCurve,fill:'backwards'});
  introMotion.onfinish=hold;
}
function dismiss(){
  clearIntro();$('tools').hidden=true;
}
function dispose(v){
  if(!v)return;
  window.yuriFinishRecording?.(v);
  v.release?.();
  v.onended=v.onpause=v.onplay=v.ontimeupdate=v.onerror=v.onwaiting=v.onplaying=null;
  v.pause();v.removeAttribute('src');v.load();v.remove();
}
function cancel(){
  const p=s.pending;
  if(p){
    clearTimeout(p.dispatch);clearTimeout(p.stage);clearTimeout(p.deadline);
    if(p.log&&!p.log.frame&&!p.log.error)p.log.error='Cancelled';
    dispose(p.video);s.pending=null;
    if(p.c.live){
      $('screen').classList.remove('connectingLive');
      if(p.video&&s.playing?.live)endLive();
    }
    p.onResult?.(p.log?.error||'Canceled');
  }
  s.failed=false;tell('');
}
function fail(reason,liveChannel=s.pending?.c?.live?s.pending.c:null){
  document.body.classList.remove('preparing');
  if(s.pending?.log)s.pending.log.error=reason;
  const interrupted=s.pending;
  cancel();s.failed=true;
  s.retry={c:interrupted?.c||s.playing,rows:interrupted?.scope||playScope};
  if(liveChannel){
    s.retry={c:liveChannel};
    // A lost stream no longer owns any playback overlays. Never restore
    // their previous focus or run a pending guide update on this path.
    $('guideConfirm')?.close('cancel');
    if(menuDrawer.open)front.closeMenu();
    if(tuner.open)tuner.close();
    window.liveDiagnostics?.close();
    if(s.bml)disposeBroadcast(s.bml);
    s.mode='watch';s.guide=null;s.diag=false;
    render();
    dismiss();tell(reason+'<div class="failureActions">'+key('Enter','Check receiver')+key('Escape','Home','Esc')+'</div>',0);
    return;
  }
  const keep=player&&!s.broken&&!player.ended;
  dismiss();tell(reason+'<div class="failureActions">'+key('Enter','Retry')+
    key('Escape',keep?'Keep watching':s.broken||!player?'Reopen recording':'Back','Esc')+'</div>',0);
}
// A receiver session owns the only decoder. Home is an idle state, not
// another source to start or restore after cancellation or signal loss.
function endLive(){
  dismiss();dispose(player);player=null;s.playing=null;s.cc=false;syncCaptions();
  playScope=[];channels=[];mountTrack([]);lastStation=null;
  for(const id of ['controls','toolbar','meta','tools'])$(id).replaceChildren();
  $('tools').hidden=true;
  $('screen').classList.remove('watchingLive','connectingLive');
  s.mode='watch';s.guide=null;s.broken=false;
}
function beginLive(c,onResult){
  if(!c.recording&&!s.playing?.recording&&s.playing?.live&&stationKey(s.playing)===stationKey(c)&&!s.broken){backToWatch();return onResult?.()}
  cancel();dismiss();s.mode='watch';s.diag=false;s.bml=null;s.guide=null;render();
  if(player)window.yuriFinishRecording?.(player);
  studioReceiver.captions(null);
  if(panel)setPanel(false);
  const v=document.createElement('video');
  const p=s.pending={c,scope:studioReceiver.rows(c.band),at:performance.now(),onResult,video:v};
  const label=row=>(row.band==='BS'?'BS ':'T ')+(row.number||row.sid);
  p.log={sid:c.sid,station:stationKey(c),key:p.at,open:p.at,live:true,
    route:s.playing?.live?label(s.playing)+' → '+label(c):label(c)};
  s.requests.push(p.log);
  v.muted=true;v.playsInline=true;v.style.opacity=0;
  $('stage').append(v);
  $('screen').classList.add('connectingLive');
  tell((c.recording?'Recording · ':'Connecting · ')+stationLabel(c)+'　'+name(c)+'<div>'+key('Escape','Cancel','Esc')+'</div>',0);
  const interrupted=message=>{
    if(s.pending===p)return fail(message);
    if(v!==player||s.pending)return;
    endLive();
    fail(message,c);
  };
  p.deadline=setTimeout(()=>interrupted('No live video received.'),55000);
  v.requestVideoFrameCallback((_,meta)=>{
    if(s.pending!==p)return;
    p.log.frame=performance.now();p.log.firstPTS=v.wave?.pts??meta.mediaTime;
    dispose(player);
    player=v;v.style.opacity=1;p.video=null;p.onResult=null;
    cancel();s.playing=c;s.broken=false;s.cc=false;
    channels=playScope=p.scope;if(!c.recording)rememberPresented(c);
    $('screen').classList.add('watchingLive');
    $('controls').replaceChildren();
    listBand=c.band;filter='live';$('search').value='';lastStation=null;
    mountTrack(channels,'live');sound.apply(v);
    render();if(desktop)controls();welcome();studioReceiver.command();
    onResult?.();
  });
  try{studioReceiver.stream(c,v,interrupted)}
  catch(err){interrupted(safe(err.message))}
}
function request(c,burst=false,initial=false,onResult,rows){
  if(c?.live)return beginLive(c,onResult);
  if(!receiverMode)return requestReplay(c,burst,initial,onResult,rows);
}
const {animate,springValue,nav,ROOT_FOCUS_KEY,icon}=fx;
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const mark='<img class="mark" src="assets/app-icon-256.png" alt=""><span class="word">Yuri <span>TV</span></span>';
$('identity').innerHTML=$('brand').innerHTML=mark;
const btn=(k,i,label,cls='')=>'<button class="icon '+cls+'" title="'+label+'" aria-label="'+label+'" data-key="'+k+'">'+icon(i)+'</button>';
// Viewer gain is independent of the system mixer and the recording input.
// Keep the level across launches, but always require a gesture to enable sound.
const sound=(()=>{
  const hud=$('volumeHUD'),vertical=$('tvVolume');
  let level=35,last=35,hideAt,repeatAt,hold,dragging=false;
  try{
    const saved=Number(localStorage.getItem('yuri-volume')??35);
    if(Number.isInteger(saved)&&saved>=0&&saved<=100)level=saved;
  }catch{}
  if(level)last=level;
  const speaker=()=>btn('m',s.muted?'VolumeX':'Volume2',s.muted?'Unmute · M':'Mute · M','speaker');
  const desktopControl=()=>'<div class="soundGroup">'+speaker()+
    '<input type="range" id="volume" min="0" max="100" value="'+level+'" step="1" aria-label="Volume" title="Volume · − / +">'+
    '<output for="volume">'+level+'</output></div>';
  const remoteControl=()=>'<div class="soundGroup remoteSound"><button class="icon" data-step="-1" title="Volume down · −" aria-label="Volume down">−</button>'+
    speaker()+'<button class="icon" data-step="1" title="Volume up · +" aria-label="Volume up">+</button></div>';
  hud.insertAdjacentHTML('beforeend',speaker());
  hud.lastElementChild.tabIndex=-1;
  function sync(){
    document.querySelectorAll('.soundGroup,#volumeHUD').forEach(box=>{
      box.classList.toggle('quiet',s.muted);
      box.style.setProperty('--gain',level+'%');
      const range=box.querySelector('input');
      if(range){
        range.value=level;
        range.setAttribute('aria-valuetext',(s.muted?'Muted, ':'')+level+' of 100');
        box.querySelector('output').textContent=level;
      }
      const b=box.querySelector('.speaker');
      if(b.dataset.mute!==String(s.muted)){
        b.dataset.mute=s.muted;
        b.innerHTML=icon(s.muted?'VolumeX':'Volume2');
        b.title=s.muted?'Unmute · M':'Mute · M';
        b.setAttribute('aria-label',b.title);
      }
    });
  }
  function apply(video){
    if(!video)return;
    video.volume=level/100;
    video.muted=s.muted;
  }
  function hide(){
    clearTimeout(hideAt);hud.hidden=true;
  }
  function fade(){
    clearTimeout(hideAt);
    if(!hud.hidden&&!dragging&&!hold)hideAt=setTimeout(hide,1750);
  }
  function show(){
    if(desktop&&$('home').hidden&&s.mode==='watch'&&!s.diag&&!s.bml&&!plannerOpen()&&$('volume')){
      hide();controls();return;
    }
    hud.hidden=false;fade();
  }
  function set(n,muted=false){
    level=clamp(Math.round(n),0,100);
    if(level)last=level;
    s.muted=muted||!level;
    try{localStorage.setItem('yuri-volume',level)}catch{}
    apply(player);apply($('savedVideo'));
    sync();show();
  }
  function toggle(){set(level||last,!s.muted)}
  function step(delta){set(level+delta)}
  function saved(video){
    apply(video);
    // Native recording controls and the remote address the same output.
    video.onvolumechange=()=>{
      if(!video.isConnected||video!==$('savedVideo'))return;
      const n=Math.round(video.volume*100);
      if(level!==n||s.muted!==video.muted)set(n,video.muted);
    };
  }
  // Listen before Home and modal navigation; never consume text, arrows or BML keys.
  addEventListener('keydown',e=>{
    if(!player||e.ctrlKey||e.metaKey||e.altKey||e.isComposing)return;
    const k=e.key.toLowerCase();
    if(!k.startsWith('audiovolume')&&e.target.closest('input:not([type=range]),textarea,[contenteditable=true]'))return;
    const delta=['+','=','audiovolumeup'].includes(k)?1:['-','−','audiovolumedown'].includes(k)?-1:0;
    if(!delta&&k!=='m'&&k!=='audiovolumemute')return;
    e.preventDefault();e.stopImmediatePropagation();
    if(delta)step(delta);else if(!e.repeat)toggle();
  },true);
  function release(){
    if(!hold&&!dragging)return;
    clearTimeout(repeatAt);hold=null;dragging=false;fade();
  }
  const screen=$('screen'),group='.soundGroup,#volumeHUD';
  screen.addEventListener('pointerdown',e=>{
    if(!e.isPrimary||e.button!==0||!e.target.closest(group))return;
    if(e.target.matches('input')){dragging=true;clearTimeout(hideAt);return}
    const b=e.target.closest('button[data-step]');
    if(!b)return;
    e.preventDefault();
    hold=b;b.setPointerCapture(e.pointerId);
    step(+b.dataset.step);
    const repeat=()=>{
      if(hold!==b||!b.isConnected||$('tools').hidden)return release();
      step(+b.dataset.step);repeatAt=setTimeout(repeat,64);
    };
    repeatAt=setTimeout(repeat,370);
  });
  for(const event of ['pointerup','pointercancel','lostpointercapture'])screen.addEventListener(event,release);
  addEventListener('blur',release);
  screen.addEventListener('input',e=>{
    if(e.target.matches('#volume,#tvVolume'))set(+e.target.value);
  });
  screen.addEventListener('click',e=>{
    if(!e.target.closest(group))return;
    e.stopImmediatePropagation();
    const b=e.target.closest('button');
    if(b?.classList.contains('speaker')){
      if(e.detail)b.blur();
      toggle();
    }
    else if(b?.dataset.step&&!e.detail)step(+b.dataset.step);
  });
  screen.addEventListener('wheel',e=>{
    if(!e.target.closest(group))return;
    e.stopPropagation();
    if(!e.ctrlKey&&e.deltaY){e.preventDefault();step(-Math.sign(e.deltaY))}
  },{passive:false});
  hud.addEventListener('pointermove',fade);
  hud.addEventListener('pointerleave',fade);
  vertical.onpointerup=()=>vertical.blur();
  sync();
  return {apply,hide,sync,toggle,saved,desktopControl,remoteControl,get holding(){return !!hold}};
})();
const colorsByStation=[
 ['#edf3fc','#939eb9','#bcceee'],['#fff8e7','#ffb563','#ff885e'],['#f1fbff','#86dfff','#4d85ef'],
 ['#faf6ff','#96a7ff','#9271ed'],['#f6ffff','#95eadf','#49abb2']
];
function art(c,i){
  const [base,mid,end]=colorsByStation[i%5];
  return '<span class="art theme'+i%5+'" style="--base:'+base+';--mid:'+mid+';--end:'+end+'">'+
   '<span class="fold"></span>'+
   '<span class="number">'+(remoteOf(c)||channelNumber(c))+'</span>'+ (c.logo?logo(c):'<strong>'+name(c)+'</strong>')+
   '<span class="play"></span></span>';
}
function cover(e){
  if(!e)return ['',''];
  const t=title(e);
  const parts=t.match(/^(.+?)[　 ]*([＃#].+)$/);
  return parts?[parts[1],parts[2]]:[t,''];
}
function hero(c){
  if(c.live)return '<div class="station">'+channelHeading(c)+replayAttributes(c)+'<span>Live TV　'+replayOf(c).slot+'</span></div><h1 lang="ja">'+safe(replayOf(c).title)+'</h1><div class="line">'+key('Enter',c===s.playing?'Back to playback':'Watch Live')+key('Escape','Cancel','Esc')+'</div>';
  const e=eventAt(c),clip=stationActions(c).clip;
  const heading=clip?replayOf(c).title:cover(e)[0]||name(c);
  return '<div class="station">'+channelHeading(c)+(clip?replayAttributes(c,true):badges(programme(e).attrs))+
    '<span>'+(clip?'Replay · '+(replayOf(c).slot?clipStamp(c):clipDay(c)):'Guide only · '+guideDay(c)+(e?' · '+time(e.start)+'–'+time(e.end):''))+'</span></div>'+
    '<h1 lang="ja" class="'+(heading.length>22?'long':'')+'">'+heading+'</h1>'+
    '<div class="line">'+key('Enter',clip?'Play Clip':'TV Guide')+
      (clip?key('e','TV Guide','E')+'<span class="next">'+guideDay(c)+'　<span lang="ja">'+(e?title(e):'No data')+'</span></span>':'')+
      key('ArrowUp','Groups','↑')+'</div>';
}
function tileCopy(c){
  if(c.live)return [safe(replayOf(c).title),stationLabel(c)+' · '+(replayOf(c).slot||'Live TV')];
  const e=eventAt(c);
  return stationActions(c).clip?[replayOf(c).title,'Replay · '+clipStamp(c).split(' · ')[0]]:
    [cover(e)[0]||name(c),'Guide only'+(e?' · '+time(e.start)+'–'+time(e.end):'')];
}
function enter(el,frames,duration=.25,delay=0){
  if(reduced.matches)return;
  return animate(el,frames,{duration,delay,ease:[.21,.72,.21,1]});
}
// Home and the channel picker share the same two responses. Focus is
// immediate; a longer translation follows it without delaying selection.
function axis(kind,paint){
  const value=springValue(0,kind==='lift'?{stiffness:335,damping:31}:{stiffness:260,damping:30});
  value.on('change',paint);paint(0);
  return (n,jump=false)=>{if(reduced.matches||jump)value.jump(n);else value.set(n)};
}
const track=$('track'), glide=axis('rail',x=>track.style.transform='translate3d('+x+'px,0,0)');
let previousCard=-1,previousHero='';
const lift=[],noop=()=>{};
nav.init({layoutAdapter:{addEventListeners:noop,removeEventListeners:noop}});
function mountTrack(rows=channels,group='all'){
  browseRows=rows;browseGroup=group;
  for(let i=0;i<lift.length;i++)nav.removeFocusable({focusKey:'bs'+i});
  lift.length=0;track.replaceChildren();glide(0,true);
  previousCard=-1;previousHero='';s.focus=s.left=0;
  presets=channels[0]?.live?Object.fromEntries(channels.filter(remoteOf).reverse().map(c=>[remoteOf(c),c.sid])):channels===bands.BS?bsPresets:Object.fromEntries(channels.map(c=>[c.key,c.sid]));
  rows.forEach((c,i)=>{
    const tile=document.createElement('button'),[heading,note]=tileCopy(c);
    tile.className='tile';tile.dataset.tile=i;tile.tabIndex=-1;
    tile.setAttribute('aria-label',stationLabel(c)+' '+c.name+' · '+heading+' · '+note);
    tile.innerHTML=art(c,i)+'<span class="tileTitle" lang="ja">'+heading+'</span>'+
      '<span class="tileNote">'+note+'</span>';
    track.append(tile);
    const face=tile.firstElementChild;
    lift[i]=axis('lift',n=>{
      face.style.transform='translateY('+(-8*n)+'px) scale('+(1+n*.045)+')';
      face.style.setProperty('--lit',n);
    });
    tile.onpointermove=ev=>{
      if(i!==s.focus||reduced.matches)return;
      const r=tile.getBoundingClientRect(),x=(ev.clientX-r.left)/r.width-.5,y=(ev.clientY-r.top)/r.height-.5;
      face.style.rotate=(-y)+' '+x+' 0 '+(Math.hypot(x,y)*7)+'deg';
      face.style.setProperty('--spot',(50+x*80)+'%');
    };
    tile.onpointerleave=()=>{face.style.rotate='none';face.style.removeProperty('--spot')};
    nav.addFocusable({focusKey:'bs'+i,node:tile,parentFocusKey:ROOT_FOCUS_KEY,focusable:true,
      onFocus:()=>{if(s.mode==='browse'&&!s.diag&&!s.bml&&s.focus!==i)moveFocus(i)},
      onUpdateFocus:noop,onUpdateHasFocusedChild:noop,onBlur:noop,onEnterPress:noop,onEnterRelease:noop,onArrowPress:()=>true,onArrowRelease:noop});
  });
}
mountTrack();
function browseTarget(){return browseRows[s.focus]}
function refreshTrackLabels(){
  browseRows.forEach((c,i)=>{
    if(stationActions(c).clip)return;
    const [heading,note]=tileCopy(c),card=track.children[i];
    card.querySelector('.tileTitle').innerHTML=heading;
    card.querySelector('.tileNote').innerHTML=note;
    card.setAttribute('aria-label',stationLabel(c)+' '+c.name+' · '+heading+' · '+note);
  });
}
const railGroups=$('railGroups');
const compactRail=matchMedia('(max-aspect-ratio: 6/5)');
const railLength=()=>compactRail.matches?3:5;
compactRail.addEventListener('change',()=>{
  if(s.mode!=='browse')return;
  s.left=clamp(s.focus-1,0,Math.max(0,browseRows.length-railLength()));
  previousCard=-1;render();
});
function showGroups(){
  const source=bandOf(browseTarget()),prev=libraryState.previous();
  const chip=(k,id,on,text)=>'<button data-'+k+'="'+id+'" aria-pressed="'+on+'" tabindex="-1">'+text+'</button>';
  if(browseTarget().live){
    railGroups.innerHTML='<div>'+Object.keys(bands).filter(k=>studioReceiver.rows(k).length).map(k=>chip('source',k,k===source,k)).join('')+'</div><div>'+key('w','Back to playback','W')+key('Home','Stop live TV')+'</div>';
    return;
  }
  railGroups.innerHTML='<div>'+Object.keys(bands).filter(k=>bands[k].length).map(k=>chip('source',k,k===source,k)).join('')+'</div>'+
    '<div>'+groupOptions(source).map(([id,,label])=>chip('group',id,id===browseGroup,label)).join('')+'</div>'+
    '<div>'+(prev?.clip||prev?.live?key('0','Previous · '+stationLabel(prev)):'')+key('w','Back to playback','W')+'</div>';
}
function focusTrack(){
  nav.setFocus('bs'+s.focus);
  track.children[s.focus]?.focus({preventScroll:true});
}
function changeRail(b){
  const c=browseTarget(),source=b.dataset.source||bandOf(c),group=b.dataset.group||'all';
  const rows=c.live?studioReceiver.rows(source):group==='all'?bands[source]:filterChannels(source,group);
  if(!rows.length)return;
  mountTrack(rows,group);
  revealRow(rows.includes(c)?c:lastOn[source]);
}
function revealRow(c){
  s.focus=Math.max(0,browseRows.indexOf(c));
  s.left=clamp(s.focus-1,0,Math.max(0,browseRows.length-railLength()));
  previousHero='';previousCard=-1;
  showGroups();render();focusTrack();
}
function browse(){
  sound.hide();
  if(browseRows!==channels)mountTrack();
  s.mode='browse';
  revealRow(s.playing);
  enter($('lower'),{y:[48,0],opacity:[0,1]},.31);
}
function railKey(k,dx){
  const chips=[...railGroups.querySelectorAll('button')],i=chips.indexOf(document.activeElement);
  if(i>=0){
    if(dx)chips[clamp(i+dx,0,chips.length-1)].focus({preventScroll:true});
    if(k==='Enter')chips[i].click();
    if(k==='ArrowDown'||k==='Escape')focusTrack();
    return;
  }
  if(dx)return step(dx);
  if(k==='ArrowUp')return railGroups.querySelector('[data-source][aria-pressed=true]').focus({preventScroll:true});
  if(k==='Enter')return selectStation(browseTarget(),browseRows);
  if(k==='Escape'){s.mode='watch';render()}
}
function updatePlayLabel(){
  const state=playbackLabel();
  const text=state+' · '+stationLabel(s.playing)+'　'+replayOf(s.playing).title;
  if($('source').textContent!==text)$('source').textContent=text;
  [...track.children].forEach((tile,i)=>{
    const c=browseRows[i],badge=tile.querySelector('.play');
    const state=c!==s.playing?'':player.ended?'End':player.paused?'Paused':'Playing';
    if(badge.dataset.state===state)return;
    badge.dataset.state=state;
    badge.innerHTML=state==='Playing'?wave:state;
    badge.hidden=!state;badge.title=state;
  });
}
function moveFocus(i){
  s.focus=i;
  s.left=clamp(s.left,i-railLength()+1,i);
  render();
}
function step(dx){
  const next=s.focus+dx;
  if(next<0||next>=browseRows.length)return nav.setFocus('bs'+wrap(next));
  return nav.navigateByDirection(dx>0?'right':'left');
}
function osd(){
  const browsing=s.mode==='browse',c=browsing?browseTarget():s.playing;
  $('osd').className=s.mode+(s.cc?' top':'');
  $('rail').hidden=railGroups.hidden=!browsing;
  if(!browsing)$('source').replaceChildren();
  const tag=stationKey(c)+s.mode;
  if(previousHero!==tag){
    const el=$('hero');
    el.innerHTML=browsing?hero(c):replayInfo(c);
    if(previousHero)uiMotion.arrive(el,9,true,350,.67);
    previousHero=tag;
  }
  if(!browsing)return;
  updatePlayLabel();
  glide(-350*s.left,previousCard<0||Math.abs(previousCard-s.focus)>5);
  if(previousCard!==s.focus){
    [...track.children].forEach((tile,i)=>{
      const active=i===s.focus;
      tile.classList.toggle('selected',active);
      tile.setAttribute('aria-pressed',active);
      tile.setAttribute('aria-hidden',i<s.left||i>=s.left+railLength());
      if(!active)tile.onpointerleave();
      lift[i](+active,previousCard<0);
    });
    previousCard=s.focus;
  }
}

// Guide navigation owns its cursor. The inset is the committed player.
// Use whole half-hour divisions, with room for two lines of Japanese.
const guideSpan=()=>30*clamp(Math.floor(innerWidth/200),2,8);
function guideStart(t,span){
  const day=receiverMode?Math.floor(Math.max(0,t)/1440)*1440:0;
  return clamp(Math.floor(t/30)*30-(span>=120?30:0),day,day+1440-span);
}
const guideRows=$('guideRows'),epg=$('guide');
const menuDrawer=$('guideDrawer');
const dayStrip=document.createElement('nav');
dayStrip.id='guideDates';
if(receiverMode){
  dayStrip.setAttribute('aria-label','Guide dates');
  dayStrip.innerHTML='<span class="updateScope"><button id="guideUpdate"></button><button id="guideAll" title="Update all saved terrestrial and BS channels">Update All</button></span><div></div>';
  epg.querySelector('.schedule').prepend(dayStrip);
}
const jstDay=()=>Math.floor((Date.now()+9*3600000)/86400000);
const dayLabel=(index,options)=>new Date((jstDay()+index)*86400000).toLocaleDateString(studioLanguage.locale,{timeZone:'UTC',...options});
function guideUpdateState(){
  const state=studioReceiver.state,b=$('guideUpdate');
  const running=state.phase==='collecting',ending=state.phase==='endingGuide';
  const idle=state.phase==='ready'&&state.available&&!s.playing;
  const all=$('guideAll'),watching=state.phase==='playing'&&s.playing?.live&&!!studioReceiver.owner;
  b.disabled=!idle&&!running&&!watching;
  all.hidden=running||ending||!state.dual||!bands.BS.length||!bands.Terrestrial.length;
  all.disabled=b.disabled;
  b.textContent=running?'Stop · '+(state.guideSource==='Terrestrial'?'T':'BS')+' '+(state.guideIndex+1)+'/'+state.guideTotal:
    ending?'Stopping…':all.hidden?'Update Guide':'Update';
  b.title=running?'Stop guide update · '+state.guideStation:'Update '+s.guide.band+' listings · 30–60 seconds per transport';
  b.setAttribute('aria-label',running||ending?b.textContent:'Update '+s.guide.band+' guide');
  if(running)guideHead.querySelector('.guideStamp span').textContent=state.guideStation;
  else guideHead.querySelector('.guideStamp span').textContent=dayLabel(Math.floor(s.guide.t/1440),{month:'short',day:'numeric'});
  b.classList.toggle('busy',running||ending);
}
async function updateListings(scope){
  if(studioReceiver.state.phase==='collecting')return studioReceiver.command('cancelListings');
  if(s.playing){
    const before=s.playing,screen=s.guide;
    const confirm=document.createElement('dialog');
    confirm.id='guideConfirm';
    confirm.setAttribute('aria-labelledby','updateTitle');
    confirm.innerHTML='<h2 id="updateTitle">Update '+(scope==='All'?'all channels':scope)+'?</h2>'+
      '<p>Live TV will stop while the receiver collects listings. Allow 30–60 seconds per frequency. You can stop the update at any time.</p>'+
      '<form method="dialog"><button value="cancel" autofocus>Cancel</button><button value="start">Stop TV &amp; Update</button></form>';
    document.body.append(confirm);
    confirm.onkeydown=e=>{
      e.stopPropagation();
      if(e.key==='ArrowRight'||e.key==='ArrowLeft')confirm.querySelectorAll('button')[+(e.key==='ArrowRight')].focus();
    };
    confirm.showModal();
    await new Promise(resolve=>confirm.onclose=resolve);
    confirm.remove();
    if(confirm.returnValue!=='start'||s.playing!==before||s.guide!==screen||s.pending)return;
    if(recorder.recording)return tell('Finish recording before updating the guide.');
    endLive();
    s.mode='guide';s.guide={...screen,from:'watch',sidebar:null,origin:{band:screen.band}};
    render();
    await studioReceiver.drained;
    if(studioReceiver.state.phase!=='ready'||s.mode!=='guide'||s.playing||s.pending)return;
  }
  return studioReceiver.command('listings',{band:scope});
}
function dateStrip(g){
  const day=Math.floor(g.t/1440),covered=new Set();
  for(const c of bands[g.band])for(const e of c.events){
    for(let d=Math.floor(e.start/1440);d<=Math.floor((e.end-1)/1440);d++)covered.add(d);
  }
  const list=dayStrip.lastElementChild;
  const count=covered.has(8)||day===8?9:8;
  const from=g.displayDay!=null&&g.displayDay!==day?uiMotion.origin(list):null;
  g.displayDay=day;
  if(list.dataset.day!==String(jstDay())||list.children.length!==count){
    list.dataset.day=jstDay();
    list.innerHTML=Array.from({length:count},(_,d)=>'<button data-day="'+d+'" aria-label="'+
      dayLabel(d,{weekday:'long',month:'long',day:'numeric'})+'">'+(d===0?'Today':dayLabel(d,{weekday:'short',day:'numeric'}).replace(/^(\d+) (\w+)$/,'$2 $1'))+'</button>').join('');
  }
  for(const [i,b] of [...list.children].entries()){
    b.setAttribute('aria-pressed',i===day);
    b.classList.toggle('hasListings',covered.has(i));
    b.title=covered.has(i)?'Listings received':'No listings received yet';
  }
  const b=list.children[day];
  uiMotion.glide(list,from);
  if(b&&list.scrollWidth>list.clientWidth&&document.activeElement?.parentNode!==list)list.scrollLeft=b.offsetLeft-(list.clientWidth-b.offsetWidth)/2;
  guideUpdateState();
}
function jumpDay(d){
  const g=s.guide;
  const previous=Math.floor(g.t/1440);
  d=clamp(d,0,dayStrip.lastElementChild.children.length-1);
  g.t=d*1440+(d===0?NOW:g.t%1440);
  // Partial EIT-other is common. If this service has nothing on that date,
  // reveal a received programme instead of an empty page. Browsing never tunes.
  const rows=bands[g.band],onDate=e=>e.start<(d+1)*1440&&e.end>d*1440;
  if(d&&!rows[g.row].events.some(onDate)){
    const match=rows.findIndex(c=>c.events.some(onDate));
    if(match>=0)g.row=match;
  }
  const events=rows[g.row].events.filter(onDate);
  if(d&&events.length&&!eventAt(rows[g.row],g.t))
    g.t=Math.max(d*1440,(events.find(e=>e.start>=g.t)||events.at(-1)).start);
  g.start=guideStart(g.t,g.span);
  guide();
  const direction=Math.sign(d-previous);
  if(direction){
    uiMotion.arrive(guideRows,24*direction,false,445,.58);
    uiMotion.arrive($('guideSummary'),15*direction,false,420,.57);
  }
}
function dateKey(e){
  if(!receiverMode||plannerOpen()||menuDrawer.open||e.target.matches('input,textarea'))return false;
  if(e.key==='['||e.key===']'||(e.shiftKey&&['ArrowLeft','ArrowRight'].includes(e.key))){
    e.preventDefault();
    jumpDay(Math.floor(s.guide.t/1440)+(['[','ArrowLeft'].includes(e.key)?-1:1));
    return true;
  }
  if(!dayStrip.contains(e.target))return false;
  if(['Enter',' '].includes(e.key))return true;
  if(!/^Arrow/.test(e.key))return false;
  e.preventDefault();
  const keys=[...dayStrip.querySelectorAll('button:enabled:not([hidden])')];
  if(e.key==='ArrowUp')guideHead.querySelector('[aria-pressed=true]').focus();
  else if(e.key==='ArrowDown')guideRows.querySelector('.pick').focus({preventScroll:true});
  else keys[clamp(keys.indexOf(e.target)+(e.key==='ArrowRight'?1:-1),0,keys.length-1)].focus();
  return true;
}
function plannerOpen(){return tuner.open}
function menuTrigger(id){
  const shortcut=id==='desktopMenu'?'\\':'B';
  return '<button class="menuTrigger" id="'+id+'" data-key="menu" aria-label="Main menu" title="Main menu ('+shortcut+')" aria-keyshortcuts="'+shortcut+'" aria-haspopup="dialog" aria-controls="guideDrawer" aria-expanded="'+(menuDrawer.open&&menuDrawer.dataset.trigger===id)+'">'+icon('PanelLeft')+'</button>';
}
$('tvMenuHost').innerHTML=menuTrigger('tvMenu');
const guidePrefs={preview:true,shortcuts:true,autoScroll:false};
for(const key of Object.keys(guidePrefs)){
  try{
    const saved=localStorage.getItem('yuri-guide-'+key);
    if(saved!==null)guidePrefs[key]=saved==='on';
  }catch{}
}
function toggleGuideView(key){
  guidePrefs[key]=!guidePrefs[key];
  try{localStorage.setItem('yuri-guide-'+key,guidePrefs[key]?'on':'off')}catch{tell('Guide preference not saved')}
  if(s.mode==='guide'){
    if(key==='autoScroll')scrollDescription();
    else guide();
  }
}
function chooseGuideSource(band){
  const g=s.guide;
  if(!bands[band]?.length)return;
  if(g.band===band)return guideRows.querySelector('.pick')?.focus({preventScroll:true});
  const heading=guideHead.querySelector('h2'),search=guideHead.querySelector('.programSearch');
  const titleWidth=heading.offsetWidth;
  g.positions[g.band]=g.row;
  g.band=band;
  g.row=clamp(g.positions[band]??bands[band].indexOf(lastOn[band]),0,bands[band].length-1);
  reframe([search],guide,300);
  // Unlike a background guide refresh, committing a source ends tab navigation.
  guideRows.querySelector('.pick')?.focus({preventScroll:true});
  // The ruler and playing inset stay fixed. Only the incoming copy and
  // listings follow the lens; the actual cursor is committed synchronously.
  const step=band==='BS'?1:-1;
  moveView($('guideSummary'),{opacity:[.35,1],translate:[step*.65+'em 0','0 0']},300);
  moveView(guideRows,{opacity:[.58,1]},260);
  const clip=Math.max(0,heading.offsetWidth-titleWidth);
  moveView(heading,{opacity:[.25,1],clipPath:['inset(0 '+clip+'px 0 0)','inset(0 0px 0 0)']},300);
}
const guideHead=epg.querySelector('.gridhead');
let selectGuideBand;
function mountGuideHead(band){
  const source=k=>bands[k].length?'<button data-gsource="'+k+'" aria-pressed="'+(k===band)+'">'+k+'</button>':'';
  const control=(key,glyph,text)=>'<button data-key="'+key+'" aria-label="'+text+'" title="'+text+' ('+key.toUpperCase()+')">'+icon(glyph)+'<span>'+text+'</span></button>';
  guideHead.innerHTML='<div>'+menuTrigger('guideMenu')+'<h2></h2>'+
    '<button data-key="/" class="programSearch" aria-label="Search Programs" title="Search Programs (/)">'+icon('Search')+'<span>Search Programs</span><kbd>/</kbd></button></div>'+
    '<nav aria-label="Guide navigation"><div id="guideBands" class="sourceSwitch" role="group" aria-label="Broadcast source">'+
    '<i class="lens" aria-hidden="true"></i>'+source('Terrestrial')+source('BS')+'</div>'+
    '<button data-key="p" aria-label="Planner" title="Planner (P)">'+icon('CalendarClock')+'</button></nav>'+
    '<div class="guideTools"><div class="guideStamp"><span></span><time></time></div>'+
    control('l','PictureInPicture2','Preview')+control('h','PanelLeft','Shortcuts')+
    '<button data-key="?" aria-label="Badge guide" title="Badge guide (?)">'+icon('CircleHelp')+'</button></div>';
  selectGuideBand=sourceLens($('guideBands'),chooseGuideSource);
}
function guideChrome(g,c){
  // Mount once: a row change, clock tick or resize must not destroy the
  // spring, restart a drag or toggle Planner as if it were a third source.
  if(!selectGuideBand||guideHead.dataset.sources!==Object.keys(bands).filter(k=>bands[k].length).join()){
    guideHead.dataset.sources=Object.keys(bands).filter(k=>bands[k].length).join();
    delete guideHead.dataset.band;
    mountGuideHead(g.band);
  }
  if(guideHead.dataset.band!==g.band){
    guideHead.dataset.band=g.band;
    selectGuideBand(g.band);
    guideHead.querySelector('h2').textContent=g.band+' Guide';
    guideHead.querySelector('.guideStamp span').textContent=receiverMode?'':guideDay(c)+' · Archive';
  }
  if(receiverMode)dateStrip(g);
  guideHead.querySelector('time').textContent=time(g.t)+' JST';
  guideHead.querySelector('[data-key=l]').setAttribute('aria-pressed',guidePrefs.preview);
  guideHead.querySelector('[data-key=h]').setAttribute('aria-pressed',guidePrefs.shortcuts);
  epg.classList.toggle('preview',guidePrefs.preview&&!!player);
  guideHead.querySelector('[data-key=l]').hidden=!player;
  epg.querySelector('footer').hidden=!guidePrefs.shortcuts;
}
function guideToolbarKey(e){
  const k=e.key,button=e.target.closest('#guide button');
  const inHead=button?.closest('.gridhead');
  if(!inHead)return false;
  if(k==='Enter'||k===' ')return true; // native button activation
  if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Escape'].includes(k))return false;
  e.preventDefault();
  let next=k==='ArrowDown'&&$('readSummary')||guideRows.querySelector('.pick');
  if(k==='ArrowLeft'||k==='ArrowRight'){
    const buttons=[...inHead.querySelectorAll('button')].filter(b=>b.offsetWidth);
    next=buttons[clamp(buttons.indexOf(button)+(k==='ArrowLeft'?-1:1),0,buttons.length-1)];
  }
  next.focus({preventScroll:true});return true;
}
function pageGuide(direction){
  const rows=guideRows.children;
  if(rows.length<2)return;
  const pitch=rows[1].offsetTop;
  const page=Math.max(1,Math.round(guideRows.clientHeight/pitch));
  guideRows.scrollTop+=direction*page*pitch;
  shiftGuide(0,direction*page);
}
function openGuide(target=s.mode==='browse'?browseTarget():listTarget(),t){
  if(!target||s.pending)return;
  if(receiverMode)NOW=jstMinute();
  t=Math.max(0,t??NOW);
  $('screen').style.cursor='';clearTimeout(hideTools);
  const band=bandOf(target),row=Math.max(0,bands[band].indexOf(target)),span=guideSpan();
  const sidebar=desktop&&panel?{band:listBand,filter,query:$('search').value,scroll:$('stations').scrollTop,
    channel:target,control:document.activeElement.dataset.filter}:null;
  s.guide={band,row,positions:{},day:jstDay(),t,span,start:guideStart(t,span),from:s.mode,sidebar};
  s.mode='guide';render();
  guideRows.scrollTop=guideRows.children[Math.max(0,row-1)].offsetTop;
}
function exitGuide(){
  const {from,origin,sidebar}=s.guide;
  s.mode=from;if(receiverMode)s.guide=null;render();
  if(origin)return front.open(origin);
  if(sidebar){
    listBand=sidebar.band;filter=sidebar.filter;$('search').value=sidebar.query;
    list();setPanel(true);
    const node=sidebar.control?$('filters').querySelector('[data-filter="'+sidebar.control+'"]'):
      [...$('stations').children].find(el=>el.dataset.station===stationKey(sidebar.channel));
    (node||$('search')).focus({preventScroll:true});
    $('stations').scrollTop=sidebar.scroll;
  }else if(from==='browse')focusTrack();
}
function backToWatch(){
  if(!s.playing&&s.mode==='guide')return exitGuide();
  if(!s.playing)return;
  dismiss();s.mode='watch';s.guide=null;
  if(s.playing&&!player.paused&&!s.pending&&!s.broken)rememberPresented(s.playing);
  if(panel)setPanel(false);
  render();
  if(desktop)controls();
  if(!desktop||s.playing?.live)welcome();
}
function shiftGuide(dx,dy){
  const g=s.guide,rows=bands[g.band];
  if(dy){
    const previous=g.row;
    g.row=clamp(previous+dy,0,rows.length-1);
    if(!dx){
      selectGuideRow(true);
      if(previous!==g.row)uiMotion.arrive($('guideSummary'),Math.sign(dy)*9,true,330,.72);
      return;
    }
  }
  const oldTime=g.t;
  if(dx){
    const c=rows[g.row],e=eventAt(c,g.t);
    const before=c.events.filter(ev=>ev.end<=(e?.start??g.t)).at(-1);
    const after=c.events.find(ev=>ev.start>g.t);
    const limit=receiverMode?dayStrip.lastElementChild.children.length*1440:1440;
    if(dx>0)g.t=Math.min(limit-1,e?.end??Math.min(g.t+30,after?.start??limit));
    else g.t=Math.max(0,e?(before?.end===e.start?before.start:e.start-1):Math.max(g.t-30,(before?.end??0)-1));
  }
  g.t=Math.max(0,g.t);
  if(g.t<g.start||g.t>=g.start+g.span)g.start=guideStart(g.t,g.span);
  render();
  if(dx&&oldTime!==g.t)uiMotion.arrive($('guideSummary'),Math.sign(dx)*12,false,330,.72);
}
function playbackLabel(){
  return s.broken?'Interrupted':player.ended?'Ended':player.paused?'Paused':'Playing';
}
function syncGuideStatus(){
  if(s.mode!=='guide'||!$('guideStatus'))return;
  const status=playbackLabel();
  $('guideStatus').textContent=status;
  $('guideNow').dataset.state=status;
}
// One reading surface, independent of the actions sheet. Keep the current
// program and the selected minute intact while changing the amount of text.
function descriptionMarkup(event,data,g){
  if(!event&&receiverMode)return '';
  if(!event)return '<p>No data at '+time(g.t)+' JST</p>';
  if(!data.text)return '';
  const expanded=g.reading===event;
  return '<p class="synopsis"><button id="readSummary" aria-expanded="'+expanded+'" aria-keyshortcuts="A" title="'+(expanded?'Collapse':'Read')+' description (A)">'+
    '<span class="summaryWindow"><span lang="ja" class="summaryCopy">'+safe(data.text)+'</span></span>'+icon('ChevronDown')+'</button></p>';
}
function scrollDescription(){
  const button=$('readSummary');
  if(!button)return;
  epg.classList.toggle('scrollText',guidePrefs.autoScroll&&!reduced.matches);
  const copy=button.querySelector('.summaryCopy');
  copy.getAnimations().forEach(a=>a.cancel());
  if(!guidePrefs.autoScroll||reduced.matches||button.ariaExpanded==='true')return;
  // Measure after layout. Uncut descriptions never move, even if enabled.
  const distance=copy.scrollWidth-copy.parentElement.clientWidth;
  if(distance<=1)return;
  const travel=distance/(parseFloat(getComputedStyle(copy).fontSize)*2.05);
  const total=3+travel+2.5+.65;
  const end='translateX(-'+distance+'px)';
  const motion=copy.animate([
    {offset:0,transform:'none',opacity:1},
    {offset:3/total,transform:'none',opacity:1},
    {offset:(3+travel)/total,transform:end,opacity:1},
    {offset:(total-.65)/total,transform:end,opacity:1},
    {offset:(total-.33)/total,transform:end,opacity:0},
    {offset:(total-.32)/total,transform:'none',opacity:0},
    {offset:1,transform:'none',opacity:1}
  ],{duration:total*1000,iterations:Infinity});
  if(menuDrawer.open||plannerOpen()||s.diag)motion.pause();
}
reduced.addEventListener('change',scrollDescription);
function revealGuideRow(row){
  const top=row.offsetTop,bottom=top+row.offsetHeight;
  if(top<guideRows.scrollTop)guideRows.scrollTop=top;
  else if(bottom>guideRows.scrollTop+guideRows.clientHeight)guideRows.scrollTop=bottom-guideRows.clientHeight;
}
function toggleDescription(){
  const button=$('readSummary'),g=s.guide;
  if(!button)return;
  const opening=button.ariaExpanded!=='true';
  const row=guideRows.children[g.row];
  g.reading=opening?eventAt(bands[g.band][g.row],g.t):null;
  button.setAttribute('aria-expanded',opening);
  button.title=opening?'Collapse description (A)':'Read description (A)';
  button.firstElementChild.scrollTop=0;
  scrollDescription();
  revealGuideRow(row);
  (opening?button:row.querySelector('.pick')).focus({preventScroll:true});
  if(opening)enter(button.firstElementChild,{opacity:[.6,1],y:[-4,0]},.28);
}
function descriptionKey(e){
  const button=$('readSummary');
  if(!button)return false;
  const reading=button.ariaExpanded==='true',focused=e.target===button;
  if(e.key.toLowerCase()==='a'||reading&&['Escape','Backspace'].includes(e.key)){
    e.preventDefault();if(!e.repeat)toggleDescription();return true;
  }
  if(!focused)return false;
  if(e.key==='Enter'||e.key===' '){if(e.repeat)e.preventDefault();return true}
  if(!reading&&['ArrowUp','ArrowDown','Escape','Backspace'].includes(e.key)){
    e.preventDefault();
    const dest=e.key==='ArrowUp'?epg.querySelector('[data-gsource][aria-pressed=true]'):guideRows.querySelector('.pick');
    dest.focus({preventScroll:true});return true;
  }
  if(reading&&['ArrowDown','ArrowUp','PageDown','PageUp'].includes(e.key)){
    e.preventDefault();
    const area=button.firstElementChild,delta=e.key.startsWith('Page')?area.clientHeight:parseFloat(getComputedStyle(area).lineHeight);
    area.scrollBy(0,e.key.endsWith('Up')?-delta:delta);
    return true;
  }
  return false;
}
// Native scrolling never replaces the scroller, seeks or changes the time.
function selectGuideRow(reveal,prior){
  const g=s.guide,c=bands[g.band][g.row],e=eventAt(c,g.t),data=programme(e);
  const row=guideRows.children[g.row],active=row.querySelector('[data-cursor]');
  if(g.reading!==e)g.reading=null;
  const previous=guideRows.querySelector('.pick');
  if(previous){
    prior??=previous.getBoundingClientRect();
    previous.classList.remove('pick');previous.tabIndex=-1;previous.removeAttribute('aria-current');
  }
  active.classList.add('pick');active.tabIndex=0;active.setAttribute('aria-current','true');
  const current=e&&e.start<=NOW&&NOW<e.end;
  const next=e&&c.events.find(v=>v.start>=e.end);
  const timing=current?'<div class="guideProgress">'+progress(e)+'<span>'+(e.end-NOW)+' min left</span></div>':'';
  const upcoming=next?'<div class="guideNext">Up next · '+time(next.start)+' <span lang="ja">'+title(next)+'</span></div>':'';
  $('guideSummary').innerHTML='<div class="station">'+(guidePrefs.preview?logo(c):'')+channelHeading(c)+(e?'<time>'+time(e.start)+' – '+time(e.end)+'</time>'+badges(e.video?[e.video,...data.attrs]:data.attrs)+
    '<button class="programOptions" data-key="o" aria-haspopup="dialog" aria-controls="tuner" aria-label="Program options" title="Program options (O)">'+icon('Ellipsis')+'</button>':'')+'</div>'+
    '<h1 '+(e?'lang="ja" ':'')+'class="'+(data.title.length>42?'dense':data.title.length>24?'long':'')+'">'+(e?safe(data.title):receiverMode?'No program information':'Program unavailable')+'</h1>'+descriptionMarkup(e,data,g)+(guidePrefs.preview?timing+upcoming:'');
  scrollDescription();
  const footer=epg.querySelector('footer');
  if(receiverMode)footer.innerHTML='<div class="group">'+key('Enter',e?'Details':c===s.playing?'Now Playing':'Watch Live')+(innerWidth>=1080?key('[','Previous day')+key(']','Next day')+key('Home','Now','Home'):'')+key('p','Planner','P')+key('Escape','Back','Esc')+'</div>'+
    (player?'<button id="backToWatch" data-key="w">'+icon('Tv')+'Back to playback <kbd>W</kbd></button>':'');
  else footer.innerHTML='<div class="group">'+(stationActions(c,e).details?key('Enter','Details')+key('o','Options','O'):'<span>No data</span>')+key('Home',time(NOW),'Home')+key('p','Planner','P')+key('Escape','Back','Esc')+
    '</div><button id="backToWatch" data-key="w">'+icon('Tv')+'Back to playback <kbd>W</kbd></button>';
  if(reveal)revealGuideRow(row);
  if(!s.diag&&!plannerOpen()&&!menuDrawer.open&&!dayStrip.contains(document.activeElement)&&!guideHead.contains(document.activeElement))active.focus({preventScroll:true});
  if(reveal&&prior?.width&&!s.diag){
    const here=active.getBoundingClientRect();
    const x=clamp(prior.x-here.x,-18,18),y=clamp(prior.y-here.y,-10,10);
    if(x||y)enter(active,{x:[x,0],y:[y,0],opacity:[.8,1]},.17);
  }
}
guideRows.addEventListener('scroll',()=>{
  if(s.mode!=='guide'||s.diag||s.bml||plannerOpen()||menuDrawer.open)return;
  const g=s.guide,row=guideRows.children[g.row];
  const top=guideRows.scrollTop,bottom=top+guideRows.clientHeight;
  const center=row.offsetTop+row.offsetHeight/2;
  if(center>=top&&center<=bottom)return;
  // When the old selection leaves view, keep Enter on a visible programme.
  const list=[...guideRows.children];
  g.row=center<top?list.findIndex(r=>r.offsetTop>=top):list.findLastIndex(r=>r.offsetTop+r.offsetHeight<=bottom);
  if(g.row<0)g.row=center<top?list.length-1:0;
  selectGuideRow(false);
});
function guide(){
  const prior=guideRows.querySelector('.slot.pick')?.getBoundingClientRect();
  const g=s.guide,rows=bands[g.band],c=rows[g.row];
  g.services=rows;
  if(receiverMode&&g.day!==jstDay()){
    g.t=Math.max(0,g.t+(g.day-jstDay())*1440);
    g.day=jstDay();
    g.start=guideStart(g.t,g.span);
  }
  if(g.span!==guideSpan()){g.span=guideSpan();g.start=guideStart(g.t,g.span)}
  guideChrome(g,c);
  const endAt=g.start+g.span;
  const ticks=$('guide').querySelector('.ticks');
  const timelineWidth=ticks.clientWidth;
  const slotFont=parseFloat(getComputedStyle(guideRows).fontSize);
  const slot=(row,start,end,item)=>{
    const a=Math.max(start,g.start),b=Math.min(end,endAt);
    if(a>=b)return '';
    const cursor=start<=g.t&&g.t<end;
    const size=(b-a)*100/g.span+'%';
    const pos='left:'+(a-g.start)*100/g.span+'%;width:'+(guidePrefs.preview?'max(3px,calc('+size+' - var(--space)))':size);
    const {title:text,attrs}=programme(item);
    const width=(b-a)/g.span*timelineWidth;
    const small=b-a<10||width<80;
    const period=guidePrefs.preview&&width>slotFont*6.6;
    // Allow for wide labels (Surround, Repeat) as well as CC and AD.
    const markWidth=attrs.reduce((w,id)=>w+slotFont*.59*(1+[...badgeText(id).label].reduce((n,ch)=>n+(ch.charCodeAt(0)>255?1:.71),0)),0);
    const marks=width>Math.max(98,slotFont*(period?8.3:5.6))+markWidth?badges(attrs):'';
    const current=item&&start<=NOW&&NOW<end;
    const phase=current?' current':end<=NOW?' past':'';
    const marker=tuner.marker(rows[row],item);
    const label=(stationLabel(rows[row])+' '+time(start)+' – '+time(end)+' '+(item?safe(text)+' '+attrs.map(id=>badgeText(id).help).join(' '):'No data')+(marker?' · Scheduled':'')).replaceAll('"','&quot;');
    return '<button tabindex="-1" '+(item?'aria-haspopup="dialog" ':'')+(cursor?'data-cursor ':'')+(small&&item?'title="'+label+'" ':'')+'aria-label="'+label+'" data-slot="'+row+':'+a+'" style="'+pos+'" class="slot'+
      (!item?' blank':'')+(small?' narrow':'')+phase+'">'+marker+(current&&guidePrefs.preview&&!small?progress(item):'')+(item?(small?'<b class="shortSlot'+(end-start>=10?' longer':'')+'">'+(end-start)+'m</b>':'<small>'+time(start)+(period?'–'+time(end):'')+marks+'</small><span lang="ja">'+safe(text)+'</span>'):'<span>No data</span>')+'</button>';
  };
  guideRows.innerHTML=rows.map((ch,row)=>{
    let cells='',cursor=g.start;
    for(const v of ch.events){
      if(v.end<=g.start||v.start>=endAt)continue;
      cells+=slot(row,cursor,v.start)+slot(row,v.start,v.end,v);
      cursor=v.end;
    }
    cells+=slot(row,cursor,endAt);
    return '<div class="channelrow"><button tabindex="-1" class="chname" data-slot="'+row+':'+g.t+'">'+logo(ch)+
      '<span class="stationLines"><b lang="ja">'+name(ch)+'</b><small class="'+(ch===s.playing?'accent':'')+'">'+stationLabel(ch)+(ch===s.playing?'　▶':'')+'</small></span></button><div class="cells">'+cells+'</div></div>';
  }).join('');
  const live=s.playing,clip=live&&replayOf(live);
  $('guideNow').hidden=!live;
  $('guideNow').innerHTML=!live?'':live.live?'<div>'+icon('Radio')+'<span id="guideStatus"></span><b>'+stationLabel(live)+'</b> · Live</div><strong lang="ja">'+safe(clip.title)+'</strong>':'<div>'+icon('Play')+'<span id="guideStatus"></span><b>'+stationLabel(live)+'</b> · Replay</div>'+
    '<strong lang="ja">'+safe(clip.title)+'</strong><small>'+clipStamp(live)+'</small>';
  const inRange=NOW>=g.start&&NOW<endAt;
  guideRows.toggleAttribute('data-now',inRange);
  $('guide').style.setProperty('--now',(NOW-g.start)*100/g.span+'%');
  const marker=inRange?'<i class="marker" style="left:var(--now)">'+time(NOW)+'</i>':'';
  epg.querySelector('.ruler small').textContent=rows.length+(rows.length===1?' Channel':' Channels');
  ticks.innerHTML=Array.from({length:g.span/30},(_,i)=>{
    const tick=g.start+i*30,distance=(NOW-tick)*timelineWidth/g.span;
    const covered=inRange&&distance>-slotFont*1.7&&distance<slotFont*4.4;
    return '<span'+(covered?' class="covered"':'')+'>'+time(tick)+'</span>';
  }).join('')+marker;
  syncGuideStatus();
  selectGuideRow(true,prior);
}
addEventListener('resize',()=>{if(s.mode==='guide'&&!s.bml)guide()});
let desktop=!['#tv','#living'].includes(location.hash),panel=false,filter='all',lastStation,hideTimer;
function route(atHome){
  const route=desktop?(atHome?'home':'desktop'):(atHome?'living':'tv');
  if(location.hash!=='#'+route)history.replaceState(null,'','#'+route);
}
function switchLayout(atHome){
  // The mode is changed only by T / the explicit mode actions. Home, the
  // guide, station filters, resizing and search must leave it unchanged.
  sound.hide();desktop=!desktop;
  lastStation=null;setLayout();route(atHome);
}
function setPanel(open){
  if(panel!==open&&desktop)controls();
  panel=open;
  $('screen').classList.toggle('collapsed',!panel);
  if(panel)closeUpcoming();
  const toggle=$('toolbar').querySelector('[data-key=b]');
  if(toggle)toggle.setAttribute('aria-expanded',panel);
  if(!open&&$('sidebar').contains(document.activeElement))toggle?.focus({preventScroll:true});
  if(open&&s.mode==='watch'&&$('home').hidden){
    const node=$('stations').querySelector('.current,button:focus')||$('stations').querySelector('button')||$('search');
    node.focus({preventScroll:true});
    if(node!==$('search'))node.scrollIntoView({block:'nearest'});
  }
}
function setLayout(){
  document.body.classList.toggle('desktop',desktop);
  document.body.classList.toggle('tv',!desktop);
  setPanel(desktop&&panel);
  document.title=desktop?'Yuri TV — Desktop':'Yuri TV';
  size();
}
setLayout();
$('brand').insertAdjacentHTML('beforeend',btn('b','PanelLeft','Hide sidebar · B','panelToggle'));
$('searchIcon').innerHTML=icon('Search');
$('sideFoot').innerHTML='<button data-key="settings">'+icon('Settings2')+'Settings</button><button data-key="i">'+icon('Signal')+'Diagnostics</button><button data-key="t" title="TV Mode · T">'+icon('Tv')+'TV Mode</button>';
let setPlayerBand;
function list(){
  const sources=Object.keys(bands).filter(k=>bands[k].length).join();
  if(!setPlayerBand||$('sideBands').dataset.sources!==sources){
    const nav=$('sideBands');nav.dataset.sources=sources;
    nav.innerHTML='<i class="lens" aria-hidden="true"></i>'+Object.keys(bands).filter(k=>bands[k].length).map(k=>'<button data-band="'+k+'" aria-pressed="'+(k===listBand)+'">'+k+'</button>').join('');
    setPlayerBand=sourceLens(nav,selectList);
  }
  setPlayerBand(listBand);
  const groups=groupOptions(listBand).filter(([id])=>!receiverMode||id!=='all');
  if(studioReceiver.rows(listBand).length)groups.unshift(['live','Tv','Live TV']);
  if(!groups.some(([id])=>id===filter))filter=receiverMode?'live':'all';
  const q=$('search').value.trim(),rows=filterChannels(listBand,filter,q,filter==='live'?studioReceiver.rows(listBand):bands[listBand]);
  $('filters').innerHTML=groups.map(([id,g,l])=>
   '<button data-filter="'+id+'" aria-pressed="'+(filter===id)+'">'+icon(g)+l+'</button>').join('');
  const prev=libraryState.previous();
  $('sideActions').innerHTML=(prev?.clip||prev?.live?key('0','Previous · '+stationLabel(prev)):'')+key('w','Back to playback','W');
  $('count').innerHTML=listBand+' Channels<span>'+rows.length+'</span>';
  $('stations').innerHTML=rows.map(c=>'<button data-station="'+safe(stationKey(c)).replaceAll('"','&quot;')+'" data-sid="'+c.sid+'" class="channel '+(s.playing===c?'current':'')+'">'+
    (logo(c)||'<b>'+stationCode(c)+'</b>')+'<span><strong lang="ja">'+name(c)+'</strong><small>'+stationLabel(c)+(c.live?' · Live TV':c.clip?' · Replay':' · Guide only')+'</small>'+
    (c.clip||c.live&&eventAt(c)?'<small lang="ja">'+safe(replayOf(c).title)+'</small>':'')+'</span>'+
    (s.playing===c?wave:isStarred(c)?icon('Star'):'')+'</button>').join('')||'<p>'+(q?'No matching channels':'Star a channel to save it here.')+'</p>';
}
$('search').oninput=list;
function sidebarKey(e){
  const k=e.key,el=e.target;
  if(el===$('search')){
    if(k==='ArrowDown')$('stations').querySelector('button')?.focus();
    else if(k==='Enter')$('stations').querySelector('button')?.click();
    else if(k==='Escape'){
      if(el.value){el.value='';list()}
      else setPanel(false);
    }else return;
    e.preventDefault();return;
  }
  if(k==='ArrowLeft'||k==='ArrowRight'){
    if(el.closest('#sideBands')){
      const next=k==='ArrowLeft'?'Terrestrial':'BS';
      if(bands[next].length&&listBand!==next){selectList(next);$('sideBands').querySelector('[aria-pressed=true]').focus()}
    }else if(el.closest('#stations')&&k==='ArrowRight')openGuide();
    else if(el.closest('#stations')||el.closest('#filters'))$('sideBands').querySelector('[aria-pressed=true]').focus();
  }else if(k==='ArrowDown'||k==='ArrowUp'){
    const nodes=[...$('sidebar').querySelectorAll('#brand button,#search,#sideBands [aria-pressed=true],#filters button,#stations button,#sideActions button,#sideFoot button')];
    const i=nodes.indexOf(el),step=k==='ArrowDown'?1:-1;
    nodes[clamp(i+step,0,nodes.length-1)]?.focus();
  }else if(!/^[1-9]$/.test(k))return;
  e.preventDefault();
}
function transport(){
  if(!player||!desktop)return;
  if(s.playing.live){
    if(!$('controls').querySelector('.liveDock'))$('controls').innerHTML='<div class="dock liveDock">'+
      btn('Home','Square',s.playing.recording?'Stop playback':'Stop live TV','primary')+
      (s.playing.recording?btn('[','SkipBack','Back 15 seconds · [')+'<strong>Recording</strong>'+btn(']','SkipForward','Forward 15 seconds · ]')+
        (s.playing.recording.tracks>1?btn('a','Volume2','Next audio track · A'):'')+btn('d','Radio','Data Broadcast · D'):
        btn('b','Grid2x2','Channels')+'<strong>Live</strong>')+sound.desktopControl()+btn('c','Captions','Captions · C')+btn('f','Maximize','Full screen · F')+'</div>';
    sound.sync();syncCaptions();return;
  }
  const primary=$('controls').querySelector('.primary');
  if(primary){
    const label=player.paused?'Play':'Pause';
    if(primary.title!==label){
      primary.title=label;primary.setAttribute('aria-label',label);primary.innerHTML=icon(label);
    }
    $('seek').nextElementSibling.textContent=clock(player.duration);
    $('controls').querySelector('[data-key=c]').classList.toggle('active',s.cc);
    sound.sync();tick();return;
  }
  $('controls').innerHTML='<div class="dock">'+btn('ArrowLeft','SkipBack','Previous in selection')+
    btn('space',player.paused?'Play':'Pause',player.paused?'Play':'Pause','primary')+btn('ArrowRight','SkipForward','Next in selection')+
    '<time id="elapsed"></time><input type="range" id="seek" min="0" max="1000" step="1" aria-label="Seek"><time>'+clock(player.duration)+'</time>'+
    sound.desktopControl()+btn('c','Captions','Caption preview · C',s.cc?'active':'')+
    btn('f','Maximize','Full screen · F')+'</div>';
  sound.sync();
  $('seek').oninput=e=>{player.currentTime=e.target.value*player.duration/1000;tick()};
  tick();
}
function clock(t){return Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0')}
function tick(){
  const seek=$('seek');if(!seek||!desktop||!player)return;
  $('elapsed').textContent=clock(player.currentTime);
  seek.value=player.currentTime*1000/player.duration;
  seek.style.setProperty('--p',seek.value/10+'%');
}
function controls(){
  if(!desktop)return;
  $('viewer').classList.add('show');
  clearTimeout(hideTimer);
  hideTimer=setTimeout(function idle(){
    if(!desktop||player?.paused||!$('home').hidden)return;
    if(panel||s.diag||s.bml||s.mode!=='watch'||plannerOpen()||menuDrawer.open||sound.holding||
       $('upNextList')?.hidden===false||$('controls').querySelector(':active,:focus-visible')){
      hideTimer=setTimeout(idle,900);return;
    }
    $('viewer').classList.remove('show');
  },2700);
}
function closeUpcoming(restore=false){
  const menu=$('upNextList');
  if(!menu||menu.hidden)return;
  menu.hidden=true;
  $('upNext').setAttribute('aria-expanded','false');
  if(restore)$('upNext').focus({preventScroll:true});
}
function toggleUpcoming(){
  const menu=$('upNextList');
  if(!menu.hidden)return closeUpcoming(true);
  menu.hidden=false;
  $('upNext').setAttribute('aria-expanded','true');
  menu.querySelector('button')?.focus({preventScroll:true});
}
// Keep the guide cursor and its date in the schedule, never under a replay
// as if that later/earlier program were the one on screen.
function nowPlaying(c){
  const clip=replayOf(c),on=eventAt(c);
  const lineup=[...(on?[on]:[]),...c.events.filter(v=>v.start>NOW).slice(0,3)];
  return '<div class="about"><h1 lang="ja">'+safe(clip.title)+'</h1>'+
    '<div class="airtime">'+(c.live?stationLabel(c)+' · Live'+(clip.slot?' · '+clip.slot:''):'Replay · '+(clip.slot||clipDay(c)))+replayAttributes(c,true)+'</div></div>'+
    (lineup.length?'<button id="upNext" aria-controls="upNextList" aria-expanded="false">'+icon('CalendarClock')+'Up Next</button>'+
      '<div class="coming" id="upNextList" hidden><button data-key="e">TV Guide'+(c.live?'':' · '+guideDay(c))+icon('ChevronRight')+'</button>'+
      lineup.map(v=>'<button data-time="'+v.start+'"><time>'+time(v.start)+'</time><span lang="ja">'+title(v)+'</span>'+badges(programme(v).attrs)+'</button>').join('')+'</div>':'');
}
const weatherTrigger=id=>'<button type="button" id="'+id+'" class="icon weatherCorner" data-key="weather" aria-label="Weather (W)" aria-keyshortcuts="W" title="Weather · W">'+weatherDesk.glyph+'</button>';
function pc(){
  if(!desktop||!s.playing)return;
  const c=s.playing,favorite=isStarred(c),preset=remoteOf(c);
  if(lastStation!==c){
    lastStation=c;list();
    $('stations').querySelector('.current')?.scrollIntoView({block:'nearest'});
    $('toolbar').innerHTML=menuTrigger('desktopMenu')+'<div>'+btn('b','Grid2x2','Show channels · B','panelToggle')+btn('Home','House','Home')+
      '<div class="deskStation">'+(preset?'<b aria-label="Remote key '+preset+'">'+preset+'</b>':'')+logo(c)+'<span lang="ja">'+name(c)+'</span><small>'+stationLabel(c)+'</small></div></div>'+
      '<div><button class="guideLink" data-key="e" aria-label="TV Guide">'+icon('CalendarDays')+'<span>TV Guide</span></button>'+
      btn('s','Star','Add favorite')+btn('v','CircleDot','Start or stop recording · V','recIcon')+
      btn('p','CalendarClock','Planner · P')+btn('d','Radio','Data broadcast · D')+(receiverMode?weatherTrigger('deskWeather'):'')+btn('Enter','Info','Program details')+btn('t','Tv','TV mode · T')+'</div>';
    $('toolbar').querySelector('[data-key=b]').setAttribute('aria-expanded',panel);
    $('meta').innerHTML=nowPlaying(c);
    player.ontimeupdate=tick;
    player.onpause=player.onplay=()=>{if(player===document.querySelector('#stage video')){transport();controls()}};
    controls();
  }
  const star=$('toolbar').querySelector('[data-key=s]');
  star.classList.toggle('starred',favorite);
  star.title=favorite?'Remove favorite':'Add favorite';
  star.setAttribute('aria-label',star.title);
  if(!$('seek')||!$('seek').matches(':active'))transport();
}
function toggleMode(){
  if(!$('home').hidden)return front.changeMode();
  if(s.mode==='guide'){switchLayout(false);s.guide.sidebar=null;render();return}
  if(s.mode!=='watch')s.mode='watch';
  $('screen').style.cursor='';clearTimeout(hideTools);
  // Both modes share the picture bounds; animate only the chrome.
  switchLayout(false);
  render();
  if(desktop)controls();
  if(!desktop||s.playing?.live)welcome(200);
}
function show(id,visible){
  const el=$(id);
  if(visible===!el.hidden)return;
  el.hidden=!visible;
}
function render(){
  const normal=!s.bml&&!s.diag;
  if(menuDrawer.open&&(!normal||s.broken||s.pending))front.closeMenu();
  $('caption').hidden=!(normal&&s.cc&&s.mode!=='guide');
  const os=!s.bml&&['browse','info'].includes(s.mode);
  if(os)osd();
  show('guide',!s.bml&&s.mode==='guide');
  if(s.mode==='guide'&&!s.bml)guide();
  if(s.bml)dataPage();else stationLayer.stop();
  if(!receiverMode)inspectPanel.sync();
  show('osd',os);show('bml',!!s.bml);
  if(s.bml&&!$('bml').contains(document.activeElement))($('wxQuery')||$('bml')).focus({preventScroll:true});
  $('canvas').classList.toggle('modal',!!s.bml||s.mode!=='watch');
  if(desktop&&normal&&s.mode==='watch')pc();
}
function selectStation(c,rows){
  if(!c)return;
  if(c.live)return studioReceiver.watch(c,request);
  return stationActions(c).clip?request(c,false,false,undefined,rows):openGuide(c);
}
function handle(k){
  dismiss();
  if(s.bml)return dataKey(k);
  if(s.diag)return inspectPanel.press(k);
  if($('upNextList')?.hidden===false){
    closeUpcoming(k==='Escape');
    if(k==='Escape')return;
  }
  if(k==='t'&&!s.pending&&!s.failed)return toggleMode();
  if(k==='f')return (document.fullscreenElement?document.exitFullscreen():$('screen').requestFullscreen()).catch(()=>tell('Full screen unavailable'));
  const dx=k==='ArrowRight'?1:k==='ArrowLeft'?-1:0;
  const dy=k==='ArrowDown'?1:k==='ArrowUp'?-1:0;
  if(s.failed&&s.retry?.c?.live&&['Escape','Enter'].includes(k)){
    const band=s.retry.c.band;
    cancel();front.open({band});
    if(k==='Enter')studioReceiver.panel('device',band);
    return;
  }
  if(k==='Enter'&&s.failed&&s.retry?.c)return request(s.retry.c,false,false,undefined,s.retry.rows);
  if(k==='Escape'&&(s.pending||s.failed)){
    const cancelLive=s.pending?.c.live?s.pending.c:null;
    cancel();
    if(cancelLive)return front.open({band:cancelLive.band});
    if(!s.playing||s.broken)request(s.playing||at(151,'BS')||channels.find(c=>c.clip));
    return;
  }
  if((!s.playing&&s.mode!=='guide')||s.broken||s.pending?.c.live)return;
  if(receiverMode){
    if(k==='r')return;
    if(k==='i')return liveDiagnostics.open();
    if(k==='d'&&!s.playing)return tell('Watch a channel to open Data Broadcast');
    if(k==='c'&&s.playing){
      s.cc=!s.cc;render();syncCaptions();
      const state=studioReceiver.captionState;
      return tell(!s.cc?'Captions off':state==='ready'?'Captions on':state==='unavailable'?'No caption track':'Waiting for captions',1500);
    }
    if(k==='c'||k==='w'&&!s.playing&&s.mode!=='guide')return;
    if(k==='s'&&s.mode==='watch'){toggleStar(s.playing);if(desktop){list();pc()}return}
  }
  if(s.pending&&!dx&&!presets[k])return;
  if(s.failed){if(!dx&&!presets[k])return;cancel()}
  tell('');
  if(desktop&&s.mode==='watch'&&k==='settings')return front.showMenu(true);
  if(['guide','watch'].includes(s.mode)&&(k==='menu'||k==='\\'||k==='b'&&(!desktop||s.mode==='guide')))return front.showMenu();
  if(k==='Home'&&s.mode==='watch'&&!s.pending)return front.open();
  if(k==='g'&&s.mode==='watch'&&!s.pending){
    const other=bandOf(s.playing)==='BS'?'Terrestrial':'BS';
    if(receiverMode||bands[other].length)return front.open({band:other});
    return tell(other+' archive unavailable');
  }
  if(s.playing?.live){
    if(s.playing.recording&&s.mode==='watch'&&['a','[',']'].includes(k)){
      const c=s.playing,item=c.recording;
      const elapsed=(c.offset||0)+player.currentTime;
      const offset=clamp(elapsed+(k==='['?-15:k===']'?15:0),0,Math.max(0,item.duration-1));
      const track=((c.track||0)+(k==='a'?1:0))%Math.max(1,item.tracks||1);
      endLive();return beginLive({...c,offset,track},()=>tell('Recording · '+clock(offset)+' · Audio '+(track+1)));
    }
    if(k==='weather'&&s.mode==='watch')return openBroadcast(true);
    if(k==='w'&&s.mode==='watch')return panel?backToWatch():openBroadcast(true);
    if(k==='space'){if(desktop)controls();return welcome()}
    if(s.mode==='watch'&&!s.pending&&!panel){
      if(dx){browse();return step(dx)}
      if(k==='Escape')return front.open();
      if(presets[k]){
        const next=channels.find(c=>c.sid===presets[k]);
        if(next){browse();revealRow(next)}
        return;
      }
    }
  }
  if(k==='r' && !s.pending){player.currentTime=0;player.play().catch(()=>fail('Replay failed'));render();return}
  if(k==='space'&&s.mode==='watch'){
    if(player.paused)player.play().catch(()=>fail('Playback failed'));else player.pause();
    controls();return;
  }
  if(desktop&&s.mode==='watch'&&(k==='b'||k==='Escape'&&panel))return setPanel(!panel);
  if(k==='s'&&desktop&&s.mode==='watch'){
    toggleStar(s.playing);
    list();pc();return
  }
  if(k==='m')return sound.toggle();
  if(k==='i'){s.diag=true;s.previous=s.fault;return render()}
  if(k==='d')return openBroadcast();
  if(k==='w'&&s.mode==='watch')return panel?backToWatch():openBroadcast(true);
  if(k==='/'){if(s.mode!=='guide')openGuide();if(s.mode==='guide')return tuner.key(k);return}
  if(['p','v','o'].includes(k))return tuner.key(k);
  if(k==='c'){s.cc=!s.cc;render();return tell(s.cc?'Caption preview':'Captions off',1000)}
  if(s.mode==='guide'){
    if(k==='?')return tuner.key(k);
    if(k==='l'||k==='h')return toggleGuideView(k==='l'?'preview':'shortcuts');
    if(receiverMode&&(k==='['||k===']'))return jumpDay(Math.floor(s.guide.t/1440)+(k==='['?-1:1));
    if(k==='g')return chooseGuideSource(s.guide.band==='BS'?'Terrestrial':'BS');
    if(receiverMode&&k==='ArrowUp'&&s.guide.row===0)return dayStrip.querySelector('[aria-pressed=true]').focus();
    if(k==='ArrowUp'&&s.guide.row===0)return epg.querySelector('[data-gsource][aria-pressed=true]').focus({preventScroll:true});
    if(dx||dy)return shiftGuide(dx,dy);
    if(k==='Home'){s.guide.t=NOW;s.guide.start=guideStart(NOW,s.guide.span);return render()}
    if(k==='Enter'){
      const c=bands[s.guide.band][s.guide.row];
      return receiverMode&&!eventAt(c,s.guide.t)?selectStation(c):tuner.key('o');
    }
    if(k==='w')return backToWatch();
    if(k==='Escape'||k==='e')return exitGuide();
    return;
  }
  if(k==='e')return openGuide();
  if(k==='w')return backToWatch();
  if(k==='0'){
    const prev=libraryState.previous();
    return prev?.clip||prev?.live?selectStation(prev):tell('No previous channel');
  }
  if(s.mode==='browse')return railKey(k,dx);
  if(k==='ArrowUp'&&s.mode==='watch'){if(desktop)controls();return welcome()}
  if(dx){
    const ring=s.pending?.scope||playScope;
    const n=ring.length,i=ring.indexOf(s.pending?.c||s.playing);
    if(n>1)return request(ring[(i+dx+n)%n],true,false,undefined,ring);
    return tell('Only one replay in this selection');
  }
  if(!s.playing.live&&presets[k])return selectStation(at(presets[k],bandOf(s.playing)));
  if(dy===1)return browse();
  if(k==='Enter')s.mode=s.mode==='info'?'watch':'info';
  if(k==='Escape')s.mode='watch';
  render();
}
addEventListener('keydown',e=>{
  if((!channels.length&&!receiverMode)||e.altKey||e.ctrlKey||e.metaKey)return;
  if(receiverMode&&e.repeat&&(e.key==='Enter'||e.key===' '&&!e.target.matches('input,textarea'))){e.preventDefault();return}
  if(s.diag&&['Tab','PageUp','PageDown','End'].includes(e.key)){e.preventDefault();return inspectPanel.press(e.shiftKey?'BackTab':e.key)}
  if(s.bml&&dataKeyboard(e))return;
  if(!s.diag&&!s.bml&&(s.failed||s.pending)&&(e.key==='Escape'||e.key==='Enter')){
    e.preventDefault();if(!e.repeat)handle(e.key);return;
  }
  if(e.target.matches('#tvVolume,#volume')&&!s.diag&&!s.bml&&s.mode==='watch'){
    if(e.key==='Escape'){e.target.blur();sound.hide();return}
    if(/^(Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/.test(e.key))return;
  }
  if(e.target.closest('.menuTrigger')&&['Enter',' '].includes(e.key))return;
  if(e.target.closest('.soundGroup button,#volumeHUD button')&&['Enter',' '].includes(e.key))return;
  if(s.mode==='guide'&&!s.diag&&!s.bml){
    if(dateKey(e)||descriptionKey(e)||guideToolbarKey(e))return;
    if(['l','L','h','H','?'].includes(e.key)){e.preventDefault();if(!e.repeat)handle(e.key.toLowerCase());return}
  }
  if(s.mode==='guide'&&!s.diag&&!s.bml&&['PageUp','PageDown'].includes(e.key)){
    e.preventDefault();return pageGuide(e.key==='PageUp'?-1:1);
  }
  if(s.mode==='guide'&&!s.diag&&!s.bml&&e.target.closest('#guide [data-key]')&&['Enter',' '].includes(e.key))return;
  if(desktop&&s.mode==='watch'&&panel&&!s.diag&&!s.bml){
    sidebarKey(e);
    if(e.target===$('search')||e.defaultPrevented)return;
  }
  if(desktop&&s.mode==='watch'&&!s.diag&&!s.bml&&e.target.closest('#sidebar,#toolbar,#meta,#controls')&&e.target.closest('button')){
    if(e.target.closest('#upNextList')&&['ArrowUp','ArrowDown'].includes(e.key)){
      e.preventDefault();
      const b=e.target.closest('button');
      (e.key==='ArrowDown'?b.nextElementSibling:b.previousElementSibling)?.focus();
      return;
    }
    if(e.key==='Enter'||e.key===' ')return;
  }
  if(!s.diag&&e.target.id==='seek'&&['ArrowLeft','ArrowRight'].includes(e.key))return;
  if(e.key===' '){e.preventDefault();return handle('space')}
  let k=e.key.length===1?e.key.toLowerCase():e.key;
  if(k==='Backspace')k='Escape';
  if(s.playing?.recording&&!s.bml&&s.mode==='watch'&&['a','[',']'].includes(k)){
    e.preventDefault();if(!e.repeat)handle(k);return;
  }
  if(k!=='/'&&k!=='\\'&&!/^(Arrow(Up|Down|Left|Right)|Enter|Escape|Home|F[1-4]|[0-9gecdimfxrtbspvow])$/.test(k))return;
  e.preventDefault();
  if(e.repeat&&(!k.startsWith('Arrow')||s.bml))return;
  handle(k);
});
// Pointer and keyboard share Yuri TV's Program Details sheet. Keep the
// minute when the cell is already selected, even if it spans several ticks.
function selectGuideCell(b){
  const g=s.guide,channels=bands[g.band];
  const [row,t]=b.dataset.slot.split(':').map(Number);
  const event=eventAt(channels[row],t);
  g.row=row;
  if(!event||event!==eventAt(channels[row],g.t))g.t=t;
  render();
  if(event&&b.classList.contains('slot'))handle('Enter');
}
guideRows.addEventListener('contextmenu',e=>{
  const cell=e.target.closest('.slot:not(.blank)');
  if(!cell||s.mode!=='guide'||s.diag||s.bml||plannerOpen())return;
  e.preventDefault();
  selectGuideCell(cell);
});
$('screen').addEventListener('click',e=>{
  if((!channels.length&&!receiverMode)||plannerOpen()||e.target.closest('#channelSetup'))return;
  if(s.pending?.c.live&&e.target.closest('button')?.dataset.key!=='Escape')return;
  if(s.diag)return handle('Escape');
  const b=e.target.closest('button');
  if(desktop&&s.mode==='watch'&&!s.bml&&e.target.closest('#content')){
    if(panel&&!b)return setPanel(false);
    if(b?.id==='upNext')return toggleUpcoming();
    if($('upNextList')?.hidden===false&&!e.target.closest('#upNextList')){
      closeUpcoming();
      if(!b)return;
    }
  }
  if(s.mode==='browse'&&b?.closest('#railGroups')&&!b.dataset.key)return changeRail(b);
  if(s.mode==='guide'&&!s.bml){
    if(receiverMode&&b?.dataset.day!==undefined){
      jumpDay(+b.dataset.day);guideRows.querySelector('.pick').focus({preventScroll:true});return;
    }
    if(receiverMode&&b?.id==='guideUpdate')return updateListings(s.guide.band);
    if(receiverMode&&b?.id==='guideAll')return updateListings('All');
    if(b?.dataset.slot){
      // The channel name acts as the tune action; the timeline only changes
      // the selection. Keyboard Enter and the Watch Live shortcut tune it.
      if(receiverMode&&b.classList.contains('chname'))return selectStation(bands[s.guide.band][Number(b.dataset.slot.split(':')[0])]);
      return selectGuideCell(b);
    }
    if(b?.id==='readSummary')return toggleDescription();
    if(b?.dataset.gsource)return chooseGuideSource(b.dataset.gsource);
    if(e.target.closest('#stage'))return backToWatch();
  }
  if(b?.dataset.key)return handle(b.dataset.key);
  if(s.pending||s.failed||!s.playing)return;
  if(s.bml)return;
  if(b?.dataset.band)return selectList(b.dataset.band);
  if(b?.dataset.filter){
    filter=b.dataset.filter;list();$('stations').scrollTop=0;
    ($('stations').querySelector('button')||$('filters').querySelector('[aria-pressed=true]')).focus();
    return;
  }
  if(b?.dataset.sid&&filter==='live'&&b.closest('#stations'))return selectStation(studioReceiver.rows(listBand).find(c=>stationKey(c)===b.dataset.station));
  if(b?.dataset.sid)return selectStation(stationByKey(b.dataset.station),filterChannels(listBand,filter,$('search').value));
  if(b?.dataset.time){closeUpcoming();openGuide(s.playing);s.guide.t=+b.dataset.time;return shiftGuide(0,0)}
  if(desktop&&s.mode==='watch'){
    if(e.target.closest('#viewer')&&!e.target.closest('#playback'))handle('space');
    return;
  }
  if(b?.hasAttribute('data-tile')){
    const i=Number(b.dataset.tile);
    return i===s.focus?selectStation(browseTarget(),browseRows):nav.setFocus('bs'+i);
  }
  if(s.mode!=='guide')handle(s.mode==='watch'?'ArrowDown':'Escape');
});
function revealTvControls(){
  if(desktop||plannerOpen()||menuDrawer.open||!$('home').hidden||window.liveDiagnostics?.opened||s.diag||s.bml)return;
  $('screen').style.cursor='';
  clearTimeout(hideTools);
  hideTools=setTimeout(function idle(){
    if(s.mode!=='watch'||s.diag||s.bml||plannerOpen()||menuDrawer.open)return;
    if(sound.holding||$('tvMenu').matches(':hover,:focus-visible')||$('tvWeather')?.matches(':hover,:focus-visible')||$('tools').matches(':focus-within')){hideTools=setTimeout(idle,800);return}
    $('tools').hidden=true;$('screen').style.cursor='none';
  },2400);
  if(s.mode!=='watch'||s.diag||s.bml||s.pending||s.failed||!player)return;
  if(!$('tools').hidden)return;
  $('tools').innerHTML='<div class="group">'+btn('Home','House','Home')+btn('ArrowDown','Grid2x2','Channels')+btn('e','CalendarDays','TV Guide')+sound.remoteControl()+btn('c','Captions','Captions')+btn('v','CircleDot','Record · V','recIcon')+btn('p','CalendarClock','Planner · P')+btn('d','Radio','Data')+btn('i','Settings2','Diagnostics')+btn('t','Monitor','Desktop')+btn('f','Maximize','Fullscreen')+'</div>';
  sound.sync();$('tools').hidden=false;
  if(receiverMode){
    if(!$('tvWeather'))$('tvMenuHost').insertAdjacentHTML('afterend',weatherTrigger('tvWeather'));
    syncCaptions();
  }
}
addEventListener('mousemove',e=>{
  if(plannerOpen()||menuDrawer.open||!$('home').hidden||window.liveDiagnostics?.opened||s.diag||e.target.closest('#volumeHUD'))return;
  if(desktop){if(s.mode==='watch'&&!s.bml)controls();return}
  revealTvControls();
});
const startAtHome=['#living','#home','#setup',''].includes(location.hash);
if(startAtHome&&channels.some(c=>c.clip))document.body.classList.add('preparing');
const saved=libraryState.last();
const first=saved?.clip?saved:at(151,'BS')||channels.find(c=>c.clip);
function boot(){
  if(receiverMode){
    document.documentElement.classList.add('receiverMode');
    front.open({band:libraryState.lastBand()});studioReceiver.start();return;
  }
  if(first)request(first,false,true,()=>studioReceiver.start());
else tell('No channels. Import a local catalog and reopen Yuri TV.',0)}

let wheelAt=-Infinity;
addEventListener('wheel',e=>{
  if(plannerOpen()||menuDrawer.open||!$("home").hidden||desktop&&s.mode==="watch")return;
  if(s.bml||s.diag||(!s.playing&&s.mode!=='guide')||s.pending||s.failed)return;
  if(s.mode==='guide'){
    // Let the browser handle touchpad inertia and scrollbar dragging.
    if(!e.ctrlKey&&!guideRows.contains(e.target)&&!e.target.closest('#readSummary[aria-expanded=true]'))guideRows.scrollBy(0,e.deltaY);
    return;
  }
  if(performance.now()-wheelAt<120)return;
  wheelAt=performance.now();
  const down=(e.deltaY||e.deltaX)>0;
  if(s.mode==='browse')handle(down?'ArrowRight':'ArrowLeft');
  else handle('ArrowDown');
});
