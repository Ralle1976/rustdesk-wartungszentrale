# Reads option values from the RustDesk service and prints recent strategy lines of the client logs.
# The service and its logs belong to the system account, so run it through run-elevated.ps1.
# Usage: read-options.ps1 [-Names @('option', ...)]
param(
    [string[]] $Names = @('allow-auto-disconnect', 'approve-mode', 'verification-method', 'enable-lan-discovery')
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'client-option.ps1')

foreach ($name in $Names) {
    "${name}=$(Read-Option $name)"
}

$roots = @(
    (Join-Path $env:SystemRoot 'ServiceProfiles'),
    (Join-Path $env:SystemRoot 'System32\config\systemprofile'),
    $env:APPDATA
)
$logs = Get-ChildItem -Path $roots -Filter '*.log' -Recurse -Depth 10 -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -like '*RustDesk*' } |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 12
"--- strategy lines in the newest client logs ---"
$logs | ForEach-Object { Select-String -Path $_.FullName -Pattern 'strategy' -ErrorAction SilentlyContinue } |
    Select-Object -Last 12 |
    ForEach-Object { "$($_.Filename): $($_.Line.Substring(0, [Math]::Min(170, $_.Line.Length)))" }
"--- log files searched ---"
$logs | ForEach-Object { $_.FullName.Replace($env:SystemRoot, '<Windows>').Replace($env:APPDATA, '<AppData>') }
