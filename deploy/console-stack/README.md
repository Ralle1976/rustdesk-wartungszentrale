# Wartungszentrale Console — Produktiv-Container-Stack

Reproduzierbares Docker-Compose-Deployment für die eigenentwickelte **Wartungszentrale-Konsole** (`console/` — Next.js 16 + PostgreSQL 16 mit getrennten Rollen `wartung_owner` / `wartung_app`, Hash-Ledger-Anker-Volume und Traefik-HTTPS-Routing).

## Schnellstart (Linux-Host mit Traefik)

```bash
cd deploy/console-stack
cp .env.example .env
# Alle Passwörter & ADDRESS_TAG_KEY in .env mit Zufallswerten füllen (chmod 600 .env)

# 1. Images bauen
docker compose build

# 2. PostgreSQL + Härtung + Migrationen + ersten Ledger-Anker initialisieren
docker compose up -d postgres
docker compose run --rm -v "$PWD/bootstrap-db.sh:/tmp/bootstrap-db.sh:ro" cli bash /tmp/bootstrap-db.sh

# 3. Initiales Eigentümer-Einrichtungswort erzeugen (15 Min gültig für /einrichtung)
docker compose run --rm cli npm run cli -- person bootstrap --name "Admin"

# 4. Web-Konsole starten
docker compose up -d console
```

## Hinweise zur Sicherheit & Zwei-Zonen-Trennung

- Der Web-Container (`console`) erhält **nur** `APP_DATABASE_URL` (`wartung_app`) und liest das Anker-Volume `console-anchor` **read-only**.
- `MIGRATION_DATABASE_URL` (`wartung_owner`) und PostgreSQL-Superuser-Zugangsdaten existieren ausschließlich im `cli`-Service bei Migrationen/Wartung.
- Browser-UI (`CONSOLE_HOST`) und Geräte-APIs (`DEVICE_API_HOST` für `kunden`, optional `DEVICE_API_HOST_INTERN` für `intern`) sind in `proxy.ts` strikt getrennt (`DEVICE_ZONES=...=kunden,...=intern`).
- **Owner-Recovery standardmäßig geschlossen (`ALLOW_WEB_RECOVERY=0`):** Die Login-Seite `/anmeldung` zeigt keine öffentlichen Setup-/Recovery-Links. Im Notfall per SSH kurzzeitig `ALLOW_WEB_RECOVERY=1` setzen → `docker compose up -d console` → über `/wiederherstellung` Passkey erneuern → wieder auf `ALLOW_WEB_RECOVERY=0` zurückstellen und `docker compose up -d console`. Einladungen / Ersteinrichtung laufen direkt über `<CONSOLE_ORIGIN>/einrichtung`.
- **Healthcheck des Console-Containers:** Die Compose-Datei fragt alle 30 s `curl -fsS http://127.0.0.1:3000/api/health/ping` ab — öffentlich, ohne Anmeldung, und die Antwort verrät nichts außer dass der Server antwortet. Der Integritäts-Status `GET /api/health` (Datenbank, Kettenkopf, Anker) verlangt eine Anmeldung; ein fehlgeschlagener Schritt trägt in der Antwort nur feste Worte (`database unreachable`, `ledger unreadable`, `anchor unreadable`), die Ursache steht als Name und Code im Log des Containers (`docker compose logs console`). Fällt die Datenbank aus, antwortet der Status mit dem geordneten 503 (`ok: false`, `database.error: database unreachable`) statt mit einer allgemeinen Ablehnung — die Anmeldung steht in derselben Datenbank und fällt dort mit aus. Er antwortet auch ungesund: eine beschädigte Kette (`ledger damaged`), eine Kette mit Einträgen ohne Anker (`anchor missing`) und ein Anker, der nicht zur Kette passt (`anchor mismatch`) melden `ok: false` mit `503`, weil in diesen Zuständen jeder Schreibvorgang scheitert. Keine Antwort dieses Weges trägt `cache-control` ohne `no-store`.
