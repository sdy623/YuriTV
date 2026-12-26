# Yuri TV — ライセンスと出典

Yuri TV の独自コードは GNU General Public License version 3 only（SPDX-License-Identifier: GPL-3.0-only）です。本文は [LICENSE](LICENSE)、この版のソースとビルド手順は [Yuri TV v0.1.0](https://github.com/sdy623/YuriTV/tree/v0.1.0) で公開しています。以下の素材やソフトウェアには、それぞれの利用条件が適用されます。製品名は機器やソフトウェアの識別のためのもので、各社・放送局・団体による公認を示すものではありません。

## 再生・受信

- [ZeroWave](https://github.com/Till0196/ZeroWave) © 2026 Till0196、Apache-2.0。リビジョン 3dae27a のデコーダーおよび音声ミックス処理を使用。単独ビルド用に依存関係を整理し、Yuri TV 用の WebAssembly 入出力を追加しました。native/mediadecoder、native/src/mix.rs、licenses/ZeroWave-* をご覧ください。Rust の依存ライブラリの表示も licenses に収録しています。
- ZeroWave Plugins のデータ放送ランタイム 0.1.2 © 2026 Till0196、Apache-2.0。ローカルで読み込むために圧縮して収録。assets/databroadcast-LICENSE.txt と databroadcast-NOTICE.txt を添付しています。
- PYNQ-LibreSDR（BSD-3-Clause）、Windows 受信アダプター（GPLv3）。_receiver 内の LICENSE-receiver.txt、LICENSE-windows-adapter.txt をご覧ください。
- 地上波の放送局情報は [NHK 放送技術研究所 antwapp4hc](https://github.com/nhkrd/antwapp4hc) のデータを加工しました。MIT ライセンス本文と出典は _receiver 内の THIRD_PARTY_ANTWAPP4HC_MIT.txt と各 metadata.json に記載しています。

## 画面・地名

- Norigin Spatial Navigation、Motion、Lucide、Lodash、[weather-animations](https://github.com/g3sthousen/weather-animations) を使用。各ライセンスは assets および licenses に同梱しています。
- Inter、Noto Sans JP は SIL Open Font License 1.1。書体のライセンスは assets をご覧ください。
- 郵便番号・市区町村検索は、日本郵便の[郵便番号データ](https://www.post.japanpost.jp/service/search/zipcode/download/utf-zip.html)と[ローマ字データ](https://www.post.japanpost.jp/service/search/zipcode/download/roman-zip.html)、[code4fukui/localgovjp](https://github.com/code4fukui/localgovjp)（CC0）を加工しました。地理情報には [Natural Earth](https://www.naturalearthdata.com/)（パブリックドメイン）も使用しています。天気予報を同梱したものではありません。

## 写真

BS 画面の地球は [Japan at Night](https://science.nasa.gov/earth/earth-observatory/japan-at-night-147987/)（NASA / JSC、Randy Bresnik、ISS053-E-209380）の写真をトリミングし、色と遠近感を調整したものです。手前の衛星は CG です。

地デジ画面の写真は、表示に合わせて切り抜き、縮小、階調調整などを行っています。各写真の加工版（画面例中の写真を含む）にも、表のライセンスを適用します。

| ファイル | 撮影者・原作 | ライセンス |
| --- | --- | --- |
| media/sky-dither.png | Kakidai · [Tokyo Skytree - Afterglow 2](https://commons.wikimedia.org/wiki/File:Tokyo_Skytree_-_Afterglow_2.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| media/yoko.jpg | Suicasmo · [Mitsuike Park 20230401-5](https://commons.wikimedia.org/wiki/File:Mitsuike_Park_20230401-5.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| media/urawa.jpg | 京浜にけ · [Saitama Hiranohara Transmitting Station 1](https://commons.wikimedia.org/wiki/File:Saitama_Hiranohara_Transmitting_Station_1.JPG) | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |
| media/miyama.jpg | Xser21 · [Makuharicity2](https://commons.wikimedia.org/wiki/File:Makuharicity2.jpg)（幕張新都心の写真です） | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |

## Windows 配布版

配布版では app が Studio、licenses が Notices というフォルダー名になります。Microsoft .NET と WebView2 SDK のライセンスおよび第三者表示は Notices、CPython のライセンスは Runtime 以下をご覧ください。外部チューナー用ドライバー、限定受信ソフト、FFmpeg 本体は同梱していません。
