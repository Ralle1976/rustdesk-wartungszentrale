# Upstream-Client-Audit: `rustdesk/rustdesk` (Tag `1.5.3`)

Gezieltes Lese-Audit des offiziellen Clients für unsere Wartungszentrale. Ziel war,
diejenigen Client-Pfade zu prüfen, an denen wir betrieblich hängen: den Heartbeat-/
API-Verkehr (Bug #17131, übermäßige DNS-Anfragen) sowie die Flags, mit denen wir
Installation, Härtung und Enrollment fahren (`--silent-install`, `--config`, `--option`,
`--password`, `--get-id`, `--assign`).

## Gegenstand und Methode

| Punkt | Wert |
| --- | --- |
| Repository | `https://github.com/rustdesk/rustdesk` (nur lesend geklont) |
| Tag / Commit | `1.5.3` / `95cca3f661f635b3cc85c04935fe8d96d8f432ef` (2026-11-09) |
| Submodul `libs/hbb_common` | `fae47e024dd83cef6aaecde0aa7d11731df11649` |
| Umfang | Sparse-Checkout von `src/` + `libs/`, **kein Build**, keine Patches am Upstream |
| Werkzeug | `git grep`, gezielte `Read`s, zwei PowerShell-Reproduktionen (siehe Anhang) |

**Geltungsbereich:** Es wurde kein Fork erstellt, kein Branch gepusht und kein
Issue/PR gegen `rustdesk/rustdesk` geöffnet. Der Lese-Klon diente ausschließlich
der lokalen Analyse und wurde nicht ins Repository übernommen.

Alle Zeilenangaben beziehen sich auf Commit `95cca3f` (Tag `1.5.3`).

---

## Befund A — #17131: eine neue HTTP-Verbindung (und damit ein DNS-Lookup) pro Heartbeat

**Das ist die Ursache, und sie ist im Quelltext eindeutig.** Der Heartbeat-Loop und die
Client-Erzeugung greifen ineinander:

1. `src/hbbs_http/sync.rs:18-20` definiert die Taktung:
   `TIME_HEARTBEAT = 15s`, `TIME_CONN = 3s` (Loop-Tick), `UPLOAD_SYSINFO_TIMEOUT = 120s`.
2. `src/hbbs_http/sync.rs:232` sendet nur dann keinen Heartbeat, wenn **keine** Session
   läuft **und** die letzte Sendung < 15 s her ist. Mit laufender Session (`conns` nicht
   leer) fällt die Bremse weg – der Loop tickt dann alle 3 s.
   → Das erklärt exakt die im Issue genannten 15–20 s im Leerlauf und ~3 s in der Sitzung.
3. `src/hbbs_http/sync.rs:245` ruft pro Heartbeat `crate::post_request(...)` auf.
4. `src/common.rs:1682` → `post_request_http` (`src/common.rs:1604`) → `post_request_`
   (`src/common.rs:1754`).
5. **`src/common.rs:1763` baut pro Request einen neuen Client:**
   ```rust
   let mut req = create_http_client_async(
       tls_type.unwrap_or(TlsType::Rustls),
       danger_accept_invalid_cert.unwrap_or(false),
   )
   .post(url);
   ```
   `create_http_client_async` (`src/hbbs_http/http_client.rs:106`) erzeugt jedes Mal einen
   frischen `reqwest::Client`. Ein frischer Client hat einen **leeren Connection-Pool**,
   also: neue DNS-Auflösung → neuer TCP-Connect → neuer TLS-Handshake, pro Heartbeat.

Damit ist die Beobachtung aus dem Issue (7 Heartbeats / 7 Verbindungen / 7 Lookups über
100 s) genau die erwartete Konsequenz dieses Aufbaus, und nicht ein Resolver-Problem.

**Nicht** die Hauptursache (im Issue teils mitgenannt, hier aber entlastet):
- Der Rendezvous-Mediator löst nur **im Fehlerfall** neu auf, gebremst durch
  `DNS_INTERVAL = 60_000` (`src/rendezvous_mediator.rs:424`, genutzt in `:503`).
- `sysinfo_ver` ersetzt bei unverändertem Sysinfo den Heartbeat, es kommt also **nicht**
  additiv obendrauf (`src/hbbs_http/sync.rs:193-208`).

### Warum das für uns teurer ist als für Upstream

`heartbeat_url()` (`src/hbbs_http/sync.rs:284`) baut die URL aus `api-server`, ersatzweise
aus `custom-rendezvous-server`. Unsere Architektur trennt beide Hosts (`DEVICE_API_HOST`
≠ hbbs-Host, siehe `docs/ARCHITECTURE.md`, Abschnitt 2). Folge: **jedes Gerät baut alle
15 s eine neue TLS-Verbindung zum API-Host auf.** Bei 200 Geräten sind das
200 × 240 = 48.000 Verbindungen pro Stunde, jede mit DNS + TCP + TLS-Handshake. Das ist
kein DNS-Kosmetikproblem, sondern eine reale TLS-Handshake-Last auf dem Console-Proxy.

---

## Befund B — der minimale Upstream-Patch

**Idee:** Einen Client pro (TLS-Modus, Zertifikats-Toleranz) wiederverwenden. `reqwest::Client`
ist `Clone` und teilt sich intern den Pool, Klone wiederverwenden also dieselbe Verbindung.

Drei Dateien, ~35 Zeilen, keine Verhaltensänderung außer „Verbindung bleibt offen":

**1) `src/hbbs_http/http_client.rs`** — nach `create_http_client_async` einfügen:

```rust
lazy_static::lazy_static! {
    static ref ASYNC_HTTP_CLIENTS: std::sync::Mutex<std::collections::HashMap<u8, AsyncClient>> =
        std::sync::Mutex::new(std::collections::HashMap::new());
}

/// Reuse one async client per (TLS mode, danger flag) so that repeated requests
/// share a connection pool. A freshly built reqwest client starts empty, which
/// forces a DNS lookup, TCP connect and TLS handshake on every call.
/// See https://github.com/rustdesk/rustdesk/issues/17131
pub fn get_cached_http_client_async(
    tls_type: TlsType,
    danger_accept_invalid_cert: bool,
) -> AsyncClient {
    // The proxy setup is baked into the client and can change at runtime, so keep
    // building per-request clients while a socks proxy is configured.
    if Config::get_socks().is_some() {
        return create_http_client_async(tls_type, danger_accept_invalid_cert);
    }
    let slot = (match tls_type {
        TlsType::Plain => 0u8,
        TlsType::NativeTls => 1,
        TlsType::Rustls => 2,
    }) * 2
        + u8::from(danger_accept_invalid_cert);
    let mut cache = ASYNC_HTTP_CLIENTS.lock().unwrap();
    if let Some(client) = cache.get(&slot) {
        return client.clone();
    }
    let client = create_http_client_async(tls_type, danger_accept_invalid_cert);
    cache.insert(slot, client.clone());
    client
}
```

**2) `src/hbbs_http.rs:11-14`** — Re-Export ergänzen:

```rust
pub use http_client::{
    create_http_client_async, create_http_client_async_with_url_strict,
    create_http_client_with_url, create_http_client_with_url_strict,
    get_cached_http_client_async, get_url_for_tls,
};
```

**3) `src/common.rs:1763`** — Aufruf umstellen (plus Import in `src/common.rs:39`):

```rust
    let mut req = get_cached_http_client_async(
        tls_type.unwrap_or(TlsType::Rustls),
        danger_accept_invalid_cert.unwrap_or(false),
    )
    .post(url);
```

### Warum genau so

- **Ein einziger Choke-Point.** `post_request` *und* `post_request_with_status` laufen beide
  über `post_request_`; ein Eingriff dort deckt Heartbeat, Sysinfo und Audit ab.
- **Cache-Schlüssel aus `u8`, nicht `(TlsType, bool)`.** `TlsType` leitet nur
  `Debug, Clone, Copy` ab (`libs/hbb_common/src/tls.rs:5`), also kein `Hash`/`Eq`. Ein
  `u8`-Schlüssel vermeidet eine Änderung am Submodul und hält den Patch auf drei Dateien.
- **Socks-Proxy schaltet den Cache ab.** Die Proxy-Konfiguration wird in den Client
  eingebacken (`http_client.rs:49-95`) und ist zur Laufzeit änderbar. Wer einen Proxy setzt,
  bekommt unverändertes Altverhalten – der Fix kann dort nichts kaputtmachen.
- **`danger_accept_invalid_cert` bleibt im Schlüssel.** Ein toleranter Client wird nie für
  eine Anfrage verwendet, die ihn nicht explizit angefordert hat.
- **Der 90-s-Idle-Timeout von `reqwest` trägt den Fix.** Heartbeats alle 15 s (Leerlauf)
  bzw. 3 s (Session) halten die Verbindung im Pool am Leben.

### Erwartete Wirkung

| | vorher | nachher |
| --- | --- | --- |
| DNS-Lookups pro Gerät/Stunde (Leerlauf) | 240 | ~1 (+ Reconnects) |
| TCP-/TLS-Handshakes pro Gerät/Stunde | 240 | ~1 |
| Verbindungen bei 200 Geräten | ~13/s dauerhaft neu | 200 stehende Verbindungen |

### Repro-Schritte

**Linux (nächste am Issue-Report):**
1. Client `1.5.3` gegen einen Stub-API-Endpunkt zeigen lassen:
   `rustdesk --option api-server https://stub.example.com`
2. Parallel `tcpdump -ni any port 53` und `ss -tnp dst :443` beobachten.
3. Ohne Patch: alle ~15 s ein Lookup und eine **neue** Quell-Port-Nummer.
   Mit Patch: eine Verbindung, konstante Quell-Port-Nummer.

**Windows (ohne Packet-Capture nachweisbar):**
1. `rustdesk.exe --option api-server https://stub.example.com`, Dienst neu starten.
2. Alle 3 s `Get-NetTCPConnection -RemotePort 443 -OwningProcess (Get-Process rustdesk).Id`
   abfragen.
3. Ohne Patch wechselt die lokale Portnummer im Heartbeat-Takt, mit Patch bleibt sie stehen.
   Für die DNS-Ebene: `Microsoft-Windows-DNS-Client/Operational` oder `pktmon`.

---

## Befund C — `--assign` ist eine Pro-Funktion; unser Weg ist der richtige

`src/core_main.rs:530-634`: `--assign` verlangt `is_installed() && is_root()`, ein
`--token` und mindestens eine Zuweisungsoption und postet dann an
`<api-server>/api/devices/cli` mit `Authorization: Bearer <token>`.
`--deploy` (`:635`) ist derselbe Pro-Pfad über `deploy_device()`.

**Konsequenz:** Auf unserem OSS-Stack (`hbbs`/`hbbr` `1.1.16`) existiert dieser Endpunkt
nicht. `--assign` ist für uns **kein** gangbarer Enrollment-Weg – unser Ansatz
(`--config`/`--option` + eigenes Enrollment-POST aus dem One-Click-Wrapper,
`deploy/one-click-windows/src/core/rustdesk_ops.cpp:151`) ist die korrekte Wahl.
Das ist eine Bestätigung der Architekturentscheidung, keine Lücke.

---

## Befund D — `--config host=…` löscht `api-server` und `relay-server`

Der Handler (`src/core_main.rs:489-513`) interpretiert den zweiten Parameter als
Dateinamen und ruft `get_custom_server_from_string` (`src/custom_server.rs:44`). Bei der
`host=`-Form (`:64-92`) werden **alle vier** Felder belegt – nicht gesetzte als leer – und
dann geschrieben:

```rust
crate::ui_interface::set_option("api-server".into(), lic.api);     // "" -> remove
crate::ui_interface::set_option("relay-server".into(), lic.relay); // "" -> remove
```

`set_option` entfernt einen Schlüssel bei leerem Wert (`src/ipc.rs:2037-2045`).
**`rustdesk.exe --config "host=X,key=Y"` setzt also `api-server` und `relay-server`
zuverlässig auf leer** – auch wenn sie vorher korrekt gesetzt waren.

Reihenfolge-Auswirkung in unserem Repo:

| Pfad | `api-server` nach Installation | `relay-server` |
| --- | --- | --- |
| `deploy/one-click-windows/src/core/rustdesk_ops.cpp:657` | korrekt: `--config` zuerst, danach `--option api-server` (`:675`) ✅ | korrekt (`:673`) ✅ |
| `deploy/customer-package/install-rustdesk-linux.sh:590` | nur wenn `$API_SERVER` gesetzt (`:592`), sonst geleert | wird nie gesetzt → geleert |
| `deploy/customer-package/install-rustdesk.ps1:149` | **Lücke**: `--config` leert den Wert, das Skript hat gar keine `$ApiServer`/`$RelayServer`-Parameter und setzt ihn nie wieder | geleert |

**Folge für die PS1-Lücke:** Bei getrenntem API-Host (unser Regelfall laut
`docs/ARCHITECTURE.md`) leitet `get_api_server_` (`src/common.rs:1287-1312`) den API-Host
aus `custom-rendezvous-server` ab und baut `http://<hbbs-host>:21114`. Wenn dort kein
API lauscht, sendet das Gerät ins Leere und erscheint nicht in der Konsole – ohne
Fehlermeldung, weil der Loop-Anfang bei leerer/öffentlicher URL still `continue` macht
(`src/hbbs_http/sync.rs:100-103`).

**Vorschlag (nicht in diesem Audit umgesetzt, siehe „Offene Punkte"):** `install-rustdesk.ps1`
um `-ApiServer`/`-RelayServer` erweitern, nach dem `--config`-Schritt setzen, und beide in
die Rücklese-Prüfung (`:170-185`) aufnehmen – analog zum C++-Pfad.

---

## Befund E — `--option` schluckt Fehler; Rücklesen ist Pflicht (Design bestätigt)

`src/ipc.rs:2037` implementiert `set_option` als
`allow_err!(set_options(options))` – **Fehler werden geloggt und verworfen**, das Kommando
endet mit Exit-Code 0 und ohne Ausgabe. Scheitert der IPC-Connect (Dienst noch nicht bereit),
greift `set_options` den Fehler nur bei authentifizierungsrelevanten Änderungen ab
(`src/ipc.rs:2050-2052`), sonst wird der Block übersprungen.

Damit ist die vorhandene Architektur unserer Skripte **richtig und notwendig**: Sie prüfen
nicht den Exit-Code, sondern **lesen jede Einstellung zurück** und vergleichen
(`rustdesk_ops.cpp:700-728`, `install-rustdesk.ps1:170-185`,
`install-rustdesk-linux.sh:450`). Ebenso begründet ist das Warten auf „Dienst läuft" plus
`Sleep(4000)` (`rustdesk_ops.cpp:649-654`), bevor Konfiguration geschrieben wird.

Ausnahme mit echtem Fehlerkanal: `--password` liefert über
`set_permanent_password` → `set_permanent_password_with_ack` (`src/ipc.rs:1843-1860`) eine
Bestätigung; der `Done!`-Check unseres Codes ist korrekt.

---

## Befund F — `stop-service=Y` legt den Heartbeat komplett still

`src/hbbs_http/sync.rs:104-106` prüft am Loop-Anfang `stop-service` und macht dann
`continue` – ohne Heartbeat, ohne Sysinfo. Gesetzt wird das Flag von der
Dienst-Installation selbst: `install_service()` setzt es bei Fehlern auf `Y`
(`src/platform/windows.rs:3451` und `:3458`).

**Diagnose-Nutzen:** Wenn ein Gerät in der Konsole „verschwindet", obwohl Netz und
`custom-rendezvous-server` stimmen, ist `stop-service` der erste Wert, den man prüfen sollte
(`rustdesk.exe --option stop-service`). Das gehört ins Support-Handbuch.

---

## Befund G — `--option`/`--password` sind an „Einstellungen gesperrt" gekoppelt

`is_cli_setting_change_disabled()` (`src/core_main.rs:883`) blockiert `--password` (`:426`),
`--set-id` (`:468`) und `--option` (`:515`), wenn `disable-settings` aktiv ist und
`allow-command-line-settings-when-settings-disabled` nicht `Y` ist. `--config` und
`--get-id` sind **nicht** betroffen.

**Für uns relevant:** Unsere Härtung setzt `allow-remote-config-modification=N`, aber
**nicht** `disable-settings`, daher ist derzeit alles in Ordnung – und die Meldung
`Settings are disabled!` enthält `disabled!`, wird also von unseren Fehlerfiltern
(`rustdesk_ops.cpp:279-283`, `install-rustdesk.ps1:41`) erkannt. Wer künftig
`disable-settings=Y` in ein Profil aufnimmt, muss
`allow-command-line-settings-when-settings-disabled=Y` mitziehen, sonst schlägt die
gesamte Konfiguration fehl. Das ist eine Falle für spätere Profil-Änderungen.

---

## Befund H — Dateinamen-Kodierung: Vertrag hält (verifiziert)

`encode_spontan_filename` (`rustdesk_ops.cpp:285-300`) erzeugt
`rustdesk--<reversed URL_SAFE base64(json)>.exe`. Upstream parst das in
`get_custom_server_from_string` (`src/custom_server.rs:93-111`) über `split("--")`,
Umkehren, Base64-Dekodieren und JSON-Deserialisieren in `CustomServer`
(`:12-22`, alle Felder `#[serde(default)]`).

Zwei Fragen wurden praktisch geprüft (siehe Anhang):

1. **Kann der Payload selbst `--` enthalten und damit den Split zerlegen?**
   Nein. In Base64 eines reinen ASCII-JSON kann `-` (Alphabet-Index 62) **nur an jeder
   vierten Position** stehen, weil das oberste Bit eines ASCII-Bytes immer 0 ist; ein
   benachbartes Paar ist strukturell ausgeschlossen. Monte-Carlo über 4000 realistische
   Konfigurationen: 0 Treffer. (Die naheliegende Schätzung „Länge/4096 ≈ 4,6 %" ist falsch,
   weil sie die ASCII-Restriktion ignoriert.) Die Kodierung ist also auch für lange
   Hostnamen sicher – **solange** Host/API ASCII bleiben (IDN ist als Punycode ASCII).
2. **Akzeptiert Upstream unsere Erzeugung?** Ja. Ein portierter Parser hat 5 von 5
   Konfigurationen (inkl. leerem `relay`/`api`, IPv4-Host, langem Key) bitgenau
   zurückgewonnen.

Damit ist die Behauptung „mirrors RustDesk upstream custom_server.rs" im Code-Kommentar
belegt und nicht nur plausibel.

---

## Nutzen — zusammengefasst

**Für Upstream (`rustdesk/rustdesk`):**
- Root Cause von #17131 mit exakten Zeilen belegt, inklusive der Taktung, die die
  gemeldeten 15 s / 3 s erklärt.
- Ein Drei-Dateien-Patch, der den Fehler an der Quelle behebt, ohne öffentliche API zu
  ändern, ohne Submodul-Eingriff und mit unverändertem Verhalten bei aktivem Socks-Proxy.
- Zwei Randbefunde, die im Issue nur vermutet wurden, sind entlastet (Rendezvous-Resolver,
  `sysinfo_ver` als Verstärker).

**Für unsere Wartungszentrale:**
- Die Heartbeat-Last auf dem Console-Proxy sinkt von 240 TLS-Handshakes pro Gerät/Stunde
  auf ~1 – das ist die Größe, die bei vielen Kunden die Skalierung begrenzt.
- Bestätigt: `--assign`/`--deploy` sind für uns nicht nutzbar (Pro-API), unser
  `--config`/`--option`-Weg ist korrekt.
- Konkrete Lücke gefunden: der Windows-PS1-Installer verliert `api-server`/`relay-server`
  (Befund D) – bei getrenntem API-Host ein stiller Totalausfall des Monitorings.
- Zwei Betriebsdiagnosen fürs Support-Handbuch: `stop-service` (Befund F) und
  `disable-settings` (Befund G).
- Der Dateinamen-Vertrag ist bewiesen statt angenommen (Befund H).

---

## Offene Punkte / bewusst nicht umgesetzt

1. **PS1-Installer-Lücke (Befund D)** – ✅ **umgesetzt (2026-12-08)**: beide
   Installer (`install-rustdesk.ps1`, `install-rustdesk-linux.sh`) tragen jetzt optional
   `__RUSTDESK_API_SERVER__`/`__RUSTDESK_RELAY_SERVER__` (Placeholder + Env-Override statt
   Cmdlet-Parametern, damit der Windows-`.cmd`-Einstiegspunkt argumentlos bleibt). Die Werte
   werden vor dem ersten Schritt auf ihre Form geprüft (API: vollstaendige https-Adresse;
   Relay: Host/IP, optional mit Port), **nach** dem `--config`-Schritt via `--option` gesetzt,
   in die Rücklese-Prüfung aufgenommen (nur wenn gesetzt) und stehen in `new-device.txt`. Der
   Builder schreibt beide Werte (`--api-server`/`--relay-server` bzw. `RUSTDESK_API_SERVER`/
   `RUSTDESK_RELAY_SERVER`) in beide Skripte und warnt laut, wenn die API-Adresse fehlt.
   Der physische Elevationstest auf Windows steht zur Release-Freigabe noch aus.
2. **Patch nicht gebaut.** Der Audit war bewusst lesend; ein Rust-Build des Clients ist
   ausgeklammert (Auftragsvorgabe „kein unkontrolliertes Riesenbuild-Chaos"). Die
   Kompilierbarkeit des Entwurfs ist gegen die vorhandenen Symbole geprüft
   (`Config`, `AsyncClient`, `lazy_static`, `TlsType`, `create_http_client_async`), aber
   nicht durch `cargo build` belegt.
3. **`get_http_response_async`** (`src/common.rs:1853-1866`) hat dasselbe Muster für
   GET-Anfragen. Nicht im Minimal-Patch, weil es nicht zum Heartbeat-Pfad gehört – als
   optionale Erweiterung notiert.
4. **`/api/audit/conn`** baut ebenfalls pro Sendung eine Verbindung auf. Für unseren
   Audit-Traffic relevant, aber getrennt vom Heartbeat zu bewerten.
5. **Resolver-seitige Abhilfe** bleibt gültig: ein lokaler Cache (`cache-size>0`) und ein
   TTL über 15 s mildern das Problem auch ohne Client-Patch.

---

## Anhang — Reproduktionen

Beide Reproduktionsskripte liefen isoliert in einem temporären Arbeitsverzeichnis
und sind nicht Teil des Repositories (nur `example.com`-Platzhalter, keine realen
Hostnamen oder Schlüssel).

| Skript | Zweck | Ergebnis |
| --- | --- | --- |
| `b64-collision.ps1` | Sucht `--` im erzeugten Dateinamen-Payload (4000 Zufallskonfigurationen) | 0 Treffer; `-` nur an jeder 4. Position |
| `roundtrip.ps1` | Portierter Upstream-Parser gegen unsere Namens-Erzeugung, 5 Konfigurationen | 5/5 PASS |

Damit sind Befund H sowie die Entlastung der `--`-Hypothese belegt und nicht behauptet.
