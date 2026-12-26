'use strict';
(()=>{
  const dialog=document.getElementById('channelSetup');
  if(!dialog)return;
  const icon=window.fx.icon, $=id=>dialog.querySelector('#'+id);
  const reduced=matchMedia('(prefers-reduced-motion:reduce)');
  const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const captions={BS:'BS Satellite',Terrestrial:'Terrestrial'};
  const rows=(band)=>state?.channels?.[band]??[];
  const groundScan=()=>state.dual&&(state.localTuner||['known','uhf'].includes(state.tScan)&&state.tTotal>0);
  const hasKnown=()=>state.tScan==='uhf'&&state.tKnown>0;
  const frequencyLabel=count=>count+' frequenc'+(count===1?'y':'ies');
  const channelLabel=count=>count+' channel'+(count===1?'':'s');
  const number=r=>r.band==='BS'?'BS '+r.sid:r.number?'CH'+esc(r.number):'SID '+r.sid;
  const leaveBlocked=()=>['scanning','stopping','review','empty'].includes(state?.phase);
  const btn=(id,label,glyph='',style='',disabled=false)=>'<button type="button" id="'+id+'" class="rsButton '+style+'"'+
    (disabled?' disabled':'')+'>'+(glyph?icon(glyph):'')+esc(label)+'</button>';
  const actions=(...items)=>'<div class="rsActions">'+items.join('')+'</div>';
  const heading=(label,title,text='')=>'<header class="rsIntro">'+(label?'<p class="rsLabel">'+esc(label)+'</p>':'')+'<h2 id="receiverSetupTitle" tabindex="-1">'+
    esc(title)+'</h2>'+(text?'<p class="rsLead">'+esc(text)+'</p>':'')+'</header>';
  const focus=el=>el?.focus({preventScroll:true});
  let page='',view='setup',band='BS',scanMode='',state,opener,openerHost,openerSelector,inFlight='';
  let lastRevision,lastPhase,lastError,lastMessage,refreshPage,closing;
  function notice(message){
    const node=$('receiverSetupNotice');
    if(node)node.textContent=message??'';
  }
  function frame(name,html,target){
    page=name;dialog.dataset.page=name;
    dialog.setAttribute('aria-labelledby','receiverSetupTitle');
    const area=name==='device'||(name==='reading'&&view==='device')?'Receiver':'Channel Setup';
    dialog.innerHTML='<div class="rsSurface"><div class="rsTop"><div class="rsPath">'+icon('Settings2')+
      '<span>Settings</span>'+icon('ChevronRight')+'<b>'+area+'</b></div>'+
      (leaveBlocked()?'':'<button type="button" id="receiverSetupClose" class="rsClose" aria-label="Close '+area+'">'+icon('X')+'</button>')+
      '</div><section class="rsContent">'+html+'<p id="receiverSetupNotice" class="rsNotice" role="status"></p></section></div>';
    dialog.scrollTop=0;
    if(dialog.open)focus($(target)??$('receiverSetupTitle'));
  }
  const tunerButton=()=>state.drivers?btn('tuners','TV Tuners','Radio','',
    !['initial','ready','error'].includes(state.phase)):'';
  const tunerName=d=>[d.family!=='BonDriver'&&d.family,d.mode||d.arch,d.name,d.captureName].filter(Boolean).map(esc).join(' · ');
  let bdaMode='ISDB-T';
  let bdaChoice;
  function selectBda(id,capture){
    band=bdaMode==='BS'?'BS':'Terrestrial';
    command('chooseBDA',{band,mode:bdaMode,id,capture});
  }
  function bdaOutputs(id){
    bdaChoice=id;
    const outputs=state.bdaDevices.filter(d=>d.capture);
    if(!outputs.length)return selectBda(id);
    const item=state.bdaDevices.find(d=>d.id===id);
    frame('bdaOutput',heading(item.name,'Transport output','Choose direct output unless the tuner needs a separate capture filter.')+
      '<div class="rsTunerGroup">'+[null,...outputs].map((d,i)=>
        '<button class="rsTuner" id="output'+i+'" data-output="'+esc(d?.id||'')+'"><span class="rsBandIcon">'+icon('Radio')+
        '</span><span><b>'+esc(d?.name||'Direct TS output')+'</b></span>'+icon('ChevronRight')+'</button>').join('')+'</div>'+
      actions(btn('backOutputs','Back','ChevronLeft')),'output0');
  }
  function bdaDevices(target=''){
    const devices=(state.bdaDevices||[]).filter(d=>!d.capture);
    const modes=['ISDB-T','6MHz','BS'];
    const tab=(key,i)=>'<button id="profile'+i+'" data-profile="'+key+'" aria-pressed="'+(bdaMode===key)+'">'+
      ['Terrestrial','6 MHz compat.','BS'][i]+'</button>';
    const hint=bdaMode==='BS'?'ISDB-S · Japanese BS satellite, TSID selection.':
      bdaMode==='6MHz'?'Compatibility mode for terrestrial tuners using a DVB-T profile.':'ISDB-T · UHF 13–52';
    frame('bda',heading('Windows BDA','Choose a tuner','Select a broadcast source, then a Windows tuner.')+
      '<div class="rsProfiles" role="group" aria-label="Broadcast source">'+modes.map(tab).join('')+'</div>'+
      '<p class="rsFine">'+esc(hint)+'</p>'+
      (devices.length?devices.map((d,i)=>'<button class="rsTuner" id="bdaIndex'+i+'" data-bda="'+esc(d.id)+'">'+
        '<span class="rsBandIcon">'+icon('Radio')+'</span><span><b>'+esc(d.name)+'</b></span>'+icon('ChevronRight')+'</button>').join(''):
        '<p class="rsLead">No Windows BDA tuners found. Check the driver or use BonDriver.</p>')+
      '<p class="rsFine">For PX-W3U4 with the vendor driver, choose BonDriver_BDA with IT35 instead.</p>'+
      actions(btn('findBDA','Refresh','RotateCcw'),btn('backBDA','Back','ChevronLeft')),target||'profile'+modes.indexOf(bdaMode));
    notice(state.message);
  }
  function tuners(target=''){
    const local=state.localTuner,slots=state.drivers,blocked=state.tunerBlocked;
    const slot=key=>{
      const driver=slots[key];
      return '<button class="rsTuner" id="pick'+key+'"'+(blocked?' disabled':'')+'>'+
        '<span class="rsBandIcon">'+icon('Radio')+'</span><span><b>'+key+'</b><small>'+
        (driver?tunerName(driver):'Choose a driver')+'</small>'+
        (driver?.missing?.length?'<small class="rsMissing"><span>Check files</span> · '+driver.missing.map(esc).join(', ')+'</small>':'')+'</span>'+
        (driver&&local?'<small class="rsCount">'+rows(key).length+' saved</small>':'')+icon('ChevronRight')+'</button>';
    };
    frame('tuners',heading('','Choose a tuner','Select a trusted BonDriver DLL for each source or choose a tuner below.')+
      '<div class="rsTunerGroup">'+slot('Terrestrial')+slot('BS')+'</div>'+
      '<p class="rsFine">Yuri TV reads the matching .ch2 file without modifying it.</p>'+
      '<button id="findBDA" class="rsTuner"'+(blocked?' disabled':'')+'><span class="rsBandIcon">'+icon('Radio')+
      '</span><span><b>Windows BDA</b><small>Find Windows tuners · Preview</small></span>'+icon('ChevronRight')+'</button>'+
      '<button id="pairedTuner" class="rsTuner"'+(blocked?' disabled':'')+'><span class="rsBandIcon">'+icon('Tv')+
      '</span><span><b>LibreYuri</b><small>Network receiver</small></span>'+
      icon(!local&&state.connected?'Check':'ChevronRight')+'</button>'+
      (blocked?'<p class="rsFine">Finish or cancel scheduled recordings before changing tuners.</p>':'')+
      actions(!local&&Object.keys(slots).length?btn('useDrivers','Use saved tuners','Radio','rsPrimary',blocked):'',
        local?btn('setup','Channel Setup','Settings2','rsPrimary',state.phase!=='ready'):'',
        btn('receiverSetupBack','Done')),blocked?'receiverSetupBack':target||'pickTerrestrial');
    notice(state.message);
  }
  function setup(){
    view='setup';
    const choice=(key,info,art,saved,disabled=false)=>'<button type="button" id="set'+key+
      '" class="rsChoice"'+(disabled?' disabled':'')+'><img src="'+art+'" alt="">'+
      (saved?'<span class="rsSaved">'+icon('Check')+saved+' saved</span>':'')+
      '<span class="rsChoiceCopy"><b>'+key+'</b><small>'+esc(info)+'</small></span>'+icon('ChevronRight')+'</button>';
    const terrestrialSaved=rows('Terrestrial').length,bsSaved=rows('BS').length,returning=bsSaved+terrestrialSaved>0;
    const groundInfo=!state.dual?(state.localTuner?'Choose a driver':'Not supported'):terrestrialSaved?'View channel list':
      groundScan()?'Scan for channels':state.imports?'Import '+channelLabel(state.imports):'No list on this PC';
    const nhkInfo=!state.includeNHK?'Include NHK in channels and TV Guide.':
      state.nhkRestored?'From the local channel list. Reception not verified.':
      state.nhkAvailable?'Included in channels and TV Guide.':'No NHK channels saved. Scan the broadcast source.';
    const toggle='<button id="includeNHK" role="switch" aria-checked="'+(state.includeNHK===true)+
      '" aria-labelledby="nhkTitle" aria-describedby="nhkInfo"'+(state.available?'':' disabled')+'>'+
      '<span><b id="nhkTitle">Receive NHK broadcasts</b><small id="nhkInfo">'+nhkInfo+'</small></span><i aria-hidden="true"></i></button>';
    frame('setup',heading('',returning?'Manage channels':'Find your channels',
      'Choose a broadcast source to manage its channel list.')+
      '<div class="rsChoices">'+choice('Terrestrial',groundInfo,'media/sky-dither.png',terrestrialSaved,!state.dual&&!state.localTuner)+
      choice('BS',state.localTuner?(state.drivers.BS?bsSaved?'View channel list':'Scan for channels':'Choose a driver'):
        bsSaved?'Scan for changes':'Scan '+state.total+' satellite frequencies','art/lenses/standard.jpg',bsSaved)+'</div>'+
      toggle+actions(tunerButton(),btn('receiverSetupBack',returning?'Done':'Not Now')),inFlight==='includeNHK'?'includeNHK':'set'+(state.dual?band:'BS'));
  }
  function scanFailure(source,current=false){
    const last=state.lastScan;
    if(!last||source&&last.band!==source)return '';
    const count=Number.isInteger(last.total)&&last.total>0?
      (last.done??0)+' of '+last.total+' checked':'';
    return '<div class="rsRoute rsScanIssue">'+icon('Info')+'<span>'+(current?'Scan details':'Last scan stopped')+'<small>'+
      esc([captions[last.band],last.carrier,count].filter(Boolean).join(' · '))+'</small>'+
      '<small>'+esc(last.error)+'</small>'+ (last.code?'<code>'+esc(last.code)+'</code>':'')+'</span></div>';
  }
  function syncReport(){
    const skipped=state.unverified??[],withheld=state.withheld??[];
    if(state.band!=='Terrestrial'||state.importing||(!skipped.length&&!withheld.length))return '';
    const fec=skipped.filter(label=>label.includes('(FEC)'));
    const sync=skipped.filter(label=>!label.includes('(FEC)'));
    const start='<div class="rsRoute rsScanIssue">'+icon('Info')+'<span>';
    return (skipped.length?start+frequencyLabel(skipped.length)+' not verified'+
      (sync.length?'<small>TMCC frame marker · '+esc(sync.join(', '))+'</small>':'')+
      (fec.length?'<small>Error correction · '+esc(fec.join(', '))+'</small>':'')+'</span></div>':'')+
      (withheld.length?start+'Channels withheld by receiver<small>'+esc(withheld.join(', '))+'</small></span></div>':'');
  }
  function confirmScan(target='setup'){
    const ground=band==='Terrestrial',saved=rows(band).length;
    if(state.localTuner){
      const driver=state.drivers[band];
      if(!driver)return tuners('pick'+band);
      frame('confirm',heading(captions[band],'Scan for channels',driver.mode?'Review the channels before saving.':'Check the channels listed by this driver. Your TVTest files will not change.')+
        '<div class="rsRoute">'+icon('Radio')+'<span>'+esc(driver.name)+'<small>'+esc(driver.family||'BonDriver')+' · '+esc(driver.mode||driver.arch)+'</small></span></div>'+
        actions(btn('scan','Start Scan','Radio','rsPrimary'),btn('setup','Back','ChevronLeft')),'scan');
      return;
    }
    if(ground&&!groundScan())return saved?savedChannels():noImport();
    const selectable=ground&&hasKnown();
    const known=ground&&(state.tScan==='known'||selectable&&scanMode==='known');
    const total=ground?(known&&selectable?state.tKnown:state.tTotal):state.total;
    const description=ground?(known?'Check '+frequencyLabel(total)+' from saved and regional channel lists.':
      'Check '+frequencyLabel(total)+(state.tIndividual?' one at a time. This may take several minutes.':' in the receiver’s UHF range.'))+' Connect your terrestrial antenna before starting.':
      'Connect the satellite cable to your receiver. Yuri TV will check '+frequencyLabel(total)+' and show you what it finds.';
    const fine=!state.available?'The receiver is in use. Close the other viewer, then check again.':
      ground?'Saving adds or updates channels and keeps your other saved channels.':
      'Scanning updates the receiver cache. Only Save replaces your Yuri TV list.';
    frame('confirm',heading(captions[band],'Scan for channels',description)+
      '<div class="rsRoute">'+icon('Radio')+'<span>'+(ground?'Terrestrial antenna':'BS satellite')+'<small>'+
      (ground?(known?'Known frequencies':'UHF frequencies'):'Right-hand polarization')+'</small></span>'+
      '<span class="rsCount">'+saved+' saved</span></div>'+
      (selectable?'<div class="rsMode">'+btn('switchScanMode',
        known?'Use All UHF Frequencies':'Use Known Frequencies','Settings2')+'</div>':'')+
      scanFailure(band)+'<p class="rsFine">'+fine+'</p>'+
      actions(!ground&&saved?btn('viewBS','Saved Channels','ListVideo'):'',
        state.available?btn('scan','Start Scan','Radio','rsPrimary'):btn('refresh','Check Again','RotateCcw','rsPrimary'),
        btn('setup','Back','ChevronLeft'),ground&&!saved&&state.imports?btn('receiverSetupImport','Import List','Download'):''),
      target);
  }
  function scanning(){
    const source=state.band,ground=source==='Terrestrial',stopping=state.phase==='stopping';
    const total=state.scanTotal??(ground?state.tTotal:state.total),meter=ground||state.localTuner;
    if(page!=='scan'||$('cancel').disabled!==stopping||dialog.dataset.scanBand!==source){
      dialog.dataset.scanBand=source;
      frame('scan',heading(captions[source],stopping?'Stopping scan':'Finding channels',
        stopping?'Waiting for the receiver to finish.':ground?'Keep your terrestrial antenna connected.':'Keep your satellite cable connected.')+
        '<div class="rsDial"><div class="rsTicks'+(meter?' rsMeter':'')+'" role="progressbar" aria-label="Frequencies checked" aria-valuemin="0" aria-valuemax="'+total+'">'+
        (meter?'<i></i>':Array.from({length:total},()=>'<i></i>').join(''))+'</div>'+
        '<div class="rsProgress"><b id="carrier"></b><span id="done"></span></div><p id="rsFound" class="rsFound" hidden></p></div>'+
        actions(btn('cancel',stopping?'Stopping…':'Cancel Scan','', '',stopping)),stopping?'receiverSetupTitle':'cancel');
    }
    const ticks=dialog.querySelector('.rsTicks'),found=$('rsFound');
    const done=state.done??0;
    $('carrier').textContent=state.carrier||(done===total?'Finishing scan':'Preparing scan');
    $('done').textContent=total?done+' of '+total+' checked':state.drivers?.[band]?.family||'BonDriver';
    ticks.setAttribute('aria-valuemax',total||1);
    ticks.setAttribute('aria-valuenow',done);
    found.hidden=!Number.isInteger(state.found)||state.found<0;
    const skipped=state.unverified??[];
    const pending=skipped.length===1?skipped[0]:frequencyLabel(skipped.length);
    found.textContent=found.hidden?'':channelLabel(state.found)+' found'+(skipped.length?' · '+pending+' not verified':'');
    if(meter)ticks.firstElementChild.style.width=(total?100*done/total:0)+'%';
    else [...ticks.children].forEach((el,i)=>el.className=i<done?'done':i===done?'active':'');
  }
  function channelList(items,label){
    const hasLogo=items.some(r=>r.logo||r.stationMark);
    return '<ol tabindex="0" id="results" aria-label="'+label+'" class="'+(hasLogo?'withLogos':'')+'">'+
      items.map(r=>{
        const format=r.band==='Terrestrial'?(studioLanguage.code==='ja'?'地デジ':'T'):'BS';
        const minute=(Date.now()/60000+540)%1440;
        const video=r.events?.find(e=>e.start<=minute&&minute<e.end)?.video;
        return '<li>'+(hasLogo?(logo(r)||'<i></i>'):'')+'<b>'+number(r)+'</b><span><span lang="ja">'+esc(r.name)+
          '</span><em>'+format+(video?' · '+esc(video):'')+'</em></span><small>'+
          (r.if_hz==null?(r.band==='BS'||!r.number?esc(state.drivers?.[r.band]?.family||'BonDriver'):'SID '+r.sid):(r.if_hz/1e6).toFixed(3)+' MHz')+'</small></li>';
      }).join('')+'</ol>';
  }
  function review(){
    const draft=state.draft,source=state.band,ground=source==='Terrestrial',importing=ground&&state.importing===true;
    const count=rows(source).length,keep=state.keep??0;
    const description=importing?'From the ST-02 channel list on this PC. '+(count?
      'Importing replaces your '+channelLabel(count)+' for this source.':'Review the list before importing.'):
      ground&&!state.localTuner?'Saving adds or updates the channels below.'+(keep?' '+channelLabel(keep)+' not found in this scan will stay in Yuri TV.':
        ' Your other saved channels are kept.'):
      count?'Saving replaces your '+channelLabel(count)+' for this source.':'Review the list before saving.';
    frame('review',heading(captions[source]+(importing?' · Saved scan':' · Scan results'),
      channelLabel(draft.length)+(importing?' available':' found'),description)+
      syncReport()+channelList(draft,'Channel results')+
      actions(btn('save',importing?'Import Channels':'Save Channels','Check','rsPrimary'),btn('discard','Discard')),'results');
  }
  function device(){
    const connected=state.connected&&state.phase!=='error';
    if(state.localTuner){
      const list=Object.entries(state.drivers).map(([key,d])=>'<div class="rsRoute">'+icon('Radio')+
        '<span>'+esc(key)+'<small>'+tunerName(d)+'</small></span><span class="rsCount">'+rows(key).length+'</span></div>').join('');
      frame('device',heading('',connected?'TV Tuners':'Check your tuner',state.error||
        'Yuri TV opens the tuner only for playback, recording, scanning or a guide update.')+list+
        actions(connected?btn('setup','Channel Setup','Settings2','rsPrimary',state.phase!=='ready'):
          btn('refresh','Try Again','RotateCcw','rsPrimary'),tunerButton(),btn('receiverSetupBack','Done')),'receiverSetupBack');
      return;
    }
    const title=state.phase==='initial'?'Receiver not checked':!connected?'Receiver offline':
      state.available&&state.phase==='ready'?'Receiver connected':'Receiver in use';
    const stationCount=rows('BS').length+rows('Terrestrial').length;
    const identity=Object.entries({Project:'project',Backend:'backend','Protocol version':'version',Service:'daemon'})
      .filter(([,key])=>connected&&state.identity?.[key]!=null&&String(state.identity[key]).length)
      .map(([label,key])=>'<div><dt>'+label+'</dt><dd>'+esc(state.identity[key])+'</dd></div>').join('');
    frame('device',heading('',title,!connected?(state.error||'Check the connection to your paired receiver.'):
        '')+
      (connected?'<div class="rsRoute">'+icon('Radio')+'<span>Broadcast sources<small>'+(state.dual?'Terrestrial and BS':'BS')+'</small></span></div>'+
      '<div class="rsRoute">'+icon('ListVideo')+'<span>Channels<small>'+stationCount+' saved in Yuri TV · '+
      state.listed+' reported by receiver</small></span></div>':'')+
      scanFailure()+(identity?'<details class="rsIdentity"><summary>Reported by the receiver</summary><dl>'+identity+'</dl></details>':'')+
      actions(btn('refresh','Check Again','RotateCcw','rsPrimary',['opening','playing'].includes(state.phase)),
        connected?btn('setup','Channel Setup','', '',state.phase!=='ready'):'',tunerButton(),btn('receiverSetupBack','Done')),'receiverSetupBack');
  }
  function render(current=page){
    if(!state||!window.studioReceiver?.enabled){
      frame('error',heading('','Offline mode','Open Yuri TV without the offline option to manage channels.')+
        actions(btn('receiverSetupBack','Done')),'receiverSetupBack');return;
    }
    if(inFlight==='listBDA'||['bda','bdaOutput'].includes(current)&&(!inFlight||state.message)){
      bdaDevices();return;
    }
    if(inFlight==='chooseBDA'){tuners('findBDA');return}
    if(state.chooseTuner||current==='tuners'&&state.drivers&&['initial','ready','error'].includes(state.phase)){
      tuners(inFlight==='chooseDriver'?'pick'+band:'');return;
    }
    if(state.phase==='reading'||(state.phase==='initial'&&state.rev==null)){
      frame('reading',heading('','Checking your receiver','Reading receiver status and channel list…'));
    }else if(state.phase==='scanning'||state.phase==='stopping'){
      scanning();
    }else if(state.phase==='review'){
      review();
    }else if(state.phase==='empty'){
      const ground=state.band==='Terrestrial';
      if(ground&&(state.unverified?.length||state.withheld?.length)){
        frame('empty',heading(captions[state.band],'No channels verified','Your saved channels are unchanged.')+
          syncReport()+actions(btn('discard',rows('Terrestrial').length?'Back to Channels':'Back to Scan','ChevronLeft','rsPrimary')),'discard');
        return;
      }
      frame('empty',heading(captions[state.band],'No channels found',ground?
        'Check your terrestrial antenna and signal. Your saved list is unchanged.':
        'Check the antenna connection and signal. Your saved list is unchanged.')+
        actions(btn('discard',ground?(rows('Terrestrial').length?'Back to Channels':'Back to Scan'):'Back to Setup','ChevronLeft','rsPrimary')),'discard');
    }else if(view==='setup'&&state.lastScan&&(current==='scanFailed'||
        state.phase==='error'&&state.lastScan.error===state.error)){
      band=state.lastScan.band;
      const ready=state.phase==='ready';
      frame('scanFailed',heading(captions[band],'Scan stopped','Your saved channels are unchanged.')+
        scanFailure(band,true)+actions(ready?btn('scanOptions','Scan Options','Radio','rsPrimary'):
          btn('refresh','Check Receiver','RotateCcw','rsPrimary'),tunerButton(),btn('receiverSetupBack','Done')),
        ready?'scanOptions':'refresh');
    }else if(view==='device'||['opening','playing'].includes(state.phase)){
      device();
    }else if(state.phase==='error'||!state.connected){
      frame('error',heading('Channel Setup','Check your connection',state.error||'Check the connection to your paired receiver.')+
        actions(btn('refresh','Try Again','RotateCcw','rsPrimary'),tunerButton(),btn('receiverSetupBack','Done')),'refresh');
    }else if(current==='confirm'){
      confirmScan();
    }else if(current==='saved'&&rows(band).length){
      savedChannels();
    }else if(current==='missing'){
      noImport();
    }else{
      setup();
    }
    notice(state.message);
  }
  function update(next){
    if(!next)return;
    const previous=lastPhase,previousState=state;
    const changed=lastRevision!==next.rev||lastPhase!==next.phase||lastError!==next.error||lastMessage!==next.message;
    lastRevision=next.rev;lastPhase=next.phase;lastError=next.error;lastMessage=next.message;state=next;
    if(!dialog.open||closing)return;
    if(next.phase==='ready'&&previous==='review'&&next.note==='saved'){
      close();return;
    }
    if(changed||next.phase==='scanning'||next.phase==='stopping'){
      const afterCheck=refreshPage&&['ready','error'].includes(next.phase);
      const afterScan=next.phase==='ready'&&['scanning','stopping','review','empty'].includes(previous);
      const groundReturn=afterScan&&previousState.band==='Terrestrial';
      if(groundReturn){band='Terrestrial';view='setup'}
      const destination=groundReturn?(rows(band).length?'saved':!previousState.importing&&groundScan()?'confirm':'setup'):'setup';
      render(afterCheck?refreshPage:afterScan?destination:page);
      if(groundReturn&&destination==='saved')focus($(previousState.importing?'receiverSetupImport':'scanTerrestrial')??$('results'));
      if(afterCheck)refreshPage=null;
      if(next.phase==='ready'&&(previous==='scanning'||previous==='stopping')&&next.note==='cancelled')
        notice('Scan cancelled · No changes saved');
    }
  }
  function open(which='setup',source='BS'){
    if(closing)return;
    if(!dialog.open){
      opener=document.activeElement;
      openerHost=opener?.closest('#home,#toolbar,#sideFoot,#guide,#osd');
      const go=opener?.dataset.go;
      openerSelector=opener?.id?'#'+CSS.escape(opener.id):go?'[data-go="'+CSS.escape(go)+'"]':null;
    }
    view=which;band=source in captions?source:'BS';scanMode='';page='';
    state=window.studioReceiver?.state;
    lastRevision=state?.rev;lastPhase=state?.phase;lastError=state?.error;lastMessage=state?.message;
    render();
    if(!dialog.open){
      dialog.showModal();
      const targets={setup:'set'+(state?.dual?band:'BS'),tuners:'pickTerrestrial',device:'receiverSetupBack',scan:'cancel',
        review:'results',empty:'discard',scanFailed:$('scanOptions')?'scanOptions':'refresh',
        error:$('refresh')?'refresh':'receiverSetupBack'};
      focus($(targets[page])??$('receiverSetupTitle'));
    }
  }
  function close(){
    if(!dialog.open||leaveBlocked())return;
    if(closing)return;
    const finish=()=>{
      dialog.close();
      delete dialog.dataset.closing;
      closing=false;
      const restored=opener?.isConnected?opener:openerSelector&&openerHost?.querySelector(openerSelector);
      if(restored?.getClientRects().length)focus(restored);
      opener=null;openerHost=null;openerSelector=null;
    };
    if(reduced.matches){finish();return}
    closing=true;dialog.dataset.closing='';
    setTimeout(finish,290);
  }
  function savedChannels(){
    const count=rows(band).length,ground=band==='Terrestrial';
    frame('saved',heading(captions[band],'Saved channels',count+' channel'+(count===1?'':'s')+' in Yuri TV.'+
      (ground&&state.usingHistory?' From the ST-02 list on this PC.':''))+
      channelList(rows(band),'Saved '+band+' channels')+
      actions(btn(ground||state.localTuner?'setup':'setBS','Back','ChevronLeft'),state.localTuner?btn('scanDriver','Scan for Channels','Radio'):
        ground&&groundScan()?btn('scanTerrestrial','Scan for Channels','Radio'):'',
        ground&&state.imports&&!state.usingHistory?btn('receiverSetupImport','Import List','Download'):'',
        btn('receiverSetupBack','Done','','rsPrimary')),'results');
  }
  function noImport(){
    frame('missing',heading('Terrestrial','No saved channels',
      'Terrestrial scanning is unavailable with this receiver setup. No ST-02 channel list was found on this PC.')+
      actions(btn('setup','Back','ChevronLeft','rsPrimary')),'setup');
  }
  async function command(action,params){
    if(inFlight||!window.studioReceiver?.command)return;
    inFlight=action;
    const onFailure=()=>notice('The receiver did not respond. Check the connection and try again.');
    try{
      const next=await window.studioReceiver.command(action,params);
      if(!next&&dialog.open)onFailure();
    }catch{
      if(dialog.open)onFailure();
    }finally{inFlight=''}
  }
  function returnFromConfirm(){
    if(band==='Terrestrial'&&rows(band).length){savedChannels();focus($('scanTerrestrial')??$('results'));return}
    setup();
  }
  function back(){
    if(closing||inFlight||state?.phase==='stopping')return;
    if(page==='bdaOutput')bdaDevices();
    else if(page==='bda')tuners('findBDA');
    else if(page==='scan')command('cancel');
    else if(page==='review'||page==='empty')command('discard');
    else if(page==='saved'&&band==='BS'&&!state.localTuner){confirmScan();focus($('viewBS'))}
    else if(page==='confirm')returnFromConfirm();
    else if(page==='missing'||page==='saved')setup();
    else close();
  }
  dialog.addEventListener('cancel',e=>{e.preventDefault();back()});
  dialog.addEventListener('click',e=>{
    const b=e.target.closest('button');
    if(!b||b.disabled||inFlight||closing)return;
    if(b.dataset.profile){bdaMode=b.dataset.profile;bdaDevices(b.id);return}
    if(b.dataset.bda){bdaOutputs(b.dataset.bda);return}
    if(b.hasAttribute('data-output')){selectBda(bdaChoice,b.dataset.output||undefined);return}
    switch(b.id){
      case 'backOutputs':bdaDevices();break;
      case 'findBDA':notice('Looking for Windows tuners…');command('listBDA');break;
      case 'backBDA':tuners('findBDA');break;
      case 'receiverSetupClose':case 'receiverSetupBack':close();break;
      case 'refresh':refreshPage=page;command('inspect');break;
      case 'tuners':tuners();break;
      case 'pickBS':case 'pickTerrestrial':
        band=b.id.slice(4);command('chooseDriver',{band,lang:studioLanguage.code});break;
      case 'pairedTuner':view='setup';refreshPage='setup';command('useReceiver');break;
      case 'useDrivers':command('useDrivers');break;
      case 'scanDriver':confirmScan();break;
      case 'includeNHK':command('includeNHK',{enabled:!state.includeNHK});break;
      case 'setup':view='setup';if(page==='confirm')returnFromConfirm();else setup();break;
      case 'viewBS':savedChannels();break;
      case 'setBS':band='BS';scanMode='';if(state.localTuner&&rows(band).length)savedChannels();else confirmScan();break;
      case 'setTerrestrial':
        band='Terrestrial';scanMode='';
        if(state.localTuner&&!state.dual)tuners('pickTerrestrial');
        else if(rows(band).length)savedChannels();
        else if(groundScan())confirmScan();
        else if(state.imports)command('import');
        else noImport();
        break;
      case 'scanTerrestrial':band='Terrestrial';scanMode='';confirmScan();break;
      case 'scanOptions':scanMode='';confirmScan();break;
      case 'switchScanMode':scanMode=scanMode==='known'?'':'known';confirmScan('switchScanMode');break;
      case 'receiverSetupImport':command('import');break;
      case 'scan':command('scan',band==='Terrestrial'&&hasKnown()&&scanMode==='known'?{band,mode:'known'}:{band});break;
      case 'save':case 'cancel':case 'discard':command(b.id);break;
    }
  });
  // Registered before Yuri TV's window-level handlers, so remote keys cannot move the background.
  addEventListener('keydown',e=>{
    if(!dialog.open)return;
    e.stopImmediatePropagation();
    if(closing){e.preventDefault();return}
    if(e.metaKey||e.ctrlKey||e.altKey)return;
    if(['Escape','Backspace'].includes(e.key)){e.preventDefault();if(!e.repeat)back();return}
    if(e.key==='Enter'||e.key===' '){if(e.repeat)e.preventDefault();return}
    const dx=+(e.key==='ArrowRight')-(e.key==='ArrowLeft'),dy=+(e.key==='ArrowDown')-(e.key==='ArrowUp');
    if(!dx&&!dy)return;
    const here=document.activeElement;
    if(here.id==='results'&&dy&&((dy>0&&here.scrollTop+here.clientHeight<here.scrollHeight-1)||(dy<0&&here.scrollTop>0)))return;
    e.preventDefault();
    const box=el=>{const r=el.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]};
    const [x,y]=box(here);
    const score=el=>{
      const [a,b]=box(el),forward=dx?(a-x)*dx:(b-y)*dy,side=dx?Math.abs(b-y):Math.abs(a-x);
      return forward>1&&(!dx||side<=Math.min(65,forward*.7))?forward+side*1.5:Infinity;
    };
    const next=[...dialog.querySelectorAll('button:not([disabled]),#results,summary')]
      .filter(el=>el.offsetWidth&&score(el)!==Infinity).sort((a,b)=>score(a)-score(b))[0];
    if(next){focus(next);next.scrollIntoView({block:'nearest',inline:'nearest'})}
  },true);
  window.channelSetup={open,update,close};
})();
