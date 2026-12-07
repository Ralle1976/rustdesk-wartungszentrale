# Runs the customer package twice on this PC, first as Workstation, then as Server, and checks
# what the RustDesk service reports after each run. Must run elevated.
# The second run leaves the PC in the Server profile (unattended) and sets a new password.
$ErrorActionPreference = 'Stop'
$Package = Join-Path (Split-Path -Parent $PSScriptRoot) 'install-rustdesk.ps1'
$Exe = Join-Path $env:ProgramFiles 'RustDesk\rustdesk.exe'
$OutDir = Join-Path $env:TEMP 'rustdesk-profile-test'
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$Status = Join-Path $OutDir 'test-profiles-status.txt'
Remove-Item $Status -ErrorAction SilentlyContinue
Start-Transcript -Path (Join-Path $OutDir 'test-profiles-log.txt') -Force | Out-Null

function Read-Option {
    param([string] $Name)
    $out = [IO.Path]::GetTempFileName()
    try {
        Start-Process -FilePath $Exe -ArgumentList '--option', $Name -Wait -RedirectStandardOutput $out | Out-Null
        return (Get-Content $out -Raw).Trim()
    } finally {
        Remove-Item $out -ErrorAction SilentlyContinue
    }
}

function Assert-Profile {
    param([string] $Type, [string] $ApproveMode)
    $expected = [ordered]@{
        'approve-mode'                     = $ApproveMode
        'verification-method'              = 'use-permanent-password'
        'enable-lan-discovery'             = 'N'
        'direct-server'                    = 'N'
        'allow-remote-config-modification' = 'N'
        'allow-auto-disconnect'            = 'Y'
    }
    foreach ($name in $expected.Keys) {
        $value = Read-Option $name
        if ($value -ne $expected[$name]) {
            throw "Profile ${Type}: '$name' is '$value', expected '$($expected[$name])'"
        }
    }
    "PROFILE_OK $Type"
}

try {
    & $Package -DeviceType Workstation | Out-Host
    Assert-Profile -Type 'Workstation' -ApproveMode 'click'
    & $Package -DeviceType Server | Out-Host
    Assert-Profile -Type 'Server' -ApproveMode 'password'
    'TEST_OK'
} catch {
    "TEST_ERROR: $($_.Exception.Message)"
} finally {
    Stop-Transcript | Out-Null
    Set-Content -Path $Status -Value 'TEST_FINISHED'
}
