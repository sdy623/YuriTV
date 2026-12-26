# Keep the paired Studio tunnel scoped to a single job, including a read-only check.
param([Parameter(Mandatory)][ValidatePattern('^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$|^libresdr-yuri\.local$')][string]$Address)
$ErrorActionPreference='Stop'
$source=Join-Path $PSScriptRoot 'YuriSshRelay.cs'
$policy=Join-Path $PSScriptRoot 'StudioRelay.cs'
if (!(Test-Path -LiteralPath $source -PathType Leaf)) {
    $source=Join-Path $PSScriptRoot '../YuriSshRelay.cs'
    $policy=Join-Path $PSScriptRoot 'windows/StudioRelay.cs'
}
Add-Type -Path @($source,$policy)
$relay=[StudioRelay]::Start($Address)
try {
    [Console]::WriteLine($relay.Port)
    [void][Console]::ReadLine()
} finally { $relay.Dispose() }
