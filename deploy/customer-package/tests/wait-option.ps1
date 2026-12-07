# Waits until the RustDesk service reports the expected value of an option, or until the timeout.
# Use it together with a change sent at a known time to measure how long a setting needs to arrive.
# Run it through run-elevated.ps1.
# Usage: wait-option.ps1 -Name allow-auto-disconnect -Value Y -TimeoutSeconds 150
param(
    [Parameter(Mandatory = $true)] [string] $Name,
    [Parameter(Mandatory = $true)] [string] $Value,
    [int] $TimeoutSeconds = 150
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'client-option.ps1')

function Now-Utc { (Get-Date).ToUniversalTime().ToString('HH:mm:ss.fff') }

"script started $(Now-Utc) UTC"
$start = Get-Date
"start $(Now-Utc) UTC, initial value of ${Name}: '$(Read-Option $Name)'"
while (((Get-Date) - $start).TotalSeconds -lt $TimeoutSeconds) {
    $current = Read-Option $Name
    if ($current -eq $Value) {
        "REACHED $(Now-Utc) UTC after $([int]((Get-Date) - $start).TotalSeconds) s: ${Name}=$current"
        return
    }
    Start-Sleep -Milliseconds 500
}
"TIMEOUT after $TimeoutSeconds s: ${Name} is still '$(Read-Option $Name)'"
