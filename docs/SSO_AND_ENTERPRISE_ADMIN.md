# Enterprise Admin-Dashboard & Domänen-SSO (OIDC / Entra ID / ADFS / LDAP)

Diese Anleitung beschreibt den Betrieb des Enterprise Admin-Dashboards sowie die optionale Anbindung der Wartungszentrale an bestehende Unternehmensverzeichnisse über **OpenID Connect (OIDC)** mit **Authorization Code + PKCE (`S256`)** und **Fail-Closed-Gruppen-Mapping**.

> **Zero-Breakage-Prinzip:** Ohne gesetzte `SSO_*`-Variablen arbeitet die Wartungszentrale unverändert im lokalen **Passkey-/WebAuthn-Modus**. Domänen-SSO ist vollständig additiv.

---

## 1. Rollenmodell (RBAC) & Audit-Garantien

| Rolle | DB-Wert | Geräte & Mandanten | Benutzer & Rollen | VR-Steuerpult | Audit-Log & Integrität | Audit-Export (CSV/JSON) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Eigentümer** | `owner` | Vollzugriff (5-Min.-Re-Auth) | Vollzugriff (nur Bootstrap + Recovery-Codes) | Vollzugriff | Vollzugriff | Ja (mit Pflicht-Ledger-Eintrag) |
| **Admin** | `admin` | Vollzugriff (5-Min.-Re-Auth) | Einladen, Rollenwechsel (nie `owner`), Sperren, Passkey-Reset | Vollzugriff | Vollzugriff | Ja (mit Pflicht-Ledger-Eintrag) |
| **Techniker** | `technician` | Lesen | Lesen | Vollzugriff | Lesen | Nein (`403`) |
| **Auditor mit Export** | `auditor` | **Strikt Read-Only** (`403` auf Mutationen) | **Strikt Read-Only** (`403` auf Mutationen) | Lesen | Vollzugriff + Integritätsprüfung | Ja (mit Pflicht-Ledger-Eintrag) |
| **Auditor ohne Export** | `observer` | **Strikt Read-Only** | **Strikt Read-Only** | Lesen | Lesen | Nein (`403`) |

Die Seiten nennen beide Rollen „Auditor“ (`roleLabel` in `src/features/auth/keyrule.ts`) und unterscheiden sie dort, wo der Unterschied etwas entscheidet: im Rollenmenü und in der Rollenspalte der Benutzer-Seite („Auditor mit Export“, „Auditor ohne Export“, `src/app/benutzer/users-labels.ts`) und im Text eines Audit-Eintrags, der eine Person mit ihrer Rolle anlegt oder von der einen zur anderen wechselt — sonst hieße der Wechsel „von Auditor zu Auditor“ (`src/app/audit/auditLabels.ts`). Die Rollenanzeige im Seitenkopf und die Spalte „Ausgeführt von“ des Audit-Logs nennen für beide „Auditor“. Die Tabelle hier führt den Datenbank-Wert mit.

„Lesen" am VR-Steuerpult heißt: beide Auditor-Rollen sehen den 3D-Raum mit den Beispieldaten, aber der Server übergibt dem Browser dieser Konten die Adresse des RustDesk-Gateways nicht (`console/src/app/steuerpult/page.tsx`). Das Bedienfeld hat für sie keinen Schalter, und jeder Befehl aus dem Raum wird mit „nicht ausgeführt: Ihre Rolle darf nicht fernsteuern" abgewiesen. Die End-to-End-Prüfung `aReader_looksIntoTheRoomAndSendsNothing` (Spec 06) stellt fest, dass die Adresse weder im HTML noch in einem Socket dieser Sitzung auftaucht.

### Sicherheitsinvarianten

1. **Keine Owner-Eskalation über SSO oder Admin-UI:** Die Rolle `owner` existiert maximal einmal (`person_owner_once`), wird ausschließlich per CLI-Bootstrap eingerichtet und kann niemals über `SSO_GROUP_ROLE_MAP` oder `/benutzer` vergeben werden.
2. **Fail-Closed-Gruppen-Mapping:** Domänenkonten ohne passende Gruppe in `SSO_GROUP_ROLE_MAP` erhalten keinen Zugang (`sso_login_denied` im unveränderlichen Ledger).
3. **Passkey-Step-Up für kritische Admin-Eingriffe:** Bei `SSO_STEP_UP_PASSKEY=1` (Standard) starten SSO-Sitzungen mit `verified_at = null`. Kritische Schreibaktionen auf `/geraete` und `/benutzer` fordern weiterhin eine frische WebAuthn-Bestätigung innerhalb der letzten 5 Minuten (`/api/auth/confirm/*`).
4. **Protokollierter Audit-Export:** Jeder CSV- oder JSON-Export auf `/audit` (`POST /api/admin/audit/export`) schreibt verbindlich einen `audit_export`-Eintrag in `public.ledger_entry` und neutralisiert CSV-Formelinjektionen (`=`, `+`, `-`, `@`).

---

## 2. Umgebungsvariablen für Domänen-SSO

| Variable | Pflicht bei SSO | Standard | Beschreibung |
| :--- | :--- | :--- | :--- |
| `SSO_ENABLED` | Nein | automatisch aktiv sobald `SSO_ISSUER_URL` + `SSO_CLIENT_ID` gesetzt sind | `1` zum Erzwingen, `0` zum expliziten Deaktivieren |
| `SSO_PROVIDER_NAME` | Nein | `Domänen-SSO` | Anzeigename auf `/anmeldung` und `/server` (z. B. `Microsoft Entra ID`, `Windows ADFS`, `Keycloak AD`) |
| `SSO_ISSUER_URL` | Ja | — | Basis-URL des OIDC-Issuers (`https://...`; `http://` nur für `localhost`/`127.0.0.1` in Tests). Discovery erfolgt über `/.well-known/openid-configuration`. |
| `SSO_CLIENT_ID` | Ja | — | OIDC Client-ID / Application-ID |
| `SSO_CLIENT_SECRET` | Optional | leer (Public PKCE Client) | Client-Secret für vertrauliche Server-Clients (niemals committen, nur per Secret-Store/Env übergeben) |
| `SSO_GROUP_ROLE_MAP` | Ja | — | Zuordnung von Domänen-/IdP-Gruppen auf `admin`, `technician` oder `auditor` (JSON-Objekt oder `Gruppe=Rolle,...`) |
| `SSO_GROUPS_CLAIM` | Nein | `groups,roles` | Kommagetrennte Liste der ID-Token-Claims, aus denen Gruppen/Rollen gelesen werden |
| `SSO_SCOPES` | Nein | `openid profile email` | Angeforderte OIDC-Scopes (`openid` wird immer ergänzt) |
| `SSO_REDIRECT_URI` | Nein | `${CONSOLE_ORIGIN}/api/auth/sso/callback` | Exakte Callback-URL für die Registrierung im IdP |
| `SSO_STEP_UP_PASSKEY` | Nein | `1` | `1`: kritische Admin-Aktionen fordern Passkey-Re-Auth (5 Min.); `0`: SSO-Login bestätigt Sitzung direkt |

### Endpunkte

- `GET /api/auth/sso/status` — geheimnisfreier Status für UI und Monitoring (`enabled`, `providerName`, `issuerHost`, `groupMappingCount`, `stepUpPasskey`)
- `GET /api/auth/sso/login` — startet Authorization Code + PKCE (`S256`) mit `state`/`nonce` in kurzlebigem `HttpOnly; Secure; SameSite=Lax`-Cookie (`__Host-wartung-sso`, 5 Min. TTL)
- `GET /api/auth/sso/callback` — prüft Single-Use-`state`, tauscht Code + `code_verifier`, verifiziert JWS-Signatur gegen JWKS (nur asymmetrische Algorithmen `RS*`/`PS*`/`ES*`/`EdDSA`), prüft `iss`, `aud`/`azp`, `exp`, `nbf`, `nonce` (inkl. Replay-Schutz), mappt Domänengruppen und verknüpft/provisioniert `sso_identity` + `person`

---

## 3. Einrichtung: Microsoft Entra ID (Azure AD)

1. Im **Microsoft Entra Admin Center** unter *App-Registrierungen → Neue Registrierung* eine App anlegen:
   - **Plattform:** Web
   - **Umleitungs-URI:** `https://<ihre-konsole>/api/auth/sso/callback`
2. Unter **Zertifikate & Geheimnisse** einen geheimen Clientschlüssel anlegen (oder für Public PKCE weglassen).
3. Unter **Tokenkonfiguration → Gruppenanspruch hinzufügen**:
   - **Sicherheitsgruppen** aktivieren und in ID-Token die **Gruppen-ID** (oder bei Hybrid-AD *sAMAccountName*) ausgeben lassen.
   - Alternative bei >200 Gruppen: **App-Rollen** (`wartung-admin`, `wartung-tech`, `wartung-audit`) definieren und Gruppen diesen App-Rollen zuweisen — die Werte landen im `roles`-Claim.
4. Umgebungsvariablen setzen:

```env
SSO_ENABLED=1
SSO_PROVIDER_NAME=Microsoft Entra ID
SSO_ISSUER_URL=https://login.microsoftonline.com/<TENANT_ID>/v2.0
SSO_CLIENT_ID=<APPLICATION_CLIENT_ID>
SSO_CLIENT_SECRET=<CLIENT_SECRET>
SSO_GROUPS_CLAIM=groups,roles
SSO_GROUP_ROLE_MAP={"<OBJ_ID_ADMINS>":"admin","<OBJ_ID_TECHNIKER>":"technician","<OBJ_ID_AUDITOREN>":"auditor"}
SSO_STEP_UP_PASSKEY=1
```

---

## 4. Einrichtung: Windows Server ADFS (On-Premises Active Directory)

1. In der **ADFS-Verwaltung** unter *Anwendungsgruppen → Anwendungsgruppe hinzufügen* das Profil **Serveranwendung für den Zugriff auf eine Web-API** wählen.
2. **Serveranwendung:**
   - **Umleitungs-URI:** `https://<ihre-konsole>/api/auth/sso/callback`
   - **Client-ID** notieren und optional ein **Shared Secret** erzeugen.
3. **Web-API:**
   - **Bezeichner:** identisch zur `SSO_CLIENT_ID` (damit `aud` im ID-Token exakt passt).
   - **Ausstellungstransformationsregeln (Issuance Transform Rules):**
     - Regel 1: *LDAP-Attribute als Ansprüche senden* → `Display-Name` → `name`, `E-Mail-Addresses` → `email`, `User-Principal-Name` → `preferred_username`.
     - Regel 2: *Gruppenmitgliedschaft als Anspruch senden* (oder benutzerdefinierte Regel für `Token-Groups - Unqualified Names`) auf den Claim-Typ `groups`.
4. Umgebungsvariablen setzen:

```env
SSO_ENABLED=1
SSO_PROVIDER_NAME=Windows ADFS
SSO_ISSUER_URL=https://adfs.corp.example/adfs
SSO_CLIENT_ID=<ADFS_CLIENT_ID>
SSO_CLIENT_SECRET=<ADFS_CLIENT_SECRET>
SSO_GROUPS_CLAIM=groups
SSO_GROUP_ROLE_MAP=Wartung-Admins=admin,Wartung-Techniker=technician,Wartung-Audit=auditor
SSO_STEP_UP_PASSKEY=1
```

> Hinweis: ADFS sendet den `groups`-Claim bei genau einer Gruppenmitgliedschaft gelegentlich als einzelnen String statt als Array. Der Adapter normalisiert beide Formen automatisch.

---

## 5. Einrichtung: Active Directory / LDAP über Keycloak (OIDC-Broker)

Für klassische On-Premises-Active-Directory- oder OpenLDAP-Verzeichnisse ohne eigenes ADFS empfiehlt sich Keycloak als OIDC-Broker:

1. In Keycloak unter **User Federation → Add LDAP provider** die AD-/LDAP-Anbindung inklusive **Group LDAP Mapper** konfigurieren.
2. Einen neuen **OIDC Client** anlegen:
   - **Valid redirect URIs:** `https://<ihre-konsole>/api/auth/sso/callback`
   - **PKCE Code Challenge Method:** `S256`
   - **Client Scope / Mapper:** *Group Membership* auf Token-Claim-Name `groups` mit **Add to ID token = ON** (ohne führenden `/` bei *Full group path = OFF*, oder exakte Pfade in `SSO_GROUP_ROLE_MAP` eintragen).
3. Umgebungsvariablen setzen:

```env
SSO_ENABLED=1
SSO_PROVIDER_NAME=Domänen-LDAP (Keycloak)
SSO_ISSUER_URL=https://sso.corp.example/realms/wartung
SSO_CLIENT_ID=wartungszentrale-console
SSO_CLIENT_SECRET=<KEYCLOAK_CLIENT_SECRET>
SSO_GROUPS_CLAIM=groups
SSO_GROUP_ROLE_MAP={"Wartung-Admins":"admin","Wartung-Techniker":"technician","Wartung-Auditoren":"auditor"}
SSO_STEP_UP_PASSKEY=1
```

---

## 6. Datenbank-Migration (Rollout)

Die Stage-3-Erweiterung ergänzt `public.sso_identity` (mit `SELECT, INSERT, UPDATE` für `wartung_app`, kein `DELETE`) und erweitert den `CHECK`-Constraint von `public.person.role` additiv um `auditor`:

```bash
cd console
MIGRATION_DATABASE_URL="postgresql://wartung_owner:<passwort>@<host>:5432/<db>" npm run db:migrate
```

**Niemals** `prisma db push` oder `prisma migrate dev` gegen eine Projekt-Datenbank ausführen — ausschließlich `npm run db:migrate` (`prisma migrate deploy`).

---

## 7. Admin-Seiten im Überblick

- **`/geraete`** — Flotten-KPIs, Live-Suche, Zone-/Status-Filter, Kundenmandanten anlegen, wartende Geräte zuordnen/freigeben oder sperren (mit Ledger-Sequenznummer) und 1-Klick-Sprung ins VR-Steuerpult.
- **`/benutzer`** — RBAC-Übersicht (`owner`, `admin`, `technician`, `auditor`, `observer`), Passkey- & Sitzungszähler, SSO-Verknüpfungen mit gemappten Gruppen und ihrem Lebenszyklus (entziehen/wiederherstellen), Einladungen (15-Min.-Einrichtungswort), Rollenwechsel, Sperre und Passkey-Reset.
- **`/audit`** — Durchsuch- und filterbarer Explorer auf `public.ledger_entry`, 1-Klick-SHA-256-Ketten- & Anker-Integritätsprüfung sowie protokollierter CSV-/JSON-Export.
- **`/server`** — Status der `hbbs`/`hbbr`-Zonen (`kunden`/`intern`), Heartbeat-KPIs (2 Min. / 24 Std.), SSO-Konfigurationsstatus, Hardware-Key-Status sowie Build- & QR-Provisioning-Referenz für das kombinierte Windows-/Linux-Kundenpaket (`1.5.3`).

---

## 8. Domänen-Verknüpfung entziehen und wiederherstellen

Eine Domänen-Verknüpfung lässt sich unter `/benutzer` in der Zeile einer Person
entziehen, ohne die Person, ihre Rolle oder ihre Gerätezuordnung anzutasten.
Das ist der Weg für Austritte, verlorene Domänenkonten und IdP-Umzüge: die
bestehende Verknüpfung wird gesperrt, bis ein Admin sie wiederherstellt.

**Wirkung.** Der Entziehungszeitpunkt wird in `public.sso_identity.revoked_at`
gesetzt, alle offenen Konsolen-Sitzungen der Person enden, und die
Protokollkette erhält einen ADMIN-Eintrag `sso_link_revoke`. Jeder spätere
SSO-Callback mit demselben Aussteller und Subjekt wird abgewiesen
(`sso_error=account_disabled`) und schreibt `sso_login_denied` mit dem Grund
`sso_revoked` in die Kette. Der Passkey-Weg der Person bleibt unberührt.

**Gleichzeitige Anmeldung.** Entziehung und Domain-Login nehmen dieselbe
Personensperre in der Datenbank (`console/src/features/persons/lock.ts`); der
Callback liest Verknüpfung und Person unter der Sperre erneut. Ein Login, der
die Sperre zuerst hält, öffnet seine Sitzung, die die wartende Entziehung
danach beendet; eine Entziehung, die zuerst abschließt, weist den Login mit
`sso_revoked` ab. Ein Callback kann damit keine Sitzung mehr anlegen, die eine
gleichzeitige Entziehung nicht sieht. Dieselbe Sperre nehmen auch das Sperren
und Freischalten einer Person, der Passkey-Reset und die Passkey-Anmeldung
(eine Anmeldung, deren Schlüssel unter der Sperre als entzogen erscheint, wird
wie auf eine falsche Signatur abgewiesen). Die Sperre kostet einen
zusätzlichen Datenbank-Roundtrip je Anmeldung.

**Wiederherstellen.** Der zweite Knopf löscht den Entziehungszeitpunkt
(`sso_link_restore` in der Kette). Er öffnet nichts von selbst: der nächste
SSO-Login durchläuft wieder das Gruppen-Mapping, die Rollenregeln und die
Step-Up-Bestätigung. Eine gesperrte Person bleibt gesperrt, bis sie unter
`/benutzer` aktiviert wird.

**Regeln** (Oberfläche und Server prüfen dieselben):

| Lage | Verhalten |
| --- | --- |
| Eigentümer | Seine Verknüpfung wird nicht über die Konsole entzogen; der Weg zurück sind die Wiederherstellungscodes. |
| Eigene Person | Die eigene Verknüpfung entzieht oder restauriert ein anderer Admin. |
| Letzter Weg hinein | Die Entziehung wird abgewiesen, wenn weder ein aktiver Passkey, noch eine andere aktive Verknüpfung, noch ein offenes Einrichtungswort bleibt. Erst einen Passkey anlegen bzw. „Passkey zurücksetzen“ ausgeben, dann entziehen. |
| Gesperrtes Konto | Die Entziehung ist erlaubt, wenn ein Weg zurück bleibt; das Konto bleibt gesperrt. |
| Nicht entzogen / bereits entzogen | Die Aktion wird mit einer Meldung abgewiesen. |

**Nachweis.** Beide Vorgänge stehen mit Person, Anbieter, Aussteller, Zahl der
beendeten Sitzungen und Akteur in der Kette. Die beiden Einträge
`sso_link_revoke`/`sso_link_restore` enthalten bewusst **keine** E-Mail-Adresse
als eigenes Feld und kein externes Subjekt; sie nennen den Anzeigenamen der
Konsole, der bei SSO-Personen die UPN sein kann. Die älteren
SSO-Anmeldeeinträge (`sso_login_denied`, `sso_person_provisioned`) führen das
Subjekt aus Forensik-Gründen unverändert — bestehendes Verhalten, nicht Teil
dieses Schnitts. Ein Export des Audit-Logs nennt die neuen Aktionen wie jede
andere.

**Betrieb ohne Weboberfläche.** Die Entziehung ist kein Ausfallfall; für den
Notfall bleibt `person lock` (Ausfallplan Fall 4) der Weg, der ebenfalls alle
Sitzungen beendet. Die Kommandozeile führt bewusst keinen eigenen Befehl für
Domänen-Verknüpfungen.
