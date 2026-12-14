# Installs RustDesk on this Windows PC and connects it to our own server. The
# consent mode depends on the device type: a workstation confirms every session
# at the device, a server is reachable unattended with a password.
# Run it through Install-RustDesk.cmd (needs administrator rights). Prints the
# RustDesk ID and the generated permanent password at the end and writes both
# to new-device.txt next to this script.
[CmdletBinding()]
param(
    [switch] $DryRun,
    [ValidateSet('Workstation', 'Server')] [string] $DeviceType = 'Workstation'
)

$ErrorActionPreference = 'Stop'

. (Join-Path $PSScriptRoot 'password.ps1')

$Version     = '1.5.3'
$FileName    = "rustdesk-$Version-x86_64.exe"
$Sha256      = '523ba0efbf62a21739961b62c7daaffb44d3da86139c546b364fd4e1333ed249'
$DownloadUrl = "https://github.com/rustdesk/rustdesk/releases/download/$Version/$FileName"
# The server address and its public key are written in when the package is built; they are
# not part of the source. Without them the script stops: a client that points at a wrong
# server is worse than no client at all.
$Server      = '__RUSTDESK_SERVER__'
if ($env:RUSTDESK_SERVER) { $Server = $env:RUSTDESK_SERVER }
$Key         = '__RUSTDESK_KEY__'
if ($env:RUSTDESK_KEY) { $Key = $env:RUSTDESK_KEY }
# The console (api server) and relay addresses are optional: a package without them lets the
# client derive them from the rendezvous host, which is the single-host setup.
$ApiServer   = '__RUSTDESK_API_SERVER__'
if ($env:RUSTDESK_API_SERVER) { $ApiServer = $env:RUSTDESK_API_SERVER }
$RelayServer = '__RUSTDESK_RELAY_SERVER__'
if ($env:RUSTDESK_RELAY_SERVER) { $RelayServer = $env:RUSTDESK_RELAY_SERVER }
$Exe         = Join-Path $env:ProgramFiles 'RustDesk\rustdesk.exe'
# BSI OPS.1.2.5 A2: access to a user's desktop needs that user's consent. A server has no user.
$ApproveMode = if ($DeviceType -eq 'Server') { 'password' } else { 'click' }

function Invoke-RustDesk {
    param([string[]] $Arguments)
    $out = [IO.Path]::GetTempFileName()
    $err = [IO.Path]::GetTempFileName()
    try {
        $p = Start-Process -FilePath $Exe -ArgumentList $Arguments -Wait -PassThru `
            -RedirectStandardOutput $out -RedirectStandardError $err
        $text = "$((Get-Content $out -Raw))$((Get-Content $err -Raw))".Trim()
        # rustdesk.exe reports refused settings only in its output, not in the exit code.
        if ($p.ExitCode -ne 0 -or $text -match 'required!|disabled!|Cannot ') {
            throw "rustdesk.exe $($Arguments[0]) failed: $text"
        }
        return $text
    } finally {
        Remove-Item $out, $err -ErrorAction SilentlyContinue
    }
}

function Protect-CredentialFile {
    # The file holds the password of the device. Only the user of this session,
    # the system and the administrators may read it. The accounts are named as
    # SIDs, so that the rule also holds on a German Windows.
    param([string] $Path)
    $sid = ([Security.Principal.WindowsIdentity]::GetCurrent()).User.Value
    $aclRestricted = $false
    try {
        & icacls.exe $Path /inheritance:r /grant:r "*${sid}:(F)" '*S-1-5-18:(F)' '*S-1-5-32-544:(F)' | Out-Null
        $aclRestricted = ($LASTEXITCODE -eq 0)
    } catch {
        $aclRestricted = $false
    }
    if (-not $aclRestricted) {
        Write-Warning 'WICHTIG: Die Rechte der Datei new-device.txt konnten nicht eingeschraenkt werden. Bitte die Datei nach dem Ablesen sofort loeschen.'
    }
}

function Save-Credentials {
    param([string] $Password, [string] $Id)
    $report = "RustDesk-ID: $Id`r`nGeraetetyp: $DeviceType`r`nPasswort: $Password`r`nServer: $Server`r`n"
    if ($ApiServer) { $report += "Api-Server: $ApiServer`r`n" }
    if ($RelayServer) { $report += "Relay-Server: $RelayServer`r`n" }
    $report += "Eingerichtet: $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
    $reportFile = Join-Path $PSScriptRoot 'new-device.txt'
    try {
        # The file is created empty first, so that it never exists with the
        # rights of the folder it lies in.
        Set-Content -Path $reportFile -Value '' -Encoding UTF8
        Protect-CredentialFile -Path $reportFile
    } catch {
        $reportFile = Join-Path ([Environment]::GetFolderPath('Desktop')) 'new-device.txt'
        Set-Content -Path $reportFile -Value '' -Encoding UTF8
        Protect-CredentialFile -Path $reportFile
    }
    Set-Content -Path $reportFile -Value $report -Encoding UTF8
    return $reportFile
}

function Invoke-Step {
    param([string] $Text, [scriptblock] $Action)
    if ($DryRun) { Write-Host "[Trockenlauf] $Text"; return }
    Write-Host $Text
    & $Action
}

$installer = Join-Path $PSScriptRoot "bin\$FileName"

if (-not $DryRun) {
    $principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'This script needs administrator rights. Start it through Install-RustDesk.cmd.'
    }
}

if ($Server -match '^__RUSTDESK_[A-Z]+__$' -or $Key -match '^__RUSTDESK_[A-Z]+__$') {
    throw 'Serveradresse oder oeffentlicher Schluessel fehlen. Bitte das fertige Kundenpaket verwenden.'
}
# The client reads the server address as a comma separated list of key=value pairs: only a host
# name, an IP address and a port go in, and a key is 44 characters Base64. \A and \z hold the
# value to one line; in .NET a $ also stands before a final line break.
if ($Server -notmatch '\A[A-Za-z0-9.-]+(:[0-9]{1,5})?\z' -and $Server -notmatch '\A\[[0-9A-Fa-f:.]+\](:[0-9]{1,5})?\z') {
    throw "Ungueltige Serveradresse: '$Server'. Erlaubt sind Hostname oder IP-Adresse, optional mit Port."
}
if ($Key -notmatch '\A[A-Za-z0-9+/]{43}=\z') {
    throw 'Ungueltiger oeffentlicher Schluessel: erwartet werden 44 Zeichen Base64 (43 Zeichen plus ''='').'
}
# A leftover placeholder of an unpackaged source counts as not set.
if ($ApiServer -match '^__RUSTDESK_[A-Z_]+__$') { $ApiServer = '' }
if ($RelayServer -match '^__RUSTDESK_[A-Z_]+__$') { $RelayServer = '' }
# The client uses the api-server value unchanged as the base of its heartbeat and sysinfo
# URLs: only a full https address reaches the console. A bare host would build an address
# the client cannot call, and the device would never appear in the console.
if ($ApiServer -and $ApiServer -notmatch '\Ahttps://[A-Za-z0-9.-]+(:[0-9]{1,5})?\z' -and $ApiServer -notmatch '\Ahttps://\[[0-9A-Fa-f:.]+\](:[0-9]{1,5})?\z') {
    throw "Ungueltige Api-Server-Adresse: '$ApiServer'. Erlaubt ist nur eine vollstaendige https-Adresse (https://host[:port])."
}
if ($RelayServer -and $RelayServer -notmatch '\A[A-Za-z0-9.-]+(:[0-9]{1,5})?\z' -and $RelayServer -notmatch '\A\[[0-9A-Fa-f:.]+\](:[0-9]{1,5})?\z') {
    throw "Ungueltige Relay-Server-Adresse: '$RelayServer'. Erlaubt sind Hostname oder IP-Adresse, optional mit Port."
}

try {
    Invoke-Step "Installer pruefen: $installer" {
        if (-not (Test-Path $installer)) {
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $installer) | Out-Null
            Write-Host "   nicht vorhanden, lade $DownloadUrl"
            Invoke-WebRequest -Uri $DownloadUrl -OutFile $installer -UseBasicParsing
        }
        $actual = (Get-FileHash $installer -Algorithm SHA256).Hash.ToLower()
        if ($actual -ne $Sha256) {
            Remove-Item $installer -ErrorAction SilentlyContinue
            throw "Pruefsumme von $FileName stimmt nicht (erwartet $Sha256, gefunden $actual). Nichts wurde installiert."
        }
        Unblock-File $installer -ErrorAction SilentlyContinue
    }

    if (Test-Path $Exe) {
        Write-Host 'RustDesk ist bereits installiert, die Einstellungen werden erneut gesetzt.'
    } else {
        Invoke-Step "RustDesk $Version installieren" {
            Start-Process -FilePath $installer -ArgumentList '--silent-install' | Out-Null
            $deadline = (Get-Date).AddMinutes(5)
            while (-not ((Test-Path $Exe) -and (Get-Service RustDesk -ErrorAction SilentlyContinue)) -and (Get-Date) -lt $deadline) {
                Start-Sleep -Seconds 2
            }
            if (-not (Test-Path $Exe)) { throw 'RustDesk wurde innerhalb von 5 Minuten nicht installiert.' }
        }
    }

    Invoke-Step 'Auf den laufenden Dienst warten' {
        $deadline = (Get-Date).AddMinutes(1)
        while ((Get-Service RustDesk).Status -ne 'Running' -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 2 }
        Start-Sleep -Seconds 5
    }

    Invoke-Step "Server eintragen: $Server" { Invoke-RustDesk @('--config', "host=$Server,key=$Key") | Out-Null }
    # --config writes all four server fields of the client and clears the ones it does not
    # carry, so the api and relay addresses go in afterwards or the client loses them again.
    if ($ApiServer) {
        Invoke-Step "Api-Server eintragen: $ApiServer" { Invoke-RustDesk @('--option', 'api-server', $ApiServer) | Out-Null }
    }
    if ($RelayServer) {
        Invoke-Step "Relay-Server eintragen: $RelayServer" { Invoke-RustDesk @('--option', 'relay-server', $RelayServer) | Out-Null }
    }
    # A workstation needs someone at the device to confirm every session, a server uses the password.
    Invoke-Step "Zustimmung: $DeviceType (approve-mode=$ApproveMode)" {
        Invoke-RustDesk @('--option', 'approve-mode', $ApproveMode) | Out-Null
        Invoke-RustDesk @('--option', 'verification-method', 'use-permanent-password') | Out-Null
    }
    # LAN discovery is on by default and answers ID, host name and user name to the local network.
    Invoke-Step 'Geraet haerten: keine LAN-Suche, kein direkter Zugriff, Einstellungen nicht aus einer Sitzung aenderbar, Abbau bei Untaetigkeit' {
        Invoke-RustDesk @('--option', 'enable-lan-discovery', 'N') | Out-Null
        Invoke-RustDesk @('--option', 'direct-server', 'N') | Out-Null
        Invoke-RustDesk @('--option', 'allow-remote-config-modification', 'N') | Out-Null
        Invoke-RustDesk @('--option', 'allow-auto-disconnect', 'Y') | Out-Null
    }

    $password = New-Password
    $script:password = $password
    Invoke-Step 'Dauerhaftes Passwort setzen' {
        $result = Invoke-RustDesk @('--password', $password)
        if ($result -notmatch 'Done') { throw "Passwort konnte nicht gesetzt werden: $result" }
    }

    Invoke-Step 'Einstellungen vom Dienst zuruecklesen' {
        $checks = @{
            'custom-rendezvous-server' = $Server
            'key'                      = $Key
            'approve-mode'             = $ApproveMode
            'verification-method'      = 'use-permanent-password'
            'enable-lan-discovery'     = 'N'
            'direct-server'            = 'N'
            'allow-remote-config-modification' = 'N'
            'allow-auto-disconnect'    = 'Y'
        }
        # An address the package does not carry is not read back: the client reports an unset
        # option differently on older builds, and an unset one is the state we shipped.
        if ($ApiServer) { $checks['api-server'] = $ApiServer }
        if ($RelayServer) { $checks['relay-server'] = $RelayServer }
        foreach ($name in $checks.Keys) {
            $value = Invoke-RustDesk @('--option', $name)
            if ($value -ne $checks[$name]) { throw "Einstellung '$name' hat den Wert '$value' statt '$($checks[$name])'." }
        }
    }

    $id = $null
    Invoke-Step 'ID auslesen' {
        $script:id = Invoke-RustDesk @('--get-id')
        if ($script:id -notmatch '^\d{4,}$') { throw "Keine gueltige RustDesk-ID erhalten: '$script:id'" }
    }

    if ($DryRun) { Write-Host '[Trockenlauf] Es wurde nichts geaendert.'; return }

    $reportFile = Save-Credentials -Password $password -Id $script:id
    Write-Host ''
    Write-Host "RustDesk-ID: $($script:id)"
    Write-Host "Geraetetyp: $DeviceType"
    Write-Host "Passwort: $password"
    Write-Host "Server: $Server"
    if ($ApiServer) { Write-Host "Api-Server: $ApiServer" }
    if ($RelayServer) { Write-Host "Relay-Server: $RelayServer" }
    Write-Host ''
    Write-Host "Steht auch in: $reportFile"
    Write-Host 'ID und Passwort notieren (Passwortmanager), danach die Datei loeschen.'
} catch {
    Write-Host ''
    Write-Host "ABGEBROCHEN: $($_.Exception.Message)" -ForegroundColor Red
    # The permanent password is already set on the device at this point. If it
    # is not written down here, nobody reaches the device any more.
    if ($script:password) {
        $saved = Save-Credentials -Password $script:password -Id $script:id
        Write-Host ''
        Write-Host 'Das Passwort war bereits gesetzt. Bitte notieren:' -ForegroundColor Yellow
        Write-Host "RustDesk-ID: $($script:id)"
        Write-Host "Passwort: $script:password"
        Write-Host "Steht auch in: $saved"
    }
    # A failed installation must not look like a successful one to an automatic rollout.
    exit 1
}
