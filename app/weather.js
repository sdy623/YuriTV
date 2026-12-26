'use strict';
// BS Asahi's broadcast weather is a dated forecast, not a sensor reading.
// Cache the received broadcast and an optional area identifier, never a search or coordinates.
const weatherDesk=(()=>{
  const cacheKey=receiverMode?'yuri-live-weather-151-v1':'yuri-weather-151-v1',locationKey='yuri-weather-area';
  const sourceKey='yuri-live-weather-broadcast-v1';
  const read=k=>{try{return localStorage.getItem(k)}catch{return null}};
  const write=(k,v)=>{try{if(v==null)localStorage.removeItem(k);else localStorage.setItem(k,v);return true}catch{return false}};
  const stamp=d=>new Date(d+'T00:00:00Z').toLocaleDateString(studioLanguage.locale,{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'});
  const areaNames=document.getElementById('areaNames');
  const configuredAreas=areaNames?JSON.parse(areaNames.textContent):[];
  const localAreas=configuredAreas.length?configuredAreas:window.yuriPost.municipalities();
  const places=()=>source?.locations?.length?source.locations:localAreas;
  const configured=()=>read('yuri-reception-area');
  let source,snapshot,stored=false,sourceStored=false,receiveState='',override=Number(read(locationKey));
  const validSource=v=>v?.version===1&&(!receiverMode||v.origin==='broadcast')&&
    v.source?.sid===151&&v.source.tsid===16400&&Array.isArray(v.locations)&&v.forecasts&&
    typeof v.summary==='string'&&/^\d{4}-\d\d-\d\d$/.test(v.captureDate)&&Number.isFinite(Date.parse(v.captureDate));
  const timed=v=>Date.parse(v?.capturedAt||v?.captureDate)||0;
  const valid=f=>Array.isArray(f?.periods)&&Array.isArray(f.days)&&f.periods.length<=8&&f.days.length<=6&&
    (f.periods.length||f.days.length)&&
    f.periods.every(p=>Number.isFinite(p.tempC)&&Number.isFinite(p.precipMm)&&Number.isInteger(p.code)&&Number.isInteger(p.hour)&&Number.isFinite(Date.parse(p.at)))&&
    f.days.every(d=>Number.isFinite(d.lowC)&&Number.isFinite(d.highC)&&Number.isFinite(d.precipPct)&&Number.isInteger(d.code)&&Number.isFinite(Date.parse(d.date)));
  try{
    const c=JSON.parse(read(cacheKey));
    if(c?.version===1&&(!receiverMode||c.origin==='broadcast')&&c.source?.sid===151&&c.source.tsid===16400&&c.place?.name&&valid(c.report)&&
       /^\d{4}-\d\d-\d\d$/.test(c.captureDate)&&Number.isFinite(Date.parse(c.captureDate))){
      snapshot=c;stored=true;
    }
  }catch{}
  function choose(place,mode){
    if(stored&&snapshot?.place.id===place.id&&snapshot.mode===mode&&snapshot.report===source?.forecasts[place.stationId])return;
    const report=source?.forecasts[place?.stationId];
    if(!valid(report))return;
    const {version,captureDate,capturedAt,source:station,summary,issuedAt,origin}=source;
    const {id,stationId,name,parent,prefecture}=place;
    const rawIcons={};
    for(const p of [...report.periods,...report.days]){
      const uri=source.icons?.[p.code];
      if(/^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(uri))rawIcons[p.code]=uri;
    }
    snapshot={version,captureDate,capturedAt,source:station,issuedAt,summary,mode,origin,place:{id,stationId,name,parent,prefecture},report,rawIcons};
    stored=write(cacheKey,JSON.stringify(snapshot));
  }
  function preferred(){
    const saved=places().find(a=>a.id===override);
    if(saved)return choose(saved,'Saved area');
    const region=configured(),match=region&&window.yuriPost?.search(region,places());
    if(match?.length===1)return choose(match[0],'Reception area');
    if(receiverMode)return;
    const example=places().find(a=>a.id===1310100);
    if(example)choose(example,'Sample area');
  }
  function receive(value){
    if(!validSource(value)||(source&&timed(source)>timed(value))||
       (snapshot&&timed(snapshot)>timed(value)))return false;
    if(source?.capturedAt&&source.capturedAt===value.capturedAt)return false;
    source=value;
    if(receiverMode)sourceStored=write(sourceKey,JSON.stringify(value));
    if(value===window.yuriWeatherArchive&&snapshot?.captureDate===value.captureDate&&
       snapshot.mode==='Saved area'&&snapshot.place.id===override)return;
    preferred();
    if(receiverMode)dispatchEvent(new Event('yuri-broadcast-weather'));
    return true;
  }
  function progress(state){
    if(receiveState===state)return false;
    receiveState=state;return true;
  }
  // The packaged broadcast also supports looking up another area while reading
  // an equally dated cache from another channel. Never use an older source.
  if(receiverMode){
    try{
      const cached=JSON.parse(read(sourceKey));
      if(validSource(cached)){source=cached;sourceStored=true;preferred()}
    }catch{}
  }else if(snapshot&&snapshot.captureDate===window.yuriWeatherArchive?.captureDate)source=window.yuriWeatherArchive;
  const sourceLine=v=>{
    const at=Date.parse(v?.capturedAt);
    const clock=Number.isFinite(at)?new Intl.DateTimeFormat('en-GB',{
      timeZone:'Asia/Tokyo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(at)+' JST':'';
    return 'BS Asahi · BS 151 · '+stamp(v.captureDate)+(clock?' · '+clock:'');
  };
  function start(b){
    if(source&&snapshot?.mode!=='Saved area')preferred();
    const now=Date.now();
    const active=receiverMode?snapshot?.report.periods.findIndex(p=>Date.parse(p.at)<=now&&now<Date.parse(p.at)+10800000):-1;
    b.hour=Math.max(active||0,0);b.zone=1;b.picking=false;b.choices=[];b.choice=0;
  }
  const cloud='<path d="M8 25a6 6 0 0 1-.7-12 9 9 0 0 1 17.4 1A5.5 5.5 0 0 1 24 25Z" fill="#fff"/>';
  const rain='<path d="M10 23l-2 5m9-5-2 5m9-5-2 5" fill="none" stroke="#70d3ff" stroke-width="2.7" stroke-linecap="round"/>';
  const snow='<path d="M10 25h.1M16 29h.1M22 25h.1" stroke="white" stroke-width="3.8" stroke-linecap="round"/>';
  const sun='<g fill="#ffd55a"><circle cx="16" cy="16" r="8.6"/><path d="M16 1v3m0 24v3M1 16h3m24 0h3M5.4 5.4l2.1 2.1m17 17 2.1 2.1M5.4 26.6l2.1-2.1m17-17 2.1-2.1" stroke="#ffd55a" stroke-linecap="round" stroke-width="2.3"/></g>';
  const moon='<path fill="#fff0be" d="M20 2a14 14 0 1 0 10 19A13 13 0 0 1 20 2Z"/>';
  const shape=(n,night)=>n===1?(night?moon:sun):n===2?cloud:'<g transform="translate(1 -3) scale(.94)">'+cloud+'</g>'+(n===3?rain:snow);
  const names=['','Clear','Cloudy','Rain','Snow'];
  function symbol(code,night=false){
    const n=Math.floor(code/10)%10,m=code%10;
    if(!names[n]||(m&&!names[m])||code>299){
      const uri=snapshot.rawIcons?.[code];
      return uri&&/^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(uri)?
        '<img class="wxIcon" alt="Broadcast symbol '+code+'" src="'+uri+'">':'';
    }
    const label=names[n]+(m?(code<200?' then ':' and ')+names[m]:'');
    const pair='<g transform="translate(1 0) scale(.78)">'+shape(n,false)+'</g><g transform="translate(20 8) scale(.72)">'+shape(m,false)+'</g>';
    return '<svg class="wxIcon" role="img" aria-label="'+label+'" viewBox="0 0 '+(m?44:32)+' 32">'+(m?pair:shape(n,night))+'</svg>';
  }
  const geoGlyph='<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M21 3 14 21c-.4.9-1.5.8-1.8-.2L10 14l-6.9-2.1c-1-.3-1.1-1.5-.2-1.9L20 2.4c.7-.3 1.3 0 1 .6Z"/></svg>';
  const label=l=>receiverMode&&studioLanguage.code==='en'&&window.yuriPost?.english?.(l)||[l.parent||l.prefecture,l.name].filter(Boolean).join(' ');
  const hour=p=>String(p.hour).padStart(2,'0')+':00';
  const night=p=>p.hour>=18||p.hour<6;
  const picked=(n,b)=>b.zone===n?' data-current':'';
  function panel(b){
    if(b.picking)return picker();
    if(!snapshot)return receiverMode?receivePanel():'<div class="wxNote" id="articleText">'+safe(asahi.weather)+'</div>';
    const {place,mode,report,summary}=snapshot;
    if(b.reading)return '<div id="articleText"><small>'+(receiverMode?sourceLine(snapshot):'BS Asahi · '+stamp(snapshot.captureDate))+'</small><h3>National Outlook</h3><p lang="ja">'+safe(summary)+'</p></div>';
    const {periods,days}=report,p=periods[b.hour]||periods[0];
    const min=Math.min(...days.map(x=>x.lowC)),span=Math.max(...days.map(x=>x.highC))-min||1;
    const slots=periods.map((v,i)=>'<button data-hour="'+i+'" aria-pressed="'+(i===b.hour)+'"><small>'+hour(v)+'</small>'+
      symbol(v.code,night(v))+'<strong>'+v.tempC+'°</strong></button>').join('');
    const week=days.map(v=>{
      const dow=new Date(v.date+'T00:00:00Z').toLocaleDateString(studioLanguage.locale,{timeZone:'UTC',weekday:'short'});
      return '<div class="wxDay"><b>'+dow+'</b><small>'+Number(v.date.slice(8))+'</small>'+symbol(v.code)+
        '<span class="wxChance">'+v.precipPct+'%</span><span>'+v.lowC+'°</span><i><em style="left:'+((v.lowC-min)/span*100)+'%;width:'+((v.highC-v.lowC)/span*100)+'%"></em></i><strong>'+v.highC+'°</strong></div>';
    }).join('');
    return '<div id="wxScroll"><section class="wxHero"><button id="wxPlace" data-bkey="l"'+picked(0,b)+' aria-label="Change weather area" title="Change area · L">'+geoGlyph+
      '<span lang="ja">'+safe(label(place))+'</span>'+icon('ChevronDown')+'</button>'+
      (p?'<div class="wxTemp"><strong>'+p.tempC+'°</strong><div>'+symbol(p.code,night(p))+' '+(names[p.code/10]||'')+'</div></div>'+
        '<div class="wxTime">'+(receiverMode?'Forecast':'')+(receiverMode?'　·　':'')+safe(mode)+'　·　'+Number(p.at.slice(5,7))+'/'+p.dayOfMonth+' '+hour(p)+' JST　·　'+p.precipMm+' mm</div>':'')+'</section>'+
      (periods.length?'<section class="wxCard"'+picked(1,b)+'><h3>'+icon('Clock3')+'3-Hour Forecast</h3><div class="wxHours">'+slots+'</div></section>':'')+
      (days.length?'<section class="wxCard wxDays"><h3>'+icon('CalendarDays')+days.length+'-Day Forecast</h3>'+week+'</section>':'')+
      (receiverMode?'<div class="wxReceipt">Received · '+sourceLine(snapshot)+'</div>':'')+
      '</div>';
  }
  function receivePanel(){
    if(source)return '<div id="articleText" class="wxOutlook"><div class="wxReceipt">'+
      (sourceStored?'Saved offline':'Received · this session')+' · '+sourceLine(source)+'</div>'+
      '<h3>National Outlook</h3><p lang="ja">'+safe(source.summary)+'</p>'+
      '<button class="wxAreaChoice" data-bkey="l">'+geoGlyph+'Choose Weather Area</button></div>';
    const c=s.playing;
    const compatible=c?.band==='BS'&&c.onid===4&&c.tsid===16400&&c.sid===151;
    const active=c?.live&&!s.pending&&studioReceiver.state.phase==='playing';
    const labelSource=c?.live?stationLabel(c):'';
    const [label,detail]=active ? (
      receiveState==='unavailable'?['No supported data service',labelSource+' is not carrying a supported data broadcast. Watch BS Asahi (BS 151) to receive a supported forecast.']:
      receiveState==='receiving'||receiveState==='ready'?(compatible?
        ['Waiting for weather data','The data service was detected. Keep BS Asahi playing while the forecast arrives.']:
        ['Data broadcast detected',labelSource+' may show weather in its own Data Broadcast page (D). Yuri TV has not decoded a forecast to save from this station.']):
      receiveState==='error'?['Could not read broadcast data','Check the receiver if the data broadcast doesn’t arrive.']:
        ['Checking '+labelSource+'…','Keep the channel playing while Yuri TV checks for broadcast weather.']
    ):['No forecast received',studioReceiver.state.connected?
      'Open Live TV and watch BS Asahi (BS 151). When the station broadcasts a forecast, Yuri TV saves it automatically.':
      'Connect your receiver and watch BS Asahi (BS 151) in Live TV. A received forecast can be read here offline.'];
    return '<div class="wxState" role="status"><span class="wxAntenna">'+icon('Radio')+'</span>'+
      '<h3>'+safe(label)+'</h3><p>'+safe(detail)+'</p></div>';
  }
  function picker(){
    return '<section class="wxPicker"><h3>Weather Area</h3><label>'+icon('Search')+
      '<input type="text" inputmode="search" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" id="wxQuery" aria-label="Postal code or city" placeholder="Postal code or city" maxlength="60"></label>'+
      '<small>Only your forecast area is saved. Postal search works offline.</small>'+
      '<button id="wxLocate" data-bkey="locate">'+geoGlyph+'Use Location Services</button>'+
      '<small>Your device may use a network to locate you. Yuri TV matches areas locally.</small>'+
      '<div id="wxStatus" role="status"></div><div id="wxResults"></div>'+
      '<button id="wxForget" data-bkey="default">Reset to reception area</button></section>';
  }
  function showPlaces(b,rows,note){
    $('wxStatus').textContent=note;
    b.choices=rows;b.choice=0;
    $('wxResults').innerHTML=rows.map((l,i)=>'<button data-place="'+i+'" aria-pressed="'+(i===0)+'"><span lang="ja">'+safe(label(l))+'</span>'+icon('ChevronRight')+'</button>').join('');
    $('wxResults').scrollTop=0;
  }
  function locate(b){
    const input=$('wxQuery');
    input.value='';
    const token={};
    const active=()=>s.bml===b&&input===$('wxQuery')&&b.locating===token;
    const manual=()=>{
      if(!active())return;
      b.locating=false;
      showPlaces(b,[],'Location unavailable. Try a postal code or city.');
      input.focus({preventScroll:true});
    };
    if(b.locating)return;
    b.locating=token;
    showPlaces(b,[],'Finding nearby areas…');
    if(!navigator.geolocation||!window.yuriGeo)return manual();
    navigator.geolocation.getCurrentPosition(({coords})=>{
      if(!active())return;
      const rows=window.yuriGeo.nearby(coords.latitude,coords.longitude,places()).map(v=>v.place);
      if(!rows.length)return manual();
      b.locating=false;
      showPlaces(b,rows,'Nearby areas · Approximate. Choose your area.');
      input.focus({preventScroll:true});
    },manual,{enableHighAccuracy:false,timeout:8000,maximumAge:300000});
  }
  function matches(){
    const b=s.bml,q=$('wxQuery').value.normalize('NFKC').trim(),zip=q.replace(/[〒\sー‐‑−-]/g,'');
    b.locating=false;
    let note='',rows=[];
    if(!places().length)note='Area list unavailable.';
    else if(!window.yuriPost)note='Local address index unavailable.';
    else if(/^\d+$/.test(zip)){
      if(zip.length!==7)note='Enter all 7 digits.';
      else{
        const result=window.yuriPost.lookup(zip,places());
        rows=result.matches;
        note=!result.valid?'Code not listed. Try a city or ward.':!rows.length?'No forecast area for this code. Try a city.':rows.length>1?'Choose your area.':'Matching area';
      }
    }else if(q){
      rows=window.yuriPost.search(q,places());
      note=rows.length?'Matching areas':'No matching area. Try a postal code.';
    }else{
      const region=configured(),local=region?window.yuriPost.search(region,places()):[];
      const defaults=[override||snapshot?.place.id,1310100,110100,2712700,4013200,4720100].map(id=>places().find(l=>l.id===id)).filter(Boolean);
      rows=[...new Map([...local,...defaults].map(l=>[l.id,l])).values()];
      note=local.length?'Reception area & suggestions':'Suggested areas';
    }
    showPlaces(b,rows,note);
  }
  function pick(b,i){
    const place=b.choices[i];if(!place)return;
    override=place.id;write(locationKey,override);choose(place,'Saved area');
    if(receiverMode)dispatchEvent(new Event('yuri-broadcast-weather'));
    start(b);
  }
  function navigate(b,k){
    if(k==='locate'){locate(b);return false}
    if(k==='default'){
      override=0;write(locationKey,null);
      if(receiverMode){snapshot=null;stored=false;write(cacheKey,null)}
      preferred();start(b);
      if(receiverMode)dispatchEvent(new Event('yuri-broadcast-weather'));
      return true;
    }
    if(b.picking){
      const input=$('wxQuery');
      if(['Escape','d'].includes(k)){b.picking=false;b.zone=1;return true}
      if(k==='Enter'){if(!b.choices.length)return false;pick(b,b.choice);return true}
      if(/^\d$/.test(k)||k==='Backspace'){
        input.value=k==='Backspace'?input.value.slice(0,-1):input.value+k;
        input.focus({preventScroll:true});matches();
      }
      if((k==='ArrowUp'||k==='ArrowDown')&&b.choices.length){
        const list=$('wxResults').children;
        list[b.choice].setAttribute('aria-pressed','false');
        b.choice=clamp(b.choice+(k==='ArrowDown'?1:-1),0,b.choices.length-1);
        list[b.choice].setAttribute('aria-pressed','true');
        list[b.choice].scrollIntoView({block:'nearest'});
      }
      return false;
    }
    if(k==='l'||k==='Enter'&&b.zone===0){b.picking=true;return true}
    if(k==='ArrowUp'||k==='ArrowDown'){b.zone=clamp(b.zone+(k==='ArrowDown'?1:-1),0,2);return true}
    if(k==='ArrowLeft'||k==='ArrowRight'){
      const n=snapshot?.report.periods.length||0;
      if(!n)return false;
      b.hour=(b.hour+(k==='ArrowRight'?1:n-1))%n;b.zone=1;return true;
    }
    if(k==='Enter'){b.reading=true;return true}
    return false;
  }
  function after(b){
    const input=$('wxQuery');
    if(input){input.oninput=matches;matches();input.focus({preventScroll:true});return}
    const scroll=$('wxScroll');
    if(scroll){
      if(b.zone===1)scroll.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
      scroll.scrollTop=b.zone===2?scroll.scrollHeight:0;
    }
  }
  // Use one station-defined representative per forecast zone, not the
  // user's typed code, coordinates or device geolocation.
  function stationArea(){
    const place=places().find(x=>x.id===(override||snapshot?.place.id));
    const first=place?.postalRanges?.[0]?.[0];
    return first==null?'':String(first).padStart(7,'0');
  }
  function summaryReceipt(v){
    const parts=sourceLine(v).split(' · ');
    return '<span>'+parts.slice(0,2).join(' · ')+'</span><span>'+parts.slice(2).join(' · ')+'</span>';
  }
  function summary(){
    const report=snapshot?.report;
    if(!report){
      const place=places().find(a=>a.id===override);
      const hint=source?(sourceStored?'Forecast saved · Choose area':'Received · Choose area'):'No forecast received';
      return '<span class="weatherSummaryIcon">'+weatherDesk.glyph+'</span><span class="weatherSummaryText"><b>'+
        (place?safe(label(place)):'Weather')+'</b><small>'+hint+'</small>'+
        (source?'<small class="weatherSummaryReceipt">'+summaryReceipt(source)+'</small>':'')+'</span>';
    }
    const now=Date.now(),todayJst=new Date(now+9*3600000).toISOString().slice(0,10);
    const fresh=report.periods.findLast(p=>Date.parse(p.at)<=now&&now<Date.parse(p.at)+10800000);
    const observation=report.observation;
    const instant=Date.parse(observation?.at);
    const observed=Number.isFinite(observation?.tempC)&&instant<=now&&now-instant<=10800000;
    const daily=[report.today,...report.days].find(d=>d?.date===todayJst);
    const code=observed&&Number.isInteger(observation.code)?observation.code:fresh?.code??daily?.code;
    const terms=(n=>names[n]||'')(Math.floor(code/10)%10);
    const range=daily&&Number.isFinite(daily.highC)&&Number.isFinite(daily.lowC)?
      daily.lowC+'°–'+daily.highC+'°':'';
    const old=!fresh&&!daily&&!observed;
    return '<span class="weatherSummaryIcon">'+(Number.isInteger(code)?symbol(code,fresh&&night(fresh))||weatherDesk.glyph:weatherDesk.glyph)+
      '</span><span class="weatherSummaryText"><small>'+safe(label(snapshot.place))+
      '</small><b class="weatherSummaryRange">'+safe([observed?observation.tempC+'°':'',range].filter(Boolean).join(' · ')||
        (old?'Saved forecast':terms||'Forecast'))+'</b></span>';
  }
  function atmosphere(now=Date.now()){
    const active=snapshot?.report.periods.findLast(p=>Date.parse(p.at)<=now&&now<Date.parse(p.at)+10800000);
    const day=[snapshot?.report.today,...(snapshot?.report.days||[])].find(d=>d?.date===new Date(now+9*3600000).toISOString().slice(0,10));
    const detail=active||day;
    if(!detail)return null;
    const condition=detail.thunderstorm===true?'storm':
      ['','clear','cloudy','rain','snow'][Math.floor(detail.code/10)%10];
    if(!condition)return null;
    return weatherAtmosphereConfig(condition,now);
  }
  return {start,receive,progress,panel,after,navigate,pick,stationArea,summary,atmosphere,get received(){return !!source||!!snapshot},
    glyph:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M8 20a4 4 0 1 1 .2-8 6 6 0 0 1 11.5 1A3.5 3.5 0 0 1 19 20Z M4.5 10A4.5 4.5 0 0 1 12 6M8 1v1M2 4l1 1M1 9h1"/></svg>',get available(){return !!snapshot},
    get area(){
      if(receiverMode){
        const place=places().find(p=>p.id===override);
        return place?label(place):'Postal code or location';
      }
      return !snapshot||snapshot.mode==='Sample area'?'Postal code or location':label(snapshot.place)},
    get sample(){return snapshot?.mode==='Sample area'},
    get date(){return snapshot?stamp(snapshot.captureDate):'Dec 12, 2026'},
    get receipt(){const value=snapshot||source;return value?sourceLine(value):''},
    get saved(){return stored||sourceStored},get phase(){
      if(!receiverMode)return '';
      const hour=(new Date().getUTCHours()+9)%24;
      return hour<5||hour>=20?'night':hour<7||hour>=17?'twilight':'day';
    },get sky(){
      if(!receiverMode){
        const p=snapshot?.report.periods[s.bml?.hour||0];
        return !p?'plain':night(p)?'night':({10:'clear',20:'cloudy',30:'rain',40:'snow'})[p.code];
      }
      return atmosphere()?.condition||'plain';
    }};
})();


// Adapt the MIT WeatherScene core without exposing data, location or the video
// stage to it. Visual twilight is a local-time palette, not an almanac.
function weatherAtmosphereConfig(condition, now){
  const minutes=Math.floor(now/60000+540)%1440;
  const rise=minutes>=300&&minutes<420,fall=minutes>=1020&&minutes<1200;
  const wet=condition==='rain'||condition==='snow';
  return {condition,intensity:wet?'medium':'light',fidelity:wet?'rich':'subtle',time:minutes<300||minutes>=1200?'night':'day',
    celestialEvent:rise?'sunrise':fall?'sunset':'none',celestialProgress:rise?(minutes-300)/120:fall?(minutes-1020)/180:0,
    transitionMs:1100};
}
const weatherBackdrop=(()=>{
  let renderEntry;
  function stop(){
    if(!renderEntry)return;
    const e=renderEntry;renderEntry=null;
    cancelAnimationFrame(e.raf);
    e.scene?.destroy();e.node.remove();
    delete e.panel.dataset.ambience;
  }
  async function sync(panel, config){
    if(!config||reduced.matches){stop();return}
    const key=JSON.stringify(config);
    if(renderEntry?.panel===panel){
      const e=renderEntry;
      if(e.key!==key){e.key=key;e.config=config;e.scene?.set(config)}
      return;
    }
    stop();
    const node=document.createElement('div');
    node.className='weatherCanvas';node.setAttribute('aria-hidden','true');panel.parentElement.append(node);
    const e=renderEntry={panel,node,key,config,raf:0};
    try{
      const {WeatherScene}=await import('./assets/weather-animations.esm.js');
      if(renderEntry!==e||!panel.isConnected||reduced.matches)return;
      // WeatherScene v1.1.1 uses CSS pixel dimensions for the 2D backing store
      // (DPR=1). Its manual mode leaves timestamp and frame rate to Yuri TV.
      const scene=e.scene=new WeatherScene(node,{manual:true});
      scene.set(e.config);
      let last=performance.now();
      panel.dataset.ambience='canvas';
      const draw=now=>{
        if(renderEntry!==e)return;
        if(!panel.isConnected||reduced.matches){stop();return}
        if(now-last>=32){
          if(!document.hidden)scene.advance(1,Math.min(.05,(now-last)/1000));
          last=now;
        }
        e.raf=requestAnimationFrame(draw);
      };
      e.raf=requestAnimationFrame(draw);
    }catch{if(renderEntry===e)stop()} // Static CSS palette stays usable on this host.
  }
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change',e=>{if(e.matches)stop()});
  return {sync,stop};
})();
