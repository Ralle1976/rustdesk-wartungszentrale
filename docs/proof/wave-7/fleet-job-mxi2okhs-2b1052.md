# Wave 7 — Stage-4-Cross-Audit & QA (`job-mxi2okhs-2b1052`)

Datum: 2026-12-10 · Branch: `fleet/job-mxi2okhs-2b1052` · Stützpunkt: `main` @ `994e1bd`
Audit-Gegenstand: der vollständige Wave-7-Stand (Commit `994e1bd`) — `device_unassign`,
Kettenwächter, UI/CLI-Flüsse, RBAC, Hash-Protokollkette, Hygiene — plus der dokumentierte
vorbestehende Perf-Punkt (Wave-6-Batch-Gate ≤ 2000 ms).
Methode: eigene Quellprüfung aller Wave-7-Dateien gegen Blueprint (`docs/wave-7-blueprint.md`)
und Abnahmeliste (`docs/ACCEPTANCE_TESTS.md` Abschnitt J); unabhängiges Cross-Family-Gegen-Audit
(`subq-snap-latest`: fünf kalibrierte `noul`-Gates; `subq-savant-1.4`: kompakter Vertragsabgleich
mit `reasoningEffort: "minimal"`); Messungen auf diesem Knoten (isolierte Stichprobe und
Vollsuite-Last); Playwright headless für Desktop und Mobile. Kein Merge nach `main`, kein Tag,
kein Release, kein Upstream-PR.

## Gates

| Gate | Befehl | Ergebnis |
| --- | --- | --- |
| Typen | `npx tsc --noEmit` | grün — 0 Fehler |
| Lint | `npm run lint` | grün — 0 Fehler, 6 Warnungen (alle vorbestehend, Stand Wave 6) |
| Unit | `npm test` | grün — **536/536** in 78 Dateien (24,4 s) |
| DB | `npm run test:db` | grün — **238/238** in 35 Dateien (771,4 s), inkl. Wave-6-Batch-Gate und beider Wächter-Gates |
| Wächter-Gates (AT-W7-28) | in der DB-Suite | grün — **44,6 ms @ 100k unter Last / 0,8 ms @ 1M** (Grenzen 300/800 ms); Referenz NVMe: 0,7/0,8 ms |
| Wave-6-Batch-Gate (≤ 2000 ms) | in der DB-Suite | grün — **688,1 ms @ 100k / 378,1 ms @ 1M** unter Suite-Last; isoliert 100k: **523,8 ms** |
| Build | `npm run build` | grün — Produktions-Build, alle Routen kompiliert |
| Zero-Leak | `node scripts/zero-leak-check.mjs --worktree --history` | **0 Befunde** |
| E2E | `npm run build` + `npx playwright test` (alle Specs inkl. 16) | grün — **29 passed, 1 skipped** (`showcase_capture`, bedingt), 7,8 min; Spec 16 mit **2/2** grün; 14 Aufnahmen in `docs/qa_visual_proof/wave7_geraete_unassign/` neu erzeugt (1440/1280/390) und gesichtet |

Anmerkung zum Zero-Leak-Lauf: der erste Aufruf fand `console/test-results/.../trace.zip` —
ein lokaler Playwright-Rest aus einem früheren fehlgeschlagenen Lauf (Verzeichnis ist per
`console/.gitignore:8` ignoriert, nicht Teil des Repos). Nach dem Entfernen der Testausgabe
lief das Gate mit 0 Befunden; es gab keinen Repo-Befund.

## Perf-Punkt: Wave-6-Batch-Gate (≤ 2000 ms) — Messwerte dieses Knotens

Gemessen mit `BATCH_MAX = 100`, unverändertem Code und `synchronous_commit = on`/`fsync = on`
(die Diag-Prüfung im Test bestätigt die Einstellungen). „Langsamster Lauf" ist das Maximum aus
Aufwärmlauf + fünf Messläufen; die fünf Einzelwerte stehen in Klammern.

| Regime | Kontext | Langsamster Batch (100 Geräte) | Urteil |
| --- | --- | --- | --- |
| Isoliert, Maschine ruhig | 100k, nur dieses Gate (`-t gate_theMeasurementAt100000Entries`) | **523,8 ms** (409,5 / 523,2 / 523,8 / 410,6 / 436,7; Aufwärmlauf 733,1) | grün |
| Vollsuite unter Last | 100k, 200+ Tests davor im selben Lauf, Writer-Konkurrenz | **688,1 ms** (688,1 / 553,7 / 521,2 / 488,1 / 459,7; Aufwärmlauf 1000) | grün |
| Vollsuite unter Last | 1M, gleiche Last | **378,1 ms** (354,4 / 378,1 / 301,5 / 353,7 / 360,5) | grün |
| Referenz Wave 6, NVMe | 100k / 1M | 593,7 / 488,9 ms | grün |
| Referenz Wave 6, langsame Platte | 100k | 2798 ms | rot |
| Referenz Implementierungsknoten | 100k, isoliert **und** Stützpunkt | 3023 / 2948 ms | rot |

Auswertung (belegt, nicht vermutet):

1. **Kettenlängen-Unabhängigkeit:** unter identischer Last ist die 1-Million-Kette schneller als
   die 100k-Kette (378,1 gegen 688,1 ms). Der Eintrag-Weg liest den Kopf über Zähler + Index
   (Diag: `readHead`-Plan = Index-Zugriff; der frühere `COUNT(*)`-Vergleichswert liegt bei
   12,5 ms und ist nicht mehr im Append-Pfad).
2. **Der Boden ist Dauerhaftigkeit, nicht Suche:** ein Einzel-`appendLedger` braucht auf diesem
   Knoten wenige Millisekunden; der Batch schreibt zwei dauerhafte Commits je Gerät. Die
   gemessenen 378–688 ms liegen in der Größenordnung dieser Untergrenze plus Schreiber-Anteil
   (Writer: 919 bzw. 707 Einträge, langsamster 62 bzw. 52,7 ms, 0 Fehler).
3. **Das Gate misst den Datenträger und die Last mit:** derselbe Code, derselbe Knoten —
   523,8 ms isoliert gegen 688,1 ms unter Vollsuite-Last (Faktor ~1,3); auf dem
   Implementierungsknoten war schon der isolierte Lauf rot (3023 ms). Die rote Stichprobe des
   Implementierungsjobs (2050,3 ms) reproduziert sich hier nicht: dieser Knoten liegt in beiden
   Regimen unter 2000 ms.

**Nicht getan (bewusst):** keine Schwellwert-Anpassung, keine Dauerhaftigkeits-Abmilderung
(`synchronous_commit` bleibt `on`), keine Zusammenfassung der Geräte-Commits — beides verletzte
den Vertrag (AT-W6-34: Grenzen sind Eigentümer-Entscheid; jedes Gerät steht auf eigenen Beinen,
LEDGER_UNCONFIRMED-Stoppline).

**Vorlage für den Eigentümer** (unverändert drei Optionen, jetzt mit drei Knoten-Regimen belegt):

- **Option A — Grenze je Datenträgerklasse ausweisen** wie beim Wächter-Gate (300/800 ms):
  z. B. ≤ 700 ms für NVMe-Klasse, ≤ 3500 ms für Platten-Klasse, jeweils mit benannter Klasse im
  Test. Das Gate unterschiede wieder „Code oder Index kaputt" von „Platte langsam".
- **Option B — Dauerhaftigkeitsmodell entscheiden** (Batch weiterhin Commit je Gerät contra
  gruppierte Freigabe mit LEDGER_UNCONFIRMED-Fenster): Vertragsänderung, nur mit eigenem Blueprint.
- **Option C — Hardware:** Mess-Gates auf Knoten mit NVMe festlegen (dort grün seit `7270bb1`).
- **Zusätzlich operational:** Mess-Gates isoliert (`-t`) auf ruhiger Maschine fahren; die
  Vollsuite-Stichprobe zeigt die Laststreuung um die Messung.

## Befunde

### B1 (mittel, Korrektheit/Randfenster) — bedingtes Update prüft nur den Zustand, nicht den Mandanten

`console/src/features/admin/deviceUnassign.ts:67–70`: das bedingte Update lautet
`where: { id, state: device.state }`. Kehrt die Zeile im Fenster zwischen Anhang und Update
durch **zwei** vollzogene Fremdschritte (Rücknahme + Neuzuordnung) auf denselben Zustand
`active`/`disabled` zurück, findet das Update `count = 1`, setzt die **neue** Zuordnung auf
mandantenlos und meldet Erfolg — der Ketteneintrag nennt aber den alten Mandanten, und der 409
(„Das Gerät wurde inzwischen verändert") feuert nicht. Alle **Ein-Schritt**-Wettläufe
(Zuordnung, Sperre, zweite Rücknahme, Freigabe im Fenster) werden zuverlässig gefangen
(AT-W7-16..18, bestätigt grün); das Fenster für B1 sind Millisekunden und zwei komplette
Fremdflüsse. **Vertragstreu:** Blueprint §4.4 Schritt 6 schreibt genau dieses `where` wörtlich
vor (Zeile 354) und begründet es mit LR-4; die Umsetzung folgt dem Vertrag. Deshalb kein
stiller Fix, sondern Härtungsvorschlag für den Eigentümer: `tenant_id` mit in die
`where`-Bedingung (`where: { id, state, tenant_id: device.tenantId }`) — das schließt die
ABA-Lücke, macht den 409 strenger und ändert keine Antwort, die ein AT einfordert. Der
Zuordnungs-Einzelweg (`devices.ts`) und der CLI-Weg (`features/devices/admin.ts`,
`unassignDevice`) tragen dasselbe Muster und sollten in derselben Entscheidung mit bewertet
werden.

### B2 (niedrig, Robustheit) — geworfener Fehler aus dem Zeilen-Update wird nicht klassifiziert

Bricht `updateMany` mit einer Ausnahme ab (Verbindungsverlust, Lock-Timeout), steht der
Ketteneintrag bereits fest (Anhang vor dem Update), aber die Antwort ist ein generisches
„Das hat nicht geklappt" statt „Ihr Versuch steht als Eintrag #<seq>". Der Batch-Weg
(`deviceBatch.ts`) zeigt mit seiner Nachlese die beabsichtigte Handhabung. Besteht beim
Zuordnungs-Einzelweg und in der CLI in gleicher Form (Parität) — kein Wave-7-Defekt; eine
Härtung wäre eine gemeinsame Entscheidung für alle Einzelwege.

### B3 (niedrig, Vertragsreihenfolge) — reine Regel läuft vor dem Mandanten-Lookup

Blueprint §4.4 nennt Schritt **2a** (Mandanten-Zeile lesen → 404-artig bei Fehlen) **vor**
Schritt **3** (reine Regel). Die Umsetzung (`deviceUnassign.ts:27–39`) liest zuerst die Zeile,
prüft dann `unassignVerdict` und liest den Mandanten erst danach; der CLI-Weg
(`features/devices/admin.ts`) folgt derselben Reihenfolge. Verhaltensunterschied nur im
Eckfall „Zustand ungültig **und** `tenant_id` zeigt ins Leere": dann kommt der Zustands-Satz
statt des 404-artigen Mandanten-Grundes. Alle AT-Fälle (AT-W7-6, AT-W7-29) bleiben unberührt,
weil sie jeweils nur eine der beiden Bedingungen verletzen. Einordnung: formale
Doku-Code-Abweichung, kein Defekt; entweder Code an §4.4 angleichen oder die bewusste
Reihenfolge (Regel zuerst, Mandant nur bei gültigem Urteil) im Blueprint nachziehen.

### B4 (niedrig, Verständlichkeit) — Wirksamkeitssatz bei späterer Sperre nach gelöster Zuordnung

`console/src/features/devices/assignEffect.ts` (Zweig `unassignEffect`): nach erfolgreicher
Rücknahme (wartend, mandantenlos) kann ein späteres Sperren die Zeile auf `disabled`
(weiterhin mandantenlos) setzen; der Audit-Listeneintrag liest sich dann
„nicht wirksam – Gerät ist nicht wartend", obwohl die Zuordnung gelöst blieb. Der
Spiegel-Check selbst ist vertragstreu (Blueprint §4.6 schreibt die Prüfung gegen „wartend ohne
Mandant" wörtlich vor); der Zuordnungs-Zweig behandelt das Spiegelbild-Szenario
(„später gesperrt — die Zuordnung hielt") ausdrücklich. Vorschlag: einen dritten Satz für
„gelöst, später gesperrt" — Eigentümer-Entscheid, weil §4.6 den Zweig festlegt.

### B5 (niedrig, Doku-Drift) — AT-W7-23 behauptet eine frische CLI-Bestätigung, die es nicht gibt

`docs/ACCEPTANCE_TESTS.md` AT-W7-23 sagt, `device unassign` „verlangt dieselbe frische
Bestätigung". Blueprint §4.7 stellt dagegen ausdrücklich fest: „Die CLI kennt keine frische
Bestätigung: `requireFresh` ist ein Weg der Konsole"; der CLI-Code (`src/cli/device.ts`,
`unassignDevice`) enthält keine Frische-Prüfung, und die zitierten CLI-Tests prüfen keine.
Die Abnahme-Liste ist damit die einzige Stelle, die der as-built-Wirklichkeit und dem
Blueprint widerspricht. Empfehlung: Satz auf die benannte as-built-Grenze umstellen
(„CLI ohne frische Bestätigung, Akteur als `--by`/OS-Kenner im Eintrag"), analog zur
Header-Notiz von Abschnitt J.

## Verifiziert sauber (Cross-Audit + eigene Prüfung, ohne Abweichung)

- **Wächter klauselgleich zur Sicht `verbindung`** (alle Klauseln: `art`, `type`,
  `action IN ('new','close')`, `conn_id`, `reported.id`, `reported.uuid`, `observed.zone`,
  `unassignRule.ts:43–50`; Migration `20261125140000_verbindung` gelesen) — ein Gerät mit
  Verbindungsnachweis kann den Wächter nicht passieren; die Klauseln sind gegen die
  Sicht-Migration getestet.
- **Kein Injection-Pfad:** alle Eingaben gehen durch Prisma oder `$1…$3`-Platzhalter; die
  UUID-Form wird vor der ersten Abfrage geprüft (`deviceUnassign.ts:23`).
- **Reihenfolge im Übrigen exakt:** Form → Zeile → reine Regel → Mandant → **Wächter vor
  Anhang** (Verweigerung hinterlässt keinen Eintrag) → Eintrag → bedingtes Update → 409 mit
  eigener Eintragsnummer (B3 betrifft nur 2a/3, s. o.).
- **RBAC:** `requireFresh` (Eigentümer/Admin + Step-Up, `guard.ts:28–30`, `keyrule.ts:63`)
  liegt auf dem gesamten POST-Weg (`route.ts:24`); Auditor, Beobachter und Techniker erhalten
  `403` wie beim Zuordnen (AT-W7-1 as-built). Die Blueprint-Prämisse „Techniker mit Step-Up"
  war bereits im Implementierungsjob offen abweichend dokumentiert und in
  `ACCEPTANCE_TESTS.md` (AT-W7-1 samt Header-Notiz) nachgezogen — Doku und Code stimmen überein.
- **Hash-Kette:** `appendLedger` mit Ankerquelle, Nutzlast `device_unassign` in der
  vertraglichen Form (ohne `previous_tenant_id`), Aktions-Typ registriert sich selbst;
  `verifyLedger` in jedem DB-Test grün.
- **CLI-Parität:** `device unassign` nimmt denselben Akteur-Träger (`by` + `os_user`),
  dieselben Sätze und denselben Wächter; Mehrdeutigkeit bei Prefix-Suche wird verweigert (LR-7).
- **Wirksamkeits-Leser:** `attachAssignEffects` liest den Mandanten für beide Typen aus
  `payload.tenant` (bewusst kein `previous_tenant_id`, AT-W7-12); die attempts-Query bleibt auf
  `device_assign` beschränkt; der `device_assign`-Zweig bleibt unverändert.
- **UI-Zustandsmaschine:** Busy-Flag immer in `finally` geräumt, Fokus-Rückkehr nur bei
  frischer, weiterhin rücknehmbarer Zeile (`use-unassign-run.ts`); Knopf nur unter
  `unassignVerdict().ok` (`devices-row.tsx`); POST-Körper deckungsgleich mit der Route.
- **Hygiene:** kein `as any`, keine Non-Null-Assertion in den Wave-7-Dateien; Dateigrößen:
  `devices-row.tsx` 219 ≤ 220, `devices-panel.tsx` 272 ≤ 290, `devices-filter-bar.tsx` 46,
  `use-unassign-run.ts` 56; `unassign.db.test.ts` 424 > 300 als bewusste WARN-Ausnahme
  (BLOCK-Grenze 500 unterschritten). **Kein C++-/Deploy-Berührung:** der Wave-7-Commit ändert
  nichts unter `deploy/` und keine Prisma-Migration (`git diff --name-only` geprüft).

## Abnahmeliste (Abschnitt J) — Abdeckung geprüft

AT-W7-1, 2, 8, 30 (+Falsifikation) in `unassign-route.db.test.ts`; AT-W7-9+11 (kombiniert),
10, 12, 13, 14, 15, 16, 17, 18, 26, 29, 31 in `unassign.db.test.ts`; AT-W7-4..6, 27
(+Falsifikation) in `unassignRule.test.ts`; AT-W7-19/21/22/27 in `16-geraete-unassign.spec.ts`;
AT-W7-28 als Mess-Gate. Die Testsuiten sind mit diesen Nummern grün; AT-W7-3/7 tragen die
Unit-Suite (Satz-Sharing) bzw. die E2E-Suite. Offen nur die Doku-Abweichung B5 (AT-W7-23).

## Fazit

Der Wave-7-Stand ist in sich vertragstreu, ohne stillen Vertragsbruch: alle
Implementierungs-Abweichungen sind offen dokumentiert und hier bestätigt. Fünf Befunde gehen zur
Eigentümer-Entscheidung weiter (B1 Härtung des bedingten Updates, B2 Fehler-Klassifizierung im
Einzelweg, B3 Reihenfolge 2a/3, B4 Wirksamkeitssatz, B5 Doku-Drift AT-W7-23) — keiner davon
blockiert die Welle. Der dokumentierte Perf-Punkt ist mit drei Knoten-Regimen und einer
Last-Stichprobe belegt und eingeordnet: auf diesem Knoten bleibt das Gate in beiden Regimen grün
(523,8 isoliert / 688,1 unter Last bei 100k), die 2000-ms-Grenze misst den Datenträger und die
Last mit, nicht die Kette. Alle Wave-7-Grenzen halten mit großem Abstand (Wächter 0,8 ms bei 1M,
44,6 ms Ausreißer bei 100k unter Last, gegen 300/800 ms).
