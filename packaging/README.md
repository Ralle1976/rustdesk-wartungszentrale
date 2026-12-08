# packaging/ — Entwürfe für winget und scoop

Diese Dateien verteilen **[Variante 1 (`Wartung-Spontan.exe`)](../deploy/one-click-windows/)** über einen
Paketmanager: ohne Administratorrechte, ohne Installation, jede eingehende Sitzung muss am Gerät bestätigt
werden. Die Festzugang-Varianten stehen bewusst **nicht** hier — sie installieren einen Windows-Dienst und
ändern die Konfiguration des Geräts. Das ist eine Ausrollentscheidung des Betreibers, keine eines
Paketmanagers.

> **Stand: Entwürfe.** Die Prüfsummen sind Platzhalter aus Nullen. Genau eine Zeile je Datei muss beim
> Tagging ersetzt werden — siehe [Vor dem Veröffentlichen](#vor-dem-veröffentlichen). Bis dahin lehnen
> `winget validate` und der Pull Request zu `microsoft/winget-pkgs` die Dateien ab, und das ist gewollt:
> ein Platzhalter soll nicht versehentlich als Paket erscheinen.

## Was hier liegt

```text
packaging/
├── winget/
│   ├── Ralle1976.Wartungszentrale.yaml                     # Version (Kennung, Version, Standardsprache)
│   ├── Ralle1976.Wartungszentrale.installer.yaml           # Installer: URL, SHA-256, Typ
│   └── Ralle1976.Wartungszentrale.locale.de-DE.yaml        # Die Wörter, die `winget show` anzeigt
└── scoop/
    └── wartungszentrale.json                              # Scoop-Manifest mit checkver/autoupdate
```

### Warum die EXE überhaupt paketierbar ist

Die ausgelieferte EXE ist auf **einen** Betreiber-Server vorkonfiguriert (Serveradresse, öffentlicher
Schlüssel und optional Relay/API stecken als PE-Ressource darin). Ein Paket in einem öffentlichen Repository
zeigt deshalb auf den Build, den **dieses** Projekt veröffentlicht. Wer einen eigenen Server hat, baut seine
eigene EXE:

```powershell
node deploy/one-click-builder/build-oneclick.mjs `
  --server "wartung.example.com" `
  --key "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" `
  --operator "Beispiel IT GmbH"
```

Nur diese selbst gebaute Datei gehört in ein eigenes Repository bzw. einen eigenen Bucket. Für einen Fork
sind `PackageIdentifier`, `Publisher` und die URLs entsprechend anzupassen.

## Vor dem Veröffentlichen

1. **Release bauen.** `Wartung-Spontan.exe` aus dem Builder, daneben liegt `SHA256SUMS.txt`.
2. **Prüfsumme einsetzen.** In beiden Dateien den Platzhalter ersetzen:

   ```bash
   sha256sum Wartung-Spontan.exe
   # -> 64 Hex-Zeichen
   ```

   - `packaging/winget/Ralle1976.Wartungszentrale.installer.yaml` → `InstallerSha256`
   - `packaging/scoop/wartungszentrale.json` → `architecture.64bit.hash`

3. **Version anheben.** `PackageVersion` (winget, zwei Stellen: Version- und Installer-Manifest) und
   `version` (scoop) auf den Tag setzen, ebenso die `releases/download/v…`-Pfade.
4. **winget prüfen:**

   ```powershell
   winget validate --manifest packaging\winget
   winget install --manifest packaging\winget --accept-source-agreements
   ```

5. **scoop prüfen:**

   ```powershell
   scoop install .\packaging\scoop\wartungszentrale.json
   scoop checkup
   ```

6. **Einreichen.** Für winget ein Pull Request gegen `microsoft/winget-pkgs` mit dem Pfad
   `manifests/r/Ralle1976/Wartungszentrale/<version>/`. Für scoop entweder ein eigener Bucket oder ein
   Pull Request gegen einen Community-Bucket.

## Was die Manifeste bewusst nicht tun

- **Kein `InstallerType: inno/msi`.** Die EXE installiert nichts; sie läuft aus ihrem Verzeichnis. Deshalb
  `portable` bzw. ein Scoop-Shim.
- **Keine Deinstallation über den Paketmanager.** Ein „Deinstallieren“ würde nur die EXE entfernen. Was der
  Installer am Gerät eingestellt hat, steht in der RustDesk-Konfiguration und bleibt — so ist es gedacht.
- **Kein Silent-Schalter.** Es gibt keinen; jede Sitzung muss am Gerät bestätigt werden.
- **Keine Zugangsdaten.** In keinem Manifest steht ein Schlüssel. Der öffentliche Schlüssel des Servers ist
  kein Geheimnis, gehört aber in die EXE des Betreibers, nicht in ein Manifest.
