# Run with PowerShell 7. The installed help has no network dependencies.
$ErrorActionPreference='Stop'
$help=(ConvertFrom-Markdown -Path "$PSScriptRoot/HELP.md").Html.Replace('href="TUNERS.md"','href="#devices"')
$ids=[Collections.Generic.Queue[string]]::new()
'prepare','first','guide','keys','faq' | ForEach-Object { $ids.Enqueue($_) }
$help=[regex]::Replace($help,'<h2[^>]*>',{param($m) '<h2 id="'+$ids.Dequeue()+'">'})
if ($ids.Count) {throw 'Update the help navigation'}
$devices=[regex]::Replace((ConvertFrom-Markdown -Path "$PSScriptRoot/TUNERS.md").Html,' id="[^"]+"','').Replace('<h1>','<h2 id="devices">').Replace('</h1>','</h2>')
@"
<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'">
<title>Yuri TV ヘルプ</title><link rel="icon" href="images/icon.png">
<style>
*{box-sizing:border-box}body{margin:0;background:#111216;color:#f8f9fc;font:16px/1.9 "Yu Gothic UI","Meiryo",sans-serif;letter-spacing:.02em}
header{border-bottom:1px solid #ffffff20;padding:18px 5%;display:flex;align-items:center;gap:12px;line-height:1}
header img{width:42px}header b{font:700 25px "Segoe UI",sans-serif;letter-spacing:-.04em}
header span{color:#b2b9c7;margin-left:auto;font-size:14px}
main{width:min(1120px,92%);margin:44px auto;display:grid;grid-template-columns:200px minmax(0,1fr);gap:5%}
article{max-width:820px;overflow-wrap:anywhere}nav{position:sticky;top:30px;align-self:start}
a{color:#91c6ff;text-underline-offset:4px}nav a{display:block;color:#e1e6ef;padding:8px 13px;text-decoration:none;border-radius:10px}
nav a:focus-visible,nav a:hover{background:#2a3544}h1,h2,h3{letter-spacing:-.025em;line-height:1.45}
h1{margin:0;font-size:clamp(28px,4vw,46px)}h1+p{font-size:1.12em;color:#d0d7e5}h2{margin:2.1em 0 1em;padding-top:1.3em;border-top:1px solid #ffffff26;font-size:1.55em}
h2:target{color:#a4d1ff}article img{display:block;width:100%;border-radius:14px;border:1px solid #ffffff25}
p,li,td{color:#d9dee7}li{margin:.6em 0}li::marker{color:#7cbaff}strong{color:white}
table{border-spacing:0;width:100%;font-size:.95em}th,td{text-align:left;vertical-align:top;padding:12px;border-bottom:1px solid #ffffff27}
th{background:#232933}td:first-child{width:28%;font-weight:600}code{color:#d7e9ff;background:#272f3e;border-radius:5px;padding:1px 4px}
blockquote{border-inline-start:3px solid #70aeef;padding-left:1em;margin-left:0}footer{margin:55px 0;font-size:.86em;color:#b2b9c7}
@media(max-width:780px){main{display:block;margin-top:16px}nav{position:static;display:flex;flex-wrap:wrap;font-size:14px;margin:0 0 32px}nav a{padding:4px 10px}li{margin-left:-12px}td,th{padding:7px}}
@media print{body{background:white}*{color:black!important}main{display:block}nav{display:none}img{max-width:70%}tr,h2{break-inside:avoid}}
</style></head>
<body id="top"><header><img src="images/icon.png" alt=""><b>Yuri TV</b><span>ヘルプ　0.1.0</span></header>
<main><nav aria-label="目次"><a href="#prepare">用意するもの</a><a href="#first">最初の一局</a><a href="#guide">番組表と録画</a><a href="#keys">キー操作</a><a href="#faq">困ったときは</a><a href="#devices">機種別の設定</a></nav>
<article>$help
$devices
<footer>画面例はテスト用の入力で撮影しています。地球の写真：NASA / JSC, Randy Bresnik (ISS053-E-209380)。衛星は CG です。<br><a href="#top">ページの先頭へ</a></footer>
</article></main></body></html>
"@ | Set-Content -LiteralPath "$PSScriptRoot/index.html" -Encoding utf8
