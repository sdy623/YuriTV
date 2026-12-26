'use strict';
// The sidecar supplies evidence, not replacement objects: timers, recordings
// and favourites keep the Studio keys they were created with.
const programIndex=(()=>{
  // ARIB large/middle codes. E0 is supplementary scheduling data, not a genre.
  const groups=[
    ['news','News','ニュース／報道','Headlines|Weather|Features|Politics|Business|World|Analysis|Debate|Special report|Local news|Traffic'],
    ['sports','Sports','スポーツ','Sports news|Baseball|Football|Golf|Ball sports|Sumo & combat|International|Athletics & swimming|Motorsports|Water & winter|Racing'],
    ['lifestyle','Lifestyle','情報／ワイドショー','Entertainment|Fashion|Home|Health|Shopping|Food|Events|Program guide'],
    ['drama','Drama','ドラマ','Japanese drama|International drama|Period drama'],
    ['music','Music','音楽','Japanese pop|International pop|Classical|Jazz|Enka & popular song|Concert|Charts|Karaoke|Folk|Children’s songs|World music'],
    ['variety','Variety','バラエティ','Quiz|Games|Talk|Comedy|Music variety|Travel|Cooking'],
    ['film','Film','映画','International film|Japanese film|Animated film'],
    ['anime','Anime & Tokusatsu','アニメ／特撮','Japanese anime|International anime|Tokusatsu'],
    ['documentary','Documentary','ドキュメンタリー／教養','Current affairs|History & travel|Nature|Science|Culture|Literature|Sport documentary|General documentary|Interviews'],
    ['stage','Performing arts','劇場／公演','Theatre|Musicals|Dance|Rakugo|Classical theatre'],
    ['learning','Hobbies & learning','趣味／教育','Outdoors|Gardening & crafts|Art & music|Go & shogi|Mahjong|Cars|Computing|Languages|Primary school|Secondary school|University|Lifelong learning|Education'],
    ['welfare','Welfare','福祉','Seniors|Disability|Social welfare|Volunteering|Sign language|Captions|Audio description'],
    null,null,null,['other','Other','その他','']
  ].map(row=>row&&({id:row[0],label:row[1],ja:row[2],sub:row[3].split('|')}));
  const unknown={id:'unknown',label:'Unknown',ja:'未分類'};
  const choices=[...groups.filter(Boolean),unknown];
  const group=id=>choices.find(g=>g.id===id);
  const unique=items=>[...new Set(items.filter(Boolean))];
  const normalize=t=>String(t||'').normalize('NFKC').toLowerCase();
  // Some BS titles end with a different service's simulcast/promo ("182ch韓ドラ").
  // Keep it in the original title but don't assign its genre to this service.
  const evidence=t=>normalize(t).replace(/\s+\d{3}ch.*/u,'');
  // Explicit genre cues precede looser topical evidence. No station-name prior.
  const rules=[
    [0x24,/ショッピング|ショップチャンネル|ショップジャパン|お買い物|通販番組|\bqvc\b|shopping/],
    [0x31,/韓ドラ|韓国ドラマ|海外ドラマ|中国ドラマ/],
    [0x32,/時代劇/],[0x3f,/ドラマ|ミステリー・セレクション|サスペンス劇場/],
    [0x7f,/^アニメ|劇場版アニメ|特撮シリーズ/],[0x6f,/^映画|洋画劇場|邦画劇場/],
    [0x01,/^天気予報|気象情報|お天気/],[0x10,/スポーツニュース/],
    [0x00,/ニュース|\bnews\b/],[0x11,/プロ野球|高校野球/],[0x12,/サッカー|jリーグ/],
    [0x13,/ゴルフ|\bgolf\b/],[0x44,/歌謡祭|歌謡曲|演歌/],[0x4f,/音楽番組|コンサート|ミュージック/],
    [0x87,/ドキュメンタリー/],[0x50,/クイズ/],[0xa0,/キャンプ|登山|釣り番組/]
  ];
  function infer(title,text,extended=''){
    for(const [field,input] of [['Title',title],['Synopsis',text],['Extended',extended]]){
      const line=evidence(input);
      for(const [code,pattern] of rules){
        const match=line.match(pattern);
        if(match)return {code,field,cue:match[0],confidence:field==='Title'&&code!==0xa0?'High':'Medium'};
      }
    }
  }
  const topics=[
    ['Volleyball',/バレーボール|バレー(男子|女子|日本|石川)/],['Olympics',/五輪|オリンピック/],
    ['Baseball',/プロ野球|高校野球|大リーグ|甲子園|メジャーリーグ|巨人[×対]?阪神/],['Football',/サッカー|jリーグ/],
    ['Golf',/ゴルフ|\bgolf\b/],['Korea',/韓ドラ|韓国ドラマ|韓流|韓国の旅/],['Mystery',/ミステリー(?!に迫る)|サスペンス/],
    ['Outdoors',/登山|キャンプ(?![ァ-ヶ])|山登り|ハイキング|釣行|釣り番組/],
    ['Travel',/旅番組|旅先|ひとり旅|ぶらり旅|絶景|観光スポット|途中下車の旅|韓国の旅/],
    ['Cooking',/レシピ|料理研究家|クッキング/],['Animals',/野生動物|動物園|水族館|キツネ|タヌキ|愛猫|愛犬/],
    ['Space',/宇宙飛行士|宇宙開発|天文学|宇宙の誕生/],['Science',/サイエンス|科学者|科学実験/],['Agriculture',/農業|農家|就農/],
    ['History',/史跡|歴史を(学|探|たど|紐解)|朝鮮王朝|徳川家康/],['Crafts',/伝統工芸|陶芸|宮大工/],
    ['Dance',/バレエ|ダンス部|\bballet\b/],['Fishing',/釣行|釣り番組|釣り心/],
    ['Motor racing',/モータースポーツ|フォーミュラ1|(?:^|\s)f1(?!\d)/],
    ['Gymnastics',/体操競技|体操・|男子体操|女子体操/],['Figure skating',/フィギュアスケート/],
    ['Sign language',/手話講座|手話を学ぶ/],['Guitar',/ギター/],['Romance',/ラブコメ|恋愛ドラマ|運命の恋/],
    ['Disasters',/豪雨災害|震災|防災/],['Period drama',/時代劇/]
  ];
  const rows=new Map();
  const locator=(band,ts,sid,date,start)=>JSON.stringify([band,ts,sid,date,start]);
  for(const r of typeof programData==='undefined'?[]:programData){
    const loc=locator(r.band,r.ts,r.sid,r.date,r.start);
    rows.set(loc,rows.has(loc)?null:r); // duplicate slots are unsafe
  }
  function lookup(c,e){
    const r=rows.get(locator(bandOf(c),c.tsid??c.ts,c.sid,archiveDate(c,e),e.start));
    const id=e.id??e.eventId;
    if(!r||r.end!==e.end||r.title!==e.title||c.profile!=null||
       (c.onid!=null&&r.net!==c.onid)||(id==null?r.band!=='BS':id!==r.eid))return;
    return r;
  }
  function frame(r){
    if(!r?.frame)return;
    const day=r.date.replaceAll('-','');
    const start=[Math.floor(r.start/60),r.start%60,0].map(v=>String(v).padStart(2,'0')).join('');
    const name=[r.band,r.net,r.ts,r.sid,r.eid,day+'T'+start,(r.end-r.start)*60].join('-')+'.jpg';
    if(r.frame===name)return 'media/events/'+name;
  }
  const pref=r=>'yuri-genre-v1:'+JSON.stringify([r.band,r.net,r.ts,r.sid,r.eid,r.date,r.start,r.end,r.title]);
  function correct(c,e,id){
    const r=lookup(c,e);
    if(!r||!(id==='auto'||group(id)))return false;
    try{
      if(id==='auto')localStorage.removeItem(pref(r));else localStorage.setItem(pref(r),id);
      return true;
    }catch{return false}
  }
  function genres(raw){
    const codes=raw.filter(code=>/^[0-9a-f]{4}$/.test(code)&&groups[parseInt(code[0],16)]);
    // Accessibility subcodes can accompany a programme. Do not turn a CC
    // flag into the Welfare genre or infer that the local file carries CC.
    const editorial=codes.filter((code,i)=>!i||!/^b[456]|^f/.test(code));
    return {codes,editorial};
  }
  function describe(c,e){
    const r=lookup(c,e), p=mediaBadges.parse(e), image=frame(r);
    const {codes,editorial}=genres((c.live?e.codes:r?.codes)||[]);
    const guess=!editorial.length&&infer(p.title,p.text,r?.extended);
    const effective=editorial.map(code=>parseInt(code.slice(0,2),16));
    if(guess)effective.push(guess.code);
    const automatic=unique(effective.map(v=>groups[v>>4].id));
    let edit;
    try{if(r)edit=group(localStorage.getItem(pref(r)))}catch{}
    const categories=edit?[edit.id]:automatic.length?automatic:['unknown'];
    const sub=edit?[]:unique(effective.map(v=>groups[v>>4].sub[v&15]));
    const topicHits=[];
    if(!edit)for(const [label,pattern] of topics){
      if(sub.includes(label))continue;
      for(const [field,value] of [['Title',p.title],['Synopsis',p.text]]){
        const m=evidence(value).match(pattern);
        if(m){topicHits.push({label,cue:m[0],field,confidence:field==='Title'?'High':'Medium'});break}
      }
    }
    const source=edit?'local':editorial.length?'broadcast':guess?'rules':'unknown';
    const confidence=edit?'Manual':editorial.length?'Source':guess?.confidence||'Unknown';
    const tags=unique([...sub,...topicHits.map(t=>t.label)]);
    const terms=unique([...categories.flatMap(id=>[group(id).label,group(id).ja]),...tags]);
    return {categories,primary:categories[0],sub,tags,topicHits,terms,source,confidence,guess,
      automatic:automatic[0]||'unknown',codes:[...codes],editable:!!r,extended:r?.extended||'',
      extendedSource:r?.extendedSource,eid:r?.eid,...(image?{image}:{}),imageKind:image?'frame':c.logo?'logo':'text'};
  }
  // The live Home grid only needs the primary broadcast genre and title.
  // Keep full topic/evidence extraction for search and individual details.
  const previewCache=new WeakMap();
  function livePreview(event){
    let value=previewCache.get(event);
    if(!value){
      const p=mediaBadges.parse(event),code=genres(event.codes||[]).editorial[0];
      const primary=code?parseInt(code[0],16):Math.floor(infer(p.title,p.text)?.code/16);
      value={genre:groups[primary],title:p.title,key:p.title.normalize('NFKC').replace(/\s/g,'')};
      previewCache.set(event,value);
    }
    return value;
  }
  function shelves(band){
    if(!Object.hasOwn(bands,band))return [];
    const byCategory=new Map();
    for(const channel of bands[band])for(const event of channel.events){
      const info=describe(channel,event);
      if(info.primary==='unknown')continue;
      const {primary:id,image,imageKind,tags,source,confidence}=info;
      if(!byCategory.has(id))byCategory.set(id,{id,title:group(id).label,items:[]});
      byCategory.get(id).items.push({channel,event,title:mediaBadges.parse(event).title,
        ...(image?{image}:{}),imageKind,tags,source,confidence});
    }
    for(const row of byCategory.values())row.items.sort((a,b)=>a.event.start-b.event.start||a.channel.sid-b.channel.sid);
    return [...byCategory.values()].sort((a,b)=>b.items.length-a.items.length||a.id.localeCompare(b.id));
  }
  return {describe,shelves,livePreview,choices,group,correct,infer,genres,topicLabels:topics.map(t=>t[0])};
})();
window.yuriDiscovery=Object.freeze({shelves:programIndex.shelves,describe:programIndex.describe});
