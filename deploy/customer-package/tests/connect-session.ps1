# Opens a RustDesk session from this PC to a target, keeps it open for a while and closes it again.
# The RustDesk interface on this PC runs elevated because the elevated install started it, so an
# unelevated start cannot hand the connection to it. Run it through run-elevated.ps1.
# Usage: connect-session.ps1 -Target <id or id@server?key=...> -Password <pw> -Seconds 20
param(
    [Parameter(Mandatory = $true)] [string] $Target,
    [Parameter(Mandatory = $true)] [string] $Password,
    [int] $Seconds = 20
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'client-option.ps1')

$targetId = ($Target -split '[@?]')[0]
Start-RustDeskSession -Target $Target -Password $Password
"connect sent at $((Get-Date).ToUniversalTime().ToString('HH:mm:ss.fff')) UTC"
Start-Sleep -Seconds $Seconds

"--- visible rustdesk windows after $Seconds seconds (long values masked) ---"
Get-RustDeskWindowTitles | ForEach-Object { ($_ -split '\|', 2)[1] -replace '[A-Za-z0-9+/=]{16,}', '<masked>' }
$closed = Close-RustDeskWindows -TitleLike "*$targetId*"
"closed $closed session window(s) at $((Get-Date).ToUniversalTime().ToString('HH:mm:ss.fff')) UTC"
Start-Sleep -Seconds 3
"--- visible rustdesk windows afterwards ---"
Get-RustDeskWindowTitles | ForEach-Object { ($_ -split '\|', 2)[1] }
