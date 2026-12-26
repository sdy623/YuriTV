Windows で地デジと BS を視聴・録画できる **Yuri TV** の最初のプレビュー版です。今のチャンネルを変えずに番組表を開き、番組名で検索して、その場で録画を予約できます。

## どれをダウンロードすればいい？

- **[インストーラー](https://github.com/sdy623/YuriTV/releases/download/v0.1.0/Yuri-TV-0.1.0-win-x64-setup.exe)**：初めてならこちら。スタートメニューにアプリ、ヘルプ、再生テストが入ります。
- **[ポータブル版](https://github.com/sdy623/YuriTV/releases/download/v0.1.0/Yuri-TV-0.1.0-win-x64-portable.zip)**：ZIP をすべて展開して「Yuri TV.exe」を開きます。
- **[日本語の使い方・紹介資料](https://github.com/sdy623/YuriTV/releases/download/v0.1.0/Yuri-TV-0.1.0-guide-ja.zip)**：展開して「index.html」を開いてください。画面写真と紹介文も入っています。

「Source code」は開発用です。視聴する方は上の二つのアプリのうち、どちらか一つを選んでください。

## 使い始める前に

Windows x64 と Microsoft Edge WebView2 ランタイムが必要です。Python の準備は要りません。インストーラー版ではチューナーなしでも **Yuri TV Playback Check** で再生を確認できます。テストは無音です。

放送を見るにはアンテナ、チューナー、ドライバーと正規の視聴環境が必要です。機器用ドライバー、限定受信に必要な外部ソフト、字幕用の FFmpeg は同梱していません。[初期設定と操作方法](https://github.com/sdy623/YuriTV/blob/v0.1.0/docs/HELP.md)

## この版で確認したこと

- BonDriver と Windows BDA それぞれのテスト入力で、地デジ・BS の選局、キーボード操作、映像と無音 AAC のデコードを確認しました。
- Windows BDA への直接接続は試験機能です。**PT3、PX-W3U4 などの市販機での実放送受信は未確認です。** [機種別の説明](https://github.com/sdy623/YuriTV/blob/v0.1.0/docs/TUNERS.md)
- 番組表は放送から取得します。字幕・データ放送・天気は、受信内容や放送局によって利用できないことがあります。
- 予約録画には Windows へのサインインと、スリープしない設定が必要です。大切な番組の前に、短い試し録りをお願いします。

[動作報告はこちら](https://github.com/sdy623/YuriTV/issues)。機種名、ドライバーと版、地デジか BS か、どこまで操作できたかが分かれば助かります。個人情報、録画、設定ファイルは添付しないでください。
