# Windows 版をビルドする

視聴だけならビルドは不要です。[配布版](https://github.com/sdy623/YuriTV/releases/tag/v0.1.0)をお使いください。

## 必要なもの

Windows x64 で、次のツールを用意します。コマンドはリポジトリのルートで PowerShell から実行します。

- CPython 3.12 x64（通常の Windows 版。埋め込み用や最小構成ではなく、標準ライブラリを含むもの）
- .NET 9 SDK（Windows Desktop、win-x64）。初回の復元には NuGet への接続が必要です。WebView2 SDK のバージョンは windows/Studio.csproj で指定しています。
- Visual Studio 2022 または Build Tools の C++ デスクトップ開発ツール。MSVC x86/x64、Windows SDK、vswhere を使用します。
- Inno Setup 6（日本語言語ファイルを含む）。ISCC.exe を PATH に追加するか、ユーザー用の既定の場所にインストールしてください。
- PATH 上の FFmpeg（lavfi、mpeg2video、AAC、MPEG-TS）。再生チェック用の無音テストパターンを生成するために使います。FFmpeg 本体は配布物に入りません。

```powershell
python -B -X utf8 windows/build.py
```

dist にインストーラーとポータブル版 ZIP ができます。同名のファイルには上書きしません。別の出力先を使う例：`python -B windows/build.py --out dist/next`。NuGet キャッシュを準備済みなら `--offline` を指定できます。

画面と受信処理は app、Windows のウィンドウとチューナー接続用のプログラムは windows にあります。windows/resources.txt はアプリに含めるファイルの一覧です。使用中の設定・受信機の情報・録画・ドライバーを配布用ツリーにコピーしないでください。

## 画面・デコーダー・ヘルプを変更した場合

通常のビルドでは、登録済みの JS、WebAssembly、HTML を使います。作り直す場合は次のとおりです。

```powershell
# JS：Node.js と npm
npm ci --prefix web
npm run build --prefix web

# 再生用 WASM：Rust 2024 edition 対応のツールチェーン
rustup target add wasm32-unknown-unknown
pwsh -File native/build.ps1

# オフラインヘルプ：PowerShell 7
pwsh -File docs/build-help.ps1
```

native/mediadecoder と native/src/mix.rs は [ZeroWave](https://github.com/Till0196/ZeroWave/tree/3dae27a) に基づきます。外部のデータ放送ランタイムは [ZeroWave Plugins](https://github.com/Till0196/ZeroWave_plugins) の databroadcast 0.1.2 を使用しています。各配布物の出典は [THIRD_PARTY.md](../THIRD_PARTY.md) をご覧ください。

## チューナーを使わない動作確認

FFmpeg と ffprobe を PATH に置き、まずチューナー接続、選局、録画・終了処理をテストします。実際のドライバーは必要ありません。

```powershell
python -B -X utf8 tests/receiver-bon-test.py
node tests/municipalities.cjs
```

画面テストは Node.js、Playwright と Microsoft Edge が必要です。Edge でテスト用の入力を選び、キーボードで地デジと BS を操作します。

```powershell
npm install --prefix tests --no-save --package-lock=false playwright
node tests/receiver-bon-ui-test.cjs
node tests/receiver-bon-ui-test.cjs --bda --ja
```

テスト用 TS から生成した映像と無音 AAC を使います。実際の電波、チューナーの感度、カード、スピーカーから出る音、長時間の安定性は検証できません。ポータブル版では、展開したフォルダーで `& '.\Yuri TV.exe' --check` を実行して再生を確認できます。
