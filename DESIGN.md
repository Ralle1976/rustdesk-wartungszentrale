# DESIGN.md — RustDesk Wartungszentrale

Vertrag für die Gestaltung der Konsole (`console/`). Er beschreibt, was heute
gilt; neue Oberflächen halten sich daran, statt einen zweiten Stil einzuführen.

## Ästhetische Richtung

- **Domäne:** Betriebswerkzeug für Fernwartung. Ruhige, dichte Arbeitsflächen
  wie ein Leitstand, keine Marketing-Optik.
- **Flächenmodus:** dunkles, mattes Graphit (`#0b0f17` Grund, `#111827`
  Fläche, `#161f30` gehoben).
- **Schrift:** IBM Plex Sans (400/600/700) und IBM Plex Mono, selbst
  ausgeliefert (SIL OFL). Kennungen, Zeiten und Zahlen in der Monospace bzw.
  mit `font-variant-numeric: tabular-nums`.

## Tokens (`console/src/app/styles/tokens.css`)

| Token | Wert | Verwendung |
| --- | --- | --- |
| `--bg-base` | `#0b0f17` | Seitenhintergrund |
| `--bg-surface` | `#111827` | Panels, Tabellenrahmen |
| `--bg-elevated` | `#161f30` | Hover, gehobene Flächen |
| `--border-subtle` | `#243248` | 1-px-Trenner |
| `--border-strong` | `#334766` | Rahmen von Bedienelementen |
| `--text-primary` | `#f1f5f9` | Fließtext, Überschriften |
| `--text-secondary` | `#94a3b8` | Sekundärzeilen, Labels |
| `--accent-cyan` | `#22d3ee` | Fokusring, Links, aktive Zustände |
| `--accent-emerald` | `#10b981` | Erfolg/Signal (nur Status) |
| `--accent-amber` | `#f59e0b` | Warnung (nur Status) |
| `--accent-rose` | `#ef4444` | Gefahr, destruktive Bestätigung |
| `--radius-sm` / `--radius-md` / `--radius-lg` | `0.45rem` / `0.75rem` / `1rem` | Bedienelemente / Panels / große Flächen |

Zustände tragen immer Text: `pill-ok`, `pill-warn`, `pill-danger`,
`pill-info`, `pill-neutral` sind zusätzlich zur Farbe beschriftet
(z. B. „● Aktiv“, „✕ Gesperrt“).

## Layout und Dichte

- Rahmen: Shell mit Kopfzeile, Seitennavigation, Hauptbereich; auf Telefonen
  klappt die Navigation hinter den Knopf „Menü“ (nennt die offene Seite).
- Listen: dichte Tabellen mit 1-px-Trennern, keine Kartenwolke. Unter 720 px
  wird jede Zeile ein Block aus Label/Wert-Paaren (`data-label`).
- Zahlen und Zeiten stehen rechtsbündig bzw. in einer Spalte mit fester
  Figurenbreite; IDs brechen nie um.
- Radien bleiben klein; Elevation über Rand und Flächenabstufung, nicht über
  gestapelte Schatten.

## Bewegung

- Nur Farben und Transform, 150–200 ms, kein `transition-all`.
- `prefers-reduced-motion` wird respektiert (globale Regel in `a11y.css`).
- Fokus: 2-px-Ring in `--accent-cyan` mit 2 px Abstand; nach Bestätigungen
  kehrt der Fokus auf den Auslöser zurück (`useFocusWhenReady`).

## Verboten in diesem Repo

- Blau-Violett-Verläufe, leuchtende Hintergrundorbits, Glas-Effekte.
- Zentrierte „Sparkle“-Helden und drei gleich breite Feature-Karten.
- `rounded-2xl`/`shadow-2xl` auf verschachtelten Containern.
- Farbe allein als Bedeutung; dekorative Kennzahlen ohne Datenquelle.
- Inline-Styles (die strikte CSP verbietet sie); Gestaltung nur über die
  Stylesheets in `console/src/app/styles/`.
