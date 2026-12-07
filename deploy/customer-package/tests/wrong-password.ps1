# Tries to open a session with a wrong password several times, to trigger the alarm of the
# controlled device. Run it through run-elevated.ps1 (the interface on this PC runs elevated).
# Usage: wrong-password.ps1 -Target <id or id@server?key=...> -Attempts 7
param(
    [Parameter(Mandatory = $true)] [string] $Target,
    [int] $Attempts = 7
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'client-option.ps1')

$targetId = ($Target -split '[@?]')[0]
for ($i = 1; $i -le $Attempts; $i++) {
    Start-RustDeskSession -Target $Target -Password "wrong-password-$i"
    "attempt $i sent at $((Get-Date).ToUniversalTime().ToString('HH:mm:ss.fff')) UTC"
    Start-Sleep -Seconds 5
    [void](Close-RustDeskWindows -TitleLike "*$targetId*")
}
"--- visible rustdesk windows at the end ---"
Get-RustDeskWindowTitles | ForEach-Object { ($_ -split '\|', 2)[1] }
