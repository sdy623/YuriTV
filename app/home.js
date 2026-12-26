'use strict';
// The front door owns focus, never playback. Only play() may change a recording.
const front=(()=>{
  studioLanguage.registerGenres(programIndex.choices);
  const home=$('home'),timing=$('homeTiming'),duration=$('slideDuration');
  let band,recordings,lineup,cycle,collection;
  // The library is a Home preference. The viewing channel list is temporary.
  const libraryOpen=()=>!home.classList.contains('libraryClosed');
  const isGround=()=>band==='Terrestrial';
  const bandKey=()=>isGround()?'terrestrial':'bs';
  let current=0,running=false,currentFace,scene=0,heroEntry='play';
  const rails=new Map(),positions=new Map();
  const favorites=()=>filterChannels(band,'stars','',lineup);
  const recents=()=>filterChannels(band,'recent');
  const currentRail=()=>currentFace?.row;
  const previewStill=settledThumbnail();
  const q=sel=>home.querySelector(sel);
  const button=(id,glyph,label,txt=label)=>'<button type="button" data-go="'+id+'" title="'+label+'" aria-label="'+label+'">'+icon(glyph)+txt+'</button>';
  const weatherLink='<button type="button" data-go="weather">'+weatherDesk.glyph+'Weather</button>';
  const receiverLink=receiverMode?button('receiver','Tv','Live TV'):'';
  const liveGrid=()=>receiverMode&&!!collection;
  function setupStatus(){
    if(!studioReceiver.enabled)return 'Offline';
    if(studioReceiver.state?.chooseTuner)return 'Choose a tuner';
    const n=studioReceiver.rows('Terrestrial').length,b=studioReceiver.rows('BS').length;
    return n+b?n+' Terrestrial · '+b+' BS':studioReceiver.status()==='Connected'?'Find channels':studioReceiver.status();
  }
  let initialSource=true;
  function receiverChanged(programs=false){
    if(s.mode==='guide'&&s.guide){
      const g=s.guide;
      if(!bands[g.band].length)exitGuide();
      else if(g.services!==bands[g.band]){
        g.row=clamp(g.row,0,bands[g.band].length-1);
        guide();
      }
    }
    if(!home.hidden){
      let next=band;
      const preferred=libraryState.last();
      if(initialSource&&studioReceiver.state.phase==='ready'&&services.length){
        initialSource=false;
        next=preferred?bandOf(preferred):bands[band].length?band:bandOf(services[0]);
      }
      if(studioReceiver.state.localTuner&&!bands[next].length&&services.length)next=bandOf(services[0]);
      if(next!==band||lineup!==bands[next]){
        const focused=document.activeElement.closest('#home')&&document.activeElement.dataset.go;
        build(next);arrange();change(0,0);
        if(focused&&!collection)focus(find(focused)||find('live'));
      }else if(!currentFace&&!collection){
        const updated=programs===true||programs?.has?.(band);
        if(updated){pages();refreshGroups();refreshStationText()}
        if(updated||home.dataset.connection!==studioReceiver.status())change(current,0,false,manualCutSeconds,true);
      }
    }
    receiverStatus();
  }
  function refreshStationText(){
    if(!receiverMode)return;
    for(const node of q('#reels').querySelectorAll('[data-index]')){
      const c=lineup[+node.dataset.index],text=node.querySelector('.stationText');
      if(!c||!text)continue;
      text.querySelector('strong').textContent=c.name;
      const event=eventAt(c);
      text.querySelector('small').textContent=stationLabel(c)+(event?' · '+programme(event).title:'');
    }
  }
  let cancelArrival;
  function presentChannels(){
    if(home.hidden||reduced.matches)return;
    // When the catalogue arrives behind the launch plate there is no
    // placeholder to replace visibly. Let Home reveal the finished row once.
    const cover=$('studioLaunch');
    if(cover&&document.body.classList.contains('studioStarting')&&!cover.getAnimations().length)return;
    const row=q('#reels'),ghost=q('.loadingReels'),stations=q('#homeStations');
    const opacity=getComputedStyle(ghost).opacity;
    home.classList.add('arrivingChannels');
    const effects=[];
    function done(){
      cancelWait();
      for(const effect of effects){effect.onfinish=null;effect.cancel()}
      ghost.style.removeProperty('opacity');
      home.classList.remove('arrivingChannels');
      row.removeEventListener('focusin',done);
      stations.removeEventListener('focusin',done);
      reduced.removeEventListener('change',done);
      cancelArrival=null;
    }
    // Keep the placeholders in the same slots until the real row can paint.
    const logos=[...row.querySelectorAll('img'),...stations.querySelectorAll('img')];
    const cancelWait=afterHomePaint(()=>logos.every(img=>img.complete),()=>{
      const timing={duration:450,easing:uiMotion.settle,fill:'both'};
      for(const track of [row,stations])
        effects.push(track.animate({opacity:[.002,1],translate:['0 7px','0 0']},timing));
      effects.push(ghost.animate({opacity:[opacity,0]},timing));
      effects[0].onfinish=done;
    },400);
    ghost.style.opacity=opacity;
    if(!document.body.classList.contains('studioStarting')){
      uiMotion.arrive(q('#story p'),5,true,400,.4);
      uiMotion.arrive(q('#actions'),4,true,400,.65);
    }
    cancelArrival=done;
    row.addEventListener('focusin',done);
    stations.addEventListener('focusin',done);
    reduced.addEventListener('change',done);
  }
  function receiverStatus(){
    const summary=document.querySelector('#guideDrawer [data-go=channelSetup] small');
    if(summary)summary.textContent=setupStatus();
    if(!selectBand||!receiverMode)return;
    const el=find('device'),status=studioReceiver.status();
    el.dataset.status=status;
    el.querySelector('span').textContent=studioReceiver.state.chooseTuner?'Choose a tuner':
      studioReceiver.state.localTuner&&status==='Connected'?(studioReceiver.state.drivers?.[band]?.family||'TV Tuners'):status;
    el.setAttribute('aria-label','Receiver · '+status);
    const c=studioReceiver.channel(selected());
    const live=find('live');
    const canWatch=status==='Connected'&&c&&(c.band==='BS'||studioReceiver.state.dual);
    const waiting=status==='Connecting'&&!lineup.length;
    const label=studioReceiver.state.chooseTuner?'Choose a tuner':canWatch?'Watch Live':!c&&status==='Connected'?'Channel Setup':
      status==='Connecting'||status==='Busy'?'Receiver Status':'Check Receiver';
    live.innerHTML=icon(canWatch?'Play':label==='Channel Setup'?'Settings2':'Radio')+'<span>'+label+'</span>';
    live.classList.toggle('tune',!!canWatch);
    live.title=c?label+' · '+stationLabel(c)+' · '+c.name:label;
    live.setAttribute('aria-label',live.title);
    find('guide').hidden=find('save').hidden=!c;
    if(!lineup.length)cancelArrival?.();
    else if(home.classList.contains('loadingChannels'))presentChannels();
    home.classList.toggle('loadingChannels',waiting);
    q('#shelfWindow').hidden=q('#homeStations').previousElementSibling.hidden=!lineup.length&&!waiting;
    q('#shelfWindow').setAttribute('aria-busy',String(waiting));
    if(liveGrid()&&collection.source!==studioReceiver.rows(band)){
      const restore=q('#channelGrid').contains(document.activeElement);
      fillCollection(false);if(restore)focus(gridTarget());
    }
  }
  function watchLive(c){
    studioReceiver.watch(c,channel=>{
      close(false,false);
      request(channel);
    });
  }
  const libraryLinks=receiverMode?button('home','House','Home')+receiverLink+button('epg','CalendarDays','TV Guide')+
    '<h3>Library</h3>'+button('plans','CalendarClock','Planner')+button('saved','Video','Recordings')+button('stars','Star','Favorites')+button('recent','Clock3','Recently Watched'):button('home','House','Home')+button('all','Radio','Channels')+button('epg','CalendarDays','TV Guide')+receiverLink+
      '<h3>Library</h3>'+button('plans','CalendarClock','Planner')+button('saved','Video','Recordings')+button('clips','CirclePlay','Replay Clips')+button('stars','Star','Favorites')+button('recent','Clock3','Recently Watched');
  function focus(el){
    el?.focus({preventScroll:true});
    if(el?.closest('#library,#channelGrid'))el.scrollIntoView({block:'nearest'});
  }
  const find=id=>id==null?null:q('[data-go="'+(receiverMode?({play:'live',all:'receiver'}[id]||id):id)+'"]');
  const slides=()=>receiverMode?recordings:isGround()?lineup:recordings;
  function pages(){
    if(receiverMode){
      const previous=current&&recordings[current-1];
      recordings=lineup.filter(c=>eventAt(c)).slice(0,7);
      home.classList.toggle('hasListings',!!recordings.length);
      if(current)current=recordings.indexOf(previous)+1;
    }
    q('#pages').innerHTML=[null,...slides()].map((c,i)=>'<button tabindex="-1" data-go="page'+i+'" aria-label="'+(c?attrText(c.name):band)+'"><i></i></button>').join('');
  }
  const page=i=>(i+slides().length+1)%(slides().length+1);
  // Build the fixed chrome once. Swapping the entire home DOM on G used to
  // restart the lens animation and lose the in-flight position on reversal.
  let selectBand,autoSlides=false,towersPaused=false,bsPaused=false;
  function preview(c){
    const tag='<span class="tag">'+(remoteOf(c)||channelNumber(c))+(logo(c)||'<span lang="ja">'+name(c)+'</span>')+'</span>';
    return '<span class="frame">'+(c.clip?'<img class="still" src="media/'+c.sid+'.jpg" alt="">'+tag:logo(c)||'<b>'+name(c)+'</b>')+'</span>';
  }
  function mount(){
    home.innerHTML='<div id="billboard" aria-hidden="true"></div>'+
      '<aside id="library"><div class="insignia">'+mark+button('panel','PanelLeft','Hide sidebar · B','')+'</div>'+
      button('search','Search','Search')+'<div id="libraryItems">'+
      libraryLinks+weatherLink+(receiverMode?'':button('slideSettings','FastForward','Slideshow'))+
      '<h3>Stations</h3><div id="homeStations"></div></div>'+
      '<div class="bottom">'+button('appSettings','Settings2','Settings')+button('inspect','Signal','Diagnostics')+button('mode','Tv','TV Mode')+'</div></aside>'+
      '<div id="feature"><button id="emblem" class="insignia" data-go="menu" aria-label="Menu">'+mark+'</button>'+
      '<nav id="broadcast" class="sourceSwitch" aria-label="Broadcast source"><i id="selection" class="lens" aria-hidden="true"></i>'+
      Object.keys(bands).filter(k=>receiverMode||bands[k].length).map(k=>'<button data-band="'+k+'" data-go="'+k.toLowerCase()+'" aria-pressed="'+(k===band)+'">'+k+'</button>').join('')+'</nav>'+
      (receiverMode?button('device','Radio','Receiver','<i></i><span>Connecting</span>')+
        '<button type="button" id="homeWeather" data-go="weatherSummary" aria-label="Weather (W)" aria-keyshortcuts="W"></button>':'')+
      '<div id="copy"><div id="story" aria-live="polite"></div><div id="foldPreview" aria-hidden="true"></div><div id="actions">'+
      (receiverMode?button('live','Play','Watch Live','<span>Watch Live</span>'):button('play','Play','Play','<span>Play</span>'))+button('save','Plus','Add to Favorites','')+button('guide','CalendarDays','TV Guide','<span>TV Guide</span>')+
      button('planner','CalendarClock','Planner','<span>Planner</span>')+
      (receiverMode?'':button('ground','Radio','Reception · L','<span>Reception</span>'))+'</div></div>'+
      '<div id="pages"></div><div id="slideTools">'+
      '<button type="button" data-go="timing" aria-label="Slideshow Settings" title="Slideshow Settings (,)" aria-keyshortcuts="," aria-haspopup="dialog" aria-controls="homeTiming">'+icon('Settings2')+'</button>'+
      '<button type="button" data-go="motion" aria-keyshortcuts="K" hidden></button></div>'+
      button('prev','ChevronLeft','Previous feature','')+button('next','ChevronRight','Next feature','')+
      '<div id="shelfWindow"><div id="shelf"><section data-group="all" aria-labelledby="channelsRow">'+
      '<h2 id="channelsRow"><button data-go="shelf" aria-label="Show all channels">Channels '+icon('ChevronRight')+'</button><span class="loadingHeading">Channels</span></h2><div id="reels"></div>'+
      (receiverMode?'<div class="loadingReels" inert aria-hidden="true">'+'<i></i>'.repeat(6)+'</div>':'')+
      '</section><div id="personalRows"></div></div></div>'+
      '<section id="channelPage" aria-labelledby="channelTitle" hidden>'+
      '<div class="channelHead">'+button('returnShelf','ChevronLeft','Back to Home','')+'<h1 id="channelTitle">Channels</h1>'+
      '<label>'+icon('Search')+'<input id="channelQuery" type="search" aria-label="Search channels" placeholder="Search channels"></label>'+
      button('channelGuide','CalendarDays','TV Guide','<span>TV Guide</span>')+'</div>'+
      '<div id="channelGrid"></div></section></div>';
    find('home').setAttribute('aria-current','page');
    for(const id of ['all','shelf']){
      find(id).setAttribute('aria-controls','channelPage');
      find(id).setAttribute('aria-expanded','false');
    }
    q('#channelQuery').oninput=()=>fillCollection(false);
    selectBand=sourceLens(q('#broadcast'),next=>switchBand(next,true));
    refreshWeatherSummary();
  }
  function build(source){
    releasePrimer();
    previewStill.cancel();clearTimeout(cycle);
    band=source;autoSlides=(receiverMode||!isGround())&&!bsPaused;
    home.dataset.band=band;
    home.classList.remove('explore','navOpen');
    leaveFold(false);current=0;heroEntry='play';
    recordings=bands[band].filter(c=>c.clip);
    lineup=receiverMode||isGround()?bands[band]:[...recordings,...bands[band].filter(c=>!c.clip)];
    if(!selectBand)mount();
    home.dataset.phase='showcase';
    selectBand(band);
    if(!receiverMode)find('ground').hidden=!isGround();
    q('#homeStations').innerHTML=(receiverMode?lineup.slice(0,7):slides()).map(c=>
      '<button lang="ja" data-go="station'+c.sid+'" data-station="'+attrText(stationKey(c))+'" title="'+attrText(stationLabel(c)+' · '+c.name)+'">'+
      (logo(c)||'<b class="logo">'+stationCode(c)+'</b>')+'<span class="stationName">'+name(c)+'</span></button>').join('');
    pages();
    rails.clear();
    const rail=q('#reels');
    paintRail('all',lineup,rail);
    refreshGroups();
    if(receiverMode)warmBackdrop();
    for(const el of home.querySelectorAll('#pages button,[data-go=prev],[data-go=next]'))el.tabIndex=-1;
  }
  function cardId(row,i){
    const c=row.channels[i];
    return row.items?eventKey(c,row.items[i].event):stationKey(c);
  }
  function programCard(group,item,i){
    const {channel:c,event,title,image,imageKind}=item;
    const titleText=safe(title);
    const frame=image&&imageKind==='frame'?'<img class="still" src="'+attrText(image)+'" alt="">':'';
    const when=time(event.start)+' – '+time(event.end);
    const label=attrText(stationLabel(c)+' · '+when+' · '+title);
    return '<button class="homeCard programCard" data-go="'+group+'-'+i+'" data-row="'+group+'" data-index="'+i+'" aria-label="'+label+'" tabindex="-1">'+
      '<span class="frame"><span class="programType"><span>'+time(event.start)+'</span><b lang="ja">'+titleText+'</b></span>'+frame+
      '<span class="tag">'+(logo(c)||stationLabel(c))+'</span></span>'+
      '<strong lang="ja">'+(frame?titleText:name(c))+'</strong><small>'+stationLabel(c)+' · '+when+'</small></button>';
  }
  function stationFace(c){
    const number=remoteOf(c),event=eventAt(c);
    return '<span class="frame stationFace"><span class="stationMark">'+(logo(c)||icon('Radio'))+'</span>'+
      '<span class="stationText"><strong lang="ja">'+name(c)+'</strong><small>'+stationLabel(c)+(event?' · '+title(event):'')+'</small></span>'+
      (number?'<b class="preset">'+number+'</b>':'')+'</span>';
  }
  function paintRail(group,channels,track,items){
    const strip={group,channels,track,items,section:track.parentElement,offset:0};
    const prefix={all:'reel',stars:'fav',recent:'recentCard'}[group];
    track.innerHTML=(receiverMode&&items?channels.slice(0,8):channels).map((c,i)=>{
      if(items)return programCard(group,items[i],i);
      if(c.live){
        return '<button class="'+(group==='all'?'reel':'homeCard')+'" data-go="'+prefix+i+'" data-row="'+group+
          '" data-index="'+i+'" tabindex="-1" aria-label="'+attrText(stationLabel(c)+' · '+c.name)+'">'+stationFace(c)+'</button>';
      }
      const caps=stationActions(c),playTitle=caps.clip?replayOf(c).title:'';
      return '<button class="'+(group==='all'?'reel':'homeCard')+'" data-go="'+prefix+i+'" data-row="'+group+'" data-index="'+i+'" tabindex="-1"'+
        ' aria-label="'+attrText(stationLabel(c)+' '+c.name+(caps.clip?' · '+playTitle+' · '+clipStamp(c)+' · Replay':' · Guide only'))+'">'+preview(c)+
        '<strong lang="ja">'+name(c)+'</strong>'+(playTitle?'<span class="railProgram" lang="ja">'+safe(playTitle)+'</span>':'')+
        '<small>'+stationLabel(c)+(caps.clip?' · '+clipStamp(c).split(' · ')[0]+' · Replay':' · Guide only')+'</small></button>';
    }).join('');
    if(items)for(const img of track.querySelectorAll('.still'))img.onerror=()=>img.remove();
    if(track.firstElementChild)track.firstElementChild.tabIndex=0;
    strip.move=axis('rail',x=>track.style.transform=x?'translate3d('+x+'px,0,0)':'');
    strip.lifts=[];
    rails.set(group,strip);
  }
  // Snapshot personalized rows on entering Home or changing sources. A
  // playback callback cannot reorder cards underneath a browsing user.
  function refreshWeatherSummary(){
    const tile=q('#homeWeather');if(!tile)return;
    const summary=weatherDesk.summary();
    if(tile.sourceMarkup!==summary){tile.sourceMarkup=summary;tile.innerHTML=summary}
  }
  if(receiverMode){
    addEventListener('yuri-broadcast-weather',refreshWeatherSummary);
    setInterval(()=>{if(!home.hidden)refreshWeatherSummary()},60000);
  }
  function lift(row,i,value){
    const el=row.track.children[i].querySelector('.frame');
    row.lifts[i]??=axis('lift',x=>{el.style.transform='translateY('+(-x*4)+'px) scale('+(1+.045*x)+')'});
    row.lifts[i](value);
  }
  function extend(row,i){
    if(!receiverMode||!row.items)return;
    const first=row.track.children.length;
    if(i+5<first||first>=row.items.length)return;
    const more=row.items.slice(first,Math.max(first,i)+12);
    row.track.insertAdjacentHTML('beforeend',more.map((v,j)=>programCard(row.group,v,first+j)).join(''));
  }
  // Keep all programme identities, but don't build a week's worth of DOM,
  // spring controllers and full text tags inside the source-switch click.
  let pendingRails=0;
  function* liveRows(){
    const categories=new Map(),now=NOW;
    for(const channel of lineup)for(const event of channel.events){
      const {genre,title,key}=programIndex.livePreview(event);
      if(genre&&key&&!/^放送休止/.test(key)){
        if(!categories.has(genre))categories.set(genre,new Map());
        const byTitle=categories.get(genre);
        const rank=event.end<=now?1e6+now-event.end:Math.max(0,event.start-now);
        if(!byTitle.has(key)||rank<byTitle.get(key).rank)byTitle.set(key,{channel,event,title,rank});
      }
      yield;
    }
    return [...categories].map(([g,values])=>({id:g.id,title:g.label,items:[...values.values()].sort((a,b)=>a.rank-b.rank)}));
  }
  function refreshGroups(restore=false){
    cancelAnimationFrame(pendingRails);
    refreshWeatherSummary();
    const options=groupOptions(band);
    find('weather').hidden=!receiverMode&&!weatherDesk.available;
    if(!receiverMode)find('clips').hidden=!options.some(([id])=>id==='clips');
    const personal=q('#personalRows');
    for(const group of rails.keys())if(group!=='all')rails.delete(group);
    personal.replaceChildren();

    for(const group of ['stars','recent']){
      const option=options.find(([id])=>id===group),channels=group==='stars'?favorites():recents();
      find(group).hidden=!channels.length;
      if(!option||!channels.length)continue;
      const section=document.createElement('section');
      section.dataset.group=group;section.setAttribute('aria-labelledby',group+'Row');
      section.innerHTML='<h2 id="'+group+'Row">'+option[2]+'</h2><div class="personalTrack"></div>';
      personal.append(section);paintRail(group,channels,section.lastElementChild);
    }
    if(!receiverMode)return paintGenres(personal,window.yuriDiscovery?.shelves(band)??[]);
    const work=liveRows();
    function step(){
      const until=performance.now()+3;
      do{
        const result=work.next();
        if(result.done)return paintGenres(personal,result.value,!restore);
      }while(restore||performance.now()<until);
      pendingRails=requestAnimationFrame(step);
    }
    if(restore)step();else pendingRails=requestAnimationFrame(step);
  }
  function paintGenres(personal,shelves,defer=false){
    const order=['drama','sports','documentary','variety','music','film','anime','news','stage','learning','lifestyle','welfare','other'];
    const rank=({image,event:e})=>image?-1:e.start<=NOW&&NOW<e.end?0:(e.start-NOW+1440)%1440;
    const sorted=[...shelves].sort((a,b)=>order.indexOf(a.id)-order.indexOf(b.id));
    if(defer&&sorted.length>2){
      pendingRails=requestAnimationFrame(()=>paintGenres(personal,sorted.slice(2),true));
    }
    for(const row of defer?sorted.slice(0,2):sorted){
      const seen=new Set();
      const items=receiverMode?row.items:[...row.items].sort((a,b)=>rank(a)-rank(b)).filter(item=>{
        const text=item.title.normalize('NFKC').replace(/\s/g,'');
        if(!text||/^放送休止/.test(text)||seen.has(text))return false;
        seen.add(text);return true;
      });
      if(!items.length)continue;
      const section=document.createElement('section'),group='genre-'+row.id;
      section.dataset.group=group;section.setAttribute('aria-labelledby',group);
      section.innerHTML='<h2 id="'+group+'">'+safe(row.title)+'</h2><div class="personalTrack"></div>';
      personal.append(section);paintRail(group,items.map(item=>item.channel),section.lastElementChild,items);
    }
  }
  function attrText(value){return safe(value).replaceAll('"','&quot;')}
  const homeStamp=c=>clipStamp(c).replace(/ · Recording$/,'');
  const positionKey=group=>band+'|'+group;
  function rowButton(row,index){
    const last=positions.get(positionKey(row.group));
    const i=index??Math.max(0,row.channels.findIndex((c,i)=>cardId(row,i)===last));
    extend(row,i);
    return row.track.children[i];
  }
  function arrange(){
    home.classList.remove('navOpen');
    find('mode').innerHTML=desktop?icon('Tv')+'TV Mode':icon('Monitor')+'Desktop';
    document.title='Yuri TV — Home';
    const menuButton=find('menu');
    menuButton.innerHTML=(desktop?icon('PanelLeft'):'')+mark;
    menuButton.title=desktop?'Show sidebar · B':'Menu';
    menuButton.setAttribute('aria-label',menuButton.title);
    route(true);
  }
  function selected(){
    return current?slides()[current-1]:lastOn[band]||lineup[0];
  }
  function switchBand(next,onTabs=false){
    if(!receiverMode&&!bands[next].length)return;
    if(receiverMode)initialSource=false;
    if(band!==next){
      cancelArrival?.();
      // An early switch wins outright. Don't stage the source we just left
      // in the middle of the user's transition.
      painted=true;
      const dir=next==='BS'?1:-1;
      build(next);arrange();change(0,dir);
      if(!collection){
        const shelf=q('#shelf');
        shelf.getAnimations().forEach(a=>a.cancel());
        enter(shelf,{x:[dir*45,0],opacity:[.15,1]},.39);
      }
      if(desktop&&libraryOpen())uiMotion.arrive(q('#homeStations'),dir*12);
    }
    if(collection){fillCollection();return focus(find(bandKey()))}
    focus(find(onTabs?bandKey():'play'));
  }
  // Rotate only the featured programs, never the camera or the receiver.
  // Pausing the carousel survives leaving Home, band changes and mode changes.
  const towerMode=()=>!receiverMode&&isGround()&&!current&&reception.cycling&&!autoSlides;
  function rotate(){
    clearTimeout(cycle);
    const control=find('motion');
    if(!control)return;
    const tower=towerMode(),active=tower?!towersPaused:autoSlides;
    control.hidden=reduced.matches||!slides().length||currentFace!=null;
    const label=(active?'Pause':'Play')+(tower?' tower slideshow':' slideshow')+' · K';
    if(control.title!==label){
      control.title=label;control.setAttribute('aria-label',label);
      control.innerHTML=icon(active?'Pause':'Play');
    }
    if(collection||timing.open||document.querySelector('dialog[open]')||!active||control.hidden||home.hidden||home.inert||(!receiverMode&&reception.open)||document.hidden||home.classList.contains('navOpen'))return;
    cycle=setTimeout(()=>{
      if(home.hidden||home.inert||timing.open||document.hidden||(!receiverMode&&reception.open)||tuner.open||s.diag||currentFace!=null||home.classList.contains('navOpen'))return;
      // Only hold the preview while choosing a station-dependent action.
      // Closing Planner must not leave the carousel silently paused.
      if(!tower&&q('#actions :is([data-go=live]:hover,[data-go=play]:hover,[data-go=save]:is(:hover,:focus-visible))'))return rotate();
      if(tower)reception.advance();
      change(tower?0:page(current+1),1,true);
    },tower?9500:7500);
  }
  new MutationObserver(rotate).observe($('channelSetup'),{attributeFilter:['open']});
  new MutationObserver(rotate).observe(home,{attributeFilter:['hidden','inert','class']});
  document.addEventListener('visibilitychange',rotate);
  // The range is the single source of truth, even in a private window
  // where the browser can decline to persist preferences.
  const timingKey='yuri-home-transition-ms';
  try{
    const saved=Number(localStorage.getItem(timingKey));
    if(saved>=+duration.min&&saved<=+duration.max)duration.value=saved;
  }catch{}
  function updateTiming(){
    $('durationValue').value=duration.value+' ms';
    duration.setAttribute('aria-valuetext',duration.value+' milliseconds');
    duration.style.setProperty('--progress',100*(duration.valueAsNumber-duration.min)/(duration.max-duration.min)+'%');
  }
  function saveTiming(){
    try{localStorage.setItem(timingKey,duration.value)}catch{tell('Transition applies to this session only')}
  }
  function showTiming(){
    if(reduced.matches||collection||receiverMode&&!slides().length)return;
    if(currentFace||home.classList.contains('navOpen'))primary();
    clearTimeout(cycle);
    updateTiming();
    timing.showModal();
  }
  duration.oninput=updateTiming;
  duration.onchange=saveTiming;
  $('timingClose').innerHTML=icon('X');
  $('timingClose').onclick=()=>timing.close();
  $('timingPreview').insertAdjacentHTML('afterbegin',icon('Play'));
  $('timingPreview').onclick=()=>action('next');
  $('timingReset').onclick=()=>{
    duration.value=duration.defaultValue;
    updateTiming();saveTiming();focus(duration);
  };
  timing.addEventListener('close',rotate);
  timing.addEventListener('click',e=>{
    e.stopPropagation();
    if(e.target!==timing)return;
    const r=timing.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)timing.close();
  });
  timing.addEventListener('keydown',e=>{
    e.stopPropagation();
    const k=e.key;
    if(k==='Backspace'||k===','){e.preventDefault();if(!e.repeat)timing.close();return}
    if(k==='ArrowUp'||k==='ArrowDown'){
      e.preventDefault();return focus(k==='ArrowUp'?duration:$('timingPreview'));
    }
    if(e.target===duration){
      if(k==='Enter'){e.preventDefault();if(!e.repeat)action('next')}
      return;
    }
    if(k==='ArrowLeft'||k==='ArrowRight'){
      e.preventDefault();focus($(k==='ArrowLeft'?'timingReset':'timingPreview'));
    }
  });
  function saveLabel(){
    if(!selected())return;
    const on=isStarred(selected()),b=find('save');
    b.innerHTML=icon(on?'Check':'Plus');
    b.setAttribute('aria-pressed',on);
    b.title=(on?'Remove '+stationLabel(selected())+' from':'Add '+stationLabel(selected())+' to')+' Favorites';
    b.setAttribute('aria-label',b.title);
  }
  // Each camera has its own perspective and Earth projection. Select by the
  // window, not by the available text column (which moves with the sidebar).
  function orbitCamera(){
    const aspect=innerWidth/innerHeight;
    if(aspect<1)return 'art/lenses/portrait.jpg';
    if(aspect<1.5)return 'art/lenses/standard.jpg';
    if(aspect<2.05)return 'art/scope/wide.jpg';
    return 'art/scope/cinema.jpg';
  }
  const skytree={src:'media/sky-dither.png',site:{id:'sun',name:'Tokyo Skytree'},region:'Terrestrial Television'};
  const bandHeading=tower=>tower?
    '<h1 class="towerTitle">'+tower.site.name+'<span>'+tower.region+'</span></h1>':
    '<h1 class="japanTitle">JAPAN<span>Broadcast Satellite</span></h1>';
  let requestedOrbit,standby,primer,painted=false;
  function releasePrimer(){
    if(!primer)return;
    cancelAnimationFrame(primer.frame);
    for(const node of primer.nodes)node.remove();
    primer=null;
  }
  // decode() doesn't upload a texture or rasterise the first station tiles.
  // Prepare only one screenful, once, without building a second interactive
  // Home, changing the selected source or touching the receiver.
  function primeSource(next){
    if(standby!==next||painted||home.hidden||home.inert||document.hidden||currentFace||collection)return;
    const rows=bands[next.band].slice(0,7);
    if(!rows.length||next.band===band)return;
    const ground=next.band==='Terrestrial';
    const plate=makePlate(next.img,ground?'transmitter sun':'orbit',next.band);
    const copy=document.createElement('div'),rail=document.createElement('div');
    copy.innerHTML=bandHeading(ground?skytree:null)+'<p>'+name(rows[0])+' · '+stationLabel(rows[0])+'</p>';
    rail.innerHTML=rows.map(c=>'<span class="reel">'+stationFace(c)+'</span>').join('');
    for(const node of [plate,copy,rail]){
      node.classList.add('sourcePrimer');
      node.inert=true;node.setAttribute('aria-hidden','true');
    }
    // Behind the opaque billboard these tiles may be culled before raster.
    q('#billboard').after(plate);
    q('#story').append(copy);
    q('#shelf').append(rail);
    // Graphics start-up can take longer than a wall-clock timer. Release
    // after the compositor had frames to draw, or immediately on navigation.
    primer={nodes:[plate,copy,rail]};
    let remaining=8;
    function finish(){
      if(--remaining===4)plate.firstChild.style.transform='none';
      if(remaining>0){primer.frame=requestAnimationFrame(finish);return}
      painted=true;
      releasePrimer();
    }
    primer.frame=requestAnimationFrame(finish);
  }
  function warmBackdrop(){
    if(!receiverMode||home.hidden||!lineup?.length||standby?.band===band)return;
    const other=isGround()?'BS':'Terrestrial';
    if(!bands[other].length)return;
    const src=isGround()?orbitCamera():skytree.src;
    if(standby?.src!==src){
      releasePrimer();
      const img=new Image();
      img.decoding='async';img.fetchPriority='low';img.src=src;
      standby={src,img,band:other,ready:img.decode()};
    }
    const next=standby;
    next.ready.then(()=>{
      if(painted||standby!==next||primer)return;
      requestAnimationFrame(()=>{if(!primer)primeSource(next)});
    },()=>{if(standby===next)standby=null});
  }
  // Decode offscreen and keep the last complete frame until the replacement is
  // ready. A later request (including a return to the same photo) wins.
  async function showImage(src,kind,ticket,...transition){
    const box=q('#billboard');
    if(box.lastElementChild?.dataset.src===src)return;
    const img=standby?.src===src?standby.img:new Image();
    if(standby?.band===band){releasePrimer();standby=null}
    img.alt='';img.className=kind;img.decoding='async';
    if(!img.src)img.src=src;
    try{await img.decode()}catch{
      if(ticket!==scene||kind!=='orbit')return;
      if(src.startsWith('art/lenses/')||src.startsWith('art/scope/'))return showImage('art/quiet-orbit.jpg',kind,ticket,...transition);
      if(src==='art/quiet-orbit.jpg')return showImage('art/flyby.jpg',kind,ticket,...transition);
      if(src==='art/flyby.jpg')return showImage('art/orbit-v2.jpg',kind,ticket,...transition);
      return showImage('media/japan.jpg','japan',ticket,...transition);
    }
    if(ticket!==scene)return;
    revealPlate(box,makePlate(img,kind,band),...transition);
    if(receiverMode&&!standby)setTimeout(warmBackdrop,250);
  }
  function makePlate(img,kind,source){
    const layer=document.createElement('div'),art=document.createElement('div');
    img.alt='';img.className=kind;
    layer.className='scene '+(kind==='programImage'?'photograph':kind.startsWith('transmitter')?'antenna':'satellite');
    layer.dataset.src=img.getAttribute('src');layer.dataset.band=source;
    art.className='sceneArt'+(layer.classList.contains('satellite')?' fixed':'');
    if(layer.classList.contains('satellite')){
      art.style.setProperty('--aspect',img.naturalWidth/img.naturalHeight);
    }
    art.append(img);layer.append(art);
    return layer;
  }
  // Only explicit feature turns take the user timing. Source changes,
  // automatic advances and Reception keep their own motion profiles.
  function turn(i,dir){
    if(i!==current)change(i,dir,false,duration.valueAsNumber/1000);
  }
  function change(i,dir=Math.sign(i-current),automatic=false,seconds=manualCutSeconds,refresh=false){
    current=i;
    const c=selected(),still=current&&c?.clip;
    const tower=isGround()&&!still?(receiverMode?skytree:reception.hero):null;
    if(!refresh){
      requestedOrbit=still||tower?null:orbitCamera();
      showImage(still?'media/'+c.sid+'.jpg':tower?tower.src:requestedOrbit,
        still?'programImage':tower?'transmitter '+tower.site.id:'orbit',++scene,dir,automatic,seconds);
      rotate();
    }else if(find('motion').hidden!==(reduced.matches||!slides().length))rotate();
    const story=q('#story');
    const headline=current?'<h1 lang="ja">'+(c.live&&eventAt(c)?title(eventAt(c)):still?safe(replayOf(c).title):name(c))+'</h1>':bandHeading(tower);
    if(receiverMode){
      const status=home.dataset.connection=studioReceiver.status();
      const note={Offline:'Receiver offline',Busy:'Receiver busy',Connecting:'Connecting…','In use':'Receiver in use'}[status];
      const text=c?(note?note+'　·　':'')+'<span lang="ja">'+name(c)+'　·　'+stationLabel(c)+(eventAt(c)?'　·　'+(current?replayOf(c).slot+' JST':title(eventAt(c))):'')+'</span>':
        studioReceiver.state.chooseTuner?'Choose a tuner':studioReceiver.state.connected?'No saved '+band+' channels':
        studioReceiver.status()==='Connecting'?'Connecting to receiver…':'Receiver offline';
      const html=headline+'<p>'+text+'</p>';
      if(!refresh||story.sourceMarkup!==html){story.sourceMarkup=html;revealTitle(story,html,dir,automatic,seconds)}
      if(dir)enter(q('#actions'),{x:[dir*14,0],opacity:[.68,1]},.31*seconds/manualCutSeconds);
      [...q('#pages').children].forEach((b,j)=>b.setAttribute('aria-current',j===current));
      receiverStatus();saveLabel();
      return;
    }
    const meta=c.clip&&!current?stationLabel(c)+'　·　'+safe(replayOf(c).title):
      name(c)+'　·　'+stationLabel(c);
    revealTitle(story,headline+'<p>'+meta+'　·　'+(c.clip?homeStamp(c)+'　·　Replay':
      'Guide only　·　'+guideDay(c)+', 2026')+'</p>',dir,automatic,seconds);
    if(tower)find('ground').title='Reception · L — '+tower.credit;
    const label=c.clip?(current?'Play':'Play Clip'):'TV Guide';
    find('play').innerHTML=icon(c.clip?'Play':'CalendarDays')+'<span>'+label+'</span>';
    find('play').setAttribute('aria-label',label);
    find('play').title=label;
    find('play').classList.toggle('canPlay',!!c.clip);
    find('guide').hidden=!c.clip;
    saveLabel();
    [...q('#pages').children].forEach((b,j)=>b.setAttribute('aria-current',j===current));
    if(dir){
      const actions=q('#actions');
      actions.getAnimations().forEach(a=>a.cancel());
      enter(actions,{x:[dir*14,0],opacity:[.68,1]},.31*seconds/manualCutSeconds);
    }
  }
  function open(back){
    // Weather kept the original scene mounted. Don't decode and fade it in again.
    if(back?.weatherReturn && !back.grid && band===back.band && current===back.page && lineup===bands[band]){
      home.inert=false;home.hidden=false;
      for(const id of ['canvas','content','sidebar'])$(id).inert=true;
      arrange();autoSlides=(receiverMode||!isGround())&&!bsPaused;
      focus(find(back.id)||find('play'));rotate();return;
    }
    const source=bandOf(s.playing);
    if(s.playing?.live)endLive();

    clearTimeout(hideTools);dismiss();tell('');
    $('screen').style.cursor='';
    if(panel)setPanel(false);
    running=back?.resume??!!(player&&!player.paused);
    player?.pause();
    for(const id of ['canvas','content','sidebar'])$(id).inert=true;
    home.inert=false;home.hidden=false;
    const target=back?.band||source;
    const changed=target!==band||receiverMode&&lineup!==bands[target];
    if(changed)build(target);
    if(receiverMode||!isGround())autoSlides=!bsPaused;
    leaveFold(false);
    if(!changed){pages();refreshStationText()}
    if(!changed||back?.eventKey)refreshGroups(!!back?.eventKey);
    heroEntry=back?.heroEntry||'play';
    arrange();change(back?.page<=slides().length?back.page:0,0);
    if(back?.grid)expand(back.grid.entry,back.grid);
    else if(collection)collapse(false);
    if(back?.collection){
      menu();directory(back.collection,back.query);
    }
    let focusRow=back?.row&&rails.get(back.row);
    const match=row=>row?.channels.findIndex((c,i)=>cardId(row,i)===(back.eventKey||back.channelKey));
    if(back?.eventKey&&!(match(focusRow)>=0))focusRow=[...rails.values()].find(row=>row.items&&match(row)>=0);
    const returnIndex=match(focusRow);
    const targetButton=returnIndex>=0?rowButton(focusRow,returnIndex):find(back?.id||'play');
    if(targetButton?.closest('#library')&&(!desktop||innerWidth<=820))home.classList.add('navOpen');
    focus(targetButton||find('play'));
    if(document.body.classList.contains('preparing'))document.body.classList.remove('preparing');
    else if(!document.body.classList.contains('studioStarting'))
      moveView(q('#copy'),{opacity:[.15,1],translate:['0 24px','0 0']});
  }
  function close(resume=true,announce=true){
    cancelArrival?.();
    releasePrimer();
    if(timing.open)timing.close();
    if(!receiverMode&&reception.open)reception.close();
    cancelAnimationFrame(pendingRails);
    leaveFold(false);clearTimeout(cycle);autoSlides=false;home.inert=true;home.hidden=true;
    for(const id of ['canvas','content','sidebar'])$(id).inert=false;
    q('#directory')?.remove();home.classList.remove('navOpen');
    route(false);setLayout();render();
    if(!player)return;
    if(resume&&running)player.play().catch(()=>tell('Press Space to play'));
    if(desktop)controls();
    if(announce)welcome(140);
  }
  function play(c,rows=lineup){
    if(!stationActions(c).clip)return schedule(c);
    close(c!==s.playing,c===s.playing);
    selectStation(c,rows);
    if(c===s.playing)enter($('viewer'),{opacity:[.5,1]},.26);
  }
  function schedule(c=currentFace?.c||(collection?stationByKey(collection.key):null)||selected(),node=document.activeElement){
    if(!c)return studioReceiver.panel('setup',band);
    const directory=q('#directory');
    const entry=currentFace?.row.items?.[currentFace.i];
    if(entry&&(entry.channel!==c||!c.events.includes(entry.event)))return tell('Program no longer available');
    const origin={band,page:current,id:node?.dataset.go,heroEntry,
      eventKey:entry&&eventKey(c,entry.event),
      row:currentRail()?.group,channelKey:stationKey(c),
      collection:directory?.dataset.section,query:directory?.querySelector('input')?.value};
    if(directory)origin.id='pick'+c.sid;
    if(collection&&!directory){
      origin.grid={entry:collection.entry,query:q('#channelQuery').value,key:stationKey(c),scroll:q('#channelGrid').scrollTop};
      origin.id='card'+c.sid;
    }
    close(true,false);dismiss();openGuide(c,entry?.event.start);if(s.mode==='guide')s.guide.origin=origin;
  }
  function menu(){
    if(desktop&&innerWidth>820)home.classList.remove('libraryClosed');
    home.classList.add('navOpen');focus(find(desktop&&collection?'all':'home'));
  }
  function primary(){
    const returnTo=currentFace?heroEntry:'play';
    q('#directory')?.remove();
    home.classList.remove('navOpen');
    leaveFold(!collection);
    const target=find(returnTo);
    focus(collection?gridTarget():target&&!target.hidden?target:find('play'));
  }
  function toggleLibrary(){
    if(!desktop)return;
    if(innerWidth<=820){
      if(!home.classList.contains('navOpen'))return menu();
      home.classList.remove('navOpen');focus(find('menu'));return;
    }
    const inNav=document.activeElement.closest('#library,#emblem');
    home.classList.remove('navOpen');
    home.classList.toggle('libraryClosed');
    if(inNav)focus(libraryOpen()?find(collection?'all':'home'):find('menu'));
    if(currentFace)rail(currentFace.row,currentFace.i);
  }
  function changeMode(){
    primary();
    const content=collection?[q('.channelHead')]:[q('#copy'),q('#shelfWindow')];
    reframe([...content,q('#emblem'),q('#broadcast')],()=>{
      switchLayout(true);arrange();
    });
    rotate();
  }
  // The full shelf belongs to Home. The background, source lens and paused
  // decoder survive the transition, including a trip through the guide.
  const gridTarget=()=>[...q('#channelGrid').querySelectorAll('button')].find(b=>b.dataset.station===collection.key)||q('#channelGrid button')||q('#channelQuery');
  function fillCollection(animate=true){
    const box=q('#channelGrid'),query=q('#channelQuery').value;
    const live=liveGrid(),source=live?studioReceiver.rows(band):lineup;
    collection.source=source;
    const rows=filterChannels(band,'all',query,source);
    q('#channelTitle').textContent=live?'Live TV':'Channels';
    if(live)q('#channelTitle').insertAdjacentHTML('beforeend','<small>'+source.length+'</small>');
    const tool=find('channelGuide'),label=live?'Channel Setup':'TV Guide';
    tool.title=label;tool.setAttribute('aria-label',label);
    tool.innerHTML=icon(live?'Settings2':'CalendarDays')+'<span>'+label+'</span>';
    box.classList.toggle('liveGrid',live);
    box.classList.toggle('reveal',animate);
    const first=rows.find(c=>stationKey(c)===collection.key)||rows[0];
    collection.key=first&&stationKey(first);
    collection.rows=rows;
    find('channelGuide').disabled=!live&&!first;
    box.innerHTML=rows.map(c=>{
      if(live)return '<button class="channelCard" data-go="liveCard" data-station="'+attrText(stationKey(c))+
        '" aria-label="Watch Live · '+attrText(stationLabel(c)+' · '+c.name)+'">'+preview(c)+
        '<span class="channelLine"><strong lang="ja">'+name(c)+'</strong><small>'+stationLabel(c)+'</small></span>'+(eventAt(c)?'<span class="channelProgram" lang="ja">'+title(eventAt(c))+'</span><span class="channelDetail">'+replayOf(c).slot+replayAttributes(c)+'</span>':'')+'</button>';
      const event=eventAt(c),program=c.clip?safe(replayOf(c).title):event?title(event):'No program information';
      const marks=programme(c.clip?broadcastFacts[c.sid]:event).attrs.filter(id=>mediaBadges.group(id)==='Accessibility'||['二','多','多言語','デ','d','HDR','4K'].includes(id));
      return '<button class="channelCard" data-go="card'+c.sid+'" data-station="'+attrText(stationKey(c))+'">'+preview(c)+
        '<span class="channelLine"><strong lang="ja">'+name(c)+'</strong><small>'+stationLabel(c)+'</small></span>'+
        '<span class="channelProgram" lang="ja">'+program+'</span>'+
        '<span class="channelDetail">'+(c.clip?'Replay · '+homeStamp(c):'Guide only · '+guideDay(c))+badges(marks.slice(0,2))+'</span></button>';
    }).join('')||(live&&!source.length?'<p role="status">No saved '+band+' channels. Open Channel Setup to add channels.</p>':'<p role="status">No matching channels.</p>');
    box.scrollTop=0;
  }
  function shelfVisible(visible){
    for(const node of q('#feature').children){
      if(!node.matches('#emblem,#broadcast,#channelPage'))node.inert=!visible;
    }
    q('#shelf').inert=!visible;
    home.classList.toggle('channelsOpen',!visible);
    q('#channelPage').hidden=visible;
    q('#channelPage').inert=visible;
    for(const id of ['all','shelf'])find(id).setAttribute('aria-expanded',!visible);
    q('#library [aria-current]')?.removeAttribute('aria-current');
    find(visible?'home':liveGrid()?'receiver':'all').setAttribute('aria-current','page');
    rotate();
  }
  function expand(entry,restore){
    collection={entry,key:restore?.key};
    home.classList.remove('navOpen');
    leaveFold(true);
    q('#channelQuery').value=restore?.query||'';
    fillCollection();shelfVisible(false);
    focus(liveGrid()&&!collection.rows.length?find('channelGuide'):gridTarget());
    if(restore?.scroll!=null)q('#channelGrid').scrollTop=restore.scroll;
  }
  function collapse(restore=true){
    const {entry}=collection;
    collection=null;shelfVisible(true);
    if(!restore)return;
    if(entry!=='shelf'){
      if(desktop)home.classList.remove('libraryClosed');
      if(!desktop||innerWidth<=820)home.classList.add('navOpen');
    }
    focus(find(entry));
  }
  function gridKey(e,k){
    const el=document.activeElement,query=q('#channelQuery');
    if(el===query){
      if(k==='Tab')return false;
      if(!query.value&&['ArrowLeft','ArrowRight'].includes(k)){
        e.preventDefault();focus(find(k==='ArrowLeft'?'returnShelf':'channelGuide'));return true;
      }
      if(!['Enter','ArrowUp','ArrowDown','Escape'].includes(k))return true;
      e.preventDefault();
      if(k==='Escape'){
        if(query.value){query.value='';fillCollection(false)}
        else collapse();
      }else if(k==='Enter')q('#channelGrid button')?.click();
      else focus(k==='ArrowDown'?gridTarget():find(bandKey()));
      return true;
    }
    if(k==='Escape'||k==='Backspace'){
      e.preventDefault();
      if(home.classList.contains('navOpen'))primary();else collapse();
      return true;
    }
    if(el.closest('#library'))return false;
    if(k==='/'||k==='l'||k==='k'||k==='PageUp'||k==='PageDown'){
      e.preventDefault();
      if(k==='/')focus(query);
      else if(k.startsWith('Page')){
        const box=q('#channelGrid');
        const cards=[...box.querySelectorAll('button')],cols=getComputedStyle(box).gridTemplateColumns.split(' ').length;
        if(!cards.length)return true;
        const rows=Math.max(1,Math.floor(box.clientHeight/(cards[0].offsetHeight+parseFloat(getComputedStyle(box).rowGap))));
        const i=cards.indexOf(gridTarget());
        if(i>=0)focus(cards[clamp(i+(k==='PageUp'?-1:1)*rows*cols,0,cards.length-1)]);
      }
      return true;
    }
    if(!k.startsWith('Arrow'))return false;
    e.preventDefault();
    const dx=+(k==='ArrowRight')-(k==='ArrowLeft'),dy=+(k==='ArrowDown')-(k==='ArrowUp');
    const box=q('#channelGrid'),items=[...box.querySelectorAll('button')];
    const i=items.indexOf(el);
    if(i>=0){
      const cols=getComputedStyle(box).gridTemplateColumns.split(' ').length;
      const next=i+dx+dy*cols;
      if(next<0)focus(dy?find('returnShelf'):find(bandKey()));
      else if(next<items.length)focus(items[next]);
      else if(dy>0)focus(items.at(-1));
    }else if(el.closest('#broadcast')){
      if(dx)switchBand(dx<0?'Terrestrial':'BS',true);
      else if(dy>0)focus(gridTarget());
      else menu();
    }else if(dy)focus(dy>0?gridTarget():find(bandKey()));
    else{
      const tools=[find('returnShelf'),query,find('channelGuide')].filter(b=>!b.disabled);
      focus(tools[clamp(tools.indexOf(el)+dx,0,tools.length-1)]);
    }
    return true;
  }
  // TV collections are part of the menu, not a route to Desktop playback.
  function directory(section,term=''){
    const view=document.createElement('section');
    view.id='directory';view.dataset.section=section;
    view.innerHTML=button('backList','ChevronLeft','Back to menu',find(section).textContent)+
      (section==='search'?'<input type="search" aria-label="Search channels" placeholder="Search channels">':'')+
      '<div class="matches"></div>';
    const input=view.querySelector('input'),box=view.querySelector('.matches');
    function refresh(){
      const rows=filterChannels(band,input?'all':section,input?.value,lineup);
      box.innerHTML=rows.map(c=>'<button data-go="pick'+c.sid+'" data-station="'+attrText(stationKey(c))+'">'+(logo(c)||'<b class="logo">'+stationCode(c)+'</b>')+
        '<span>'+name(c)+'<small>'+stationLabel(c)+(c.clip?' · '+safe(replayOf(c).title)+' · '+clipStamp(c):c.live?'':' · Guide only')+'</small></span></button>').join('')||
        '<p>'+(section==='stars'?'No favorites yet.':'No matching channels.')+'</p>';
    }
    if(input){input.value=term;input.oninput=refresh}
    refresh();q('#library').append(view);
    focus(input||box.querySelector('button')||find('backList'));
    enter(view,{opacity:[0,1],x:[30,0]},.36);
  }
  function backList(){
    const view=q('#directory'),section=view.dataset.section;
    view.remove();focus(find(section));
    for(const item of q('#library').children){
      if(!item.matches('.insignia'))moveView(item,{translate:['-17px 0','0 0'],opacity:[.18,1]},340);
    }
  }
  function directoryKey(e,k){
    const input=q('#directory input');
    if(input&&document.activeElement===input){
      if(!['Enter','Escape','Tab','ArrowUp','ArrowDown'].includes(k))return;
      if(k==='Enter'){e.preventDefault();return q('.matches button')?.click()}
    }
    e.preventDefault();
    if(k==='Escape'||k==='Backspace'||k==='ArrowLeft')return backList();
    if(k==='Enter'||k===' ')return document.activeElement.click();
    if(k==='Tab'||k==='ArrowUp'||k==='ArrowDown'){
      const items=[...home.querySelectorAll('#directory :is(input,button)')];
      const next=items.indexOf(document.activeElement)+(k==='ArrowUp'||e.shiftKey?-1:1);
      focus(items[clamp(next,0,items.length-1)]);
    }
  }
  function action(k,el=find(k)){
    if(k==='receiver')return expand('receiver');
    if(k==='device')return studioReceiver.panel('device',band);
    if(k==='live'){
      const c=studioReceiver.channel(selected());
      const status=studioReceiver.status();
      if(status!=='Connected')return studioReceiver.panel('device',band,{check:status==='Offline'});
      return c?watchLive(c):studioReceiver.panel('setup',band);
    }
    if(k==='liveCard')return watchLive(collection.rows.find(c=>stationKey(c)===el.dataset.station));
    if(k==='backList')return backList();
    if(k==='shelf'||k==='all')return expand(k);
    if(k==='returnShelf')return collapse();
    if(k==='channelGuide')return liveGrid()?studioReceiver.panel('setup',band):schedule();
    if(k==='panel')return toggleLibrary();
    if(el?.dataset.row){
      const row=rails.get(el.dataset.row),c=row.channels[Number(el.dataset.index)];
      if(row.items){light(el);return schedule(c,el)}
      if(c.live)return watchLive(c);
      return stationActions(c).clip?play(c,row.channels):schedule(c,el);
    }
    if(k.startsWith('pick')||k.startsWith('card')){
      const c=stationByKey(el.dataset.station);
      if(!c)return;
      if(c.live)return watchLive(c);
      const directory=q('#directory'),rows=directory?
        filterChannels(band,directory.dataset.section==='search'?'all':directory.dataset.section,directory.querySelector('input')?.value,lineup):collection.rows;
      return stationActions(c).clip?play(c,rows):schedule(c,el);
    }
    if(k.startsWith('station')){
      const c=stationByKey(el.dataset.station);
      if(receiverMode&&c){
        const route=studioReceiver.channel(c);
        if(route)return watchLive(route);
        return studioReceiver.panel('setup',band);
      }
      if(c)return stationActions(c).clip?play(c,slides()):schedule(c,el);
    }
    if(k==='appSettings'){
      clearTimeout(cycle);menuDrawer.dataset.trigger='';drawMenu(true);menuDrawer.showModal();
      inDrawer('area').focus({preventScroll:true});return;
    }
    if(k==='weather'||k==='weatherSummary'||k==='area'){
      if(k==='weather'&&!receiverMode&&!weatherDesk.available)return tell('No saved forecast · Play BS 151 to receive one');
      const rect=el?.getBoundingClientRect();
      const back={weatherReturn:true,band,page:current,id:k==='area'?'appSettings':k,resume:running,anchor:rect?.width?rect:null};
      if(collection)back.grid={entry:collection.entry,query:q('#channelQuery').value,key:collection.key,scroll:q('#channelGrid').scrollTop};
      close(false,false);openBroadcast(true,back,k==='area');
      if(receiverMode&&s.bml)home.classList.add('weatherBackdrop');
      return;
    }
    if(k==='timing'||k==='slideSettings')return showTiming();
    if(k.startsWith('page'))return turn(+k.slice(4));
    if(k==='prev'||k==='next'){
      const dir=k==='prev'?-1:1;
      return turn(page(current+dir),dir);
    }
    if(k==='terrestrial'||k==='bs')return switchBand(k==='bs'?'BS':'Terrestrial',true);
    if(k==='motion'){
      if(!find('motion').hidden){
        if(towerMode())towersPaused=!towersPaused;
        else{
          autoSlides=!autoSlides;
          if(receiverMode||!isGround())bsPaused=!autoSlides;
          if(autoSlides&&document.activeElement.closest('#broadcast,#library'))primary();
        }
        rotate();
      }
      return;
    }
    if(k==='menu')return desktop?toggleLibrary():menu();
    if(receiverMode&&k==='ground')return studioReceiver.panel('setup',band);
    if(k==='ground'&&isGround()&&!collection){primary();clearTimeout(cycle);return reception.show()}
    if(k==='planner'||k==='plans'||k==='saved')return tuner.key(k==='saved'?'files':'p');
    if(k==='inspect')return receiverMode?liveDiagnostics.open():handle('i');
    if(k==='home'){
      if(collection)collapse(false);
      primary();turn(0);
      const row=rails.get('all');
      positions.delete(positionKey('all'));
      row.offset=0;row.move(0);
      [...row.track.children].forEach((card,i)=>{card.tabIndex=i===0?0:-1});
      return;
    }
    if(k==='mode')return changeMode();
    if(k==='play')return play(selected());
    if(k==='save'){
      toggleStar(selected());
      refreshGroups();saveLabel();if(!receiverMode)list();enter(find('save').firstElementChild,{scale:[.5,1.12,1]},.28);return;
    }
    if((k==='guide'||k==='epg')&&liveGrid()){
      const c=collection.rows.find(c=>stationKey(c)===collection.key);
      return c?schedule(c):studioReceiver.panel('setup',band);
    }
    if(k==='guide'||k==='epg')return collection&&!collection.key?focus(q('#channelQuery')):schedule();
    if(['search','clips','stars','recent'].includes(k)){
      if(receiverMode){menu();return directory(k)}
      if(!desktop)return directory(k);
      close();selectList(band,k==='search'?'all':k);setPanel(true);
      if(k==='search')$('search').focus();
    }
  }
  function rail(row,i){
    const cards=row.track.children;
    const stride=cards.length>1?cards[1].offsetLeft-cards[0].offsetLeft:cards[0]?.offsetWidth||1;
    const count=Math.max(1,Math.floor(row.track.clientWidth/Math.max(1,stride)+.08));
    row.offset=clamp(row.offset,Math.max(0,i-count+1),i);
    row.move(-stride*row.offset);
    const offset=row.section.offsetTop-rails.get('all').section.offsetTop;
    q('#shelf').style.setProperty('--shelf-y',offset+'px');
  }
  function sayFocus(c,item){
    const clip=!item&&stationActions(c).clip,event=item?.event||eventAt(c);
    if(c.live){
      q('#story').innerHTML='<div><p class="foldStation">'+stationLabel(c)+(event?'　·　'+name(c):'')+'</p><h1 lang="ja">'+(event?title(event):name(c))+'</h1><p>'+(event?time(event.start)+' – '+time(event.end)+' JST'+badges(programme(event).attrs):'Watch Live')+'</p></div>';
      q('#foldPreview').innerHTML=logo(c)||'<span>'+channelNumber(c)+'</span>';
      return;
    }
    const titleText=clip?safe(replayOf(c).title):event?title(event):'Program unavailable';
    q('#story').innerHTML='<div><p class="foldStation">'+name(c)+' <span>'+stationLabel(c)+'</span></p>'+
      '<h1 lang="ja">'+titleText+'</h1><p>'+ (item?guideDay(c)+' · '+time(event.start)+' – '+time(event.end)+' JST · TV Guide':clip?homeStamp(c)+' · Replay':guideDay(c)+', 2026 · Guide only')+'</p></div>';
    const holder=q('#foldPreview');
    if(item?.imageKind==='frame'&&item.image){
      previewStill.show(holder,item.image,eventKey(c,event),logo(c));
    }else if(clip){
      previewStill.show(holder,'media/'+c.sid+'.jpg',stationKey(c),logo(c));
    }else{
      previewStill.cancel();
      holder.dataset.key='';
      holder.innerHTML=logo(c)||'<span>'+channelNumber(c)+'</span>';
    }
  }
  function leaveFold(restore=true){
    const folding=!!currentFace;
    if(folding)lift(currentFace.row,currentFace.i,0);
    currentFace=null;
    previewStill.cancel();
    if(!q('#foldPreview'))return;
    q('#foldPreview').replaceChildren();
    q('#shelf').style.removeProperty('--shelf-y');
    q('#actions').inert=false;
    home.dataset.phase='showcase';
    home.classList.remove('explore');
    if(folding&&restore){
      change(current,0);
      uiMotion.arrive(q('#story'),-24,true,490,.26);
      uiMotion.arrive(q('#actions'),-14,true,440,.38,50);
    }
  }
  function focusRow(row,i){
    if(row)focus(rowButton(row,i));
  }
  function verticalRow(dy){
    if(!currentFace){if(dy>0)focusRow(rails.get('all'));return}
    const groups=[...rails.values()],i=groups.indexOf(currentFace.row);
    if(i===0&&dy<0)return primary();
    focusRow(groups[i+dy]);
  }
  function light(el){
    if(el.dataset.row)releasePrimer();
    if(collection&&el.dataset.station&&el.closest('#channelGrid'))collection.key=el.dataset.station;
    if(!el.dataset.row){
      if(el.closest('#actions'))heroEntry=el.dataset.go;
      // Keep the Channels heading in place between pointer-down and click.
      if(currentFace&&!(el.dataset.go==='shelf'&&currentRail()?.group==='all'))leaveFold(true);
      return;
    }
    const row=rails.get(el.dataset.row),i=Number(el.dataset.index),c=row?.channels[i];
    if(!c)return;
    if(currentFace?.row===row&&currentFace.i===i)return;
    const previous=currentFace;
    if(previous)lift(previous.row,previous.i,0);
    else {
      const board=q('#billboard');
      // Freeze the carousel only after the new source owns the backdrop.
      // A fast Guide round trip must not pin the previous band's image.
      if(board.lastElementChild&&[...board.children].every(layer=>layer.dataset.band===band)){
        ++scene;
        const still=holdPlate(board);
        requestedOrbit=still.classList.contains('satellite')?still.dataset.src:null;
      }
    }
    currentFace={row,i,c};
    positions.set(positionKey(row.group),cardId(row,i));
    extend(row,i);
    lift(row,i,1);
    for(const [n,card] of [...row.track.children].entries())card.tabIndex=n===i?0:-1;
    rail(row,i);
    const phase=row.group==='all'?'strip':'rows';
    if(home.dataset.phase!==phase)home.dataset.phase=phase;
    home.classList.add('explore');
    sayFocus(c,row.items?.[i]);
    const vertical=previous?.row!==row;
    const goingUp=previous&&vertical&&(row.section.compareDocumentPosition(previous.row.section)&Node.DOCUMENT_POSITION_FOLLOWING);
    const direction=vertical?(goingUp?-1:1):Math.sign(i-previous.i);
    uiMotion.arrive(q('#story'),direction*(vertical?22:16),vertical,vertical?465:385,previous ? .62 : .36);
    uiMotion.arrive(q('#foldPreview'),direction*12,vertical,420,.54);
    if(vertical)uiMotion.cascade(row.track,row.offset);
    rotate();
  }
  // The menu floats over the current surface. Never mount Home, pause the
  // player or rewrite the guide cursor just to show navigation.
  const inDrawer=id=>menuDrawer.querySelector('[data-go="'+id+'"]');
  function drawMenu(settings=false){
    const guideOpen=s.mode==='guide';
    menuDrawer.setAttribute('aria-label',settings?'Settings':'Main menu');
    if(settings){
      const toggle=(id,text)=>'<button data-pref="'+id+'" role="switch" aria-checked="'+guidePrefs[id]+'">'+text+'<i></i></button>';
      menuDrawer.innerHTML='<div class="drawerList">'+button('back','ChevronLeft',home.hidden?'Main menu':'Home')+
        '<h2>Settings</h2><button data-go="area" aria-label="Weather Area">'+weatherDesk.glyph+
        '<span>Weather Area<small>'+safe(weatherDesk.area)+'</small></span>'+icon('ChevronRight')+'</button>'+
        button('channelSetup','Radio','Channel Setup','<span>Channel Setup<small>'+setupStatus()+'</small></span>'+icon('ChevronRight'))+
        '<div class="uiLanguage"><h3 id="languageLabel">Display language</h3>'+
        '<div role="group" aria-labelledby="languageLabel">'+['en','ja'].map(lang=>
          '<button data-language="'+lang+'" lang="'+lang+'" aria-pressed="'+(studioLanguage.code===lang)+'" tabindex="'+(studioLanguage.code===lang?0:-1)+'">'+
          (lang==='ja'?'日本語':'English')+'</button>').join('')+'</div></div>'+
        '<h2>Guide Settings</h2>'+toggle('preview','Video preview')+toggle('shortcuts','Shortcut bar')+
        (toggle('autoScroll','Auto-scroll descriptions')+
        '<p>'+(reduced.matches?'Auto-scroll is paused while Reduce Motion is on.':'Long descriptions scroll slowly after three seconds. Select the text to read it in full.')+'</p>'+
        button('badges','CircleHelp','Badge Guide'))+'</div>';
      (home.hidden?menuDrawer.querySelector('[data-pref=preview]'):inDrawer('area')).focus({preventScroll:true});
      return;
    }
    menuDrawer.innerHTML='<div class="insignia">'+mark+button('panel','PanelLeft','Close menu','')+'</div>'+
      '<div class="drawerList">'+button('search','Search',receiverMode&&!guideOpen?'Search Channels':'Search Programs')+libraryLinks+
      (receiverMode||weatherDesk.available?weatherLink:'')+button('inspect','Settings2','Diagnostics')+'</div>'+
      '<div class="bottom">'+button('settings','Settings2','Settings')+(s.playing?button('watch','Play',guideOpen?'Back to playback':'Now Playing'):'')+
      (desktop?button('mode','Tv','TV Mode'):button('mode','Monitor','Desktop'))+'</div>';
    const here=inDrawer(guideOpen?'epg':'watch');
    here.setAttribute('aria-current','page');
    here.autofocus=true;
  }
  function showMenu(settings=false){
    const trigger=s.mode==='guide'?'guideMenu':desktop?'desktopMenu':'tvMenu';
    menuDrawer.dataset.trigger=trigger;
    $(trigger).setAttribute('aria-expanded','true');
    $('screen').style.cursor='';
    drawMenu(settings);menuDrawer.showModal();
    if(settings)inDrawer("channelSetup").focus({preventScroll:true});
    if(s.mode==='guide')scrollDescription();
  }
  function closeMenu(){
    if(!menuDrawer.open)return;
    $(menuDrawer.dataset.trigger)?.setAttribute('aria-expanded','false');
    menuDrawer.close();
    if(!home.hidden){focus(find('appSettings'));rotate();return}
    if(s.mode==='guide'){
      guideRows.querySelector('.pick')?.focus({preventScroll:true});scrollDescription();
    }
    else if(desktop)controls();
  }
  function menuAction(k){
    if(k==='channelSetup'){
      return studioReceiver.panel('setup',s.guide?.band||(home.hidden?bandOf(s.playing):band));
    }
    if(k==='settings'){
      drawMenu(true);
      uiMotion.arrive(menuDrawer.querySelector('.drawerList'),30,false,465,.37);
      return;
    }
    if(k==='back'){
      if(!home.hidden)return closeMenu();
      drawMenu();inDrawer('settings').focus();
      for(const part of menuDrawer.children)uiMotion.arrive(part,-24,false,430,.46);
      return;
    }
    closeMenu();
    const guideOpen=s.mode==='guide';
    if(k==='panel')return;
    if(k==='area')return home.hidden?openBroadcast(true,null,true):action('area');
    if(k==='epg')return guideOpen?undefined:openGuide();
    if(k==='watch')return guideOpen?backToWatch():undefined;
    if(k==='weather')return openBroadcast(true);
    if(k==='search'&&(!receiverMode||guideOpen))return handle('/');
    if(k==='search'&&desktop&&s.playing){backToWatch();selectList(bandOf(s.playing),'live');setPanel(true);$('search').focus();return}
    if(k==='badges'){
      if(!home.hidden)schedule();
      else if(!guideOpen)openGuide();
      if(s.mode==='guide')handle('?');
      return;
    }
    if(k==='plans'||k==='saved'||k==='inspect')return action(k);
    if(k==='mode'){
      if(!guideOpen)return toggleMode();
      switchLayout(false);s.guide.sidebar=null;render();return;
    }
    const source=guideOpen?s.guide.band:bandOf(s.playing);
    s.mode='watch';s.guide=null;render();
    if(desktop&&s.playing&&['clips','stars','recent'].includes(k)){
      selectList(source,k);setPanel(true);return;
    }
    open({band:source});
    if(k==='all'||k==='receiver')expand(k);
    else if(k!=='home'){menu();directory(k)}
  }
  menuDrawer.addEventListener('click',e=>{
    e.stopPropagation();
    if(!menuDrawer.open)return;
    const b=e.target.closest('button');
    if(b?.dataset.language){
      const lang=b.dataset.language;
      if(lang===studioLanguage.code)return;
      const stored=studioLanguage.select(lang);
      setBadgeLanguage(lang);
      for(const item of menuDrawer.querySelectorAll('[data-language]')){
        item.setAttribute('aria-pressed',item===b);
        item.tabIndex=item===b?0:-1;
      }
      refreshWeatherSummary();
      inDrawer('area').querySelector('small').textContent=weatherDesk.area;
      if(s.mode==='guide'&&s.guide){
        if(receiverMode)delete dayStrip.lastElementChild.dataset.day;
        guide();
      }
      b.focus({preventScroll:true});
      if(!stored)tell('Language applies to this window only.');
      return;
    }
    if(b?.dataset.pref){
      const id=b.dataset.pref;
      toggleGuideView(id);b.setAttribute('aria-checked',guidePrefs[id]);return;
    }
    if(b)return menuAction(b.dataset.go);
    const r=menuDrawer.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeMenu();
  });
  menuDrawer.addEventListener('cancel',e=>{e.preventDefault();closeMenu()});
  menuDrawer.addEventListener('keydown',e=>{
    e.stopPropagation();
    if(e.altKey||e.ctrlKey||e.metaKey)return;
    const key=e.key.length===1?e.key.toLowerCase():e.key;
    e.preventDefault();
    if(e.repeat&&!['ArrowUp','ArrowDown'].includes(key))return;
    if(e.target.dataset.language&&['ArrowLeft','ArrowRight'].includes(key)){
      const item=menuDrawer.querySelector('[data-language="'+(key==='ArrowLeft'?'en':'ja')+'"]');
      item.click();item.focus();return;
    }
    if(['Escape','Backspace','ArrowLeft'].includes(key)&&inDrawer('back'))return menuAction('back');
    if(['Escape','Backspace','ArrowRight','b','\\'].includes(key))return closeMenu();
    if(['Enter',' '].includes(key))return e.target.closest('button')?.click();
    if(['Tab','ArrowDown','ArrowUp','Home','End'].includes(key)){
      const items=[...menuDrawer.querySelectorAll('button:not([tabindex="-1"])')];
      const i=items.indexOf(document.activeElement)+(e.shiftKey||key==='ArrowUp'?-1:1);
      const target=key==='Home'?0:key==='End'?items.length-1:(i+items.length)%items.length;
      items[target].focus({preventScroll:true});items[target].scrollIntoView({block:'nearest'});
    }
  });
  function keys(e){
    if(home.hidden||timing.open||menuDrawer.open||s.diag||e.ctrlKey||e.metaKey||e.altKey)return;
    const k=e.key.length===1?e.key.toLowerCase():e.key;
    front.interruptOpening?.();
    e.stopImmediatePropagation();
    if(receiverMode&&e.repeat&&(k==='Enter'||k===' '&&e.target.tagName!=='INPUT')){e.preventDefault();return}
    if(q('#directory')&&(k!=='t'||e.target.tagName==='INPUT'))return directoryKey(e,k);
    if(collection&&gridKey(e,k))return;
    if(k==='Tab'){
      const overlay=!desktop||innerWidth<700;
      const open=home.classList.contains('navOpen');
      const visible=innerWidth<=820?open:libraryOpen();
      const list=[...home.querySelectorAll('button,#channelQuery')].filter(b=>{
        const inMenu=!!b.closest('#library');
        if(overlay?inMenu!==open:inMenu&&!visible)return false;
        return !b.closest('[inert]')&&b.tabIndex>=0&&!b.hidden&&b.offsetWidth&&getComputedStyle(b).visibility!=='hidden';
      });
      e.preventDefault();focus(list[(list.indexOf(document.activeElement)+(e.shiftKey?-1:1)+list.length)%list.length]);return;
    }
    e.preventDefault();
    const el=document.activeElement, id=el.dataset.go;
    const dx=+(k==='ArrowRight')-(k==='ArrowLeft'),dy=+(k==='ArrowDown')-(k==='ArrowUp');
    if(e.repeat&&!dx&&!dy)return;
    if(k==='Escape'||k==='Backspace'){
      if(home.classList.contains('navOpen')||currentFace!=null)return primary();
      return receiverMode?primary():close();
    }
    if(k==='g')return switchBand(isGround()?'BS':'Terrestrial');
    if(k==='k')return action('motion');
    if(k==='/'&&receiverMode){schedule();if(s.mode==='guide')handle('/');return}
    if(k===','&&!collection)return showTiming();
    if((k==='PageUp'||k==='PageDown')&&!el.closest('#library')&&currentFace==null)return action(k==='PageUp'?'prev':'next');
    if(k==='l')return action('ground');
    if(k==='p')return action('plans');
    if(k==='i')return action('inspect');
    if(k==='t')return action('mode');
    if(k==='b'&&desktop)return toggleLibrary();
    if(k==='e')return action('guide');
    if(receiverMode&&k==='w')return action('weatherSummary',q('#homeWeather'));
    if(k==='Home')return action('home');
    if(k==='f')return handle(k);
    if(k==='Enter'||k===' ')return id?action(id,el):primary();
    if(!dx&&!dy)return;
    if(el.closest('#library')){
      if(dx>0)return primary();
      const items=[...home.querySelectorAll('#library button')].filter(b=>b.offsetWidth);
      return focus(items[clamp(items.indexOf(el)+dy,0,items.length-1)]);
    }
    if(id==='shelf'&&dy)return dy<0?primary():focusRow(rails.get('all'));
    if(currentFace){
      if(dy)return verticalRow(dy);
      const {row,i}=currentFace;
      return focusRow(row,clamp(i+dx,0,row.channels.length-1));
    }
    if(id==='device')return focus(find(dy>0?'play':bandKey()));
    if(el.closest('#broadcast')){
      if(dx>0&&isGround()===false&&find('device')?.offsetWidth)return focus(find('device'));
      if(dx)return switchBand(dx<0?'Terrestrial':'BS',true);
      return dy>0?primary():menu();
    }
    if(dx&&(id==='prev'||id==='next'||id?.startsWith('page')||el.closest('#slideTools')))return action(dx>0?'next':'prev');
    if(el.closest('#slideTools'))return dy>0?focusRow(rails.get('all')):primary();
    if(el===q('#emblem'))return dy>0?primary():menu();
    if(dy>0)return focusRow(rails.get('all'));
    if(dy<0)return focus(find(bandKey()));
    const actions=[...q('#actions').children].filter(b=>!b.hidden),next=actions.indexOf(el)+dx;
    if(next<0&&desktop&&innerWidth>820)return menu();
    if(!actions[next]){turn(page(current+dx),dx);return primary()}
    focus(actions[next]);
  }
  home.addEventListener('focusin',e=>light(e.target));
  home.addEventListener('click',e=>{
    e.stopPropagation();
    if(e.target.closest('#directory input,#channelPage label'))return;
    const el=e.target.closest('button');
    if(q('#directory')&&!e.target.closest('#directory')){primary();return}
    if(el)action(el.dataset.go,el);
    else if(!e.target.closest('#shelfWindow')&&(!collection||home.classList.contains('navOpen')))primary();
  });
  // Drag the open part of the feature; buttons and the glass control keep their own gestures.
  let swipe;
  home.addEventListener('pointerdown',e=>{
    if(collection||!e.isPrimary||e.button||!e.target.closest('#feature')||e.target.closest('button,#broadcast,#shelfWindow'))return;
    swipe={x:e.clientX,y:e.clientY,id:e.pointerId};
    e.target.setPointerCapture(e.pointerId);
  });
  home.addEventListener('pointercancel',()=>{swipe=null});
  home.addEventListener('pointerup',e=>{
    if(e.pointerId!==swipe?.id)return;
    const x=e.clientX-swipe.x,y=e.clientY-swipe.y;
    swipe=null;
    if(Math.abs(x)>Math.max(42,Math.abs(y)*1.6))action(x<0?'next':'prev');
  });
  home.addEventListener('wheel',e=>{
    if(collection||e.target.closest('#library')||performance.now()-wheelAt<145)return;
    wheelAt=performance.now();
    if(currentFace==null&&Math.abs(e.deltaX)>Math.abs(e.deltaY))return action(e.deltaX>0?'next':'prev');
    const dir=Math.sign(e.deltaY||e.deltaX);
    if(!dir)return;
    if(Math.abs(e.deltaX)>Math.abs(e.deltaY)&&currentFace){
      const {row,i}=currentFace;return focusRow(row,clamp(i+Math.sign(e.deltaX),0,row.channels.length-1));
    }
    verticalRow(dir);
  });
  // WebView2 resolves #home to the section after boot, dropping focus to
  // body. Restore the initial target only if nothing else has taken focus.
  addEventListener('pageshow',()=>{
    if(receiverMode&&location.hash==='#home'&&document.activeElement===document.body&&
       !home.hidden&&!home.inert&&!document.querySelector('dialog[open]'))focus(find('live'));
  },{once:true});
  addEventListener('keydown',keys,true);
  // Crossing the breakpoint must not strand keyboard focus in a hidden drawer.
  matchMedia('(max-width:820px)').addEventListener('change',e=>{
    if(!desktop||home.hidden)return;
    const inLibrary=!!document.activeElement.closest('#library');
    if(!e.matches&&inLibrary)home.classList.remove('libraryClosed');
    home.classList.toggle('navOpen',e.matches&&inLibrary);
    if(document.activeElement===find('menu')&&!e.matches&&libraryOpen())focus(find('panel'));
  });
  addEventListener('resize',()=>{
    if(home.hidden)return;
    if(currentFace)rail(currentFace.row,currentFace.i);
    if(!requestedOrbit||requestedOrbit===orbitCamera())return;
    // Do not call change(): a resize must not rewind the slideshow or focus.
    requestedOrbit=orbitCamera();
    showImage(requestedOrbit,'orbit',++scene,0,false);
  });
  const featureSize=new ResizeObserver(()=>{if(!home.hidden&&currentFace)rail(currentFace.row,currentFace.i)});
  new MutationObserver(()=>{
    const feature=q('#feature');if(feature)featureSize.observe(feature);
  }).observe(home,{childList:true});
  reduced.addEventListener('change',()=>{
    if(reduced.matches&&timing.open)timing.close();
    rotate();
  });
  return {open,receiverChanged,showMenu,closeMenu,changeMode,leave:()=>close(false,false),guide:()=>schedule(),fromReception:()=>change(0)};
})();
