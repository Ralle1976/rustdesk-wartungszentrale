# Wave 6 — Blueprint: Sammel-Freigabe, Geräte-Detailseite und Erweiterungshaken

Fleet-Job `job-mxgtkeft-a9de55`, Branch `fleet/job-mxgtkeft-a9de55`,
Basis `main` @ `6bfc3e8`, Stand 2026-12-10.
**Stage-2-Nachschärfung** (Fleet-Job `job-mxgu0a59-4f34d9`, 2026-12-10): Nach dem
blinden Gegen-Audit sind §1, §3, §4, §5, §6, §7, §8, §9, §10 und §11 überarbeitet; neu ist §12. Befunde,
Belege und Urteil stehen in `docs/wave-6-egm-veto.md`; §12 führt jedes Veto auf die
geänderte Stelle. Ein zweiter blinder Angriff traf die Nachschärfung selbst; seine
berechtigten Punkte (V-32 bis V-38, V-40 bis V-43) sind hier eingearbeitet, sein
widerlegter Punkt (V-39) ist belegt. Ein dritter Angriff traf die darauf folgende
Fassung aus zwei Richtungen (Gegenmodell auf der Abnahmeliste, ein Reviewer ohne
Vorwissen auf beiden Dokumenten) und verwarf sie: Seine berechtigten Punkte
(V-47 bis V-67; der Kern von V-47 ist am Code widerlegt, seine Schärfung der
Tests ist übernommen) sind eingearbeitet. Eigene Funde beim Gegenlesen sind
V-45, V-46, V-68 bis V-78 und die Namensklärung der vier Kennungen (§3.2.1:
„Geräte-UUID“ ist am Code die Kennung des Clients, nicht `device.id`). §10.6
nennt die Grenzen dieser Fassung. Dieser
Text ist allein gültig; der eingereichte Stand ist `main` @ `ab88560`.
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
| Batch | Eine Anfrage mit 1..`BATCH_MAX` Konsole-IDs und genau einem Mandanten. |
| Konsole-ID | `device.id`: UUID der Gerätezeile, steht in der URL der Detailseite. |
| Geräte-UUID | `device.device_uuid`: die Kennung, die der Client meldet; gleichnamige Spalte des Geräte-Exports. |
| Versuch | Ein `device_assign`-Eintrag, der entsteht, bevor feststeht, ob das Update die Gerätezeile trifft. |
| Wirksam | Ein Zuordnungseintrag, dessen Mandant an der Gerätezeile steht und der dafür der einzige Kandidat ist (Regel in §3.1.4). |

---

## 1. Ist-Check (`main` @ `ab88560`; Code gegenüber `6bfc3e8` unverändert)

### 1.1 Was die bestehende Architektur heute trägt

Der Ist-Check ist bewusst gegen den Code geführt, nicht gegen ältere Berichte.

| Baustein | Ist-Stand | Trägt für Wave 6? |
| --- | --- | --- |
| Geräteliste | `console/src/app/geraete/devices-panel.tsx` (443 Zeilen): Filter, KPI, Einzelzuordnung, Sperren/Freigeben, Exportknöpfe. | Ja, aber über der 300er-Marke; Zeilenblock muss ausziehen. |
| Einzelzuordnung | `assignDeviceTenant` in `console/src/features/admin/devices.ts:119`: UUID-Prüfung, Gerät/Mandant laden, `pending`-Regel, Zonen-Regel, `appendLedger` (Zeilen 150–164) und danach ein **unbedingtes** `update` (Zeilen 166–169). Bedingt ist nur der CLI-Weg (`devices/admin.ts:112`). | **Nein, nicht unverändert.** Zwei Bediener am selben wartenden Gerät schreiben beide einen Eintrag; wer zuletzt aktualisiert, überschreibt den anderen still. Das Update wird bedingt (§3.1.3). |
| Sperren/Freigeben | `updateDeviceState` (`admin/devices.ts:174`): Eintrag, danach unbedingtes `update` (Zeilen 210–213); der CLI-Weg ist bedingt (`devices/admin.ts:163`). | Wird aus demselben Grund bedingt (§3.1.3). |
| API-Route | `console/src/app/api/admin/devices/route.ts`: `GET` lesend, `POST` mit `requireFresh` (Rolle + frische WebAuthn-Bestätigung), Aktionen `assign`, `set_state`, `create_tenant`. | Ja; neue Aktion `assign_batch` fügt sich ein. |
| CLI-Zuordnung | `console/src/features/devices/admin.ts:78` `assignDevice` mit denselben Regeln (Zustand, Zonen, Eindeutigkeit über UUID-Anfang). | Ja, bleibt Einzelweg; kein Batch in der CLI. |
| Ledger-Append | `console/src/features/ledger/ledger.ts`: je Eintrag **eine** Transaktion mit globalem Advisory-Lock, Ankervergleich und Lückenprüfung (Zeilenzahl gegen Nummer des letzten Eintrags, `refuseDamagedChain`, Zeilen 110–112). Die Hashes aller Einträge prüft nur `verifyLedger` (Zeilen 61–66). `readHead` zählt die ganze Kette (Zeile 54) und läuft **zweimal** je Eintrag (Zeilen 169 und 152). `LedgerKind` ist `SESSION` oder `ADMIN`. | Ja; Batch schreibt je Gerät einen eigenen `ADMIN`-Eintrag. Der Aufwand je Eintrag wächst mit der Kettenlänge; deshalb binden AT-W6-22/34 die Kettenlänge. |
| Ledger-Payloads | `device_assign` trägt `device {id, rustdesk_id, device_uuid, zone}`, `tenant {id, name, kind}`, `previous_state`, `previous_tenant_id` und fünf Akteursfelder `by`, `by_id`, `by_role`, `os_user`, `verified_at` (`persons/entry.ts:28–34`). | Ja; Batch-Metadaten sind zusätzliche Felder, kein Schema. |
| Audit-Lesen | `queryAuditLedger` in `console/src/features/audit/service.ts:163`; Gerätefilter (Zeilen 138–141) ist eine **Teilstring-Suche** über `device.rustdesk_id`, `device.id`, `rustdesk_id`, `reported.id`. Die Abfrage begrenzt in SQL (höchstens 500, Zeile 181) und liest und zählt über die ganze Kette (Zeilen 175–186). | Für die Audit-Seite ja. Für die Detailseite **nein**: Sie braucht einen eigenen exakten Leser (§3.2.2). |
| Sitzungssicht | `listSessions` in `console/src/features/devices/sessions.ts:148`; Filter heute nur `rustdeskId`, `zone`, Zeitraum. Quelle ist die View `verbindung`. | Ja; exakter Gerätefilter (UUID) fehlt. |
| Sitzungsberichte | `endpoints.ts` schreibt `SESSION`-Einträge nur für **aktive** Geräte (Zeile 108); Payload `type`, `event`, `reported {id, uuid, conn_id, …}`, `observed {zone, device_state, received_at, address_tag, address_changed}` (Zeilen 112–114). Einen Schlüssel `device` tragen diese Einträge nicht. Heartbeats hängen nichts an, auch nicht bei einem Adresswechsel. | Ja, mit der engen Bedeutung des Adresswechsels (§3.2.5). Ob ein Heartbeat einen Wechsel selbst in die Kette schreibt, entscheidet E6; der Vertrag dafür steht in §3.2.6. |
| Adresswechsel-Kennzahl | `listAdminDevices` (`admin/devices.ts:68–72`) liest bei `art = 'SESSION'` das Feld `nutzlast->'device'->>'id'`. Das ist dort immer leer: Die Kennzahl „Adresse geändert“, das Listenzeichen und die CSV-Spalte (`deviceExport.ts:23`) bleiben ohne Befund. Der einzige Test legt eine Payload an, die der Meldebau nie erzeugt (`deviceExport.db.test.ts:170–174`). | **Nein.** In Wave 6 beheben und über den echten Meldebau belegen (§9 Stufe 0, AT-W6-30; Heartbeat je nach E6: AT-W6-35). |
| Mandantennamen | `tenant.name` ist nicht eindeutig (`prisma/schema.prisma:20`); `createCustomerTenant` (`admin/devices.ts:218`) prüft die Eindeutigkeit nicht; der CLI-Weg weist mehrdeutige Namen ab (`devices/admin.ts:20`). | Ja; Auswahl und Rückfrage benennen den Mandanten eindeutig (§3.1.6). |
| Rücknahme einer Zuordnung | Es gibt keinen Weg zurück nach `pending` (einzige Quelle `devices/store.ts:75`) und keinen Mandantenwechsel aktiver Geräte. | Nein. Eine Fehlzuordnung ist nicht zurücknehmbar; ein Batch vergrößert ihren Wirkungskreis (§3.1.5). |
| Selbstbedienung | `requireFresh` verlangt `owner`/`admin` (`auth/guard.ts:28`); `endEverySession` beendet auch die aktuelle Sitzung (`auth/sessions.ts:107`); `endSession` kennt keinen Eigentümer (`:102`); `registerKey` braucht eine Einladung (`persons/register.ts:48–52`). | Haken B2 braucht dafür eigene Wege (§4.2). |
| Personen-/Rollenmodell | `keyrule.ts`: `mayChange` = owner/admin; `isReadOnlyRole` = observer/auditor; `mayExportAudit` = owner/admin/auditor. `signedIn` liest Person und Zustand bei **jeder** Anfrage (`sessions.ts:71`). | Ja; Batch erbt `requireFresh`, Detailseite bleibt Leseansicht. |
| Geräte-/Mandantenschema | `prisma/schema.prisma`: `device` und `tenant`; keine Detailtabelle, keine Benachrichtigungstabelle. | Ja; keine neue Tabelle nötig. |
| Status-/Zonenlogik | `status.ts`: online ≤ 2 Min., offline ≤ 24 Std., silent > 24 Std.; `zones.ts`: `kunden`/`intern`. | Ja; Kennzahlen und Detailseite lesen dieselbe Regel. |
| Audit-Beschriftung | `console/src/app/audit/auditLabels.ts:19`: `device_assign` = „Gerät zugeordnet“; dazu `device_enable`, `device_disable`, `device_export`. Die Zeile kennt heute nur den Eintrag, nicht seine Wirkung. | Ja; der Aktionsname bleibt. Dazu kommen die Zusatzzeilen „Sammelzuordnung“ und „Wirksamkeit“ (§3.1.4). |
| Step-Up im Client | `console/src/features/admin/clientAction.ts`: erkennt `confirmation_required`, startet den Passkey-Flow und wiederholt **einmal, aber nur nach einem gelungenen Flow**; ein abgebrochener oder misslungener Flow wirft, bevor die zweite Anfrage entsteht (Zeilen 20–28). | Ja; Batch-Knopf nutzt denselben Weg (§3.1.6). |
| E2E-/Proof-Gerüst | `console/e2e/proof.ts`: Viewports 1440×900, 1280×800, 390×844; Layout-Assertions; Proof-Ordner unter `docs/qa_visual_proof/`. | Ja; zwei neue Proof-Ordner für Wave 6. |

### 1.2 Was die Architektur **nicht** trägt (ehrliche Korrekturen)

1. **`devices-row.tsx` existiert am Basisstand nicht.** Die Wave-5-Discovery
   (§9 Punkt 6) fordert den Split erst; `devices-panel.tsx` hält den Zeilenblock
   heute selbst. Wave 6 legt die Datei neu an, sie ist kein Bestand.
2. **Einen Heartbeat-Verlauf gibt es im Ledger nicht.** Heartbeats rufen
   `ensureDevice`/`touch` auf und aktualisieren `last_seen_at`/`client_version`;
   sie appendieren **nichts**. Die Detailseite darf deshalb keinen
   „Heartbeat-Verlauf“ versprechen. Sie zeigt: Erstkontakt, letzten Heartbeat,
   Sitzungsliste, den Zeitpunkt des letzten Adresswechsels und
   Verwaltungs-Einträge. Den Wortlaut von Sitzungsmeldungen zeigt sie nicht
   (§3.2.5).
3. **Kein Batch:** Es gibt weder Auswahl-UI noch eine Aktion mit mehreren
   Geräten. Jede Zuordnung ist ein eigener POST.
4. **Keine Geräte-Detailroute:** `/geraete` ist eine Liste; ein dynamisches
   Segment `[id]` existiert nicht. Die RustDesk-ID verlinkt heute auf
   `/sitzungen?device=…`; von der Liste führt kein Weg auf eine Detailseite.
   Wave 6 macht den Hostnamen jeder Zeile zum Einstieg (§3.2.1).
5. **Der Audit-Gerätefilter ist Teilstring, nicht Identität, und er begrenzt vor
   dem Filtern.** Zwei Geräte mit derselben RustDesk-ID, aber unterschiedlicher
   UUID (der Store lässt das zu) träfen beide. Außerdem begrenzt die Abfrage in
   SQL auf höchstens 500 Einträge: Bei einem vielgenutzten Gerät bestünde das
   Fenster aus nichts als Sitzungsmeldungen, und der Verwaltungsverlauf wäre
   leer. Die Detailseite braucht deshalb einen eigenen Leser mit exakten
   Bedingungen in SQL (§3.2.2).
6. **Die Sitzungssicht filtert nicht nach UUID.** `listSessions` kennt nur
   `rustdeskId` und `zone`. Für die Detailseite wird der Filter um `deviceUuid`
   erweitert (Code in Wave 6, keine Migration).
7. **Kein Zustellweg:** Es gibt kein SMTP, keinen Webhook, keinen Timer und
   keine Outbox. Wave 7 braucht einen Zustellweg; Wave 6 legt nur den Vertrag.
8. **Keine Selbstbedienung:** Eigene Passkeys/Sitzungen sieht und beendet man
   heute nur über Admin-/Reset-Wege.
9. **Kein Monatslauf:** Beide Exporte existieren, werden aber nur auf Klick
   erzeugt; ein geplanter Lauf je Mandant fehlt.
10. **Mandantennamen sind nicht eindeutig.** Zwei Mandanten dürfen gleich heißen;
    eine Rückfrage, die nur den Namen nennt, benennt niemanden.
11. **Eine Zuordnung lässt sich nicht zurücknehmen.** Weder Oberfläche noch CLI
    führen ein Gerät zurück nach `pending` oder in einen anderen Mandanten.
12. **Die Adresswechsel-Kennzahl ist leer, und der Test sagt es nicht.** Die
    Abfrage liest ein Feld, das Sitzungsmeldungen nicht tragen (§1.1). Der
    einzige Test legt von Hand eine Payload an, die das Produkt nie schreibt,
    und ist grün; kein Abnahmetest deckt die Spalte über den echten Meldebau.
13. **Ein Heartbeat meldet einen Adresswechsel nur an die Gerätezeile.** `touch`
    (`devices/store.ts:97–113`) speichert das neue Tag und gibt es zurück;
    anhängen tut das nur eine Sitzungsmeldung (`endpoints.ts:135`). Sieht ein
    Heartbeat den Wechsel zuerst, bleibt er ohne Eintrag.
14. **Kein Budget und keine Ratenbegrenzung** auf den Admin-Routen. Innerhalb des
    fünfminütigen Step-Up-Fensters sind beliebig viele Anfragen möglich.

### 1.3 Kernfrage: Trägt die Ledger-/Device-Architektur Wave 6 ohne Schema-Bruch?

**Ja — ohne Schema-Bruch, mit einer Bedingung und mit drei Haken, die eigenen
Code brauchen.** Die Begründung ist an konkrete Mechanismen gebunden:

- **Sammel-Freigabe:** nutzt den vorhandenen `ADMIN`-Eintrag `device_assign`,
  ergänzt nur Payload-Felder (`batch {id, index, size}`). Kein neuer
  `LedgerKind`, keine Spalte, keine Migration.
- **Detailseite:** liest `device` + `tenant` (vorhanden), `ledger_entry`
  (vorhanden) und die View `verbindung` (vorhanden). Keine neue Tabelle.
- **Benachrichtigung (Haken):** kann den vorhandenen generierten
  `ereignis`-Wert (`nutzlast->>'event'`, Migration `20261125135000_audit_once`)
  und den eindeutigen Index `ledger_entry_ereignis_once` als Sperre nutzen. Der
  Index gilt für jede Zeile mit `event`, also auch für `ADMIN`-Einträge; heute
  trägt kein `ADMIN`-Eintrag ein `event`. Keine neue Tabelle, keine Migration.
- **Selbstbedienung (Haken):** Tabellen `passkey`, `console_session` und die
  Personensperre sind vorhanden. **Neu bauen** muss Wave 7 einen eigenen Guard
  (Sitzung und frische Bestätigung, ohne Rollenregel), ein Beenden der *anderen*
  Sitzungen und einen Passkey-Weg ohne Einladung (§4.2).
- **Monatsnachweis (Haken):** Tabellen und CLI sind vorhanden. **Neu bauen** muss
  Wave 7 einen exakten Mandantenfilter für beide Exporte; Sitzungen haben heute
  keinen Mandantenbezug (§4.3).

**Grenzen der Aussage:**

- „Keine Migration“ gilt, solange die Messung AT-W6-34 die Zeitgrenzen hält.
  Die Lesewege der Detailseite und der Batch-Filter werten Payload-Felder aus,
  für die kein Index besteht. Hält die Detailseite die Grenze nicht, endet der
  Plan mit einer **Entscheidung des Eigentümers** (Index-Migration oder
  langsamere Seite), nicht mit einem stillen Durchrutschen (E1 im Veto-Dokument).
- Die Behebung des Adresswechsel-Fehlers (§1.1) braucht kein Schema. Sagt der
  Eigentümer E6 ja, bringt der Heartbeat den Wechsel als `SESSION`-Eintrag in
  die Kette. Das Wachstum ist gedeckelt — höchstens ein Eintrag je Gerät und
  Stunde, nur aktive Geräte (§9 Stufe 0 (b)) — und gehört zur Messung
  AT-W6-22/34.
- Die drei Haken brauchen keinen Schema-Bruch, aber eigenen Code: „vorhanden“
  gilt für ihre Tabellen, nicht für ihre Wege.
- Wave 7 kann für eine echte Outbox (Zustellversuche, Wiederholungen)
  freiwillig eine Tabelle ergänzen, muss es aber nicht.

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
| Körper → `400` | Der Körper ist kein Objekt; `deviceIds` fehlt, ist leer oder keine Liste; das Feld hat **vor** der Entdopplung mehr als `BATCH_MAX = 100` Einträge; oder `tenantId` hat nicht die UUID-Form. Alles ohne Eintrag. |
| Eintrag → `invalid` | Ein Eintrag von `deviceIds`, der kein Text in UUID-Form ist, bekommt das Ergebnis `invalid`; die übrigen Einträge laufen weiter. Für dieses Gerät entsteht kein Eintrag. |
| Mandant | Muss existieren; unbekannt → `404` ohne Eintrag. |
| Entdopplung | Zuerst wird **jeder** Eintrag von `deviceIds` auf UUID-Form geprüft (`UUID_RE` in `admin/devices.ts:10` gilt für jede Schreibweise). Ein Eintrag ohne diese Form — auch einer, der keine Zeichenkette ist — wird an seiner Position das Ergebnis `invalid` und nimmt an der Entdopplung nicht teil. Die übrigen Einträge werden in Kleinbuchstaben gesetzt, dann werden Wiederholungen entfernt; die erste Position bleibt. Die Datenbank erhält die klein geschriebene ID. |
| Reihenfolge | Verarbeitung in der Reihenfolge der Anfrage; die Antwort führt die Ergebnisse in derselben Reihenfolge — je Nennung ohne UUID-Form und je eindeutiger ID ein Ergebnis, Wiederholungen entfallen. |
| Antwort | `200` auch bei Teilfehlern; `batchId`, `summary {requested, unique, assigned, refused, conflict, ledgerFailed, updateFailed, notAttempted}` und `results[]`. |
| Ergebnis je Gerät | `status`: `assigned`, `refused`, `conflict`, `not_found`, `invalid`, `ledger_failed`, `update_failed`, `not_attempted`; dazu `deviceId`, optional `rustdeskId` und `reason` (Code + deutscher Satz). `reason` steht bei jedem Ergebnis außer `assigned` — auch bei `not_attempted` (§3.1.3, „Grundcodes je Ergebnis“). `ledgerSeq` steht bei jedem Gerät mit **bestätigtem** Eintrag. |
| Fehler vor dem ersten Gerät | `400`/`401`/`403`/`404`; es entsteht **kein** Eintrag. |
| Fehler **nach** Beginn der Verarbeitung | Die Route antwortet **immer** `200` und vergibt für jedes Gerät ein Ergebnis; kein `500`, kein Abreißen. Scheitert das Lesen eines Geräts an der Datenbank, enden dieses und die übrigen Geräte als `not_attempted` mit Grund `database` (Abbruch, fail-closed). Jeder Fehler beim Ledger-Anhang beendet den Batch (§3.1.3, Nachlese-Regel); ein **bestätigtes** Einzelproblem der Gerätezeile lässt die übrigen Geräte weiterlaufen (§3.1.5). |

**Zählung der Zusammenfassung:** `requested` ist die Länge des Anfragefeldes,
`unique` die Zahl der Ergebnisse — die Nennungen ohne UUID-Form plus die IDs
nach der Entdopplung. `assigned` zählt `assigned`; `refused` zählt `refused`,
`not_found` und `invalid` (kein Eintrag entstanden); `conflict` zählt
`conflict` (Eintrag als Versuch entstanden, Update ohne Wirkung);
`ledgerFailed` zählt `ledger_failed` (**kein bestätigter** Eintrag: entweder
sicher keiner, oder der Nachweis konnte nicht gelesen werden);
`updateFailed` zählt `update_failed` (Eintrag als Versuch entstanden);
`notAttempted` zählt `not_attempted`. Damit gilt

- `assigned + refused + conflict + ledgerFailed + updateFailed + notAttempted = unique`
- `assigned + conflict + updateFailed` = Zahl der Einträge dieses Batches in der Kette.

Eine Ausnahme nennt §3.1.3: Verliert die Route die Bestätigung eines Anhangs
und kann die Kette nicht nachlesen, steht möglicherweise ein Eintrag mehr in
der Kette, als die Formel zählt. Die Antwort sagt das mit dem Grund
`LEDGER_UNCONFIRMED` und liefert den Link ins Audit-Log (§3.1.6).

Warum drei Zähler getrennt stehen: Ein Eintrag in der Kette entsteht für
`assigned`, `conflict` und `updateFailed` — für `ledgerFailed` nicht, obwohl
auch er „gescheitert“ heißt. Wer nur `failed` ausweist, kann den Batch nicht mit
dem Audit-Log abgleichen: Der Batch-Filter (AT-W6-24) muss genau
`assigned + conflict + updateFailed` Einträge zeigen. Auch `conflict` gehört
nicht zu den „abgewiesenen“ Geräten, die keinen Eintrag haben.

`BATCH_MAX = 100` deckt den Wave-5-Fall (50 Geräte) mit Reserve. Die Grenze ist
bewusst eine Konstante im Code und keine Env-Variable: sie ist Teil des
Vertrags und der Abnahme.

#### 3.1.3 Serveralgorithmus je Gerät

1. **Vorbereitung** (einmal, vor der Schleife, ohne Datenbank): jeden Eintrag
   auf UUID-Form prüfen — ungültig → `invalid` an seiner Position, kein
   Eintrag —, die gültigen klein schreiben und entdoppeln (§3.1.2). Die
   folgenden Schritte laufen je verbleibender ID.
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
   die 1-basierte Position des Ergebnisses in `results[]`, `size` die Zahl der
   Ergebnisse (`unique`).
   Der Eintrag läuft in **eigener Transaktion** (`appendLedger`), wie jeder
   andere Eintrag. Wirft er, gilt die **Nachlese-Regel**: Die Kette wird
   einmal nach einem Eintrag mit dieser `batch.id` und diesem `index`
   durchsucht.
   - Kein Eintrag: Nichts ist geschrieben. Ergebnis `ledger_failed` mit dem
     Grundcode der Ursache (Tabelle unten), **Abbruch**.
   - Eintrag gefunden: Die Bestätigung des `COMMIT` ist auf dem Weg verloren
     worden. Das Gerät bleibt unverändert; Ergebnis `update_failed` mit dem
     Grund `LEDGER_UNCONFIRMED`, **ebenfalls Abbruch** — die Ursache ist
     unbekannt, und eine Kette mit unklarer Schreiblage wird nicht weiter
     beschrieben.
   - Nachlesen scheitert: Ergebnis `ledger_failed` mit dem Grund
     `LEDGER_UNCONFIRMED`, **Abbruch**.
   In allen drei Fällen enden die übrigen Geräte als `not_attempted` mit
   demselben Grundcode (fail-closed; die Kette ist die Quelle der Wahrheit).
6. **Bedingtes Update** `updateMany({ where: { id, state: 'pending' }, data: { tenant_id, state: 'active' } })`.
   - `count = 1` → `assigned` mit `ledgerSeq`.
   - `count = 0` → `conflict`: ein zweiter Bediener war schneller. Der Eintrag
     bleibt als **Versuch** in der Kette; das Gerät bleibt, wie es ist.
   - Wirft das Update, wird die Gerätezeile **einmal** nachgelesen. Ist sie
     `active` und beim Zielmandanten, hat das Update gegriffen und nur seine
     Bestätigung ging verloren: `assigned` mit `ledgerSeq`. Sonst
     `update_failed` mit dem Grund `UPDATE_FAILED`; der Eintrag bleibt als
     Versuch, das Gerät bleibt, wie es ist. Scheitert das Nachlesen:
     `update_failed` mit dem Grund `UPDATE_UNCONFIRMED` und Abbruch — der Rest
     endet als `not_attempted` mit diesem Code.
7. **Weiter** mit dem nächsten Gerät. Nach Beginn der Verarbeitung verlässt
   keine Ausnahme die Schleife mehr: Jeder Fehler wird Ergebnis eines Geräts
   (§3.1.2). Eine unerwartete Ausnahme wird nach dem Stand des Geräts
   eingeordnet — ohne eigenen Eintrag `not_attempted`, mit schon geschriebenem
   Eintrag wie in Schritt 6 nachgelesen (`assigned` oder `update_failed`),
   beides mit dem Grund `internal`; die restlichen Geräte enden als
   `not_attempted` mit `internal`. So bleibt die Zählformel der Zusammenfassung
   auch im Fehlerfall richtig (§3.1.2).

**Grundcodes eines Kettenfehlers:** `ledger_failed` trägt einen Grundcode. Vier
der sieben Codes sind die Alarme, die `alarmOf`
(`console/src/features/ledger/alarms.ts:33`) aus den Fehlern der Kette gewinnt;
`LEDGER_BUSY` und `LEDGER_UNAVAILABLE` sind neu und kein Alarm.

| Ursache | Grundcode | Satz für den Bediener | Alarm der Kette |
| --- | --- | --- | --- |
| Das Zeitlimit für den Schreib-Lock läuft ab (Postgres `55P03`) | `LEDGER_BUSY` | Die Kette ist kurz belegt. Bitte wiederholen. | nein |
| Datenbank nicht erreichbar, sonstiger Datenbankfehler | `LEDGER_UNAVAILABLE` | Die Kette ist derzeit nicht erreichbar. Bitte wiederholen. | nein |
| `LedgerDamagedError` | `LEDGER_DAMAGED` | Die Nachweiskette ist nicht lückenlos. Bitte prüfen Sie das Audit-Log. | ja |
| `AnchorMissingError` | `LEDGER_ANCHOR_MISSING` | Es gibt keinen Anker für die Kette. Bitte prüfen. | ja |
| `AnchorSourceTimeoutError` | `LEDGER_ANCHOR_TIMEOUT` | Die Ankerquelle antwortet nicht. Bitte wiederholen. | ja |
| `AnchorViolationError` | `LEDGER_ANCHOR_VIOLATION` | Die Kette passt nicht zum Anker. Bitte prüfen. | ja |
| Bestätigung eines Anhangs verloren, Nachlesen der Kette scheitert | `LEDGER_UNCONFIRMED` | Der Nachweis konnte nicht bestätigt werden. Bitte prüfen Sie das Audit-Log. | nein |

Alle sieben brechen den Batch ab. Drei laden zur Wiederholung ein
(`LEDGER_BUSY`, `LEDGER_UNAVAILABLE`, `LEDGER_ANCHOR_TIMEOUT`); vier tragen
einen Alarm, der wie jeder Alarm der Kette im Log der Anwendung steht. Ein
anderer `LedgerAlarm` trägt den Code seines Alarms. `LEDGER_UNCONFIRMED` ist
keins von beiden: Er lädt nicht zur Wiederholung ein, sondern zur Prüfung.
**Die Kette trägt keinen Grundcode.** Die Grundcodes stehen nur in der Antwort
(`results[].reason`) und im Log der Anwendung (mit `batchId`, ohne
Gerätedaten, §7). Steht nach der Nachlese-Regel ein Eintrag ohne Bestätigung
in der Kette, trägt er genau die Payload von §3.1.4; warum er ohne Bestätigung
blieb, weiß nur die Antwort.

**Grundcodes je Ergebnis** (`results[].reason`; Pflicht außer bei `assigned`):

| Ergebnis | Grundcodes |
| --- | --- |
| `refused` | `state` (mit dem gefundenen Zustand), `zone` |
| `not_found` | `not_found` |
| `invalid` | `invalid` |
| `conflict` | `conflict` |
| `update_failed` | `UPDATE_FAILED`, `UPDATE_UNCONFIRMED`, `internal` |
| `ledger_failed` | die sieben Codes der Tabelle oben, `internal` |
| `not_attempted` | der Code, der den Batch beendet hat; `database` (Lesen des Geräts scheiterte); `internal` |

**Transaktions-Semantik (ehrlich):** Je Gerät gibt es eine eigene
Ledger-Transaktion und danach ein bedingtes Update. Eintrag und Gerätezeile
sind **nicht** atomar; das ist die bestehende Regel „Eintrag vor Änderung“ und
gilt schon für die Einzelzuordnung. Die Kette ist damit das Protokoll der
Versuche, die Gerätezeile der aktuelle Zustand. Ein Absturz zwischen Eintrag und
Update hinterlässt einen Versuch ohne Wirkung — sichtbar, nicht still.

**Sichtbar wird er erst durch die Wirksamkeitsregel in §3.1.4.** Der Eintrag
selbst sagt „Zuordnung versucht“; ob sie gewirkt hat, steht nur an der
Gerätezeile. Die Alternative — Eintrag und Gerätezeile in einer Transaktion —
ist bewusst verworfen: Sie hielte den Schreib-Lock der Kette über die Dauer
des Geräte-Updates und änderte die Regel für alle Schreiber (E2 in
`docs/wave-6-egm-veto.md`).

**Bedingtes Update auch im Einzelweg und bei Sperren/Freigeben.** Der
Webweg schreibt heute ein unbedingtes `update`
(`console/src/features/admin/devices.ts:166–169`), Sperren und Freigeben
ebenfalls (`:210–213`). Beide werden auf dasselbe bedingte `updateMany` mit
dem Zustand, den der Bediener gesehen hat, umgestellt — das ist keine neue
Regel: Der Kommandozeilenweg tut es schon
(`console/src/features/devices/admin.ts:112–116` und `:163–167`, gleiche
Bedingung, gleicher Satz mit Eintragsnummer). `count = 0` → `409`
mit dem Satz „Das Gerät wurde inzwischen verändert. Ihr Versuch steht als
Eintrag #n.“ Außerhalb des Wettlaufs ändert sich nichts: Der Eintrag kommt
weiter zuerst, die Antwort bei Erfolg bleibt dieselbe.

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
  "by_id": "<uuid>",
  "by_role": "admin",
  "os_user": null,
  "verified_at": "<ISO-Zeitstempel der Passkey-Bestätigung>"
}
```

- **Keine** IP, kein Peer-Name, kein Dateiname, kein Token, keine E-Mail.
- Die fünf Akteursfelder sind unverändert die von `actorOf`
  (`console/src/features/persons/entry.ts:28–34`). `os_user` ist im Webweg
  `null`, im Kommandozeilenweg das Konto.
- `batch.id` gruppiert die Einträge einer Anfrage. Die Audit-Seite bekommt in
  Wave 6 den exakten Filter „Sammelzuordnung“ (`nutzlast->'batch'->>'id' = <id>`);
  die Antwort der Route nennt `batchId`, die Oberfläche verlinkt darauf. Keine Migration.
- Alte Einträge ohne `batch` bleiben gültig; die Detailseite und die
  Audit-Beschriftung behandeln das Feld als optional.
- Ein Eintrag je **begonnenem** Versuch. `assigned`, `conflict` und
  `update_failed` hinterlassen einen Eintrag; abgewiesene Geräte (Zustand,
  Zone, unbekannt, ungültig) und `ledger_failed` hinterlassen **keinen**, weil
  nichts geschrieben wurde. Ein Batch mit `m` Ergebnissen (`unique = m`)
  hinterlässt deshalb `assigned + conflict + updateFailed` Einträge — nicht
  `m`. Der Batch-Filter der Audit-Seite (AT-W6-24) zeigt genau diese Zahl.
- `batch.index` und `batch.size` zählen **Positionen**, keine Erfolge. Die
  Zusatzzeile lautet deshalb „Teil einer Sammelzuordnung (Position i von m)“,
  nicht „n von m zugeordnet“.

**Wirksamkeitsregel (verbindlich; ein Leseweg für alle Leser).** Jeder
`device_assign`-Eintrag wird an der **Gerätezeile zum Lesezeitpunkt** aufgelöst.
Das ist eindeutig, weil ein Gerät genau einmal aus `pending` herausführt und
nicht zurückkehren kann (§1.1). Die Auflösung ist eine reine Funktion
(`features/devices/assignEffect.ts`); Audit-Liste, Audit-Export und Detailseite
nutzen nur sie: `assignEffect(entry, device, attempts)`.

- `entry`: der Eintrag (`device.id`, `tenant.id`).
- `device`: die Gerätezeile zum Lesezeitpunkt (`state`, `tenant_id`).
- `attempts`: die Zahl der `device_assign`-Einträge mit derselben
  `device.id` und demselben `tenant.id` in der ganzen Kette, diesen Eintrag
  eingeschlossen. Die Zählung ist notwendig: Steht das Gerät beim Mandanten,
  ist nur der **einzige** Versuch als wirksam belegbar; bei mehreren lässt sich
  an der Zeile nicht erkennen, welcher von ihnen die Änderung bewirkt hat.

| Befund an der Gerätezeile | Ergebnis | Zusatzzeile |
| --- | --- | --- |
| Gerät wartet noch (`state = 'pending'`) | Versuch ohne Wirkung | „nicht wirksam – Gerät wartet noch“ |
| Gerät gehört einem anderen Mandanten | Versuch ohne Wirkung | „nicht wirksam – Gerät gehört inzwischen einem anderen Mandanten“ |
| Gerät gehört diesem Mandanten, `attempts = 1` | wirksam | „wirksam“ |
| Gerät gehört diesem Mandanten, `attempts > 1` | nicht belegbar | „einer von n Versuchen mit demselben Mandanten; welcher gewirkt hat, ist nicht belegbar“ (n = `attempts`) |

Die Regel gilt auch für Einträge vor Wave 6. Sie gilt **nicht** für Sperren und
Freigeben: Dort sind die Zustände zyklisch, ein verlorener Versuch bleibt ohne
Zusatzzeile (§3.2.5). Die Leser laden die Gerätezeilen der betroffenen Einträge
mit (eine Abfrage für alle) und zählen die Versuche in **einer gruppierten
Abfrage je Seite** — über alle Einträge der geladenen Geräte, ohne `LIMIT`,
ohne `OFFSET`. Es gibt keinen Index auf Payload-Feldern: Diese Abfrage liest
die Kette, ihr Aufwand wächst mit jeder Sitzung. Sie gehört deshalb zur
Messung an der langen Kette (AT-W6-22/34) — mit Grenzen: Die Audit-Liste
einer Seite mit 25 Einträgen braucht höchstens 1 s, der Audit-Export mit
500 Zeilen höchstens 2 s (§10.4). Die Spalte des Audit-Exports heißt
„Wirksamkeit (Stand des Exports)“, weil der Wert zum Zeitpunkt des Exports
aufgelöst wird und sich danach ändern kann.

#### 3.1.5 Grenzen, Teilfehler und Fail-Closed-Regeln

| Lage | Verhalten | Eintrag? |
| --- | --- | --- |
| Rolle ohne Schreibrecht | `403`, ganze Anfrage abgewiesen | nein |
| Keine frische Bestätigung | `403 confirmation_required`, Client-Passkey-Flow | nein |
| Körper kein Objekt, `deviceIds` fehlt/leer/keine Liste, mehr als 100 Einträge vor der Entdopplung, `tenantId` ohne UUID-Form | `400` | nein |
| Ein Eintrag von `deviceIds` ohne UUID-Form | Ergebnis `invalid`, die übrigen laufen weiter | nein |
| Mandant unbekannt | `404` | nein |
| Gerät unbekannt | Ergebnis `not_found`, andere laufen weiter | nein |
| Gerät nicht `pending` | Ergebnis `refused(state)` | nein |
| Fremde Zone | Ergebnis `refused(zone)` | nein |
| Zwei Bediener, gleiches Gerät | einer `assigned`; der andere `conflict` (Append vor dem Update) oder `refused(state)` (Append nach dem Update) | ja, je Versuch |
| Ledger-Append scheitert vor dem Schreiben | `ledger_failed` mit Grundcode (§3.1.3), Rest `not_attempted` mit demselben Code, Abbruch | nein |
| Ledger-Append ohne Bestätigung, Eintrag steht in der Kette | `update_failed` mit `LEDGER_UNCONFIRMED`; Gerät unverändert, Abbruch | ja, ohne Bestätigung |
| Ledger-Append ohne Bestätigung, Nachlesen scheitert | `ledger_failed` mit `LEDGER_UNCONFIRMED`, Abbruch; die Oberfläche bietet den Audit-Link an | nicht ablesbar |
| Geräte-Update wirft DB-Fehler nach Eintrag | Zeile einmal nachlesen: schon `active` beim Zielmandanten → `assigned`; sonst `update_failed` (`UPDATE_FAILED`), Eintrag bleibt als Versuch, Gerät unverändert, die übrigen Geräte laufen weiter | ja |
| Geräte-Update wirft, Nachlesen der Zeile scheitert | `update_failed` mit `UPDATE_UNCONFIRMED`, Abbruch | ja |
| Datenbank beim Lesen eines Geräts nicht erreichbar | dieses und die übrigen Geräte `not_attempted` mit Grund `database`; Antwort `200` | nein |
| Unerwartete Ausnahme nach Beginn der Verarbeitung | nach dem Stand des betroffenen Geräts: Ist sein Eintrag **noch nicht** geschrieben → `not_attempted` mit Grund `internal`; ist er **schon** geschrieben → Zeile wie oben nachlesen (`assigned` oder `update_failed`), mit Grund `internal`. Der Rest in beiden Fällen `not_attempted` mit Grund `internal`; Antwort `200` mit vollständigen `results[]` | ja, für die bereits geschriebenen Einträge |

**Fehlerklassen — fortsetzen oder abbrechen.** Die Regel: Ein **bestätigtes
Einzelproblem** der Gerätezeile lässt den Batch weiterlaufen; alles
**Unbestätigte** und jeder **Kettenfehler** beenden ihn.

| Fehlerklasse | Woran sie erkannt wird | Ergebnis des Geräts | Fortsetzen oder Abbruch |
| --- | --- | --- | --- |
| Anhang verweigert vor dem Schreiben (Lock-Zeitlimit, Anker, Lücke, Datenbank vor `COMMIT`) | `appendLedger` wirft; Nachlesen findet keinen Eintrag mit `batch.id` und `index` | `ledger_failed` mit dem Grundcode der Ursache | Abbruch |
| Anhang ohne Bestätigung, Eintrag steht in der Kette | Nachlesen findet den Eintrag | `update_failed` mit `LEDGER_UNCONFIRMED` | Abbruch |
| Anhang ohne Bestätigung, Nachlesen scheitert | Nachlesen wirft | `ledger_failed` mit `LEDGER_UNCONFIRMED` | Abbruch |
| Update wirft, Zeile unverändert | Nachlesen der Zeile: nicht `active` oder anderer Mandant | `update_failed` mit `UPDATE_FAILED` | Fortsetzen |
| Update wirft, Zeile schon geändert | Nachlesen der Zeile: `active` und Zielmandant | `assigned` | Fortsetzen |
| Update wirft, Nachlesen scheitert | Nachlesen wirft | `update_failed` mit `UPDATE_UNCONFIRMED` | Abbruch |

Ein Abbruch nennt in jedem `not_attempted` den Grundcode, der ihn ausgelöst
hat. Der Link-Regel von §3.1.6 folgt daraus: Angeboten wird er, sobald ein
Ergebnis einen Eintrag haben kann — auch bei `LEDGER_UNCONFIRMED`.
| Person des Akteurs wird während des Laufs gesperrt | bereits geschriebene Einträge bleiben; die nächste Anfrage wird abgewiesen | ja, für den Teil vor der Sperre |

**Personensperre:** Die Sammel-Aktion nimmt **nicht** die Personensperre. Sie
ist keine Personen-Änderung; die Autorisierung prüft `signedIn` bei jeder
Anfrage (Personenzustand `active`) und `requireFresh` die Rolle. Eine Sperre,
die **während** des Laufs abschließt, macht bereits geschriebene Einträge nicht
rückgängig; sie nennt den Akteur, und die nächste Anfrage scheitert. Dieses
Restfenster ist dasselbe wie bei der Einzelzuordnung und wird hier bewusst
akzeptiert (eine Sperre über 100 Geräte zu halten wäre teurer als der Gewinn).
Wave 7 kann das Fenster schließen, wenn die Geräteänderung die Personensperre
mitnehmen soll.

**Kettenfehler:** Jeder Fehler von `appendLedger` (Lücke, Anker, Timeout,
Datenbank) bricht den Rest ab. Das ist strenger als „weiterprobieren“
und verhindert, dass eine beschädigte Kette mit weiteren Einträgen beschrieben
wird. Der Grundcode trennt vorübergehende von bleibenden Ursachen (§3.1.3);
`LEDGER_BUSY` ist kein Schaden der Kette und darf nicht als solcher dargestellt
werden.

**Nicht zurücknehmbar:** Es gibt keinen Weg, eine Zuordnung rückgängig zu machen
(§1.1). Ein Batch ordnet bis zu 100 Geräte **endgültig** zu. Daraus folgen die
drei Schranken der Oberfläche (§3.1.6): höchstens 100, Rückfrage mit eindeutiger
Mandantenbezeichnung, Ergebnis je Gerät. Eine Rücknahme mit eigenem Ketteneintrag
ist Wave-7-Arbeit und dort vor jedem weiteren Ausbau vorzuziehen (E4 im
Veto-Dokument).

**Kein Budget:** Innerhalb des fünfminütigen Step-Up-Fensters kann eine Sitzung
beliebig viele Anfragen stellen; die Admin-Routen haben keine Ratenbegrenzung
(§1.2 Punkt 14). Wave 6 ändert daran nichts — die Einzelzuordnung verhält sich
heute gleich — und führt zwei billigere Schranken ein: Die Auswahl ist auf 100
begrenzt, und das Fenster gilt weiter nur für `owner`/`admin`. Die Restlücke
steht im Bedrohungsmodell (T13) und ist eine offene Entscheidung (E3).

#### 3.1.6 Oberfläche

- **Auswahl:** Eine Spalte mit Kontrollkästchen erscheint nur für `canManage`
  und nur an **wartenden** Zeilen. Kopf-Kästchen wählt alle **sichtbaren**
  wartenden Geräte des aktuellen Filters (nicht die gesamte Datenbank). Das
  Kopf-Kästchen wählt höchstens die ersten 100 der angezeigten Reihenfolge
  (`BATCH_MAX`); ist die Auswahl bei 100, lässt sich kein weiteres Kästchen
  einschalten, und unter der Tabelle steht: „Höchstens 100 Geräte je Anmeldung.
  Die übrigen bitte in einem zweiten Durchgang wählen.“
- **Sammelleiste** über der Tabelle: „n ausgewählt“, Mandanten-Auswahl,
  „Auswahl freigeben“, „Auswahl aufheben“.
- **Zonen-Regel in der UI:** Die Auswahl darf Geräte beider Zonen enthalten;
  dann ist die Mandanten-Auswahl deaktiviert mit dem Hinweis „Ein Mandant
  gehört zu einer Zone. Bitte nur Geräte einer Zone auswählen.“ Bei einer Zone
  werden nur Mandanten mit passendem `kind` angeboten (wie heute je Zeile).
- **Mandant eindeutig benannt:** Namen sind nicht eindeutig (`tenant.name` ohne
  Eindeutigkeit, `console/prisma/schema.prisma:20`). Auswahlliste und Rückfrage
  zeigen deshalb „Name · Kundenzone oder Interne Zone · Zahl der zugeordneten
  Geräte · Endung …abcd der Mandanten-UUID“; die Route erhält die UUID. Vier
  Endziffern sind der Regelfall, keine Annahme: Teilen zwei wählbare Mandanten
  Name, Art, Zone, Gerätezahl **und** die letzten vier Ziffern, zeigt die
  Liste bei beiden so viele weitere Endziffern, bis die Bezeichnungen sich
  unterscheiden — zwei verschiedene UUIDs unterscheiden sich immer
  (AT-W6-29).
- **Rückfrage:** `RowConfirm`-Muster mit `aria-label="Bestätigung erforderlich"`;
  der Text nennt Zahl und die eindeutige Bezeichnung, z. B. „3 Geräte dem
  Mandanten ‚Musterbau GmbH · Kundenzone · 12 Geräte · …4f2a‘ zuordnen und
  freigeben?“, und einen zweiten Satz: „Eine Zuordnung lässt sich nicht
  rückgängig machen.“
- **Ergebnis nach `200`:** Die Liste wird neu geladen. Die Meldung zeigt die
  sechs Zähler getrennt (zugeordnet, im Konflikt, Nachweis nicht geschrieben,
  Gerät nicht aktualisiert, abgewiesen, nicht versucht — die Felder der
  `summary` aus §3.1.2) und **je Gerät eine Zeile** mit RustDesk-ID, Ergebnis,
  deutschem Satz und Eintragsnummer oder „kein Eintrag“. Den Link
  `/audit?batch=<batchId>` gibt es nur, wenn der Batch mindestens einen Eintrag
  hat (`assigned + conflict + updateFailed > 0`). Es gibt keine Nummernbereiche
  wie „#12–#14“: Zwischen zwei Einträgen eines Batches schreiben andere
  Schreiber, die Nummern haben Lücken.
- **Nicht grün bei Verlust:** Die Meldung ist nur dann eine Erfolgsmeldung,
  wenn `assigned = unique` gilt. Sonst steht der Satz mit Zählern und Gründen,
  auch wenn nur ein Gerät im Konflikt war.
- **Auswahl danach:** genau die zuvor gewählten Geräte, die nach dem Neuladen
  noch wartend sind — das sind die mit Grund `zone` abgewiesenen, die an der
  Kette oder am Gerät gescheiterten und die nicht versuchten. Zugeordnete, im
  Konflikt gebrachte, unbekannte und ungültige Geräte fallen heraus, und mit
  ihnen die mit Grund `state` abgewiesenen: Sie waren schon vor dem Batch nicht
  mehr wartend.
- **Fehler vor dem ersten Gerät (`400`/`401`/`403`/`404`):** Fehlermeldung,
  kein Eintrag, keine Änderung; die Auswahl bleibt unverändert, die Liste wird
  nicht neu geladen. Bricht der Bediener den Passkey-Flow ab, bleibt es bei
  der Fehlermeldung — es wird keine zweite Anfrage gesendet
  (`console/src/features/admin/clientAction.ts:23`).
- **Ergebnis unbekannt:** Kommt keine Antwort (Verbindung abgerissen, `5xx`,
  Abbruch), lädt die Oberfläche die Liste neu und sagt: „Das Ergebnis ist
  unbekannt. Die Liste wurde neu geladen; bitte prüfen Sie den Zustand der
  Geräte.“ Sie sagt nie „nichts geändert“. Die Auswahl enthält danach die
  zuvor gewählten Geräte, die noch wartend sind. Die Kennung des Batches ist
  mit der Antwort verloren; deshalb bietet die Oberfläche den zweiten Weg zu
  den Einträgen: „Einträge dieser Aktion im Audit-Log“ auf
  `/audit?action=device_assign&actor=<Anzeigename>&from=<ISO-Zeit des Absendens>`.
  Dieser Filter ist eine Suchhilfe, kein Beweis.
- **Server nach Abbruch der Verbindung:** Der Server führt einen begonnenen
  Batch zu Ende, auch wenn der Client die Verbindung vorher trennt: Die
  Verarbeitung hört nach Beginn nicht auf das Abbruchsignal der Verbindung
  (AT-W6-36). Sendet der Bediener währenddessen erneut, ergibt das für
  bereits bearbeitete Geräte `conflict` oder `refused`, ohne Wirkung an der
  Zeile.
  Die Kette ist die Quelle der Wahrheit; ein halber Batch wäre undeutlicher
  als ein ganzer. Vor dem ersten Gerät entsteht kein halber Zustand: Sitzung,
  Rolle, Step-Up und Körper sind geprüft, bevor geschrieben wird.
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
  B -- "nein" --> B1["401<br/>kein Eintrag, keine Änderung"]
  B -. "Personensperre während des Laufs" .-> B2["bereits geschriebene Einträge bleiben;<br/>die nächste Anfrage wird abgewiesen"]
  B -- "ja" --> C{"Rolle owner/admin?"}
  C -- "nein" --> C1["403<br/>kein Eintrag"]
  C -- "ja" --> D{"WebAuthn-Bestätigung<br/>jünger als 5 Minuten?"}
  D -- "nein" --> D1["403 confirmation_required<br/>Client: Passkey-Flow,<br/>dann eine Wiederholung"]
  D -- "ja" --> E{"Körper in Form?<br/>Liste mit 1..100 Einträgen,<br/>tenantId in UUID-Form"}
  E -- "nein" --> E1["400<br/>kein Eintrag"]
  E -- "ja" --> F["Mandant laden"]
  F -- "unbekannt" --> F1["404<br/>kein Eintrag"]
  F -- "bekannt" --> G["jeden Eintrag auf UUID-Form prüfen:<br/>ohne Form → invalid, kein Eintrag;<br/>gültige klein schreiben, entdoppeln,<br/>Reihenfolge halten, batchId ziehen"]
  G --> H["nächstes Gerät"]
  H --> J{"Gerät geladen?<br/>findUnique"}
  J -- "DB-Fehler" --> Q["Abbruch:<br/>dieses und die übrigen Geräte<br/>not_attempted, Grund database"]
  J -- "unbekannt" --> J1["not_found<br/>kein Eintrag"]
  J -- "bekannt" --> K{"Zustand pending?"}
  K -- "nein" --> K1["refused: state<br/>kein Eintrag"]
  K -- "ja" --> L{"Zone passt zu<br/>Mandant.art?"}
  L -- "nein" --> L1["refused: zone<br/>kein Eintrag"]
  L -- "ja" --> M["appendLedger device_assign<br/>eigene Transaktion,<br/>batch {id,index,size}"]
  M -- "Fehler" --> MA{"Kette einmal nachlesen:<br/>Eintrag mit batch.id und index?"}
  MA -- "keiner" --> M1["ledger_failed mit Grundcode der Ursache<br/>Rest not_attempted mit demselben Code,<br/>Abbruch, fail-closed"]
  MA -- "da" --> M3["update_failed, LEDGER_UNCONFIRMED<br/>Gerät unverändert; Rest not_attempted, Abbruch"]
  MA -- "Nachlesen scheitert" --> M4["ledger_failed, LEDGER_UNCONFIRMED<br/>Rest not_attempted, Abbruch"]
  M -- "ok" --> N{"updateMany<br/>id + state=pending"}
  N -- "0 Zeilen" --> N1["conflict<br/>Eintrag bleibt als Versuch"]
  N -- "1 Zeile" --> N2["assigned<br/>ledgerSeq"]
  N -- "DB-Fehler" --> NA{"Gerätezeile einmal nachlesen:<br/>active und Zielmandant?"}
  NA -- "ja" --> N2
  NA -- "nein" --> N3["update_failed, UPDATE_FAILED<br/>Eintrag bleibt als Versuch"]
  NA -- "Nachlesen scheitert" --> N5["update_failed, UPDATE_UNCONFIRMED<br/>Rest not_attempted, Abbruch"]
  H -. "unerwartete Ausnahme" .-> Q2["Abbruch:<br/>betroffenes Gerät ohne Eintrag not_attempted,<br/>mit Eintrag update_failed, Grund internal;<br/>Rest not_attempted, Grund internal"]
  J1 --> O{"weitere Geräte?"}
  K1 --> O
  L1 --> O
  N1 --> O
  N2 --> O
  N3 --> O
  O -- "ja" --> H
  O -- "nein" --> P["200:<br/>batchId, summary, results"]
  M1 --> P
  M3 --> P
  M4 --> P
  N5 --> P
  Q --> P
  Q2 --> P
```

**Bedienpfad (inkl. Leerzuständen und gemischter Zonen):**

```mermaid
flowchart TD
  A["/geraete geladen"] --> B{"canManage?"}
  B -- "nein" --> B1["keine Auswahlspalte<br/>Liste bleibt lesbar"]
  B -- "ja" --> C{"wartende Geräte<br/>im aktuellen Filter?"}
  C -- "nein" --> C1["Leerzustand:<br/>keine Auswahl möglich"]
  C -- "ja" --> D["Kästchen nur an wartenden Zeilen<br/>Kopf: höchstens die ersten 100<br/>der angezeigten Reihenfolge"]
  D --> E{"Auswahl größer 0?"}
  E -- "nein" --> E1["Sammelleiste: 0 ausgewählt<br/>Knopf aus"]
  E -- "ja" --> F{"Zonen gemischt?"}
  F -- "ja" --> F1["Mandanten-Auswahl aus<br/>Hinweis: eine Zone je Aktion"]
  F -- "nein" --> G["Mandanten der Zone anbieten"]
  G --> H{"Mandant gewählt?"}
  H -- "nein" --> H1["Knopf aus<br/>Hinweis: Mandant wählen"]
  H -- "ja" --> I["Rückfrage:<br/>n Geräte, Mandant eindeutig benannt,<br/>nicht rückgängig zu machen"]
  I -- "abbrechen" --> I1["Auswahl bleibt<br/>Fokus zurück"]
  I -- "bestätigen" --> J["POST assign_batch"]
  J -- "403 confirmation_required" --> J1["Passkey-Flow<br/>dann Wiederholung"]
  J1 --> J
  J1 -. "Passkey-Flow abgebrochen" .-> J4["Fehlermeldung<br/>keine zweite Anfrage, kein Eintrag"]
  J -- "400/401/403/404<br/>(vor dem ersten Gerät)" --> J2["Fehlermeldung<br/>kein Eintrag, keine Änderung<br/>Auswahl bleibt"]
  J -- "keine Antwort oder 5xx" --> J3["Liste neu laden<br/>Auswahl: zuvor Gewählte, noch wartend<br/>Hinweis: Ergebnis unbekannt<br/>Link Audit-Log über actor und from"]
  J -- "200" --> K["Liste neu laden<br/>Auswahl: zuvor Gewählte,<br/>die noch wartend sind"]
  K --> L["Meldung: sechs Zähler,<br/>eine Zeile je Gerät mit Eintragsnummer,<br/>Link /audit?batch= bei jedem Eintrag,<br/>auch bei LEDGER_UNCONFIRMED"]
  J3 --> M["keine Erfolgsmeldung,<br/>keine Meldung: nichts geändert"]
```

#### 3.1.8 Tests (Plan, Ausführung in Wave 6)

- **Unit:** reine `assignRule`-Funktion (Zone, Zustand, Gründe), Körper-Validierung
  (leer, mehr als 100 Nennungen vor der Entdopplung, Liste ohne UUID-Form) und
  die Vorbereitung der Liste (prüfen vor dem Entdoppeln, AT-W6-6/7), die
  Zählung der Zusammenfassung (sechs Zähler, Summe und Zahl der Einträge je
  Batch, AT-W6-8/24), Grundcode je Kettenfehler und deutscher Satz,
  Ergebnistexte; die Batch-Schleife öffnet keine eigene Transaktion über
  mehrere Geräte (AT-W6-22) — gezeigt am Pool-Doppel der bestehenden
  Ledger-Tests (`console/src/features/ledger/ledger.test.ts:36–49`): Jedes
  Geräte-Update folgt erst nach der Rückgabe des Ledger-Clients.
- **DB, Lock im Batch:** Ein Doppel des Pools hält den Batch zwischen dem 50.
  und dem 51. Gerät an; eine zweite Verbindung liest in der Pause und nach dem
  Ende `pg_locks`: keine Zeile mit `locktype = 'advisory'` und den beiden
  Schlüsselteilen des Kettenschlosses (`ledger.ts:22`). So ist beobachtet, was
  der statische Nachweis nur erschließt (AT-W6-22).
- **DB:** Happy Path 3 Geräte; Fremdzone; nicht wartend; unbekannt; Eintrag ohne
  UUID-Form; Entdopplung; Wettlauf zweier Batches; Wettlauf im Einzelweg und
  zwischen Sperren und Zuordnen (AT-W6-25); Kettenfehler-Abbruch mit Grundcode
  (AT-W6-28); Ausnahme und Datenbankfehler nach Beginn der Verarbeitung
  (AT-W6-27); die Nachlese-Fälle — Anhang ohne Bestätigung und Eintrag in der
  Kette, Nachlesen der Kette scheitert, Update-Fehler mit Nachlesen der Zeile
  (zutreffend, nicht zutreffend, scheiternd) (AT-W6-27); Sperre während des
  Laufs und Abbruch der Client-Verbindung (AT-W6-36); Payload-Vertrag; Kette
  verifiziert.
- **Wirksamkeit:** `assignEffect` als reine Funktion für die vier Zeilen der
  Tabelle in §3.1.4 — je Zeile mit `attempts = 1` und `attempts > 1` — und für
  einen Eintrag vor Wave 6; die Zählung der Versuche als eine gruppierte
  Abfrage (AT-W6-26); Audit-Liste, Audit-Export und Detailseite zeigen
  dieselbe Zusatzzeile. Die Zählung gehört mit Grenzen zur Messung:
  Audit-Liste einer Seite mit 25 Einträgen ≤ 1 s, Audit-Export mit 500 Zeilen
  ≤ 2 s (§3.1.4, AT-W6-22).
- **CSV:** `escapeCsvCell` je Freitextspalte beider Exporte mit den sechs
  Zeichen am Zellanfang (AT-W6-26). Der bestehende Unit-Test
  `console/src/features/audit/export.test.ts:8` assertet den richtigen Wert
  über einen Bedingungsausdruck, der immer wahr ist; er wird mit dem Export in
  Stufe 3 durch einen ohne den toten Zweig ersetzt (V-78, kein Beweismangel).
- **E2E:** Auswahl und Deckel bei mehr als 100 wartenden Geräten (AT-W6-29),
  zwei gleichnamige Mandanten, Zonen-Hinweis, Rückfrage mit „nicht
  rückgängig“, Ergebnis mit sechs Zählern und Zeile je Gerät, „Ergebnis
  unbekannt“ (AT-W6-27 d), Passkey-Step-Up, Leerzustände, Tastatur, drei
  Viewports.
- **Meldebau:** Ein Adresswechsel über die echten Handler (Heartbeat und
  Sitzungsmeldung), nicht über eine gesetzte Fixture. Der bestehende Test
  `deviceExport_namesTheAddressChangeOfTheList` schreibt eine Payload, die das
  Produkt nie erzeugt, und wird ersetzt (AT-W6-30). Der Heartbeat-Pfad ist ein
  eigener Test in genau einer Fassung, je nach Entscheidung E6 (AT-W6-35).
- **Falsifikation:** Je Test wird in Wave 6 eine Bedingung entfernt und der
  Test muss scheitern (Details in `docs/ACCEPTANCE_TESTS.md`, Teil I).

### 3.2 Geräte-Detailseite `/geraete/<id>`

#### 3.2.1 Route und Parameter

- Neue Route `console/src/app/geraete/[id]/page.tsx`.
- `<id>` ist die **Konsole-ID** (DB-Primärschlüssel `device.id`), nicht die
  RustDesk-ID. Grund: Die RustDesk-ID ist nicht eindeutig (mehrere UUIDs je ID
  sind möglich); `device.id` ist der stabile Schlüssel, den die Liste schon als
  Zeilenschlüssel führt (`console/src/app/geraete/devices-panel.tsx:288`).
- **Vier Kennungen, vier Namen** (AT-W6-13/15/16/32). Jeder Wert hat genau
  einen Namen, und jeder Name genau einen Wert:

  | Name | Feld | Herkunft |
  | --- | --- | --- |
  | RustDesk-ID | `device.rustdesk_id` | Ziffernfolge des Clients |
  | Konsole-ID | `device.id` | UUID der Gerätezeile; Primärschlüssel, steht in der URL der Detailseite |
  | Geräte-UUID | `device.device_uuid` | Kennung, die der Client meldet (Base64-Alphabet, `console/src/features/devices/messages.ts:22`); gleichnamige Spalte des Geräte-Exports (`console/src/features/devices/deviceExport.ts:23`) |
  | Zone | `device.zone` | Zone der Zeile |

  Keine vertritt eine andere: Der Verwaltungsverlauf filtert über `device.id`,
  der Adresswechsel und die Sitzungsliste über `rustdesk_id`, `device_uuid`
  und `zone`. Die Liste zeigt die Geräte-UUID nicht; zwei Geräte mit gleicher
  RustDesk-ID in einer Zone (AT-W6-15) sind dort nicht zu unterscheiden, auf
  der Detailseite an der Geräte-UUID.
- Ungültige Form (keine UUID) oder unbekanntes Gerät → `notFound()` (404),
  keine Datenbankabfrage für ungültige Formen.
- Alle angemeldeten Rollen dürfen lesen (`owner`, `admin`, `technician`,
  `observer`, `auditor`). Das ist keine Ausweitung: `/geraete` und `/audit`
  sind für dieselben Rollen lesbar. Es gibt **keine** Schreibknöpfe auf der
  Seite; Zuordnen/Sperren bleiben auf `/geraete`.
- Navigation bleibt `active="geraete"`; ein Rückweg führt auf `/geraete`.
- **Einstieg:** Der Hostname jeder Zeile der Geräteliste ist der Link auf
  `/geraete/<device.id>` (§3.3, AT-W6-32). Der Link auf die RustDesk-ID führt
  weiter zu den Sitzungen.
- Reihenfolge der Prüfungen: Sitzung, dann Form, dann Gerät. Die Seite ruft
  zuerst `requireSession` (`console/src/features/auth/guard.ts:14`) — wie
  `console/src/app/geraete/page.tsx` — und rechnet erst danach. Ein 404 ist
  damit keine Auskunft an Unangemeldete: Nicht-UUID und unbekannte UUID führen
  unangemeldet zur selben Antwort (AT-W6-31).
- Die Kennung in der URL ist die Datenbank-UUID der Gerätezeile: kein Geheimnis
  und keine Adresse. `Referrer-Policy: no-referrer` steht bereits auf jeder
  Antwort (`console/src/lib/headers.ts:37`, gesetzt in `proxy.ts:44`). Im Code
  setzen nur API-Routen `cache-control` (z. B.
  `console/src/app/api/admin/devices/route.ts:16`), keine Seite. Was der
  Server für eine dynamisch gerenderte Seite zur Laufzeit sendet, ist hier
  **nicht gemessen** (kein Installationsstand in dieser Stage). AT-W6-31 misst
  deshalb zuerst die Antwort-Header: Trägt die Seite schon `no-store`, ist
  nichts zu ändern. Trägt sie es nicht, setzt der Proxy `cache-control:
  no-store` für Pfade, die mit `/geraete/` beginnen (mit zweitem Pfadsegment,
  also die Detailseite); die Liste `/geraete` bleibt unverändert.
- Die Seite importiert keine Schreibfunktion aus `features/admin`; das ist
  statisch nachgewiesen (AT-W6-13).

#### 3.2.2 Datenquellen (keine neue Tabelle)

| Abschnitt | Quelle | Filter |
| --- | --- | --- |
| Gerätedaten | `prisma.device` + `tenant` | `id = <id>` |
| Zustand/Zone/Mandant | dieselbe Zeile | — |
| Inventar | `hostname`, `os`, `cpu`, `memory`, `username`, `client_version` | — |
| Zeiten | `first_seen_at`, `last_seen_at` | — |
| Adresswechsel | jüngster exakter Eintrag mit `observed.address_changed = 'true'` (Flag und `received_at`; kein IP-Wert) | `art = 'SESSION'`, `nutzlast->'observed'->>'address_changed' = 'true'` und das Tripel `reported.id`, `reported.uuid`, `observed.zone`; `ORDER BY seq DESC LIMIT 1` |
| Verwaltungsverlauf | eigener Leser `readDeviceHistory` statt `queryAuditLedger` | `art = 'ADMIN' AND nutzlast->'device'->>'id' = <device.id>` |
| Sitzungsliste | View `verbindung` über `listSessions` | `rustdeskId` **und** `zone` **und** `deviceUuid` (Filter in Wave 6 ergänzt) |

**Die Sicht bleibt unverändert.** Sie führt `device_uuid` bereits
(`nutzlast->'reported'->>'uuid' AS device_uuid`,
`console/prisma/migrations/20261125140000_verbindung/migration.sql:42`), und
`SessionRow` trägt das Feld (`console/src/features/devices/sessions.ts:12`). Wave
6 ergänzt nur die `WHERE`-Bedingung in `listSessions` (`sessions.ts:158–159`)
und den Parameter der Seite — keine Migration (AT-W6-16/21/32).

**Eigener Leser statt Nachfiltern.** `queryAuditLedger` taugt nicht als Quelle
der Detailseite; die drei Gründe stehen am Code:

1. Der Gerätefilter ist eine Teilstring-Suche über vier Pfade
   (`console/src/features/audit/service.ts:140`, `ILIKE '%…%'`). Der Filter
   `234567` trifft auch `1234567`; der Filter `1234567` trifft auch
   `51234567`.
2. Er begrenzt, bevor er genau wäre: `LIMIT`/`OFFSET` stehen in der Abfrage
   (Zeile 181, höchstens 500 — Zeile 167). Ein Nachfiltern käme erst danach;
   stehen vor den eigenen Einträgen genügend fremde, fehlen eigene.
3. Er macht für jeden Aufruf Abfragen mehr, als die Seite braucht: `COUNT(*)`
   der Treffer (Zeile 184), Kopf der Kette (Zeile 175) und die Aktionen der
   ganzen Kette (Zeile 186).

Die Detailseite liest deshalb über `readDeviceHistory(pool, device, n)` in
`console/src/features/devices/detail.ts`: eine Abfrage je Abschnitt mit den
exakten Prädikaten der Tabelle und `ORDER BY seq DESC LIMIT n` in SQL — ohne
`COUNT`, ohne `DISTINCT`, ohne Offset. Sitzungsmeldungen (`connection`, `file`,
`alarm`) lädt die Seite nicht: Sitzungen zeigt sie über die Sicht `verbindung`
(§3.2.3, Punkt 4). Die Identität ist das Tripel aus
RustDesk-ID, Geräte-UUID und Zone, dasselbe, über das die Gerätezeile eindeutig
ist (`console/prisma/schema.prisma:49`); die drei Werte kommen aus der
Gerätezeile, nicht aus der URL. Ein Vergleich über die Geräte-UUID allein oder
als **oder** wäre zu schwach: Das Datenmodell lässt dieselbe Kombination aus ID
und UUID in beiden Zonen zu.

**Ein Leser für Liste, Detailseite und Export.** Die Pille der Detailseite
teilt sich den Leser mit der Liste und dem CSV; §1.1 zeigt, dass die Liste
heute `nutzlast->'device'->>'id'` liest, ein Feld, das Sitzungsmeldungen nicht
tragen. Stufe 0 (§9) stellt alle drei auf dasselbe Tripel um. Die Zuordnung
zur Gerätezeile läuft über RustDesk-ID, Geräte-UUID und Zone — nicht über
`device.id`, denn eine Sitzungsmeldung nennt die RustDesk-ID, nicht die UUID
der Zeile.

**Lesefehler:** Schlägt einer der Leser fehl, zeigt der Abschnitt eine Warnung
(`role="alert"`, „Der Nachweis ist derzeit nicht lesbar.“) und **keine** leere
Liste. Eine leere Liste bedeutet „keine Einträge“, nicht „Lesefehler“. Schlägt
die Geräteabfrage fehl, gilt die übliche Fehlerseite.

#### 3.2.3 Seitenaufbau

1. **Kopf:** Hostname (oder „Unbenanntes System“), RustDesk-ID, Zone, Zustands-
   Pille, Mandant, Betriebssystem, RustDesk-Version, angemeldeter Benutzer.
2. **Faktenzeile:** Erstkontakt, letzter Heartbeat, „Adresse geändert“ (Pille
   mit Text, nicht nur Farbe, mit dem Zeitpunkt aus `observed.received_at`),
   Konsole-ID (kopierbar) und Geräte-UUID (kopierbar) — jede unter ihrem
   Namen aus §3.2.1 —, Link „Sitzungen“ und „Audit-Log“. Die Pille teilt
   den Leser der Liste (§9 Stufe 0): Liest er das falsche Feld, ist sie auf
   beiden Seiten leer — AT-W6-30 vergleicht deshalb Liste, Detailseite und
   Export derselben Daten.
3. **Verwaltungsverlauf:** die letzten 25 exakten Einträge, mit den bestehenden
   Audit-Beschriftungen (`AuditEntryList` wiederverwenden), je Eintrag Nummer,
   Zeit, Aktion, Akteur, Hash-Kurzform. Batch-Einträge zeigen die Zusatzzeile
   „Teil einer Sammelzuordnung (Position i von m)“; jeder `device_assign`-Eintrag
   die Zusatzzeile der Wirksamkeitsregel (§3.1.4) — dieselben Zeilen wie im
   Audit-Log und im Audit-Export. `AuditEntryList` zeigt je Eintrag außerdem das
   gespeicherte Payload-JSON zum Aufklappen in `<pre>`
   (`console/src/app/audit/audit-entry-list.tsx:123`). Das gilt für die
   Detailseite genauso: Das JSON ist React-escapt und führt nur die Felder des
   Payload-Vertrags (§3.1.4, §7). Sitzungsmeldungen erscheinen auf der Seite
   gar nicht — weder als Zeile noch als JSON (§3.2.2). Die Leser liefern
   `AuditEntryView`;
   die Seite bildet die Zeilen von `readDeviceHistory` darauf ab, ohne eine
   zweite Beschriftung.
4. **Sitzungen:** die letzten 10 exakten Sitzungen mit Beginn, Ende, Dauer,
   Zustandswort (`sessionStateWord`), Link zur Sitzungsliste.
5. **Leerzustände:** „Noch keine Protokolleinträge für dieses Gerät.“ und
   „Noch keine Sitzungen für dieses Gerät.“ (ein wartendes Gerät hat beides
   nicht; das ist korrekt und wird erklärt). Ist das Gerät nicht aktiv, nennt
   der Sitzungsabschnitt den Grund: „Nur freigegebene Geräte melden Sitzungen;
   dieses Gerät ist wartend“ oder „… ist gesperrt“ — statt der allgemeinen
   Leermeldung, die wie ein Fehler aussieht.
6. **Kein Heartbeat-Verlauf:** Es gibt keinen; die Seite sagt „Letzter
   Heartbeat“, nicht „Heartbeat-Verlauf“.

**Exakte Links:** Die Links „Sitzungen“ und „Audit-Log“ setzen alle drei
Parameter: `/audit?device=<RustDesk-ID>&uuid=<Geräte-UUID>&zone=<Zone>` und
`/sitzungen?device=…&zone=…&uuid=…`. Beide Seiten werten `uuid` und `zone` als
exakte Filter (in Wave 6 ergänzt). Exakt filtern beide Seiten nur, wenn eine
Anfrage alle drei Parameter trägt; fehlt einer, gilt für diese Anfrage das
bisherige Verhalten. Die Links der Detailseite tragen immer alle drei
(AT-W6-18). Bisher sucht das Audit-Log mit Teilstring (§3.2.2), und die
Sitzungsliste filtert RustDesk-ID und Zone exakt, aber ohne die UUID
(`console/src/features/devices/sessions.ts:158–159`) — zwei Geräte mit derselben
ID in einer Zone werden dort gemischt (AT-W6-32).

#### 3.2.4 Flowchart

```mermaid
flowchart TD
  A["GET /geraete/<uuid>"] --> B{"Sitzung gültig und<br/>Person aktiv?<br/>(requireSession)"}
  B -- "nein" --> B1["Weiterleitung /anmeldung<br/>auch bei Nicht-UUID"]
  B -- "ja" --> C{"id hat UUID-Form?"}
  C -- "nein" --> C1["notFound 404<br/>keine DB-Abfrage"]
  C -- "ja" --> D["Gerät per id laden"]
  D -- "unbekannt" --> D1["notFound 404"]
  D -- "DB-Fehler" --> D2["übliche Fehlerseite"]
  D -- "bekannt" --> E["parallel lesen mit readDeviceHistory:<br/>ADMIN (device.id), Adresswechsel (ID, UUID, Zone)<br/>und listSessions (ID + Zone + UUID)"]
  E -- "DB-Fehler" --> F1["Warnung im Abschnitt<br/>keine leere Liste"]
  E -- "ok" --> F{"Einträge vorhanden?"}
  F -- "nein" --> I1["Leerzustand<br/>noch keine Einträge"]
  F -- "ja" --> I2["letzte 25 mit Zusatzzeilen:<br/>Wirksamkeit, Sammelzuordnung"]
  E -- "ok" --> J{"Sitzungen vorhanden?"}
  J -- "nein" --> J0{"Gerät aktiv?"}
  J0 -- "nein" --> J1["Leerzustand mit Grund:<br/>wartend oder gesperrt meldet nicht"]
  J0 -- "ja" --> J3["Leerzustand:<br/>noch keine Sitzungen"]
  J -- "ja" --> J2["Sitzungstabelle, letzte 10"]
  F1 --> Z["Seite mit Gerätedaten<br/>cache-control: no-store"]
  I1 --> Z
  I2 --> Z
  J1 --> Z
  J3 --> Z
  J2 --> Z
```

#### 3.2.5 Ehrliche Grenzen

- **Kein Heartbeat-Verlauf:** Heartbeats werden nicht angekettet — bis auf den
  Adresswechsel-Eintrag aus §9 Stufe 0 (b), falls der Eigentümer E6 bejaht. Die
  Seite zeigt nur die Zeiten der Gerätezeile. Wer einen Verlauf will, braucht
  eine neue Datenquelle (eigene Welle, nicht Wave 6).
- **Nur aktive Geräte haben Sitzungsberichte:** `endpoints.ts` verwirft
  Meldungen nicht aktiver Geräte; ein wartendes Gerät hat keine Sitzungen.
- **Export-Einträge erscheinen nicht:** `device_export` trägt keinen
  Gerätebezug, sondern den Filter; die Detailseite zeigt ihn nicht.
- **„Adresse geändert“ ist heute überall leer.** Die Liste liest bei
  `art = 'SESSION'` das Feld `nutzlast->'device'->>'id'`
  (`console/src/features/admin/devices.ts:68–72`); Sitzungsmeldungen tragen
  aber `reported` und kein `device` (`console/src/features/devices/endpoints.ts:112–114`).
  Pille, Listenzeichen und CSV-Spalte zeigen deshalb nie etwas. Wave 6
  repariert den Leser (§9 Stufe 0); die Seite zeigt die Pille erst, nachdem
  AT-W6-30 über den echten Meldebau besteht.
- **„Adresse geändert“ bedeutet auch danach weniger als der Name sagt.** Die
  Pille zeigt, dass eine Meldung den Wechsel gesehen und die Kette ihn
  aufgenommen hat — nicht, dass der letzte Heartbeat von einer anderen
  Adresse kam. Sieht ein Heartbeat den Wechsel zuerst, schreibt `touch` nur
  die Gerätezeile und keinen Eintrag (`console/src/features/devices/store.ts:97–113`,
  `console/src/features/devices/endpoints.ts:135`). Empfehlung: Der Heartbeat
  meldet den Wechsel in die Kette. Das ist E6 im Veto-Dokument, weil es einen
  `SESSION`-Eintrag einführt, den keine Sitzungsmeldung erzeugt; die Sicht
  `verbindung` liest nur `type = 'connection'` und bleibt unberührt. Sagt der
  Eigentümer ja, gilt der Vertrag in §9 Stufe 0 (b): Eintrag nur für aktive
  Geräte, höchstens ein Eintrag je Gerät und Stunde — ein zweiter Wechsel in
  derselben Stunde kommt erst mit einem Heartbeat der nächsten Stunde, der
  Zeitpunkt der Pille liegt dann bis zu eine Stunde nach dem Wechsel —, und
  die Kette wächst gedeckelt (§6 T6/T15). Lehnt der Eigentümer ab, liest die
  Seite „bei einer Sitzung gemeldet“; AT-W6-35 gilt dann in seiner Fassung
  „E6 nein“ (kein Eintrag, keine Kennzahl über den Heartbeat).
- **Die Pille bleibt stehen:** Ein Wechsel wird nicht quittiert; die Flagge gilt,
  solange der Eintrag existiert, und nennt den Zeitpunkt. Das ist das
  bestehende Verhalten, kein neues Feld; eine Frist gehört zu E6.
- **Kein Mandantenbezug im Rollenmodell:** Jede angemeldete Person liest jede
  Seite und sieht Geräte aller Mandanten — heute schon in `/geraete` und
  `/audit`. `mayChange` nennt es selbst: Die Begrenzung eines Technikers auf
  seine Kunden steht seit Stage 2C aus (`console/src/features/auth/keyrule.ts:61–62`).
  Wave 6 baut keine Mandantentrennung; ob eine gebraucht wird, ist offen (E5).
- **Sperren und Freigeben ohne Wirksamkeitskennzeichen:** Die Regel aus §3.1.4
  gilt nur für Zuordnungen. Bei Zustandswechseln sind die Zustände zyklisch;
  ein verlorener Versuch ist an der Gerätezeile nicht zu erkennen.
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
| `console/src/app/geraete/devices-row.tsx` | eine Tabellenzeile; Props: Gerät, passende Mandanten, gewählter Mandant, Rückfragezustand, `busy`, `canManage`, `mayUseDesk`, Callbacks für Zuordnung/Zustandswechsel/Rückfrage; `actionButtonId` zieht mit; der Hostname ist der Link auf `/geraete/<device.id>`. | ≤ 220 Zeilen |
| `console/src/app/geraete/devices-batch-bar.tsx` | Sammelleiste: Zähler, Mandanten-Auswahl, Zonen-Hinweis, Freigeben-Knopf, Rückfrage, Ergebnisliste. | ≤ 160 Zeilen |
| `console/src/app/geraete/devices-panel.tsx` | Orchestrierung: Daten, Filter, Auswahlzustand, Meldungen, Export; rendert `DevicesRow` und `DevicesBatchBar`. | ≤ 290 Zeilen |

**Regeln:** keine Verhaltensänderung der Einzelwege außer im Wettlauf (§3.1.3); dieselben CSS-Klassen und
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

**Das Fenster ist teilbar.** Zwei Lufe, die im selben Fenster laufen, müssen
denselben Schlüssel bilden; deshalb wird aus der letzten Meldung gerechnet und
auf die Minute gerundet:

| Art | Fensterbeginn | Schlüssel des Fensters |
| --- | --- | --- |
| `offline` | `last_seen_at + 2 Min.`, auf die Minute gerundet | `notice:offline:<Gerät-UUID>:<Minute>` |
| `silent` | `last_seen_at + 24 Std.`, auf die Minute gerundet | `notice:silent:<Gerät-UUID>:<Minute>` |
| `address_changed` | Nummer des Eintrags, der den Wechsel gemeldet hat | `notice:address_changed:<Gerät-UUID>:<seq>` |

Der Haken findet nur Wechsel, die in der Kette stehen (§3.2.5): Er liest
`SESSION`-Einträge mit `observed.address_changed = 'true'` über das Tripel aus
RustDesk-ID, Geräte-UUID und Zone. Ohne die Reparatur aus Stufe 0 meldet er
deshalb nichts.

**Zustellweg (Port):**

```text
type NoticeSink = {
  send(notice: Notice, idempotencyKey: string): Promise<void>
}
```

Adapter: `smtp` und `webhook`, ausgewählt über `NOTICE_SINK=none|smtp|webhook`
(Standard `none`, Zero-Breakage). Zugangsdaten und Webhook-URL ausschließlich
aus Env/Secret-Store, **nie** in Ledger, UI oder Log. Der Webhook-Adapter nimmt
nur `https://`-Ziele und lehnt ein anderes beim Start ab, nicht beim ersten
Versand.

**Idempotenz ohne neue Tabelle:** Der Ledger-Eintrag `ADMIN` / `device_notice`
trägt ein deterministisches `event`-Feld. Der vorhandene generierte
`ereignis`-Wert und der eindeutige Index `ledger_entry_ereignis_once`
(Migration `audit_once`, `WHERE ereignis IS NOT NULL` — ohne Rücksicht auf
`art`) machen den Eintrag zur Sperre. Ein Zustellversuch schreibt zuerst den
**Anspruch** (`stage: 'attempt'`) mit
`event = notice:<kind>:<device>:<window>:attempt:<n>`, dann den Sink; das
Ergebnis wird als zweiter Eintrag mit
`event = notice:<kind>:<device>:<window>:attempt:<n>:result` und
`stage: 'delivered' | 'failed'` festgehalten. Der Sink erhält über alle
Versuche hinweg **denselben** Idempotenzschlüssel
`notice:<kind>:<device>:<window>` und muss ihn deduplizieren (SMTP
`Message-ID`, Webhook-Header). Ein Lauf mit `failed` startet `n+1` (höchstens
drei Versuche je Fenster). Versuche und Ergebnis stehen in der Kette, und ein
Absturz zwischen Anspruch und Ergebnis ist als Lücke sichtbar.

**Ein doppelter Anspruch ist keine beschädigte Kette.** Schreiben zwei Lufe
zugleich denselben Anspruch, verletzt der zweite den eindeutigen Index. Der
Fehler kommt mit dem Namen des Index
(`constraint === 'ledger_entry_ereignis_once'`; so liest ihn `isRepeat` in
`console/src/features/devices/endpoints.ts:67`, und `appendLedger` gibt ihn
unverändert weiter, `ledger.ts:195`). Der zweite Lauf behandelt das als
„bereits beansprucht“ und liefert nicht — er darf es nicht als Kettenfehler
melden und keinen Alarm auslösen.

**Zustellung ist „mindestens einmal“, nicht „genau einmal“.** Die Kette zählt
Versuche; sie kann nicht zurücknehmen, was ein Sink schon weggeschickt hat.
Stürzt der Lauf zwischen `Sink.send` und dem Ergebnis-Eintrag ab, bleibt der
Versuch „ohne Ergebnis“; ist er älter als 15 Minuten, liefert der nächste
Lauf denselben Schlüssel erneut. Ohne Deduplizierung am Sink kommt die
Meldung dann zweimal. Die Abnahme verlangt die Deduplizierung deshalb
ausdrücklich.

**Flut begrenzt:** Ein Lauf liefert höchstens 50 Einzelmeldungen. Kommen mehr
hinzu, wird eine Sammelmeldung mit der Zahl je Art ausgeliefert — ein Ausfall
des Gateways trifft sonst jedes Gerät als eigene Mail.

**Felder einer Meldung (Allowlist):** RustDesk-ID, Geräte-UUID, Zone,
Mandantenname, Art der Meldung, Fensterbeginn. Nicht enthalten: Adresse,
Adress-Tag, Peer-Name, Benutzername, Hostname. Die Logzeile des Laufs folgt
der bestehenden Regel und nennt kein Feld eines Geräts
(`console/src/features/devices/endpoints.ts:50`).

**Was Wave 6 vorbereitet:** Die Batch-Einträge nutzen bereits optionale
Payload-Felder; die Detailseite liest jeden `ADMIN`-Eintrag mit derselben
Geräte-UUID (`readDeviceHistory`, §3.2.2) und kann `device_notice` anzeigen
(Beschriftung in Wave 7). Voraussetzung: Der Haken schreibt `device.id` in
seinen Payload. Mit Stufe 0 steht außerdem der Adresswechsel in der Kette,
den der Haken liest. Keine Schemaänderung, keine Migration: Der eindeutige
Index und die generierte Spalte `ereignis` sind vorhanden.

```mermaid
flowchart TD
  A["CLI: notice scan<br/>(systemd-Timer/Cron)"] --> B["Kandidaten lesen:<br/>offline/silent oder<br/>address_changed im Fenster"]
  B --> C{"Letzter Versuch im Fenster?"}
  C -- "delivered" --> C1["überspringen"]
  C -- "kein Versuch" --> D["Anspruch: ADMIN device_notice<br/>event=notice:art:gerät:fenster:attempt:n<br/>stage=attempt"]
  C -- "failed und n < 3" --> C2["n+1"]
  C -- "ohne Ergebnis und älter als 15 Min." --> C2
  C2 --> D
  D -- "Index-Verstoß 23505" --> D1["als bereits beansprucht behandeln:<br/>nicht liefern, kein Kettenfehler"]
  D -- "ok" --> E["Sink.send(nachricht,<br/>idempotencyKey=notice:art:gerät:fenster)"]
  E -- "ok" --> F["Ergebnis: ADMIN device_notice<br/>event=...:attempt:n:result<br/>stage=delivered"]
  E -- "Fehler" --> G["Ergebnis: ADMIN device_notice<br/>event=...:attempt:n:result<br/>stage=failed"]
  F --> H["fertig"]
  G --> I["nächster Lauf: n+1<br/>Sink dedupliziert denselben Schlüssel"]
  D1 --> H
  C1 --> H
```

**Geplante Abnahme (Wave 7):** Ein Offline-Fall erzeugt genau eine Meldung je
Gerät und Fenster **am deduplizierenden Sink**, mit Ketteneintrag; ein zweiter
Lauf im selben Fenster liefert nicht; ein Sink ohne Deduplizierung bekommt
nach einem Absturz zwischen Senden und Ergebnis-Eintrag die Meldung zweimal
(Nachweis für „mindestens einmal“); ein Zustellfehler hinterlässt einen
`failed`-Eintrag und keine stille Erfolgsmeldung; zwei gleichzeitige Lufe
erzeugen genau einen Anspruch und keinen Alarm; ein Webhook-Ziel ohne `https`
wird abgelehnt; mehr als 50 Fälle ergeben eine Sammelmeldung; die Meldung
enthält nur Felder der Allowlist, keine Adresse und keinen Peer-Namen.

### 4.2 Selbstbedienung für die eigene Person (Passkeys/Sitzungen)

**Zweck:** Eigene Passkeys ansehen und einen zusätzlichen anlegen, eigene
Sitzungen beenden — ohne Admin/Reset. Das senkt Supportlast und ist
Sicherheits-UX.

**Route:** `/konto` (eigene Person), alle angemeldeten Rollen. Keine
Fremdperson, keine Rollenänderung, keine Passkey-Löschung in v1.

**Drei Bausteine, die es heute nicht gibt:**

- **Eigener Guard.** `requireFresh` verlangt `owner` oder `admin`
  (`console/src/features/auth/guard.ts:28–32`); auf `/konto` sperrte er
  Techniker, Beobachter und Auditor aus. Nötig ist ein Guard „Sitzung und
  frische Bestätigung, keine Rollenregel“.
- **Passkey ohne Einladung.** `registerKey` braucht eine Einladung und
  verbraucht sie (`console/src/features/persons/register.ts:49–52`). Einen
  **zweiten** Schlüssel unter der eigenen, aktiven Person gibt es nicht. Er
  muss ohne Einladung entstehen und darf keine Schlüsselregel umgehen
  (`keyVerdict`, `console/src/features/auth/keyrule.ts:56`).
- **Beenden der anderen Sitzungen.** `endEverySession` beendet auch die
  aktuelle Sitzung (`console/src/features/auth/sessions.ts:106–108`);
  `endSession` prüft nicht, wem eine Sitzung gehört (`:102–103`). Nötig sind
  `endOtherSessions(personId, exceptId)` und eine Prüfung des Eigentümers
  vor `endSession`.

**Regeln:**

- Liste eigener Passkeys: Anlagezeit, letzte Nutzung, `device_type`,
  `backed_up`, `transports`, gekürzter Fingerabdruck. **Nie** `public_key`,
  **nie** vollständige `credential_id`, **nie** Counter-Details.
- Zusätzlichen Passkey anlegen: unter der Personensperre (`lockPerson`), mit
  frischer WebAuthn-Bestätigung (`isFresh`, `auth/sessions.ts:79`); Ledger
  `passkey_add` (vorhanden). Der bestehende Registrierungsflow taugt dafür
  nicht unverändert (Einladung, oben).
- Eigene Sitzungen: Liste mit Anlage, letzter Aktivität, User-Agent,
  „diese Sitzung“; Beenden einer eigenen Sitzung über `endSession`, Beenden
  aller anderen über `endOtherSessions(personId, exceptId)`. Ledger:
  `session_end` / `session_end_all` (neue Aktionsnamen, keine Migration).
- **Kein** Beenden fremder Sitzungen, **kein** Entziehen fremder Schlüssel.
- **Keine** Sackgasse: Die letzte Anmeldemöglichkeit wird nicht entzogen; da
  v1 keine Passkeys löscht, ist das strukturell ausgeschlossen.

**Was Wave 6 vorbereitet:** Die Detailseite und die Batch-Aktion ändern das
Rollenmodell nicht; die Personensperre bleibt der gemeinsame Punkt. Mehr ist
es nicht: Guard, Weg ohne Einladung und `endOtherSessions` sind eigener Code
von Wave 7, nicht „nur eine Route“.

```mermaid
flowchart TD
  A["/konto (eigene Person)"] --> B{"Sitzung gültig und<br/>Person aktiv?"}
  B -- "nein" --> B1["Weiterleitung /anmeldung"]
  B -- "ja" --> C["eigene Person, Passkeys,<br/>eigene Sitzungen lesen"]
  C --> D{"Aktion?"}
  D -- "Passkey anlegen" --> E{"frische WebAuthn-Bestätigung?<br/>(isFresh, ohne Rollenregel)"}
  E -- "nein" --> E1["Passkey-Flow"]
  E1 --> E
  E -- "ja" --> F["Personensperre lockPerson,<br/>Schlüssel speichern,<br/>Ledger passkey_add"]
  D -- "eigene Sitzung beenden" --> G{"Sitzung gehört<br/>der eigenen Person?"}
  G -- "nein" --> G1["403/404<br/>kein Eintrag"]
  G -- "ja" --> H["endSession,<br/>Ledger session_end"]
  D -- "alle anderen beenden" --> I["endOtherSessions(personId, außer dieser Sitzung),<br/>Ledger session_end_all"]
  F --> Z["Liste neu laden"]
  H --> Z
  I --> Z
```

**Geplante Abnahme (Wave 7):** Eine angemeldete Person **jeder** Rolle — auch
Techniker, Beobachter und Auditor — sieht ihre Schlüssel ohne Geheimnisse und
beendet eine eigene Sitzung; „alle anderen beenden“ lässt die aktuelle
Sitzung gültig; ein fremder Sitzungsbezeichner wird abgewiesen, ohne dass die
Antwort verrät, wem er gehört; ein zweiter Schlüssel entsteht ohne Einladung
und steht als `passkey_add` in der Kette; die Rollenregeln der Admin-Wege
bleiben unberührt; kein Geheimnis verlässt den Server.

### 4.3 Geplanter Monatsnachweis je Mandant

**Zweck:** Der Geräte- und Sitzungs-Export existiert, muss aber geklickt werden.
Ein monatlicher Lauf je Mandant macht die Wartung abrechenbar.

**Auslöser:** CLI `report monthly --tenant <id> [--month YYYY-MM]`, per
systemd-Timer/Cron. Kein In-Process-Job.

**Ablauf:** Die reinen Export-Bausteine aus `/api/admin/devices/export` und
`/api/admin/sessions/export` wiederverwenden, soweit sie passen (CSV/JSON,
BOM, Formel-Entschärfung). Dateien atomar schreiben (temporäre Datei +
`rename`) in `REPORT_DIR`; bei Schreibfehler keine Datei und kein Eintrag.
Danach ein `ADMIN`-Eintrag `tenant_report` mit Mandant, Zeitraum, Zählern und
SHA-256 der Dateien — **keine** Inhalte, keine Adressen und **keinen
Dateinamen** (§7 verbietet Dateinamen in der Kette; er ergibt sich aus
Mandant, Zeitraum und Art).

**Was sich nicht wiederverwenden lässt:**

- **Der Mandantenfilter.** Der Geräte-Export filtert nach Suchbegriff, Zone
  und Zustand, nicht nach Mandanten
  (`console/src/features/devices/deviceExport.ts:107`); der Sitzungs-Export
  liest über `listSessions`, das keinen Mandanten kennt. „Sitzungen eines
  Mandanten“ heißt: Sitzungen der Geräte, die **heute** zu diesem Mandanten
  gehören. Der Eintrag muss das dazuschreiben; ein Gerät könnte später den
  Mandanten wechseln.
- **Die Grenze.** Der Sitzungs-Export liest höchstens `SESSIONS_EXPORT_LIMIT`
  = 500 Sitzungen und bricht an der Grenze ab, ohne es zu markieren
  (`console/src/features/devices/sessionExport.ts:23`, `:76–78`). Ein
  Monatsbericht eines großen Mandanten liegt darüber. Der Lauf muss die Grenze
  in Eintrag und Datei schreiben und nicht still abschneiden.
- **Der Schutz vor Wiederholung.** Die Dateien tragen den Zeitpunkt des
  Exports (`exportedAt`, `deviceExport.ts:103`; `sessionExport.ts:118`); ihr
  Hash ändert sich mit jedem Rendern und sperrt als Idempotenzschlüssel
  nichts.

**Zustellung:** optional über den Sink aus 4.1. Der Idempotenzschlüssel ist
`report:<Mandant-UUID>:<Monat>` im `event`-Feld — dieselbe Sperre wie in 4.1.
Ohne Sink bleibt die Datei im Verzeichnis liegen.

```mermaid
flowchart TD
  A["CLI: report monthly<br/>--tenant id --month YYYY-MM"] --> B{"Mandant und<br/>Zeitraum gültig?"}
  B -- "nein" --> B1["Absage<br/>kein Eintrag"]
  B -- "ja" --> C["Geräte- und Sitzungsdaten lesen<br/>(dieselben Filter wie Export)"]
  C --> D["CSV/JSON rendern<br/>(BOM, Formel-Entschärfung)"]
  D --> E["atomar schreiben:<br/>tmp + rename in REPORT_DIR"]
  E -- "Schreibfehler" --> E1["Absage, tmp entfernen<br/>kein Eintrag"]
  E -- "ok" --> F["ADMIN tenant_report:<br/>Mandant, Zeitraum, Zähler,<br/>Grenze erreicht?, SHA-256"]
  F --> G{"Sink aktiv?"}
  G -- "nein" --> G1["fertig<br/>Datei liegt bereit"]
  G -- "ja" --> H["Sink.send mit Schlüssel<br/>report:Mandant:Monat"]
```

**Was Wave 6 vorbereitet:** Die Export-Bausteine bleiben rein und
session-unabhängig. Wave 6 ändert sie an zwei benannten Stellen: Der
Geräte-Export schreibt „Adresse geändert“ künftig nach dem reparierten Leser
(Stufe 0), der Audit-Export erhält die Zusatzspalte „Wirksamkeit“ (§3.1.8).
Wave 7 ergänzt Mandantenfilter, Grenzkennzeichnung und den CLI-Befehl.

**Noch offen (Wave 7, vor dem Bau zu entscheiden):** Was geschieht mit einem
Mandanten, der mehr Sitzungen hat, als die Grenze hergibt — mehrere Dateien,
eine Sammelzahl oder ein Abbruch mit Eintrag? Still abschneiden ist keine
Option.

**Geplante Abnahme (Wave 7):** Ein Lauf erzeugt beide Dateien je Mandant; der
Eintrag nennt Zeitraum, Zähler und Hash, aber keinen Dateinamen; ein zweiter
Lauf im selben Monat erzeugt keine zweite Zustellung; ein Schreibfehler
hinterlässt keinen Eintrag; ein Mandant über der Grenze wird in Eintrag und
Datei als begrenzt ausgewiesen.

### 4.4 Was Wave 6 für die Haken bewusst **nicht** tut

- keine Env-Variablen, keine SMTP-/Webhook-Konfiguration,
- keine neue Tabelle — und keine Migration, solange die Messung AT-W6-34
  besteht; scheitert sie, entscheidet der Eigentümer über einen Index (E1),
- keine Timer, keine Hintergrundjobs,
- keine neue Route `/konto`, kein neuer CLI-Befehl,
- keine Änderung an Rollen oder Exportrechten,
- an der Ketten-Semantik nur eines, und nur falls der Eigentümer E6 bejaht:
  Der Heartbeat meldet einen beobachteten Adresswechsel als `SESSION`-Eintrag
  (Stufe 0 (b): nur aktive Geräte, höchstens ein Eintrag je Gerät und Stunde).
  Hash-Regel, Anker, Lock und die zwei Arten `SESSION`/`ADMIN` bleiben, wie sie
  sind.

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
| Selbstbedienung `/konto` (Wave 7) | eigene Person | eigene Person | eigene Person | eigene Person | eigene Person | eigener Guard: Sitzung und frische Bestätigung, **keine** Rollenregel (§4.2); Personensperre; keine Fremdperson |
| Monatsnachweis-CLI (Wave 7) | OS-Akteur | OS-Akteur | ❌ | ❌ | ❌ | CLI-Zugang, `--by` im Eintrag |

**Keine Ausweitung:** Wave 6 fügt keine Rolle hinzu und ändert keine
`keyrule`-Funktion. Die Tabelle beschreibt Rollen, nicht Mandanten: Das
Rollenmodell hat keinen Mandantenbezug, jede angemeldete Person liest Geräte
aller Mandanten — bestehend, und offen, ob eine Trennung gebraucht wird
(E5 im Veto-Dokument). Die Detailseite ist für alle Rollen lesbar, weil die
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
| T4 | Auskunft über `/geraete/<id>` | Unangemeldete erfahren, ob eine Kennung ein Gerät ist | Kein klassisches IDOR: Alle angemeldeten Rollen lesen ohnehin alle Geräte (bestehendes Modell, E5). Die Seite fügt **keine** Schreibfläche hinzu. Sitzungsprüfung vor Formprüfung: Unangemeldet ist die Antwort für Nicht-UUID und unbekannte UUID dieselbe; `cache-control: no-store`; AT-W6-13/31. |
| T5 | Verwechslung zweier Geräte mit gleicher RustDesk-ID oder gleicher ID und UUID | Detailseite, Links und Exporte zeigen fremde Einträge und Sitzungen | Exakte SQL-Prädikate über das Tripel RustDesk-ID, Geräte-UUID, Zone (`schema.prisma:49`); kein „oder“ und kein Vergleich über die UUID allein; Limit erst nach dem exakten Filter; exakte Links; Anzeige unter vier Namen (§3.2.1); AT-W6-13/15/16/32/33. |
| T6 | Ledger-Flut / Lock-Blockade durch großen Batch | Kette für andere Schreiber blockiert; Lesezeiten steigen | `BATCH_MAX = 100`; je Eintrag eigene kurze Transaktion; Abbruch bei **jedem** Kettenfehler mit einem von sieben Grundcodes (`LEDGER_BUSY` bis `LEDGER_UNCONFIRMED`, §3.1.3) statt Schadensmeldung; bei E6 ja wächst die Kette zusätzlich um höchstens einen Heartbeat-Eintrag je Gerät und Stunde (§9 Stufe 0 (b)); Messung an die Länge der Kette gebunden (AT-W6-22/34); scheitert sie, entscheidet der Eigentümer über einen Index (E1). |
| T7 | Teilfehler wird als Erfolg gemeldet | Bediener glaubt, alle Geräte seien frei | Antwort führt `results[]` mit Status und Grund je Gerät; UI nennt sechs Zähler und meldet Erfolg nur bei `assigned = unique`; `conflict` ist ein eigener Zähler; mit Grund `zone` Abgewiesene bleiben ausgewählt; AT-W6-11. |
| T8 | Personensperre während des Laufs | gesperrter Akteur schreibt weiter | `signedIn` prüft bei jeder Anfrage; ein laufender Batch wird zu Ende geführt, seine Einträge bleiben und nennen den Akteur in fünf Feldern (§3.1.4); die nächste API-Anfrage der gesperrten Person erhält 401 (AT-W6-36); das Restfenster ist dokumentiert (§3.1.5). |
| T9 | Klartext-IP/Token/Peer-Name im Ledger oder auf der Seite | Zero-Leak-Verstoß, DSGVO-Risiko | Feldtafel je Eintrag in §7; die Detailseite lädt Sitzungsmeldungen gar nicht und klappt nur Verwaltungseinträge auf, deren Schlüsselmenge die Tafel nennt; DOM-Scan mit einem Kanarienwert je verbotener Klasse (AT-W6-17). |
| T10 | Beschädigte Kette wird weiter beschrieben | Beweiskraft der Kette leidet | `appendLedger` prüft bei jedem Eintrag den Kopf gegen den Anker und die Zeilenzahl gegen die Nummer des letzten Eintrags (`ledger.ts:169–177`); die Hashes **aller** Einträge prüft nur `verifyLedger` (`ledger.ts:61–66`). Die Detailseite verifiziert nicht, sie liest: Ihre Warnung bedeutet Lesefehler. Batch bricht bei Kettenfehler mit Grundcode ab; AT-W6-9/28. |
| T11 | XSS über Mandanten- und Gerätenamen — auch über Felder, die der Client meldet | Skript im Browser eines Admins | React escapt Texte; Payload-JSON der Verwaltungseinträge in `<pre>` (wie im Audit-Log); kein `dangerouslySetInnerHTML` (heute nirgends im Code, statisch geprüft); bestehende CSP. Die Detailseite zeigt sechs Freitextfelder des Clients, die nur ihrer Länge nach geprüft werden: `hostname`, `username`, `os`, `cpu`, `memory`, `ver` (`console/src/features/devices/messages.ts:49–51`). Abnahmereihe deshalb mit einem Mandantennamen aus Markup und mit einem Gerät, das diese Felder als Markup meldet: Detailseite AT-W6-17, Auswahlliste und Rückfrage AT-W6-29. |
| T12 | CSV-Formelinjektion im Audit-Export (Zusatzspalte) und im Monatsnachweis (Wave 7) | Excel führt Formeln aus | `escapeCsvCell` stellt einem führenden `=`, `+`, `-`, `@`, Tab, CR, **LF (`\n`) oder Semikolon (`;`)** einen Apostroph vor (`console/src/lib/csv.ts:3`) und läuft über **jede** Zelle des Audit-Exports und des Geräte-Exports — auch die Zusatzspalte „Wirksamkeit“ sowie Mandantenname, Hostname, Benutzername und Betriebssystem (AT-W6-26); der Monatsnachweis nutzt dieselbe Funktion; Haken-Abnahme Wave 7. |
| T13 | Kein Budget je Akteur | Eine gekaperte Admin-Sitzung ordnet innerhalb des Step-Up-Fensters beliebig viele Geräte zu, 100 je Anfrage | Keine Ratenbegrenzung vorhanden — bestehend, der Einzelweg ist gleich. Der Deckel hält eine Anmeldung klein; die Schrittprüfung hält das Fenster auf fünf Minuten. Die Restlücke bleibt bewusst offen (E3). |
| T14 | Fehlzuordnung per Batch | 100 Geräte landen beim falschen Mandanten, ohne Weg zurück | Rückfrage benennt den Mandanten eindeutig und sagt „nicht rückgängig“; Zonen-Schranke je Gerät; keine Rücknahme (E4); AT-W6-29. |
| T15 | Kosten je Eintrag wachsen mit der Kettenlänge | Anhängen und Lesen werden mit der Zeit langsam, bis zum Lock-Timeout | Jeder Eintrag zählt die Kette zweimal (`readHead`, `ledger.ts:54`, `:169`, `:152`); die Adresswechsel-Abfrage liest die ganze Kette je Listenaufruf; die Zählung der Versuche für die Wirksamkeitsregel wächst ebenfalls mit der Kette (eine gruppierte Abfrage je Seite, §3.1.4); bei E6 ja kommt gedeckeltes Wachstum durch Heartbeat-Einträge hinzu. Messung AT-W6-22/26/34 an beiden Kettenlängen, Index nur nach ihr (E1). |
| T16 | Fehler mitten im Batch | Der Rest bleibt ohne Ergebnis, die Oberfläche meldet „nichts geändert“ | Nach Beginn der Verarbeitung immer `200` mit Ergebnis und Grund je Gerät; Nachlese-Regel nach Append- und Update-Fehlern (§3.1.3); ein begonnener Batch läuft serverseitig zu Ende (AT-W6-36); Oberfläche sagt „Ergebnis unbekannt“ und lädt neu; AT-W6-27. |
| T17 | Ein Versuch liest sich als Erfolg | Audit sagt „zugeordnet“, das Gerät gehört niemandem oder einem anderen | Bedingtes Update auf allen Wegen; Wirksamkeitsregel in Audit-Liste, Audit-Export und Detailseite; AT-W6-25/26. |
| T18 | Falsche oder gar keine Adresswechsel-Meldung | Kennzahl und Pille sind leer, der Haken B1 meldet nichts | Leser auf das Tripel umstellen; bei E6 ja meldet der Heartbeat den Wechsel in die Kette — nur für aktive Geräte, höchstens ein Eintrag je Gerät und Stunde, ohne Personenfelder (§9 Stufe 0 (b)); bei E6 nein bleibt die Lücke, und die Seite sagt „bei einer Sitzung gemeldet“; Pille mit Zeitpunkt; AT-W6-30/35. |

---

## 7. Zero-Leak-Vertrag

**Erlaubte Felder im Ledger-Payload (Wave 6):** je Eintrag nur die Felder
seiner Zeile der Tafel. Ein Feld, das hier nicht steht, ist nicht erlaubt —
auch nicht, wenn es harmlos aussieht. AT-W6-10 prüft die Schlüsselmenge neuer
Einträge gegen die Tafel, AT-W6-17 die der aufgeklappten Einträge auf der
Seite (Beleg am Code: `console/src/features/devices/endpoints.ts:112–114` und
`:158–173`, `console/src/features/admin/devices.ts:154–161` und `:200–205`,
`console/src/features/persons/entry.ts:28–34`).

| Eintrag | Felder der Nutzlast |
| --- | --- |
| `ADMIN` — `device_assign` | `type`, `device {id, rustdesk_id, device_uuid, zone}`, `tenant {id, name, kind}`, `previous_state`, `previous_tenant_id`, die fünf Akteursfelder `by`, `by_id`, `by_role`, `os_user`, `verified_at`; bei Sammelzuordnung zusätzlich `batch {id, index, size}` |
| `ADMIN` — `device_enable`, `device_disable` | `type`, `device {id, rustdesk_id, device_uuid, zone}`, `previous_state`, die fünf Akteursfelder |
| `SESSION` — `connection` (bestehend) | `type`, `event`, `reported {id, uuid, conn_id, session_id, nonce, action, type, primary_auth, two_factor, peer_id, peer_tag, conn_audit_ref}`, `observed {zone, device_state, received_at, address_tag, address_changed}` |
| `SESSION` — `file` (bestehend) | `type`, `event`, `reported {id, uuid, conn_id, nonce, peer_id, type, is_file, anzahl_dateien}`, `observed` wie bei `connection` |
| `SESSION` — `alarm` (bestehend) | `type`, `event`, `reported {id, uuid, conn_id, nonce, typ, conn_audit_ref}`, `observed` wie bei `connection` |
| `SESSION` — Adresswechsel aus dem Heartbeat (nur bei E6 ja, §9 Stufe 0 (b)) | `type: 'heartbeat'`, `event = address_changed:<rustdesk_id>:<device_uuid>:<zone>:<Stunde>`, `reported {id: <rustdesk_id>, uuid: <device_uuid>}`, `observed {zone, device_state, received_at, address_tag, address_changed: true}`; keine Personenfelder. Identitäts-Tripel identisch zu Sitzungsmeldungen. |

Felder, die der Client nicht nennt, fehlen auch im Eintrag. `os_user` ist das
Konto des Aufrufers; es steht nur in Einträgen des Kommandozeilenwegs (im
Webweg ist es `null`). Das Audit-Log zeigt es heute schon als „CLI:<Konto>“
(`console/src/features/audit/service.ts:88`); die Detailseite zeigt
dasselbe und erweitert den Kreis der Leser nicht. Die Grundcodes eines Kettenfehlers sind
**kein** Payload-Feld: Sie stehen nur in der Antwort und im Log (§3.1.3).

**Verboten:** Klartext-IP, Peer-Name, Dateiname, Dateipfad, Token, Cookie,
E-Mail-Adresse, öffentlicher Schlüssel, vollständige Credential-ID,
Webhook-URL, SMTP-Zugang. Das gilt auch für die Haken in §4: `device_notice`
und `tenant_report` tragen keinen Dateinamen und keine Webhook-Adresse, und
ein Webhook-Ziel wird nur über `https` angesprochen.

**Seite:** Die Detailseite zeigt die Gerätezeile, die Sitzungstabelle und den
Verwaltungsverlauf. Dessen Payload-JSON steht — wie im Audit-Log — in `<pre>`
und ist React-escapt; die Kette trägt dort nur die erlaubten Felder.
Sitzungsmeldungen lädt die Seite gar nicht (§3.2.2): Sie erscheinen weder als
Zeile noch als JSON; Sitzungen kommen aus der Sicht `verbindung`. Es gibt kein
`dangerouslySetInnerHTML`. Adresswechsel wird als Flag/Pille gezeigt, nie als
Adresse. Die Namen in Auswahlliste und Rückfrage der Sammel-Freigabe sind
React-Text, kein Markup (AT-W6-17/29).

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
4. Die Gegenprüfung der nachgeschärften Fassung durch ein zweites Modell ist
   in `docs/wave-6-egm-veto.md` festgehalten; der Autor der Nachschärfung
   vergibt kein Urteil über die eigene Arbeit.

---

## 8. Abnahmetests (AT-W6)

Die vollständige, falsifizierbare Liste steht in `docs/ACCEPTANCE_TESTS.md`,
**Teil I**. Hier die Gruppen und der Zweck; die Nummern sind dort verbindlich.

| Gruppe | Tests | Zweck |
| --- | --- | --- |
| Sammel-Freigabe | AT-W6-1 .. AT-W6-12 | Rollen, Step-Up, Happy Path, Fremdzone, Zustand, unbekannt/ungültig, Entdopplung, Wettlauf, Kettenabbruch, Payload, UI/Teilergebnis, Leerzustände/Tastatur/Viewports |
| Detailseite | AT-W6-13 .. AT-W6-19 | Route/404/Rollen, Fakten, exakte Ledger-Einträge, exakte Sitzungen, Zero-Leak-DOM, Links/Lesefehler, Visual/A11y |
| Hygiene/Regression | AT-W6-20 .. AT-W6-24 | Dateigrößen, Suiten, Zero-Leak/Diff, Performance, Einzelwege/Export bis auf die benannten Stellen unverändert |
| Nachschärfung aus dem Veto | AT-W6-25 .. AT-W6-36 | Bedingtes Update auf allen Wegen, Wirksamkeit in allen Lesern, Fehler nach Beginn, Grundcodes, Deckel und gleichnamige Mandanten, Adresswechsel über den echten Meldebau (Sitzung; Heartbeat je nach E6), Reihenfolge der Prüfungen, exakte Links, voller Verwaltungsverlauf, Wachstum mit der Kettenlänge, Lauf unter Störung (Sperre während des Laufs, abgerissene Verbindung) |

Insgesamt 36 Abnahmetests (AT-W6-1 .. AT-W6-36).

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

**Stufe 0 kommt vor allem anderen: Die Adresswechsel-Kennzahl liest, was die
Kette schreibt.**
(a) Der Leser der Liste liest `reported.id`, `reported.uuid` und `observed.zone`
und ordnet über das Tripel zur Gerätezeile zu — statt des Feldes `device.id`,
das keine Sitzungsmeldung trägt.
(b) Der Heartbeat meldet einen beobachteten Wechsel als eigenen `SESSION`-Eintrag.
Der Eintrag kommt zuerst, der Tag der Zeile danach — und nur, wenn der Eintrag
in der Kette steht. Der Vertrag:

- **Nur aktive Geräte** (wie bei Sitzungsmeldungen, `endpoints.ts:108`). Zeilen
  ohne bisherigen Tag bekommen ihn weiter ohne Eintrag (`store.ts:94–100`).
- **Nutzlast** (Tafel §7): `type: 'heartbeat'`, `reported {id: <rustdesk_id>, uuid: <device_uuid>}`,
  `observed {zone, device_state, received_at, address_tag,
  address_changed: true}`. Keine Personenfelder — Akteur ist das Gerät.
  **Identitäts-Schlüssel-Konsistenz:** Der Eintrag nutzt dieselben drei Identifikatoren
  (`reported.id` = RustDesk-ID, `reported.uuid` = Geräte-UUID, `observed.zone`)
  wie Sitzungsmeldungen (`connection`, `file`, `alarm`). Der Leser (Liste
  `listAdminDevices`, Detailseite `readDeviceHistory`, Haken B1) findet den
  Eintrag **nur** über dieses Tripel.
- **Schlüssel und Obergrenze sind derselbe Mechanismus.** Ein Heartbeat trägt
  keine Nonce (`heartbeatSchema`, `messages.ts:49`), also vergibt der Server
  den Schlüssel: `event` ist `address_changed:<rustdesk_id>:<device_uuid>:<zone>:<Stunde>`
  mit der Stunde in UTC (`YYYY-MM-DDTHH`). Der bestehende eindeutige Index
  `ledger_entry_ereignis_once` lässt je Gerät (Tripel) und Stunde genau einen Eintrag
  zu: Ein wiederholter Heartbeat derselben Stunde wird zurückgewiesen, ein
  zweiter Wechsel in derselben Stunde nicht eingetragen. Kein bestehender
  Leser wertet `event` außer als Suchschlüssel aus (`endpoints.ts:82`).
- **Billig vor teuer.** Vor jedem Anhang steht ein Lookup über den Index
  (wie `firstEntry`, `endpoints.ts:80–84`); steht der Eintrag, gibt es keinen
  Anhang, keinen Lock und keine Zählung der Kette. Erst danach folgen
  `admitAppend` (`endpoints.ts:116`) und `appendLedger`. Weist der Index einen
  gleichzeitigen zweiten Anhang ab, gilt er als gespeichert (`isRepeat`,
  `endpoints.ts:66–68`).
- **Der Tag der Zeile folgt dem Eintrag.** Solange in derselben Stunde kein
  Eintrag entstehen kann, bleibt `address_tag_last` beim Tag des letzten
  eingetragenen Wechsels; der erste Heartbeat der nächsten Stunde trägt den
  Wechsel nach. Der Zeitpunkt der Pille liegt dann bis zu eine Stunde **nach**
  dem Wechsel — nie vor ihm.
- **Dauerversagen:** Schlägt der Anhang fehl oder fehlt das Budget, bleibt der
  Tag der Zeile unverändert, der Heartbeat antwortet weiter mit 200, der
  Grundcode steht im Log, und der Alarm kommt aus `appendLedger`. Der nächste
  Heartbeat versucht es erneut. Die Kette entscheidet nicht darüber, ob ein
  Heartbeat gilt.

(b) ist E6: Lehnt der Eigentümer ab, entfällt (b); AT-W6-35 gilt dann in seiner
Fassung „E6 nein“ (kein Eintrag, keine Kennzahl über den Heartbeat).
Dateien: `src/features/admin/devices.ts`, `src/features/devices/endpoints.ts`,
`src/features/devices/store.ts`. Der bestehende Test mit der erfundenen Payload
entfällt. Nachweis der Stufe: AT-W6-30 (Sitzungsmeldung) und AT-W6-35
(Heartbeat, DB-Teil).

| Stufe | Dateien (relativ zu `console/`) | Inhalt | Nachweis |
| --- | --- | --- | --- |
| 1 | `src/features/devices/assignRule.ts` (neu), `src/features/devices/assignEffect.ts` (neu), `src/features/admin/devices.ts` | reine Regel `assignVerdict(device, tenant)`; reine Wirksamkeitsregel; bedingtes Update im Einzelweg und bei Sperren/Freigeben | AT-W6-25/26, bestehende DB-Tests grün |
| 2 | `src/features/admin/devices.ts`, `src/app/api/admin/devices/route.ts` | `assignDeviceBatch`, Aktion `assign_batch`, Antwortvertrag, Nachlese-Regel, Grundcodes | AT-W6-1..10, AT-W6-27/28/36 |
| 3 | `src/features/audit/service.ts`, `src/app/audit/*`, Audit-Export samt `src/features/audit/export.test.ts` | Zusatzzeilen Wirksamkeit und Sammelzuordnung; Batch-Filter Pflicht; exakter Gerätefilter (`uuid`, `zone`) — nur bei Anfragen mit allen drei Parametern; Export-Spalte „Wirksamkeit“; der bestehende CSV-Test ohne den immer wahren Bedingungsausdruck (V-78) | AT-W6-24/26/32/33 |
| 4 | `src/app/geraete/devices-row.tsx` (neu), `src/app/geraete/devices-batch-bar.tsx` (neu), `src/app/geraete/devices-panel.tsx` | Zeilen-Split, Auswahl mit Deckel, eindeutig benannter Mandant, Rückfrage, Ergebnis, „Ergebnis unbekannt“, Auswahl nach Fehler | E2E AT-W6-11/12/29, AT-W6-20 (Größen und Einmaligkeit über den Importgraphen) |
| 5 | `src/features/devices/sessions.ts`, `src/app/sitzungen/*` | Filter `deviceUuid` (exakte SQL-Bedingung), Link-Parameter | AT-W6-16/32 |
| 6 | `src/features/devices/detail.ts` (neu), `src/app/geraete/[id]/page.tsx` (neu), `src/proxy.ts` (nur, falls AT-W6-31 den Kopf nicht an der Seite findet) | eigener Leser, exakte Prädikate, Seite, `cache-control: no-store` (Kopf der Antwort; der Proxy setzt ihn nur, falls die Messung ihn verlangt) | AT-W6-13..19, AT-W6-31/33 |
| 7 | Messprotokoll; Messroutine in `e2e/proof.ts`; DB-Test zur Haltung des Locks | **Messung an der langen Kette:** Kosten je Eintrag, Batch-Laufzeit mit Ergebnisprüfung, Wirksamkeitsregel in Audit-Liste und Audit-Export, Liste `/geraete`, Detailseite, nebenläufiger Append; Beobachtung des Kettenschlosses im Batch über `pg_locks` | AT-W6-22/34; scheitert sie, Stopp und Entscheidung E1 |
| 8 | `e2e/14-geraete-sammel.spec.ts`, `e2e/15-geraete-detail.spec.ts`, `e2e/proof.ts` | E2E, Proof-Ordner, Viewports | E2E + visuelle Abnahme |
| 9 | Gates | `tsc --noEmit`, `eslint`, Unit, DB, E2E, Build, Zero-Leak, Diff-Scope | Protokoll |

Stufe 7 steht **vor** den E2E-Tests und vor den Gates. Scheitert die Messung,
ist der Umfang zu verhandeln (E1) — nicht mit grünen Tests zu überdecken.

**Nicht angefasst:** `package.json`, `scripts/`, die Sicht `verbindung`, die
Export-Routen und die Rollenregeln. Wohl angefasst werden die Audit-Routen und
der Audit-Export (Stufe 3) und `proxy.ts` (Stufe 6, eine Kopfzeile — nur, falls
AT-W6-31 den Kopf nicht schon an der Seite findet). `prisma/`
bleibt unberührt, solange Stufe 7 besteht.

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
| Performance | ❌ | Jeder Eintrag zählt die Kette zweimal; die Adresswechsel-Abfrage liest die ganze Kette je Listenaufruf; kein Index auf Payload-Feldern. Messung AT-W6-22/34; scheitert sie, Stopp und Entscheidung E1 (10.6). |
| Dependencies | ✅ | Keine neue Abhängigkeit; keine Migration, solange AT-W6-34 besteht (E1). |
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
  abrechenbar und proaktiv. Kein Schema-Debt: die Kette wächst mit Sitzungen —
  und bei E6 ja gedeckelt mit Adresswechsel-Heartbeats (höchstens ein Eintrag
  je Gerät und Stunde, §9 Stufe 0 (b)), nicht mit jedem Heartbeat.

### 10.4 Advocatus Diaboli

1. **„100 Appends sind zu langsam und blockieren die Kette.“**
   *Gegenmittel:* Deckel 100, je Gerät eine eigene Transaktion, Messung an
   die Länge der Kette gebunden (AT-W6-22/34). Die Grenze gehört zum Batch
   über 100 Geräte (`BATCH_MAX`): ≤ 2 s bei 100 000 und bei 1 000 000
   Einträgen. Hält er sie nicht, senkt die Umsetzung den Deckel nicht still —
   er ist Teil des Vertrags —, sondern stoppt mit Entscheidung E1. Kein
   stilles Timeout: Die Antwort nennt je Gerät ein Ergebnis. Zur selben
   Messung gehört die Wirksamkeitsregel, die ohne Index die Kette liest:
   Audit-Liste mit 25 Einträgen ≤ 1 s, Audit-Export mit 500 Zeilen ≤ 2 s
   (§3.1.4) — ohne diese Grenzen bliebe die teuerste Abfrage ungemessen.
2. **„Die Detailseite zeigt Einträge eines anderen Geräts mit gleicher
   RustDesk-ID.“**
   *Gegenmittel:* exakte Nachfilterung und ein DB-Test mit zwei UUIDs an einer
   ID. Ohne diesen Test gilt die Seite als nicht abgenommen.
3. **„Teilerfolg verwirrt: der Bediener hält 3 von 5 für ‚alle‘.“**
   *Gegenmittel:* sechs Zähler und je Gerät eine Zeile mit Grund und
   Eintragsnummer; `ledgerFailed` und `updateFailed` getrennt, weil nur eines
   von beiden einen Eintrag hinterlässt; mit Grund `zone` Abgewiesene und
   Gescheiterte bleiben ausgewählt; die Meldung ist nur grün,
   wenn `assigned = unique`; ohne Antwort heißt es „Ergebnis unbekannt“.
4. **„Die Haken werden später überbaut, weil die Grenzen nicht dokumentiert
   sind.“**
   *Gegenmittel:* Ports/Verträge und Abnahmekriterien stehen hier; Wave 6 baut
   keine Env/Timer/Tabellen, die später zurückgebaut werden müssten.

### 10.5 Was die Reflexion geändert hat

- **Übernommen:** exakte Identitätsfilterung, Kettenabbruch statt Weiterprobieren,
  Cap + Mess-AT, gemeinsame `assignRule`, Split in Zeile + Sammelleiste,
  Performance- und DOM-Zero-Leak-Tests.
- **Bewusst akzeptiert:** Eintrag-vor-Update ist nicht atomar (bestehende
  Regel); seit dem Veto zeigt die Wirksamkeitsregel den Rest an (§3.1.4, E2);
  Personensperren-Restfenster; Teilstring-Auditfilter bleibt, bis eine
  Messung eine Änderung rechtfertigt.
- **Geändert gegenüber der Wave-5-Discovery:** „Heartbeat-Verlauf“ entfällt aus
  dem Detailumfang (die Kette trägt ihn nicht); `devices-row.tsx` ist eine neue
  Datei, kein Bestand; `ROADMAP.md` bleibt unverändert (kein Mehrwert für die
  hohen Phasen).

### 10.6 Zweite Reflexion nach dem Gegen-Audit (Stage 2)

**Plan-Zusammenfassung:** Nach dem Angriff aus `docs/wave-6-egm-veto.md`
trägt der Blueprint vier Änderungen am Umfang — bedingte Updates auf allen
Wegen, eine Wirksamkeitsregel statt eines Ergebnis-Eintrags, ein eigener
Leser mit exakten Prädikaten und eine an die Kettenlänge gebundene Messung —
und die Reparatur der Adresswechsel-Kennzahl als Stufe 0.

**🔍 Experten-Linse**

- Die Wirksamkeitsregel ist die kleinste aller Alternativen: kein zweiter
  Eintrag je Gerät, keine Transaktion über Anker-Prüfung und Update.
- Stufe 0 (a) ist ein Lesefehler mit grünem Test. Kein Feld, keine Migration.
- Keine Vereinfachung gefunden für den Rest der Wirksamkeitsregel: Eine
  Transaktion um Eintrag und Update hieße, die Anker-Prüfung unter der
  Transaktion zu halten (E2).

**🕳️ Blind-Spot-Scan**

| Kategorie | Status | Hinweis |
| --- | --- | --- |
| Error paths | ⚠️ | Nach Beginn immer `200` mit Ergebnis und Grund je Gerät; Nachlese-Regel nach Append- und Update-Fehlern; `ledgerFailed` (kein bestätigter Eintrag) und `updateFailed` (Eintrag als Versuch) getrennt. „Eintrag ja, Update unbekannt“ bleibt sichtbar, nicht heilbar (E2). |
| Testing | ⚠️ | 36 Abnahmetests geplant, 0 ausgeführt (Zero-Code). Ein bestehender Test war untreu und wird ersetzt. E2E läuft nicht im CI, nur lokal. |
| Security | ✅ | Sitzung vor Formprüfung, exakte Prädikate, Grundcodes, Feldtafel. Das fehlende Budget bleibt bewusst offen (E3). |
| Performance | ❌ | Jeder Eintrag zählt die Kette zweimal; kein Index auf Payload-Feldern; die Zählung der Versuche liest die Kette. Messung AT-W6-22/26/34, Stopp vor Stufe 8. |
| Dependencies | ✅ | Keine neue Abhängigkeit. |
| State | ✅ | Nur Payload-Felder; alte Einträge bleiben lesbar; bei E6 ja folgt der Tag der Zeile dem Eintrag. |
| Concurrency | ⚠️ | Bedingte Updates auf allen Wegen. Ein begonnener Batch läuft nach Abbruch der Verbindung weiter; eine zweite Anfrage während des Laufs ergibt für bearbeitete Geräte `conflict` oder `refused`, im engen Wettlauf zwei Versuche (AT-W6-36). |
| Operational | ⚠️ | `tsc --noEmit` steht in keinem Skript und in keinem CI-Schritt (V-26); Stufe 9 verlangt es im Protokoll. |

**🌐 3D-Blick**

- **[near]** `assignEffect` ist eine reine Funktion mit vier Zeilen; der Test
  kommt vor dem Code.
- **[middle]** Der Detail-Leser liegt in `features/devices`; die Seite
  importiert nichts Schreibendes aus `features/admin`.
- **[far]** Ohne Mandanten-Scoping (E5) und ohne Rücknahme (E4) vergrößert ein
  Batch die Wirkungsräume. Beides sind Entscheidungen des Eigentümers, keine
  Aufgaben von Wave 6 — aber der Batch macht sie dringlicher.

**😈 Advocatus Diaboli**

1. **„Die Messung scheitert an der langen Kette, und Wave 6 baut trotzdem
   weiter.“** → Stufe 7 ist ein Stopp: E1 vor Stufe 8.
2. **„Die Adresswechsel-Reparatur wird als Nebenbefund mitgenommen und nie
   belegt.“** → eigener Abnahmetest über den echten Meldebau; der untreue
   Test entfällt.
3. **„Das Urteil über die nachgeschärfte Fassung ist ein Selbstfreispruch.“**
   → Das Urteil fällt die Gegenprüfung durch das zweite Modell (Veto-Dokument,
   §11), nicht der Autor der Nachschärfung.

**📋 Ergebnis der Reflexion**

- **Übernommen:** Stufe 0, Stopp bei Stufe 7, Grundcodes, Deckel, eindeutig
  benannter Mandant, exakte Links, Sitzung vor Formprüfung.
- **Bewusst akzeptiert:** Rest der Wirksamkeitsregel (E2), kein Budget (E3),
  kein Mandanten-Scoping (E5), Pille ohne Frist.
- **Plan-Status:** überarbeitet.

**Zweite Runde — Angriff auf die erste Nachschärfung.** Der Angriff auf die
Nachschärfung ergab 13 Punkte (V-32 bis V-44 im Veto-Dokument,
§11.1). Übernommen und geändert: prüfen vor dem Entdoppeln (§3.1.2, §3.1.3,
§3.1.7), sechs Zähler statt einem `failed` (§3.1.2, §3.1.4, §3.1.6), Grundcodes
nicht in der Kette (§3.1.3, §7), Grenze des Batches am Deckel festgemacht
(§10.4, AT-W6-22/34), vier Kennungen benannt (§3.2.1), Payload-JSON der
Detailseite ausdrücklich (§3.2.3, §7), Heartbeat-Pfad als eigener Test je
E6-Fassung (§9 Stufe 0, AT-W6-35), `no-store`-Pfad und die ungeprüfte
Laufzeitbehauptung korrigiert (§3.2.1), Auswahl nach Grund (§3.1.6),
Zellen-Entschärfung des Exports (§6 T12), XSS-Abnahmereihe (§6 T11). Widerlegt
mit Beleg: der Vorwurf, der UUID-Filter der Sitzungsliste brauche eine Änderung
der Sicht (§3.2.2). Bewusst akzeptiert: der Protokoll-Umfang der Haken in §4 ist
Planungsauftrag, kein Code.

**Nachtrag beim Gegenlesen der Endfassung.** Zwei eigene Fehler der Nachschärfung
sind behoben: (1) Die Regel für eine unerwartete Ausnahme legte immer
`not_attempted` fest. Fällt sie nach dem schon geschriebenen Eintrag eines Geräts,
trug dieses Gerät einen Eintrag und wurde trotzdem als „nicht versucht“ gezählt —
die Zählformel und der Batch-Filter wichen ab. Die Regel richtet sich jetzt nach
dem Stand des Eintrags (§3.1.2, §3.1.3 Schritt 7, §3.1.5, AT-W6-27, V-45).
(2) AT-W6-9 behauptete, ein Batch mit Kettenfehler habe keinen Eintrag; das gilt
nur, wenn schon der erste Eintrag scheitert. Die Zeile unterscheidet jetzt die
beiden Fälle. (3) Die Felderliste in §7 nannte vom Akteur nur Name und Rolle;
`actorOf` schreibt fünf Felder, darunter `os_user`. Die Liste ist vollständig,
und AT-W6-17 prüft gegen sie.

**Dritte Runde — Angriff aus zwei Richtungen auf die zweite Fassung.** Das
Gegenmodell auf der Abnahmeliste und ein Reviewer ohne Vorwissen auf beiden
Dokumenten verwarfen die Fassung mit 21 Punkten (V-47 bis V-67 im
Veto-Dokument, §11.2; der Kern von V-47 ist am Code widerlegt). Übernommen und
geändert: Jeder Fehler beim Anhang beendet den Batch, und die Nachlese-Regel
unterscheidet „kein Eintrag“, „Eintrag ohne Bestätigung“ und „Nachlesen
scheitert“ (§3.1.3, §3.1.5, AT-W6-27/28); nach einem Update-Fehler wird die
Gerätezeile nachgelesen (§3.1.3, §3.1.5); sieben Grundcodes mit Tabelle je
Ergebnis (§3.1.3); die Wirksamkeitsregel zählt die Versuche (§3.1.4,
AT-W6-26); Erfolg meldet die Oberfläche nur bei `assigned = unique` (§3.1.6,
AT-W6-11); die Messung prüft das Ergebnis des Batches (AT-W6-22/34); die
CSV-Abnahme nennt sechs Zeichen und jede Freitextspalte (§6 T12, AT-W6-26);
der Teilstring-Satz am Audit-Filter stimmt (§3.2.2); Dateigrößen werden am
Importgraphen gemessen (§3.3, AT-W6-20); Sitzungsmeldungen erscheinen auf der
Detailseite gar nicht (§3.2.2, §3.2.3, §7); der Lauf unter Störung hat einen
eigenen Test (§3.1.6, AT-W6-36).

**Vierte Runde — Reflexion der zweiten Nachschärfung.** Eigene Funde beim
Gegenlesen: (1) Der Blueprint nannte `device.id` „Geräte-UUID“ und schrieb, der
Export führe sie so. Am Code führt die Spalte „Geräte-UUID“ des Geräte-Exports
`device.device_uuid` — die Kennung des Clients
(`console/src/features/devices/deviceExport.ts:23`, `:41`). Vier Werte haben
jetzt vier Namen (§0, §3.2.1). (2) „E6 ja“ schrieb für jedes Gerät vor,
obgleich nur aktive Geräte Sitzungsmeldungen in die Kette bringen (V-72). (3)
Ein Heartbeat trägt keine Nonce; der Vertragsentwurf hatte deshalb weder
Wiederholungssperre noch Obergrenze. Schlüssel und Grenze sind jetzt derselbe
Mechanismus über den bestehenden Index (§9 Stufe 0 (b)).

**🔍 Experten-Linse**

- Die Nachlese-Regel ist der kleinste Weg zur Wahrheit ohne Transaktion über
  Anker und Update (E2 bleibt): zwei Nachlese-Abfragen, nur im Fehlerfall.
- Die Obergrenze der Heartbeat-Einträge kostet keine Struktur: Der bestehende
  eindeutige Index ist die Sperre, ein Index-Lookup steht vor dem teuren
  Anhang.
- Keine Vereinfachung für die sieben Grundcodes gefunden: weniger würde
  vorübergehende von alarmierenden Fehlern nicht trennen.

**🕳️ Blind-Spot-Scan**

| Kategorie | Status | Hinweis |
| --- | --- | --- |
| Error paths | ⚠️ | Die Nachlese-Regel deckt Append- und Update-Fehler ab. Bleibt: „Eintrag ja, Update unbekannt“ (`UPDATE_UNCONFIRMED`) und „Nachlesen der Kette scheitert“ (`LEDGER_UNCONFIRMED`) — beides wird als unbelegt gemeldet, nicht als „nichts geändert“. |
| Testing | ⚠️ | 36 geplant, 0 ausgeführt. Die Nachlese- und Störungsfälle brauchen Datenbanktests mit eingespritzten Fehlern; E2E nur lokal. |
| Security | ⚠️ | Rollenliste und 401/403 sind getrennt (AT-W6-1); Passkey-Abbruch ohne zweiten Versand (AT-W6-2); `no-store` und Sitzung-vor-Form werden an der Antwort gemessen (AT-W6-31). |
| Performance | ❌ | Unverändert die offene Stelle: Zählung pro Eintrag, kein Index, Versuche zählen, gedeckelte Heartbeat-Einträge. Messung AT-W6-22/26/34. |
| Dependencies | ✅ | Keine neue Abhängigkeit. |
| State | ✅ | Bei E6 ja folgt der Tag der Zeile dem Eintrag; ein Kollisionsschlüssel kann keinen fremden Eintrag sperren. |
| Concurrency | ⚠️ | Server führt den Batch nach Abbruch zu Ende; zweite Anfrage während des Laufs siehe oben. Im engen Wettlauf entstehen zwei Versuche, ehrlich als „einer von n“ gezeigt. |
| Operational | ⚠️ | `LEDGER_UNCONFIRMED`/`UPDATE_UNCONFIRMED` verlangen einen Blick ins Audit-Log; die Meldung verlinkt dorthin. |

**🌐 3D-Blick**

- **[near]** `assignEffect` bleibt eine reine Funktion (vier Zeilen) und
  nimmt die Zahl der Versuche; der Test kommt vor dem Code.
- **[middle]** Die Detailseite lädt Sitzungsmeldungen gar nicht: ein Leser
  weniger, zwei Abschnitte aus der Kette, Sitzungen aus der Sicht.
- **[far]** Die Nachlese-Regel macht Fehler erklärbar, nicht unmöglich. E4
  und E5 werden durch den Batch dringlicher, nicht kleiner.

**😈 Advocatus Diaboli**

1. **„Die dritte Nachschärfung, wieder 20 Punkte — wann ist es genug?“** →
   Die Schwelle steht vor der Gegenprüfung fest: kein offener Blocker und kein
   offener Major. Findet die Prüfung einen neuen, ist das Urteil REJECT.
2. **„Das Nachlesen trifft denselben Schaden, der den Anhang brach.“** →
   Dann heißt das Ergebnis `LEDGER_UNCONFIRMED`, der Batch stoppt, und niemand
   sagt „nichts geändert“.
3. **„Der Bediener sendet nach abgerissener Verbindung sofort erneut.“** →
   Für bearbeitete Geräte ergibt das `conflict` oder `refused`, ohne Wirkung;
   im engen Wettlauf zwei Versuche, offen gezeigt.
4. **„E6 ja lässt ein Gerät 24 Einträge am Tag schreiben.“** → Gedeckelt,
   messbar, und ohne E6 null. Die Entscheidung bleibt beim Eigentümer.

**📋 Ergebnis der Reflexion**

- **Übernommen:** Nachlese-Regel, Zeile nachlesen, sieben Grundcodes, Versuche
  zählen, vier Namen, kein Sitzungsmeldungs-Leser, Heartbeat-Vertrag, Lauf
  unter Störung.
- **Bewusst akzeptiert:** Rest der Wirksamkeitsregel (E2), kein Budget (E3),
  kein Mandanten-Scoping (E5), Pille ohne Frist, zwei Versuche im engen
  Wettlauf, verspäteter Heartbeat-Eintrag um bis zu einer Stunde (E6 ja).
- **Plan-Status:** überarbeitet. Das Urteil fällt die Gegenprüfung
  (Veto-Dokument, §12), nicht der Autor der Nachschärfung.

**Fünfte Runde — Abgleich der Abnahmeliste gegen Blueprint und Code.** Jede
Zeile von Teil I wurde gegen den Vertragsabschnitt gelesen, der sie trägt, und
gegen den Code, den sie zitiert. 22 Zeilen sind neu gefasst, AT-W6-36 ist neu,
und der Abgleich ergab sechs eigene Funde (V-73 bis V-78 im Veto-Dokument,
§11.3): (1) Die Wirksamkeitsregel gehörte zur Messung, ohne eine Grenze zu
haben (§3.1.4, §10.4, AT-W6-22). (2) Dass der Batch das Kettenschloss nicht
über mehrere Geräte hält, war nur aus der Messung erschlossen; ein Pool-Doppel
hält den Batch jetzt an, und `pg_locks` wird in der Pause gelesen (§3.1.8,
§9 Stufe 7, AT-W6-22). (3) Die Endung der Mandanten-UUID konnte bei
gleichnamigen Mandanten gleich sein; die Liste verlängert sie, bis sich die
Bezeichnungen unterscheiden (§3.1.6, AT-W6-29). (4) Die XSS-Reihe ließ die
sechs Freitextfelder aus, die der Client meldet (§6 T11, AT-W6-17). (5)
AT-W6-33 verlangte einen Teilstring-Vergleich zwischen Konsole-IDs — den es
nicht geben kann, weil eine UUID eine andere nur als ganze enthalten kann; die
fremden Einträge tragen jetzt dieselbe RustDesk-ID (AT-W6-33). (6) Ein
bestehender Unit-Test des CSV-Exports assertet richtig, aber über einen immer
wahren Bedingungsausdruck (Info, kein Beweismangel; §3.1.8, V-78).

**🔍 Experten-Linse**

- Die Grenzen für Audit-Liste und Export sind zwei Zeilen in einer Messung,
  die ohnehin ansteht — kein vierter Messlauf.
- Das Pool-Doppel ist das Muster der bestehenden Tests, keine neue Testhilfe.

**🕳️ Blind-Spot-Scan**

| Kategorie | Status | Hinweis |
| --- | --- | --- |
| Error paths | ⚠️ | Unverändert: „Eintrag ja, Update unbekannt“ bleibt sichtbar, nicht heilbar (E2). |
| Testing | ⚠️ | 36 geplant, 0 ausgeführt. Der Lock-Test braucht eine zweite Verbindung und ein Doppel, das den Lauf anhält. |
| Security | ⚠️ | Die Client-Felder sind Teil der XSS-Reihe; der immer wahre Ausdruck im CSV-Test bleibt bis Stufe 3 (V-78). |
| Performance | ❌ | Unverändert offen, jetzt mit Grenzen für die Wirksamkeitsregel. Messung AT-W6-22/26/34. |
| Dependencies | ✅ | Keine neue Abhängigkeit. |
| State | ✅ | Keine Änderung an Zuständen oder Feldern. |
| Concurrency | ⚠️ | Unverändert: zwei Versuche im engen Wettlauf, ehrlich als „einer von n“. |
| Operational | ⚠️ | `tsc --noEmit` weiter ohne Skript und ohne CI-Schritt; Stufe 9 verlangt es im Protokoll. |

**🌐 3D-Blick**

- **[near]** AT-W6-17 und AT-W6-29 nennen die Felder, in die das Markup
  geschrieben wird; ein Test ohne Feldliste findet nichts.
- **[middle]** Die Abnahmeliste zitiert Code-Stellen; jede ist in dieser Runde
  am Code nachgelesen.
- **[far]** V-78 ist ein Hinweis auf den Testbestand unter dem neuen Code:
  Tests, die richtig sind, aber schwer lesbar. Stufe 3 räumt ihn mit auf.

**😈 Advocatus Diaboli**

1. **„36 Abnahmezeilen sind unbedienbar.“** → Die Gruppen in §8 sind der
   Index, die Spalte „Falsifikation“ nennt je Zeile die Bedingung, an der sie
   bricht.
2. **„Wer prüft, dass die Zeilen Code zitieren, den es gibt?“** → Die
   Gegenprüfung dieser Fassung mit Code-Zugriff (Veto-Dokument, §12).

**📋 Ergebnis der Reflexion**

- **Übernommen:** alle sechs Funde; V-78 als Aufgabe der Stufe 3, nicht als
  Änderung dieser Stage.
- **Bewusst akzeptiert:** die offenen Punkte E1 bis E6 wie in der vierten
  Runde.
- **Plan-Status:** überarbeitet. Das Urteil fällt die Gegenprüfung
  (Veto-Dokument, §12), nicht der Autor der Nachschärfung.

---

## 11. Nicht-Ziele und Handover

**Wave 6 ist nicht:** ein Deploy, ein Tag, ein Merge nach `main`, eine
Migration, eine neue Tabelle, ein neues Feld, eine Aufweichung der
Personensperre, ein Remote-Kommando, eine Patch-/Softwareverteilung, eine
Benachrichtigungszustellung, eine Selbstbedienungsroute oder ein Monatslauf.
An der Kette ändert sich nur der Heartbeat-Eintrag aus Stufe 0, und nur wenn
der Eigentümer ihm zustimmt (E6).

**Handover an die Wave-6-Umsetzung:** Dieser Blueprint ist die Vorgabe; das
Veto-Urteil aus `docs/wave-6-egm-veto.md` gehört dazu. Die Umsetzung beginnt
mit Stufe 0 (Adresswechsel-Kennzahl) und Stufe 1 (`assignRule.ts`), stoppt nach
Stufe 7, wenn die Messung scheitert, und endet mit den Gates aus §9. Die
Abnahmeliste steht in `docs/ACCEPTANCE_TESTS.md`, Teil I; jede Zeile nennt
Nachweis und Falsifikation. Die Haken aus §4 sind ausdrücklich Wave 7+ und
nicht Teil der Wave-6-Abnahme.

**Entscheidungen des Eigentümers** (Text im Veto-Dokument, §14): **E6** vor
Stufe 0 — meldet der Heartbeat einen Adresswechsel in die Kette? **E1**
spätestens nach Stufe 7 — ein Index, wenn die Messung die Zeitgrenzen nicht
hält? **E2** bis **E5** dürfen offen bleiben und sind keine Voraussetzung der
Abnahme: Rest der Wirksamkeitsregel (E2), Budget je Akteur (E3), Rücknahme
einer Zuordnung (E4), Mandanten-Scoping (E5).

**Diese Stage hat:** nur Dokumente geändert, keine Tests ausgeführt, keinen
Code angefasst, nichts deployed, nichts getaggt. Der Nachweis dieser Stage ist
der Zero-Leak-Lauf und der Diff-Scope.

---

## 12. Änderungsprotokoll der Nachschärfung (Stage 2)

Die Funde stehen mit Beleg in `docs/wave-6-egm-veto.md`. Hier steht nur, wo
sich der Blueprint geändert hat.

| Veto-ID | Was sich geändert hat | Abschnitt |
| --- | --- | --- |
| V-01 | Einzelweg und Sperren/Freigeben schreiben bedingt; der Verlierer erhält 409 mit Eintragsnummer | §1.1, §3.1.3, §3.3 |
| V-02 | Wirksamkeitsregel in Audit-Liste, Audit-Export und Detailseite | §3.1.4, §3.1.8, §3.2.3 |
| V-03 | Eigener Leser mit exakten Prädikaten; kein Limit vor dem Filter | §3.2.2, §3.2.4 |
| V-04 | Identität als Tripel aus RustDesk-ID, Geräte-UUID und Zone | §3.2.2, §6 T5 |
| V-05, V-06 | Adresswechsel-Kennzahl immer leer; Stufe 0 repariert Leser und Meldebau | §1.1, §1.2, §3.2.5, §9 |
| V-07 | Messung an die Länge der Kette gebunden; Stopp vor den E2E-Tests | §1.3, §9 Stufe 7 |
| V-08 | Validierung in zwei Stufen: `400` nur vor dem ersten Gerät, danach Ergebnis je Gerät | §3.1.2, §3.1.7 |
| V-09, V-10 | Grundcodes je Kettenfehler; nach Beginn immer `200` | §3.1.3, §3.1.7 |
| V-11, V-12 | Deckel 100 je Anmeldung; Mandant in der Rückfrage eindeutig benannt | §3.1.6, §3.1.7 |
| V-13 | Sitzungsprüfung vor der Formprüfung; `cache-control: no-store` | §3.2.1, §3.2.4 |
| V-14 | Links mit drei Parametern; exakte Filter | §3.2.3 |
| V-15 | Kein Budget als Restlücke benannt (E3) | §1.2, §6 T13 |
| V-16 | Batch-Filter Pflicht; Zählregel | §3.1.8 |
| V-17 | Haken B1: Fenster teilbar, Index-Verstoß ist kein Kettenfehler, „mindestens einmal“, Flutgrenze, Allowlist | §4.1 |
| V-18 | Haken B2: eigener Guard, Passkey ohne Einladung, `endOtherSessions` | §4.2, §5 |
| V-19 | Haken B3: Mandantenfilter, Grenze, Idempotenzschlüssel, kein Dateiname | §4.3, §7 |
| V-20 | Kein Mandantenbezug im Rollenmodell benannt (E5) | §3.2.5, §5 |
| V-21 bis V-28 | Beschriftung, Zähler, Wortlaut, Tests, Typprüfung, Lock-Fairness | §3.1.6, §3.1.8, §9, §10.6 |
| V-29 bis V-31 | Leerzustand mit Grund, Frist der Pille, Grenzen des Angriffs | §3.2.3, §3.2.5, Veto-Dokument §1 |
| V-32 | Erst auf UUID-Form prüfen, dann entdoppeln; `unique` zählt Ergebnisse | §3.1.2, §3.1.3, §3.1.4, §3.1.7 |
| V-33 | Grenze des Batches gehört zum Batch über 100 Geräte; kein still gesenkter Deckel | §9 Stufe 7, §10.4 |
| V-34 | Payload-JSON der Detailseite ausdrücklich benannt | §3.2.3, §7 |
| V-35 | Grundcodes stehen nicht in der Kette und nicht im Payload-Vertrag | §3.1.3, §7 |
| V-36 | Vier Kennungen der Geräte namentlich getrennt | §3.2.1, §3.2.2 |
| V-37 | `failed` getrennt in `ledgerFailed` und `updateFailed`; sechs Zähler | §3.1.2, §3.1.4, §3.1.6, §3.1.8 |
| V-38 | Heartbeat-Pfad als eigener Test in einer Fassung je E6 | §3.1.8, §3.2.5, §9 Stufe 0 |
| V-39 | *widerlegt:* die Sicht `verbindung` führt `device_uuid` bereits | §3.2.2 |
| V-40 | Zusatzspalte des Audit-Exports läuft durch die Zellen-Entschärfung | §6 T12 |
| V-41 | Auswahl danach nennt den Grund `state` | §3.1.6, §6 T7, §10.4 |
| V-42 | `no-store` für die Detailseite; der Laufzeitkopf wird gemessen, nicht behauptet | §3.2.1 |
| V-43 | XSS-Abnahmereihe für Detailseite, Auswahlliste und Rückfrage | §6 T11, §7 |
| V-44 | *bewusst akzeptiert:* Protokoll-Umfang der Haken bleibt Planungsauftrag | §4, §10.6 |
| V-45 | Unerwartete Ausnahme nach dem Stand des Eintrags eingeordnet (`not_attempted` ohne Eintrag, `update_failed` mit Eintrag) | §3.1.2, §3.1.3, §3.1.5 |
| V-46 | Felderliste des Payload-Vertrags war unvollständig: fünf Akteursfelder statt Name und Rolle | §7 |
| V-47 | Passkey-Abbruch: keine zweite Anfrage, 403 bleibt; Wiederholung als Test (*Kern am Code widerlegt*) | §3.1.6, §3.1.7, AT-W6-2 |
| V-48 | Kanarienwert je verbotener Klasse; positive Schlüsselprüfung gegen die Feldtafel | §6 T9, §7, AT-W6-10/17 |
| V-49 | Erfolg nur bei `assigned = unique`; `conflict` eigener Zähler | §3.1.6, §6 T7, AT-W6-11 |
| V-50 | Die Messung prüft das Ergebnis des gemessenen Batches | §9 Stufe 7, AT-W6-22 |
| V-51 | CSV: sechs Zeichen × jede Freitextspalte; Kopf und Zeile gleiche Spaltenzahl | §6 T12, AT-W6-26 |
| V-52 | Teilstring-Satz am Audit-Filter korrigiert | §3.2.2, AT-W6-32 |
| V-53 | Dateigrößen exakt (290/220/160); Einmaligkeit über den Importgraphen | §3.3, §9 Stufe 4, AT-W6-20 |
| V-54 | `no-store` wird an der Antwort gemessen, nicht am Ort des Setzens | §3.2.1, AT-W6-31 |
| V-55 | Wirksamkeitsregel zählt die Versuche (`attempts`) | §3.1.4, AT-W6-26 |
| V-56 | Sitzungsmeldungen auf der Detailseite waren undefiniert; sie werden gar nicht geladen | §3.2.2, §3.2.3, §7 |
| V-57 | AT-W6-29 mit gleichartigen Mandanten | AT-W6-29 |
| V-58 | Veto-Dokument fehlte; jetzt `docs/wave-6-egm-veto.md` | Veto-Dokument |
| V-59 | Heartbeat-Eintrag ohne Vertrag; Vertrag in Stufe 0 (b) | §7, §9 Stufe 0 (b) |
| V-60 | Append-Fehler nach dem COMMIT: Nachlese-Regel und `LEDGER_UNCONFIRMED` | §3.1.2, §3.1.3, §3.1.5, §3.1.7 |
| V-61 | Felderlisten vollständig (`conn_id`, `event`, Client-Kennung im Base64-Alphabet) | §3.2.1, §7 |
| V-62 | Beide UUIDs unter eigenen Namen; Hostname führt zur Detailseite | §0, §3.2.1, §3.2.3, §3.3 |
| V-63 | AT-W6-33 mit kollidierenden Kennungen; Sperre in `pg_locks` sichtbar | AT-W6-22/33 |
| V-64 | AT-W6-1: Rollenliste, 401 und T8 | §3.1.3, §6 T8, AT-W6-1 |
| V-65 | Fehlerklassen-Tabelle; Grundcode für den Rest | §3.1.3, §3.1.5, AT-W6-28 |
| V-66 | Auswahl nach 4xx und bei unbekanntem Ergebnis; Server nach Abbruch; teilweise Parameter | §3.1.6, §3.1.7, §3.2.3, AT-W6-18/36 |
| V-67 | Falsche Verweise und Widerspruch in AT-W6-34 | §9 Stufe 7, AT-W6-34 |
| V-68 | Teilstring-Satz in §3.2.2 (*eigener Fund*) | §3.2.2 |
| V-69 | „E6 ja“ ohne Obergrenze; Schlüssel je Gerät und Stunde | §6 T6/T15, §9 Stufe 0 (b) |
| V-70 | Update im Zweifel: Gerätezeile nachlesen | §3.1.3, §3.1.5, AT-W6-27 |
| V-71 | CSV-Klausel leer für den Audit-Export; jetzt jede Zelle, jede Freitextspalte | §6 T12, AT-W6-26 |
| V-72 | „E6 ja“ nur für aktive Geräte | §9 Stufe 0 (b), AT-W6-35 |
| — | *Eigener Fund der zweiten Nachschärfung:* „Geräte-UUID“ ist am Code `device.device_uuid` (Exportspalte), nicht `device.id`; vier Namen festgelegt | §0, §3.2.1, §3.2.3, AT-W6-13 |
| V-73 | *eigener Fund:* Wirksamkeitsregel in der Messung ohne Grenze; jetzt Audit-Liste ≤ 1 s, Audit-Export ≤ 2 s | §3.1.4, §3.1.8, §9 Stufe 7, §10.4, AT-W6-22/26 |
| V-74 | *eigener Fund:* Kettenschloss im Batch nur erschlossen; jetzt `pg_locks` in der Pause, Pool-Doppel für den Ablauf | §3.1.8, §9 Stufe 7, AT-W6-22 |
| V-75 | *eigener Fund:* Endung der Mandanten-UUID konnte gleich sein; Liste verlängert sie | §3.1.6, AT-W6-29 |
| V-76 | *eigener Fund:* XSS-Reihe ohne die sechs Freitextfelder des Clients | §6 T11, AT-W6-17 |
| V-77 | *eigener Fund:* AT-W6-33 verlangte einen unmöglichen Teilstring-Vergleich zwischen Konsole-IDs; jetzt dieselbe RustDesk-ID | AT-W6-33 |
| V-78 | *eigener Fund (Info):* bestehender CSV-Test mit immer wahrem Bedingungsausdruck; ersetzt in Stufe 3 | §3.1.8, §9 Stufe 3 |
| V-79 | *eigener Fund (dieser Run):* CSV-Entschärfung prüft nicht LF (`\n`) und Semikolon (`;`) — deutsche Excel-Locales | §6 T12, §7, AT-W6-26 |
| V-80 | *eigener Fund (dieser Run):* Detailseite `readDeviceHistory` zählt Versuche ohne Seitenlimit bei 1M Einträgen | §9 Stufe 7, AT-W6-22 |
| V-81 | *eigener Fund (dieser Run):* Heartbeat-Adresswechsel nutzt `device.id` statt Identitäts-Tripel (RustDesk-ID, Geräte-UUID, Zone) | §9 Stufe 0 (b), §7, AT-W6-35 |
