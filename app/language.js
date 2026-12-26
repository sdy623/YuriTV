'use strict';
// Presentation only: band IDs, search terms, programme data and receiver protocol stay unchanged.
// Yuri TV mounts separate HTML views. Bind exact UI strings on mount, retaining each original
// text node for a live return to English without rebuilding the video or the focus tree.
const studioLanguage=(()=>{
  const key='yuri-ui-language';
  let code='en';
  try{const saved=localStorage.getItem(key);if(saved==='ja'||(!saved&&/^ja(?:-|$)/i.test(navigator.language)))code='ja'}catch{}
  const ja={
    'Choose a tuner':'チューナーを選択','TV Tuners':'チューナー設定','Network receiver':'ネットワークチューナー',
    'Select a trusted BonDriver DLL for each source or choose a tuner below.':'放送ごとに信頼できる BonDriver を指定するか、下のチューナーを選んでください。',
    'Yuri TV reads the matching .ch2 file without modifying it.':'同名の .ch2 ファイルは読み取りのみで、変更しません。',
    'Select a broadcast source, then a Windows tuner.':'放送の種類を選んでから、チューナーを指定してください。',
    'Transport output':'TS の出力方法','Direct TS output':'チューナーから直接出力',
    'Refresh':'再検索','6 MHz compat.':'地デジ互換',
    'Choose direct output unless the tuner needs a separate capture filter.':'別途キャプチャフィルターが必要な機種以外は、直接出力を選んでください。',
    'Check the capture filter paired with this BDA tuner.':'チューナーと組み合わせるキャプチャフィルターを確認してください。',
    'Find Windows tuners · Preview':'Windows のチューナーを検索（試験機能）','Check files':'関連ファイルを確認',
    'Use saved tuners':'設定済みのチューナーを使う','Looking for Windows tuners…':'チューナーを検索しています…',
    'ISDB-S · Japanese BS satellite, TSID selection.':'ISDB-S · BS デジタル（TSID 指定）',
    'Compatibility mode for terrestrial tuners using a DVB-T profile.':'地上デジタル用の互換モード（DVB-T 設定・帯域幅 6 MHz）',
    'No Windows BDA tuners found. Check the driver or use BonDriver.':'BDA チューナーが見つかりません。ドライバーを確認するか、BonDriver をお使いください。',
    'For PX-W3U4 with the vendor driver, choose BonDriver_BDA with IT35 instead.':'PX-W3U4 をメーカー製ドライバーでお使いの場合は、IT35 対応の BonDriver_BDA を指定してください。',
    'Review the channels before saving.':'検出したチャンネルを確認してから保存します。',
    'This driver is for a different broadcast source.':'放送の種類とドライバーが一致しません。',
    'Windows could not list BDA tuners.':'BDA チューナーの一覧を取得できませんでした。',
    'Choose a listed BDA tuner.':'一覧から BDA チューナーを選んでください。',
    'The selected Windows BDA tuner was not found.':'選択した BDA チューナーが見つかりません。',
    'This BDA tuning profile is not available.':'この BDA 選局方式には対応していません。',
    'Windows could not create the DirectShow transport filter.':'DirectShow の TS 受信フィルターを作成できませんでした。',
    'Windows could not open this BDA tuner.':'BDA チューナーを開けませんでした。',
    "No direct TS output. Use the manufacturer's BonDriver or a compatible BDA bridge.":'TS を直接出力できません。対応する BonDriver または BDA ブリッジをお使いください。',
    'BDA transport buffer overflow. Stop playback and try again.':'BDA の受信バッファがあふれました。視聴を停止し、やり直してください。',
    'Signal level is not available for this BDA profile.':'この選局方式では受信レベルを取得できません。',
    'Choose a driver':'ドライバーを選択','Use BonDriver':'BonDriver を使用','Check your tuner':'チューナーを確認',
    'Choose a trusted DLL. Yuri TV reads the matching .ch2 file without modifying it.':'信頼できる DLL を選んでください。同名の .ch2 ファイルは読み取り専用で取り込みます。',
    'Finish or cancel scheduled recordings before changing tuners.':'録画の終了を待ち、録画予約を解除してからチューナーを切り替えてください。',
    'Yuri TV opens the tuner only for playback, recording, scanning or a guide update.':'視聴・録画・チャンネルスキャン・番組表の取得時にチューナーを使用します。',
    'Check the channels listed by this driver. Your TVTest files will not change.':'ドライバーのチャンネルをスキャンします。TVTest の設定ファイルは変更しません。',
    'Signal level is reported by the driver. Units vary by tuner.':'受信レベルはドライバーの報告値です。単位は機種により異なります。',
    'Signal level':'受信レベル','Driver channel':'チャンネル番号','Tuning space':'チューニング空間',
    'Choose a trusted local BonDriver DLL for Windows x86 or x64.':'この PC にある信頼できる BonDriver（32 ビット／64 ビット）を選んでください。',
    'The driver is missing or has changed. Select it again.':'ドライバーが見つからないか、変更されています。選び直してください。',
    'The tuner driver stopped responding. Check the device and driver.':'チューナーが応答しません。機器とドライバーを確認してください。',
    'No matching TV service. Check the antenna or scan this driver again.':'該当する放送を受信できません。アンテナを確認するか、再スキャンしてください。',
    'The tuner could not open. Close other viewers and check the device.':'チューナーを開けません。他の視聴アプリを終了し、機器を確認してください。',
    'The driver or one of its dependencies could not be loaded.':'ドライバーまたは必要なファイルを読み込めません。',
    'Choose a driver that supports IBonDriver2.':'IBonDriver2 対応のドライバーを選んでください。',
    'Invalid TVTest channel list.':'TVTest のチャンネルファイルを読み込めません。',
    'No matching tuning space. Select the correct driver or use its TVTest .ch2 list.':'該当するチューニング空間がありません。ドライバーまたは .ch2 ファイルを確認してください。',
    'This driver did not return a TS188 stream.':'このドライバーは 188 バイトの TS を出力していません。',
    Home:'ホーム',Menu:'メニュー','Main menu':'メインメニュー',Library:'ライブラリ',Settings:'設定',
    'Display language':'表示言語','Weather Area':'天気予報の地域','Channel Setup':'チャンネル設定',
    'Guide Settings':'番組表の設定','Video preview':'視聴中の映像を表示','Shortcut bar':'操作ガイドを表示',
    'Auto-scroll descriptions':'番組内容を自動スクロール',
    'Long descriptions scroll slowly after three seconds. Select the text to read it in full.':'長い番組内容は3秒後にゆっくり流れます。選ぶと全文を表示します。',
    'Auto-scroll is paused while Reduce Motion is on.':'視差効果を減らす設定のため、自動スクロールは停止中です。',
    'Language applies to this window only.':'表示言語を保存できません。この画面でのみ有効です。',
    'Badge Guide':'番組記号一覧','Badge guide':'番組記号一覧','Close badge guide':'番組記号一覧を閉じる',
    'Badge language':'番組記号の言語','Back to menu':'メニューに戻る','Back to playback':'視聴に戻る',
    'Close menu':'メニューを閉じる',Search:'検索','Search channels':'チャンネル検索','Search Channels':'チャンネル検索',
    'Search Programs':'番組検索','Search programs':'番組検索',Channels:'チャンネル','All Channels':'すべてのチャンネル',
    'Live TV':'テレビ','Watch Live':'視聴する',Favorites:'お気に入り','Recently Watched':'視聴履歴',
    'TV Guide':'番組表',Planner:'予約一覧',Recordings:'録画一覧',Weather:'天気',Stations:'放送局',
    Diagnostics:'受信診断','TV Mode':'テレビモード',Desktop:'デスクトップモード',Receiver:'受信機',
    Connected:'接続済み',Connecting:'接続中','In use':'使用中','Check Receiver':'受信機を確認','Receiver Status':'受信機の状態',
    'Receiver offline':'受信機未接続','Receiver busy':'受信機は使用中です','Receiver in use':'受信機は使用中です',
    'Find channels':'チャンネルスキャン',Signal:'受信レベル',Reception:'受信状況',Play:'再生','Play Clip':'映像を再生',
    Replay:'再生','Replay Clips':'再生クリップ','Guide only':'番組表のみ','Broadcast source':'放送切換',
    Pause:'一時停止','Next feature':'次へ','Previous feature':'前へ','Home Slideshow':'ホームのスライドショー',
    'Transition duration':'切り換え時間',Slideshow:'スライドショー',Shortcuts:'操作ガイド',Preview:'プレビュー',
    Reset:'初期設定に戻す',Faster:'速く',Slower:'遅く','Now Playing':'視聴中','Add to Favorites':'お気に入りに追加',
    'Add favorite':'お気に入りに追加','Remove favorite':'お気に入りから削除','Show channels':'チャンネルを表示',
    'Hide sidebar':'サイドバーを閉じる','Show sidebar':'サイドバーを表示',Close:'閉じる',Open:'開く',
    Terrestrial:'地デジ','Terrestrial Guide':'地デジ番組表','BS Guide':'BS番組表','BS Channels':'BSチャンネル',
    'Terrestrial Channels':'地デジチャンネル','Program Details':'番組詳細','Program details':'番組詳細',
    'Program options':'番組メニュー',Details:'番組詳細',Options:'サブメニュー','No data':'番組情報なし',
    'No program information':'番組情報がありません','Program unavailable':'番組情報がありません',
    'Up Next':'次の番組','Up next':'次の番組','Next day':'翌日','Previous day':'前日',Today:'今日',Now:'現在',
    Back:'戻る',Cancel:'キャンセル',Live:'放送中','Stop live TV':'視聴を終了','Stop playback':'再生を停止',
    Captions:'字幕','Captions off':'字幕 切','Captions on':'字幕 入','Data Broadcast':'データ放送',
    'Data broadcast':'データ放送',Data:'データ放送',Volume:'音量','Full screen':'全画面',Mute:'消音',Unmute:'消音解除',
    'Guide dates':'日付選択','Guide navigation':'番組表の操作','Listings received':'番組情報取得済み',
    'No listings received yet':'番組情報未取得','Update Guide':'番組表を更新','Update All':'全局更新',Update:'更新',
    'Stop TV & Update':'視聴を終了して更新','Stopping…':'停止中…',Stop:'停止',
    'Live TV will stop while the receiver collects listings. Allow 30–60 seconds per frequency. You can stop the update at any time.':'番組情報を取得するため、視聴を終了します。1周波数あたり30～60秒かかります。途中で停止できます。',
    'Schedule recording':'録画予約','Record now':'今すぐ録画','Record in background · Original TS':'放送画質でバックグラウンド録画（TS）',
    'Recording runs in the background. Keep the PC awake.':'録画中はパソコンをスリープさせないでください。',
    'Received from this broadcast':'放送から取得した番組情報','Save this channel · Original TS':'このチャンネルを放送画質で録画（TS）',
    'Remind me':'開始前に通知','Show an alert without changing channels':'チャンネルを切り換えずに通知します',
    'Watch reservation':'視聴予約','Scheduled recording':'録画予約',Reminder:'お知らせ',Reservation:'予約',
    'Cancel reservation':'予約を取り消す','No reservations':'予約はありません','No saved recordings':'録画番組はありません',
    'Open recordings':'録画一覧を開く','On now':'放送中',Upcoming:'放送予定',All:'すべて',Scheduled:'予約済み',
    Recording:'録画中',Complete:'完了',Missed:'未実行',Failed:'失敗','Partial recording':'一部録画',Switching:'選局中',
    'No programs found':'該当する番組はありません','Find a program':'番組を探す','Broadcast listings':'番組情報',
    'No listings received':'番組情報未取得','Close program search':'番組検索を閉じる','Clear search':'検索をクリア',
    'Program results':'検索結果','Program time filter':'放送時間帯','Title, topic, channel or badge':'番組名・キーワード・放送局・番組記号',
    'Search received listings by title, channel or badge.':'取得済みの番組情報を番組名・放送局・番組記号で検索します。',
    'Try a different search term or time filter.':'キーワードや放送時間帯を変更してください。',
    'Watch a live channel to receive its broadcast listings.':'テレビを視聴すると、番組情報を取得できます。',
    'Choose a genre or search by title, topic, channel or badge.':'ジャンルを選ぶか、番組名・キーワード・放送局・番組記号で検索してください。',
    'All genres':'すべてのジャンル',Browse:'選択',Video:'映像',Audio:'音声',Services:'サービス',Accessibility:'バリアフリー',
    Programs:'番組',Category:'分類',Japanese:'日本語',English:'英語',Archive:'保存分',
    'No forecast received':'天気予報未取得','Waiting for weather data':'天気予報を受信中','Postal code or location':'郵便番号または地名',
    'Choose Weather Area':'天気予報の地域を選択','Use Location Services':'位置情報を使う','Saved forecast':'保存済みの予報',
    'National Outlook':'全国の天気','3-Hour Forecast':'3時間ごとの予報','Saved offline':'保存済み','this session':'今回の起動中',
    'Reset to reception area':'受信地域に戻す','Your device may use a network to locate you. Yuri TV matches areas locally.':'位置情報の取得時に端末が通信することがあります。地域の照合は端末内で行います。',
    'Open Live TV and watch BS Asahi (BS 151). When the station broadcasts a forecast, Yuri TV saves it automatically.':'テレビでBS朝日（BS 151）を選局してください。天気予報を受信すると自動的に保存します。',
    'Connect your receiver and watch BS Asahi (BS 151) in Live TV. A received forecast can be read here offline.':'受信機を接続し、BS朝日（BS 151）を選局してください。取得した天気予報はオフラインでも確認できます。',
    'Data broadcast detected':'データ放送を検出','Could not read broadcast data':'データ放送を読み込めませんでした',
    'No supported data service':'対応するデータ放送がありません',
    'The data service was detected. Keep BS Asahi playing while the forecast arrives.':'データ放送を検出しました。BS朝日を選局したままお待ちください。',
    'Keep the channel playing while Yuri TV checks for broadcast weather.':'天気予報の有無を確認しています。そのままお待ちください。',
    Forecast:'予報',Rain:'雨',Cloudy:'曇り',Snow:'雪',Clear:'晴れ',Blue:'青',Red:'赤',Yellow:'黄',Green:'緑',
    Remote:'リモコン','Hide remote':'リモコンを閉じる','Show remote':'リモコンを表示',Up:'上',Down:'下',Left:'左',Right:'右',OK:'決定',
    'Weather area':'天気予報の地域',Delete:'削除',Reader:'カードリーダー','Saved Weather':'保存した天気予報',
    'Manage channels':'チャンネル管理','Find your channels':'チャンネルを設定',
    'Receive NHK broadcasts':'NHKの放送を受信する','Include NHK in channels and TV Guide.':'チャンネル一覧と番組表にNHKを表示します。',
    'From the local channel list. Reception not verified.':'保存済みのチャンネルから復元しました。現在の受信状況は未確認です。',
    'Included in channels and TV Guide.':'チャンネル一覧と番組表にNHKを表示しています。',
    'No NHK channels saved. Scan the broadcast source.':'NHKの登録がありません。放送の種類を選んでスキャンしてください。',
    'Could not save channel preferences.':'チャンネル設定を保存できませんでした。',
    'Check the receiver before changing channels.':'受信機の状態を確認してから設定を変更してください。',
    'Channels withheld by receiver':'受信機の設定により除外','NHK reception is not enabled on the receiver.':'受信機側でNHKの受信が有効になっていません。',
    'Choose a broadcast source to manage its channel list.':'設定する放送の種類を選んでください。',
    'BS Satellite':'BSデジタル','View channel list':'チャンネル一覧','Scan for changes':'再スキャン','Scan for channels':'チャンネルスキャン',
    'Start Scan':'スキャン開始',Done:'完了','Not Now':'あとで','Saved Channels':'登録チャンネル',
    'Live Diagnostics':'受信診断','Diagnostics categories':'診断項目',Transport:'伝送',Timing:'タイミング',Playback:'再生',
    Service:'サービス','Receiver and browser · Live':'受信機とプレーヤーの状態','Displayed FPS':'表示フレームレート',
    'Picture queue':'映像キュー','Dropped frames':'ドロップフレーム','Playback quality':'再生品質','Browser counters':'ブラウザー統計',
    State:'状態',Playing:'視聴中',Paused:'一時停止中',Readiness:'準備状態','Enough data':'データ充足',Playhead:'再生位置',
    'Video frames':'映像フレーム','Dropped / total':'ドロップ数／総数','Dropped share':'ドロップ率','Playback rate':'再生速度',
    'Frame callbacks >75 ms':'フレーム通知間隔 >75 ms','Longest callback interval':'最大通知間隔',
    'Only one frame in gap':'間隔内に1フレームのみ','Submissions >75 ms':'描画間隔 >75 ms','Longest submission interval':'最大描画間隔',
    'Fallback submissions':'代替描画回数','Longest UI interval':'最大UI更新間隔','Longest decoder interval':'最大デコード間隔',
    'Longest TS read interval':'最大TS読み出し間隔','Video PTS gaps >60 ms':'映像PTS間隔 >60 ms','TS pull wait · max':'TS取得待ち（最大）',
    'Decoder credit wait · max':'デコーダー空き待ち（最大）','Receiver read · max':'受信読み出し（最大）',
    'SI + pipe input · max':'SI処理・パイプ入力（最大）','Clear stream read · max':'処理済みTS読み出し（最大）',
    'Service selection + data · max':'サービス選択・データ処理（最大）','Selected A/V wait · max':'選択中の映像・音声の待ち（最大）',
    'State lock · max':'状態ロック（最大）','Host pipe write · max':'パイプ書き込み（最大）','Peak picture queue':'映像キュー最大値',
    'Peak video lead':'映像の最大先行時間','Pressure skips':'高負荷時のスキップ','PTS resets':'PTSリセット',
    'Submission lateness (− early)':'描画の遅れ（負は先行）','Peak submission offset':'最大描画ずれ',
    'Skipped before display':'表示前のスキップ','Audio underrun time':'音声バッファー不足時間','Decoded audio PTS gaps':'音声PTSの不連続',
    'Output volume':'出力音量','Decoded output':'デコード出力','Yuri TV player':'プレーヤー',
    '← → Tabs · ↑ ↓ Browse · Enter Expand · Esc Close':'← → 項目切換　↑ ↓ 選択　Enter 展開　Esc 閉じる',
    Offline:'オフライン',Received:'受信済み',Yes:'はい',No:'いいえ',Unknown:'不明',Enabled:'有効',Disabled:'無効',
    'Terrestrial Television':'地上デジタル放送','Tokyo Skytree':'東京スカイツリー','Connecting…':'接続中…',
    'Connecting to receiver…':'受信機に接続しています…','No saved BS channels':'BSの登録チャンネルがありません',
    'No saved Terrestrial channels':'地デジの登録チャンネルがありません',
    'Schedule':'予約番組','Original TS':'放送画質（TS）','Stop recording':'録画を停止',Timer:'予約録画',Manual:'手動録画',
    'Select a future program in TV Guide to watch, record or set a reminder.':'番組表で放送予定の番組を選ぶと、視聴予約・録画予約・通知の設定ができます。',
    'Press V while watching to record live TV.':'視聴中に V キーを押すと、録画を開始します。',
    'Keep the PC awake and the receiver available.':'パソコンをスリープさせず、受信機を使用できる状態にしてください。',
    'Cancel watch reservation':'視聴予約を取り消す','Cancel scheduled recording':'録画予約を取り消す','Cancel reminder':'通知を取り消す',
    'Waiting for complete station resources…':'データ放送の受信を待っています…','Could not display this station’s data broadcast.':'この局のデータ放送を表示できませんでした。',
    'Waiting for the station’s data broadcast…':'データ放送を受信しています…','Opening data broadcast…':'データ放送を起動しています…',
    'No supported data broadcast on this channel':'このチャンネルでは対応するデータ放送を受信できません',
    'Opening station page…':'放送局のページを開いています…','Waiting for the station’s data directory…':'データ放送の管理情報を受信しています…',
    'Checking the data service…':'データ放送を確認しています…','Receiving linked page':'リンク先を受信中','Receiving station page':'放送局のページを受信中',
    'Receiving pages':'ページを受信中','Waiting for clear data':'データを再受信中','Station data':'データ放送',
    Area:'地域設定','Change area':'地域を変更','Change weather area':'天気予報の地域を変更',Outlook:'全国の天気','From the antenna':'放送から受信',
    'Postal code or city':'郵便番号または市区町村名','Only your forecast area is saved. Postal search works offline.':'保存するのは天気予報の地域のみです。郵便番号はオフラインで検索できます。',
    'Location unavailable. Try a postal code or city.':'位置情報を取得できません。郵便番号または市区町村名を入力してください。',
    'Finding nearby areas…':'周辺の地域を検索中…','Nearby areas · Approximate. Choose your area.':'お近くの地域を選んでください。',
    'Area list unavailable.':'地域一覧を表示できません。','Local address index unavailable.':'住所データを読み込めません。',
    'Enter all 7 digits.':'郵便番号を7桁で入力してください。','Code not listed. Try a city or ward.':'該当する郵便番号がありません。市区町村名で検索してください。',
    'No forecast area for this code. Try a city.':'予報地域が見つかりません。市区町村名で検索してください。',
    'Choose your area.':'地域を選んでください。','Matching area':'該当地域','Matching areas':'該当地域',
    'No matching area. Try a postal code.':'該当地域がありません。郵便番号で検索してください。','Reception area & suggestions':'受信地域と候補',
    'Suggested areas':'地域の候補','Forecast saved':'天気予報を保存しました','Choose area':'地域を選択',
    'Receiver connected':'受信機接続済み','Receiver not checked':'受信機未確認','Close Receiver':'受信機情報を閉じる',
    'Close Channel Setup':'チャンネル設定を閉じる','Check Again':'再確認','Try Again':'再試行','Broadcast sources':'受信できる放送',
    'Terrestrial and BS':'地デジ・BS','Reported by the receiver':'受信機情報',Project:'プロジェクト',Backend:'バックエンド','Protocol version':'プロトコルバージョン',
    'Checking your receiver':'受信機を確認中','Reading receiver status and channel list…':'受信機の状態とチャンネル一覧を取得しています…',
    'Check your connection':'接続を確認してください','Check the connection to your paired receiver.':'登録した受信機との接続を確認してください。',
    'Saved channels':'登録チャンネル','Saved Terrestrial channels':'登録チャンネル（地デジ）','Saved BS channels':'登録チャンネル（BS）',
    'Scan for Channels':'チャンネルスキャン','Import List':'一覧を取り込む','No saved channels':'登録チャンネルがありません',
    'Scan details':'スキャンの詳細','Last scan stopped':'前回のスキャンは中断されました','Scan stopped':'スキャンを中断しました',
    'Scanning updates the receiver cache. Only Save replaces your Yuri TV list.':'スキャンで受信機の情報を更新します。「保存」を選ぶまで登録チャンネルは変更されません。',
    'Saving adds or updates channels and keeps your other saved channels.':'見つかったチャンネルを追加・更新します。ほかの登録チャンネルは残ります。',
    'The receiver is in use. Close the other viewer, then check again.':'受信機は使用中です。ほかの視聴アプリを終了してから再確認してください。',
    'Terrestrial antenna':'地デジアンテナ','BS satellite':'BSデジタル','Known frequencies':'登録済みの周波数','UHF frequencies':'UHF全帯域',
    'Right-hand polarization':'右旋円偏波','Use All UHF Frequencies':'UHF全帯域をスキャン','Use Known Frequencies':'登録周波数のみスキャン',
    'Stopping scan':'スキャンを停止中','Finding channels':'チャンネルをスキャン中','Waiting for the receiver to finish.':'受信機の処理が終わるまでお待ちください。',
    'Keep your terrestrial antenna connected.':'地デジアンテナを接続したままお待ちください。','Keep your satellite cable connected.':'BSアンテナを接続したままお待ちください。',
    'Frequencies checked':'確認済みの周波数','Cancel Scan':'スキャンを中止','Finishing scan':'スキャンを終了中','Preparing scan':'スキャンを準備中',
    'Channel results':'検出したチャンネル','Scan results':'スキャン結果','Save Channels':'保存','Import Channels':'取り込む',Discard:'保存せずに戻る',
    'No channels verified':'受信を確認できませんでした','No channels found':'チャンネルが見つかりません','Your saved channels are unchanged.':'登録チャンネルは変更されていません。',
    'Back to Channels':'チャンネルに戻る','Back to Scan':'スキャンに戻る','Scan Options':'スキャン設定','Error correction':'誤り訂正','TMCC frame marker':'TMCCフレーム同期',
    'Scan cancelled · No changes saved':'スキャンを中止しました。変更は保存されていません。','Not supported':'非対応',
    'Close diagnostics':'受信診断を閉じる','No active live service':'視聴していません','RF lock':'RFロック',Online:'接続済み',
    'Receiving data broadcast…':'データ放送を受信しています…','Opening BS Asahi…':'BS朝日を開いています…',
    'Station view':'放送局の画面','Station data broadcast':'放送局のデータ放送','End':'終了','Ended':'再生終了',
    'Last receiver snapshot':'前回の受信データ','Interrupted':'中断','Audio settings':'音声設定',
    'Waiting for live TV':'選局待ち',Constellation:'コンスタレーション','MER estimate':'推定MER','Sample age':'取得後の経過時間',
    'I/Q pairs':'I/Qサンプル数','No live symbols':'受信データなし','RF front end':'RFフロントエンド',Demodulator:'復調器',
    'Start live TV to see demodulator measurements.':'テレビを視聴すると復調器の測定値を表示します。',
    'Waiting for signal lock and a current receiver sample.':'同期と測定データの受信を待っています。',
    'This receiver does not support live symbol observation.':'この受信機はシンボルの観測に対応していません。',
    'This receiver has not reported fresh terrestrial symbol estimates.':'地デジの最新のシンボル推定値がありません。',
    'No fresh SYM1 symbol window from the receiver.':'受信機から最新のSYM1データが届いていません。',
    'Soft-decision estimate from demodulator LLRs. Not raw I/Q.':'復調器の対数尤度比から求めた軟判定推定値です。生のI/Qではありません。',
    'SYM1 decision-directed estimate against the nearest unit 8PSK symbol. Not C/N.':'最も近い8PSK信号点を基準にした判定帰還型の推定値です。C/Nではありません。',
    'BER unavailable: no stage-specific bit-error count and denominator for this sample.':'BER算出不可：測定段階ごとの誤りビット数と総ビット数が得られていません。',
    'RF readings are available when a matching live service is tuned.':'選局中のチャンネルに対応するRF測定値を表示します。',
    'Requested RF':'設定RF周波数','Requested IF':'設定IF周波数','Reported IF':'受信機のIF周波数',Gain:'利得','Carrier offset':'搬送波周波数偏差',
    'No valid FPGA sample for this service.':'このサービスの有効なFPGA測定値はありません。','Sync & error correction':'同期・誤り訂正',
    'FPGA totals':'FPGA累計','Current acquisition':'今回の受信','Across acquisitions':'受信開始からの累計',Connection:'接続情報',
    'Receiver state':'受信機の状態','Snapshot age':'取得後の経過時間','Available to tune':'選局可能','Session drained':'排出完了',
    'TS rate':'TS伝送レート',Packets:'パケット数','Continuity errors':'連続性エラー','Transport integrity':'TSの整合性',
    'PID distribution':'PID別内訳',Role:'種別',Scrambled:'スクランブル',Channel:'チャンネル','TS wait':'TS待ち',Frame:'初回描画',
    'Terrestrial saved':'登録済み地デジ','BS saved':'登録済みBS','Receiver list':'受信機の一覧','Channel identity':'チャンネル情報',
    'No selected live service.':'選局されていません。',Station:'放送局','Service ID':'サービスID','Transport stream ID':'TS識別子',
    'Original network ID':'オリジナルネットワークID','EPG entries':'番組情報件数','Last channel scan':'前回のスキャン',
    'Entry blocks':'入口ブロック','Complete modules':'取得済みモジュール','Data blocks processed':'処理済みブロック',
    'Reused blocks':'再利用ブロック','CRC failures':'CRCエラー','Continuity gaps':'不連続箇所','Skipped input buffers':'入力バッファーの破棄数',
    'Player volume':'音量','Volume up':'音量を上げる','Volume down':'音量を下げる','Sample area':'地域の例','Saved area':'設定地域',
    'Reception area':'受信地域','BS Asahi':'BS朝日','Previous':'前のチャンネル',
    'Audio queued at last write':'直近の音声バッファー量','Missing audio by PTS':'PTS上の音声欠落時間',
    'Waiting for a live transport snapshot.':'TSの受信を待っています。','TEI packets':'TEI付きパケット','PSI CRC errors':'PSIのCRCエラー',
    'Signalled discontinuities':'不連続の通知','Duplicates / malformed':'重複／不正な形式','Scrambled packets':'スクランブルパケット',
    'Post-CA scramble':'限定受信処理後のスクランブル','RS bad tags':'RSエラータグ','RS corrected symbols / packets':'RS訂正シンボル／パケット',
    'Source skips / duplicates':'入力欠落／重複','Scrambled / damaged packets':'スクランブル／破損パケット',
    'Idle':'待機中','Stopping':'停止中','Starting':'起動中','Acquiring':'同期中','Muted':'消音中','Busy':'使用中',
    'Audio description':'解説放送','Audio tracks':'音声切換','Subtitles':'字幕',
    'Waiting for a matching live snapshot':'選局中の受信データを待っています。','Waiting for service identity.':'サービス情報を取得中です。',
    'Sync losses':'同期外れ','T media flags':'地デジ伝送フラグ','Constellation not available':'信号点データなし',
    'Sample age on receiver':'受信機での取得経過時間','FIFO level / peak':'FIFO使用量／最大','DDR occupancy':'DDR使用量',
    'Cycle wraps':'カウンター周回数','Unexpected epochs':'想定外の世代変更','Ambiguous gaps':'判別不能な欠落',
    'No PID counters reported.':'PID別の統計がありません。','Stream & throughput':'ストリームと転送速度','Receiver output':'受信機出力',
    'No receiver stream statistics.':'受信機のストリーム統計がありません。','Stream connected':'ストリーム接続','Payload sent':'送信データ量',
    'Queue high-water mark':'キュー最大使用量','Slow receiver disconnects':'受信遅延による切断','Transport totals':'伝送統計',
    'Recent tunes':'最近の選局','Milliseconds':'ミリ秒','Recent channel timings':'最近の選局時間','Worker':'起動',
    'Worker start, wait for first TS, then program tables. Frame is the total from selection to first picture.':'起動、最初のTSを受信するまでの時間、番組情報の取得時間を示します。初回描画は選局から映像が表示されるまでの合計時間です。',
    'Receiver startup':'受信機起動','Mode change':'放送切換','RF reused':'RF設定を再利用','Same mode':'同一方式','Timing unavailable.':'計測値なし',
    'Stop and drain':'停止・排出','Release and prepare':'解放・準備','Mode switch and checks':'方式の切り換えと確認','Configure and start':'設定・起動',
    'Request to frame':'選局から初回描画まで',Tune:'選局','Same RF':'同一周波数','First A/V packets':'最初の映像・音声パケット',
    'Yuri TV pipeline':'Yuri TV の処理時間','Channel change':'チャンネル切換','Windows clock':'Windows側の計測',
    'Previous channel released':'前のチャンネルを解放','Prepare tuner connection':'受信機への接続準備','Tune acknowledged':'選局応答',
    'Open stream':'ストリーム開始','Stream to first TS':'開始から最初のTSまで','TS to clear packets':'TS受信から復号まで',
    'Select A/V packets':'映像・音声の選択','Preconnected stream':'事前接続','Local service change':'同一TS内の選局',
    'First frame media time':'先頭フレームの再生位置','First to second picture':'1枚目から2枚目まで',
    'Receiver switch timing':'受信機の選局時間','No switch timing reported by the receiver for this service.':'このサービスの選局時間は取得できていません。',
    'Worker ACK':'起動応答','Lock observed':'同期確認','First TS':'TS受信開始','PMT ready':'PMT取得完了','First send':'送信開始',
    'Old prefix packets':'先頭の旧パケット','Buffered ahead':'先読み量','Waiting for the first frame.':'映像の表示を待っています。',
    'Start live TV to see playback counters.':'視聴を開始すると再生統計を表示します。','Current data':'現在のデータ','Future data':'先読みデータ',
    'Buffer ahead':'先読み時間','Output statistics are not available until the stream opens.':'受信開始後に出力統計を表示します。',
    'Coded dimensions':'符号化サイズ','Display dimensions':'表示サイズ','Playback path':'再生方式','Selected TS bytes':'選択TSのデータ量',
    'Audio blocks':'音声ブロック','Audio resyncs':'音声の再同期','Programme map PID':'PMT PID','Multiplex centre':'中心周波数',
    'Entry PID':'入口PID','One-time sample':'今回のみ保存','Data files saved':'保存ファイル数','Last carrier':'最後の搬送波','Receiver code':'受信機コード',
    'Updating Guide':'番組表更新中',Scanning:'スキャン中','Guide update stopped':'番組表の更新を停止しました',
    'Recording on another frequency':'別の周波数で録画中','Recording in progress':'録画中','P for Planner':'P キーで予約一覧',
    'This program may require a subscription. Check your viewing plan.':'有料番組の可能性があります。ご契約内容を確認してください。',
    'Windows could not find the configured smart card reader.':'設定されたカードリーダーがWindowsで認識されていません。',
    "Windows couldn't get a response from the card reader. Reconnect the USB reader and try again.":'カードリーダーが応答しません。USBケーブルを抜き差ししてから、もう一度選局してください。',
    'The local decoder stopped responding before the first picture. Check the card reader and try again.':'映像が表示される前にデコーダーの応答が途絶えました。カードリーダーを確認し、もう一度選局してください。',
    'No card detected. Insert your viewing card.':'カードが認識されていません。視聴用カードを挿入してください。',
    'Card detected. Check viewing rights for this channel.':'カードを認識しました。このチャンネルの視聴契約を確認してください。',
    'Check the smart card reader and viewing card.':'カードリーダーと視聴用カードを確認してください。',
    'Live video could not be decoded.':'映像をデコードできませんでした。','Broadcast ended.':'放送が終了しました。',
    'Recording transport unavailable':'録画データを読み込めません','Recording unavailable':'録画番組を再生できません',
    'Receiver unavailable. Check the connection.':'受信機を使用できません。接続を確認してください。',
    'The receiver changed. Check the connection before retrying.':'受信機の状態が変わりました。接続を確認して再試行してください。',
    'Live connection interrupted. Check the receiver.':'接続が途切れました。受信機を確認してください。',
    'No captions available for this service':'このチャンネルには字幕がありません','No caption track':'字幕なし','Waiting for captions':'字幕を受信中',
    'Caption preview':'字幕プレビュー',Record:'録画',Fullscreen:'全画面','Back 15 seconds':'15秒戻す','Forward 15 seconds':'15秒進む',
    'Next audio track':'音声切換',Highlights:'見どころ',Events:'イベント','ANN News':'ANNニュース',Sections:'項目',
    'Read':'読む','Select':'決定','Enter to select':'Enter で決定','Session only':'今回のみ','↑ ↓　Scroll':'↑ ↓　スクロール',
    'Watch a channel to open Data Broadcast':'テレビを選局してからデータ放送を開いてください。','Slideshow Settings':'スライドショーの設定',
    'Previous in selection':'前の番組','Next in selection':'次の番組','Seek':'再生位置','Program information unavailable':'番組情報がありません'
  };
  const months='Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  function word(s){
    if(Object.hasOwn(ja,s))return ja[s];
    const d=/^([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4}))?( archive)?$/.exec(s);
    if(!d||!months.includes(d[1]))return s;
    return (d[3]?d[3]+'年':'')+(months.indexOf(d[1])+1)+'月'+d[2]+'日'+(d[4]?' 保存分':'');
  }
  function message(s){
    if(Object.hasOwn(ja,s))return ja[s];
    if(/^\d+m$/.test(s))return s.slice(0,-1)+'分';
    if(!/[ ·]/.test(s))return s;
    return s.replace(/^(\d+) Terrestrial · (\d+) BS$/,'地デジ $1局・BS $2局')
      .replace(/^(\d+) saved$/,'登録済み $1件')
      .replace(/^(\d+) saved in Yuri TV · (\d+) reported by receiver$/,'Yuri TV $1件・受信機 $2件')
      .replace(/^(\d+) channels? in Yuri TV\.( From the ST-02 list on this PC\.)?$/,(_,n,st)=>n+'チャンネル登録済み'+(st?'（ST-02から取得）':''))
      .replace(/^(\d+) channels? found/,'$1チャンネルを検出')
      .replace(/^(\d+) frequenc(?:y|ies) not verified$/,'未確認の周波数：$1件')
      .replace(/(\d+) of (\d+) checked$/,'$1／$2 確認済み')
      .replace(/(\d+) of (\d+) blocks$/,'$1／$2 ブロック').replace(/(\d+) of (\d+) modules$/,'$1／$2 モジュール')
      .replace(/(\d+) transport errors$/,'伝送エラー $1件')
      .replace(/^Connect the satellite cable to your receiver\. Yuri TV will check (\d+) frequenc(?:y|ies) and show you what it finds\.$/,'BSアンテナを接続してください。$1周波数を確認して、結果を表示します。')
      .replace(/^Check (\d+) frequenc(?:y|ies) (from saved and regional channel lists|in the receiver’s UHF range|one at a time\. This may take several minutes)\. Connect your terrestrial antenna before starting\.$/,'地デジアンテナを接続してください。$1周波数を順に確認します。数分かかることがあります。')
      .replace(/^Terrestrial (\d+)/,'地デジ $1')
      .replace(/^Remote key (\d+)$/,'リモコン番号 $1').replace(/^Channel (\d+)$/,'チャンネル $1')
      .replace(/^((?:BS |CH)\d+) is not carrying a supported data broadcast\. Watch BS Asahi \(BS 151\) to receive a supported forecast\.$/,'$1 のデータ放送は非対応です。BS朝日（BS 151）を選局すると予報を受信できます。')
      .replace(/^Checking ((?:BS |CH)\d+)…$/,'$1 を確認中…')
      .replace(/^((?:BS |CH)\d+) may show weather in its own Data Broadcast page \(D\)\. Yuri TV has not decoded a forecast to save from this station\.$/,'$1 の予報は保存できていません。放送局のデータ放送（D）をご確認ください。')
      .replace(/^(\d+) Channels?$/,'$1チャンネル').replace(/^(\d+) min left$/,'残り$1分')
      .replace(/^(\d+) scheduled$/,'予約$1件').replace(/^(\d+) (received programs|programs in this archive)$/,'番組数：$1件')
      .replace(/^(\d+ \/ \d+) programs$/,'$1件').replace(/^(\d+)-Day Forecast$/,'$1日間の予報')
      .replace(/^No data at (\d\d:\d\d) JST$/,'$1の番組情報はありません')
      .replace(/^Watch at (\d\d:\d\d)$/,'視聴予約（$1）').replace(/^Switch to (.+) at start time$/,'開始時に$1に切り換えます')
      .replace(/^At (\d\d:\d\d)$/,'$1に放送').replace(/^Update (Terrestrial|BS|all channels)\?$/,(_,b)=>(b==='all channels'?'全局':word(b))+'の番組表を更新しますか？')
      .replace(/^Update (Terrestrial|BS) guide$/,(_,b)=>word(b)+'の番組表を更新')
      .replace(/^Update (Terrestrial|BS) listings · 30–60 seconds per transport$/,(_,b)=>word(b)+'の番組情報を取得（1周波数あたり30～60秒）')
      .replace(/^(.+) (\([^)]+\))$/,(_,label,k)=>word(label)+' '+k)
      .split('·').map(part=>part.replace(/^(\s*)(.*?)(\s*)$/,(_,l,t,r)=>l+word(t)+r)).join('·');
  }
  const attrs=['aria-label','aria-description','title','placeholder','alt'];
  const originals=new WeakMap();
  const skip='script,style,template,iframe,canvas,video,svg:not(.ldIq),kbd,body [lang],[translate=no],#caption,.japanTitle,.stationText,.programCard,.channelLine,.rsIdentity dd,code';
  function bind(node,attr){
    const value=attr?node.getAttribute(attr):node.data;
    const saved=originals.get(node)?.get(attr);
    if(saved&&value===saved.rendered){
      if(code==='ja')return;
      if(attr)node.setAttribute(attr,saved.source);else node.data=saved.source;
      originals.get(node).delete(attr);
      return;
    }
    if(saved)originals.get(node).delete(attr);
    if(code!=='ja'||!value||!/[a-z]/i.test(value))return;
    const text=value.trim();
    const rendered=value.replace(text,()=>message(text));
    if(rendered===value)return;
    if(!originals.has(node))originals.set(node,new Map());
    originals.get(node).set(attr,{source:value,rendered});
    if(attr)node.setAttribute(attr,rendered);else node.data=rendered;
  }
  function walk(node){
    if(node.nodeType===3)return bind(node);
    if(node.nodeType===1){
      if(node.matches(skip)||node.hasAttribute('lang'))return;
      for(const a of attrs)if(node.hasAttribute(a))bind(node,a);
    }
    for(const child of node.childNodes)walk(child);
  }
  const changes=new MutationObserver(batch=>{
    changes.disconnect();
    try{
      for(const m of batch){
        const el=m.target.nodeType===3?m.target.parentElement:m.target;
        if(!el?.isConnected||el.closest(skip))continue;
        if(m.type==='attributes')bind(el,m.attributeName);
        else if(m.type==='characterData')bind(m.target);
        else for(const node of m.addedNodes)if(node.isConnected)walk(node);
      }
    }finally{observe()}
  });
  function observe(){
    if(code==='ja')changes.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:attrs});
  }
  function set(lang){
    changes.disconnect();
    code=lang;
    document.documentElement.lang=lang;
    walk(document.body);
    observe();
  }
  if(code==='ja')set(code);
  return {
    get code(){return code},get locale(){return code==='ja'?'ja-JP':'en-US'},
    select(lang){
      if(lang!=='ja'&&lang!=='en')return false;
      set(lang);
      try{localStorage.setItem(key,lang);return true}catch{return false}
    },
    apply(node){if(code==='ja')walk(node)},
    registerGenres(groups){for(const g of groups)ja[g.label]=g.ja}
  };
})();
