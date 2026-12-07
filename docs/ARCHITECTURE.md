# Gesamtarchitektur — RustDesk Wartungszentrale

Diese Übersicht zeigt, wie alle Komponenten des Pakets zusammenwirken, welche Aufgaben sie übernehmen und warum bestimmte Sicherheitsgrenzen (Zwei-Host-Trennung, Zonen-Keys, unveränderte Upstream-Kerne) bewusst so gewählt wurden.

---

## Komponenten- & Datenflussdiagramm

```mermaid
flowchart LR
    subgraph Clients["Endgeräte (unveränderte Upstream-Binaries + eigene 1-Klick-Wrapper)"]
        W1["Windows Spontan<br/>Wartung-Spontan.exe<br/>(asInvoker, kein Admin)"]
        W2["Windows Festzugang<br/>Arbeitsplatz (BSI) / Server<br/>(1x UAC, Service + CNG-PW)"]
        LX["Linux Client<br/>install-rustdesk-linux.sh"]
        MB["Mobile App (Android / iOS)<br/>Offline QR (config=...)"]
    end

    subgraph VPS["Self-Hosted Server-Schicht"]
        HBBS["hbbs / hbbr (1.1.16)<br/>TCP 21115-21117, UDP 21116<br/>From-Source ohne COMMON_PATCH"]
        PROXY["Reverse Proxy (Traefik / Nginx)<br/>TLS / Let's Encrypt"]
    end

    subgraph Console["Eigene 'Pro'-Verwaltungsschicht (console/)"]
        API["Geräte-API<br/>https://wartung-api.example.com<br/>/api/heartbeat, /api/sysinfo, /api/audit/*"]
        UI["Admin-Konsole<br/>https://wartung.example.com<br/>/geraete, /audit, /benutzer, /server, /steuerpult"]
        PG[("PostgreSQL 16<br/>wartung_app / wartung_owner<br/>Hash-Ledger + Passkey/SSO")]
        ANC[("Externes Anker-Volume<br/>ankers.jsonl (read-only für Web)")]
    end

    W1 & W2 & LX & MB -->|"E2E-verschlüsselte Sitzungen"| HBBS
    W2 & LX & MB -->|"Heartbeat (15-18s), Sysinfo, Session-Audit"| PROXY
    PROXY -->|"Zone-Host-Header (ohne Origin)"| API
    ADMIN["Supporter / Admin (Browser)<br/>Passkey oder OIDC Domain-SSO"] -->|"Origin- & CSP-gesichert"| PROXY
    PROXY -->|"Console-Host-Header"| UI
    API & UI -->|"wartung_app (kein DDL/Delete auf Ledger)"| PG
    UI -.->|"Integritätsprüfung"| ANC
```

---

## Zentrale Architektur-Entscheidungen

### 1. Eigene „Pro“-Schicht statt Server-/Client-Fork
- **RustDesk Server (`hbbs`/`hbbr` `1.1.16`):** Läuft als unveränderter OSS-Kern (aus öffentlichem Quellcode nach `deploy/rustdesk-server/build/pins.txt` kompiliert, ohne geheime Build-Patches).
- **RustDesk Client & Mobile App (`1.5.3`):** Bleiben unverändert (SHA-256 geprüft). Keine eigene Fork-Signatur nötig.
- **Konsole (`console/`):** Übernimmt alle Management-, Audit-, Mandanten-, SSO- und Dashboard-Aufgaben einer Server-Pro-Instanz direkt über die offiziellen HTTP-Endpunkte des Clients.

### 2. Zwei-Host-Trennung (`wartung.*` vs. `wartung-api.*`)
In `console/src/proxy.ts` werden **Browser-UI** und **Geräte-API** strikt über den `Host`-Header getrennt:
- **`CONSOLE_HOST` (z. B. `wartung.example.com`):** Erlaubt nur Browser-Aufrufe mit gültigem `Origin` (`Origin == CONSOLE_ORIGIN`), strenger CSP und Session-Cookies (`__Host-*`, `SameSite=Strict`). Geräte-Pfade liefern dort nur mit gültiger Web-Session oder werden blockiert.
- **`DEVICE_API_HOST` (`DEVICE_ZONES`, z. B. `wartung-api.example.com=kunden`):** Nimmt ausschließlich Geräte-Endpunkte (`/api/heartbeat`, `/api/sysinfo`, `/api/audit/*`) entgegen. Aufrufe auf Admin-/Login-Seiten über diesen Host geben gezielt `404` zurück — ein Gerät kann dadurch niemals als Web-Session-Endpunkt missbraucht werden.

### 3. Zonen-Trennung (`kunden` vs. `intern`)
- Kundengeräte und Techniker-Notebooks kennen nur den öffentlichen Schlüssel der Zone `kunden`.
- Eigene Server/Infrastruktur laufen auf einer zweiten Instanz (`intern`) mit eigenem Schlüssel und Ports (`21125–21127`), damit ein Vorfall in der Kundenzone niemals interne Systeme berührt.

### 4. Manipulationssichere Nachweis-Kette (Hash-Ledger)
- Jede Sitzungsmeldung und jede Admin-Änderung wird in PostgreSQL (`public.ledger_entry`) mit `SHA-256(Vorgänger-Hash + Nutzlast)` verkettet.
- Die Web-Anwendung verbindet sich ausschließlich als eingeschränkte Rolle `wartung_app` (`SELECT`, `INSERT` — kein `UPDATE`, kein `DELETE`).
- Der Ketten-Anker liegt außerhalb der Datenbank (`ANCHOR_FILE`), sodass auch ein Datenbank-Rollback erkannt wird.
