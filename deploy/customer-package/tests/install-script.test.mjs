// Tests of the security contract of the customer package. The scripts run on Windows alone, so
// they cannot be executed here; these tests read them as text and hold the contract that the
// README promises. Run: node --test deploy/customer-package/tests/*.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const install = readFileSync(join(ROOT, 'install-rustdesk.ps1'), 'utf8');
const password = readFileSync(join(ROOT, 'password.ps1'), 'utf8');
const passwordTest = readFileSync(join(ROOT, 'tests', 'new-password.test.ps1'), 'utf8');
const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');

// Both .cmd entry points start the installer with Windows PowerShell (powershell.exe, 5.1 on
// every Windows), not with pwsh: its parser decides whether the installer runs at all. The
// command is passed encoded, so that no shell reads the quotes in it.
const windowsPowerShell = (command) => spawnSync('powershell.exe', [
  '-NoProfile', '-NonInteractive', '-EncodedCommand',
  Buffer.from(`[Console]::OutputEncoding = [Text.Encoding]::UTF8\n${command}`, 'utf16le').toString('base64'),
], { encoding: 'utf8' });
const HAS_WINDOWS_POWERSHELL = windowsPowerShell('$PSVersionTable.PSVersion.Major').status === 0;

// The position of a needle in a script: the order of the steps is part of the contract.
const at = (text, needle) => {
  const index = text.indexOf(needle);
  assert.ok(index >= 0, `the script no longer holds "${needle}"`);
  return index;
};

describe('installer', () => {
  it('pinsTheChecksumAndVerifiesItBeforeAnythingRuns', () => {
    // A 64 hex digits SHA-256, fixed in the script, not asked from a server.
    assert.match(install, /\$Sha256\s*=\s*'[0-9a-f]{64}'/);
    // The comparison of the hash and the removal on a mismatch come before the first start of
    // the installer: a wrong file is never executed.
    const compare = at(install, '$actual -ne $Sha256');
    const remove = at(install, 'Remove-Item $installer');
    const execute = at(install, "--silent-install");
    assert.ok(compare < remove, 'a mismatched installer is removed');
    assert.ok(remove < execute, 'the checksum is verified before the installer runs');
    // The download comes from the release of the project over https, from nowhere else.
    assert.match(install, /\$DownloadUrl\s*=\s*"https:\/\/github\.com\/rustdesk\/rustdesk\/releases\/download\//);
  });

  it('needsAdministratorRightsBeforeItChangesAnything', () => {
    const check = at(install, 'WindowsBuiltInRole]::Administrator');
    // The check is part of the script itself, not of the .cmd alone: starting the script
    // directly without rights has to fail as well. The dry run stays free of it.
    assert.match(install, /if \(-not \$DryRun\) \{[\s\S]{0,400}Administrator[\s\S]{0,200}?\}/);
    const firstChange = at(install, 'Invoke-Step "Installer pruefen');
    assert.ok(check < firstChange, 'the rights are checked before the first step');
  });

  it('setsTheConsentModeAfterTheDeviceType', () => {
    // BSI OPS.1.2.5 A2: a workstation confirms every session at the device, a server has no
    // user and answers with the password. Nothing else is offered.
    assert.match(install, /\[ValidateSet\('Workstation', 'Server'\)\]/);
    assert.match(install, /if \(\$DeviceType -eq 'Server'\) \{ 'password' \} else \{ 'click' \}/);
    at(install, "'verification-method', 'use-permanent-password'");
  });

  it('hardensTheDeviceAndReadsEverySettingBack', () => {
    // The four settings of the hardening: no LAN discovery, no direct access, no change of the
    // settings from a session, disconnect on idleness.
    const hardening = [
      ["'enable-lan-discovery', 'N'", 'enable-lan-discovery'],
      ["'direct-server', 'N'", 'direct-server'],
      ["'allow-remote-config-modification', 'N'", 'allow-remote-config-modification'],
      ["'allow-auto-disconnect', 'Y'", 'allow-auto-disconnect'],
    ];
    const readback = at(install, '$checks = @{');
    for (const [setting, name] of hardening) {
      const set = at(install, setting);
      assert.ok(set < readback, `${name} is set before the settings are read back`);
      // Every setting is read back from the service: what the service refused is found here.
      assert.match(install.slice(readback), new RegExp(`'${name}'`));
    }
    // The readback compares every value and throws on the first difference.
    assert.match(install, /if \(\$value -ne \$checks\[\$name\]\) \{ throw/);
    // Server, key and the consent mode are read back as well.
    for (const name of ['custom-rendezvous-server', "'key'", 'approve-mode', 'verification-method']) {
      assert.ok(install.slice(readback).includes(name), `${name} is read back`);
    }
  });

  it('neverHardcodesAPasswordAndRescuesTheOneItSet', () => {
    // The password comes from the generator, and it is remembered before it is set: a run that
    // breaks after the setting still tells the operator the password, or the device is lost.
    const generated = at(install, '$password = New-Password');
    const remembered = at(install, '$script:password = $password');
    const set = at(install, "'--password', $password");
    assert.ok(generated < remembered && remembered < set, 'the password is remembered before it is set');
    assert.match(install, /catch \{[\s\S]*if \(\$script:password\) \{[\s\S]*Save-Credentials -Password \$script:password/);
    // No literal password anywhere in the script: the only assignments to a password variable
    // come from the generator.
    assert.ok(!/\$password\s*=\s*'[^']+'/.test(install), 'no password is written in the script');
  });

  it('protectsTheFileWithTheCredentials', () => {
    // The file is made empty first and its rights are fixed before the password goes in: it
    // never exists with the rights of the folder. Then only the user of the session, the system
    // and the administrators may read it.
    const empty = at(install, "Set-Content -Path $reportFile -Value ''");
    const protect = at(install, 'Protect-CredentialFile -Path $reportFile');
    const write = at(install, 'Set-Content -Path $reportFile -Value $report');
    assert.ok(empty < protect && protect < write, 'the file is protected before the password is written');
    assert.match(install, /icacls\.exe \$Path \/inheritance:r/);
    // "$sid:" would read a variable of a scope or a drive named sid, which is no name of a
    // variable: Windows PowerShell refuses the whole script over it. The braces end the name.
    at(install, '"*${sid}:(F)"');
    assert.match(install, /\*S-1-5-18:\(F\)/); // system
    assert.match(install, /\*S-1-5-32-544:\(F\)/); // administrators
    // The fallback on the desktop is protected the same way.
    const fallback = install.indexOf("GetFolderPath('Desktop')");
    assert.ok(fallback > 0);
    assert.ok(install.indexOf('Protect-CredentialFile', fallback) > fallback);
  });

  it('parsesUnderWindowsPowerShell', { skip: HAS_WINDOWS_POWERSHELL ? false : 'Windows PowerShell is not installed here' }, () => {
    // A script that the parser refuses shows nothing but its message and does nothing. The text
    // contract above was green while the installer did not start, so the parser of the shell
    // that starts it reads every script of the package. Nothing of them runs here.
    for (const file of ['install-rustdesk.ps1', 'password.ps1', 'build-combined-package.ps1']) {
      const path = join(ROOT, file).replaceAll("'", "''");
      const parsed = windowsPowerShell(`$tokens = $null; $errors = $null
[System.Management.Automation.Language.Parser]::ParseFile('${path}', [ref]$tokens, [ref]$errors) | Out-Null
$errors | ForEach-Object { 'line {0}: {1}' -f $_.Extent.StartLineNumber, $_.Message }
if ($errors.Count) { exit 1 }`);
      assert.equal(parsed.status, 0, `${file} is not read by Windows PowerShell: ${parsed.stdout.trim()}`);
    }
  });

  it('restrictsTheFileWithTheCredentialsToTheUserTheSystemAndTheAdministrators', { skip: HAS_WINDOWS_POWERSHELL ? false : 'Windows PowerShell is not installed here' }, () => {
    // The function is taken out of the installer through its syntax tree, so that nothing else
    // of it runs, and is applied to a file that is thrown away. The file keeps exactly three
    // rules; with less, the password lies in a file everyone on the device can read.
    const installer = join(ROOT, 'install-rustdesk.ps1').replaceAll("'", "''");
    const restricted = windowsPowerShell(`$ErrorActionPreference = 'Stop'
$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile('${installer}', [ref]$tokens, [ref]$errors)
$fn = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Protect-CredentialFile' }, $true)
. ([scriptblock]::Create($fn.Extent.Text))
$file = Join-Path ([IO.Path]::GetTempPath()) ('install-script-' + [guid]::NewGuid().ToString('N') + '.txt')
try {
    Set-Content -Path $file -Value '' -Encoding UTF8
    Protect-CredentialFile -Path $file
    $acl = Get-Acl $file
    $rules = @($acl.Access | ForEach-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value } | Sort-Object)
    '{0} {1}' -f $acl.AreAccessRulesProtected, ($rules -join ',')
} finally {
    Remove-Item $file -ErrorAction SilentlyContinue
}`);
    const user = windowsPowerShell('[Security.Principal.WindowsIdentity]::GetCurrent().User.Value').stdout.trim();
    assert.equal(restricted.stdout.trim(), `True S-1-5-18,${user},S-1-5-32-544`, restricted.stderr.trim());
  });

  it('acceptsOnlyAnIdOfDigits', () => {
    at(install, "'--get-id'");
    assert.match(install, /\$script:id -notmatch '\^\\d\{4,\}\$'/);
  });

  it('refusesAServerAddressAndAKeyOutsideTheShapesTheLinuxInstallerAccepts', () => {
    // The client reads the server address as a comma separated list of key=value pairs: only a
    // host name, an IP address and a port go in, and a key is 44 characters Base64. The Linux
    // installer refuses anything else; the Windows installer checks the same shapes, so that a
    // package never carries a value only one of them accepts.
    const linux = readFileSync(join(ROOT, 'install-rustdesk-linux.sh'), 'utf8');
    const shapes = [
      '[A-Za-z0-9.-]+(:[0-9]{1,5})?',
      String.raw`\[[0-9A-Fa-f:.]+\](:[0-9]{1,5})?`,
      '[A-Za-z0-9+/]{43}=',
    ];
    const checks = shapes.map((shape) => {
      assert.ok(linux.includes(`=~ ^${shape}$ `), `the Linux installer still checks ${shape}`);
      return at(install, `-notmatch '\\A${shape}\\z'`);
    });
    // The values are refused before the first step runs, and so before they reach the client.
    assert.ok(Math.max(...checks) < at(install, 'Invoke-Step "Installer pruefen'));
    assert.ok(Math.max(...checks) < at(install, '"host=$Server,key=$Key"'));
  });

  it('writesTheApiAndRelayServerAfterTheConfigStep', () => {
    // The audit found that --config clears the api and relay addresses the client already had:
    // the package must therefore set both after the config step, validate the shapes before
    // anything runs, and read them back with the rest of the settings.
    const linux = readFileSync(join(ROOT, 'install-rustdesk-linux.sh'), 'utf8');
    // The values come in as placeholders plus optional environment overrides, then a leftover
    // placeholder counts as not set before the shapes are checked.
    assert.ok(at(install, '__RUSTDESK_API_SERVER__') < at(install, '$env:RUSTDESK_API_SERVER'));
    assert.ok(at(install, '__RUSTDESK_RELAY_SERVER__') < at(install, '$env:RUSTDESK_RELAY_SERVER'));
    assert.ok(at(install, "$env:RUSTDESK_API_SERVER") < at(install, "-notmatch '\\Ahttps://"));
    assert.ok(at(install, "-match '^__RUSTDESK_[A-Z_]+__$'") < at(install, "-notmatch '\\Ahttps://"));
    assert.ok(at(install, "-notmatch '\\Ahttps://") < at(install, 'Invoke-Step "Installer pruefen'));
    // Both installers validate the same shapes: the api address is a full https URL, the relay
    // address a host or IP with an optional port.
    assert.ok(linux.includes('=~ ^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?$ '), 'the Linux installer still checks the https shape');
    assert.ok(linux.includes('=~ ^[A-Za-z0-9.-]+(:[0-9]{1,5})?$ ') && linux.includes('RELAY_SERVER'), 'the Linux installer still checks the relay shape');
    // The config step goes first; the api and relay steps must follow it, or the client loses
    // the addresses again.
    const configStep = at(install, '"host=$Server,key=$Key"');
    assert.ok(configStep < at(install, "'api-server', $ApiServer"));
    assert.ok(configStep < at(install, "'relay-server', $RelayServer"));
    // The read-back carries the api and relay checks only when the package has the addresses.
    const checksTable = install.slice(at(install, '$checks = @{'));
    assert.ok(checksTable.includes("if ($ApiServer) { $checks['api-server'] = $ApiServer }"));
    assert.ok(checksTable.includes("if ($RelayServer) { $checks['relay-server'] = $RelayServer }"));
    // The record of the device and the summary on the screen name both addresses, and only the
    // ones the package carries (the run with mocks proves the same for the Linux installer:
    // test-linux-installer 11).
    const record = install.slice(at(install, 'function Save-Credentials'), at(install, 'function Invoke-Step'));
    assert.ok(record.includes('if ($ApiServer) { $report += "Api-Server: $ApiServer`r`n" }'));
    assert.ok(record.includes('if ($RelayServer) { $report += "Relay-Server: $RelayServer`r`n" }'));
    at(install, 'if ($ApiServer) { Write-Host "Api-Server: $ApiServer" }');
    at(install, 'if ($RelayServer) { Write-Host "Relay-Server: $RelayServer" }');
  });
});

describe('password generator', () => {
  it('drawsFromACsprngAndDropsTheBiasedBytes', () => {
    // The cryptographic generator, never Get-Random or the random of Math.
    assert.match(password, /RandomNumberGenerator/);
    assert.ok(!/Get-Random/.test(password), 'no Get-Random in the generator');
    // An alphabet without look-alikes and without characters that need quoting.
    const alphabet = password.match(/\$alphabet = '([^']+)'/);
    assert.ok(alphabet, 'the alphabet is written in the script');
    assert.equal(alphabet[1].length, 55);
    for (const confusing of ['I', 'O', 'i', 'l', 'o', '0', '1', "'", '"', '`']) {
      assert.ok(!alphabet[1].includes(confusing), `"${confusing}" is not in the alphabet`);
    }
    // The Windows test of the generator carries the same alphabet: the numbers it asserts follow
    // from the spelling, and two spellings would test a generator nobody ships.
    const testAlphabet = passwordTest.match(/\$Alphabet = '([^']+)'/);
    assert.ok(testAlphabet, 'the Windows test names its alphabet');
    assert.equal(testAlphabet[1], alphabet[1], 'both files carry the same alphabet');
    // Rejection sampling: the bytes that would make the first characters more likely are
    // dropped instead of folded into the alphabet. 256 = 4*55 + 36, so the limit is 220.
    assert.match(password, /\$limit = 256 - \(256 % \$Alphabet\.Length\)/);
    assert.match(password, /if \(\$Byte -lt 0 -or \$Byte -ge \$limit\) \{ return \$null \}/);
    assert.match(password, /while \(\$chars\.Count -lt 20\)/);
    assert.equal(256 - (256 % alphabet[1].length), 220);
  });
});

describe('readme', () => {
  it('namesTheSameVersionAsTheScript', () => {
    const version = install.match(/\$Version\s*=\s*'([^']+)'/);
    assert.ok(version, 'the script pins a version');
    assert.ok(readme.includes(`rustdesk-${version[1]}-x86_64.exe`), 'the README names the pinned version');
  });

  it('promisesTheHardeningTheScriptSets', () => {
    // The four steps of the hardening the README lists; the script holds them (tested above).
    for (const promise of ['keine Suche im lokalen Netzwerk', 'kein direkter Zugriff', '10 Minuten']) {
      assert.ok(readme.includes(promise), `the README still promises "${promise}"`);
    }
    // The server address of the script is a real address: it belongs in the package, but not in
    // the tests or in another file of the repository. The README leaves it out.
    const server = install.match(/\$Server\s*=\s*'([^']+)'/);
    assert.ok(server, 'the script names its server');
    assert.ok(!readme.includes(server[1]), 'the README does not print the server address');
  });
});
