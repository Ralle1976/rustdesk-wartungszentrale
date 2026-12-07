# Runs another PowerShell script elevated and records its output, because the elevated window's
# output is not visible to the caller. Output and status go to %TEMP%\rustdesk-elevated\<tag>.log
# and <tag>.status. The caller deletes the status file before starting, then waits for it.
# The called script must not use "exit" or Write-Host: both would lose its output here.
# Usage: run-elevated.ps1 -Script <path> [-Arguments @('...')] [-Tag name]
param(
    [Parameter(Mandatory = $true)] [string] $Script,
    [string[]] $Arguments = @(),
    [string] $Tag = 'default'
)
$ErrorActionPreference = 'Stop'
# Started with -File, PowerShell hands "a,b,c" over as one string. Without this split the called
# script would get one long first argument and wait forever at a prompt for its missing ones.
if ($Arguments.Count -eq 1 -and $Arguments[0].Contains(',')) {
    $Arguments = $Arguments[0].Split(',')
}
$OutDir = Join-Path $env:TEMP 'rustdesk-elevated'
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$Status = Join-Path $OutDir "$Tag.status"
$Log = Join-Path $OutDir "$Tag.log"

# A stuck instance from an earlier run is closed. Only possible elevated, so errors are ignored.
$runnerName = Split-Path -Leaf $PSCommandPath
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like "*$runnerName*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 500

Set-Content -Path $Log -Value "started $((Get-Date).ToUniversalTime().ToString('HH:mm:ss.fff')) UTC" -Encoding UTF8
$result = 'RUN_OK'
try {
    & $Script @Arguments 2>&1 | ForEach-Object { "$_" } | Add-Content -Path $Log -Encoding UTF8
} catch {
    "RUN_ERROR: $($_.Exception.Message)" | Add-Content -Path $Log -Encoding UTF8
    "AT: $($_.InvocationInfo.PositionMessage.Trim() -replace '\s+', ' ')" | Add-Content -Path $Log -Encoding UTF8
    $result = 'RUN_ERROR'
}
$result | Add-Content -Path $Log -Encoding UTF8
Set-Content -Path $Status -Value $result
