# Wave-5-Abnahme, Cross-Audit und Backtrack-Prüfung (Stage 4)

Fleet-Job `job-mxgquljn-6c16ac`, Branch `fleet/job-mxgquljn-6c16ac`, Stand
2026-12-10. Geprüfter Stand: `b071064` (Wave 5 aus `fleet/job-mxgojlsz-159042`,
aufbauend auf `main` @ `8efff67`) plus die Nachbesserung dieser Abnahme.

## 1. Was geprüft wurde

- Vollständige Build- und Test-Suite auf dem übernommenen Stand und nach der
  Nachbesserung dieser Abnahme.
- E2E-Smokes headless (Chromium, Produktions-Build, 24 Tests).
- Gerenderte Visual-Proofs (Desktop 1440×900, Laptop 1280×800, Telefon
  390×844); die Bilder wurden mit `read_file` angesehen.
- Unabhängige Nachmessung der View `verbindung` (`EXPLAIN ANALYZE, BUFFERS`,
  50 000 Meldungen) statt Übernahme der Handover-Zahlen.
- Adversariales Cross-Family-Gegen-Audit über `subq-savant-1.4` (11 Dateien)
  und kalibrierte Gates über `subq-snap-latest`.
- Defensiver Self-Pentest Tier 1–3 (eigene lokale/Test-Ziele, keine fremden
  Hosts).
- Zero-Leak-Gate über den Arbeitsbaum (`scripts/zero-leak-check.mjs`).
- Backtrack-Prüfung: jeder Befund als `local_patch`, `architectural_ripple`
  oder `phase_rollback` eingeordnet (§6).

## 2. Ergebnisse

| Prüfung | Ergebnis |
| --- | --- |
| `tsc --noEmit` | 0 Fehler |
| `eslint .` | 0 Fehler, 3 unveränderte Alt-Warnungen (`window.location` in register/sign-in/sign-out) |
| Unit (`npm test`) | **480/480 in 69 Dateien** |
| DB (`npm run test:db`) | **183/183 in 27 Dateien** (+1 Test dieser Abnahme) |
| Build (`npm run build`) | erfolgreich |
| E2E (`playwright test`) | **23 bestanden, 1 Showcase-Skip** (24 Tests, 4,4 min) |
| Showcase (`npm run showcase:shots`) | 12 Bilder neu gerendert; Layout-Assertions (kein Überlauf, keine Überlappung, keine abgeschnittenen Wörter) bestanden |
| Zero-Leak (`node scripts/zero-leak-check.mjs`) | `PASSED (worktree=true, history=false, findings=0)` |
| Messung `verbindung` | Geräteansicht **1,42 ms**, ungefiltert **446,7 ms** (§4) |

Die Zahlen des Wave-5-Handovers stimmen: 69/480 Unit und 27 Dateien DB waren
korrekt, die DB-Zahl steigt durch den neuen Test von 182 auf 183.

## 3. Die Nachbesserung dieser Abnahme (local_patch)

**Befund des Cross-Audits (Major):** `finishSetup` entschied die Rollenregel
(`keyVerdict`) vor der Personensperre aus dem dort gelesenen Personendatensatz.
Unter der Sperre wurden Zustand und Wort erneut geprüft, die **Rolle** aber
nicht. Eine Beförderung (z. B. Techniker → Admin), die während der Einlösung
abschloss, konnte einen nicht gebundenen Schlüssel durchlassen, den die neue
Rolle bei eingeschaltetem `REQUIRE_HARDWARE_KEY` verweigert.

**Jetzt** (`console/src/features/auth/setup.ts`): Die WebAuthn-Antwort wird
weiterhin vor der Transaktion verifiziert (keine Kryptografie unter der Sperre);
die Rollenregel fällt **unter** der Sperre mit `current.role`, inklusive
`hardware_key_exception` im Ausnahmefall. Das ist dieselbe Entscheidung, die
Anmeldung und Bestätigung treffen.

**Nachweis:** `decidesTheRuleOfTheRoleUnderTheLockWhenAPromotionWaits` in
`setupLock.db.test.ts`: Der Test hält die Personensperre, startet die Einlösung
mit einem synchronisierenden Schlüssel (Mock), befördert die Person über
`changeUserRole` (derselbe Produktpfad wie die Konsole) und gibt die Sperre
frei. Erwartet: `HARDWARE_KEY_NEEDED`, kein Schlüssel, keine Sitzung, Wort
unverbraucht, Person bleibt `invited`.

**Falsifikation:** Mit entfernter Rollenprüfung unter der Sperre scheitert
genau dieser Test („expected the setup to be refused"), mit ihr ist die Datei
6/6 grün. Die übrigen fünf Tests der Datei bleiben unverändert grün.

## 4. Unabhängige Nachmessung der View `verbindung`

Wegwerf-Datenbank (eingebettetes PostgreSQL 17.12), 50 000 Verbindungsmeldungen
(25 000 Sitzungen, 500 Geräte), `ANALYZE`, danach exakt die Query von
`listConnections()` (`LIMIT 101 OFFSET 0`):

| Fall | Handover | Nachmessung Stage 4 |
| --- | --- | --- |
| eine RustDesk-ID, Seite 1 | 1,0 ms | **1,42 ms** (Index `ledger_entry_connection_ordnung`, 100 Zeilen gelesen) |
| alle Geräte, Seite 1 | 437,5 ms | **446,7 ms** (alter Index, externer Merge 20 MB auf Platte) |

Die Kernaussage hält: Die Geräteansicht ist eine Indexsuche in der Reihenfolge
der Fenster-Partition; die ungefilterte Seite bleibt bei rund 440 ms, weil die
Fenster-Auswertung selbst über alle Meldungen läuft. Die Differenz zur
Handover-Messung ist Verteilungs-/Maschinenrauschen, keine andere Größenordnung.
Der Index-Test (`connections.db.test.ts`) prüft weiterhin die Definition, nicht
den Plan.

## 5. Cross-Family-Gegen-Audit (Modell B ≠ A)

**Werkzeug:** `mcp__subq__subq_analyze_paths` (`subq-savant-1.4`,
`reasoningEffort: minimal`, `maxTokens: 16384`), 11 Dateien, rund 21 000
Prompt-Tokens, 84,7 s. Ergänzend `mcp__subq__subq_snap` als kalibrierte Gates.

| Befund | Schwere | Einordnung |
| --- | --- | --- |
| Rollenregel der Einlösung vor der Sperre | major | **local_patch, umgesetzt** (§3) |
| Ledger-Eintrag `passkey_add` committet vor dem Schlüssel (Versuch steht in der Kette) | major | **bewusst akzeptiert** — projektweite Konvention „Eintrag zuerst, Änderung danach" (`invite`, `set_role`, `set_state`, `passkey_reset`, SSO-Aktionen); im Code und in der Wave-Doku als Versuchsprotokoll benannt. Kein Wave-5-Regress; Semantik der Konsumenten bleibt offen dokumentiert. |
| `CREATE INDEX` ohne `CONCURRENTLY` | major | **bewusst akzeptiert** — alle Migrationen dieses Projekts bauen Indizes ohne `CONCURRENTLY` (Prisma-Transaktion, `SET LOCAL`); der Index ist additiv, einmalig und auf einer Kette mit 50 000 Zeilen unkritisch. Kein Sonderweg für eine Welle. |
| Lock-Timeout ohne belegtes 503-Mapping | minor | **kein Befund** — der generische Pfad `handle()` antwortet auf jede nicht abgefangene Ausnahme mit 503 + `Retry-After`; die Sperre selbst committet nichts Halbfertiges. |
| `now` vor dem Lock-Wait eingefroren | minor | **bewusst akzeptiert** — das Wort war beim Beginn der Anfrage gültig; das Fenster ist höchstens 5 s (`lock_timeout`) und deterministisch getestet. |
| `registerPasskey`-Meldung „Versuch steht in der Kette" bei Lock-Timeout | minor | **kein Befund** — `registerPasskey` hat nur Test-/Werkzeugaufrufer, keinen Produktionspfad. |
| Recovery-Codes nach dem Commit außerhalb der Sperre | minor | **kein Befund für heute** — der Eigentümer ist von Sperre und Reset ausgenommen (`admin.ts`, `userState.ts`); als Notiz für einen künftigen Owner-Lock-Pfad festgehalten. |
| Doppelte UUID-Prüfung (`looksLikeUuid` / `UUID_RE`) | nit | **vorbestehend** — im Wave-5-Diff unverändert; kein Eingriff in dieser Welle. |

**Snap-Gates:** Authz-Lücke 0,02 (nein), Migration additiv/risikofrei 0,999
(ja), AI-Slop 0,039 (nein), Ehrlichkeit der Doku/Tests: Klasse „9–10, jede
Behauptung belegt" mit 0,81 Wahrscheinlichkeit.

## 6. Defensiver Self-Pentest (Tier 1–3)

Nur eigene lokale/Test-Ziele (Produktions-Build auf `localhost`, eingebettete
PostgreSQL, Wegwerf-Daten). Keine fremden Hosts, kein Deploy.

### Tier 1 — Zugriff, Rollen, Sitzung, Header

| Prüfung | Ergebnis |
| --- | --- |
| Seiten ohne Sitzung | `requireSession` → Weiterleitung `/anmeldung`; E2E `steuerpult_requiresASession` |
| API-Lesen ohne Sitzung | `requireSignedIn` → 401 |
| Änderungen | `requireFresh`: nur Eigentümer/Admin **und** WebAuthn-Bestätigung ≤ 5 min; Auditor/Techniker → 403 (E2E `stage3_...`: Geräte- und Benutzer-Mutation als Auditor = 403) |
| IDOR | Personen-/Geräte-/Verknüpfungs-IDs werden serverseitig gegen Zielrolle, Eigentümer, eigene Person und Sackgasse geprüft; Verknüpfung und Person müssen zusammengehören (DB A6/A7); unbekannte IDs → 404 |
| Sitzungs-Isolation | Token 32 Byte zufällig, nur SHA-256 gespeichert; `__Host-`-Cookie `Secure; HttpOnly; SameSite=Strict`; Idle 30 min, max. 12 h, Personenzustand je Anfrage; Abmelden beendet serverseitig (E2E Idle/12 h/Abmelden) |
| API-Scopes | Audit- und Sitzungs-Export nur Eigentümer/Admin/Auditor (`mayExportAudit`), jeder Export selbst in der Kette; Auditor-Export E2E-bestätigt |
| Geräteschnittstelle | Nur auf Zonen-Hostnamen, Ursprungs-Ausnahme nur für Gerätepfade; 64-KB-Body-Limit; Ratenlimits je Adresse **und** prozessweit; Adresstag HMAC |
| WebAuthn | `expectedOrigin`, `expectedRPID`, `userVerification: required`, Zähler-Prüfung; Challenge 300 s, Einmal-Flow-Cookie |
| SSO | State, PKCE S256, Nonce, JWKS-Signatur, Replay-Ablehnung; entzogene Verknüpfung → `sso_revoked` (DB/E2E) |
| Header/TLS | CSP mit Nonce + `strict-dynamic`, kein `unsafe-inline`, `default-src 'none'`, `frame-ancestors 'none'`; HSTS 2 Jahre; `nosniff`, `no-referrer`, `DENY`, Permissions-Policy; Bildoptimierer 404; Proxy auf jedem Pfad (E2E `schutz_*`) |
| CSRF | Änderungen ohne/mit fremdem `Origin` → 403; Gerätepfade auf Zonen-Host ausgenommen (E2E bestätigt beides) |
| Setup-Sperre | Advisory-Xact-Lock je Person, `lock_timeout` 5 s, Transaktion 10 s; Sperre an der Transaktion, nicht am Ketten-Pool; Wettläufe in beide Richtungen DB-getestet |

**Ergebnis Tier 1:** keine neue Lücke gefunden; der eine Cross-Audit-Befund ist
behoben (§3). Die bewusst breite Leseberechtigung aller angemeldeten Rollen ist
dokumentierte Stage-2C-Entscheidung; Schreibrechte sind eng geführt.

### Tier 2 — Datenschutz, kein Upload, Storage, CSP

- **Kein Client-Speicher:** kein `localStorage`, `sessionStorage`, `indexedDB`
  oder `document.cookie` im Quellcode.
- **Kein Upload:** alle `fetch`-Ziele sind eigene Routen; `connect-src` erlaubt
  nur `'self'` plus die konfigurierte Gateway-Origin. Keine Analyse-, Telemetrie-
  oder Fremd-Skripte; Next-Telemetrie im Test aus.
- **Löschen bei Abmelden:** Server-Sitzung endet, Cookie `Max-Age=0`; Flow-
  Cookies laufen nach 300 s ab.
- **CSP** wie oben; keine Inline-Skripte, keine Fremd-Origins.

### Tier 3 — leichter SAST / Zero-Leak

- Kein `dangerouslySetInnerHTML`, `eval`, `new Function`, `child_process` im
  Produktionsquellcode (`src/`, ohne Tests).
- `scripts/zero-leak-check.mjs`: **0 Befunde** über den Arbeitsbaum.
- Diff-Scan der Wave-5-Commits: keine Secrets, keine absoluten Pfade, keine
  privaten IPs/Hostnamen, keine KI-Artefakte. Test-Fixtures nutzen
  `203.0.113.0/24` (RFC 5737) und `.test`-Namen.
- `.env*` ist ignoriert, nur `.env.example` ist versioniert.

## 7. Visual Proof und Käufer-Veto

Neu gerendert mit dem Produktions-Build (`docs/showcase/screenshots/`), per
`read_file` angesehen:

| Bild | Geprüft |
| --- | --- |
| `06-benutzer.png` (1440×900) | Zeilen-Layout nach dem Split: Name/Rolle/Status/Zugang/SSO/Aktionen, Eigentümerzeile „Geschützt (Recovery-Codes)", kein Überlauf |
| `04-geraete.png` (1440×900) | Gerätebestand, Kennzahlen, Filter, Aktionen; nichts abgeschnitten |
| `10-geraete-390x844.png` | Telefon: gestapelte Kennzahlen, Suchfeld, kein horizontaler Überlauf |
| `11-audit-390x844.png` | Telefon: Integritätskarte, Export-Knöpfe, Codeblock mit Kopieren |
| `12-steuerpult-390x844.png` | Telefon: Bedienfeld allein (1200-px-Raum bewusst ausgeblendet), Tastatur vollständig |

**Käufer-Veto:** Die Bilder zeigen keine Platzhalter, keine englischen
Resttexte, keine abgeschnittenen Wörter und keine Farbe-allein-Bedeutung. Die
ehrlichen Hinweise sind sichtbar („Anker #0 … noch nicht extern gesichert",
ungefilterte Verbindungsseite ~440 ms in der Doku). Kein Veto-Grund gefunden.

## 8. Backtrack-Prüfung

- **Kein AI-Slop:** Der Diff ist klein und folgt dem Projektstil; keine neuen
  Wrapper, Fabriken oder Abstraktionen. Der `users-row.tsx`-Split verschiebt
  bestehenden Code 1:1 (150 Zeilen, gleiche Props, gleiche `canEdit`-Regel).
  Snap-Gate 0,039; das SubQ-Nit (doppelte UUID-Prüfung) ist vorbestehend.
- **Keine verrannte Architektur:** Die Welle nutzt die vorhandene
  Personensperre, die vorhandene Kette und **einen** additiven partiellen
  Index; keine neue Abhängigkeit, keine Sicht-Änderung, kein neues Feld.
  `users-panel.tsx` 259 Zeilen, alle geänderten Dateien unter 300.
- **Kein Rollback-Grund:** Kein Befund rechtfertigt `phase_rollback` oder
  `reset_to_zero`. Der einzige Major-Befund ist mit Test und Falsifikation
  behoben; die übrigen sind begründet akzeptiert oder vorbestehend.

## 9. Release-Gates

- Kein Deploy, kein Tag, kein Merge nach `main`, kein Publish.
- `v1.0.1`/`v1.0.2` Tag & Release und Upstream-Patch #17131 bleiben
  `waiting_go` — unverändert.
- Der Branch `fleet/job-mxgquljn-6c16ac` enthält den geprüften Stand; die
  Übergabe an `main` bleibt eine eigene, freigabepflichtige Aktion.

## 10. Urteil

**Merge-ready für die Übergabe an `main`** (weiterhin nur als Branch, ohne
Deploy): alle Suiten grün, der Cross-Audit-Befund behoben und falsifizierbar
belegt, Self-Pentest ohne neue Lücke, Zero-Leak und Visual Proof bestanden.
Ehrliche Restlücken bleiben: ungefilterte Verbindungsseite ~440 ms,
Ledger-Einträge als Versuchsprotokoll (Konvention), Index-Bau ohne
`CONCURRENTLY` (Projektkonvention).
