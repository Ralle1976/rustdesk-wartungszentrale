# PowerShell-Wrapper fuer den plattformuebergreifenden Combined Win+Linux 1.5.3 Paket-Builder.
[CmdletBinding()]
param(
    [string] $OutDir,
    [string] $WinBinary,
    [string] $ExpectedWinSha256,
    [string] $PackageDir,
    [string] $Server,
    [string] $Key,
    [string] $ApiServer,
    [string] $RelayServer,
    [switch] $AllowDownload,
    [switch] $DryRun,
    [switch] $Help
)

$ErrorActionPreference = 'Stop'

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
    Write-Error 'Node.js (node) wurde nicht im PATH gefunden.'
    exit 1
}

$builderScript = Join-Path $PSScriptRoot 'build-combined-package.mjs'
if (-not (Test-Path $builderScript)) {
    Write-Error "Builder-Skript nicht gefunden: $builderScript"
    exit 1
}

# The server values go into the environment of the builder, not into its command line:
# a key in the argument list is readable in the process list of the build machine.
if ($PSBoundParameters.ContainsKey('Server') -and $Server) {
    $env:RUSTDESK_SERVER = $Server
}
if ($PSBoundParameters.ContainsKey('Key') -and $Key) {
    $env:RUSTDESK_KEY = $Key
}
if ($PSBoundParameters.ContainsKey('ApiServer') -and $ApiServer) {
    $env:RUSTDESK_API_SERVER = $ApiServer
}
if ($PSBoundParameters.ContainsKey('RelayServer') -and $RelayServer) {
    $env:RUSTDESK_RELAY_SERVER = $RelayServer
}

$nodeArgs = @($builderScript)
if ($PSBoundParameters.ContainsKey('OutDir') -and $OutDir) {
    $nodeArgs += @('--out-dir', $OutDir)
}
if ($PSBoundParameters.ContainsKey('WinBinary') -and $WinBinary) {
    $nodeArgs += @('--win-binary', $WinBinary)
}
if ($PSBoundParameters.ContainsKey('ExpectedWinSha256') -and $ExpectedWinSha256) {
    $nodeArgs += @('--expected-win-sha256', $ExpectedWinSha256)
}
if ($PSBoundParameters.ContainsKey('PackageDir') -and $PackageDir) {
    $nodeArgs += @('--package-dir', $PackageDir)
}
if ($AllowDownload) {
    $nodeArgs += '--allow-download'
}
if ($DryRun) {
    $nodeArgs += '--dry-run'
}
if ($Help) {
    $nodeArgs += '--help'
}

& $nodeCmd.Source @nodeArgs
exit $LASTEXITCODE
