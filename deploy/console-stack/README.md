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

## Hinweise zur Sicherheit

- Der Web-Container (`console`) erhält **nur** `APP_DATABASE_URL` (`wartung_app`) und liest das Anker-Volume `console-anchor` **read-only**.
- `MIGRATION_DATABASE_URL` (`wartung_owner`) und PostgreSQL-Superuser-Zugangsdaten existieren ausschließlich im `cli`-Service bei Migrationen/Wartung.
