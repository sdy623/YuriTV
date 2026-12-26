$ErrorActionPreference = 'Stop'
$oldFlags = $env:RUSTFLAGS
Push-Location $PSScriptRoot
try {
    $env:RUSTFLAGS = '-Ctarget-feature=+simd128'
    cargo build --target wasm32-unknown-unknown --release --locked
    if ($LASTEXITCODE -ne 0) {throw 'Could not build the Yuri TV WASM decoder.'}
    Copy-Item -LiteralPath target/wasm32-unknown-unknown/release/yuri_ts.wasm -Destination ../app/assets/yuri-ts.wasm
} finally {
    $env:RUSTFLAGS = $oldFlags
    Pop-Location
}
