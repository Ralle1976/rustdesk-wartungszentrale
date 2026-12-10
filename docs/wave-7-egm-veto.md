# Wave 7 — Cross-Family EGM und Lücken-Veto (Stage 2, Zero-Code)

Fleet-Job `job-mxhjet4d-40cf73`, Branch `fleet/job-mxhjet4d-40cf73`, Stand
2026-12-10. Geprüfter Stand: Blueprint `docs/wave-7-blueprint.md` aus Stage 1
(Basis `main` @ `7270bb1`, Stage-1-Job `job-mxhiay6b-23f162`, inkl. dessen
Gegenprüfung F-8/F-9). Dieses Dokument, die Nachschärfung des Blueprints und
die Präzisierung des SPEC_WALL-Schnitt-Absatzes entstehen im selben
Änderungssatz. Die Stage ändert keine Zeile Produktcode, führt keinen Build,
keinen Test und kein E2E aus.

## 0. Urteil

Das Urteil ist gestaffelt, weil es zwei Fassungen gibt. Die Schwelle stand vor
der Gegenprüfung fest (wie in Wave 6): `PASS_FOR_STAGE_3` nur, wenn in der
letzten Fassung kein Blocker und kein Major offen ist und jeder verbleibende
Minor als Aufgabe mit Test- oder Abschnittsbezug im Umsetzungsplan steht.

| Fassung | Angreifer | Urteil |
| --- | --- | --- |
| Eingereichte Fassung (Stage 1 + Gegenprüfung F-8/F-9) | Modell B (subq-savant-1.4), Dokumente; Orchestrator-Audit gegen Code | `REJECT_NEEDS_REWORK`: 1 Blocker, 6 Major, 6 Minor, 2 Info (§4, §5) |
| Nachgeschärfte Fassung (dieser Änderungssatz) | Modell B (snap-latest, kalibrierte Gates); kontextblinder Reviewer | **PASS_FOR_STAGE_3** — kein Blocker, kein Major offen; E7 bleibt als **vollständig benannte** Restlücke mit Eigentümer-Vorbehalt stehen; alle Minors haben Abschnitts- oder Testbezug |

E7 wird nicht „wegfixiert": Der Wettlauf Wächter ↔ in-flight
Sitzungsmeldung bleibt ohne Ketten-Sperre. Geändert wird seine
**Folgenliste** — sie ist jetzt vollständig, der Dialog warnt, die AT-Sequenz
prüft ihn samt Wiederzuordnung, und der Eigentümer kann ihn mit B4 zusammen
entscheiden. Das ist der Unterschied zwischen einer stillen Annahme und einer
abgenommenen Grenze.

## 1. Umfang, Methode und Grenzen

**Umfang.** Angegriffen wurden `docs/wave-7-blueprint.md` und der
Wave-6/7-Schnitt-Absatz von `docs/SPEC_WALL.md`. Code wurde nur gelesen:
`assignRule.ts`, `admin/devices.ts`, `devices/endpoints.ts`,
`devices/sessions.ts`, `devices/messages.ts`, `audit/service.ts`
(`attachAssignEffects`), `app/audit/auditLabels.ts`,
`app/api/admin/devices/route.ts`, `app/geraete/devices-row.tsx`, die
Migrationen `20261125140000_verbindung` und `20261210100000_ledger_counter`.
Jede Zeilenangabe in diesem Dokument wurde gegen den Code von `main` @
`7270bb1` nachgelesen.

**Methode.** Vier Runden, wie in Wave 6:

1. **Modell B, Runde 1** (subq-savant-1.4, andere Anbieterfamilie als der
   Blueprint-Autor, `reasoningEffort: minimal`): die fünf Kernpunkte
   Wächter-Prädikat, E7-Folgen, Dialog/Sperre, Wächter-Kosten,
   Auditierbarkeit der Verweigerung — je mit Befund-Urteil.
2. **Modell B, Runde 2** (dasselbe Modell): Arbeitsfälle, Benchmark-Ehrlichkeit,
   RBAC-Symmetrie, Threat-Ergänzung, Haken-Austauschbarkeit, Diff-Scope.
   Ein Vollangriff (beide Dokumente, 240-s-Fenster) lief wie in Wave 6 in das
   Zeitlimit; deshalb zwei Teilangriffe. Metadaten: 2 Läufe, ~18k bzw. ~21k
   Tokens, zusammen unter einem Cent.
3. **Kalibrierte Snap-Gates** (subq-snap-latest, drittes Modell): fünf
   Ja/Nein-Fragen mit `noul`-Skala zur Angriffslogik — alle fünf über 0,996
   bestätigt (P1 0,9988, P2 0,9984, P3 0,9967, P4 0,9974, P5 0,9973; 239 ms).
4. **Manueller Orchestrator-Audit** (dieser ZCode-Run): jede Blueprint-Behauptung
   mit Codebeleg nachgeprüft, jeder Befund vor Übernahme falsifiziert.

Der kontextblinde Reviewer (Runde 5, leerer Kontext, nur beide Dokumente)
kommt aus der Familie des Autors — auf diesem Knoten sind Qwen, MiniMax und
DeepSeek als Subagent-Anbieter nicht registriert (Provider-Fehler je Läufen;
Beleg im Job-Protokoll). Sein Wert ist wie in Wave 6 der leere Kontext; seine
Befunde wurden vor Übernahme gegen den Code falsifiziert. Die
Fremdfamilien-Anforderung des Auftrags erfüllt Modell B über subq.

**Grenzen des Angriffs.**

- Nichts wurde ausgeführt: kein Lauf, keine Messung, kein Test. Alles, was
  hier „belegt" heißt, ist am Quelltext belegt, nicht am Verhalten.
- Modell B erhielt Dokumente plus gezielte Fragen, nicht die vollständige
  Codebasis; seine Aussagen zu Code-Effekten wurden in Runde 4 gegen den
  Quelltext geprüft.
- Kein Pentest gegen ein laufendes System, keine Lastprüfung, kein
  Browsertest. Die visuelle Abnahme bleibt der Umsetzung vorbehalten.

## 2. Zahlen

| Runde | Angriff | Sicht | Befunde |
| --- | --- | --- | --- |
| 1 | Modell B (savant), 5 Punkte | Blueprint (Teilangriff Kern) | 1 Blocker, 4 Major |
| 2 | Modell B (savant), 6 Punkte | Blueprint + SPEC_WALL (Teilangriff Landkarte/Haken) | 3 Major, 3 Minor |
| 3 | snap-latest, 5 kalibrierte Gates | Angriffslogik aus Runden 1–2 | 5/5 bestätigt (noul > 0,996) |
| 4 | Manueller Orchestrator-Audit | Dokumente + Code | 2 Info, 3 Vor-Befunde der Runden bestätigt, §4.6-Index-Beleg geprüft (ohne Befund) |
| 5 | Kontextblinder Reviewer | nur beide Dokumente | siehe §7 |

Insgesamt 11 Angriffspunkte aus den Modell-Runden plus eigene Funde der
Runde 4. Alle Befunde der Runden 1–2 wurden in Runde 4 am Code geprüft; keiner
wurde widerlegt. Drei Hypothesen des Orchestrator-Audits fielen der eigenen
Falsifikation zum Opfer (Mandanten-Löschweg existiert nicht als
Produktfunktion; Batch-Rücknahme ist bewusst Nicht-Ziel; `disabled`-Rücknahme
ist über die Sackgassen-Begründung von LR-3 gedeckt — der Befund betraf nur
die Dialog-Offenlegung, nicht die Regel).

## 3. Blocker (B7-01)

| ID | Beleg am Code | Folge | Änderung |
| --- | --- | --- | --- |
| B7-01 | `messages.ts:64` lässt `action` **optional** (`z.enum(['new','close']).optional()`); die Sicht `verbindung` (Migration `20261125140000_verbindung`) filtert `WHERE action IN ('new','close') AND conn_id IS NOT NULL`. Das Wächter-Prädikat in §4.2 prüft nur `art`, `type` und das Tripel. | Ein Verbindungs-Eintrag **ohne** `action` erfüllt den Wächter, erscheint aber **nie** in `/sitzungen`. Die Behauptung „exakt das Prädikat der Sitzungsansicht" (§4.2) ist falsch; ein Gerät kann dauerhaft von der Rücknahme ausgesperrt sein, obwohl die Sitzungsansicht nichts zeigt — dieselbe F-8-Familie wie in der Stage-1-Gegenprüfung, nur eine Ebene tiefer (innerhalb der Verbindungs-Einträge). Die Verweigerungsmeldung („hat Verbindungsnachweise") widerspricht dann sichtbar der leeren Ansicht. | §4.2: Wächter-Prädikat um die beiden Sicht-Klauseln ergänzt (`action IN ('new','close')`, `conn_id IS NOT NULL` — letztere ist per Schema garantiert, wird aber gespiegelt, damit Guard und Sicht textgleich begründbar bleiben); Gegen-AT gegen den zu **eng** gefassten alten Prädikat (AT-W7-11, mit action-losem Eintrag). |

## 4. Major (B7-02 bis B7-08)

| ID | Beleg | Folge | Änderung |
| --- | --- | --- | --- |
| B7-02 | `sessions.ts` (Lesenzeit-Join `LEFT JOIN tenant t ON t.id = d.tenant_id`); §4.9 nennt nur „Sitzung ohne Mandanten-Namen". | E7-Folgenliste unvollständig: (a) Nach Wiederzuordnung an einen **neuen** Mandanten zeigt `/sitzungen` die verwaiste Sitzung unter dessen Namen — Fehlzuschreibung, nicht nur fehlende Anzeige. (b) Der in-flight Verbindungs-Eintrag blockiert alle künftigen Rücknahmen dauerhaft (Wächter), obwohl der Betreiber „keine Sitzung" sieht. Gerade der LR-1-Regelfall (zuordnen, ausprobieren, zurücknehmen) ist ein wahrscheinliches Fenster. §4.2-Formulierung „**immer** korrekt" ist damit falsifiziert (P2: noul 0,9984). | §4.9/E7 vollständig umgeschrieben (beide Folgen benannt, wahrscheinliches Fenster LR-1 genannt); §4.2-„immer" auf „immer — außer im benannten E7-Fenster" präzisiert; Dialog warnt (§4.7); AT-W7-19 Sequenz Rücknahme→Wiederzuordnung→Ansicht ergänzt; Eigentümer-Vorbehalt E7 + B4 bleibt. |
| B7-03 | §4.7-Dialogtext; LR-3 (aus `disabled` wird `pending`); Gegenstück schon im Code: Sperren-Dialog „Meldungen dieses Geräts kommen dann nicht mehr ins Protokoll" (`devices-row.tsx:158`). | Zwei still verschwiegene Folgen im Dialog: (1) bei `disabled`-Geräten hebt die Rücknahme **die Sperre** auf (wartend ≠ gesperrt), (2) ein wartendes Gerät meldet **keine** Sitzungsnachweise mehr (T21). Der Akteur bestätigt „Zuordnung zurücknehmen" und entsperrt bzw. schaltet die Überwachung still ab. | §4.7: Dialogtext nennt vorherigen Zustand und beide Folgen explizit (Muster des Sperren-Dialogs); AT-W7-22 ergänzt. |
| B7-04 | §4.2 „billiger Index-Lookup, keinen Scan"; Teilindex `ledger_entry_connection` trägt **keine** Nutzlast-Spalten; Mess-Gate fehlt in §4.10. | Für ein Gerät **ohne** Verbindungs-Einträge (der Regelfall LR-1) muss `EXISTS` alle Zeilen des Teilindex gegen die Nutzlast-Prädikate prüfen — linear im Verbindungsanteil der Kette, bei 100k/1M Einträgen unbeantwortet (Vorbild V-07: ungebundene Kosten ohne Messung war Wave-6-Major). | §4.2: Kostenbehauptung auf „Teilindex statt Vollscan, aber **linear im Verbindungsanteil**" präzisiert; Mess-Gate AT-W7-23 (Muster `wave6-perf.db.test.ts`, Grenzen an 100k/1M gekoppelt) in §4.10 und §9 Stufe 6; Ausweichoption (Ausdrucks-Teilindex über das Tripel = eine Migration, Eigentümer-Entscheid) benannt. |
| B7-05 | §4.4: „verweigerte Anträge stehen im Audit-Log der Anwendung" — ein dauerhaft lesbares Anwendungs-Audit-Log existiert nicht (die Audit-Seite liest ausschließlich die Kette, `service.ts:288/:308`). | Falsche Begründung: verworfene Rücknahmen (Wächter, Zustand) hinterlassen **keine** dauerhafte Spur — anders als 409-Konflikte, die nach dem Anhang als Eintrag stehen. Für einen Auditor ist die Asymmetrie so nicht erklärbar; wiederholte Wächter-Probes sind unsichtbar (E3). | §4.4: Begründung korrigiert — Verweigerung vor dem Anhang hinterlässt auf **allen** Einzelwegen (auch Zuordnung) keine dauerhafte Spur, die Kette trägt nur wirksame oder nach dem Anhang gescheiterte Vorgänge; Erkennung wiederholter Versuche ist B5-Arbeit (§5.5); §7/T19-Tabelle nennt die Grenze. |
| B7-06 | §2.1 (W1–W15), §2.3 (LR-1..9). | Fehlende reale Abläufe: Ausscheiden/Großreinemachen eines Geräts (Decommissioning), gestohlenes/verlorenes Gerät, jahrelang unbemerkte Fehlzuordnung, verschwundener Mandant. Ohne Zeilen im Register wird jede davon zur Implementierungs-Rückfrage. | §2.1: W16 (Decommissioning), W17 (gestohlen/verloren), W18 (spät entdeckte Fehlzuordnung) als geführte Fälle ergänzt; §2.3: LR-10 (Mandanten-Zeile fehlt — Produkt hat keinen Löschweg, nur Hand-Eingriff: Rücknahme verweigert mit 404-artigem Grund statt Absturz, §4.4 Schritt 2a). |
| B7-07 | §3.1/§3.3 ohne Nachher-Qualifikation. | Benchmark-Versprechen nach Wave 7 übertrieben: jedes produktiv genutzte Gerät (mit Verbindungs-Nachweisen) bleibt nicht zurücknehmbar — nur „frisch zugeordnete" Geräte; RustDesk Pro und Tactical RMM hängen jedes Gerät um. §0-Zusammenhang („größter einzelner Funktionsabstand") gilt nur für die keine-Historie-Menge. | §3.1: Eigene Zeile erhält den Nachher-Zustand „teilweise — nur ohne Verbindungsnachweise (Rest: B4)"; §3.3: Folgerung nennt die Restlücke ausdrücklich. Ehrliche Reifegrade statt marketing-tauglicher Halbwahrheit. |
| B7-08 | §7 (T19, T20, T13); `endpoints.ts:108` (`state !== 'active'` → übersprungen). | T21 fehlt: Rücknahme als **stille Überwachungs-Abschaltung** — ein wartendes Gerät meldet nichts mehr in die Kette (nur der Zähler `notAppended` sieht es), während der RustDesk-Client weiterläuft. Kette und UI zeigen den Zustandswechsel zwar mit Akteur; wer nur die Sitzungsansicht kennt, sieht eine Stille, die wie ein Ausfall aussieht. | §7: T21 ergänzt mit Behandlung (Dialog-Warnung B7-03, Ketteneintrag mit Akteur, Sichtbarkeit des wartenden Zustands, Rate-Budget B5); §4.7-Dialog nennt die Folge. |

## 5. Minor und Info (B7-09 bis B7-13)

| ID | Stufe | Inhalt | Änderung |
| --- | --- | --- | --- |
| B7-09 | Minor | §6 RBAC: Die Symmetrie „wer zuordnen darf, darf zurücknehmen" ist richtig, aber unbegründet — gegen Tier-1-Insider ist Rücknahme die wirksamere Aktion (schaltet Überwachung ab, T21). | §6: Begründung benannt (Symmetrie-Prinzip: Bindung lösen = Bindung schaffen; Gegenmittel ist Sichtbarkeit + B5, keine neue Rolle); Entscheidung dem Eigentümer freigestellt (Abweichung nur mit eigenem Permission-Key). |
| B7-10 | Minor | §9: Diff-Scope nennt keine Testdateien (Konvention: `*.test.ts`/`*.db.test.ts` neben der Quelle). | §9: Stufe 1 nennt `unassignRule.test.ts` und `unassign.db.test.ts` (Wächter-Spiegelung, Mess-Gate); E2E-Datei bleibt Stufe 5. |
| B7-11 | Minor | §4.2/§9: Wächter nicht als austauschbare Einheit vertraglich festgelegt, obwohl B4 ihn später ersetzt („gibt es keinen" → „ist jeder mit Snapshot versehen"). | §4.2/§9: Wächter als eigene reine Prädikat-Einheit (eine SQL-Begründungsstelle, eine Teststelle) festgelegt; B4-Ersatz benannt. |
| B7-12 | Info | §4.4: Falls die Mandanten-Zeile zur Nutzlast fehlt (nur durch Hand-Eingriff möglich, kein Produkt-Löschweg): Verhalten undefiniert. | §4.4 Schritt 2a: Lesen des entbundenen Mandanten; fehlt die Zeile → Verweigerung mit 404-artigem Grund (LR-10). |
| B7-13 | Info | SPEC_WALL-Schnitt-Absatz: „verweigert sich jedem Gerät mit Sitzungsnachweisen" — mit B7-01 muss es präzise „Verbindungsnachweisen, die die Sitzungsansicht liest" heißen. | SPEC_WALL: Absatz präzisiert (Guard ≡ Sicht textgleich begründet). |

## 6. Geprüft und ohne Befund

- **§4.6-Beleg:** der Teilindex `ledger_entry_admin_assign`
  (Migration `20261210100000_ledger_counter:126`) trägt
  `nutzlast->>'type'` als erste Spalte bei `WHERE art = 'ADMIN'` — er deckt
  `device_unassign` tatsächlich ohne Migration. Die Behauptung des Blueprints
  hält.
- **Typ-Selbstregistrierung:** der Trigger
  `ledger_entry_check` (gleiche Migration, Zeilen 84–88) trägt neue Typen
  per `ON CONFLICT DO NOTHING` selbst nach — `device_unassign` braucht keinen
  Migrationsschritt. Behauptung §4.5 hält.
- **LR-4-Rahmen:** bedingtes Update mit `state: device.state` auf allen
  Wegen (`admin/devices.ts` Zuordnung und Sperren) — das Muster trägt die
  Rücknahme, wie im Blueprint behauptet.
- **LR-8:** der Heartbeat schreibt den Zustand nicht
  (`devices/store.ts`, nur `lastSeenAt`/`clientVersion` und adressbezogene
  Felder) — kein Konfliktkanal, wie im Blueprint begründet.
- **LR-3-Regel:** `devices.ts:205` verlangt für die Freigabe einen Mandanten;
  aus `disabled` nach `pending` ist die richtige Richtung — nur die
  Dialog-Offenlegung fehlte (B7-03).
- **LR-7:** CLI-Mehrdeutigkeit folgt dem `device lock`-Muster — kein
  Befund.
- **RBAC-Erbfolge:** `requireFresh`-Pfad deckt die Rücknahme ohne neuen
  Permission-Key — Befund nur zur Begründung (B7-09), nicht zur Matrix.
- **Doppelklick/Retry auf „Zurücknehmen":** der zweite Versuch trifft
  `pending` und wird mit Zustands-Verweigerung beantwortet; ein
  Antwortverlust nach dem Anhang zeigt den 409-Weg („Versuch steht als
  Eintrag #…"). Beide Fälle sind durch das bedingte Update abgedeckt; AT in
  der Wettlauf-Gruppe ergänzt (AT-W7-18).
- **DSGVO-Sicht der Rücknahme-Nutzlast:** der Eintrag trägt Tripel,
  Mandant (id, Name, Art) und Akteure — dieselben Feldklassen wie
  `device_assign`, keine neuen personenbezogenen Daten; kein Befund.

## 7. Runde 5 — Kontextblinder Reviewer

**Kontext:** Der kontextblinde Reviewer (GLM-Perle, leerer Kontext, nur
Blueprint + SPEC_WALL als Eingabe) hat die **eingereichte Stage-1-Fassung**
gelesen — seine 19 Befunde (1 Blocker, 7 Major, 9 Minor, 2 Info) gelten nur
nach Falsifikation am **aktuellen** Stand. Ergebnis der Falsifikation:

**A. Bereits abgedeckt durch die Stage-2-Schärfung** (Befunde gegen die
alte Fassung, in der nachgeschärften Fassung längst gelöst):

| Nr. | Befund des Reviewers | Abdeckung |
| --- | --- | --- |
| R-03 (Major) | „Audit-Log der Anwendung" referenziert nichtexistierende Infrastruktur | B7-05 — §4.4 begründet jetzt die Grenze korrekt („Verweigerung vor Anhang schreibt nicht, Verlust nach Anhang schreibt") |
| R-04 (Major) | Wächter-Prädikat nicht klauselgleich zur Sicht | B7-01 — klauselgleich gespiegelt, Gegen-AT AT-W7-11 |
| R-06 (Major) | Mandanten-Leseschritt mit 404-Vertrag fehlt im Algorithmus | B7-12/LR-10 — Schritt 2a + AT-W7-29 |
| R-07 (Major) | Decommissioning/Diebstahl/Vertragsende fehlen | B7-06 (W16–W18) + B6 als benannter Haken (§5.6) |
| R-08-Kern (Major) | E7 ohne Regressionsschutz | AT-W7-26 (drei Folgen als Sequenz) |
| R-09 (Minor) | Prinzipgrenze „Verweigerung vs. Verlust" selbstaufhebend | korrigierte §4.4-Begründung |
| R-13 (Minor) | Wächterkosten skalieren mit der Gesamtkette | B7-04 — Mess-Gate AT-W7-28 |
| R-14 (Minor) | SPEC_WALL sagt „Sitzungsnachweise", Blueprint „Verbindungsnachweise" | B7-13 — SPEC_WALL präzisiert |

**B. Neue, übernommene Schärfungen** (jeweils am Code verifiziert):

| Nr. | Befund des Reviewers | Übernahme |
| --- | --- | --- |
| R-01 (Blocker) | §5.4 „sie hielt" und §10.3 „wörtlich wahr" behaupten die Invariante absolut, während §4.2/§4.9 die E7-Ausnahme benennen — das Architekturgesetz widerlegt sich selbst | übernommen: beide Stellen nennen jetzt die E7-Ausnahme; B4s künftiger Wächter erfasst die snapshot-freien E7-Einträge ausdrücklich (§5.4) |
| R-02 (Major) | CLI führt kein `requireFresh`, Akteur ist freitextlicher `--by` (belegt `src/cli/main.ts:119–126`; keine requireFresh/passkey-Treffer in `src/cli/`) | übernommen: §4.7/§6 nennen die CLI als benannte as-built-Ausnahme ohne frische Bestätigung (Parität `device lock`), AT-W7-20 nennt die Grenze |
| R-05 (Major) | §4.6 „Liste, kein neuer Leser; Teilindex deckt beide, da nur art='ADMIN'" — Index ist zusammengesetzt (type, device.id, tenant.id) WHERE art='ADMIN' (Migration `20261210100000_ledger_counter`), und ein bloßer Filter-Zusatz würde jede erfolgreiche Rücknahme als „nicht wirksam" ausweisen (`attachAssignEffects` erwartet „aktiv mit Mandant", `service.ts:281–324`) | übernommen: §4.6 als typspezifischer Zweig im selben Leser vertraglich gestellt; §9-Ausnahmeliste korrigiert |
| R-10 (Minor) | Knopf während des Flugs, Dialog-/Fokusverhalten unbestimmt | übernommen: §4.7 Knopf-im-Flug deaktiviert, Fokus-Rückkehr (Muster SPEC_WALL §3.1); unterscheidende „bereits zurückgenommen"-Antwort **bewusst abgelehnt** — die reine Regel sieht nur die Zeile, nicht die Geschichte (Ketten-Lesung würde die reine Regel brechen) |
| R-11 (Minor) | `device_assign` trägt `previous_tenant_id` (belegt `devices.ts:165–168`), unassign streicht es | übernommen: §4.5 dokumentiert die Form-Abweichung (Feld abwesend, nicht `null`) |
| R-12 (Minor) | Wächter + Ansicht matchen beide auf dem Zeilen-Tripel; Korrektheit ruht auf ungenannter Invariante (kein Schreibweg berührt `zone`/`rustdesk_id`/`device_uuid` — verifiziert: Meldebearbeitung schreibt nur `last_seen_at`/`client_version`/`address_tag_last`/Inventar) | übernommen: §4.2 benennt die Tripel-Unveränderlichkeit als Invariante mit Gegenprobe AT-W7-31 |
| R-15 (Minor) | Offboarding/Decommissioning nicht als benannter Haken; B1-Ereignissatz ohne unassign | übernommen: B6 als benannter Haken (§5.6), B1-Satz ergänzt (§5.1) |
| R-16 (Minor) | Akteur-Feldliste nicht ausgeschrieben, DSGVO-Position (Art. 15/17) fehlt | übernommen: §4.5 Akteur-Feldliste (`by`, `by_id`, `by_role`, `os_user?`, `verified_at`) + DSGVO-Position (Unlöschbarkeit = Integritätsmerkmal, offen gelegt) |
| R-17 (Minor) | LR-6-Satz defekt | übernommen: Satz ersetzt |
| R-19 (Info) | Dreifache Namensgebung für dieselbe Nummer | übernommen: Namenskonvention einmal festgehalten (§4.3) |

**C. Nicht übernommen** (mit Begründung):

| Nr. | Bestandteil | Begründung |
| --- | --- | --- |
| R-08-Rest | Geforderte AT zu LR-6, CLI-Parität, 409-Darstellung im Audit | LR-6 folgt der AT-W6-29-Gruppe (Muster), CLI-Parität steht in AT-W7-19..22, 409-Darstellung ist as-built des Wave-6-Lesers (AT-W7-12..15); der neue Rest wurde als AT-W7-30/31 ergänzt |
| R-18 (Info) | Deep-Links zu Benchmark-Belegen | nicht übernommen: die Benchmark-Zeilen benennen öffentliche Dok-Pfade; flüchtige Tiefenlinks erhöhen Doku-Rot ohne Mehrwert für die Falsifizierbarkeit |

**D. Gesamturteil:** Die übernommenen Schärfungen beseitigen den
Residual-Blocker und alle Major-Lücken; das Urteil für die nachgeschärfte
Fassung bleibt **PASS_FOR_STAGE_3**, jetzt mit der Runde 5 integriert.

## 8. Threat-Model-Erweiterung (T21)

Das Threat-Model des Blueprints endete bei T20. Der Angriff ergänzt eine
Zeile in Blueprint §7: **T21 Rücknahme als stille Überwachungs-Abschaltung**
(B7-08) — Behandlung: Dialog-Warnung, Ketteneintrag mit Akteur, sichtbarer
wartender Zustand, Rate-Budget (B5). T19 behält seine Behandlung; seine
Formulierung „Täuschung müsste die Kette fälschen" wird um die E7-Grenze
ergänzt: Täuschung über die **Ansicht** geht nur im E7-Fenster und nur bis
B4 (B7-02).

## 9. Plan-Reflexion der Nachschärfung (4 Linsen)

**Plan-Zusammenfassung:** Der Blueprint erhält ein textgleich zum
Sicht-Prädikat gespiegeltes Wächter-SQL mit Mess-Gate, eine vollständige
E7-Folgenliste samt Dialog-Warnung und Sequenz-AT, Dialog-Offenlegungen für
Sperre und Überwachungs-Stille, drei neue Arbeitsfälle, LR-10, T21, eine
ehrliche Benchmark-Nachher-Qualifikation und eine korrigierte
Verweigerungs-Begründung.

**🔍 Experten-Linse.** Die kleinste Änderung war, nur das SQL zu spiegeln.
Übernommen wurde mehr, weil die Attacke zeigte: Der Schaden liegt nicht im
SQL, sondern in den **Ansagen** — Verweigerungsmeldung vs. leere Ansicht
(B7-01), Dialog vs. stiller Sperr-Ausblick (B7-03), „immer korrekt" vs.
E7-Fenster (B7-02). Ansagen sind Teil des Vertrags, nicht Doku-Schmuck.

**🕳️ Blind-Spot-Scan.** Error paths: Verweigerungs-Spur dokumentiert statt
beschönigt (B7-05). Testing: 5 neue AT benannt, alle mit
Falsifikationsbedingung. Security: T21 + RBAC-Begründung. Performance:
Mess-Gate an 100k/1M gekoppelt (B7-04). Dependencies: keine. State: Guard ≡
Sicht textgleich (B7-01). Concurrency: E7 vollständig benannt (B7-02).
Operational: keine Migration; Mess-Gate schützt vor der einen unbeantworteten
Kostenfrage.

**🌐 3D-Blick.** [nah] Eine SQL-Spiegelung, zwei Dialogsätze, eine
Algorithmus-Zeile. [mittel] Die Invariante „Guard-Prädikat ≡ Sicht-Prädikat"
wird vom behaviorellen Versprechen zur textlich prüfbaren Eigenschaft — B4
ersetzt später die Einheit, nicht die Begründung. [fern] Der Käufer liest
nach Wave 7 eine Benchmark-Tabelle, die „teilweise" sagt, wo teilweise
wahr ist.

**😈 Advocatus Diaboli.**
1. „Die textgleiche Spiegelung von `conn_id IS NOT NULL` ist Redundanz —
   das Schema erzwingt es doch." → Redundanz mit Absicht: Guard und Sicht
   bleiben gegen Schema-Drift textlich vergleichbar; ein AT fängt die
   Drift (action-los). Kostet eine Klausel, beweist die Äquivalenz.
2. „Das Mess-Gate koppelt Wave 7 an die offene Hardware-Entscheidung
   (§1.2-6)." → Nein: Das Gate misst die **Wächter-Suche** (Index-Sicht),
   nicht die Anhang-Kette; die Grenzen werden wie in Wave 6 pro
   Datenträgerklasse getrennt ausgewiesen, die Optionen des Eigentümers
   bleiben unberührt.
3. „E7 bleibt offen — halbgares Durchwinken?" → Nein: Halbgare Konzepte
   erkennt man an fehlenden Folgenlisten; E7 hat jetzt eine vollständige,
   einen Dialog, eine AT-Sequenz und einen Eigentümer-Vorbehalt. Das ist
   die Form, in der eine Restlücke durch die Abnahme darf.

**📋 Ergebnis.** Übernommen: B7-01 bis B7-13. Bewusst akzeptiert: E7 als
benannte Restlücke (mit Vorbehalt), RBAC-Symmetrie (mit Begründung). Keine
Abweichung vom Harten Gesetz: der Kern bleibt echtes Endnutzer-Feature.

## 10. Änderungsprotokoll

| Fassung | Änderung |
| --- | --- |
| Stage 2 (2026-12-10) | Angriff mit Modell B (subq-savant, 2 Teilrunden, 11 Punkte), kalibrierte Snap-Gates (5/5 bestätigt), manueller Code-Audit; Urteil gegen die eingereichte Fassung `REJECT_NEEDS_REWORK`; Nachschärfung von Blueprint und SPEC_WALL im selben Änderungssatz; Urteil für die nachgeschärfte Fassung `PASS_FOR_STAGE_3` |
| Stage 2b (2026-12-10) | Runde 5: kontextblinder Reviewer (GLM-Perle, leerer Kontext) integriert nach Falsifikation am Code — 19 Befunde: 8 bereits durch Stage 2 abgedeckt, 10 übernommen (E7-Qualifikation §5.4/§10.3, Wirksamkeits-Zweig/§9, CLI-Grenze, Tripel-Stabilität AT-W7-31, AT-W7-30, Nutzlast-Form, Akteur/DSGVO, LR-6, Namenskonvention, B6), 2 Teile nicht übernommen (mit Begründung); Urteil bleibt `PASS_FOR_STAGE_3` |
