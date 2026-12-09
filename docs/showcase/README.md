# Showcase — Bilder und Demo-Ablauf

Was hier liegt, ist **aus dem laufenden Programm gerendert**, nicht gezeichnet: die Screenshots stammen aus
einem echten Lauf der Konsole gegen eine wegwerfbare PostgreSQL-Datenbank, das Social-Preview aus dem
Chromium-Druck derselben Seite. Die Daten darin sind erfunden (siehe [Herkunft](#herkunft-der-bilder)).

| Datei | Zweck |
| --- | --- |
| [`social-preview-1280x640.png`](social-preview-1280x640.png) | Vorschaubild für GitHub & Co., **exakt 1280 × 640 px** |
| [`screenshots/01-anmeldung.png`](screenshots/01-anmeldung.png) | Der Weg hinein: Passkey, optional Domänen-SSO |
| [`screenshots/02-einrichtung.png`](screenshots/02-einrichtung.png) | Ersteinrichtung mit dem einmaligen Einrichtungswort |
| [`screenshots/03-wiederherstellungscodes.png`](screenshots/03-wiederherstellungscodes.png) | Die Wiederherstellungscodes, die genau einmal gezeigt werden |
| [`screenshots/04-geraete.png`](screenshots/04-geraete.png) | Gerätebestand mit Kennzahlen, Suche, Zonen und Mandanten |
| [`screenshots/05-audit.png`](screenshots/05-audit.png) | Audit-Log: Integritätsprüfung, Kettenkopf, externer Anker |
| [`screenshots/06-benutzer.png`](screenshots/06-benutzer.png) | Personen, Rollen und Einladungen |
| [`screenshots/07-server.png`](screenshots/07-server.png) | Server & Pakete: beide Zonen, SSO, Kundenpaket |
| [`screenshots/08-steuerpult.png`](screenshots/08-steuerpult.png) | Das WebXR-Steuerpult als 3D-Bedienfeld |
| [`screenshots/09-geraete-1280x800.png`](screenshots/09-geraete-1280x800.png) | Dieselbe Geräteliste auf Laptop-Größe |
| [`screenshots/10-geraete-390x844.png`](screenshots/10-geraete-390x844.png) | Die Geräteliste auf dem Telefon |
| [`screenshots/11-audit-390x844.png`](screenshots/11-audit-390x844.png) | Das Audit-Log auf dem Telefon |
| [`screenshots/12-steuerpult-390x844.png`](screenshots/12-steuerpult-390x844.png) | Das Bedienfeld des Steuerpults auf dem Telefon |

Die drei Telefonbilder zeigen, was die Konsole auf 390 Pixel Breite antwortet: Der Bestand
und das Audit-Log bleiben lesbar, und das Steuerpult zeigt sein Bedienfeld allein — der
3D-Raum braucht 1200 Pixel und wird auf einem Telefon nicht gebaut.

---

## Demo-Ablauf: von null bis zum Bild

Der ganze Weg dauert auf einem Rechner mit Docker rund zehn Minuten. Er zeigt dieselben Schritte, die die
Screenshots festhalten.

### 1. Server betreiben

```bash
cd deploy/rustdesk-server
cp .env.example .env          # Image, Ports und Zonen eintragen
docker compose up -d
```

`hbbs`/`hbbr` laufen danach auf `21115`–`21117`. Für den Beweis, dass der Server aus dem Quellcode dieser
Version gebaut ist und nicht aus einem fremden Image, siehe
[`deploy/rustdesk-server/README.md`](../../deploy/rustdesk-server/README.md) und die dort beschriebene
[`build/pins.txt`](../../deploy/rustdesk-server/build/pins.txt).

### 2. Konsole betreiben

```bash
cd deploy/console-stack
cp .env.example .env           # CONSOLE_HOST, DEVICE_API_HOST, Datenbank, CONSOLE_ORIGIN
docker compose up -d
```

`CONSOLE_HOST` und `DEVICE_API_HOST` sind **verschiedene** Namen: die Geräte-API wird nur unter dem
Geräte-Namen erreichbar, die Oberfläche nur unter dem Konsolen-Namen.

### 3. Den Eigentümer anlegen

Niemand kommt ohne Eigentümer hinein, und der Eigentümer entsteht auf der Kommandozeile:

```bash
npm --prefix console run cli -- person bootstrap --name "Eigentuemerin"
```

Der Befehl druckt **einmal** ein Einrichtungswort (20 Zeichen in vier Gruppen, 15 Minuten gültig). Es steht
in keinem Log und in keiner Datenbank im Klartext.

### 4. Passkey anlegen

`/einrichtung` öffnen, das Wort eingeben, „Passkey anlegen“ wählen. Danach zeigt die Seite die
**Wiederherstellungscodes** — zehn Stück, jeder öffnet den Zugang einmal. Sie werden genau hier gezeigt
(`03-wiederherstellungscodes.png`).

### 5. Geräte melden lassen

Ein Client, der auf den Server dieser Installation zeigt, meldet sich über die Geräte-API. In der
Demo werden die Meldungen mit den dokumentierten Nutzlasten nachgestellt:

```bash
curl -sS -X POST http://<geraete-host>/api/heartbeat \
  -H 'content-type: application/json' \
  -d '{"id":"410200301","uuid":"c2hvdy1kZXYtMQ","ver":"1.5.3"}'

curl -sS -X POST http://<geraete-host>/api/sysinfo \
  -H 'content-type: application/json' \
  -d '{"id":"410200301","uuid":"c2hvdy1kZXYtMQ","hostname":"BERLIN-CAD-01","os":"Windows 11 Enterprise","cpu":"AMD Ryzen 9 7900","memory":"32 GB","username":"m.schulz"}'
```

Neue Geräte stehen auf **„Wartend auf Freigabe“** (`04-geraete.png`) und werden erst nach der Zuordnung zu
einem Mandanten freigegeben. Das ist Absicht: ein unbekannter Client bekommt keine Sitzung.

### 6. Den Ablauf im Steuerpult zeigen

`/steuerpult` öffnet das 3D-Bedienfeld (`08-steuerpult.png`): links der Gerätebestand mit Alarmen, in der
Mitte die Sitzung mit Terminal und Auslastung, rechts Telemetrie und Schnellbefehle. Unter 1200 px Breite
zeigt die Seite das Bedienfeld ohne 3D-Raum — das ist der Rückfallweg, kein Fehler.

---

## Die Bilder erneut erzeugen

```bash
npm --prefix console ci
npm --prefix console run build

# Social Preview (1280x640)
npm --prefix console run showcase:preview

# Screenshots (startet wegwerfbare Datenbank + Produktionsbuild, ~1 Minute)
npm --prefix console run showcase:shots
```

Beide Befehle laufen auf Windows, macOS und Linux gleich: `showcase:preview` rendert das Vorschaubild,
`showcase:shots` setzt `SHOWCASE=1` in der Umgebung des Kindprozesses (die Schreibweise `SHOWCASE=1 …` ist
Shell-Syntax und funktioniert in `cmd.exe`, das npm auf Windows verwendet, nicht).

`console/e2e/10-showcase.spec.ts` startet über den vorhandenen globalen Aufbau eine **eingebettete
PostgreSQL** und zwei Instanzen des Produktionsbuilds. Es legt den Eigentümer an, meldet vier Geräte und
schreibt die Bilder. Vor jedem Bild prüft es dieselben Regeln, die auch die übrigen visuellen Prüfungen
nutzen: kein horizontaler Überlauf, keine überlappenden Bereiche, keine abgeschnittenen Wörter in
Kopierfeldern — dazu **null** Konsolenfehler, **null** CSP-Verstöße und **null** Antworten mit Status ≥ 500.
Ein Bild, das diese Prüfung nicht besteht, entsteht gar nicht.

Ohne `SHOWCASE=1` überspringt sich die Datei selbst; sie ist kein Teil des CI-Laufs.
---

## Herkunft der Bilder

- **Echt gerendert.** Die Screenshots sind PNG-Aufnahmen von Chromium aus dem laufenden Produktionsbuild
  (`next build` + `next start`), keine Nachbauten. Das Social-Preview entsteht im selben Browser aus
  HTML/CSS, das die Farbwerte und die Schrift der Konsole verwendet (`console/src/app/styles/tokens.css`,
  `console/public/fonts/`).
- **Erfundene Daten.** Geräte-IDs und Hostnamen sind ausgedacht. Die IP-Adressen stammen aus dem
  Dokumentationsbereich nach RFC 5737 (`203.0.113.0/24`, `198.51.100.0/24`) und gehören niemandem. Die Zonen
  heißen `wartung-dev-kunden.test` / `wartung-dev-intern.test` — die Endung `.test` ist für Tests reserviert.
- **Keine Produktivdaten.** Die Bilder stammen aus einem Wegwerf-Cluster, das nach dem Lauf gelöscht wird.
  Es gibt keinen Weg, von hier aus ein echtes System zu erreichen.
- **Keine Geheimnisse.** Es sind keine Schlüssel, Passwörter oder echten Adressen zu sehen. Das
  Zero-Leak-Gate (`node scripts/zero-leak-check.mjs --worktree --history`) prüft die Bilder als
  Binärdateien mit und schlägt bei einem Verstoß an.
- **Lokale Adressen in den Bildern.** Die Weiterleitungs-Adresse der SSO-Karte zeigt
  `localhost:3100`, weil der Lauf gegen den lokalen Testserver geht. In einer echten Installation
  steht dort die Adresse der Konsole; der Wert kommt aus `CONSOLE_ORIGIN`, und `SSO_REDIRECT_URI`
  überschreibt ihn.
