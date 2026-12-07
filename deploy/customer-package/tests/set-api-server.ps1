# Sets, shows or clears the API server address of the RustDesk client on this PC.
# Run it through run-elevated.ps1: the RustDesk service needs an elevated session.
# Usage: set-api-server.ps1 -ApiServer https://host | -Show | -Clear
param(
    [string] $ApiServer,
    [switch] $Show,
    [switch] $Clear
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'client-option.ps1')

if ($Clear) { Set-Option 'api-server' '' | Out-Null }
if ($ApiServer) { Set-Option 'api-server' $ApiServer | Out-Null }
"api-server: $(Read-Option 'api-server')"
