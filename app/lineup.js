'use strict';
// The remote preset, display number and recording path are not identities.
const receiverMode=typeof document!=='undefined'&&!!document.querySelector('meta[name=studio-receiver],meta[name=studio-live]');
const bands=receiverMode?{Terrestrial:[],BS:[]}:{Terrestrial:typeof terrestrial==='undefined'?[]:terrestrial,BS:typeof catalog==='undefined'?[]:catalog};
const services=Object.values(bands).flat();
const bandOf=c=>c?.band||'BS';
function stationKey(c){
  const transport=c.tsid??c.ts;
  const local=transport==null||c.sid==null?[c.uhf??c.hz??null,c.name]:null;
  return JSON.stringify([bandOf(c),c.profile??null,c.onid??null,transport??null,c.sid??null,local]);
}
function archiveDate(c,e){
  return e?.archiveDate??e?.date??c.archiveDate??(bandOf(c)==='Terrestrial'?'2026-09-12':'2026-12-16');
}
function eventKey(c,e){
  return JSON.stringify([stationKey(c),archiveDate(c,e),c.live?(e.start%1440+1440)%1440:e.start,e.id??e.eventId??null]);
}
function uniqueStation(rows){if(rows.length===1)return rows[0]}
function stationByKey(key){return uniqueStation(services.filter(c=>stationKey(c)===key))}
function at(sid,band){
  if(!Number.isSafeInteger(sid))return;
  return uniqueStation((band?bands[band]:services).filter(c=>c.sid===sid));
}

// Yuri TV media vocabulary. Keys are stable source IDs, never localized text.
// Each row: ID, ARIB glyph, English badge, English expansion, Japanese badge,
// Japanese expansion, explicit bracket aliases. A glyph is not a free-text tag.
const mediaBadges=(()=>{
  const sections={
    Accessibility:[
      ['字','🈑','CC','Closed captions','字幕','字幕放送',['CC','字幕','字幕放送','クローズドキャプション']],
      ['解','🈖','AD','Audio description','解説','解説放送',['AD','解説','解説放送','音声解説']],
      ['手','🈐','Sign','Sign language interpretation','手話','手話放送',['手話','手話通訳','手話放送']],
      ['SUB','','Sub','Subtitles','字幕版','字幕版',['字幕版','Subtitles']],
      ['SDH','','SDH','Subtitles for deaf and hard-of-hearing viewers','SDH','聴覚障害者向け字幕'],
      ['OC','','OC','Open captions','固定字幕','常時表示字幕',['オープンキャプション']]
    ],
    Audio:[
      ['S','🅂','Stereo','Stereo sound','ステレオ','ステレオ音声',['ステレオ','Stereo']],
      ['SS','🅍','Surround','Surround stereo','サラウンド','サラウンドステレオ',['サラウンド','サラウンドステレオ']],
      ['二','🈔','Dual','Bilingual audio','二か国語','二か国語放送',['二か国語','二ヶ国語','二カ国語','二ケ国語','二か国語放送','二ヶ国語放送','二カ国語放送','二ケ国語放送','2か国語','2ヶ国語','2カ国語','2ケ国語','Bilingual']],
      ['多','🈕','Multi','Multiple audio tracks','音声多重','音声多重放送',['音声多重','多重音声','多音声','多音声多重','音声多重放送','Multi Audio']],
      ['多言語','','Multi-Lang','Multilingual audio','多言語','多言語音声',['多国語','多言語音声','多言語放送','多国語放送','多カ国語','多ケ国語','多ヶ国語','多か国語','Multilingual']],
      ['吹','🈥','Dub','Dubbed audio','吹替','吹き替え',['吹替','吹き替え','吹替版','Dubbed']],
      ['B','🄱','B Stereo','B-mode stereo','Bモード','Bモードステレオ'],
      ['Mono','','Mono','Monaural sound','モノラル','モノラル音声',['モノラル']],
      ['Dual Mono','','Dual Mono','Two mono channels','二重音声','デュアルモノ',['デュアルモノ']],
      ['5.1','🆠','5.1','5.1-channel surround','5.1ch','5.1chサラウンド',['5.1ch']],
      ['7.1','🆡','7.1','7.1-channel surround','7.1ch','7.1chサラウンド',['7.1ch']],
      ['22.2','🆢','22.2','22.2-channel surround','22.2ch','22.2chサラウンド',['22.2ch']],
      ['Hi-Res','🆨','Hi-Res','High-resolution audio','ハイレゾ','ハイレゾ音声',['ハイレゾ']],
      ['Lossless','🆩','Lossless','Lossless audio','ロスレス','ロスレス音声',['ロスレス']],
      ['Dolby Atmos','','Atmos','Dolby Atmos audio','Atmos','ドルビーアトモス',['ドルビーアトモス']]
    ],
    Video:[
      ...['480i','480p','720p','1080i','1080p'].map(mode=>[mode,'',mode,'Broadcast video · '+mode,mode,'放送映像 · '+mode]),
      ['SD','🅌','SD','Standard definition','SD','標準画質',['SDTV']],
      ['HD','🅊','HD','High definition','HD','ハイビジョン',['HV','HDTV','ハイビジョン']],
      ['2K','🆝','2K','2K resolution','2K','2K放送'],
      ['4K','🆞','4K','4K resolution','4K','4K放送'],
      ['8K','🆟','8K','8K resolution','8K','8K放送'],
      ['UHD','🆫','UHD','Ultra high definition','UHD','超高精細映像',['UHDTV']],
      ['SHV','🆪','SHV','Super Hi-Vision','SHV','スーパーハイビジョン'],
      ['3D','🆛','3D','Stereoscopic video','3D','立体映像'],
      ['W','🅆','Wide','Widescreen','ワイド','ワイド画面'],
      ['P','🄿','Prog.','Progressive scan','順次','プログレッシブ走査'],
      ['60P','🆣','60p','60 Hz progressive scan','60p','60 Hzプログレッシブ走査'],
      ['120P','🆤','120p','120 Hz progressive scan','120p','120 Hzプログレッシブ走査']
    ],
    Range:[
      ['SDR','','SDR','Standard dynamic range','SDR','標準ダイナミックレンジ'],
      ['HDR','🆧','HDR','High dynamic range','HDR','ハイダイナミックレンジ'],
      ['HLG','','HLG','Hybrid Log-Gamma','HLG','ハイブリッドログガンマ'],
      ['PQ','','PQ','Perceptual Quantizer','PQ','知覚量子化方式'],
      ['HDR10','','HDR10','HDR10 format','HDR10','HDR10方式'],
      ['HDR10+','','HDR10+','HDR10 with dynamic metadata','HDR10+','動的メタデータ対応HDR10+'],
      ['Dolby Vision','','Dolby Vision','Dolby Vision HDR','Dolby Vision','ドルビービジョン',['ドルビービジョン']]
    ],
    Programs:[
      ['新','🈟','New','New program','新','新番組',['新番組']],
      ['初','🈠','Premiere','First broadcast','初','初回放送',['初回放送']],
      ['再','🈞','Repeat','Repeat broadcast','再','再放送',['再放送']],
      ['終','🈡','Final','Final episode','終','最終回',['最終回']],
      ['生','🈢','Live','Originally broadcast live','生','生放送',['生放送']],
      ['前','🈜','Pt 1','First part','前','前編'],
      ['後','🈝','Pt 2','Second part','後','後編'],
      ['N','🄽','News','News program','ニュース','ニュース番組'],
      ['天','🈗','Weather','Weather forecast','天気','天気予報'],
      ['交','🈘','Traffic','Traffic report','交通','交通情報'],
      ['映','🈙','Film','Movie','映画','映画番組'],
      ['販','🈣','Shop','Shopping program','通販','通信販売'],
      ['声','🈤','Voices','Voice cast','声','声の出演']
    ],
    Services:[
      ['デ','🈓','Data','Program-linked data broadcast','データ','番組連動データ放送',['番組連動データ放送']],
      ['d','🆥','d','Data broadcast','d','データ放送',['データ放送']],
      ['双','🈒','Interactive','Interactive broadcast','双方向','双方向放送',['双方向','双方向放送']],
      ['配','🈻','Simulcast','Online simulcast','配信','インターネット同時配信'],
      ['MV','🅋','MV','Multi-view broadcast','MV','マルチビュー放送'],
      ['2ndScr','🆜','2nd Screen','Second screen','第2画面','セカンドスクリーン',['2nd Screen']],
      ['HC','🆦','HC','Hybridcast','HC','ハイブリッドキャスト',['Hybridcast']],
      ['無','🈚','Free','Free broadcast','無料','無料放送',['無料','無料放送']],
      ['料','🈛','Pay','Paid broadcast','有料','有料放送',['有料','有料放送']],
      ['PPV','🅎','PPV','Pay per view','PPV','ペイ・パー・ビュー'],
      ['VOD','🆬','VOD','Video on demand','VOD','ビデオオンデマンド']
    ]
  };
  const index=new Map(),aliases=new Map(),glyphs=new Map();
  const fold=value=>value.normalize('NFKC').trim().toLowerCase();
  for(const [group,rows] of Object.entries(sections)){
    for(const [id,glyph,en,meaning,ja,description,other=[]] of rows){
      const keys=[id,...other];
      index.set(id,{id,group,glyph,aliases:other,en:{label:en,help:meaning},ja:{label:ja,help:description},
        terms:fold([en,meaning,ja,description,...keys].join(' '))});
      if(glyph)glyphs.set(glyph,id);
      for(const token of keys)aliases.set(fold(token),id);
    }
  }
  // Some schedules combine the stereo and audio-service flags in one tag.
  const combined=new Map([['2s',['S','二']],['s多',['S','多']]]);
  const marked=/[\u{1F100}-\u{1F2FF}][\uFE0E\uFE0F]?|【[^】\n]{1,24}】|［[^］\n]{1,24}］|\[[^\]\n]{1,24}\]|（[^）\n]{1,24}）|\([^)\n]{1,24}\)/gu;
  function parse(event){
    const attrs=new Set();
    const clean=value=>(value||'').replace(marked,raw=>{
      if(raw.codePointAt(0)>0xffff){
        const id=glyphs.get(raw.slice(0,2));
        if(!id)return raw;
        attrs.add(id);return '';
      }
      const tag=fold(raw.slice(1,-1));
      // Ambiguous Latin initials in cast names / comments are not EPG tags.
      if(/^[（(]/.test(raw)&&/^[bnwp]$/.test(tag))return raw;
      const ids=combined.get(tag)||[aliases.get(tag)];
      if(!ids[0])return raw;
      ids.forEach(id=>attrs.add(id));return '';
    }).trim();
    return {title:clean(event?.title),text:clean(event?.text),attrs:[...attrs]};
  }
  // File facts are independent of guide flags. A color gamut is not an EOTF.
  function format({height,transfer,layout}){
    const picture=height>=4320?'8K':height>=2160?'4K':height>=720?'HD':height>0?'SD':null;
    const range={bt709:['SDR'],'arib-std-b67':['HDR','HLG'],smpte2084:['HDR','PQ']}[transfer]||[];
    const sound={stereo:'S',mono:'Mono','5.1':'5.1','7.1':'7.1','22.2':'22.2'}[layout];
    return [picture,...range,sound].filter(Boolean);
  }
  return {parse,format,combinations:Object.fromEntries(combined),items:[...index.values()],groups:Object.keys(sections),
    get:(id,lang)=>index.get(id)[lang],group:id=>index.get(id).group,terms:id=>index.get(id).terms};
})();

// Keep v1 intact, including entries that can't be attributed to one service.
// A failed write leaves a usable in-memory library; a later visit can retry.
const libraryState=(()=>{
  const key=receiverMode?'yuri-live-library-v1':'yuri-studio-library-v2';
  const read=id=>{try{return JSON.parse(localStorage.getItem(id))}catch{return undefined}};
  const old=read(key);
  const valid=old?.version===2&&Array.isArray(old.favorites)&&Array.isArray(old.recent)&&
    old.last&&typeof old.last==='object'&&[...old.favorites,...old.recent].every(k=>typeof k==='string');
  const model=valid?old:{version:2,favorites:[],recent:[],last:{},current:null,previous:null};
  function save(){
    if(old!==null&&!valid)return false;
    try{localStorage.setItem(key,JSON.stringify(model));return true}catch{return false}
  }
  if(!valid&&!receiverMode){
    const ids=read('studio-stars');
    if(Array.isArray(ids))model.favorites=[...new Set(ids.map(id=>at(id)).filter(Boolean).map(stationKey))];
    for(const band of Object.keys(bands)){
      const c=at(read('yuri-studio-last-'+band),band);
      if(c?.clip)model.last[band]=stationKey(c);
    }
    const c=at(read('yuri-studio-last'));
    if(c?.clip)model.current=stationKey(c);
    if(model.current||model.favorites.length||Object.keys(model.last).length)save();
  }
  function record(c){
    const id=stationKey(c);
    if(stationByKey(id)!==c)return false;
    if(model.current===id&&model.recent[0]===id&&model.last[bandOf(c)]===id)return true;
    if(model.current!==id){model.previous=model.current;model.current=id}
    model.last[bandOf(c)]=id;
    model.recent=[id,...model.recent.filter(k=>id!==k)].slice(0,12);
    return save();
  }
  function toggle(c){
    const id=stationKey(c);
    if(stationByKey(id)!==c)return false;
    model.favorites=model.favorites.includes(id)?model.favorites.filter(x=>x!==id):[...model.favorites,id];
    return save();
  }
  return {record,toggle,starred:c=>model.favorites.includes(stationKey(c)),
    recent:()=>model.recent.map(stationByKey).filter(c=>c?.live||c?.clip),
    // A hint for Home artwork only. No station is restored before discovery.
    lastBand:()=>{try{return JSON.parse(model.current)?.[0]==='Terrestrial'?'Terrestrial':'BS'}catch{return 'BS'}},
    last:band=>stationByKey(band?model.last[band]:model.current),
    previous:()=>stationByKey(model.previous)};
})();
const isStarred=libraryState.starred;
function toggleStar(c){
  if(!libraryState.toggle(c))tell('Favorite not saved to this browser');
}
const lastOn={};
for(const [band,rows] of Object.entries(bands)){
  const saved=libraryState.last(band);
  lastOn[band]=saved?.clip&&rows.includes(saved)?saved:rows.find(c=>c.clip);
}

function installReceiverChannels(next){
  if(!receiverMode||Object.keys(bands).every(key=>next[key]===bands[key]))return;
  Object.assign(bands,next);
  services.splice(0,services.length,...Object.values(bands).flat());
  for(const band of Object.keys(bands))lastOn[band]=libraryState.last(band)||bands[band][0];
}

function filterChannels(source,section,term='',rows=bands[source]){
  const q=term.normalize('NFKC').toLowerCase().trim();
  const items=section==='recent'?libraryState.recent().filter(c=>rows.includes(c)):rows;
  return items.filter(c=>bandOf(c)===source&&(section!=='clips'||c.clip)&&(section!=='stars'||isStarred(c))&&
    [stationCode(c),channelNumber(c),c.sid,c.name].join(' ').normalize('NFKC').toLowerCase().includes(q));
}
function groupOptions(source){
  return [['all','Radio','All Channels'],['clips','CirclePlay','Replay Clips'],['stars','Star','Favorites'],
    ['recent','Clock3','Recently Watched']].filter(([id])=>filterChannels(source,id).length);
}
