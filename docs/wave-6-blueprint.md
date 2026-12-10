# Wave 6 — Blueprint: Sammel-Freigabe, Geräte-Detailseite und Erweiterungshaken

Fleet-Job `job-mxgtkeft-a9de55`, Branch `fleet/job-mxgtkeft-a9de55`,
Basis `main` @ `6bfc3e8`, Stand 2026-12-10.
**Stage 1 ist strikt Zero-Code:** Dieses Dokument plant. Es ändert keinen Code,
keine Migration, kein Schema, kein Deploy, kein Tag. Der einzige zulässige Diff
dieser Stage liegt unter `docs/` (und optional `ROADMAP.md`).

Grundlagen: `docs/wave-5-rustdesk-wartungszentrale.md` (§5 Restlücken, §9
Post-Wave-Discovery), `docs/ACCEPTANCE_TESTS.md`, `docs/ARCHITECTURE.md`,
`docs/SSO_AND_ENTERPRISE_ADMIN.md` und der Ist-Code in
`console/src/features/devices/`, `console/src/features/admin/`,
`console/src/features/audit/`, `console/src/features/auth/` sowie
`console/src/app/geraete/` (nur gelesen).

---

## 0. Zweck, Geltung und Begriffe

Dieser Blueprint trennt sauber:

- **(A) Wave-6-Kernumfang** — drei abnahmefähige Endnutzer-Funktionen:
  1. Sammel-Freigabe wartender Geräte mit **einem** Mandanten, je Gerät einem
     eigenen Ledger-Eintrag und der bestehenden Zonen-Schranke,
  2. Geräte-Detailseite `/geraete/<id>` direkt aus Ledger und Sitzungssicht,
     ohne neue Tabelle,
  3. Code-Hygiene: `devices-row.tsx` als eigene Komponente, Panel unter 300
     Zeilen.
- **(B) Modular vorbereitete Erweiterungshaken für Wave 7+** — Offline-/
  Adresswechsel-Benachrichtigung (SMTP/Webhook), Selbstbedienung für eigene
  Passkeys/Sitzungen, geplanter Monatsnachweis je Mandant. Diese Haken werden
  **hier nur entworfen** (Verträge, Grenzen, Abnahmekriterien), nicht gebaut.

**Begriffe in diesem Dokument**

| Begriff | Bedeutung |
| --- | --- |
| Ledger / Kette | `public.ledger_entry`, append-only, SHA-256-verkettet, Anker außerhalb der Datenbank. |
| Mandant | Zeile in `tenant`; `kind = 'customer'` für Kunden, `kind = 'internal'` für die eigene Zone. |
| Zone | `kunden` oder `intern`; Geräte-Zone ist unveränderlich und Teil des eindeutigen Schlüssels. |
| Personensperre | Advisory-Lock je Person (`persons/lock.ts`), den Personen-Änderungen und Anmeldungen nehmen. |
| Step-Up | WebAuthn-Bestätigung innerhalb von fünf Minuten (`requireFresh`, `guard.ts`). |
| Batch | Eine Anfrage mit 1..`BATCH_MAX` Geräte-IDs und genau einem Mandanten. |

---

## 1. Ist-Check (main @ 6bfc3e8)

### 1.1 Was die bestehende Architektur heute trägt

Der Ist-Check ist bewusst gegen den Code geführt, nicht gegen ältere Berichte.

| Baustein | Ist-Stand | Trägt für Wave 6? |
| --- | --- | --- |
| Geräteliste | `console/src/app/geraete/devices-panel.tsx` (443 Zeilen): Filter, KPI, Einzelzuordnung, Sperren/Freigeben, Exportknöpfe. | Ja, aber über der 300er-Marke; Zeilenblock muss ausziehen. |
| Einzelzuordnung | `assignDeviceTenant` in `console/src/features/admin/devices.ts:119`: UUID-Prüfung, Gerät/Mandant laden, `pending`-Regel, Zonen-Regel, `appendLedger` **vor** dem bedingten Update. | Ja, unverändert weiterverwenden. |
| API-Route | `console/src/app/api/admin/devices/route.ts`: `GET` lesend, `POST` mit `requireFresh` (Rolle + frische WebAuthn-Bestätigung), Aktionen `assign`, `set_state`, `create_tenant`. | Ja; neue Aktion `assign_batch` fügt sich ein. |
| CLI-Zuordnung | `console/src/features/devices/admin.ts:78` `assignDevice` mit denselben Regeln (Zustand, Zonen, Eindeutigkeit über UUID-Anfang). | Ja, bleibt Einzelweg; kein Batch in der CLI. |
| Ledger-Append | `console/src/features/ledger/ledger.ts`: je Eintrag **eine** Transaktion mit globalem Advisory-Lock, Ankerprüfung, Kettenintegrität; `LedgerKind` ist `SESSION` oder `ADMIN`. | Ja; Batch schreibt je Gerät einen eigenen `ADMIN`-Eintrag. |
| Ledger-Payloads | `device_assign` trägt `device {id, rustdesk_id, device_uuid, zone}`, `tenant {id, name, kind}`, `previous_state`, `previous_tenant_id`, `by`, `by_role`, `os_user`. | Ja; Batch-Metadaten sind zusätzliche Felder, kein Schema. |
| Audit-Lesen | `queryAuditLedger` in `console/src/features/audit/service.ts:163`; Gerätefilter (Zeilen 138–141) ist eine **Teilstring-Suche** über `device.rustdesk_id`, `device.id`, `rustdesk_id`, `reported.id`. | Ja, aber für die Detailseite braucht es eine **exakte** Identitätsprüfung. |
| Sitzungssicht | `listSessions` in `console/src/features/devices/sessions.ts:148`; Filter heute nur `rustdeskId`, `zone`, Zeitraum. Quelle ist die View `verbindung`. | Ja; exakter Gerätefilter (UUID) fehlt. |
| Sitzungsberichte | `endpoints.ts` schreibt `SESSION`-Einträge nur für **aktive** Geräte; Payload `reported {id, uuid, conn_id, …}`, `observed {zone, device_state, received_at, address_tag, address_changed}`. | Ja; Detailseite kann Adresswechsel und Sitzungen zeigen. |
| Personen-/Rollenmodell | `keyrule.ts`: `mayChange` = owner/admin; `isReadOnlyRole` = observer/auditor; `mayExportAudit` = owner/admin/auditor. `signedIn` liest Person und Zustand bei **jeder** Anfrage (`sessions.ts:71`). | Ja; Batch erbt `requireFresh`, Detailseite bleibt Leseansicht. |
| Geräte-/Mandantenschema | `prisma/schema.prisma`: `device` und `tenant`; keine Detailtabelle, keine Benachrichtigungstabelle. | Ja; keine neue Tabelle nötig. |
| Status-/Zonenlogik | `status.ts`: online ≤ 2 Min., offline ≤ 24 Std., silent > 24 Std.; `zones.ts`: `kunden`/`intern`. | Ja; Kennzahlen und Detailseite lesen dieselbe Regel. |
| Audit-Beschriftung | `console/src/app/audit/auditLabels.ts`: `device_assign` = „Gerät zugeordnet“, `device_enable`, `device_disable`, `device_export`. | Ja; Batch nutzt weiter `device_assign`; optionale Zusatzzeile „Sammelzuordnung“. |
| Step-Up im Client | `console/src/features/admin/clientAction.ts`: erkennt `confirmation_required`, startet den Passkey-Flow, wiederholt **einmal**. | Ja; Batch-Knopf nutzt denselben Weg. |
| E2E-/Proof-Gerüst | `console/e2e/proof.ts`: Viewports 1440×900, 1280×800, 390×844; Layout-Assertions; Proof-Ordner unter `docs/qa_visual_proof/`. | Ja; zwei neue Proof-Ordner für Wave 6. |

### 1.2 Was die Architektur **nicht** trägt (ehrliche Korrekturen)

1. **`devices-row.tsx` existiert am Basisstand nicht.** Die Wave-5-Discovery
   (§9 Punkt 6) fordert den Split erst; `devices-panel.tsx` hält den Zeilenblock
   heute selbst. Wave 6 legt die Datei neu an, sie ist kein Bestand.
2. **Einen Heartbeat-Verlauf gibt es im Ledger nicht.** Heartbeats rufen
   `ensureDevice`/`touch` auf und aktualisieren `last_seen_at`/`client_version`;
   sie appendieren **nichts**. Die Detailseite darf deshalb keinen
   „Heartbeat-Verlauf“ versprechen. Sie zeigt: Erstkontakt, letzten Heartbeat,
   Sitzungsberichte, Adresswechsel-Flags und Verwaltungs-Einträge.
3. **Kein Batch:** Es gibt weder Auswahl-UI noch eine Aktion mit mehreren
   Geräten. Jede Zuordnung ist ein eigener POST.
4. **Keine Geräte-Detailroute:** `/geraete` ist eine Liste; ein dynamisches
   Segment `[id]` existiert nicht. Die RustDesk-ID verlinkt heute auf
   `/sitzungen?device=…`.
5. **Der Audit-Gerätefilter ist Teilstring, nicht Identität.** Zwei Geräte mit
   derselben RustDesk-ID, aber unterschiedlicher UUID (der Store lässt das zu)
   würden beide treffen. Die Detailseite muss nach dem Lesen **exakt** auf
   `device.id`/`device.device_uuid` bzw. `reported.id`/`reported.uuid` filtern.
6. **Die Sitzungssicht filtert nicht nach UUID.** `listSessions` kennt nur
   `rustdeskId` und `zone`. Für die Detailseite wird der Filter um `deviceUuid`
   erweitert (Code in Wave 6, keine Migration).
7. **Kein Zustellweg:** Es gibt kein SMTP, keinen Webhook, keinen Timer und
   keine Outbox. Wave 7 braucht einen Zustellweg; Wave 6 legt nur den Vertrag.
8. **Keine Selbstbedienung:** Eigene Passkeys/Sitzungen sieht und beendet man
   heute nur über Admin-/Reset-Wege.
9. **Kein Monatslauf:** Beide Exporte existieren, werden aber nur auf Klick
   erzeugt; ein geplanter Lauf je Mandant fehlt.

### 1.3 Kernfrage: Trägt die Ledger-/Device-Architektur Wave 6 ohne Schema-Bruch?

**Ja.** Die Begründung ist an konkrete Mechanismen gebunden:

- **Sammel-Freigabe:** nutzt den vorhandenen `ADMIN`-Eintrag `device_assign`,
  ergänzt nur Payload-Felder (`batch {id, index, size}`). Kein neuer
  `LedgerKind`, keine Spalte, keine Migration.
- **Detailseite:** liest `device` + `tenant` (vorhanden), `ledger_entry`
  (vorhanden) und die View `verbindung` (vorhanden). Keine neue Tabelle.
- **Benachrichtigung (Haken):** kann den vorhandenen generierten
  `ereignis`-Wert (`nutzlast->>'event'`, Migration `20261125135000_audit_once`)
  und den eindeutigen Index `ledger_entry_ereignis_once` als Idempotenzsperre
  nutzen. Keine neue Tabelle, keine Migration.
- **Selbstbedienung (Haken):** nutzt `passkey` und `console_session`
  (vorhanden) sowie die Personensperre (vorhanden). Keine neue Tabelle.
- **Monatsnachweis (Haken):** nutzt die vorhandenen Export-Bausteine und die
  CLI; Dateien liegen außerhalb der Datenbank. Keine neue Tabelle.

**Grenze der Aussage:** Wave 6 ist ohne Schema-Bruch machbar; Wave 7 kann für
eine echte Outbox (Zustellversuche, Wiederholungen) freiwillig eine Tabelle
ergänzen, muss es aber nicht — der Ledger kann als Nachweis und Sperre dienen.

---

## 2. Wettbewerbs-Benchmark (öffentlich beobachtbar)

Verglichen wurden die Flotten- und Wartungswege der genannten Produkte
(öffentliche Herstellerdokumentation, abgerufen am 2026-12-10). Übernommen wird
nur, was zum Sicherheitsmodell dieser Konsole passt.

| Produkt | Beobachtete Funktion | Quelle | Übernahme | Bewusst nicht |
| --- | --- | --- | --- | --- |
| **RustDesk Server Pro** | Geräte in der Benutzerliste sammelzuordnen („More → Assign Devices“), Gerätegruppen, Strategien, Konsole-/Verbindungsprotokolle mit Aufbewahrung und Export. | RustDesk-Dokumentation „RustDesk Server Pro Console“ (Geräteliste, Device Groups, Strategies, Logs). | Sammelzuordnung mit **einem** Ziel und Nachweis je Gerät. | Gerätegruppen/Strategien: Wir haben Mandanten und Zonen; eine zweite Gruppierung wäre Doppelmodell. |
| **Tactical RMM** | „Tools → Bulk Script“ / „Bulk Command“ über Clients/Sites/Selected Agents/All; Ergebnisse in der Agent-Historie; Automations-Policies kaskadieren Global → Client → Site → Agent. | docs.tacticalrmm.com, „Scripting“ und „Automation Policies“. | Auswahl mehrerer Geräte, Bestätigung, Ergebnis **je Gerät** statt Sammel-OK. | Massenhafte Kommandoausführung: nicht Teil der Wartungszentrale; eigener Bedrohungsraum. |
| **Action1** | Dynamische Endpoint-Gruppen, Massenverteilung/-skripte, **geplante Berichte** per E-Mail/CSV, Alarme u. a. für Offline-Endpunkte. | Action1-Produktseiten (Update Management, Endpoint Management; über öffentliche Suche zusammengefasst). | Monatsnachweis als geplanter Lauf (Haken B3); Offline-Alarm (Haken B1). | Patch- und Softwareverteilung: eigener Produktstrang. |
| **Atera** | Geräteansicht mit „Alle auswählen“, Skript/Automationsprofil zuweisen; Alarme für offline/neue Geräte/IP-Wechsel; Aktivitätsprotokoll. | Atera-RMM-/Feature-Seiten (öffentlich zusammengefasst). | Adresswechsel- und Offline-Meldung (Haken B1), Batch-Auswahl. | Automationsprofile/Ticket-Erzeugung: nicht Teil dieses Lastenhefts. |
| **ConnectWise ScreenConnect** | Mehrfachauswahl auf der Host-Seite → „Run Command“; dynamische Session-Gruppen; Toolbox; Berichte. | ConnectWise-ScreenConnect-Dokumentation und Produktseite. | Mehrfachauswahl + Rückfrage + klares Ergebnis. | Remote-Kommandos, Toolbox, Session-Recording: nicht Ziel dieser Konsole. |

**Was der Benchmark für Wave 6 bedeutet:** Der größte Bedienaufwand im Rollout
ist nicht die Fernsteuerung, sondern die **Zuordnung** vieler wartender Geräte.
Alle fünf Produkte beherrschen Mehrfachauswahl; keines davon liefert aber einen
unveränderlichen Nachweis je Gerät in einer Hash-Kette. Genau dort liegt der
eigene Wert: Batch-Bedienung **mit** Kettennachweis, nicht statt ihm.

---

## 3. (A) Wave-6-Kernumfang

### 3.1 Sammel-Freigabe wartender Geräte

#### 3.1.1 Ziel und Abgrenzung

Ein Bediener wählt mehrere **wartende** Geräte und **einen** Mandanten. Die
Aktion ordnet jedes Gerät zu und gibt es frei — mit denselben Regeln wie die
Einzelzuordnung (`assignDeviceTenant`). Sie ist **kein** Massen-Remote-Kommando
und ändert keine anderen Geräte als die ausdrücklich gewählten.

Nicht Teil von 3.1:

- keine Zuordnung bereits aktiver oder gesperrter Geräte,
- kein Wechsel des Mandanten eines aktiven Geräts,
- keine Zonen-übergreifende Aktion (ein Mandant gehört zu genau einer Zone),
- kein stilles Überspringen: jedes gewählte Gerät bekommt ein Ergebnis.

#### 3.1.2 API-Vertrag

`POST /api/admin/devices` mit `action = "assign_batch"`.

```json
{
  "action": "assign_batch",
  "tenantId": "<uuid>",
  "deviceIds": ["<uuid>", "<uuid>", "…"]
}
```

Regeln:

| Regel | Wert / Verhalten |
| --- | --- |
| Rolle | `owner` oder `admin`; sonst `403` ohne Eintrag. |
| Step-Up | `requireFresh`: frische WebAuthn-Bestätigung ≤ 5 Min.; sonst `403` mit `code = "confirmation_required"` und `CONFIRMATION_REQUIRED`-Header. Der Client wiederholt nach dem Passkey-Flow **einmal**. |
| Körper | `deviceIds` nicht leer, höchstens `BATCH_MAX = 100`, jede ID eine UUID nach der bestehenden `UUID_RE`; `tenantId` eine UUID. Verstoß → `400` ohne Eintrag. |
| Mandant | Muss existieren; unbekannt → `404` ohne Eintrag. |
| Entdopplung | Wiederholte IDs werden vor der Verarbeitung entfernt; die erste Position bleibt. |
| Reihenfolge | Verarbeitung in der Reihenfolge der Anfrage; die Antwort führt die Ergebnisse in derselben Reihenfolge (entdoppelt). |
| Antwort | `200` auch bei Teilfehlern; `summary {requested, unique, assigned, refused, failed, notAttempted}` und `results[]`. |
| Ergebnis je Gerät | `status`: `assigned`, `refused`, `conflict`, `not_found`, `invalid`, `ledger_failed`, `update_failed`, `not_attempted`; dazu `deviceId`, optional `rustdeskId`, `reason` (Code + deutscher Satz), `ledgerSeq`. |
| Fehler vor dem ersten Gerät | `400`/`403`/`404`; es entsteht **kein** Eintrag. |

**Zählung der Zusammenfassung:** `requested` ist die Länge der Anfrage, `unique`
die Zahl nach Entdopplung. `assigned` zählt `assigned`; `refused` zählt
`refused`, `not_found`, `invalid` und `conflict`; `failed` zählt
`ledger_failed` und `update_failed`; `notAttempted` zählt `not_attempted`.
Damit gilt `assigned + refused + failed + notAttempted = unique`.

`BATCH_MAX = 100` deckt den Wave-5-Fall (50 Geräte) mit Reserve. Die Grenze ist
bewusst eine Konstante im Code und keine Env-Variable: sie ist Teil des
Vertrags und der Abnahme.

#### 3.1.3 Serveralgorithmus je Gerät

1. **UUID-Form** prüfen (ohne Datenbank). Ungültig → `invalid`, kein Eintrag.
2. **Gerät laden** (`prisma.device.findUnique`). Unbekannt → `not_found`, kein
   Eintrag.
3. **Zustand** prüfen: nur `pending`. Sonst `refused` mit Grund `state` und dem
   gefundenen Zustand, kein Eintrag.
4. **Zonen-Schranke** prüfen: `(tenant.kind === 'internal') === (device.zone === 'intern')`.
   Sonst `refused` mit Grund `zone`, kein Eintrag. Die Regel wird **einmal** als
   reine Funktion extrahiert (`assignRule.ts`) und von Einzel- und Sammelweg
   gemeinsam genutzt — keine zweite Kopie.
5. **Ledger-Eintrag** `ADMIN` / `device_assign` mit den bestehenden Feldern plus
   `batch {id, index, size}`; `id` ist eine zufällige UUID je Anfrage, `index`
   1-basiert in Verarbeitungsreihenfolge, `size` die Zahl der eindeutigen IDs.
   Der Eintrag läuft in **eigener Transaktion** (`appendLedger`), wie jeder
   andere Eintrag. Schlägt er fehl, ist das ein Kettenfehler → `ledger_failed`
   für dieses Gerät, **Abbruch** der restlichen Geräte als `not_attempted`
   (fail-closed; die Kette ist die Quelle der Wahrheit, ein unklarer
   Kettenzustand darf nicht weiter beschrieben werden).
6. **Bedingtes Update** `updateMany({ where: { id, state: 'pending' }, data: { tenant_id, state: 'active' } })`.
   - `count = 1` → `assigned` mit `ledgerSeq`.
   - `count = 0` → `conflict`: ein zweiter Bediener war schneller. Der Eintrag
     bleibt als **Versuch** in der Kette; das Gerät bleibt, wie es ist.
7. **Weiter** mit dem nächsten Gerät.

**Transaktions-Semantik (ehrlich):** Je Gerät gibt es eine eigene
Ledger-Transaktion und danach ein bedingtes Update. Eintrag und Gerätezeile
sind **nicht** atomar; das ist die bestehende Regel „Eintrag vor Änderung“ und
gilt schon für die Einzelzuordnung. Die Kette ist damit das Protokoll der
Versuche, die Gerätezeile der aktuelle Zustand. Ein Absturz zwischen Eintrag und
Update hinterlässt einen Versuch ohne Wirkung — sichtbar, nicht still.

**Warum kein einziger Batch-Transaction-Block:** `appendLedger` nimmt je Eintrag
den globalen Advisory-Lock der Kette. Ein Block über 100 Einträge würde den
Lock und eine Verbindung für die gesamte Laufzeit halten und die Kette für alle
anderen Schreiber sperren. Die per-Gerät-Transaktion ist kürzer, und ein
Teilfehler verhindert nicht die übrigen Geräte.

#### 3.1.4 Ledger-Vertrag des Batch-Eintrags

```json
{
  "type": "device_assign",
  "device": { "id": "<uuid>", "rustdesk_id": "123456789", "device_uuid": "<uuid>", "zone": "kunden" },
  "tenant": { "id": "<uuid>", "name": "Musterbau GmbH", "kind": "customer" },
  "previous_state": "pending",
  "previous_tenant_id": null,
  "batch": { "id": "<uuid>", "index": 1, "size": 3 },
  "by": "<Anzeigename>",
  "by_role": "admin"
}
```

- **Keine** IP, kein Peer-Name, kein Dateiname, kein Token, keine E-Mail.
- `batch.id` gruppiert die Einträge einer Anfrage; die Audit-Seite kann danach
  filtern (Filter auf `nutzlast->'batch'->>'id'` ist eine Wave-6-Ergänzung,
  keine Migration).
- Alte Einträge ohne `batch` bleiben gültig; die Detailseite und die
  Audit-Beschriftung behandeln das Feld als optional.
- Ein Eintrag je Gerät — auch bei Teilfehlern. Abgewiesene Geräte (Zustand,
  Zone, unbekannt, ungültig) erhalten **keinen** Eintrag, weil keine Änderung
  versucht wurde.

#### 3.1.5 Grenzen, Teilfehler und Fail-Closed-Regeln

| Lage | Verhalten | Eintrag? |
| --- | --- | --- |
| Rolle ohne Schreibrecht | `403`, ganze Anfrage abgewiesen | nein |
| Keine frische Bestätigung | `403 confirmation_required`, Client-Passkey-Flow | nein |
| Körper leer / > 100 / keine UUID | `400` | nein |
| Mandant unbekannt | `404` | nein |
| Gerät unbekannt | Ergebnis `not_found`, andere laufen weiter | nein |
| Gerät nicht `pending` | Ergebnis `refused(state)` | nein |
| Fremde Zone | Ergebnis `refused(zone)` | nein |
| Zwei Bediener, gleiches Gerät | einer `assigned`; der andere `conflict` (Append vor dem Update) oder `refused(state)` (Append nach dem Update) | ja, je Versuch |
| Ledger-Append scheitert | `ledger_failed`, Rest `not_attempted`, Abbruch | nein für die restlichen |
| Geräte-Update wirft DB-Fehler nach Eintrag | `update_failed`; Eintrag bleibt als Versuch, Gerät unverändert, die übrigen Geräte laufen weiter | ja |
| Person des Akteurs wird während des Laufs gesperrt | bereits geschriebene Einträge bleiben; die nächste Anfrage wird abgewiesen | ja, für den Teil vor der Sperre |

**Personensperre:** Die Sammel-Aktion nimmt **nicht** die Personensperre. Sie
ist keine Personen-Änderung; die Autorisierung prüft `signedIn` bei jeder
Anfrage (Personenzustand `active`) und `requireFresh` die Rolle. Eine Sperre,
die **während** des Laufs abschließt, macht bereits geschriebene Einträge nicht
rückgängig; sie nennt den Akteur, und die nächste Anfrage scheitert. Diese
Restfenster ist dasselbe wie bei der Einzelzuordnung und wird hier bewusst
akzeptiert (eine Sperre über 100 Geräte zu halten wäre teurer als der Gewinn).
Wave 7 kann das Fenster schließen, wenn die Geräteänderung die Personensperre
mitnehmen soll.

**Kettenfehler:** Jeder Fehler von `appendLedger` (Kettenintegrität, Anker,
Timeout, Datenbank) bricht den Rest ab. Das ist strenger als „weiterprobieren“
und verhindert, dass eine beschädigte Kette mit weiteren Einträgen beschrieben
wird.

#### 3.1.6 Oberfläche

- **Auswahl:** Eine Spalte mit Kontrollkästchen erscheint nur für `canManage`
  und nur an **wartenden** Zeilen. Kopf-Kästchen wählt alle **sichtbaren**
  wartenden Geräte des aktuellen Filters (nicht die gesamte Datenbank).
- **Sammelleiste** über der Tabelle: „n ausgewählt“, Mandanten-Auswahl,
  „Auswahl freigeben“, „Auswahl aufheben“.
- **Zonen-Regel in der UI:** Die Auswahl darf Geräte beider Zonen enthalten;
  dann ist die Mandanten-Auswahl deaktiviert mit dem Hinweis „Ein Mandant
  gehört zu einer Zone. Bitte nur Geräte einer Zone auswählen.“ Bei einer Zone
  werden nur Mandanten mit passendem `kind` angeboten (wie heute je Zeile).
- **Rückfrage:** `RowConfirm`-Muster mit `aria-label="Bestätigung erforderlich"`;
  der Text nennt Zahl und Mandantenname, z. B. „3 Geräte dem Mandanten
  ‚Musterbau GmbH‘ zuordnen und freigeben?“.
- **Ergebnis:** Nach `200` wird die Liste neu geladen. Erfolgreiche Geräte
  verlassen die Auswahl; abgewiesene bleiben ausgewählt, damit ein zweiter
  Versuch möglich ist. Die Meldung nennt Zähler und die Eintragsnummern
  („3 von 5 zugeordnet, Einträge #12–#14; 2 abgewiesen: …“) und je abgewiesenem
  Gerät den Grund.
- **Leerzustände:** keine wartenden Geräte → Sammelleiste ausgeblendet, Hinweis
  im Panel; Auswahl ohne Mandant → Knopf aus, Hinweis „Bitte Mandant wählen“;
  keine passenden Mandanten → Hinweis mit Verweis auf das Mandanten-Formular.
- **Bestehende Wege bleiben:** Einzelzuordnung je Zeile, Sperren/Freigeben,
  Export unverändert. Die Zeile zeigt weiter genau einen Zustandsknopf.

#### 3.1.7 Flowcharts

**Serverpfad (inkl. Teilfehler, Fremdzone, Personensperre, Step-Up):**

```mermaid
flowchart TD
  A["POST /api/admin/devices<br/>action=assign_batch"] --> B{"signedIn:<br/>Sitzung gültig und<br/>Person aktiv?"}
  B -- "nein" --> B1["401/403<br/>kein Eintrag, keine Änderung"]
  B -. "Personensperre während des Laufs" .-> B2["bereits geschriebene Einträge bleiben;<br/>die nächste Anfrage wird abgewiesen"]
  B -- "ja" --> C{"Rolle owner/admin?"}
  C -- "nein" --> C1["403<br/>kein Eintrag"]
  C -- "ja" --> D{"WebAuthn-Bestätigung<br/>jünger als 5 Minuten?"}
  D -- "nein" --> D1["403 confirmation_required<br/>Client: Passkey-Flow,<br/>dann eine Wiederholung"]
  D -- "ja" --> E{"Körper gültig?<br/>1..100 UUIDs,<br/>tenantId UUID"}
  E -- "nein" --> E1["400<br/>kein Eintrag"]
  E -- "ja" --> F["Mandant laden"]
  F -- "unbekannt" --> F1["404<br/>kein Eintrag"]
  F -- "bekannt" --> G["IDs entdoppeln,<br/>Reihenfolge halten"]
  G --> H["nächstes Gerät"]
  H --> I{"Gerät bekannt?"}
  I -- "nein" --> I1["not_found<br/>kein Eintrag"]
  I -- "ja" --> J{"Zustand pending?"}
  J -- "nein" --> J1["refused: state<br/>kein Eintrag"]
  J -- "ja" --> K{"Zone passt zu<br/>Mandant.art?"}
  K -- "nein" --> K1["refused: zone<br/>kein Eintrag"]
  K -- "ja" --> L["appendLedger device_assign<br/>eigene Transaktion,<br/>batch {id,index,size}"]
  L -- "Kettenfehler" --> L1["ledger_failed<br/>Rest not_attempted<br/>Abbruch, fail-closed"]
  L -- "ok" --> M{"updateMany<br/>id + state=pending"}
  M -- "0 Zeilen" --> M1["conflict<br/>Eintrag bleibt als Versuch"]
  M -- "1 Zeile" --> M2["assigned<br/>ledgerSeq"]
  M -- "DB-Fehler" --> M3["update_failed<br/>Eintrag bleibt als Versuch"]
  I1 --> N{"weitere Geräte?"}
  J1 --> N
  K1 --> N
  M1 --> N
  M2 --> N
  M3 --> N
  N -- "ja" --> H
  N -- "nein" --> P["200:<br/>summary + results"]
  L1 --> P
```

**Bedienpfad (inkl. Leerzuständen und gemischter Zonen):**

```mermaid
flowchart TD
  A["/geraete geladen"] --> B{"canManage?"}
  B -- "nein" --> B1["keine Auswahlspalte<br/>Liste bleibt lesbar"]
  B -- "ja" --> C{"wartende Geräte<br/>im aktuellen Filter?"}
  C -- "nein" --> C1["Leerzustand:<br/>keine Auswahl möglich"]
  C -- "ja" --> D["Kästchen nur an wartenden Zeilen<br/>Kopf: alle sichtbaren wartenden"]
  D --> E{"Auswahl größer 0?"}
  E -- "nein" --> E1["Sammelleiste: 0 ausgewählt<br/>Knopf aus"]
  E -- "ja" --> F{"Zonen gemischt?"}
  F -- "ja" --> F1["Mandanten-Auswahl aus<br/>Hinweis: eine Zone je Aktion"]
  F -- "nein" --> G["Mandanten der Zone anbieten"]
  G --> H{"Mandant gewählt?"}
  H -- "nein" --> H1["Knopf aus<br/>Hinweis: Mandant wählen"]
  H -- "ja" --> I["Rückfrage:<br/>n Geräte, Mandant X"]
  I -- "abbrechen" --> I1["Auswahl bleibt<br/>Fokus zurück"]
  I -- "bestätigen" --> J["POST assign_batch"]
  J -- "403 confirmation_required" --> J1["Passkey-Flow<br/>dann Wiederholung"]
  J1 --> J
  J -- "400/403/404" --> J2["Fehlermeldung<br/>keine Änderung"]
  J -- "200 teilweise" --> K["Liste neu laden<br/>Erfolgreiche aus Auswahl<br/>Abgewiesene bleiben"]
  K --> L["Meldung: Zähler,<br/>Eintragsnummern,<br/>Gründe je Gerät"]
```

#### 3.1.8 Tests (Plan, Ausführung in Wave 6)

- **Unit:** reine `assignRule`-Funktion (Zone, Zustand, Gründe), Körper-Validierung
  (leer, > 100, keine UUID, Entdopplung), Ergebnistexte.
- **DB:** Happy Path 3 Geräte; Fremdzone; nicht wartend; unbekannt; Entdopplung;
  Wettlauf zweier Batches; Kettenfehler-Abbruch; Payload-Vertrag; Kette
  verifiziert.
- **E2E:** Auswahl, Zonen-Hinweis, Rückfrage, Teilergebnis, Passkey-Step-Up,
  Leerzustände, Tastatur, drei Viewports.
- **Falsifikation:** Je Test wird in Wave 6 eine Bedingung entfernt und der
  Test muss scheitern (Details in `docs/ACCEPTANCE_TESTS.md`, Teil I).

### 3.2 Geräte-Detailseite `/geraete/<id>`

#### 3.2.1 Route und Parameter

- Neue Route `console/src/app/geraete/[id]/page.tsx`.
- `<id>` ist die **Geräte-UUID** (DB-Primärschlüssel `device.id`), nicht die
  RustDesk-ID. Grund: Die RustDesk-ID ist nicht eindeutig (mehrere UUIDs je ID
  sind möglich); die UUID ist der stabile Schlüssel, den die Liste als
  Zeilenschlüssel und der Export als „Geräte-UUID“ bereits führt.
- Ungültige Form (keine UUID) oder unbekanntes Gerät → `notFound()` (404),
  keine Datenbankabfrage für ungültige Formen.
- Alle angemeldeten Rollen dürfen lesen (`owner`, `admin`, `technician`,
  `observer`, `auditor`). Das ist keine Ausweitung: `/geraete` und `/audit`
  sind für dieselben Rollen lesbar. Es gibt **keine** Schreibknöpfe auf der
  Seite; Zuordnen/Sperren bleiben auf `/geraete`.
- Navigation bleibt `active="geraete"`; ein Rückweg führt auf `/geraete`.

#### 3.2.2 Datenquellen (keine neue Tabelle)

| Abschnitt | Quelle | Filter |
| --- | --- | --- |
| Gerätedaten | `prisma.device` + `tenant` | `id = <id>` |
| Zustand/Zone/Mandant | dieselbe Zeile | — |
| Inventar | `hostname`, `os`, `cpu`, `memory`, `username`, `client_version` | — |
| Zeiten | `first_seen_at`, `last_seen_at` | — |
| Adresswechsel | jüngster exakter `SESSION`-Eintrag mit `observed.address_changed = true` (Flag; kein IP-Wert) | exakte Geräteidentität |
| Verwaltungsverlauf | `queryAuditLedger` mit `device = rustdesk_id`, danach **exakt** filtern | `payload.device.id === device.id` **oder** `payload.device.device_uuid === device.device_uuid` |
| Sitzungsberichte | dieselbe Audit-Abfrage | `payload.reported.id === rustdesk_id` **und** `payload.reported.uuid === device.device_uuid` |
| Sitzungsliste | View `verbindung` über `listSessions` | `rustdeskId` **und** `zone` **und** `deviceUuid` (Filter in Wave 6 ergänzt) |

**Warum die exakte Nachfilterung Pflicht ist:** Der Audit-Gerätefilter ist eine
Teilstring-Suche. Ohne die Nachfilterung würde die Detailseite Einträge eines
zweiten Geräts mit derselben RustDesk-ID zeigen. Der DB-Test legt genau diesen
Fall an (zwei UUIDs, eine ID) und verlangt die Trennung.

**Lesefehler:** Schlägt die Audit-Abfrage fehl, zeigt der Abschnitt eine
Warnung (`role="alert"`, „Der Nachweis ist derzeit nicht lesbar.“) und **keine**
leere Liste. Eine leere Liste bedeutet „keine Einträge“, nicht „Lesefehler“.
Schlägt die Geräteabfrage fehl, gilt die übliche Fehlerseite.

#### 3.2.3 Seitenaufbau

1. **Kopf:** Hostname (oder „Unbenanntes System“), RustDesk-ID, Zone, Zustands-
   Pille, Mandant, Betriebssystem, RustDesk-Version, angemeldeter Benutzer.
2. **Faktenzeile:** Erstkontakt, letzter Heartbeat, „Adresse geändert“ (Pille
   mit Text, nicht nur Farbe), Geräte-UUID (kopierbar), Link „Sitzungen“ und
   „Audit-Log“.
3. **Verwaltungsverlauf:** die letzten 25 exakten Einträge, mit den bestehenden
   Audit-Beschriftungen (`AuditEntryList` wiederverwenden), je Eintrag Nummer,
   Zeit, Aktion, Akteur, Hash-Kurzform; Batch-Einträge zeigen „Sammelzuordnung
   (n von m)“.
4. **Sitzungen:** die letzten 10 exakten Sitzungen mit Beginn, Ende, Dauer,
   Zustandswort (`sessionStateWord`), Link zur Sitzungsliste.
5. **Leerzustände:** „Noch keine Protokolleinträge für dieses Gerät.“ und
   „Noch keine Sitzungen für dieses Gerät.“ (ein wartendes Gerät hat beides
   nicht; das ist korrekt und wird erklärt).
6. **Kein Heartbeat-Verlauf:** Es gibt keinen; die Seite sagt „Letzter
   Heartbeat“, nicht „Heartbeat-Verlauf“.

#### 3.2.4 Flowchart

```mermaid
flowchart TD
  A["GET /geraete/<id>"] --> B{"id hat UUID-Form?"}
  B -- "nein" --> B1["notFound 404<br/>keine DB-Abfrage"]
  B -- "ja" --> C{"Sitzung gültig und<br/>Person aktiv?"}
  C -- "nein" --> C1["Weiterleitung /anmeldung"]
  C -- "ja" --> D["Gerät per id laden"]
  D -- "unbekannt" --> D1["notFound 404"]
  D -- "bekannt" --> E["parallel lesen:<br/>Audit (Filter rustdesk_id)<br/>und Sitzungen (ID + Zone)"]
  E --> F["Audit exakt filtern:<br/>device.id / device_uuid<br/>reported.id / reported.uuid"]
  E --> G["Sitzungen exakt lesen<br/>(rustdesk_id + zone + device_uuid)"]
  F --> H{"Audit-Lesefehler?"}
  H -- "ja" --> H1["Warnung im Abschnitt<br/>keine leere Liste"]
  H -- "nein" --> I{"Einträge vorhanden?"}
  I -- "nein" --> I1["Leerzustand<br/>noch keine Einträge"]
  I -- "ja" --> I2["Liste der letzten 25"]
  G --> J{"Sitzungen vorhanden?"}
  J -- "nein" --> J1["Leerzustand<br/>noch keine Sitzungen"]
  J -- "ja" --> J2["Sitzungstabelle, letzte 10"]
  H1 --> Z["Seite mit Gerätedaten"]
  I1 --> Z
  I2 --> Z
  J1 --> Z
  J2 --> Z
```

#### 3.2.5 Ehrliche Grenzen

- **Kein Heartbeat-Verlauf:** Heartbeats werden nicht angekettet; die Seite
  zeigt nur die Zeiten der Gerätezeile. Wer einen Verlauf will, braucht eine
  neue Datenquelle (eigene Welle, nicht Wave 6).
- **Nur aktive Geräte haben Sitzungsberichte:** `endpoints.ts` verwirft
  Meldungen nicht aktiver Geräte; ein wartendes Gerät hat keine Sitzungen.
- **Export-Einträge erscheinen nicht:** `device_export` trägt keinen
  Gerätebezug, sondern den Filter; die Detailseite zeigt ihn nicht.
- **Keine Schreibaktion:** Die Seite ist bewusst read-only; der Bedienweg für
  Änderungen bleibt die Liste. Das verhindert eine zweite, abweichende
  Berechtigungsfläche.

### 3.3 Code-Hygiene: `devices-row.tsx` und Panel unter 300 Zeilen

**Ist:** `devices-panel.tsx` 443 Zeilen. Der Zeilenblock (Status, Gerät,
RustDesk-ID, Mandant, Heartbeat, Aktionen inkl. Rückfrage) liegt mitten in der
Panel-Komponente.

**Soll:**

| Datei | Inhalt | Zielgröße |
| --- | --- | --- |
| `console/src/app/geraete/devices-row.tsx` | eine Tabellenzeile; Props: Gerät, passende Mandanten, gewählter Mandant, Rückfragezustand, `busy`, `canManage`, `mayUseDesk`, Callbacks für Zuordnung/Zustandswechsel/Rückfrage; `actionButtonId` zieht mit. | ≤ 220 Zeilen |
| `console/src/app/geraete/devices-batch-bar.tsx` | Sammelleiste: Zähler, Mandanten-Auswahl, Zonen-Hinweis, Freigeben-Knopf, Rückfrage, Ergebnisliste. | ≤ 160 Zeilen |
| `console/src/app/geraete/devices-panel.tsx` | Orchestrierung: Daten, Filter, Auswahlzustand, Meldungen, Export; rendert `DevicesRow` und `DevicesBatchBar`. | ≤ 290 Zeilen |

**Regeln:** keine Verhaltensänderung der Einzelwege; dieselben CSS-Klassen und
dieselben deutschen Wörter; die Zonen-/Zustandsregel bleibt in einer reinen
Funktion (`assignRule.ts`), nicht in der Zeile. Tests: bestehende E2E-Specs
(`07`, `08`, `13`) bleiben grün; neue Specs `14`/`15` decken Batch und Detail.

---

## 4. (B) Modular vorbereitete Erweiterungshaken (Wave 7+)

Wave 6 baut **keinen** dieser Haken. Es legt die Grenzen so, dass Wave 7 ohne
Umbau ansetzen kann. Jeder Haken nennt: Zweck, Auslöser, Vertrag, was Wave 6
dafür vorbereitet, was Wave 7 bauen muss, und die geplante Abnahme.

### 4.1 Benachrichtigung bei Offline und Adresswechsel (SMTP/Webhook)

**Zweck:** Die Kennzahlen zeigen die Fälle, gemeldet wird niemand. Ein
Zustellweg macht aus der passiven Liste eine Betriebsmeldung.

**Auslöser:** Ein CLI-Lauf (systemd-Timer/Cron), z. B. `notice scan`, kein
In-Process-Timer. Der Lauf liest Geräte und Kette, entscheidet je Gerät und
Fenster und übergibt an einen Sink.

**Entscheidung (rein, testbar):**

```text
noticeDue(device, lastSeenAt, now, settings) -> {
  kind: 'offline' | 'address_changed',
  window: '<start-of-window-ISO>',
  reason: 'silent' | 'offline' | 'address_changed'
} | null
```

Schwellen: `offline` nach > 2 Min. ohne Heartbeat, `silent` nach > 24 Std.
(dieselbe Regel wie `status.ts`); Adresswechsel über das bestehende
`observed.address_changed`-Flag. Die Schwellen sind Einstellungen des Laufs,
keine neue Spalte.

**Zustellweg (Port):**

```text
type NoticeSink = {
  send(notice: Notice, idempotencyKey: string): Promise<void>
}
```

Adapter: `smtp` und `webhook`, ausgewählt über `NOTICE_SINK=none|smtp|webhook`
(Standard `none`, Zero-Breakage). Zugangsdaten und Webhook-URL ausschließlich
aus Env/Secret-Store, **nie** in Ledger, UI oder Log.

**Idempotenz ohne neue Tabelle:** Der Ledger-Eintrag `ADMIN` / `device_notice`
trägt ein deterministisches `event`-Feld. Der vorhandene generierte
`ereignis`-Wert und der eindeutige Index `ledger_entry_ereignis_once` machen
den Eintrag zur Sperre. Ein Zustellversuch schreibt zuerst den **Anspruch**
(`stage: 'attempt'`) mit
`event = notice:<kind>:<device>:<window>:attempt:<n>`, dann den Sink; das
Ergebnis wird als zweiter Eintrag mit
`event = notice:<kind>:<device>:<window>:attempt:<n>:result` und
`stage: 'delivered' | 'failed'` festgehalten. Der Sink erhält über alle
Versuche hinweg **denselben** Idempotenzschlüssel
`notice:<kind>:<device>:<window>` und muss ihn deduplizieren (SMTP
`Message-ID`, Webhook-Header). Ein Lauf ohne Ergebnis oder mit `failed` startet
`n+1` (höchstens drei Versuche je Fenster). Damit gilt: **eine erfolgreiche
Meldung je Gerät und Fenster**, Versuche und Ergebnis stehen in der Kette,
und ein Absturz zwischen Anspruch und Ergebnis ist als Lücke sichtbar.

**Was Wave 6 vorbereitet:** Die Batch-Einträge nutzen bereits optionale
Payload-Felder; die Detailseite kann `device_notice` als eigenen Eintrag
anzeigen (Beschriftung in Wave 7). Keine Schemaänderung, keine Migration.

```mermaid
flowchart TD
  A["CLI: notice scan<br/>(systemd-Timer/Cron)"] --> B["Kandidaten lesen:<br/>offline/silent oder<br/>address_changed im Fenster"]
  B --> C{"Letzter Versuch im Fenster?"}
  C -- "delivered" --> C1["überspringen"]
  C -- "kein Versuch" --> D["Anspruch: ADMIN device_notice<br/>event=notice:art:gerät:fenster:attempt:n<br/>stage=attempt"]
  C -- "failed und n < 3" --> C2["n+1"]
  C -- "ohne Ergebnis und älter als X" --> C2
  C2 --> D
  D -- "event schon vorhanden" --> D1["als bereits gemeldet behandeln"]
  D -- "ok" --> E["Sink.send(nachricht,<br/>idempotencyKey=notice:art:gerät:fenster)"]
  E -- "ok" --> F["Ergebnis: ADMIN device_notice<br/>event=...:attempt:n:result<br/>stage=delivered"]
  E -- "Fehler" --> G["Ergebnis: ADMIN device_notice<br/>event=...:attempt:n:result<br/>stage=failed"]
  F --> H["fertig"]
  G --> I["nächster Lauf: n+1<br/>Sink dedupliziert denselben Schlüssel"]
  D1 --> H
  C1 --> H
```

**Geplante Abnahme (Wave 7):** Ein Adresswechsel erzeugt genau eine Meldung je
Gerät und Fenster, mit Ketteneintrag; ein zweiter Lauf im selben Fenster
erzeugt keine zweite Zustellung; ein Zustellfehler hinterlässt einen
`failed`-Eintrag und keine stille Erfolgsmeldung; die Meldung enthält keine
IP-Adresse und keinen Peer-Namen.

### 4.2 Selbstbedienung für die eigene Person (Passkeys/Sitzungen)

**Zweck:** Eigene Passkeys ansehen und einen zusätzlichen anlegen, eigene
Sitzungen beenden — ohne Admin/Reset. Das senkt Supportlast und ist
Sicherheits-UX.

**Route:** `/konto` (eigene Person), alle angemeldeten Rollen. Keine
Fremdperson, keine Rollenänderung, keine Passkey-Löschung in v1.

**Regeln:**

- Liste eigener Passkeys: Anlagezeit, letzte Nutzung, `device_type`,
  `backed_up`, `transports`, gekürzter Fingerabdruck. **Nie** `public_key`,
  **nie** vollständige `credential_id`, **nie** Counter-Details.
- Zusätzlichen Passkey anlegen: bestehender Registrierungsflow, unter der
  Personensperre (`lockPerson`), mit frischer WebAuthn-Bestätigung
  (`requireFresh`); Ledger `passkey_add` (vorhanden).
- Eigene Sitzungen: Liste mit Anlage, letzter Aktivität, User-Agent,
  „diese Sitzung“; Beenden einer eigenen Sitzung über `endSession`, Beenden
  aller anderen über `endEverySession` (die aktuelle bleibt). Ledger:
  `session_end` / `session_end_all` (neue Aktionsnamen, keine Migration).
- **Kein** Beenden fremder Sitzungen, **kein** Entziehen fremder Schlüssel.
- **Keine** Sackgasse: Die letzte Anmeldemöglichkeit wird nicht entzogen; da
  v1 keine Passkeys löscht, ist das strukturell ausgeschlossen.

**Was Wave 6 vorbereitet:** Die Detailseite und die Batch-Aktion ändern das
Rollenmodell nicht; die Personensperre bleibt der gemeinsame Punkt. Wave 7
ergänzt nur die Route und die Ledger-Beschriftungen.

```mermaid
flowchart TD
  A["/konto (eigene Person)"] --> B{"Sitzung gültig und<br/>Person aktiv?"}
  B -- "nein" --> B1["Weiterleitung /anmeldung"]
  B -- "ja" --> C["eigene Person, Passkeys,<br/>eigene Sitzungen lesen"]
  C --> D{"Aktion?"}
  D -- "Passkey anlegen" --> E{"WebAuthn-Bestätigung<br/>jünger als 5 Minuten?"}
  E -- "nein" --> E1["Passkey-Flow"]
  E1 --> E
  E -- "ja" --> F["Personensperre lockPerson,<br/>Schlüssel speichern,<br/>Ledger passkey_add"]
  D -- "eigene Sitzung beenden" --> G{"Sitzung gehört<br/>der eigenen Person?"}
  G -- "nein" --> G1["403/404<br/>kein Eintrag"]
  G -- "ja" --> H["endSession,<br/>Ledger session_end"]
  D -- "alle anderen beenden" --> I["endEverySession außer current,<br/>Ledger session_end_all"]
  F --> Z["Liste neu laden"]
  H --> Z
  I --> Z
```

**Geplante Abnahme (Wave 7):** Eine angemeldete Person sieht ihre Schlüssel
ohne Geheimnisse und beendet eine eigene Sitzung; ein Fremdzugriff auf eine
fremde Sitzung wird abgewiesen; die Rollenregeln der Admin-Wege bleiben
unberührt; kein Geheimnis verlässt den Server.

### 4.3 Geplanter Monatsnachweis je Mandant

**Zweck:** Der Geräte- und Sitzungs-Export existiert, muss aber geklickt werden.
Ein monatlicher Lauf je Mandant macht die Wartung abrechenbar.

**Auslöser:** CLI `report monthly --tenant <id> [--month YYYY-MM]`, per
systemd-Timer/Cron. Kein In-Process-Job.

**Ablauf:** Dieselben reinen Export-Bausteine wie `/api/admin/devices/export`
und `/api/admin/sessions/export` wiederverwenden (CSV/JSON, BOM, Formel-
Entschärfung). Dateien atomar schreiben (temporäre Datei + `rename`) in
`REPORT_DIR`; bei Schreibfehler keine Datei und kein Eintrag. Danach ein
`ADMIN`-Eintrag `tenant_report` mit Mandant, Zeitraum, Zählern, Dateinamen und
SHA-256 der Dateien — **keine** Inhalte, keine Adressen.

**Zustellung:** optional über den Sink aus 4.1, mit dem Datei-Hash als
Idempotenzschlüssel. Ohne Sink bleibt die Datei im Verzeichnis liegen.

```mermaid
flowchart TD
  A["CLI: report monthly<br/>--tenant id --month YYYY-MM"] --> B{"Mandant und<br/>Zeitraum gültig?"}
  B -- "nein" --> B1["Absage<br/>kein Eintrag"]
  B -- "ja" --> C["Geräte- und Sitzungsdaten lesen<br/>(dieselben Filter wie Export)"]
  C --> D["CSV/JSON rendern<br/>(BOM, Formel-Entschärfung)"]
  D --> E["atomar schreiben:<br/>tmp + rename in REPORT_DIR"]
  E -- "Schreibfehler" --> E1["Absage, tmp entfernen<br/>kein Eintrag"]
  E -- "ok" --> F["ADMIN tenant_report:<br/>Mandant, Zeitraum, Zähler,<br/>Dateiname, SHA-256"]
  F --> G{"Sink aktiv?"}
  G -- "nein" --> G1["fertig<br/>Datei liegt bereit"]
  G -- "ja" --> H["Sink.send mit Datei-Hash<br/>als Idempotenzschlüssel"]
```

**Was Wave 6 vorbereitet:** Die Export-Bausteine bleiben rein und
session-unabhängig; die Batch-/Detail-Arbeit ändert sie nicht. Wave 7 trennt
die Routen von den Renderern und ergänzt den CLI-Befehl.

**Geplante Abnahme (Wave 7):** Ein Lauf erzeugt beide Dateien je Mandant, der
Eintrag nennt Zeitraum, Zähler und Hash; ein zweiter Lauf im selben Monat
erzeugt keine zweite Zustellung; ein Schreibfehler hinterlässt keinen Eintrag.

### 4.4 Was Wave 6 für die Haken bewusst **nicht** tut

- keine Env-Variablen, keine SMTP-/Webhook-Konfiguration,
- keine neue Tabelle, keine Migration,
- keine Timer, keine Hintergrundjobs,
- keine neue Route `/konto`, kein neuer CLI-Befehl,
- keine Änderung an Rollen, Exportrechten oder Ketten-Semantik.

---

## 5. RBAC-Vertrag

| Aktion | owner | admin | technician | observer | auditor | Bedingung |
| --- | --- | --- | --- | --- | --- | --- |
| Sammel-Freigabe `assign_batch` | ✅ | ✅ | ❌ 403 | ❌ 403 | ❌ 403 | `requireFresh`: frische WebAuthn-Bestätigung ≤ 5 Min. |
| Einzelzuordnung / Sperren / Freigeben (bestehend) | ✅ | ✅ | ❌ | ❌ | ❌ | unverändert |
| Detailseite `/geraete/<id>` | ✅ lesen | ✅ lesen | ✅ lesen | ✅ lesen | ✅ lesen | keine Schreibknöpfe |
| Audit-Log lesen | ✅ | ✅ | ✅ | ✅ | ✅ | unverändert |
| Audit-Export | ✅ | ✅ | ❌ | ❌ | ✅ | unverändert (`mayExportAudit`) |
| Geräte-Export | ✅ | ✅ | ❌ | ❌ | ✅ | unverändert |
| Benachrichtigung konfigurieren (Wave 7) | ✅ | ✅ | ❌ | ❌ | ❌ | Env/Secret-Store, nicht UI |
| Selbstbedienung `/konto` (Wave 7) | eigene Person | eigene Person | eigene Person | eigene Person | eigene Person | Personensperre; keine Fremdperson |
| Monatsnachweis-CLI (Wave 7) | OS-Akteur | OS-Akteur | ❌ | ❌ | ❌ | CLI-Zugang, `--by` im Eintrag |

**Keine Ausweitung:** Wave 6 fügt keine Rolle hinzu und ändert keine
`keyrule`-Funktion. Die Detailseite ist für alle Rollen lesbar, weil die
zugrunde liegenden Daten (`/geraete`, `/audit`, `/sitzungen`) für dieselben
Rollen bereits lesbar sind. Die Sammel-Aktion ist strenger als die Einzel-
zuordnung nur in der Menge, nicht in der Rolle.

---

## 6. Threat-Model (Wave 6)

| Nr. | Bedrohung | Wirkung ohne Schutz | Schutz / Nachweis |
| --- | --- | --- | --- |
| T1 | Fremdzone im Batch (Kunde → intern oder umgekehrt) | Gerät eines Kunden landet beim internen Mandanten und wird später falsch angezeigt | Server prüft je Gerät `(tenant.kind === 'internal') === (zone === 'intern')`; abgewiesen ohne Eintrag; DB-Test AT-W6-4. |
| T2 | Doppelte Zustellung / doppeltes Freigeben durch Wiederholung | zwei Einträge, ein Gerät zweimal „freigegeben“ | Entdopplung der IDs; `updateMany` bedingt auf `state='pending'`; zweiter Versuch wird `conflict`; AT-W6-7/8. |
| T3 | Rollen- oder Step-Up-Umgehung | Techniker/geknackte Sitzung schreibt Geräte | `requireFresh` auf der Route; `signedIn` liest Personenzustand; 403 ohne Eintrag; AT-W6-1/2. |
| T4 | IDOR über `/geraete/<id>` | fremde Geräte lesen | Alle angemeldeten Rollen lesen ohnehin alle Geräte (bestehendes Modell); die Seite fügt **keine** Schreibfläche hinzu; unbekannte/ungültige IDs 404; AT-W6-13. |
| T5 | Verwechslung zweier Geräte mit gleicher RustDesk-ID | Detailseite zeigt fremde Sitzungen/Einträge | Exakte Nachfilterung auf `device.id`/`device_uuid` bzw. `reported.id`/`reported.uuid`; DB-Test AT-W6-15/16. |
| T6 | Ledger-Flut / Lock-Blockade durch großen Batch | Kette für andere Schreiber blockiert | `BATCH_MAX = 100`; je Eintrag eigene kurze Transaktion; Abbruch bei Kettenfehler; Mess-AT-W6-22. |
| T7 | Teilfehler wird als Erfolg gemeldet | Bediener glaubt, alle Geräte seien frei | Antwort führt `results[]` mit Status je Gerät; UI nennt Zähler und Gründe; abgewiesene bleiben ausgewählt; AT-W6-11. |
| T8 | Personensperre während des Laufs | gesperrter Akteur schreibt weiter | `signedIn` prüft bei jeder Anfrage; bereits geschriebene Einträge bleiben und nennen den Akteur; Restfenster dokumentiert (§3.1.5); AT-W6-2/8. |
| T9 | Klartext-IP/Token/Peer-Name im Ledger oder auf der Seite | Zero-Leak-Verstoß, DSGVO-Risiko | Payload-Vertrag §3.1.4; Detailseite rendert nur erlaubte Felder; DOM-Scan AT-W6-17. |
| T10 | Beschädigte Kette wird weiter beschrieben | Beweiskraft der Kette leidet | `appendLedger` prüft Integrität/Anker; Batch bricht bei Kettenfehler ab; Detailseite zeigt Warnung statt leerer Liste; AT-W6-9/18. |
| T11 | XSS über Geräte-/Mandantennamen | Skript im Browser eines Admins | React escapt Texte; Payload-JSON in `<pre>`; kein `dangerouslySetInnerHTML`; bestehende CSP; AT-W6-17. |
| T12 | CSV-Formelinjektion im Monatsnachweis (Wave 7) | Excel führt Formeln aus | vorhandene `lib/csv.ts`-Entschärfung wiederverwenden; Haken-Abnahme Wave 7. |

---

## 7. Zero-Leak-Vertrag

**Erlaubte Felder im Ledger-Payload (Wave 6):** Geräte-UUID, RustDesk-ID
(Ziffern), Geräte-UUID des Clients (Base64-Alphabet), Zone, Zustand,
Mandanten-UUID/Name/Art, vorheriger Zustand/Mandant, Akteursname/-rolle,
Batch-UUID, Index/Größe, Zeitstempel, Adress-Tag (16 Zeichen, nicht
umkehrbar), `address_changed` (bool), Grundcodes.

**Verboten:** Klartext-IP, Peer-Name, Dateiname, Dateipfad, Token, Cookie,
E-Mail-Adresse, öffentlicher Schlüssel, vollständige Credential-ID,
Webhook-URL, SMTP-Zugang.

**Seite:** Die Detailseite rendert nur die erlaubten Felder. Das
Payload-JSON in `<pre>` ist React-escapt. Es gibt kein `dangerouslySetInnerHTML`.
Adresswechsel wird als Flag/Pille gezeigt, nie als Adresse.

**Logs:** Batch-Läufe loggen Batch-ID, Zähler und Grundcodes, keine Geräte-
oder Personendaten. Fehlertexte nennen den Grundcode, nicht den Payload.

**Dokumente/Beispiele:** Testadressen nur aus `203.0.113.0/24`, Hostnamen nur
`.test`, keine absoluten lokalen Pfade, keine echten Infrastruktur-Hostnamen.

**Gates dieser Stage:**

1. `node scripts/zero-leak-check.mjs` → `PASSED`, 0 Befunde.
2. `git diff --name-only origin/main..HEAD` → ausschließlich `docs/`
   (und optional `ROADMAP.md`).
3. Kein `prisma/migrations/`-Eintrag, keine `package.json`-Änderung, kein
   `console/src/`-Eintrag in dieser Stage.

---

## 8. Abnahmetests (AT-W6)

Die vollständige, falsifizierbare Liste steht in `docs/ACCEPTANCE_TESTS.md`,
**Teil I**. Hier die Gruppen und der Zweck; die Nummern sind dort verbindlich.

| Gruppe | Tests | Zweck |
| --- | --- | --- |
| Sammel-Freigabe | AT-W6-1 .. AT-W6-12 | Rollen, Step-Up, Happy Path, Fremdzone, Zustand, unbekannt/ungültig, Entdopplung, Wettlauf, Kettenabbruch, Payload, UI/Teilergebnis, Leerzustände/Tastatur/Viewports |
| Detailseite | AT-W6-13 .. AT-W6-19 | Route/404/Rollen, Fakten, exakte Ledger-Einträge, exakte Sitzungen, Zero-Leak-DOM, Links/Lesefehler, Visual/A11y |
| Hygiene/Regression | AT-W6-20 .. AT-W6-24 | Dateigrößen, Suiten, Zero-Leak/Diff, Performance, Einzelwege/Export unverändert |

**Falsifikations-Pflicht:** Jeder AT nennt in Teil I die Bedingung, die man
entfernen muss, damit der Test scheitert (z. B. „ohne Zonen-Prüfung scheitert
AT-W6-4, weil das interne Gerät freigegeben wird“). In dieser Zero-Code-Stage
wurden **keine** Tests ausgeführt; die Falsifikation ist Teil der Wave-6-
Umsetzung und dort je Test einzeln nachzuweisen.

**Visual-Proof-Viewports:** `1440x900`, `1280x800`, `390x844`; Proof-Ordner
`docs/qa_visual_proof/wave6_geraete_sammel/` und
`docs/qa_visual_proof/wave6_geraete_detail/`. Jede Aufnahme wird mit den
bestehenden Layout-Assertions (`assertCleanLayout`) geprüft: kein horizontaler
Überlauf, keine Überlappung, keine abgeschnittenen Wörter.

---

## 9. Umsetzungsplan (Wave 6, **nicht** diese Stage)

Die Reihenfolge ist so gewählt, dass jede Stufe einzeln grün und falsifizierbar
ist.

| Stufe | Dateien (relativ zu `console/`) | Inhalt | Nachweis |
| --- | --- | --- | --- |
| 1 | `src/features/devices/assignRule.ts` (neu), `src/features/admin/devices.ts` | reine Regel `assignVerdict(device, tenant)`; Einzelweg darauf umstellen | Unit + bestehende DB-Tests grün |
| 2 | `src/features/admin/devices.ts`, `src/app/api/admin/devices/route.ts` | `assignDeviceBatch`, Aktion `assign_batch`, Antwortvertrag | neue DB-Tests AT-W6-1..10 |
| 3 | `src/app/geraete/devices-row.tsx` (neu), `src/app/geraete/devices-batch-bar.tsx` (neu), `src/app/geraete/devices-panel.tsx` | Zeilen-Split, Auswahl, Sammelleiste, Rückfrage, Ergebnis | E2E AT-W6-11/12, Zeilen ≤ 290 |
| 4 | `src/features/devices/sessions.ts` | Filter `deviceUuid` (exakte SQL-Bedingung) | DB-Test AT-W6-16 |
| 5 | `src/features/devices/detail.ts` (neu), `src/app/geraete/[id]/page.tsx` (neu) | Lesefunktion, exakte Nachfilterung, Seite | DB/Unit AT-W6-13..18 |
| 6 | `e2e/14-geraete-sammel.spec.ts`, `e2e/15-geraete-detail.spec.ts`, `e2e/proof.ts` | E2E, Proof-Ordner, Viewports | E2E + visuelle Abnahme |
| 7 | Gates | `tsc`, `eslint`, Unit, DB, E2E, Build, Zero-Leak, Diff-Scope | Protokoll |

**Nicht angefasst:** `prisma/`, `package.json`, `scripts/`, die Ketten-
Semantik, die Sicht `verbindung`, die Export-Routen und die Rollenregeln.

---

## 10. Plan-Reflexion (4 Linsen)

### 10.1 Experten-Linse

- **Einfacherer Weg für den Batch?** Ja, denkbar wäre, den Einzel-POST n-mal aus
  dem Browser zu senden. Verworfen: n Step-Up-Fenster, n Fehlerzustände, kein
  Batch-Bezug im Ledger und keine gemeinsame Zähler-/Ergebnisanzeige. Der
  serverseitige Batch ist der kleinere Gesamtaufwand.
- **Neuer Aktionsname?** Nein. `device_assign` bleibt; `batch` ist ein
  optionales Payload-Feld. Damit bleiben Audit-Filter, Beschriftung und
  Ketten-Semantik unverändert.
- **Neue Tabelle für die Detailseite?** Nein. Kette + View tragen die Daten;
  eine materialisierte Detailtabelle wäre ein zweiter Wahrheitsstand.
- **Overengineering?** Keine Gerätegruppen, keine Strategien, keine
  Remote-Kommandos. Der Benchmark zeigt sie, das Lastenheft braucht sie nicht.
- **Konventionstreue?** `handle`, `Refused`, `textField`, `requireFresh`,
  `appendLedger`, `queryAuditLedger`, `listSessions`, `AuditEntryList` und die
  deutschen Wörter werden wiederverwendet.

**Ergebnis:** Keine Vereinfachung gefunden, die den Nachweis schwächt; die
Regel-Extraktion `assignRule.ts` ist die eine echte Vereinfachung (eine Quelle
für Einzel- und Sammelweg).

### 10.2 Blind-Spot-Scan

| Kategorie | Status | Hinweis |
| --- | --- | --- |
| Error paths | ✅ | Kettenfehler bricht ab; Teilfehler je Gerät; Lesefehler zeigt Warnung; 404 für unbekannt/ungültig. |
| Testing | ✅ | Unit/DB/E2E getrennt; Wettlauf mit zwei Verbindungen; exakte-ID-Test; Falsifikation je AT. |
| Security | ✅ | `requireFresh`, Zonen-Regel je Gerät, keine neue Schreibfläche, keine IPs/Token. |
| Performance | ⚠️ | 100 Appends je Batch, je mit globalem Lock und Ankerprüfung; Mess-AT-W6-22; bei > 2 s auf 50 senken oder Batch-Append planen. |
| Dependencies | ✅ | Keine neue Abhängigkeit; keine Migration. |
| State | ✅ | Nur Payload-Felder; alte Einträge bleiben gültig; keine Datenlöschung. |
| Concurrency | ⚠️ | Bedingtes Update schließt Doppel-Freigabe; Personensperre bleibt Restfenster (bewusst). |
| Operational | ✅ | Kein Deploy in dieser Stage; Batch-ID in Logs; kein Timer. |

**Übernommen:** Performance-Messung als eigener AT; Personensperren-Restfenster
explizit dokumentiert.

### 10.3 3D-Blick

- **[near]** `devices-row.tsx` und `devices-batch-bar.tsx` halten die 300er-
  Marke; die Zonen-/Zustandsregel liegt in einer reinen Funktion, nicht in der
  Zeile. Die Detailseite bekommt eine Lesefunktion, keine Datenbanklogik im
  JSX.
- **[middle]** Die Grenze `features/admin` (Schreiben) / `features/devices`
  (Lesen) / `app/geraete` (Darstellung) bleibt. Die Detailseite liest über
  `features/devices/detail.ts`, nicht direkt in der Page. Kein Zyklus: `admin`
  darf `assignRule` aus `devices` nutzen; `devices` importiert nicht aus
  `admin`.
- **[far]** Der Batch senkt den Rollout-Aufwand (50 Geräte statt 50 Klicks);
  die Detailseite ist das Übergabe-/Nachweisblatt; die Haken machen Wartung
  abrechenbar und proaktiv. Kein Schema-Debt: die Kette wächst mit Sitzungen,
  nicht mit Heartbeats.

### 10.4 Advocatus Diaboli

1. **„100 Appends sind zu langsam und blockieren die Kette.“**
   *Gegenmittel:* Cap 100, Mess-AT, per-Gerät-Transaktion; bei Bedarf Cap 50
   oder ein eigener Batch-Append in Wave 7. Kein stilles Timeout: die Antwort
   nennt je Gerät ein Ergebnis.
2. **„Die Detailseite zeigt Einträge eines anderen Geräts mit gleicher
   RustDesk-ID.“**
   *Gegenmittel:* exakte Nachfilterung und ein DB-Test mit zwei UUIDs an einer
   ID. Ohne diesen Test gilt die Seite als nicht abgenommen.
3. **„Teilerfolg verwirrt: der Bediener hält 3 von 5 für ‚alle‘.“**
   *Gegenmittel:* Zähler, Eintragsnummern und Gründe je Gerät; abgewiesene
   bleiben ausgewählt; die Meldung ist nicht grün, wenn `refused > 0`.
4. **„Die Haken werden später überbaut, weil die Grenzen nicht dokumentiert
   sind.“**
   *Gegenmittel:* Ports/Verträge und Abnahmekriterien stehen hier; Wave 6 baut
   keine Env/Timer/Tabellen, die später zurückgebaut werden müssten.

### 10.5 Was die Reflexion geändert hat

- **Übernommen:** exakte Identitätsfilterung, Kettenabbruch statt Weiterprobieren,
  Cap + Mess-AT, gemeinsame `assignRule`, Split in Zeile + Sammelleiste,
  Performance- und DOM-Zero-Leak-Tests.
- **Bewusst akzeptiert:** Eintrag-vor-Update ist nicht atomar (bestehende
  Regel); Personensperren-Restfenster; Teilstring-Auditfilter bleibt, bis eine
  Messung eine Änderung rechtfertigt.
- **Geändert gegenüber der Wave-5-Discovery:** „Heartbeat-Verlauf“ entfällt aus
  dem Detailumfang (die Kette trägt ihn nicht); `devices-row.tsx` ist eine neue
  Datei, kein Bestand; `ROADMAP.md` bleibt unverändert (kein Mehrwert für die
  hohen Phasen).

---

## 11. Nicht-Ziele und Handover

**Wave 6 ist nicht:** ein Deploy, ein Tag, ein Merge nach `main`, eine
Migration, eine neue Tabelle, ein neues Feld, eine Änderung an der
Ketten-Semantik, eine Aufweichung der Personensperre, ein Remote-Kommando,
eine Patch-/Softwareverteilung, eine Benachrichtigungszustellung, eine
Selbstbedienungsroute oder ein Monatslauf.

**Handover an die Wave-6-Umsetzung:** Dieser Blueprint ist die Vorgabe. Die
Umsetzung beginnt mit Stufe 1 (`assignRule.ts`) und endet mit den Gates aus §9.
Die Abnahmeliste steht in `docs/ACCEPTANCE_TESTS.md`, Teil I; jede Zeile nennt
Nachweis und Falsifikation. Die Haken aus §4 sind ausdrücklich Wave 7+ und
nicht Teil der Wave-6-Abnahme.

**Diese Stage hat:** nur Dokumente geändert, keine Tests ausgeführt, keinen
Code angefasst, nichts deployed, nichts getaggt. Der Nachweis dieser Stage ist
der Zero-Leak-Lauf und der Diff-Scope.
