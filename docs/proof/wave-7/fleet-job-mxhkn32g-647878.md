# Wave 7 — Job-Protokoll „Zuordnung zurücknehmen" (`job-mxhkn32g-647878`)

Datum: 2026-12-10 · Branch: `fleet/job-mxhkn32g-647878` · Stützpunkt: `main` @ `38bb467`
Blueprint: `docs/wave-7-blueprint.md` (verifiziert) · Abnahmeliste: `docs/ACCEPTANCE_TESTS.md` Abschnitt J

## Auftrag

Endnutzer-Feature „Zuordnung zurücknehmen" (`device_unassign`) inklusive
Kettenwächter-Invariante — Backend, API/Schemas, UI, CLI, Unit-/Integrationstests,
SAST/Zero-Leak, negative Auth- und Rollen-Grenztests. Kein Produkt-Code außerhalb des
Blueprints; einzige Ausnahme war der typspezifische Wirksamkeits-Zweig in
`attachAssignEffects`. Keine Migration diese Welle.

## Stufen

| Stufe | Inhalt | Zustand |
| --- | --- | --- |
| 1–3 | Backend-Regel (`unassignRule.ts`), Service (`deviceUnassign.ts`), Route (`/api/admin/devices`), Audit-Beschriftung, Wirksamkeits-Zweig | ✓ |
| 4 | CLI (`device unassign`), Filter-Bar-Ausgliederung, Hook (`use-unassign-run.ts`), Zeile (219 ≤ 220), Panel (272 ≤ 290) | ✓ tsc/eslint grün |
| 5 | E2E Spec 16 (`16-geraete-unassign.spec.ts`), 14 visuelle Aufnahmen (`docs/qa_visual_proof/wave7_geraete_unassign/`) | ✓ 2/2 (Run 5, 16,6 s) |
| 6 | Mess-Gate AT-W7-28, Doku (Abschnitt J, Messprotokoll, CHANGELOG, README), Gates | ✓ (Befund s. u.) |

## Gates

| Gate | Befehl | Ergebnis |
| --- | --- | --- |
| Typen | `npx tsc --noEmit` | grün (0 Fehler) |
| Lint | `npm run lint` | grün |
| Unit | `npm test` | grün — 536/536 in 78 Dateien |
| DB | `npm run test:db` | 236/238 grün; **2 rot — Wave-6-Bestands-Gate**, s. Befund unten |
| Wächter-Mess-Gate | AT-W7-28 in `unassign-perf.db.test.ts` | grün — 0,7 ms @ 100k, 0,8 ms @ 1M (Grenzen 300/800 ms), Protokoll `messung-waechter.md` |
| Build | `npm run build` | grün |
| Zero-Leak | `node scripts/zero-leak-check.mjs --worktree --history` | **0 Befunde** (vom Repo-Root) |
| E2E | `npm run test:e2e` (Spec 16) | grün — 2/2, 16,6 s |

### Befund: Wave-6-Batch-Gate auf diesem Knoten überschritten — auch ohne den Wave-7-Diff

`wave6-perf.db.test.ts` (Stage-7-Messung der Wave 6, Grenze „Batch 100 Geräte" ≤ 2000 ms)
scheitert in der Suite und **isoliert**: langsamster Batch **3023 ms** @ 100k bzw.
**2946 ms** @ 1M. Zur Trennung „Diff oder Umgebung" wurde derselbe isolierte Lauf auf dem
**Stützpunkt** `38bb467` (Wave-7-Diff per `git stash` beiseitegelegt und danach
zurückgeholt) wiederholt: dort **2948 ms** @ 100k und 4238 ms „Batch ohne Writer" @ 1M —
die Überschreitung existiert ohne den Wave-7-Diff gleich (im selben Rauschen; die
Zwischenwerte streuen stark, auch der Audit-Export: 29–40 ms vs. 64–107 ms in zwei
aufeinanderfolgenden Läufen). **Der Wave-7-Diff verschlechtert den Weg nicht.** Die
NVMe-Verifizierung der Wave 6 (`7270bb1`) war auf diesem Knoten grün; seitdem hat sich
der Zustand des Knotens so verändert, dass die 2000-ms-Grenze generell nicht mehr hält.

Konsequenz: Die Grenzen der Wave 6 wurden **nicht** still angepasst (das ist nach
AT-W6-34 eine Eigentümer-Entscheidung). Der Befund wird hier dokumentiert und dem
Eigentümer gemeldet. Alle **Wave-7**-Grenzen (AT-W7-28) halten mit großem Abstand.

## Diff-Scope

Geändert (14): `CHANGELOG.md`, `README.md`, `docs/ACCEPTANCE_TESTS.md`,
`console/e2e/proof.ts`, `console/src/app/api/admin/devices/route.ts`,
`console/src/app/audit/auditLabels.ts`, `console/src/app/geraete/devices-labels.ts`,
`console/src/app/geraete/devices-panel.tsx`, `console/src/app/geraete/devices-row.tsx`,
`console/src/cli/device.ts`, `console/src/cli/main.ts`,
`console/src/features/audit/service.ts`, `console/src/features/devices/admin.ts`,
`console/src/features/devices/assignEffect.ts`.
Neu (9 + Protokolle): `console/e2e/16-geraete-unassign.spec.ts`,
`console/src/app/geraete/devices-filter-bar.tsx`, `console/src/app/geraete/use-unassign-run.ts`,
`console/src/features/admin/deviceUnassign.ts`, `console/src/features/devices/unassignRule.ts`
(+ `unassignRule.test.ts`, `unassign.db.test.ts`, `unassign-route.db.test.ts`,
`unassign-perf.db.test.ts`), `docs/proof/wave-7/`. Keine Migration, keine Datei außerhalb
der Konsolen-Quelle, Tests und Doku (AT-W7-25).

## Dateigrößen (AT-W7-20)

| Datei | Zeilen | Grenze |
| --- | --- | --- |
| `devices-row.tsx` | 219 | ≤ 220 ✓ |
| `devices-panel.tsx` | 272 | ≤ 290 ✓ |
| `devices-filter-bar.tsx` (neu) | 46 | — |
| `use-unassign-run.ts` (neu) | 56 | — |
| `deviceUnassign.ts` (neu) | 76 | — |
| `unassignRule.ts` (neu) | 70 | — |
| `unassignRule.test.ts` (neu) | 145 | — |
| `unassign.db.test.ts` (neu) | 424 | WARN > 300 (bewusst: fünf Describe-Gruppen einer Datei; BLOCK-Grenze 500 unterschritten) |
| `unassign-route.db.test.ts` (neu) | 174 | — |
| `unassign-perf.db.test.ts` (neu) | 230 | — |
| `16-geraete-unassign.spec.ts` (neu) | 175 | — |
| Bestand, unverändert im Kern: `audit/service.ts` 334, `devices/admin.ts` 228 | — | `service.ts` > 300: Aufteilung nachgelagert notiert (Bestands-Datei, nur Labels/Zweig berührt) |

## Abweichungen vom Blueprint — offen statt stillschweigend

1. **Rollen (AT-W7-1):** Die Prämisse der Blueprint-Gruppentabelle („Techniker mit
   Step-Up") traf auf den bestehenden Zuordnungsweg nicht zu: `mayChange`
   (`console/src/features/auth/keyrule.ts:63`) ist Eigentümer/Admin; die Rücknahme erbt
   genau diese Rechte. Blueprint §6 nennt die Trennung selbst als
   permission-key-Eigentümer-Entscheid („heute ohne Befund"). As-built formuliert, kein
   Code-Fix.
2. **Nutzlast ohne `previous_tenant_id` (AT-W7-12):** Der entbundene Mandant steht
   vollständig im `tenant`-Objekt (id, name, kind); die Zeile ist danach mandantenlos.
   Ein zusätzliches Feld für den alten Wert würde doppelt lesen.
3. **Prisma-Zonen-Lesen (Abschnitt-J-Header):** DB-Tests setzen die Stale-Sitzung drei
   Stunden zurück statt „fünf Minuten plus eins", weil der generierte Prisma-Client
   `timestamptz` in der Zone des Hosts liest (dev-Kisten mit Europe/Berlin verschieben um
   eine Stunde); drei Stunden liegen sicher jenseits des Fünf-Minuten-Fensters.
4. **E2E-Seed ohne Ketteneintrag:** Spec 16 setzt die Zuordnung per direktem SQL — der
   Verwaltungsverlauf zeigt deshalb genau die Einträge, die die Wave-7-Schritte selbst
   schreiben (Sperre + Rücknahme = 2; Verweigerung = 0, Absatz statt Tabelle).

## Visual-Proof

14 Aufnahmen in `docs/qa_visual_proof/wave7_geraete_unassign/`: Rückfrage und Ergebnis je
1440×900 / 1280×800 / 390×844, Detailseite zweifach. Jede Aufnahme über den `shoot`-Weg
mit `assertCleanLayout`.
