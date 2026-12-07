# Compliance- & Vertrags-Checkliste (Arbeitshilfe vor Produktivbetrieb)

> **KEINE RECHTSBERATUNG.** Diese Checkliste dient IT-Dienstleistern und Betreibern als technische und organisatorische Arbeitshilfe vor dem produktiven Kundeneinsatz. Alle rechtlichen und datenschutzrechtlichen Punkte müssen vorab mit Rechtsberatung bzw. Datenschutzbeauftragten (DSB) geprüft werden.

---

## 1. Technische Garantien der Wartungszentrale (Ist-Stand)

Diese Punkte können als belegte technische Grundlage in die **Technischen und Organisatorischen Maßnahmen (TOM, Art. 32 DSGVO)** übernommen werden (immer vorbehaltlich eurer konkreten Server-Konfiguration):

- **Ende-zu-Ende-Verschlüsselung:** Nutzdaten und Bildschirminhalte werden zwischen den RustDesk-Clients verschlüsselt; `hbbs`/`hbbr` vermittelt bzw. leitet nur weiter (`src/common.rs`).
- **Zwei-Zonen-Trennung:** Kundensysteme (`kunden`) und interne Verwaltungssysteme (`intern`) nutzen getrennte Server-Instanzen und getrennte Ed25519-Schlüsselpaare.
- **Standard-Zustimmungszwang am Arbeitsplatz:** `Wartung-Festzugang-Arbeitsplatz.exe` und `Wartung-Spontan.exe` erzwingen `approve-mode=click` (BSI OPS.1.2.5 A2). Unbeaufsichtigter Zugriff erfolgt nur bei explizitem Server-Profil (`Wartung-Festzugang-Server.exe`) mit individuell generiertem 20-stelligem Zufallspasswort (`BCryptGenRandom`).
- **Härtung gegen Missbrauch:** `enable-lan-discovery=N`, `direct-server=N` (kein direkter IP-Zugriff außerhalb des Servers), `allow-remote-config-modification=N`, automatischer Session-Timeout nach 10 Minuten Untätigkeit.
- **Manipulationssichere Nachweis-Kette:** Jede Sitzungs-, Dateiübertragungs- und Admin-Aktion landet im SHA-256-verketteten PostgreSQL-Audit-Ledger (`public.ledger_entry`) mit externem Anker-Volume; die Web-App nutzt die eingeschränkte Rolle `wartung_app` ohne Lösch- oder Änderungsrechte.
- **Starke Authentifizierung & RBAC:** Anmeldung ausschließlich über Passkey (WebAuthn) oder OIDC Domain-SSO (PKCE `S256` + Step-Up-Passkey) mit Mandantentrennung (`owner`, `admin`, `technician`, `auditor`, `observer`).

---

## 2. DSGVO & Auftragsverarbeitung (AVV, Art. 28 DSGVO)

- [ ] **Rollenklärung:** Festlegen, ob Fernwartung als Auftragsverarbeiter (Art. 28 DSGVO, Regelfall bei Kunden-IT) oder verantwortliche Stelle erbracht wird.
- [ ] **AVV vor Erstzugriff abschließen:** Gegenstand, Dauer, Art/Zweck, Datenarten (Geräte-ID, UUID, IP-Hash-Tag, Sitzungszeiten, optional Dateianzahl), TOM-Anlage und Unterauftragsverarbeiter (Hosting-Provider + Serverstandort) schriftlich regeln.
- [ ] **Verzeichnis von Verarbeitungen (Art. 30 DSGVO):** Als Auftragsverarbeiter und für eigene Verwaltungszwecke elektronisch führen und je Mandant fortschreiben.
- [ ] **Keine Sitzungsaufzeichnungen ohne Freigabe:** Aufzeichnungen bleiben standardmäßig aus; falls genutzt, Rechtsgrund, Ablageort und Löschfrist vertraglich festlegen.
- [ ] **Lösch- & Aufbewahrungsfristen:** Aufbewahrungsdauer von Audit-Protokollen, Server-Logs und Backups mit rechtlichen Pflichten abgleichen.

---

## 3. Information der Beschäftigten beim Kunden (Art. 13/14 DSGVO)

- [ ] Vor dem ersten Fernzugriff informiert der Kunde seine Beschäftigten nachweislich über Zweck, Umfang und Zustimmungsregeln.
- [ ] Vorlage für Kunden-Aushang / Intranet:

```text
Information zur IT-Fernwartung

Ab dem <Datum> erfolgt bei Supportbedarf eine Fernwartung durch <Dienstleister>.
Eingesetzt wird die selbstgehostete RustDesk Wartungszentrale.

- Ablauf Arbeitsplatz (Standard): Eine Technikerin oder ein Techniker greift
  ausschließlich nach Ihrer aktiven Zustimmung am Bildschirm auf das Gerät zu.
- Ablauf unbeaufsichtigte Server (falls vereinbart): Zugriff nur auf definierte
  Serversysteme ohne feste Arbeitsplatz-Nutzer.
- Protokollierung: Erfasst werden Zeitpunkt, Dauer, Gerät und ausführender Techniker.
  Bildschirminhalte werden nicht dauerhaft gespeichert.
```

---

## 4. Interne Richtlinie & Sicherheit beim Dienstleister

- [ ] **Vertraulichkeitsverpflichtung** für alle Personen mit Zugriff auf `console/` unterzeichnet.
- [ ] **Backup- & Schlüssel-Sicherung:** Verschlüsselte Off-Site-Kopie der Server-Keys (`backup-keys.sh`), der DB-Backups und der Eigentümer-Wiederherstellungscodes hinterlegt.
- [ ] **Code-Signing für Windows-Auslieferung:** `Wartung-*.exe` vor Kundenversand mit Organisationszertifikat (`signtool.exe`) signiert.
- [ ] **Offboarding-Prozess:** Passkeys/SSO-Rechte entziehen und Passwörter gemeinsam betreuter Server rotieren.
