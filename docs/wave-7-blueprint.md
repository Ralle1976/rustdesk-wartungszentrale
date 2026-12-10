# Wave 7 — Blueprint: Zuordnung zurücknehmen und Erweiterungshaken

Domänen-Landkarte nach Wave 6 · Stage 1 (Zero-Code) · Fleet-Job
`job-mxhiay6b-23f162` · Stand 2026-12-10 · Basis: `main` @ `7270bb1`.

**Geltung:** Dieses Dokument ist der Plan für die nächste Code-Welle. Es
ändert nichts am bestehenden Stand; wo es den Stand beschreibt, beschreibt es
ihn so, wie er belegt ist (Codestellen, Messprotokolle, Belegdokumente). Die
Umsetzung folgt erst, wenn der Eigentümer diesen Blueprint freigibt.

**Begriffe:** „Kette" = `ledger_entry` (append-only, SHA-256-verkettet,
externer Anker). „Gerätezeile" = `device` (veränderlich, nur über bedingte
Updates aus der Konsole). „Tripel" = `rustdesk_id` + `device_uuid` + `zone`
als Identität eines Geräts über alle Einträge. „Rücknahme" = Aufhebung einer
bestehenden Zuordnung Gerät↔Mandant.

---

## 0. Warum diese Welle, und warum jetzt

Der Wave-6-Blueprint sagt es selbst (§3.1.5): „Eine Rücknahme mit eigenem
Ketteneintrag ist Wave-7-Arbeit und dort **vor jedem weiteren Ausbau**
vorzuziehen (E4 im Veto-Dokument)." Das Veto-Dokument (§14, E4) benennt die
Lücke: „Fehlzuordnung ist nur über eine neue Zuordnung zu korrigieren" — und
eine neue Zuordnung ist nach der geltenden Regel unmöglich, weil nur
**wartende** Geräte zuzuordnen sind und kein Weg ein zugeordnetes Gerät
zurück in „wartend" bringt. **Eine Fehlzuordnung ist heute endgültig.**

Der Wettbewerbs-Vergleich (§3) zeigt, dass RustDesk Server Pro und
Tactical RMM beide genau dieses Umziehen/Rücknehmen heute anbieten. Die
Rücknahme ist damit kein nettes Extra, sondern der größte einzelne
Funktionsabstand zu beiden Vergleichsprodukten — und sie ist mit der
bestehenden Architektur **ohne Schema-Bruch** umsetzbar, wenn man sie an die
richtige Invariante bindet (§4.2).

---

## 1. Ist-Check (`main` @ `7270bb1`, as-built)

Die unabhängige Abnahme dieses Standes liegt in
`docs/wave-6-abnahme-cross-audit.md` (alle Gates grün auf diesem Knoten,
Blueprint↔Code↔Proof-Abgleich ohne Abweichung). Hier nur das, was Wave 7
trägt oder nicht trägt.

### 1.1 Was der Kern heute trägt (belegt)

| Mechanismus | Stelle | Trägt für Wave 7 |
| --- | --- | --- |
| Reine Zuordnungsregel `assignVerdict(device, tenant)` | `console/src/features/devices/assignRule.ts` | Muster für die reine Rücknahme-Regel; „Nur wartende Geräte" bleibt unverändert |
| Eintrag zuerst, Zeile danach, bedingtes Update, 409 mit Eintragsnummer | `console/src/features/admin/devices.ts:158–183` (Einzelweg), `:225–231` (Sperren/Entsperren) | exakt dasselbe Muster für die Rücknahme |
| Zustände `pending` / `active` / `disabled`; Freigabe nur mit Mandant | `console/src/features/admin/devices.ts:205` | Rücknahme adressiert genau die Zustände mit Mandant-Bindung |
| Kettenwächter-Muster „billig vor teuer": Index-Lookup vor dem Anhang | `console/src/features/devices/endpoints.ts` (`firstEntry`, Heartbeat-Stunde) | dasselbe Muster für den Sitzungs-Guard der Rücknahme |
| Aktionstyp-Liste pflegt sich selbst | Migration `20261210100000_ledger_counter`, Trigger-Zeilen „INSERT … ON CONFLICT DO NOTHING" | neuer Typ `device_unassign` registriert sich beim ersten Anhang — **keine Migration** für die Audit-Filterliste |
| Wirksamkeits-Leser der Audit-Seite | `console/src/features/audit/service.ts:288,308` (filtert `type = 'device_assign'`) | Erweiterung um den zweiten Typ ist eine Liste, kein neuer Leser |
| Rollen und Step-Up über alle Änderungen | dieselben `requireFresh`-Pfade | Rücknahme erbt sie ohne neue Permission-Keys |

### 1.2 Was der Kern nicht trägt — die Schieflagen

1. **E4, die Endgültigkeit der Fehlzuordnung** — der Kern dieser Welle (§4).
2. **Der Sitzungs-Mandant steht nicht im Eintrag.** Die Sitzungsansicht löst
   den Mandanten zur **Lesenzeit** über die Gerätezeile auf
   (`console/src/features/devices/sessions.ts:189`, `LEFT JOIN tenant t ON
   t.id = d.tenant_id`). Solange ein Gerät mit Sitzungsnachweisen seinem
   Mandanten ewig zugeordnet bleibt (heutiger Stand), ist das eine saubere
   Invariante. Sobald eine Rücknahme existiert, würde eine naive Rücknahme
   die Mandanten-Spalte **alter Sitzungsnachweise nachträglich leeren** —
   Geschichte würde umgeschrieben. Wave 7 löst das nicht mit einem neuen
   Schema, sondern mit einer Regel, die genau diesen Fall verhindert (§4.2);
   die echte Lösung (Mandanten-Snapshot im Sitzungseintrag) ist als Haken B4
   vorbereitet (§5.4).
3. **E2** — Eintrag vor Zeile ist nicht atomar; die Wirksamkeitsregel ersetzt
   die Transaktion. Akzeptiert, unverändert auch für die Rücknahme gültig.
4. **E3** — kein Ratenlimit je Akteur; Restlücke T13. Haken B5 (§5.5).
5. **E5** — kein Mandanten-Scoping im Rollenmodell; jede Rolle sieht alle
   Mandanten. Vorarbeit im Haken B3 (§5.3).
6. **Mess-Gates an Hardware gebunden** — die 2 000-ms-Batch-Grenze ist auf
   Datenträgern mit `fsync` ≥ ~7 ms unentscheidbar (NVMe-Beleg:
   `docs/proof/wave-6/fleet-job-mxhds4q2-0cdc36.md`); die drei
   Eigentümer-Optionen (Grenze anpassen, Dauerhaftigkeitsmodell, Hardware)
   sind unentschieden. Keine Wave-7-Arbeit, bleibt offen.

---

## 2. Domänen-Landkarte

### 2.1 Die Arbeitsfälle Ende-zu-Ende

| Nr. | Arbeitsfall | Wo er heute steht | Zustand |
| --- | --- | --- | --- |
| W1 | Gerät meldet sich (Heartbeat, Inventar) | Gerätezeile wird geführt; wartende Geräte erscheinen in `/geraete` | **trägt** |
| W2 | Sitzung läuft (Verbindung, Datei, Alarm) | `SESSION`-Einträge, nur für freigegebene Geräte (`endpoints.ts`: `state !== 'active'` → übersprungen) | **trägt** |
| W3 | Adresse wechselt | `SESSION`-Eintrag je Stunde (E6), Kennzahl in der Liste | **trägt** (seit Wave 6) |
| W4 | Einzel-Gerät einem Mandanten zuordnen | `assign` (`devices.ts:130`), Zeilenknopf, CLI | **trägt** |
| W5 | Sammel-Freigabe wartender Geräte | `assign_batch` (≤ 100, sechs Zähler, sieben Grundcodes, Wirksamkeitszeile) | **trägt** (seit Wave 6) |
| W6 | Gerät sperren / entsperren | `set_state` (`device_disable`/`device_enable`) | **trägt** |
| W7 | **Zuordnung zurücknehmen** | **fehlt** — Fehlzuordnung ist endgültig | **Kern dieser Welle (§4)** |
| W8 | Nachweise lesen: Geräteliste, Detailseite, `/sitzungen`, `/audit`, CSV/JSON-Exporte | alle Leser der Kette | **trägt** |
| W9 | Kommandozeile: Nachweise und Notfall (Gerätesperre, Audit) | `console/src/cli/main.ts` | **trägt** |
| W10 | Personen: Passkeys, SSO-Verknüpfung entziehen/wiederherstellen | `/benutzer` | **trägt** (seit Wave 5) |
| W11 | Kettenintegrität prüfen (Zähler, Kopf, Anker) | Audit-Seite, `verifyLedger` | **trägt** (E1) |
| W12 | Mandant eines aktiven Geräts mit Historie wechseln | fehlt; scheitert an §1.2-2 | **Haken B4 (§5.4), nicht diese Welle** |
| W13 | Proaktiv benachrichtigt werden (offline, Adresswechsel) | fehlt | **Haken B1 (§5.1)** |
| W14 | Person verwaltet eigene Passkeys/Sitzungen selbst | fehlt (nur Admin-Weg) | **Haken B2 (§5.2)** |
| W15 | Monatsnachweis je Mandant automatisch erzeugen | fehlt | **Haken B3 (§5.3)** |

### 2.2 Abdeckungsmatrix

| Arbeitsfall | bis Wave 5 | Wave 6 | Wave 7 (Plan) |
| --- | --- | --- | --- |
| W1–W4, W6, W8–W11 | ✔ | ✔ | ✔ |
| W5 Sammel-Freigabe | — | ✔ | ✔ |
| W7 Rücknahme | — | — | **✔ (Kern)** |
| W12 Mandantenwechsel mit Historie | — | — | Haken B4 |
| W13 Benachrichtigung | — | — | Haken B1 |
| W14 Selbstbedienung | — | — | Haken B2 |
| W15 Monatsnachweis | — | — | Haken B3 |

### 2.3 Lücken- und Randfall-Register

| Nr. | Fall | Behandlung |
| --- | --- | --- |
| LR-1 | Fehlzuordnung **vor** der ersten Sitzung (der Regelfall: falsch angehakt im Batch, falsches Gerät gewählt) | Kern §4 — Rücknahme möglich, Gerät wird „wartend" |
| LR-2 | Gerät **mit** Verbindungsnachweisen soll zurückgenommen werden | Kern §4.2 — **verweigert** (Invariante), klare Fehlermeldung; kein Umschreiben von Geschichte |
| LR-3 | Rücknahme eines **gesperrten** Geräts mit Mandant | Kern erlaubt sie: aus `disabled` wird ebenfalls `pending`. Begründung: ein gesperrtes Gerät **ohne** Mandant wäre eine Sackgasse — die Freigabe verlangt einen Mandanten (`devices.ts:205`). Der Nutzlast-Zweig `previous_state` dokumentiert den Ausgangszustand; Sperre und Rücknahme stehen als getrennte Vorgänge in der Kette. |
| LR-4 | Wettlauf Rücknahme ↔ gleichzeitige Änderung (Zuordnung, Sperre) | bedingtes Update wie everywhere, 409 mit Eintragsnummer — AT-geprüft |
| LR-5 | Wettlauf Rücknahme ↔ Sitzungsmeldung in der Luft (§4.9, E7) | akzeptiertes Fenster, Reihenfolge aus der Kette rekonstruierbar |
| LR-6 | Gleichnamige Mandanten im Rücknahme-Dialog | wie im Batch (Wave 6, AT-W6-29-Gruppe): Zusatz im Namen; Randfall bleibt an der Rückgabe­texte hängen |
| LR-7 | Rücknahme im CLI mit UUID-Anfang, der mehrere Geräte trifft | CLI verweigert wie `device lock` bei Mehrdeutigkeit — kein „erster Treffer gewinnt" |
| LR-8 | Gerät wechselt während der Rücknahme seinen Zustand per Heartbeat | Heartbeat ändert `state` nicht — kein Konfliktkanal |
| LR-9 | Rücknahme des Geräts, das gerade seine Adresse gewechselt hat | unabhängig: Adresswechsel-Eintrag bleibt in der Kette, Kennzahl bleibt beim Gerät; die Rücknahme löscht nichts |

---

## 3. Wettbewerbs-Benchmark (Refresh, öffentlich beobachtbar)

### 3.1 Was die Vergleichsprodukte heute können

| Produkt | Rücknahme/Umziehen der Zuordnung | Beleg (öffentlich) |
| --- | --- | --- |
| **RustDesk Server Pro** | Ja — der Geräte-Besitzer lässt sich direkt in der Geräteliste der Pro-Konsole ändern/entfernen; die Rechte-Dokumentation führt die entsprechenden Konsolen-Befugnisse | rustdesk.com/docs, „RustDesk Server Pro › Console" und „… › Permissions" |
| **Tactical RMM** | Ja — der Agent wird per „Edit Agent" in eine andere Site (Mandant) umgehängt; Sites sind die Mandantenebene | docs.tacticalrmm.com, FAQ/„Edit Agent" |
| **Action1 / Atera** | Endpunkt-Umhängen zwischen Sites/Gruppen ist Standard; ihre Stärke gegenüber uns ist zusätzlich **proaktive Alarmierung** (Offline-/Schwellwert-Alarme) — unser Haken B1 | Produkt-Dokumentation beider Anbieter (Alerting) |
| **Eigene Konsole (`main` @ `7270bb1`)** | **Nein** — Fehlzuordnung endgültig (E4); Ersatz: Gerät sperren (Behält Mandant) | `devices.ts:130–234`, keine Rücknahme-Aktion |

### 3.2 Der 15-Minuten-Substitutionscheck

*Frage: Könnte jemand unser Produkt heute durch eine Kombination aus
free/open Angeboten ersetzen?*

- **Roher RustDesk-Server (OSS, `hbbs`/`hbbr`)** hat überhaupt keine
  Konsole: keine Mandanten, keine Zuordnung, kein Protokollledger. Ersetzen
  kann er nur die Vermittlung, nicht einen einzigen Verwaltungs-Arbeitsfall
  (W1–W15).
- **Tactical RMM** deckt Zuordnung/Umhängen und Alarmierung ab, hat aber
  **keine manipulationsgesicherte, verkettete Nachweis-Kette** und keinen
  RustDesk-Client-Vertrag (Heartbeat/Sitzungs-Meldungen des RustDesk-Clients
  landen bei ihm nicht). Wer Nachweise braucht, ersetzt Tactical RMM nicht
  uns — und wer RustDesk fährt, braucht unsere Geräteschnittstelle.
- **RustDesk Server Pro** ist der nächste Wettbewerber: Umziehen ✔,
  Benachrichtigungen ✔ (Teil des Pro-Angebots), Audit ✔ in geringerer Tiefe
  (kein extern geankerter Hash-Verbund mit Export-Nachweisen). Er bleibt
  kostenpflichtig und closed; unser Abgrenzungsvorteil bleibt die
  **verifizierbare Nachweis-Kette** plus Eigen-Hosting ohne Pro-Lizenz.

### 3.3 Folgerung für Wave 7

Die Rücknahme (W7) ist die Funktion, die sowohl RustDesk Pro als auch
Tactical RMM heute haben und wir nicht — und sie ist die kleine, genau
umschriebene Lücke, deren Schließung **vor** jedem weiteren Ausbau (B1–B4)
steht. Die Benachrichtigung (B1) ist die nächstgrößte Lücke und folgt danach.

---

## 4. (A) Wave-7-Kernumfang: Zuordnung zurücknehmen

### 4.1 Ziel und Abgrenzung

**Ziel:** Ein berechtigter Akteur (Eigentümer, Admin, Techniker — mit
Step-Up wie beim Zuordnen) hebt die Zuordnung eines Geräts zu seinem Mandanten
auf. Das Gerät wird **wartend** (`pending`, Mandant leer) und kann danach
wieder zugeordnet werden — dieselbe Aktion wie bei einem neu gesehenen Gerät.

**Abgrenzung:**

- **Kein Batch-Rücknehmen.** Der Regelfall LR-1 ist ein einziges Gerät (falsch
  angehakt, falsches Gerät). Ein Sammel-Rücknehmen ist Haken-ware, wenn ein
  realer Bedarf auftritt — nicht auf Vorrat.
- **Kein Mandantenwechsel in einem Zug.** Wechsel = Rücknahme + Zuordnung,
  zwei Einträge, beide sichtbar. Der Ein-Stufen-Wechsel ist B4 (mit dem
  offenen Historie-Problem, §5.4) und wird hier bewusst nicht vorweggenommen.
- **Keine Änderung an Zuordnungs-, Sperr- oder Sitzungs-Regeln.** Die
  bestehenden Wege bleiben byte-gleich; die Rücknahme kommt als neuer Pfad
  daneben.

### 4.2 Die Sitzungs-Invariante (Kettenwächter)

**Invariante: Ein Gerät mit Verbindungs-Nachweisen bleibt seinem Mandanten
zugeordnet.**

Die Rücknahme prüft **vor** ihrem Anhang mit einem `EXISTS` über den
bestehenden Teilindex, ob für das Identitäts-Tripel **irgendein
Verbindungs-Eintrag** in der Kette steht — exakt das Prädikat der
Sitzungsansicht selbst:

```sql
art = 'SESSION' AND nutzlast->>'type' = 'connection'
   AND nutzlast->'reported'->>'id'   = <rustdesk_id>
   AND nutzlast->'reported'->>'uuid' = <device_uuid>
   AND nutzlast->'observed'->>'zone' = <zone>
```

Der Teilindex `ledger_entry_connection` (Migration `20261125140000_verbindung`,
`WHERE art = 'SESSION' AND nutzlast->>'type' = 'connection'`) macht das einen
billigen Index-Lookup, keinen Scan — dasselbe „billig vor teuer"-Muster wie
der Heartbeat. **Die Prädikatmenge ist bewusst eng** und sie ist **genau die
Menge der Leser, die den Mandanten über die Gerätezeile auflösen**: Die
Sitzungsansicht liest Verbindungs-Einträge allein (Migration
`20261125140000_verbindung`: „The view reads connection reports only"); die
Datei- und Alarm-Meldungen tragen den Mandanten in keinem Leser (ihre
Nutzlast hat kein Mandanten-Feld, und kein Leser join sie zur Gerätezeile),
und die Adresswechsel-Einträge (art `SESSION`, Typ `heartbeat`) erscheinen in
keiner Sitzungsansicht. Ein weiter gezogener Wächter würde jedes Gerät mit
Adresswechsel-Historie **dauerhaft** von der Rücknahme aussperren — der
Wächter schützt die Anzeige, er ist kein Verwendungsverbot.

Steht ein Verbindungs-Eintrag, wird die Rücknahme verweigert:

> „Dieses Gerät hat Verbindungsnachweise in der Protokollkette. Die Zuordnung
> lässt sich nicht zurücknehmen, weil die Mandanten-Angabe dieser Nachweise
> über das Gerät gelesen wird und sonst nachträglich leer wäre. Gerät
> stattdessen sperren, wenn es nicht mehr genutzt werden soll."

Damit bleibt die Mandanten-Auflösung über die Gerätezeile
(`sessions.ts:189`) **immer korrekt**: ein Gerät, dessen Zeile keinen
Mandanten trägt, kann per Bau keine Verbindungs-Nachweise haben. Kein Schema-
Zug, keine Migration, kein Umschreiben von Geschichte — die Invariante
macht die Lesenzeit-Auflösung zur beweisbaren Eigenschaft statt zur Falle.

**Falsifikation des Wächters (zwei Richtungen):** Entfernt man die Prüfung,
scheitert der AT zum Wächter: Rücknahme eines Geräts mit einer gesetzten
Verbindung gelingt dann, und `/sitzungen` zeigt die alte Sitzung ohne
Mandanten — genau das verbotene Umschreiben. Zieht man die Prüfung **zu
weit** (alle `SESSION`-Einträge statt nur Verbindungen), scheitert der
Gegen-AT: ein Gerät, das nur Adresswechsel-Einträge trägt, müsste ohne Grund
verweigert werden. Mit dem engen Wächter gilt beides nicht: echte
Verweigerung nur mit Verbindungs-Nachweisen, und die Kette trägt bei einer
Verweigerung keinen Rücknahme-Eintrag (der Eintrag kommt erst **nach** dem
Wächter, im Unterschied zum Zuordnungs-Weg — dort ist der Versuch selbst das
Protokoll; hier würde der Versuch keinen Sinn erfüllen, weil er niemals
wirksam werden darf. Begründung §4.4).

### 4.3 API-Vertrag

Neue Aktion `unassign` neben `assign` / `set_state` / `assign_batch` /
`create_tenant` in `console/src/app/api/admin/devices/route.ts`:

```
POST /api/admin/devices
  action: 'unassign'
  deviceId: <uuid>            // Geräte-UUID (Primärschlüssel), wie assign
```

Antwort (erfolgreich):

```json
{ "ledgerSeq": "1234", "deviceId": "…", "previousTenantId": "…", "state": "pending" }
```

Fehler: dieselben Formen wie `assign` — 400 (ungültige Kennung), 404
(Gerät unbekannt), 409 („Das Gerät wurde inzwischen verändert. Ihr Versuch
steht als Eintrag #…"), Verweigerung des Wächters und des Zustands als
`Refused` mit klarem deutschen Satz.

### 4.4 Serveralgorithmus

```
unassignDeviceTenant(ctx, me, {deviceId}):

  1.  Kennung prüfen (UUID_RE)                    → sonst 400
  2.  Gerät lesen                                 → sonst 404
  3.  reine Regel unassignVerdict(device):
        ok  ⇔ device.tenant_id gesetzt
              und device.state ∈ {active, disabled}
        sonst state-Grund („nicht zugeordnet")
      → sonst Refused
  4.  KETTENWÄCHTER: existiert ein Verbindungs-Eintrag
      zum Tripel (EXISTS über den Teilindex
      ledger_entry_connection, §4.2)?
      → ja: Refused (Satz aus §4.2), kein Anhang
  5.  Anhang: ADMIN-Eintrag type 'device_unassign' (§4.5)
  6.  bedingtes Update:
        updateMany({ where: { id, state: device.state },
                     data: { tenant_id: null, state: 'pending' } })
      count ≠ 1 → 409 „… Versuch steht als Eintrag #<seq>"
  7.  Rückgabe (§4.3)
```

Schritt 4 vor Schritt 5: Der Wächter entscheidet, **ob** der Versuch
überhaupt als Vorgang existieren darf. Das ist die eine Stelle, an der sich
die Rücknahme bewusst vom Zuordnungs-Weg unterscheidet (dort steht jeder
Versuch in der Kette, weil er ein Wirksamkeits-Protokoll für den Batch braucht).
Hier wäre ein stets erfolgloser Eintrag nur Lärm mit einer zweiten
Bedeutung von „Eintrag ohne Wirkung" — die Kette soll Vorgänge tragen, keine
verweigerten Anträge (verweigerte Anträge stehen im Audit-Log der Anwendung,
nicht in der Beweiskette).

Schritt 6 mit `state: device.state` als Bedingung fängt LR-4: jede
gleichzeitige Zuordnung, Sperre oder Rücknahme hat den Zustand bewegt, das
bedingte Update trifft keine Zeile, der Versuch steht als Eintrag und die
Antwort nennt seine Nummer — wie bei `assign` und `set_state`.

**LR-3 ist im Vertrag gelöst:** aus `disabled` wird ebenfalls `pending`
(zurück auf wartend), weil ein gesperrtes Gerät ohne Mandant sonst in einer
Sackgasse endete (`devices.ts:205` verlangt für die Freigabe einen Mandanten).
Der Nutzlast-Zweig `previous_state` dokumentiert den Ausgangszustand.

### 4.5 Ledger-Vertrag des Rücknahme-Eintrags

```jsonc
{
  "kind": "ADMIN",
  "payload": {
    "type": "device_unassign",
    "device": { "id": "…", "rustdesk_id": "…", "device_uuid": "…", "zone": "…" },
    "tenant": { "id": "…", "name": "…", "kind": "customer" },   // der entbundene Mandant
    "previous_state": "active" | "disabled",
    "actor": { /* wie bei device_assign */ }
  }
}
```

- **Identität über das Tripel** wie bei allen Admin-Geräte-Einträgen —
  `previous_tenant_id` entfällt bewusst: der entbundene Mandant steht als
  `tenant` im Eintrag, ein zweites Feld mit derselben Nummer wäre Lärm.
- **Der Typ registriert sich selbst** in `ledger_action_type` (Trigger der
  Migration `20261210100000_ledger_counter`) — kein Migrations-Schritt.
- **Kein `SESSION`-, kein `heartbeat`-Eintrag wird berührt**; die Rücknahme
  schreibt nur ihren eigenen ADMIN-Eintrag.

### 4.6 Wirksamkeit in Audit-Liste und Export

Der Wirksamkeits-Leser (`service.ts:288` Filter und `:308` SQL, jeweils
`type = 'device_assign'`) wird um `'device_unassign'` **ergänzt** (Liste,
kein neuer Leser; der Teilindex `ledger_entry_admin_assign` deckt beide, da
er nur auf `art = 'ADMIN'` filtert). Wirksamkeits-Text je Typ:

- `device_assign`: „Der Gerätezeile folgt der Eintrag." (heutiger Text)
- `device_unassign`: „Die Zeile ist wartend ohne Mandant." — gelesen wie
  beim Zuordnen: die Zeile nach dem Eintrag gegen die Erwartung prüfen.

Bezeichnung der Aktion im Audit (`auditLabels.ts`, Muster `device_assign:
'Gerät zugeordnet'`): **`device_unassign: 'Zuordnung zurückgenommen'`**;
der CSV-Export erhält dieselbe deutsche Bezeichnung über dieselbe Tabelle
(keine zweite Quelle).

### 4.7 Oberfläche

**Gerätezeile (`devices-row.tsx`, 194 Zeilen, Grenze 220):** neuer Knopf
„Zurücknehmen" neben Sperren/Entsperren, nur für Geräte mit Mandant
(`active`/`disabled`). Bestätigungsfrage im bestehenden Muster
(`question={…}`):

> „Zuordnung von Gerät <Name> an <Mandant> zurücknehmen? Das Gerät ist danach
> wartend und kann neu zugeordnet werden. Hat das Gerät bereits Sitzungen
> geführt (Verbindungsnachweise in der Kette), verhindert das die Rücknahme."

Ergebnis wie beim Zuordnen: Zeile aktualisiert sich (Zustand „wartend",
Mandant „—"), Fehler (409, Wächter) als klarer Satz. **Dateigrößen-Grenze
bleibt verbindlich** (AT-W7-…): überschreitet der Knopf die Grenze der Zeile,
wandert die Bestätigung in das bestehende Fragen-Modul, nicht in eine neue
Abstraktion.

**Geräte-Detailseite bleibt ohne Schreibknöpfe** (Wave-6-Entscheidung,
§3.2): sie bleibt lesend. Der Verlauf zeigt den Rücknahme-Eintrag, sobald er
existiert.

**CLI (`device unassign`)** — gleiche Regeln, gleiche Verweigerungen, wie
`device lock`/`device unlock`: RustDesk-ID + `--uuid`-Anfang; Mehrdeutigkeit
(LR-7) verweigert mit der Zahl der Treffer. Rendern wie `device_assign`
(`main.ts:185` Muster), Bezeichnung „Zuordnung zurückgenommen".

### 4.8 Ablauf

```
Akteur          Zeile/Kette                         Antwort
  │  „Zurücknehmen"                                  │
  ├──────────────────────────────────────────────────▶
  │             Kennung/Existenz/Regel ─▶ sonst Refused (400/404/state)
  │             KETTENWÄCHTER: Verbindung zum Tripel? ─▶ ja: Refused (Satz §4.2)
  │             ADMIN-Eintrag 'device_unassign' ──────▶ seq
  │             bedingtes Update (state war …?) ─▶ nein: 409 „Eintrag #seq"
  │                                                   │
  ◀───────────────────────── { ledgerSeq, state: 'pending' } ─┘
  │  Zeile: „wartend", Mandant „—"                    │
```

### 4.9 Grenzen, Teilfehler und die eine offene Entscheidung (E7)

- **E7 (neu, offener Punkt):** Zwischen Wächter (Schritt 4) und Zeilen-Update
  (Schritt 6) kann eine **bereits laufende** Sitzungsmeldung ihren Anhang
  vollziehen: ihr Lesen der Gerätezeile lag vor dem Update, ihr Anhang nach
  dem Rücknahme-Eintrag. Ergebnis: die Verbindungs-Meldung — und, falls in
  demselben Fenster eine Übertragung läuft, auch ihre Datei-/Alarm-Meldungen
  — steht eines Geräts, dessen Zeile nun keinen Mandanten trägt; die
  Ansicht zeigt diese Sitzung ohne Mandanten-Namen. **Bewusst akzeptiert**
  mit Begründung: Das Fenster umfasst nur die Meldungen, die in diesem
  Moment in der Luft sind (in der Regel eine Verbindung), beide Einträge
  stehen mit fortlaufender Nummer in der Kette (Rücknahme und Sitzung sind
  in ihrer Reihenfolge rekonstruierbar), und die Alternativen (Ledger-Sperre
  um die Rücknahme oder Sitzungs-Snapshot) sind Haken-ware (B4) bzw. ein
  Eingriff in den Kern. Der Eigentümer kann E7 später mit B4 zusammen
  entscheiden.
- **Die Rücknahme ist selbst umkehrbar** (erneut zuordnen), aber **nicht
  „rückgängig" im Sinne eines Widerrufs**: beide Vorgänge stehen als eigene
  Einträge in der Kette; es gibt kein „Löschen" eines Eintrags.
- **Kein Teil-Ergebnis wie im Batch:** Einzelaktion, ein Gerät, ein Ergebnis.
  Die sechs Zähler und sieben Grundcodes des Batches gelten hier nicht.

### 4.10 Tests (Plan, Ausführung in der Umsetzung)

Vollständige, falsifizierbare Liste in `docs/ACCEPTANCE_TESTS.md`, Teil II
(neu in der Umsetzung). Gruppen:

| Gruppe | Tests | Zweck (Kurzform) |
| --- | --- | --- |
| Regel & API | AT-W7-1..8 | Rollen (Observer/Auditor 403, Techniker mit Step-Up), 400/404, Zustands-Verweigerung (`pending`), LR-3 (aus `disabled` → `pending`), Antwortvertrag |
| Kettenwächter | AT-W7-9..11 | Rücknahme mit Verbindungs-Eintrag verweigert (Falsifikation §4.2), Gerät **ohne** Verbindungs-Eintrag geht durch — auch mit Datei-/Alarm- und Adresswechsel-Einträgen (Gegen-AT gegen den zu weiten Wächter), Verweigerung schreibt **keinen** Eintrag |
| Kette & Wirksamkeit | AT-W7-12..15 | Nutzlast-Form, Typ-Liste (`ledger_action_type` selbst gepflegt), Wirksamkeitszeile in Audit-Liste **und** Export, Bezeichnung „Zuordnung zurückgenommen" |
| Wettläufe | AT-W7-16..18 | 409 mit Nummer bei gleichzeitiger Zuordnung, bei Sperre, bei zweiter Rücknahme |
| Oberfläche | AT-W7-19..22 | Zeilenknopf + Rückfrage + Ergebnis, Detailseite zeigt Eintrag und bleibt lesend, CLI-Parität inkl. LR-7, Viewports 1440/1280/390 mit `assertCleanLayout` |
| Gates | AT-W7-23..25 | tsc/eslint/Unit/DB/Build/Zero-Leak, Diff-Scope (nur die benannten Dateien), Dateigrößen (Zeile ≤ 220, Panel ≤ 290 unverändert) |

Jeder Test nennt seine Falsifikationsbedingung (Pflicht wie in Teil I).

---

## 5. (B) Modular vorbereitete Erweiterungshaken (Wave 8+)

Die Haken B1–B3 sind im Wave-6-Blueprint (§4) bereits vollständig vertraglich
entworfen; sie gelten unverändert weiter, hier steht nur die **Schnitt zu
Wave 7** und die Reihenfolge. Neu benannt werden B4 und B5.

### 5.1 B1 — Benachrichtigung bei Offline und Adresswechsel (SMTP/Webhook)

Vertrag: Wave-6-Blueprint §4.1. **Schnitt zu Wave 7:** Der Leser der
Ereignisse findet alles über das Tripel — die Adresswechsel-Einträge (E6)
und die Heartbeat-Frische der Gerätezeile. Die Rücknahme ändert nichts an
dieser Quelle; sie **entfernt** ein Gerät aus dem Zustand, in dem B1
Alarme schicken würde (`pending`-Geräte sind keine Wartungsobjekte mehr).
Reihenfolge nach dem Kern: B1 ist die nächstgrößte Wettbewerbs-Lücke (§3.1,
Action1/Atera-Alarmierung).

### 5.2 B2 — Selbstbedienung für die eigene Person (Passkeys/Sitzungen)

Vertrag: Wave-6-Blueprint §4.2 (eigener Guard, `endOtherSessions`). Kein
Schnitt zum Kern dieser Welle.

### 5.3 B3 — Geplanter Monatsnachweis je Mandant (Vorarbeit für E5)

Vertrag: Wave-6-Blueprint §4.3 (geplanter Export je Mandant). **Vorarbeit
in dieser Welle:** keine Code-Vorarbeit, aber die Landkarte (§2) benennt
jetzt explizit, dass alle Nachweis-Leser über das Tripel mandantenfrei sind
und ein Mandantenfilter **als Einträge-Prädikat** (`tenant.id` in der
Nutzlast von `device_assign`/`device_unassign` und SESSION-Prädikaten über
die Gerätezeile je Stichtag) gebaut werden muss — genau die Stelle, an der
E5 (Mandanten-Scoping) später angreift.

### 5.4 B4 — Mandantenwechsel mit Historie (Sitzungs-Snapshot) — **neu**

**Problem (§1.2-2):** Die Sitzungsansicht löst den Mandanten zur Lesenzeit
über die Gerätezeile. Solange die Invariante von §4.2 gilt, ist das korrekt.
Ein Gerät, das **mit** Historie den Mandanten wechseln soll (W12), braucht
deshalb zuerst einen **Snapshot des Mandanten im Sitzungseintrag**:

- Neue `SESSION`-Anhänge tragen `observed.tenant {id, name}` (geschrieben
  aus der Gerätezeile im Meldebau — dieselbe Stelle, die heute `zone` und
  `device_state` setzt).
- Die Ansicht (`verbindung`) bevorzugt den Snapshot und fällt sonst auf die
  Gerätezeile zurück (alte Einträge bleiben korrekt, solange die Invariante
  hielt — und sie hielt: Rücknahme war mit Sitzungen verweigert).
- Erst mit Snapshot-bedeckter Historie wird die Rücknahme auch für Geräte
  **mit** Verbindungs-Nachweisen zulässig (der Wächter prüft dann „ist jeder
  Verbindungs-Eintrag mit Snapshot versehen?" statt „gibt es keinen").

**Offene Fragen an den Eigentümer (bewusst nicht in Wave 7 entschieden):**
Namens-Snapshot (eingefroren) oder ID-Snapshot (umbennungssichtbar)?
Migration der Ansicht in einem Wartungsfenster wie jede Migration.

### 5.5 B5 — Ratenlimit je Akteur (schließt E3)

Vertrag: Budget je Akteur und Zeitfenster an den Schreibwegen der Konsole
(`assign`, `assign_batch`, `set_state`, `unassign`, …). Der
Prozess-Budget-Mechanismus der Geräteschnittstelle (`admitAppend`) ist das
Vorbild; die Konsole braucht das Gegenstück mit denselben
Fail-closed-Eigenschaften. Kein Schnitt zum Kern außer: `unassign` gehört in
die Liste der gedrosselten Aktionen, sobald B5 gebaut wird.

### 5.6 Was Wave 7 für die Haken bewusst **nicht** tut

Keine SMTP-/Webhook-Anbindung, kein Nutzerselbstbedienungs-UI, kein
Geplanner-Job, kein Ansichts-Migration, kein Ratenlimit — und **kein**
Schema-Zug: Der Kern von Wave 7 kommt ohne Migration aus (die
Typ-Liste pflegt sich selbst, §4.5). Die Haken sind vertraglich vorbereitet;
ihr Bau ist eigene Welle mit eigenen Mess- und Abnahme-Gates.

---

## 6. RBAC (Schnitt dieser Welle)

Rücknahme erbt exakt die Zuordnungs-Rechte: **Eigentümer, Admin, Techniker**
mit Step-Up (`requireFresh`), Observer und Auditor → 403. Kein neuer
Permission-Key, keine neue Rolle. Die Haken tragen ihre Rechte-Matrizen in
ihren eigenen Verträgen (B1 konfigurieren: Eigentümer/Admin; B2: jede Person
auf sich selbst; B3: Eigentümer/Admin/Auditor lesen, System schreibt).

## 7. Threat-Model (neu durch Wave 7)

| Nr. | Risiko | Behandlung |
| --- | --- | --- |
| T19 | Rücknahme als Geschichts-Täuschung („ Gerät nie beim Mandanten gewesen") | Der Wächter (§4.2) verweigert jede Rücknahme mit Verbindungsnachweisen; die Rücknahme selbst steht als ADMIN-Eintrag mit Akteur in der Kette — Täuschung müsste die Kette fälschen, was das Kernmodell (Anker, Hash-Verbund) erkennt |
| T20 | Wettlauf Rücknahme ↔ in-flight Sitzung (LR-5/E7) | akzeptiertes Ein-Request-Fenster; Reihenfolge aus den Eintragsnummern rekonstruierbar; echte Lösung ist B4 |
| T13 | Missbrauch ohne Ratenlimit (aus dem Wave-6-Modell, E3) | unverändert offen; B5 |

## 8. Zero-Leak-Vertrag

Unverändert gültig wie im Wave-6-Blueprint (§7): keine Secrets, keine
absoluten lokalen Pfade, keine privaten IPs/Hostnamen, keine KI-Artefakte;
Test-Fixtures aus RFC 5737 (203.0.113.0/24) und `.test`-Namen; das Gate
`node scripts/zero-leak-check.mjs --worktree --history` mit 0 Befunden ist
Abschlussbedingung der Umsetzung. Dokumente auf Deutsch, Commits auf Englisch
(Conventional Commits), niemals `main` direkt.

## 9. Umsetzungsplan (nicht diese Stage)

| Stufe | Dateien (relativ zu `console/`) | Inhalt | Nachweis |
| --- | --- | --- | --- |
| 1 | `src/features/devices/unassignRule.ts` (neu), `src/features/admin/devices.ts` | reine Regel `unassignVerdict(device)`; `unassignDeviceTenant` mit Wächter, Anhang, bedingtem Update. Wenn `devices.ts` dadurch über 300 Zeilen wächst: die Batch-Fluss-Einheit bleibt in `deviceBatch.ts`, und der einzig neue Dienst folgt der bestehenden Datei­größen-Regel — aufteilen nach Feature, nicht nach Typ | Unit AT-W7-1..8, DB AT-W7-9..18 |
| 2 | `src/app/api/admin/devices/route.ts` | Aktion `unassign` (§4.3) | DB/E2E |
| 3 | `src/features/audit/service.ts`, `src/app/audit/auditLabels.ts` (+ Export-Labels) | Wirksamkeits-Typen ergänzen, Bezeichnung (§4.6) | DB AT-W7-12..15 |
| 4 | `src/app/geraete/devices-row.tsx`, Panel-Verdrahtung, `src/cli/main.ts` | Knopf + Rückfrage + Ergebnis, CLI `device unassign` (§4.7) | E2E AT-W7-19..22 |
| 5 | `console/e2e/16-geraete-unassign.spec.ts`, Proof-Ordner `docs/qa_visual_proof/wave7_geraete_unassign/` | E2E + visuelle Abnahme, Viewports | E2E |
| 6 | Gates | tsc, eslint, Unit, DB, E2E, Build, Zero-Leak, Diff-Scope | Protokoll in `docs/proof/wave-7/` |

**Keine Migration**, keine Änderung an `assignRule`, `assignEffect`, dem
Batch-Fluss, den Geräteschnittstellen oder der Sitzungsansicht.

## 10. Plan-Reflexion (4 Linsen)

### 10.1 Experten-Linse

Der simpelste Weg, E4 zu schließen, wäre ein Feld-Update ohne Ketteneintrag
gewesen — verworfen: jedes konsolen-seitige Schreiben steht in der Kette,
das ist die Identität des Produkts. Der zweit­simpelste wäre Rücknahme ohne
Wächter — verworfen nach dem Blind-Spot-Scan (§10.2): sie hätte die
Sitzungsansicht zu einer stillen Geschichtsschreibmaschine gemacht. Der
gewählte Weg (Wächter + eigener Eintrag + bedingtes Update) ist genau das
Muster, das die Konsole seit Wave 5 für jede Änderung benutzt; er führt
**kein** neues Konzept ein.

### 10.2 Blind-Spot-Scan

- **Leser-Rückwirkung gefunden und behandelt:** der JOIN der Sitzungsansicht
  über die Gerätezeile (§1.2-2) war der Blind-Spot schlechthin — er macht
  jede naive Rücknahme zur Historienfälschung. Ergebnis: Invariante +
  Verweigerung + B4 als ehrlicher Langfristweg.
- **Sackgasse `disabled` ohne Mandant** (LR-3): gefunden durch die Prüfung
  der Freigabe-Regel (`devices.ts:205`); Vertrag setzt Rücknahme immer nach
  `pending`.
- **CLI-Mehrdeutigkeit** (LR-7), **Heartbeat-Konfliktkanal** (LR-8 —
  existiert nicht, Zustand bleibt), **Adresswechsel-Wechselwirkung** (LR-9 —
  unabhängig) je geprüft.
- **Testbarkeit:** der Wächter ist ohne Wartezeit testbar (Sitzung vor der
  Rücknahme setzen), kein Sleep, kein Mock der Uhr nötig.
- **Operations:** keine Migration, kein Wartungsfenster, kein neuer
  Konfigurationswert — die Stufe 1–6 brauchen keinen Rollout-Hinweis.

### 10.3 3D-Blick

- **Nah (Code):** eine neue Regeleinheit, ein Dienst, eine Route-Aktion,
  eine Label-Zeile, ein Knopf, ein CLI-Verb. Alles additive Änderungen;
  bestehende Wege byte-gleich.
- **Mittel (Architektur):** die Invariante „Sitzungsnachweise ⟹ Zuordnung
  bleibt" ist ein **neues, benennbares Architekturgesetz**, das die
  Lesenzeit-Mandantenauflösung von Falle zu Eigenschaft macht. B4 ist der
  einzige gesetzte Ausweg und verlangt den Snapshot — die Reihenfolge
  „erst Invariante, später Snapshot" hält die Kette zu jedem Zeitpunkt
  konsistent.
- **Fern (Betrieb/Käufer):** Der Käufer-Vergleich (§3) schließt die
  sichtbarste Funktionslücke zu Pro-Produkten; die Nachweis-Versprechen der
  Verkaufsseite („jede Änderung steht in der Kette") bleiben nach der Welle
  wörtlich wahr — auch für die Rücknahme.

### 10.4 Advocatus Diaboli

- „Warum nicht gleich B4 (Snapshot) bauen, dann gäbe es keinen Wächter?" —
  Weil B4 eine Ansichts-Migration, einen Nutzlast-Zuwachs aller
  Sitzungseinträge und eine Eigentümer-Entscheidung über Namens-Snapshots
  verlangt, während der Wächter die echte Lücke (LR-1, Fehlzuordnung vor
  der ersten Sitzung) heute schließt. Erst der Kern, dann der Ausbau — der
  Wave-6-Blueprint schreibt genau diese Reihenfolge vor.
- „Warum darf der Wächter-versuch keinen Eintrag schreiben, wenn der
  Zuordnungs-versuch einen schreibt?" — Weil im Batch der Versuch
  Wirksamkeits-Protokoll für sechs Zähler ist; hier gäbe es nur
  Verweigerungs-Lärm in der Beweiskette. Unterschied begründet (§4.4),
  nicht stille Ausnahme.
- „Warum wird das nicht wieder ein Meta-Release?" — Das Harte Gesetz des
  Portfolios verlangt echtes Endnutzer-Feature: ein sichtbarer Knopf, ein
  CLI-Verb, ein neuer Ketten-Eintragstyp, ein Verhalten, das vorher
  **unmöglich** war (E4 endgültig → umkehrbar). Das ist kein Doku-Release.
- „Scheitern (Advocatus-Bestfall): Der Wächter ist zu streng und verweigert
  legitime Fälle." — Geprüft: der einzige legitime Rücknahme-Fall mit
  Sitzungen wäre der Mandantenwechsel (W12), und der ist bewusst B4. Für
  LR-1 (der Regelfall) bleibt der Wächter unsichtbar. Strengheit kostet
  hier nur den Fall, den wir ohnehin nicht haben.

### 10.5 Ergebnis der Reflexion

Übernommen: Wächter statt Schema-Zug, LR-3-Lösung (`disabled` → `pending`),
Kein-Eintrag-bei-Verweigerung, E7 als offene benannte Entscheidung statt
stiller Annahme, Batch-Rücknahme und Ein-Stufen-Wechsel abgelehnt (YAGNI).
Geändert gegenüber dem ersten Entwurf: Der Wächter stand ursprünglich
**nach** dem Anhang — die Reflexion (Blind-Spot: „Ketten-Eintrag einer
verweigerten Rücknahme") hat ihn vor den Anhang verschoben.
Geändert durch die Gegenprüfung (kalibrierte Snap-Gates, Protokoll im
Abnahme-Dokument, F-8/F-9): Der Wächter lautete zunächst „irgendein
`SESSION`-Eintrag" — die Attacke zeigte, dass Adresswechsel-Einträge (art
`SESSION`, Typ `heartbeat`) jedes Gerät mit Adresshistorie dauerhaft von der
Rücknahme ausgesperrt hätten; das Prädikat ist jetzt exakt das der
Sitzungsansicht (`art = 'SESSION' AND type = 'connection'`, §4.2), mit
Gegen-AT gegen die zu weite Fassung. Ebenfalls geschärft: E7 nennt jetzt die
in der Luft befindlichen Meldungen (Verbindung, ggf. Datei/Alarm) statt
„genau eines Eintrags".

## 11. Nicht-Ziele und Handover

- **Nicht in Wave 7:** B1–B5, Mandantenwechsel mit Historie, Batch-Rücknahme,
  Ratenlimit, Mandanten-Scoping, jede Änderung an Zuordnungs-, Sperr-,
  Sitzungs- oder Anker-Wegen, jede Migration.
- **Offen beim Eigentümer nach dieser Welle:** die drei Mess-Gate-Optionen
  (§1.2-6), E7 + B4 zusammen entscheiden, Reihenfolge B1 → B2/B3.
- **Handover der Umsetzung:** Protokoll in `docs/proof/wave-7/`, neue
  Abnahmetests in `docs/ACCEPTANCE_TESTS.md` (Teil II), CHANGELOG- und
  README-Eintrag im selben Arbeitsgang (aus der Wave-6-Abnahme gelernt:
  Doku-Drift sofort, nicht später).

## 12. Änderungsprotokoll

| Fassung | Änderung |
| --- | --- |
| Stage 1 (2026-12-10) | Erster Entwurf: Landkarte W1–W15, LR-1..9, Benchmark-Refresh, Kern §4 (Wächter-Invariante), Haken B1–B5, E7, Reflexion |
| Stage 1 + Gegenprüfung (2026-12-10) | Wächter-Prädikat auf die Menge der Sitzungsansicht eng geführt (F-8: Adresswechsel-Einträge hätten sonst dauerhaft ausgesperrt), Gegen-AT gegen den zu weiten Wächter ergänzt, E7-Fensterformulierung präzisiert (F-9) |
