'use strict';
const tuner=(()=>{
  const root=$('tuner'), badge=$('recordBadge'),toast=$('dvrToast'), CLOCK=575;
  const legacyStorage='yuri-tv-timers-v1',storage=receiverMode?'yuri-tv-live-timers-v1':'yuri-tv-timers-v2';
  const labels={watch:'Watch reservation',record:'Scheduled recording',remind:'Reminder'};
  const symbols={watch:'Tv',record:'CircleDot',remind:'Bell'};
  const jobStates=new Set(['waiting','due','recording','switching','done','partial','missed','failed','unlinked']);
  const linkedStation=j=>j.station?stationByKey(j.station):undefined;
  const legacyStation=j=>Number.isInteger(j.sid)?at(j.sid):undefined;
  let model,view='',tab='plans',selected=0,detail,active,noticeId,returnFocus,clipURL,resume;
  let files=[],problem='',message='';
  let searchOrigin, eventOrigin;
  const plans=()=>model.jobs;
  const nativeDvr=!!document.querySelector('meta[name=studio-dvr]');
  const muxOf=c=>c&&[c.onid,c.tsid,c.if_hz].join(':');
  let nativeFiles=[],nativeActive=[],syncDvr=Promise.resolve();
  function dvr(op='list',job={},c){
    const run=async()=>{
      const data={op,...job};
      if(c)Object.assign(data,{manual:!!job.manual,band:c.band,route:[c.onid,c.tsid,c.sid,c.if_hz]});
      const r=await fetch('/api/dvr',{method:'POST',headers:{'Content-Type':'application/json','X-Yuri':'Studio'},
        body:JSON.stringify(data),signal:AbortSignal.timeout(6000)});
      const jobs=await r.json();
      if(!r.ok){
        if(op==='list'&&jobs.message&&problem!==jobs.message){problem=jobs.message;showToast(problem)}
        throw Error(jobs.message||'Unable to update recordings');
      }
      nativeFiles=jobs.filter(x=>x.bytes);
      const wasRecording=!!active;
      nativeActive=jobs.filter(x=>x.state==='recording');
      active=nativeActive[0]||null;
      if(wasRecording!==!!active)studioReceiver.command();
      badge.hidden=!active;
      if(active)badge.textContent='● REC　'+nativeActive.map(x=>x.channel).join(' · ');
      const previous=JSON.stringify(plans());
      const next=plans().filter(x=>!x.native&&!jobs.some(y=>y.id===x.id));
      next.push(...jobs.filter(x=>!x.manual||x.state==='failed'||x.state==='partial').map(x=>({...x,native:true})));
      model.jobs=next.sort((a,b)=>a.due-b.due);
      if(JSON.stringify(plans())!==previous){
        save();
        if(s.mode==='guide')guide();
        if(view==='planner')planner(tab);
        if(view==='job'&&byId(detail.id))jobView(byId(detail.id));
      }
      return jobs;
    };
    const request=syncDvr.then(run);
    syncDvr=request.catch(err=>{if(op!=='list')showToast(err.message)});
    return request;
  }
  function submit(j,c){
    return dvr('add',j,c).then(()=>{
      if(view==='event')close();
      showToast((j.manual?'Recording':'Scheduled')+' · '+stationLabel(c)+' · TS');
    },err=>showToast(err.message));
  }
  function stopRecording(id){
    if(!nativeDvr)return recorder.stop();
    return dvr('cancel',{id:id||active?.id}).then(()=>planner('files'),()=>{});
  }
  const jstDate=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  const airTime=e=>Date.parse(e.date+'T00:00:00+09:00')+((e.start%1440+1440)%1440)*60000;
  const listingId=(c,e)=>c.live?JSON.stringify([stationKey(c),airTime(e),e.id]):eventKey(c,e);
  const activeStation=c=>c&&s.playing?.live&&stationKey(c)===stationKey(s.playing)&&player&&!s.broken&&!s.pending;
  const clock=()=>Math.min(1439,Math.floor((Date.now()-model.origin)/60000)+CLOCK);
  const byId=id=>plans().find(j=>j.id===id);
  let storageReady=true,storageBlocked=false;
  const payload=raw=>{
    const value=JSON.parse(raw);
    if(!value||!Number.isFinite(value.origin)||!Array.isArray(value.jobs))throw Error('Invalid timer data');
    return value;
  };
  function readModel(value,legacy){
    if(receiverMode){
      const jobs=value.jobs.filter(j=>j&&typeof j.id==='string'&&/^[\-\w]+$/.test(j.id)&&
        j.live===true&&Object.hasOwn(labels,j.kind)&&jobStates.has(j.state)&&typeof j.title==='string'&&
        typeof j.station==='string'&&typeof j.archiveDate==='string'&&Number.isFinite(j.due)&&Number.isFinite(j.until)&&j.due<j.until);
      if(jobs.length!==value.jobs.length)throw Error('Invalid live reservations');
      return {...value,jobs};
    }
    const seen=new Set();
    const jobs=value.jobs.map((job,index)=>{
      const j=job&&typeof job==='object'?{...job}:{};
      const validId=typeof j.id==='string'&&/^[A-Za-z0-9_-]+$/.test(j.id)&&!seen.has(j.id);
      let recoverId='legacy-'+index;
      while(seen.has(recoverId))recoverId+='-recovered';
      const id=validId?j.id:recoverId;
      seen.add(id);
      const valid=validId&&Object.hasOwn(labels,j.kind)&&jobStates.has(j.state)&&
        typeof j.title==='string'&&Number.isInteger(j.start)&&Number.isInteger(j.end)&&j.start>=0&&j.start<j.end&&j.end<=1440;
      const station=legacy?legacyStation(j):linkedStation(j);
      // A numeric SID was the entire legacy channel identity. Do not use the
      // current band, nearest listing, or an array index to resolve a tie.
      const events=valid&&station&&station.sid===j.sid?station.events.filter(e=>legacy?
        j.start===e.start&&j.end===e.end&&j.title===e.title:
        eventKey(station,e)===j.event):[];
      if(valid&&j.state!=='unlinked'&&events.length===1){
        const e=events[0];
        return {...j,station:stationKey(station),event:eventKey(station,e),archiveDate:archiveDate(station,e)};
      }
      return {...j,id,title:typeof j.title==='string'?j.title:'Legacy reservation',
        priorState:j.priorState||j.state,state:'unlinked',
        error:'The stored channel or program could not be matched. This reservation will not run.'};
    });
    return {version:2,origin:value.origin,jobs};
  }
  function read(){
    const fresh={version:2,origin:Date.now(),jobs:[]};
    try{
      const current=localStorage.getItem(storage);
      if(current!==null)return readModel(payload(current),false);
      if(receiverMode)return fresh;
      const old=localStorage.getItem(legacyStorage);
      if(old===null)return fresh;
      const migrated=readModel(payload(old),true);
      try{localStorage.setItem(storage,JSON.stringify(migrated))}
      catch{
        storageReady=false;
        problem='Could not save migrated reservations. Existing timers are paused until storage is available.';
      }
      return migrated;
    }catch{
      storageBlocked=true;storageReady=false;
      problem='Saved reservations could not be read. The original data was kept.';
      return fresh;
    }
  }
  function save(){
    if(storageBlocked){showToast(problem);return false}
    try{
      localStorage.setItem(storage,JSON.stringify(model));storageReady=true;
      if(problem.includes('Existing timers are paused until storage is available.'))problem='';
      return true;
    }
    catch{showToast('Cannot save reservations. Check local storage.');return false}
  }
  addEventListener('storage',ev=>{
    if(ev.key!==storage||active||!ev.newValue)return;
    try{model=readModel(payload(ev.newValue),false)}
    catch{
      storageBlocked=true;storageReady=false;
      problem='Saved reservations could not be read. The original data was kept.';
      if(view==='planner')planner(tab);
      return;
    }
    storageReady=true;storageBlocked=false;syncTime();
    if(problem.startsWith('Saved reservations could not be read.'))problem='';
    if(view==='planner')planner(tab);
    if(s.mode==='guide')guide();
  });
  function reset(){
    const old=model;
    model={version:2,origin:Date.now(),jobs:plans().filter(j=>j.state==='unlinked')};
    if(!save())model=old;
    syncTime();
  }
  model=read();
  if(!model.jobs.length)model.origin=Date.now();
  function syncTime(){
    if(receiverMode)return;
    const t=clock();
    if(t===NOW)return;
    NOW=t;previousHero='';
    refreshTrackLabels();
    if(player&&!s.diag&&!s.bml)render();
  }
  function showToast(msg){
    toast.textContent=msg;toast.hidden=false;clearTimeout(noticeId);
    noticeId=setTimeout(()=>toast.hidden=true,3600);
  }
  function marker(c,e){
    if(!e)return '';
    const job=plans().find(j=>j.event===listingId(c,e)&&['waiting','due','recording'].includes(j.state));
    return job?'<i class="planned '+job.kind+'">'+icon(symbols[job.kind])+'</i>':'';
  }
  function chosen(){
    const c=s.mode==='guide'?bands[s.guide.band][s.guide.row]:s.mode==='browse'?browseTarget():s.playing;
    return {c,e:c&&eventAt(c,s.mode==='guide'?s.guide.t:NOW)};
  }
  const action=(id,glyph,label,extra='',cls='')=>'<button type="button" class="option '+cls+'" data-dvr="'+safe(id).replaceAll('"','&quot;')+'">'+icon(glyph)+'<span>'+label+(extra?'<small>'+extra+'</small>':'')+'</span></button>';
  const compact=(id,text)=>'<button class="pill" data-dvr="'+id+'">'+text+'</button>';
  const header=(text,small)=>'<div class="dvrHead"><div><h2>'+text+'</h2><p>'+small+'</p></div><button data-dvr="back" aria-label="Back">'+icon('X')+'</button></div>';
  const count=()=>plans().filter(j=>j.state==='waiting').length;
  function displayDate(iso){
    const [year,month,day]=iso.split('-');
    const name=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(month)-1];
    return name&&/^\d{4}$/.test(year)&&Number(day)>0&&Number(day)<=31?
      studioLanguage.code==='ja'?year+'年'+Number(month)+'月'+Number(day)+'日':name+' '+Number(day)+', '+year:'Archive date unknown';
  }
  const scheduleName=j=>{
    const c=linkedStation(j);
    const range=Number.isInteger(j.start)&&Number.isInteger(j.end)?time(j.start)+' – '+time(j.end)+' · ':'';
    const channel=c?stationLabel(c):j.live&&j.channel?safe(j.channel):'';
    return (channel?(j.archiveDate?displayDate(j.archiveDate)+' · ':'')+range+channel:'Unlinked reservation')+' · '+(labels[j.kind]||'Reservation');
  };
  const source=c=>stationLabel(c)+'　'+name(c);
  const badgeState=j=>({waiting:'Scheduled',due:'On now',missed:'Missed',done:'Complete',partial:'Partial recording',failed:'Failed',recording:'Recording',switching:'Switching',unlinked:'Needs review'})[j.state];
  const allBtns=()=>[...root.querySelectorAll('button:not(:disabled)')];
  const find=id=>allBtns().find(b=>b.dataset.dvr===id);
  function focus(b){
    if(!b)return;
    b.focus({preventScroll:true});
    const box=b.closest('.dvrList,.eventBody');
    if(box){
      const a=b.getBoundingClientRect(),z=box.getBoundingClientRect();
      if(a.top<z.top||a.bottom>z.bottom)b.scrollIntoView({block:'nearest',behavior:'instant'});
    }
    selected=allBtns().indexOf(b);
  }
  function display(html,target){
    if(menuDrawer.open)front.closeMenu();
    if($('homeTiming').open)$('homeTiming').close();
    const entering=root.hidden;
    root.classList.toggle('entering',entering);
    if(entering){
      root.inert=false;
      toast.hidden=true;
      dismiss();clearTimeout(hideTools);$('screen').style.cursor='';
      returnFocus=document.activeElement;
      root.hidden=false;
      for(const el of root.parentElement.children)if(el!==root&&!['recordBadge','dvrToast','volumeHUD'].includes(el.id)){
        el.dataset.wasInert=el.inert?'1':'0';el.inert=true;
      }
    }
    root.setAttribute('aria-label',({event:'Program Details',search:'Search Programs',genres:'Genre selection',badges:'Badge guide',alert:'Reminder'})[view]||'Planner');
    root.innerHTML='<div class="dvrSheet'+(view==='event'?' eventSheet':view==='search'?' searchSheet':view==='genres'?' searchSheet genreSheet':view==='badges'?' searchSheet badgeSheet':'')+'">'+html+'</div>';
    if(view!=='search')focus(find(target)||allBtns().find(b=>b.dataset.dvr!=='back')||allBtns()[0]);
    if(!entering)enter(root.firstElementChild,{opacity:[.45,1],y:[12,0]},.31);
  }
  function close(){
    if(clipURL)endPlayback();
    view='';root.inert=true;root.hidden=true;message='';
    searchOrigin=eventOrigin=null;
    const sheet=root.firstElementChild;
    const exit=root.getAnimations().find(a=>a.transitionProperty==='opacity');
    if(exit)exit.finished.then(()=>{if(root.hidden&&root.firstElementChild===sheet)sheet?.remove()},()=>{});
    else root.replaceChildren();
    for(const el of root.parentElement.querySelectorAll(':scope > [data-was-inert]')){
      el.inert=el.dataset.wasInert==='1';delete el.dataset.wasInert;
    }
    if(s.mode==='guide'){
      guide();
      $('guide').querySelector('.slot.pick')?.focus({preventScroll:true});
    }else if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});
  }
  // The key is stable across the guide, search and the floating menu.
  // Language affects only badge artwork, tooltips and spoken descriptions.
  function badgeGuide(){
    view='badges';
    const group=mediaBadges.groups[0];
    const languages=['en','ja'].map(lang=>'<button data-dvr="badgeLang:'+lang+'" aria-pressed="'+(lang===badgeLanguage)+'">'+(lang==='ja'?'Japanese':'English')+'</button>').join('');
    const tabs=mediaBadges.groups.map(g=>'<button data-dvr="badgeGroup:'+g+'" aria-pressed="'+(g===group)+'">'+(g==='Range'?'HDR':g)+'</button>').join('');
    display('<div class="searchHead"><h2>Badge Guide</h2><button type="button" class="searchClose" data-dvr="back" aria-label="Close badge guide">'+icon('X')+'</button></div>'+
      '<div class="badgeTabs" role="group" aria-label="Category">'+tabs+'</div>'+
      '<div class="badgeList" role="region" aria-live="polite"></div>'+
      '<div class="badgeFoot"><span>Badge language</span><div class="searchScopes" role="group" aria-label="Badge language">'+languages+'</div></div>',
      'badgeGroup:'+group);
    fillBadges(group);
  }
  function fillBadges(group){
    const list=root.querySelector('.badgeList');
    list.setAttribute('aria-label',group);
    list.innerHTML=mediaBadges.items.filter(item=>item.group===group).map(({id})=>
      '<div>'+badges([id])+'<span lang="'+badgeLanguage+'">'+badgeText(id).help+'</span></div>').join('');
    list.scrollTop=0;
  }
  function badgeChoice(op,value){
    const control=find(op+':'+value);
    const old=control.parentElement.querySelector('[aria-pressed=true]');
    const from=uiMotion.origin(control.parentElement,op==='badgeGroup'?'::after':'::before');
    const a=(old||control).getBoundingClientRect(),b=control.getBoundingClientRect();
    const dx=a.left+a.width/2-b.left-b.width/2,dy=a.bottom-b.bottom;
    for(const b of control.parentElement.children)b.setAttribute('aria-pressed',String(b===control));
    if(op==='badgeLang'){
      if(!setBadgeLanguage(value))showToast('Badge language applies to this window only.');
    }
    fillBadges(root.querySelector('.badgeTabs [aria-pressed=true]').dataset.dvr.split(':')[1]);
    if(!reduced.matches&&(dx||dy)){
      uiMotion.arrive(root.querySelector('.badgeList'),-Math.sign(dx||dy)*20,!!dy);
      uiMotion.glide(control.parentElement,from);
    }
    focus(control);
  }
  function badgeKey(k){
    const current=document.activeElement,tabs=root.querySelector('.badgeTabs'),list=root.querySelector('.badgeList');
    const section=tabs.querySelector('[aria-pressed=true]'),language=root.querySelector('.searchScopes [aria-pressed=true]');
    if(k==='?')return close();
    if(k==='PageDown'||k==='PageUp'){list.scrollTop+=(k==='PageDown'?1:-1)*list.clientHeight;return}
    if(k==='ArrowRight'||k==='ArrowLeft'){
      const options=current.closest('.searchScopes')?current.parentElement:tabs;
      const nodes=[...options.children],i=nodes.indexOf(current);
      nodes[(i+(k==='ArrowRight'?1:-1)+nodes.length)%nodes.length].click();
      return;
    }
    if(k==='ArrowDown'||k==='ArrowUp'){
      const down=k==='ArrowDown';
      if(current===find('back')||current.closest('.searchScopes'))return focus(section);
      if(down?list.scrollTop+list.clientHeight<list.scrollHeight-1:list.scrollTop>0)
        list.scrollTop+=(down?1:-1)*list.firstElementChild.offsetHeight;
      else focus(down?language:find('back'));
    }
  }
  const normalize=text=>text.normalize('NFKC').toLowerCase();
  let programs=[],genre='all',genreOrigin;
  const searchState=()=>({query:$('programQuery').value,scroll:root.querySelector('.dvrList').scrollTop,scope:searchScope(),genre});
  function openGenres(edit){
    genreOrigin=edit?null:searchState();
    const info=edit?programIndex.describe(detail.c,detail.e):null;
    view='genres';
    display(programUI.picker(programs,genre,info),'genre:'+(edit?(info.source==='local'?info.primary:'auto'):genre));
  }
  function chooseGenre(id){
    if(genreOrigin){
      const saved=genreOrigin;genreOrigin=null;
      search(id?{...saved,genre:id,scroll:0}:saved);
      return focus((id&&searchResults()[0])||find('genres'));
    }
    if(id&&!programIndex.correct(detail.c,detail.e,id)){
      root.querySelector('.genreHint').textContent='Unable to save to this browser. Your genre is unchanged.';
      return;
    }
    details(detail.c,detail.e,'correct');
  }
  function genreMove(k){
    const grid=root.querySelector('.genreChoices'),choices=[...grid.children],i=choices.indexOf(document.activeElement);
    const cols=getComputedStyle(grid).gridTemplateColumns.split(' ').length;
    const delta={ArrowLeft:-1,ArrowRight:1,ArrowDown:cols,ArrowUp:-cols}[k];
    if(i<0)return focus(grid.querySelector('[aria-pressed=true]'));
    if(choices[0].dataset.dvr==='genre:auto'){
      if(k==='ArrowDown'&&i===0)return focus(choices[1]);
      if(k==='ArrowUp'&&i>0&&i<=cols)return focus(choices[0]);
    }
    if(i+delta<0)return focus(find('back'));
    focus(choices[Math.min(choices.length-1,i+delta)]);
  }
  const searchScope=()=>root.querySelector('.searchScopes [aria-pressed=true]').dataset.dvr.split(':')[1];
  const searchResults=()=>[...root.querySelectorAll('.searchResult')];
  function paintSearch(){
    const input=$('programQuery'),box=root.querySelector('.dvrList'),scope=searchScope();
    const raw=input.value.trim(),words=raw?normalize(raw).split(/\s+/):[];
    root.querySelector('.searchClear').hidden=!input.value;
    root.querySelector('.searchAt').textContent='At '+time(NOW);
    const prompt=!words.length&&scope==='all'&&genre==='all',archive=receiverMode?jstDate():archiveDate(bands[s.guide.band][0]);
    const hits=prompt?[]:programs.flatMap(({c,e,date,index,marks,info,terms},i)=>{
      const inScope=scope==='all'||(scope==='at'?
        receiverMode?airTime(e)<=Date.now()&&Date.now()<airTime(e)+(e.end-e.start)*60000:
          date===archive&&e.start<=NOW&&NOW<e.end:receiverMode?airTime(e)>Date.now():date>archive||(date===archive&&e.start>NOW));
      return inScope&&(receiverMode||programUI.accept(info,genre))&&words.every(word=>index.includes(word)||terms.includes(word)||marks.some(id=>mediaBadges.terms(id).split(' ').includes(word)))?[{c,e,date,i}]:[];
    });
    box.innerHTML=hits.length?hits.map(({c,e,date,i})=>{
      const stamp=(date===archive?'':displayDate(date).split(',')[0]+' · ')+time(e.start)+'–'+time(e.end);
      const info=programs[i].info;
      return '<button type="button" data-dvr="match:'+i+'" class="searchResult">'+
        '<span class="searchLogo">'+(logo(c)||icon('Tv'))+(receiverMode?'':programUI.picture(info))+'</span><span class="searchText">'+
        '<strong lang="ja">'+title(e)+'</strong><small><b>'+stationLabel(c)+'</b><span lang="ja">'+name(c)+'</span>'+badges(programs[i].marks)+
        (receiverMode?'':'<span class="resultGenre">'+safe(info.categories.map(programUI.label).join(' / '))+(info.source==='rules'?' · Inferred':info.source==='local'?' · Edited':'')+'</span>')+'</small></span>'+
        '<span class="searchTime">'+stamp+'</span><span class="searchArrow">'+icon('ChevronRight')+'</span></button>';
    }).join(''):'<div class="searchEmpty">'+icon('Search')+'<h3>'+(prompt&&programs.length?'Find a program':programs.length?'No programs found':'No listings received')+'</h3><p>'+
      (!programs.length&&receiverMode?'Watch a live channel to receive its broadcast listings.':prompt?(receiverMode?'Search received listings by title, channel or badge.':'Choose a genre or search by title, topic, channel or badge.'):'Try a different search term or time filter.')+'</p></div>';
    box.scrollTop=0;
    root.querySelector('.searchCount').textContent=prompt?programs.length+(receiverMode?' received programs':' programs in this archive'):
      hits.length+' / '+programs.length+' programs';
  }
  function search(restore){
    const band=s.guide?.band||s.playing?.band||'BS';
    genre=restore?.genre||'all';
    programs=bands[band].flatMap((c,row)=>c.events.map(e=>{
      const info=receiverMode?null:programIndex.describe(c,e);
      return {c,e,row,info,date:archiveDate(c,e),marks:programme(e).attrs,
        terms:info?normalize(info.terms.join(' ')).split(/[\s／&]+/):[],
        index:normalize([stationCode(c),stationLabel(c),c.sid,c.name,e.title,e.text].join(' '))};
    })).sort((a,b)=>a.date.localeCompare(b.date)||a.e.start-b.e.start||a.c.sid-b.c.sid);
    view='search';
    const scope=restore?.scope||'all';
    display('<div class="searchHead"><div><span class="searchEyebrow">'+band+' Guide · '+(receiverMode?'Broadcast listings':guideDay(bands[band][0]))+' · JST</span>'+
      '<h2>Search Programs</h2></div><button type="button" class="searchClose" data-dvr="back" aria-label="Close program search">'+icon('X')+'</button></div>'+
      '<div class="guideSearchField">'+icon('Search')+'<input id="programQuery" type="text" autocomplete="off" enterkeyhint="search" spellcheck="false" aria-label="Search programs" placeholder="Title, topic, channel or badge">'+
      '<button type="button" data-dvr="clear-search" class="searchClear" aria-label="Clear search" hidden>'+icon('X')+'</button></div>'+
      '<div class="programFilters"><div class="searchScopes" role="group" aria-label="Program time filter">'+
      [['all','All'],['at','At '+time(NOW)],['upcoming','Upcoming']].map(([id,label])=>
        '<button type="button" data-dvr="scope:'+id+'"'+(id==='at'?' class="searchAt"':'')+' aria-pressed="'+(scope===id)+'">'+label+'</button>').join('')+'</div>'+
      (receiverMode?'':programUI.button(genre))+'</div><div class="searchCount" role="status"></div><div class="dvrList searchResults" role="region" aria-label="Program results"></div>'+
      '<div class="searchFoot"><span><kbd>↑</kbd> <kbd>↓</kbd> Browse</span><span><kbd>Enter</kbd> Details</span><span><kbd>Esc</kbd> Back</span></div>');
    const input=$('programQuery'),box=root.querySelector('.dvrList');
    input.oninput=e=>{if(!e.isComposing)paintSearch()};
    input.addEventListener('compositionend',paintSearch);
    if(restore)input.value=restore.query;
    paintSearch();
    if(restore){
      box.scrollTop=restore.scroll;
      const idx=programs.findIndex(p=>p.c===restore.c&&p.e===restore.e);
      const row=find('match:'+idx);
      if(row)return focus(row);
    }
    input.focus();
  }
  function searchKey(e){
    const k=e.key,input=$('programQuery'),target=e.target,results=searchResults();
    const first=results[0],scopes=[...root.querySelectorAll('.programFilters button')];
    const scope=scopes.indexOf(target),i=results.indexOf(target);
    const selectedScope=root.querySelector('.searchScopes [aria-pressed=true]');
    // Committing or cancelling an IME candidate must not move focus or open a listing.
    if(e.isComposing||e.keyCode===229)return;
    if(k==='Escape'||(k==='Backspace'&&target!==input)){e.preventDefault();return back()}
    if(k==='Tab'){
      e.preventDefault();
      const buttons=[root.querySelector('.searchClose'),input,...(input.value?[root.querySelector('.searchClear')]:[]),...scopes,...results];
      const next=buttons.indexOf(target)+(e.shiftKey?-1:1);
      return focus(buttons[(next+buttons.length)%buttons.length]);
    }
    if(target===input){
      if(k==='Enter'){e.preventDefault();if(!e.repeat)first?.click()}
      else if(k==='ArrowDown'){e.preventDefault();focus(first||selectedScope)}
      else if(k==='ArrowUp'){e.preventDefault();focus(find('genres')||find('back'))}
      return;
    }
    if(k==='/'){e.preventDefault();return input.focus()}
    if(k==='Enter'||k===' '){e.preventDefault();if(!e.repeat)target.closest('button')?.click();return}
    if(k==='ArrowUp'||k==='ArrowDown'){
      e.preventDefault();
      if(i>=0)return focus(results[i+(k==='ArrowUp'?-1:1)]||(k==='ArrowUp'?input:target));
      if(scope>=0)return focus(k==='ArrowUp'?input:first);
      return focus(k==='ArrowDown'?input:root.querySelector('.searchClose'));
    }
    if(k==='ArrowLeft'||k==='ArrowRight'){
      e.preventDefault();
      if(scope>=0)focus(scopes[(scope+(k==='ArrowLeft'?-1:1)+scopes.length)%scopes.length]);
      return;
    }
  }
  const clipAction=(c,cls='')=>action('watch:'+c.sid,'Play','Play channel clip','',cls);
  function details(c,e,target){
    if(!e)return showToast('No program information for this time.');
    if(c.live)return liveDetails(c,e,target);
    view='event';detail={c,e};
    const caps=stationActions(c,e),info=programIndex.describe(c,e);
    const existing=plans().find(j=>j.event===listingId(c,e)&&j.state==='waiting');
    const stamp=displayDate(archiveDate(c,e))+' · '+time(e.start)+' – '+time(e.end)+' JST';
    const timer=existing?action('cancel:'+existing.id,'X','Cancel '+labels[existing.kind].toLowerCase()):
      (caps.schedule?action('reserve:watch','Tv','Watch at '+time(e.start),'Switch to the local channel clip','watch')+
        action('reserve:record','CircleDot','Schedule recording','Save the local channel clip','red'):'')+
      (caps.remind?action('reserve:remind','Bell','Remind me','Show an alert without changing channels'):'');
    // One floating action list, as in the original Yuri TV menu. Identify the
    // actual clip on the play action, never as the title of the guide entry.
    const clip=caps.clip?action('watch:'+c.sid,'Play','Play channel clip',
      '<span lang="ja">'+safe(replayOf(c).title)+'</span><br>'+safe(clipStamp(c)))+
      (!caps.future&&e.end>NOW?action('now:'+c.sid,'CircleDot','Record now','Save the local channel clip','red'):''):'';
    const note=info.image?'Local excerpt from this program, not the full broadcast.':!caps.clip?'Guide only · No local channel clip.':
      caps.schedule?'Timers use the channel clip, not the listed program. Keep Yuri TV open.':'The channel clip is a separate recording.';
    display(header('Program Details',bandOf(c)+' Guide · <span class="eventStamp">'+stamp+'</span>')+
      '<div class="eventBody"><article class="eventListing">'+programUI.listing(c,e,info)+
      programUI.preview(info)+'<p lang="ja">'+safe(programme(e).text)+'</p>'+programUI.more(info)+'</article>'+
      '<div class="eventActions">'+timer+clip+action('plans','CalendarClock','Planner',count()+' scheduled')+'</div></div>'+
      '<div class="eventFoot">'+(message?'<p class="eventConflict" role="status">'+safe(message)+'</p>':'<p>'+note+'</p>')+
      compact('playback','Back to playback <kbd aria-hidden="true">W</kbd>')+'</div>',
      target||(existing?'cancel:'+existing.id:caps.schedule?'reserve:record':caps.remind?'reserve:remind':caps.clip?'watch:'+c.sid:'back'));
  }
  function broadcastDetails(e,attrs){
    const ja=studioLanguage.code==='ja',lines=[];
    const video={ '1080i':'1080i (1125i)','720p':'720p (750p)','480i':'480i (525i)' }[e.video]||e.video;
    const shape=['','4:3',ja?'16:9 パンベクトルあり':'16:9 · Pan vectors',ja?'16:9 パンベクトルなし':'16:9 · No pan vectors','>16:9'][e.shape];
    if(video)lines.push(ja?['映像',video.replace(' (','（').replace(')','）')+(shape?'、アスペクト比'+shape:'')]:
      ['Video',[video,shape].filter(Boolean).join(' · ')]);
    for(const a of e.audio||[]){
      const mode=ja?['','1/0モード（モノラル）','1/0＋1/0モード（二重音声）','2/0モード（ステレオ）','2/1モード','3/0モード','2/2モード','3/1モード','3/2モード','5.1ch'][a.mode]:
        ['','1/0 Mono','Dual mono','2/0 Stereo','2/1','3/0','2/2','3/1','3/2','5.1'][a.mode];
      lines.push([ja?'音声':'Audio',[mode,a.codec===15?'AAC':'',a.rate&&a.rate+' kHz',a.main?(ja?'主音声':'Main'):''].filter(Boolean).join(ja?'、':' · ')]);
    }
    if(attrs.includes('字'))lines.push([ja?'字幕':'Captions',ja?'あり':'Available']);
    return !lines.length?'':'<section class="avFacts"><h3>'+(ja?'映像・音声':'Video & Audio')+'</h3>'+lines.map(([label,value])=>'<div><b>'+label+'</b>'+safe(value)+'</div>').join('')+'</section>';
  }
  function liveDetails(c,e,target){
    view='event';detail={c,e};
    const data=programme(e), future=airTime(e)>Date.now();
    const active=activeStation(c), key=listingId(c,e), existing=plans().find(j=>j.event===key&&j.state==='waiting');
    const range=displayDate(e.date)+' · '+time(e.start)+' – '+time(e.end)+' JST';
    const timer=existing?action('cancel:'+existing.id,'X','Cancel '+labels[existing.kind].toLowerCase()):
      future?action('reserve:watch','Tv','Watch at '+time(e.start),'Switch to '+name(c)+' at start time','watch')+
      ((nativeDvr||recorder.canCapture())?action('reserve:record','CircleDot','Schedule recording','Record in background · Original TS','red'):'')+
      action('reserve:remind','Bell','Remind me','Show an alert without changing channels'):'';
    const on=airTime(e)<=Date.now()&&Date.now()<airTime(e)+(e.end-e.start)*60000;
    const live=on?action('watch:'+c.sid,'Play',active?'Back to playback':'Watch Live',stationLabel(c))+
      (active&&(nativeDvr||recorder.canCapture())?action('now:'+c.sid,'CircleDot','Record now','Save this channel · Original TS','red'):''):'';
    display(header('Program Details',bandOf(c)+' Guide · <span class="eventStamp">'+range+'</span>')+
      '<div class="eventBody"><article class="eventListing"><div class="station">'+channelHeading(c)+badges(data.attrs)+'</div>'+
      '<h1 lang="ja">'+safe(data.title)+'</h1>'+(data.text?'<p lang="ja">'+safe(data.text)+'</p>':'')+broadcastDetails(e,data.attrs)+'</article>'+
      '<div class="eventActions">'+timer+live+action('plans','CalendarClock','Planner',count()+' scheduled')+'</div></div>'+
      '<div class="eventFoot">'+(message?'<p class="eventConflict" role="status">'+safe(message)+'</p>':
        '<p>'+(future?'Recording runs in the background. Keep the PC awake.':'Received from this broadcast')+'</p>')+
      (player?compact('playback','Back to playback <kbd aria-hidden="true">W</kbd>'):'')+'</div>',
      target||(existing?'cancel:'+existing.id:future?'reserve:watch':on?'watch:'+c.sid:'plans'));
  }
  function reserveLive(c,e,kind){
    const due=airTime(e),until=due+(e.end-e.start)*60000;
    if(!Object.hasOwn(labels,kind)||!Number.isFinite(until)||due<=Date.now()||due>=until)return liveDetails(c,e);
    const event=listingId(c,e);
    if(plans().some(j=>j.event===event&&j.state==='waiting'))return liveDetails(c,e);
    const conflict=kind!=='remind'&&plans().find(j=>j.kind!=='remind'&&['waiting','due','switching','recording'].includes(j.state)&&j.due<until&&due<j.until&&!(nativeDvr&&kind==='record'&&j.kind==='record'&&muxOf(j.row||linkedStation(j))===muxOf(c)));
    if(conflict){
      message='Overlaps '+conflict.title+'. Cancel it in Planner or choose Remind me.';
      return liveDetails(c,e,'reserve:remind');
    }
    const job={id:crypto.randomUUID(),sid:c.sid,station:stationKey(c),event,archiveDate:e.date,
      title:e.title,channel:stationLabel(c)+' · '+c.name,start:e.start,end:e.end,due,until,kind,state:'waiting',live:true};
    if(nativeDvr&&kind==='record')return submit(job,c);
    plans().push(job);plans().sort((a,b)=>a.due-b.due);
    if(!save()){model.jobs=model.jobs.filter(x=>x!==job);return}
    close();showToast(labels[kind]+' · '+stationLabel(c)+' · '+time(e.start)+' JST');
  }
  function reserve(kind){
    const {c,e}=detail;
    if(c.live)return reserveLive(c,e,kind);
    const caps=stationActions(c,e);
    if(!(kind==='remind'?caps.remind:caps.schedule))return details(c,e);
    const event=eventKey(c,e);
    if(plans().some(j=>j.event===event&&j.state==='waiting'))return details(c,e);
    const conflict=plans().find(j=>j.kind!=='remind'&&['waiting','due','switching','recording'].includes(j.state)&&j.start<e.end&&e.start<j.end);
    if(conflict&&kind!=='remind'){
      message='Timer conflict · '+stationLabel(linkedStation(conflict))+'　'+time(conflict.start)+' – '+time(conflict.end)+'. Cancel it in Planner or set a reminder.';
      return details(c,e,'reserve:remind');
    }
    const job={id:crypto.randomUUID(),slot:c.sid+'-'+e.start,sid:c.sid,station:stationKey(c),event,archiveDate:archiveDate(c,e),
      title:e.title,start:e.start,end:e.end,kind,state:'waiting'};
    plans().push(job);plans().sort((a,b)=>a.start-b.start);
    if(!save()){model.jobs=model.jobs.filter(x=>x!==job);return}
    message='';close();showToast(labels[kind]+' · '+stationLabel(c)+' · '+time(e.start)+'　　P  Planner');
  }
  function planner(which='plans',target){
    if(clipURL)endPlayback();
    const bar=view==='planner'&&root.querySelector('.planTabs');
    const switching=bar&&which!==tab;
    const from=switching?uiMotion.origin(bar):null;
    view='planner';tab=which;
    const waiting=plans().filter(j=>j.state==='waiting'),next=waiting[0];
    const tabs='<div class="planTabs">'+['plans','files'].map((k,i)=>'<button data-dvr="'+k+'" aria-pressed="'+(tab===k)+'">'+(i?'Recordings':'Schedule')+'</button>').join('')+'</div>';
    let body='';
    if(nativeDvr)for(const j of nativeActive)body+=action('stop:'+j.id,'Square','Stop recording · '+safe(j.channel),'Original TS','red');
    else if(active)body+=action('stop','Square','Stop recording　·　'+safe(active.channel||stationLabel(linkedStation(active))),'The clip will be saved to Recordings.','red');
    if(which==='plans'){
      if(next&&!receiverMode)body+=action('jump','FastForward','Jump to '+time(next.start),'Advance the archive clock to the next timer.','advance');
      body+=plans().map(j=>action('job:'+j.id,symbols[j.kind]||'CircleHelp',title(j),scheduleName(j)+'　·　'+badgeState(j),j.kind==='record'?'red':'')).join('');
      if(!plans().length&&!active)body+='<div class="noPlans">'+icon('CalendarClock')+'<h3>No reservations</h3><p>Select a future program in TV Guide to watch, record or set a reminder.</p></div>';
    }else{
      body+=files.map(x=>action('file:'+x.id,'CirclePlay',recordingSource(x)+'　·　'+recordingLength(x,1),
        (x.slot?'Timer':'Manual')+' · '+(x.live?'Live broadcast · ':linkedStation(x)?clipDay(linkedStation(x))+' replay · ':'')+
        (Number.isFinite(x.created)?new Date(x.created).toLocaleString(studioLanguage.code==='ja'?'ja-JP':'en-GB')+' · ':'')+recordingSize(x))).join('');
      if(!files.length&&!active)body+='<div class="noPlans">'+icon('Video')+'<h3>No saved recordings</h3><p>'+(receiverMode?'Press V while watching to record live TV.':'Press V while watching to record the local replay.')+'</p></div>';
    }
    const extra=!receiverMode&&which==='plans'&&plans().some(j=>j.state!=='unlinked')&&!waiting.length&&!active?compact('clear','Clear history & reset clock'):'';
    const clock=(receiverMode?'':'Archive clock ')+time(NOW)+' JST';
    const foot='<span>'+(problem||(receiverMode?'Keep the PC awake and the receiver available.':'Keep the app open. Recording ends with the local sample.'))+'</span>'+extra+compact('guide','TV Guide');
    const initial=target||(active?'stop':which==='plans'?(next?'job:'+next.id:plans().length?'job:'+plans()[0].id:'guide'):files.length?'file:'+files[0].id:'files');
    if(bar){
      // A tab change is not a new dialog. Keep the frame, header and buttons
      // stationary; asynchronous recorder updates are not navigation either.
      const list=root.querySelector('.dvrList');
      const prior=!switching&&!target&&document.activeElement?.dataset.dvr;
      for(const b of bar.children)b.setAttribute('aria-pressed',b.dataset.dvr===which);
      root.querySelector('.dvrHead p').textContent=clock;
      list.innerHTML=body;
      root.querySelector('.planFoot').innerHTML=foot;
      if(switching)list.scrollTop=0;
      focus(find(prior)||find(initial)||find(which));
      if(switching){
        uiMotion.glide(bar,from);
        uiMotion.arrive(list,which==='files'?26:-26,false,460,.42);
      }
    }else display(header('Planner',clock)+tabs+'<div class="dvrList">'+body+'</div><div class="planFoot">'+foot+'</div>',initial);
    if(which==='files')refreshFiles();
  }
  async function refreshFiles(){
    try{
      const saved=[...nativeFiles,...await recorder.all(byId)].sort((a,b)=>b.created-a.created);
      const fingerprint=list=>list.map(v=>v.id+':'+(v.station||'')).join();
      const changed=fingerprint(saved)!==fingerprint(files);
      files=saved;
      if(changed&&view==='planner'&&tab==='files')planner('files');
    }catch{problem='Local recording storage unavailable.';if(view==='planner')root.querySelector('.planFoot span').textContent=problem}
  }
  function jobView(j){
    if(!j)return planner();
    view='job';detail=j;
    const c=linkedStation(j);
    display(header(badgeState(j),scheduleName(j))+'<h1 lang="ja">'+title(j)+'</h1>'+badges(programme(j).attrs)+
      (j.error?'<p>'+safe(j.error)+'</p>':'')+'<div class="jobOptions">'+
      (j.state==='waiting'||j.state==='unlinked'?action('cancel:'+j.id,'X',j.state==='unlinked'?'Remove unlinked reservation':'Cancel reservation'):j.state==='recording'?
       action('stop','Square','Stop recording'):j.kind==='record'&&['done','partial'].includes(j.state)?
       action('files','ListVideo','Open recordings'):j.state==='due'&&c?.clip?clipAction(c):'')+
      action('plans','CalendarClock','Back to schedule')+'</div>','plans');
  }
  const recordingSource=item=>{
    const c=linkedStation(item);
    return c?source(c):item.live&&item.channel?safe(item.channel):'Unlinked recording';
  };
  const recordingLength=(item,digits)=>Number.isFinite(item.duration)?item.duration.toFixed(digits)+' s':'Duration unknown';
  const recordingSize=item=>recorder.playable(item)?((item.bytes||item.file.size)/1e6).toFixed(2)+' MB':'Media unavailable';
  function fileView(item){
    if(!item)return planner('files');
    view='file';detail=item;
    const c=linkedStation(item);
    display(header('Recording',recordingSource(item)+(item.live?'　·　Live broadcast':c?'　·　'+clipDay(c)+' replay':''))+
      '<div class="fileCard">'+(c&&!c.live?'<img src="media/'+c.sid+'.jpg" alt="">':'')+'<div><h3>'+(item.live&&item.title?safe(item.title)+' · ':'')+recordingLength(item,2)+' · '+recordingSize(item)+'</h3>'+
      (recorder.playable(item)?action('play','Play','Play recording')+action('download','Download',item.extension==='ts'?'Export TS':item.extension==='webm'?'Export WebM':'Export MP4'):'')+
      action('remove','Trash2','Delete recording','','red')+'</div></div>'+compact('files','Back to recordings'),
    recorder.playable(item)?'play':'files');
  }
  function endPlayback(){
    const v=$('savedVideo');if(v){v.onvolumechange=null;v.pause()}URL.revokeObjectURL(clipURL);clipURL=null;
    if(resume&&player)player.play().catch(()=>showToast('Press Space to resume.'));
  }
  function play(){
    if(detail.extension==='ts'){
      const item=detail;
      close();if(!$('home').hidden)front.leave();
      const c={...item.row,...linkedStation(item),live:true,recording:item,events:[]};
      c.profile='receiver-'+c.if_hz;
      c.key=c.remote_no;
      return beginLive(c);
    }
    if(active)return showToast('Stop the current recording before playing a saved file.');
    view='play';resume=!!player&&!player.paused;player?.pause();clipURL=URL.createObjectURL(detail.file);
    display('<video id="savedVideo" playsinline controls src="'+clipURL+'"></video>'+compact('return','Back to recordings'),'return');
    sound.saved($('savedVideo'));
    $('savedVideo').play().catch(()=>showToast('Use the play button to start.'));
  }
  async function record(c,job=null){
    if(nativeDvr&&c?.live){
      if(c.recording)return showToast('Playing a saved recording');
      const e=eventAt(c),due=Date.now();
      return submit({id:crypto.randomUUID(),station:stationKey(c),title:e?.title||c.name,manual:true,
        channel:stationLabel(c)+' · '+c.name,event:'manual-'+due,archiveDate:jstDate(),
        start:NOW,end:NOW+720,due,until:due+720*60000},c);
    }
    const media=activeStation(c)?player:null,live=!!c?.live;
    if(active||(live?!media:!c?.clip)){
      if(job){job.state='failed';job.error='Recorder busy or missing source';save()}
      return showToast('Recorder busy or no local source.');
    }
    if(job&&!beginJob(job,'recording'))return;
    const savedJob=()=>live&&job?byId(job.id)||job:job;
    const event=live&&eventAt(c);
    const req=job||{sid:c.sid,station:stationKey(c),id:crypto.randomUUID(),live,channel:stationLabel(c)+' · '+c.name,
      ...(event?{title:programme(event).title,event:listingId(c,event),archiveDate:event.date}:{})};
    active=req;badge.hidden=false;badge.textContent='●　Preparing '+stationLabel(c);
    try{
      const item=await recorder.start(req,!job&&s.playing===c?player.currentTime:0,()=>{
        badge.textContent='●　REC　'+stationLabel(c)+(live?'　·　Live':'　·　Replay');
        if(view==='planner')planner(tab);
      },media);
      if(job)savedJob().state=live&&Date.now()+1000<job.until?'partial':'done';
      files=[item,...files.filter(x=>x.id!==item.id)];
      showToast('Saved · '+stationLabel(c)+' · '+item.duration.toFixed(1)+' s　　P  Planner');
    }catch(err){
      if(job)Object.assign(savedJob(),{state:'failed',error:err.message});
      showToast(err.message);
    }finally{
      active=null;badge.hidden=true;
      if(job)save();
      if(view==='planner')planner(job?'plans':'files');
      if(view==='job'&&detail===job)jobView(job);
      if(s.mode==='guide')guide();
    }
  }
  function back(){
    if(view==='genres')return chooseGenre();
    if(view==='play'){endPlayback();return fileView(detail)}
    if(view==='delete')return fileView(detail);
    if(view==='file')return planner('files','file:'+detail.id);
    if(view==='job'||view==='clear'||view==='jump')return planner();
    if(view==='planner'&&eventOrigin){
      const {c,e}=eventOrigin;eventOrigin=null;
      message='';
      return details(c,e,'plans');
    }
    if(view==='event'&&searchOrigin){
      const saved=searchOrigin;searchOrigin=null;message='';
      return search(saved);
    }
    if(view==='alert'){detail.state='done';save()}
    close();
  }
  function watch(c,onResult,restart=false){
    if(c?.live){
      close();
      if(activeStation(c)){
        backToWatch();
        if(player.paused)return player.play().then(()=>onResult?.(),()=>onResult?.('Playback is paused'));
        return onResult?.();
      }
      let accepted=false;
      studioReceiver.watch(c,row=>{
        accepted=true;
        if(!$('home').hidden)front.leave();
        beginLive(row,onResult);
      });
      if(!accepted)onResult?.('Receiver is unavailable or busy');
      return;
    }
    if(!c?.clip)return onResult?.('No local replay for this channel');
    if(view==='alert'||view==='job'&&detail.state==='due'){detail.state='done';save()}
    close();
    if(!$('home').hidden)front.leave();
    if(s.playing===c&&!s.broken){
      if(restart||player.ended)player.currentTime=0;
      backToWatch();
      player.play().then(()=>onResult?.()).catch(()=>{onResult?.('Playback blocked');showToast('Press Space to play.')});
    }else request(c,false,false,onResult);
  }
  function go(command){
    const [op,arg]=command.split(':');
    if(op==='genres'&&view==='search')return openGenres(false);
    if(op==='correct'&&view==='event')return openGenres(true);
    if(op==='genre'&&view==='genres')return chooseGenre(arg);
    if(op==='more'&&view==='event'){
      const block=$('longEPG');
      block.hidden=!block.hidden;find('more').setAttribute('aria-expanded',String(!block.hidden));
      if(!block.hidden)find('more').scrollIntoView({block:'start'});
      return;
    }
    if(view==='badges'&&(op==='badgeLang'||op==='badgeGroup'))return badgeChoice(op,arg);
    if(op==='scope'&&view==='search'){
      const bar=root.querySelector('.searchScopes'),buttons=[...bar.children];
      const before=buttons.indexOf(bar.querySelector('[aria-pressed=true]')),from=uiMotion.origin(bar);
      for(const b of buttons)b.setAttribute('aria-pressed',String(b.dataset.dvr===command));
      const dir=Math.sign(buttons.findIndex(b=>b.dataset.dvr===command)-before);
      paintSearch();
      if(dir){
        uiMotion.glide(bar,from);
        uiMotion.arrive(root.querySelector('.searchResults'),dir*18);
      }
      return;
    }
    if(op==='clear-search'&&view==='search'){
      $('programQuery').value='';paintSearch();$('programQuery').focus();return;
    }
    if(op==='match'){
      const {c,e,row}=programs[+arg];
      searchOrigin={c,e,...searchState()};
      if(s.guide){s.guide.row=row;s.guide.t=e.start;shiftGuide(0,0)}
      message='';return details(c,e);
    }
    if(op==='plans'||op==='files'){
      if(view==='event')eventOrigin=detail;
      return planner(op);
    }
    if(op==='job')return jobView(byId(arg));
    if(op==='file')return fileView(files.find(x=>x.id===arg));
    if(op==='back')return back();
    if(op==='playback'){close();return backToWatch()}
    if(op==='reserve')return reserve(arg);
    if(op==='now'){const c=detail.c;close();return record(c)}
    if(op==='stop')return stopRecording(arg||(view==='job'?detail.id:null));
    if(op==='watch')return watch(view==='event'?detail.c:linkedStation(detail),undefined,view==='event');
    if(op==='guide'){
      close();if(!$('home').hidden)return front.guide();
      if(s.mode!=='guide')handle('e');return;
    }
    if(op==='cancel'){
      if(nativeDvr&&byId(arg)?.native)return dvr('cancel',{id:arg}).then(()=>{if(view==='event')close();else planner()},()=>{});
      const before=plans();
      model.jobs=before.filter(j=>j.id!==arg||!['waiting','unlinked'].includes(j.state));
      if(!save()){model.jobs=before;return}
      if(view==='event')close();else planner();
      return showToast('Reservation canceled');
    }
    if(!receiverMode&&(op==='jump'||op==='clear')){
      if(active)return showToast('Stop the current recording first.');
      const next=plans().find(x=>x.state==='waiting');
      if(op==='jump'&&!next)return planner();
      view=op;
      display(header(op==='jump'?'Advance to '+time(next.start)+'?':'Reset the archive clock?',
        op==='jump'?'The next reservation will run now.':'Remove timer history and return to 09:35. Recordings are kept.')+
        action('confirm:'+op,op==='jump'?'FastForward':'RotateCcw',op==='jump'?'Advance & run':'Reset clock')+action('plans','ArrowLeft','Cancel'),'plans');return;
    }
    if(op==='confirm'&&!receiverMode){
      if(arg==='clear'&&!plans().some(j=>j.state==='waiting'))reset();
      if(arg==='jump'){
        const next=plans().find(j=>j.state==='waiting');
        if(next){
          const origin=model.origin;
          model.origin=Date.now()-(next.start-CLOCK)*60000;
          if(!save()){model.origin=origin;return}
          close();pulse();return;
        }
      }
      return planner();
    }
    if(op==='download'){
      if(detail.extension==='ts'){
        const link=document.createElement('a');link.href='/recording?'+detail.id;link.download='Yuri-'+detail.id+'.ts';link.click();return;
      }
      const link=document.createElement('a');link.href=URL.createObjectURL(detail.file);
      const c=linkedStation(detail);
      link.download='Yuri-TV-'+(c?bandOf(c)+stationCode(c):'Recording')+'-'+detail.created+(detail.extension==='webm'?'.webm':'.mp4');link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);return;
    }
    if(op==='remove'){
      view='delete';display(header('Delete recording?','This cannot be undone.')+action('delete','Trash2','Delete','','red')+action('back','ArrowLeft','Cancel'),'back');return;
    }
    if(op==='delete'){
      const item=detail;
      (item.extension==='ts'?dvr('delete',{id:item.id}):recorder.remove(item.id)).then(()=>{files=files.filter(f=>f.id!==item.id);planner('files')}).catch(()=>showToast('Unable to delete recording.'));return;
    }
    if(op==='play')return play();
    if(op==='return')return back();
  }
  function pulse(){
    if(receiverMode)return livePulse();
    const old=NOW;syncTime();
    if(!player||!storageReady)return;
    let changed=old!==NOW;
    for(const j of plans()){
      if(j.state!=='waiting'||j.start>NOW)continue;
      changed=true;
      if(j.end<=NOW){j.state='missed';continue}
      if(j.kind==='record')record(linkedStation(j),j);
      else j.state='due';
      if(!storageReady)return;
    }
    if(changed){if(plans().length)save();if(view==='planner')planner(tab,document.activeElement.dataset.dvr);if(s.mode==='guide')guide()}
    if((view&&view!=='planner')||s.bml||s.diag||s.pending||s.failed||s.broken)return;
    const j=plans().find(x=>x.state==='due');
    if(!j)return;
    if(j.end<=NOW){j.state='missed';save();return}
    if(view==='planner')close();
    if(menuDrawer.open)front.closeMenu();
    if(j.kind==='watch'){
      if(!beginJob(j,'switching'))return;
      const c=linkedStation(j);
      watch(c,error=>{
        j.state=error?'failed':'done';j.error=error;save();
        if(!error)showToast('Watch reservation · '+stationLabel(c)+' · Replay');
      });
      return;
    }
    detail=j;view='alert';
    const c=linkedStation(j);
    display(header('On now',scheduleName(j))+'<h1 lang="ja">'+title(j)+'</h1>'+badges(programme(j).attrs)+
      (c?.clip?clipAction(c):'')+action('back','Check','Dismiss'),'back');
  }
  let claiming=false;
  const handledByHost=j=>j.native||(nativeDvr&&j.kind==='record');
  const pendingLive=(j,now)=>!handledByHost(j)&&(j.state==='waiting'&&j.due<=now||j.state==='switching'&&j.switchBy<now);
  function livePulse(){
    const now=Date.now();
    if(!nativeDvr&&active?.until&&now>=active.until)recorder.stop();
    if(!storageReady||claiming||!plans().some(j=>pendingLive(j,now)))return;
    const tick=()=>{
      const saved=localStorage.getItem(storage);
      if(!saved)return;
      model=readModel(payload(saved),false); // Claim the current persisted job, not another tab's old snapshot.
      for(const j of plans()){
        if(handledByHost(j))continue;
        if(j.state==='switching'&&j.switchBy<now){finish(j,'The scheduled channel did not start');continue}
        if(j.state!=='waiting'||now<j.due)continue;
        if(now>=j.until){if(beginJob(j,'missed'))refreshPlans();continue}
        if(view||s.bml||s.diag||s.pending||menuDrawer.open||document.querySelector('dialog[open]'))return;
        const c=linkedStation(j);
        if(j.kind==='remind'){
          if(beginJob(j,'done'))showToast('On now · '+safe(j.title)+' · '+safe(j.channel||''));
          return;
        }
        if(active)return; // Never interrupt an ongoing recording for a reservation.
        if(!c){if(['initial','reading'].includes(studioReceiver.state.phase))return;return finish(j,'Channel is unavailable')}
        j.switchBy=now+65000;
        if(!beginJob(j,'switching'))return;
        watch(c,error=>{
          const claimed=byId(j.id);
          if(claimed?.state!=='switching')return;
          if(error||Date.now()>=claimed.until)return finish(claimed,error||'The scheduled program has ended');
          if(claimed.kind==='record')return record(c,claimed);
          finish(claimed);
        });
        return;
      }
    };
    const refreshPlans=()=>{if(view==='planner')planner(tab);if(s.mode==='guide')guide()};
    const finish=(j,error)=>{
      if(j.kind==='record'&&active?.id===j.id)return;
      j.error=error;j.state=error?'failed':'done';
      save();refreshPlans();
      showToast(error||'Watch reservation · '+safe(j.title));
    };
    claiming=true;
    const run=()=>Promise.resolve().then(tick);
    (navigator.locks?navigator.locks.request('yuri-tv-live-reservations',run):run())
      .catch(()=>{storageReady=false;showToast('Could not read live reservations')}).finally(()=>claiming=false);
  }
  function beginJob(job,state){
    const before=job.state;
    job.state=state;
    if(save())return true;
    job.state=before;
    storageReady=false;
    problem='Could not save timer state. Existing timers are paused until storage is available.';
    return false;
  }
  root.onclick=e=>{
    e.stopPropagation();
    const b=e.target.closest('button[data-dvr]');
    if(b)go(b.dataset.dvr);
    else if(e.target===root)back();
  };
  root.addEventListener('focusin',e=>{selected=allBtns().indexOf(e.target)});
  addEventListener('keydown',e=>{
    if(!view||e.ctrlKey||e.metaKey||e.altKey)return;
    e.stopImmediatePropagation();
    const k=e.key;
    if(view==='search')return searchKey(e);
    e.preventDefault();
    if(e.repeat&&!k.startsWith('Arrow'))return;
    if(k==='Escape'||k==='Backspace')return back();
    if(view==='genres'&&k.startsWith('Arrow'))return genreMove(k);
    if(view==='event'&&(k==='PageDown'||k==='PageUp'||(document.activeElement===find('more')&&!$('longEPG')?.hidden&&['ArrowUp','ArrowDown'].includes(k)))){
      const body=root.querySelector('.eventBody'),old=body.scrollTop;
      body.scrollTop+=(k.endsWith('Up')?-1:1)*(k.startsWith('Page')?body.clientHeight*.85:64);
      if(old!==body.scrollTop||k.startsWith('Page'))return;
    }
    if(k.toLowerCase()==='w'&&view==='event')return go('playback');
    if(view==='badges'&&(['?','PageDown','PageUp'].includes(k)||k.startsWith('Arrow')))return badgeKey(k);
    if(view==='play'){
      const v=$('savedVideo');
      if(k===' '||k==='Enter')v.paused?v.play():v.pause();
      if(k==='ArrowLeft'||k==='ArrowRight')v.currentTime+=k==='ArrowLeft'?-5:5;
      return;
    }
    const all=allBtns();
    if(k==='Enter'||k===' ')return all[selected]?.click();
    if(view==='planner'&&(k==='ArrowRight'||k==='ArrowLeft'))return planner(tab==='plans'?'files':'plans');
    if(['Tab','ArrowRight','ArrowLeft','ArrowUp','ArrowDown'].includes(k)){
      const dx=(e.shiftKey||k==='ArrowUp'||k==='ArrowLeft')?-1:1;
      focus(all[(selected+dx+all.length)%all.length]);
    }
  },true);
  badge.onclick=e=>{e.stopPropagation();if(!s.bml&&!s.diag&&!view)planner()};
  async function recover(){
    if(!storageReady)return;
    if(!receiverMode)for(const j of plans())if(j.state==='switching')j.state='due';
    const jobs=plans().filter(j=>!j.native&&j.state==='recording');
    if(!jobs.length)return;
    if(navigator.locks&&(await navigator.locks.query()).held.some(l=>l.name==='yuri-tv-dvr'))return;
    await refreshFiles();
    for(const j of jobs){
      if(files.some(x=>x.id===j.id))j.state=receiverMode?'partial':'done';
      else{j.state='failed';j.error='Recording interrupted before finalization.'}
    }
    save();
  }
  window.yuriBusyRecording=()=>nativeDvr&&!!active;
  recover();
  if(nativeDvr){
    const sync=()=>dvr().then(async()=>{
      // Move existing, explicitly scheduled timers to the host. The old
      // WebView timer must never claim them or switch the foreground player.
      if(!storageReady||!['ready','playing'].includes(studioReceiver.state.phase))return;
      for(const j of [...plans()]){
        if(j.native||j.kind!=='record'||j.state!=='waiting')continue;
        const c=linkedStation(j);
        if(j.until<=Date.now()){j.state='missed';save();continue}
        if(!c){j.state='unlinked';j.error='Channel unavailable';save();continue}
        try{await dvr('add',j,c)}
        catch(err){
          if(err.message.startsWith('Recording conflict')){j.state='failed';j.error=err.message;save()}
        }
      }
    }).catch(()=>{}).finally(()=>setTimeout(sync,1200));
    sync();
  }
  syncTime();setInterval(pulse,500);
  function keypress(k,channel,event){
    if(k==='o'&&channel){message='';return details(channel,event)}
    if(k==='?')return badgeGuide();
    if(k==='/')return search();
    if(k==='p'||k==='files')return planner(k==='p'?'plans':'files');
    if(k==='v'&&active)return nativeActive.length>1?planner():stopRecording();
    const {c,e}=chosen();
    if(k==='v'&&s.mode==='watch')return record(c);
    message='';return details(c,e);
  }
  return {marker,key:keypress,close,get open(){return !!view},get recording(){return !!active}};
})();
