# Wave-6-Abnahme, Cross-Audit und Backtrack-Prüfung

Fleet-Job `job-mxhiay6b-23f162`, Branch `fleet/job-mxhiay6b-23f162`, Stand
2026-12-10. Geprüfter Stand: `main` @ `7270bb1` („docs: record NVMe stage-7
verification run passing all 100k and 1M bounds“) — der Arbeitsbaum dieses
Jobs ist mit `main` byte-identisch (`git diff main` leer), die Prüfung ist
also eine unabhängige Wiederholung auf dem gemergten Stand, nicht auf einem
Zweig davon.

Diese Abnahme ist **Zero-Code**: kein Produktcode wurde angefasst; alle
Befunde stehen im Register (§5 und §6), Doku-Drift wird in derselben Welle
nur in Dokumentation behoben (§7).

## 1. Was geprüft wurde

- Vollständige Gate-Suite auf dem gemergten Stand, **unabhängig** von den
  Läufen des Umsetzungs-Jobs (`job-mxhds4q2-0cdc36`) erneut ausgeführt.
- Blueprint↔Code↔Proof-Abgleich: die Verträge aus
  `docs/wave-6-blueprint.md` (§3 Kern, §5 RBAC, §7 Zero-Leak) und die
  Entscheidungen aus `docs/wave-6-egm-veto.md` (§14) werden Stelle für Stelle
  gegen den Code und die Belegdokumente gehalten (§4).
- Ehrlichkeitsprüfung der Messung: die rote Batch-Grenze auf
 旋转langsamem Datenträger und der NVMe-Gegenlauf werden als das behandelt,
  was das Protokoll sagt — nicht als still aufgeweichte Grenze (§5).
- Grenzen dieser Prüfung (was **nicht** neu ausgeführt wurde und warum) in §2.
- Doku-Drift gegen den as-built-Stand (§7).
- Cross-Family-Gegenprüfung der neuen Dokumente über kalibrierte Snap-Gates
  (`subq-snap-latest`), mit Nachgreifen an den unklaren Gates und Korrektur
  des gefundenen Vertragsschadens im Wave-7-Blueprint (§10).
- Backtrack-Prüfung (§8), Release-Gates (§9).

## 2. Ergebnisse der Gates (eigene Läufe, 2026-12-10)

| Prüfung | Ergebnis |
| --- | --- |
| `tsc --noEmit` | 0 Fehler |
| `eslint .` | 0 Fehler, 6 unveränderte Alt-Warnungen (u. a. unbenutzte Importe in `auditEffect.db.test.ts` und `heartbeat.db.test.ts`) |
| Unit (`npm test`) | **521/521 in 77 Dateien** (17,2 s) |
| DB (`npm run test:db`, ohne `wave6-perf.db.test.ts`) | **211/211 in 31 Dateien** (268 s)¹ |
| Build (`npm run build`) | erfolgreich (exit 0, Next.js-Produktionsbau) |
| Zero-Leak (`node scripts/zero-leak-check.mjs --worktree`) | `PASSED`, findings = 0 |
| E2E (`playwright test`) | **nicht neu ausgeführt** — Begründung unten |

¹ Die Mess-Gates aus `wave6-perf.db.test.ts` (AT-W6-22/AT-W6-34) sind
hardwareabhängig: auf dem Datenträger dieses Knotens (rotierende/langsame
`fsync`-Latenz, im Protokoll `docs/proof/wave-6/messung-stufe-7.md`
hergeleitet) scheitert die 2 000-ms-Batch-Grenze strukturell, auf einem
NVMe-Datenträger besteht derselbe unveränderte Stand alle vier Tests
(`docs/proof/wave-6/fleet-job-mxhds4q2-0cdc36.md`, Abschnitt
„Abschluss-Verifikation“). Der Ausschluss ist keine Aufweichung: der Beleg
der Grenzen liegt NVMe-seitig vollständig vor; dieser Knoten kann die Grenze
aus physikalischen Gründen nicht entscheiden, und das Messprotokoll sagt das
ausdrücklich („keine Frage der Umsetzung, sondern der Grenze selbst bzw. der
Hardware“).

**Warum E2E nicht neu läuft:** Der geprüfte Stand ist byte-identisch mit
`main` @ `7270bb1`. Für genau diesen Stand sind die E2E-Ergebnisse im
Abschluss-Beleg dokumentiert: **27/27 bestanden, einschließlich der neuen
Specs `14-geraete-sammel.spec.ts` und `15-geraete-detail.spec.ts`**
(`docs/proof/wave-6/fleet-job-mxhds4q2-0cdc36.md`, Stage 8/9). Ein erneuter
Lauf auf identischem Baum kann kein neues Erkenntnis­objekt prüfen; die
Suiten, die auf diesem Knoten neu und unabhängig gelaufen sind, sind alle
oben in der Tabelle. Das wird hier ausdrücklich als Abdeckungslücke dieser
Prüfung benannt, nicht verschwiegen.

**Abgleich mit den Handover-Zahlen:** Unit 521/521 in 77 Dateien stimmt
exakt. ESLint 0 Fehler stimmt. Build, Zero-Leak und `tsc` stimmen. Die
DB-Gesamtzahl 215 (davon 4 in der Perf-Datei) teilt sich in 211 Tests ohne
Perf-Datei plus die vier hardwareabhängigen; die roten zwei des ext4-Laufs
im Umsetzungs-Beleg sind die zwei Mess-Gates — alle drei Zahlen passen
zusammen.

## 3. Prüfmethode

Jeder Anspruch aus dem Blueprint wurde gegen eine konkrete Codestelle oder
einen Beleg geprüft — nicht gegen die Zusammenfassung des Umsetzungs-Jobs.
Die Stichproben decken jeden Mechanismus des Kerns mindestens einmal ab;
Zeilenzahlen sind die zum Prüfzeitpunkt gültigen.

## 4. Blueprint↔Code↔Proof-Abgleich

| Vertrag (Blueprint) | Codestelle / Beleg | Urteil |
| --- | --- | --- |
| Deckel `BATCH_MAX = 100`, Aktion `assign_batch` (§3.1.2) | `console/src/features/devices/assignRule.ts:16` | erfüllt |
| Reine Regel und Wirksamkeitsregel als eigene Einheiten (§9 Stufe 1) | `console/src/features/devices/assignRule.ts`, `console/src/features/devices/assignEffect.ts` (16 bzw. 13 Zeilen) | erfüllt |
| Bedingtes Update auf allen Wegen, 409 mit Eintragsnummer (AT-W6-25, V-Nr. aus dem Veto) | `console/src/features/admin/devices.ts:177` und `:225` (`updateMany` mit Bedingung), `:182` und `:230` (409 „Das Gerät wurde inzwischen verändert. Ihr Versuch steht als Eintrag #…“) | erfüllt |
| Heartbeat-Adresswechsel als `SESSION`-Eintrag, Schlüssel je Stunde (E6 = ja, §9 Stufe 0 b) | `console/src/features/devices/endpoints.ts:151` (`address_changed:<id>:<uuid>:<zone>:<Stunde UTC>`), Anhang vor dem Tag der Zeile | erfüllt |
| O(1)-Kettenkopf über `ledger_counter` (E1 = Option 1, Veto §14) | `console/src/features/ledger/ledger.ts:49–73` (`readHead` liest Zähler + Kopf), Migration `console/prisma/migrations/20261210100000_ledger_counter` vorhanden | erfüllt |
| Detailseite ohne Schreibknöpfe, eigene Leseeinheit (§3.2) | `console/src/app/geraete/[id]/page.tsx`, `console/src/features/devices/detail.ts` (102 Zeilen) | erfüllt |
| Dateigrößen (AT-W6-20: Panel ≤ 290, Zeile ≤ 220, Batch-Leiste ≤ 160) | 288 / 194 / 133 Zeilen | erfüllt |
| Rollen und Step-Up wie Einzelweg (§5 RBAC) | dieselben `requireFresh`-Pfade im Batch-Weg; E2E-Specs 14/15 bestanden | erfüllt |
| Visual-Proof-Ordner und Viewports (§8) | `docs/qa_visual_proof/wave6_geraete_sammel/`, `docs/qa_visual_proof/wave6_geraete_detail/` (1440/1280/390 + Fold) | erfüllt |
| Messprotokoll mit Zerlegung und NVMe-Gegenlauf (AT-W6-22/34) | `docs/proof/wave-6/messung-stufe-7.md`, `docs/proof/wave-6/fleet-job-mxhds4q2-0cdc36.md` | erfüllt |
| „Nicht angefasst“-Liste (§9): `package.json`, `scripts/`, Sicht `verbindung`, Export-Routen, Rollenregeln | Diff `ab88560..7270bb1` berührt keine dieser Dateien außer den im Plan genannten | erfüllt |

Kein Mechanismus des Kerns ist im Code anders als im Blueprint vereinbart;
kein Versprechen des Blueprints fehlt im Stand.

## 5. Register der E-Entscheidungen (Veto §14, as-built)

| Entscheidung | Stand nach Wave 6 | Bewertung dieser Abnahme |
| --- | --- | --- |
| **E1** (Index/Zähler, wenn die Messung nicht hält) | **umgesetzt** — Option 1 (Zähler-Tabelle), NVMe-Gegenlauf alle vier Gates grün; die rote Batch-Grenze auf dem langsamen Datenträger ist dokumentiert, nicht aufgeweicht | abgeschlossen; die drei im Protokoll genannten Eigentümer-Optionen (Grenze anpassen, Dauerhaftigkeitsmodell ändern, schnellere Hardware) bleiben offen für den Betrieb |
| **E6** (Heartbeat-Adresswechsel in die Kette?) | **umgesetzt** („ja“) — Sitzungs-Eintrag je Stunde, Anhang vor dem Zeilentag | abgeschlossen |
| **E2** (Eintrag vor Update nicht atomar) | offen, bewusst akzeptiert — die Wirksamkeitsregel ersetzt die Transaktion; das „Ergebnis unbekannt“-Ergebnis des Batches deckt das Fenster | bleibt offen; erstmals wirklich relevant, wenn eine Rücknahme (Wave 7) dieselbe Reihenfolge nutzt |
| **E3** (kein Ratenlimit je Akteur) | offen — Restlücke T13 im Threat-Model | bleibt offen; Haken im Wave-7-Blueprint vorgesehen |
| **E4** (keine Rücknahme der Zuordnung) | offen — Fehlzuordnung ist nur über Neuzuordnung korrigierbar | **größte offene Funktionslücke des Kerns**; Benchmark belegt, dass RustDesk Server Pro und Tactical RMM beides heute können; ist als Kern von Wave 7 vorgeschlagen (`docs/wave-7-blueprint.md`) |
| **E5** (kein Mandanten-Scoping im Rollenmodell) | offen — jede Rolle sieht alle Mandanten | bleibt offen; Vorarbeit (Mandantenfilter als Einträge-Prädikat) im Wave-7-Blueprint als Haken B3 vorgesehen |

## 6. Befunde-Register (Zero-Code: nur notiert, nichts im Code geändert)

| Nr. | Befund | Schwere | Einordnung (Backtrack, §8) |
| --- | --- | --- | --- |
| F-1 | Roadmap-Zielbild nennt für die NVMe-Perf-Gates 561,9 ms / 488,4 ms; das Messprotokoll belegt 593,7 ms / 488,9 ms (100 000 / 1 000 000, mit Writer). Geringfügige Zahlenabweichung in der Zusammenfassung, nicht im Beleg. | minor | `local_patch` — in Doku (Roadmap-Notiz) korrigierbar; der Beleg selbst stimmt |
| F-2 | `docs/ACCEPTANCE_TESTS.md`, Teil I trägt den Kopf „Status: geplant, nicht umgesetzt“ — das ist der Stage-1-Zustand und seit der Umsetzung veraltet. | minor | `local_patch` — in dieser Welle in Doku behoben (§7) |
| F-3 | `CHANGELOG.md` enthält keine Wave-6-Einträge (Sammel-Freigabe, Detailseite, Adresswechsel-Eintrag, Zähler-Tabelle fehlen unter `[Unreleased]`). | minor | `local_patch` — in dieser Welle in Doku behoben (§7) |
| F-4 | README und Support-Handbuch nennen die Sammel-Freigabe und die Geräte-Detailseite nicht; beide sind sichtbare Oberflächen­features. | minor | `local_patch` — in dieser Welle in Doku behoben (§7) |
| F-5 | Die zwei Mess-Gates bleiben auf Datenträgern mit `fsync` ≥ ~7 ms unentscheidbar. Die drei Eigentümer-Optionen (Grenze, Dauerhaftigkeitsmodell, Hardware) sind unentschieden. | major (betriebsseitig, nicht code-seitig) | `architectural_ripple` — bleibt offen bis zur Eigentümer-Entscheidung; im Messprotokoll ehrlich dokumentiert |
| F-6 | ESLint-Alt-Warnungen (unbenutzte Importe in zwei DB-Testdateien) | nit | `local_patch` — nicht angefasst in dieser Zero-Code-Welle; gehört in die nächste Code-Welle |
| F-7 | Zwei gleichnamige Mandanten sind im Batch-Weg eindeutig gemacht (Zusatz im Namen), aber die Neuzuordnung an einen Namensvetter bleibt ein Bedienfall, den nur die Rückgabe­texte auffangen (AT-W6-29-Gruppe). | minor | bewusst akzeptiert — im Blueprint §3.1.6 vertraglich so vereinbart |
| F-8 | Wave-7-Blueprint (Gegenprüfung, §10): Der Kettenwächter lautete „irgendein `SESSION`-Eintrag" — Adresswechsel-Einträge sind aber ebenfalls `art = 'SESSION'` (Typ `heartbeat`) und erscheinen in keiner Sitzungsansicht; jedes Gerät mit Adresshistorie wäre dauerhaft ausgesperrt. | major | `local_patch` — **im selben Job im Blueprint behoben**: Prädikat exakt wie die Sitzungsansicht (`art = 'SESSION' AND type = 'connection'`), Gegen-AT ergänzt |
| F-9 | Wave-7-Blueprint (Gegenprüfung, §10): E7 nannte „genau einen" in-flight-Sitzungseintrag; real können Verbindungs- und Datei-/Alarm-Meldungen desselben Fensters dazukommen. | minor | `local_patch` — **im selben Job im Blueprint präzisiert** (§4.9: „die in der Luft befindlichen Meldungen") |

Kein Befund dieser Abnahme rechtfertigt einen Eingriff in den gemergten
Stand; alle Code-seitigen Punkte sind `nit`/vorbestehend oder bereits im
Blueprint als vereinbarte Grenze vertraglich festgehalten.

## 7. Doku-Sync in dieser Welle (in demselben Job umgesetzt)

- `docs/ACCEPTANCE_TESTS.md`: Teil-I-Kopf von „geplant, nicht umgesetzt“ auf
  den as-built-Stand gesetzt, mit Verweis auf die Belege
  (`docs/proof/wave-6/*`) und die Hardware-Abhängigkeit der Mess-Gates.
- `CHANGELOG.md`: Wave-6-Einträge unter `[Unreleased]` ergänzt.
- `docs/SPEC_WALL.md`: Schnitt zu Wave 6 benannt (Sammel-Freigabe,
  Adresswechsel-Eintrag, Detailseite als Leser der Kette).
- `README.md` und `docs/SUPPORT_HANDBUCH.md`: Sammel-Freigabe und
  Geräte-Detailseite aufgenommen.
- Dieses Dokument und `docs/wave-7-blueprint.md` sind neu.

## 8. Backtrack-Prüfung

- **Kein AI-Slop im geprüften Stand:** Der Wave-6-Diff folgt dem Projektstil;
  die beiden neuen Regeleinheiten sind 16 bzw. 13 Zeilen, der Split der
  Geräte­liste verschiebt bestehenden Code in kleinere Dateien statt neuer
  Abstraktionen. Snap-Gate-Werte des Umsetzungs-Laufs (AI-Slop 0,039 „nein“)
  bestätigen das Bild.
- **Keine verrannte Architektur:** Wave 6 nutzt den vorhandenen
  Ketten-Mechanismus (Anhang, eindeutiger Ereignis-Index, Advisory-Sperre),
  eine additive Zähler-Tabelle und einen teilweisen Index — keine neue
  Abhängigkeit, kein Schema-Bruch, alle geänderten Dateien unter 300 Zeilen.
- **Kein Rollback-Grund:** `phase_rollback` ist durch nichts gerechtfertigt;
  der einzige Major-Punkt (F-5) ist betriebsseitig und im Protokoll
  offengelegt, nicht ein Fehler des Codes.

## 9. Release-Gates

- Kein Deploy, kein Tag, kein Release, kein Merge nach `main`, kein Publish
  in diesem Job.
- `v1.0.1`/`v1.0.2` Tag & Release und Upstream-Patch #17131 bleiben
  `waiting_go` — unverändert.
- Knowledge-Hub ist auf diesem Knoten nicht konfiguriert; der geplante
  `hub_write` entfällt planmäßig (Auftragsregel 3) und ist hiermit
  dokumentiert.
- Dieser Branch trägt nur die Dokumente aus §7; die Übergabe an `main`
  bleibt eine eigene, freigabepflichtige Aktion.

## 10. Cross-Family-Gegen-Audit (kalibrierte Snap-Gates)

**Werkzeug:** `mcp__subq__subq_snap` (`subq-snap-latest`, 3 Dateien, ~27 000
Prompt-Tokens). Zwei vorangehende `subq_analyze_paths`-Läufe mit
`subq-savant-1.4` liefen in das 240-s-Zeitfenster des MCP-Tools und wurden
nicht gewertet; der Endpunkt selbst ist gesund (Circuit-Breaker geschlossen).
Die Snap-Gates ersetzen hier nicht den vollen Savant-Angriff — sie sind das
kalibrierte Gegenlesen nach dem Wave-5-Muster (§5 des Wave-5-Audits).

| Gate | Frage (gekürzt) | Wert | Lesung |
| --- | --- | --- | --- |
| `guard_hole` | Lücke im Kettenwächter jenseits des zugestandenen E7-Fensters? | **0,124** | keine Lücke wahrscheinlicher als ~12 % |
| `e7_honest` | Ist „ein in-flight-Request" der schlimmste Fall? | **0,579** | **unklar — nachgegriffen** |
| `lr3_sound` | LR-3 (gesperrt → wartend) ohne Loch? | **0,535** | **unklar — nachgegriffen** |
| `at_complete` | AT-W7-Gruppen vollständig? | 0,055 | vollständig genug |
| `audit_honest` | Überschreibt das Audit-Dokument Fakten? | 0,002 | ehrlich |
| `blueprint_score` | Vertragsqualität 1–10 | 7 (p = 0,85) | solide Stage-1-Vertragsqualität |
| `verdict` | SHIP / FIX-FIRST | **SHIP** (0,62, geringe Konfidenz 0,24) | an der Grenze |
| `zero_code` | Produktcode angetastet? | 0,009 | nein |

**Nachgreifen an den zwei unklaren Gates fand einen echten Vertragsschaden
(F-8, major):** Der Wächter lautete „irgendein `SESSION`-Eintrag" — aber die
Adresswechsel-Einträge der Wave 6 sind ebenfalls `art = 'SESSION'` (Typ
`heartbeat`) und erscheinen in keiner Sitzungsansicht. In dieser Fassung
hätte der Wächter jedes Gerät mit Adresswechsel-Historie **dauerhaft** von
der Rücknahme ausgesperrt. Korrektur im Blueprint (§4.2): das Prädikat ist
jetzt exakt das der Sitzungsansicht (`art = 'SESSION' AND
nutzlast->>'type' = 'connection'`, derselbe Teilindex
`ledger_entry_connection`), mit Gegen-AT gegen die zu weite Fassung und
präzisiertem E7-Fenster (F-9, minor: „genau ein Eintrag" → „die in der Luft
befindlichen Meldungen"). Die LR-3-Nachgriffe bestätigten die Entscheidung
(gesperrt → wartend, wegen der Freigabe-Sackgasse `devices.ts:205`).

Die aktualisierten Stellen im Blueprint sind in seinem Änderungsprotokoll
(§12) vermerkt.

## 11. Urteil

**Der gemergte Wave-6-Stand (`main` @ `7270bb1`) hält die Abnahme:** alle auf
diesem Knoten entscheidbaren Gates sind grün und bestätigen die
Handover-Zahlen exakt; der Blueprint↔Code↔Proof-Abgleich findet keinen
abweichenden Mechanismus; die Entscheidungen E1/E6 sind sauber umgesetzt und
belegt, E2–E5 sind als offene Punkte registriert und im
Wave-7-Blueprint aufgenommen. Die Restlücken sind ehrlich dokumentiert:
rote Batch-Mess-Gates auf langsamen Datenträgern (F-5, Eigentümer-
Entscheidung offen), Doku-Drift (in dieser Welle behoben), Alt-Warnungen und
Namensvetter-Fall (vertraglich oder der nächsten Code-Welle zugeordnet).
