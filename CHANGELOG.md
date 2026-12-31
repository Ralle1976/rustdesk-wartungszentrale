# Changelog

Alle nennenswerten Änderungen an diesem Projekt. Format nach
[Keep a Changelog](https://keepachangelog.com/de/1.1.0/), Versionierung nach
[Semantic Versioning](https://semver.org/lang/de/).

Die Lizenz ist Apache-2.0 für die Eigenentwicklung; die unveränderten
AGPL-3.0-Kerne (RustDesk Client & Server) stehen in
[`THIRD_PARTY_LICENSES/`](THIRD_PARTY_LICENSES/) und [`NOTICE`](NOTICE).

---

## [Unreleased]

### Hinzugefügt

#### Konsole (`console/`, Apache-2.0)

- **Zuordnung zurücknehmen (`/geraete`)**: die Zuordnung eines aktiven oder
  gesperrten, zugeordneten Geräts lässt sich in der Geräteliste zurücknehmen —
  mit Rückfrage (Mandant, Folgen, Überwachungs-Stille, Hinweis des
  Kettenwächters), frischer Bestätigung wie bei jedem kritischen Schritt,
  Ketteneintrag `device_unassign` mit Wirksamkeits-Zeile und bedingtem Update
  der Gerätezeile (409 mit der Nummer des Versuchs-Eintrags im Wettlauf).
  Eine Sperre fällt mit der Zuordnung. Stehen Verbindungsnachweise des
  Geräte-Tripels in der Protokollkette (Sicht `verbindung`), verweigert der
  Schritt mit Wegweiser zum Sperren — die Mandanten-Angabe der Nachweise wird
  über das Gerät gelesen und müsste sonst nachträglich leer werden. Auch per
  CLI (`device unassign`) mit denselben Regeln; der Wächter liest über den
  Teilindex konstant (0,8 ms bei 1 000 000 Ketteneinträgen, Grenze 800 ms).
- **Sammel-Freigabe wartender Geräte (`/geraete`)**: bis 100 wartende Geräte
  lassen sich in einem Zug einem Mandanten freigeben (`BATCH_MAX = 100`).
  Die Aktion fragt nach, arbeitet Gerät für Gerät mit eigenem Ketteneintrag
  und eigener Gerätezeile (kein Sammel-Commit) und meldet sechs Zähler:
  zugeordnet, abgelehnt, Kettenfehler, Zeilenfehler, verweigert und
  „Ergebnis unbekannt“ für Geräte, deren Zeile ein gleichzeitiger Vorgang
  inzwischen bewegt hat (409 mit der Nummer des Versuchs-Eintrags). Sieben
  Grundcodes (`LEDGER_BUSY` bis `LEDGER_UNCONFIRMED`) unterscheiden die
  Fehlerarten; die Auswahl nach fehlgeschlagenen Geräten bleibt stehen, und
  die Wirksamkeit je Batch steht als eigene Zeile in der Audit-Liste und im
  Audit-Export.
- **Geräte-Detailseite (`/geraete/<id>`)**: je Gerät Fakten (Inventar,
  Zustand, Heartbeat, geändertes Adresszeichen), der vollständige
  Verwaltungsverlauf aus der Protokollkette (Zuordnung, Sperren, Freigaben)
  und die exakten Sitzungsmeldungen des Geräte-Tripels
  (RustDesk-ID + Geräte-UUID + Zone) — mit exakten Filtern statt
  Namensähnlichkeit, Links zu Audit und Sitzungen und ohne Schreibknöpfe
  (die Seite liest; schreiben tun die Listen und die Kommandozeile).
- **Adresswechsel steht in der Kette**: meldet der Heartbeat eines
  freigegebenen Geräts eine neue Adresse, schreibt die Konsole jetzt einen
  eigenen `SESSION`-Eintrag (`address_changed:<RustDesk-ID>:<UUID>:<Zone>:
  <Stunde UTC>`) — höchstens einer je Gerät und Stunde, der Eintrag kommt
  vor dem Zeichen in der Geräteliste. Die Kennzahl „geänderte Adresse“ liest
  damit, was die Kette schreibt, und der Anker-Zeitraum deckt jeden
  Adresswechsel ab.
- **Kettenzähler statt Kettenzählung**: die Länge der Protokollkette steht
  in einer eigenen Tabelle (`ledger_counter`, Migration
  `20261210100000_ledger_counter`) und wird beim Anhang O(1) geprüft statt
  je Zeile zu zählen — Audit-Liste bei 1 000 000 Einträgen von 1 188,6 ms auf
  2,1 ms, Anhang von 44,3 ms auf 5–10 ms (Messprotokoll:
  `docs/proof/wave-6/messung-stufe-7.md`). Die Schadenserkennung bleibt:
  eine Zeile, die hinter dem Rücken des Triggers verschwindet, fällt beim
  nächsten Anhang auf; Löschen und Abzählen darf die Anwendungsrolle nicht.

- **Domänen-Verknüpfung entziehen und wiederherstellen (`/benutzer`)**: eine
  Verknüpfung mit dem Domänenkonto lässt sich jetzt sperren, ohne die Person
  zu löschen oder zu deaktivieren — der Weg für Austritte, verlorene
  Domänenkonten und IdP-Umzüge. „Entziehen“ setzt den Entziehungszeitpunkt,
  beendet alle offenen Sitzungen der Person und schreibt `sso_link_revoke` in
  die Protokollkette; jeder spätere SSO-Login wird mit
  `sso_error=account_disabled` abgewiesen und als `sso_login_denied` mit dem
  Grund `sso_revoked` protokolliert. „Wiederherstellen“ hebt die Sperre auf
  (`sso_link_restore`); der nächste Login durchläuft wieder Gruppen-Mapping,
  Rollenregeln und Step-Up. Die Konsole verweigert die Entziehung, wenn die
  Person danach keinen Weg mehr hinein hätte (kein Passkey, keine andere
  aktive Verknüpfung, kein offenes Einrichtungswort), und nimmt Eigentümer
  sowie die eigene Person aus. Der Ledger-Eintrag nennt Person, Anbieter,
  Aussteller und Zahl der beendeten Sitzungen — keine E-Mail-Adresse und kein
  externes Subjekt.
- **Sitzungs-Verlauf in der Weboberfläche (`/sitzungen`)**: die
  Fernwartungs-Sitzungen aus der Protokollkette stehen im Browser und nicht
  mehr nur in der Kommandozeile. Die Seite zeigt je Sitzung die Nummer, das
  Gerät mit Namen und RustDesk-ID, den Mandanten, die Zone, Beginn, Ende und
  Dauer sowie den Zustand (beendet, noch offen, ohne Ende); dazu vier
  Kennzahlen über die ganze Liste. Filter nach RustDesk-ID, Zone und Zeitraum;
  der Zeitraum zählt die Sitzungen, die in ihm liefen. Die RustDesk-ID in der
  Geräteliste führt zur Sitzungsliste des Geräts, der Nachweis einer Sitzung
  führt in das Audit-Log des Geräts. Die Daten kommen aus derselben View
  `verbindung`, die auch `connection list` liest — die Kette bleibt die
  einzige Quelle.
- **Sitzungs-Nachweis als Datei (`/sitzungen`)**: die gefilterte
  Sitzungsliste lässt sich als CSV (öffnet direkt in Excel, deutsche
  Spalten) oder als JSON (nennt, wer las, und welcher Ketteneintrag ihn
  deckt) herunterladen — der Nachweis für den Kunden ist damit ein Klick.
  Der Export folgt dem angewendeten Filter und nimmt die ganze Liste bis
  500 Sitzungen, ohne sich von Paging zu schneiden; er darf, wer auch
  Audit-Exporte darf (Eigentümer, Admins, Auditoren), und jeder Export
  trägt sich selbst mit Format, Zeilenzahl und Filter in die
  Protokollkette.
- **Gerätebestand als Datei (`/geraete`)**: die gefilterte Geräteliste
  (Suche, Zone, Status) lässt sich als CSV (öffnet direkt in Excel, deutsche
  Spalten) oder als JSON (nennt, wer las, und welcher Ketteneintrag ihn
  deckt) herunterladen — für Kundenübergabe, Inventur und Vertragsprüfung.
  Je Gerät stehen RustDesk-ID, Hostname, Zone, Mandant, Zustand, letzter
  Heartbeat, Erstkontakt, Betriebssystem, Client-Version, angemeldeter
  Benutzer, CPU, Arbeitsspeicher, Geräte-UUID und das Zeichen der geänderten
  Adresse in der Datei. Liste und Datei lesen dieselbe Filterregel
  (`src/features/devices/deviceList.ts`), damit die Datei nie andere Zeilen
  trägt als die Liste; jeder Export steht mit Format, Zeilenzahl und Filter
  in der Protokollkette (`src/features/devices/deviceExport.ts`), und die
  Audit-Seite nennt die Aktion „Gerätebestand exportiert“. Exportieren
  dürfen Eigentümer, Admins und Auditoren.
- **Notfall-CLI: Konto- und Gerätesperre ohne Weboberfläche** (Ausfallplan
  Fall 1 und Fall 4): `device lock`/`device unlock` sperrt ein Gerät über
  RustDesk-ID und UUID-Anfang mit denselben Regeln wie die Benutzer- und
  Geräteseiten; `person list` zeigt Rollen, Zustand, Schlüsselzahl und
  Wiederherstellungs-Codes; `person lock`/`person unlock`/`person
  passkey-reset` spiegeln die Aktionen unter `/benutzer`. Jede Aktion trägt
  `--by` und das Konto des Betriebssystems in die Protokollkette; die Hilfe
  (`npm run cli` ohne Aufruf) nennt die Wege für den Ausfallplan.
- **Integritäts-Status und Container-Sonde (`/api/health`,
  `/api/health/ping`)**: `GET /api/health` verlangt eine Anmeldung und
  nennt, ob die Datenbank erreichbar ist, den Kopf der Protokollkette und
  den neuesten Anker; ein fehlgeschlagener Schritt heißt in der Antwort
  immer gleich (`database unreachable`, `ledger unreadable`, `anchor
  unreadable`), die Ursache geht als Name und Code ins Log des Servers —
  nie mit Host, Port oder Pfad in die Antwort. Ist die Datenbank nicht
  erreichbar, wird der Kettenkopf nicht ein zweites Mal gelesen; eine
  Anker-Quelle, die nicht antwortet, wird nach `ANCHOR_TIMEOUT_MS`
  aufgegeben. `GET /api/health/ping` ist öffentlich und verrät nichts
  außer dass der Server antwortet; die Compose-Datei des Console-Stacks
  fragt ihn als Healthcheck ab
  (`curl -fsS http://127.0.0.1:3000/api/health/ping`). Tests:
  `src/features/admin/health.test.ts` (Status und beide Routen).

### Behoben

#### Konsole (`console/`, Apache-2.0)

- **Der Integritäts-Status meldete den Ausfall der Datenbank nicht**:
  `GET /api/health` prüfte die Anmeldung, bevor es den Zustand der Kette las,
  und die Anmeldung steht in derselben Datenbank wie die Kette. Fiel PostgreSQL
  aus, kam zuerst der Fehler der Sitzungstabelle, und die Seite antwortete mit
  einer allgemeinen Ablehnung (`503 {"error": …}`) — ohne Zustand, ohne
  `cache-control: no-store` und ohne die Zeile `console health check failed,
  database unreachable` im Log. Der dokumentierte und getestete Weg
  (`ok: false`, `database.error: database unreachable`,
  `ledger.error: ledger unreadable`) war damit unerreichbar; die Prüfung im
  Test sah ihn nicht, weil sie die Tabelle der Sitzungen im Speicher nachahmte,
  während die Datenbank getrennt davon fehlschlug. Jetzt liest die Route den
  Zustand auch dann, wenn die Anmeldung an der Datenbank scheitert, und
  antwortet mit dem geordneten 503; eine Anfrage ohne Sitzung bleibt eine 401
  und fragt die Datenbank gar nicht. Alle Antworten des gemeinsamen Rahmens
  (`handle`) tragen `cache-control: no-store`, auch die 401, die 429 und die 503.
- **Der Integritäts-Status war grün auf einer beschädigten oder zurückgespielten
  Kette**: `readHealth()` las nur den Kettenkopf und den neuesten Anker und
  antwortete `200 ok: true` — auch wenn die Kette hinter dem Anker stand (eine
  zurückgespielte Datenbank), der Anker nicht zur Kette passte, die Kette
  beschädigt war oder eine Kette mit Einträgen keinen Anker hatte. In allen
  diesen Zuständen scheitert jeder Schreibvorgang mit 503, die Antwort des
  Statuses behauptete das Gegenteil. Jetzt prüft der Status die Invarianten
  mit einer konstanten Zahl von Abfragen (Kopf, Anker, der Eintrag an seiner
  Nummer — die Kette wird nie durchgelesen): `ledger damaged` (die Zahl der
  Zeilen passt nicht zur Nummer des letzten Eintrags, auch nicht, wenn die
  Zählerzeile fehlt), `anchor missing` (Einträge ohne Anker) und
  `anchor mismatch` (der Anker steht hinter dem Kopf oder passt nicht zur
  Kette) antworten mit `ok: false` und 503. Der Wortlaut bleibt fest, die
  Ursache steht als Name und Code im Log.
- **Die Geräteliste lud die Gruppen nie**: der Ordnerbaum „Firmen & Gruppen“
  und die Gruppenauswahl jeder Zeile blieben leer, obwohl die Gruppen in
  PostgreSQL standen — die Seite las sie nicht, und „Aktualisieren“ las sie
  ebenfalls nicht. Jetzt kommen die Gruppen mit der Seite (`initialGroups`),
  der Browser liest sie nach der ersten Darstellung erneut, und die Auswahl
  einer Zeile bietet nur die Gruppen des eigenen Mandanten (eine Gruppe eines
  anderen Mandanten wurde vom Server mit 400 abgewiesen). Das Setzen einer
  Gruppe geht nun über den Step-up mit Passkey wie jeder andere kritische
  Schritt; vorher bekam die Seite nach fünf Minuten eine nackte 403 statt des
  Passkey-Dialogs. „Keine Gruppe“ nimmt die Gruppe wirklich vom Gerät (eine
  `null`-Gruppe kam als „unverändert“ an), die Spaltenzahl des Leerzustands
  passt zur Tabelle, und der Weg von der Geräteseite führt in die Liste des
  Mandanten oder der Gruppe (`?tenant=`, `?group=`). Neuer E2E-Test:
  `e2e/18-geraete-gruppen.spec.ts`.
- **Vier Playwright-Specs schlagen fehl**: die RustDesk-ID der Geräteliste war
  kein Link mehr auf die Sitzungen des Geräts (obwohl `console/README.md` das
  beschreibt), der Zähler neben „Geräte“ in der Navigation machte aus dem
  zugänglichen Namen „Geräte 1“, ein Spec suchte noch die Namen der
  Navigation vor V2.1, und ein Spec prüfte den Zähler „Alle Firmen (1)“ in der
  gemeinsamen Wegwerf-Datenbank, in der schon die Geräte der früheren Specs
  lagen. Die RustDesk-ID ist wieder ein Link (mit dem ganzen Tripel aus ID,
  UUID und Zone), der Zähler ist als `aria-hidden` außerhalb des zugänglichen
  Namens, die Specs nennen die aktuellen Namen und prüfen den Zustand, den
  sie selbst hergestellt haben.
- **Die Geräteliste zeigte die falsche Zeit und klebende Texte**: der letzte
  Heartbeat stand in der Zone des Browsers (im UTC-Container eine Stunde
  zurück) statt in der Zone der Seite (`formatPageTime`), zwischen System und
  RustDesk-Version fehlte der Abstand („Windows 11 ProRustDesk 1.5.3“), die
  Geräteseite zeigte Konsole-ID und Geräte-UUID doppelt, und die Aktionen der
  V2.1 (etwa `group_add`) standen im Audit-Log roh statt auf Deutsch. Die
  Zeit steht jetzt in der Zone der Seite, die Texte stehen mit Abstand
  nebeneinander, die doppelten Kennungen sind einmal, und jede Aktion der
  Kette hat einen deutschen Text. Auf der Server-Seite stand die Adresse
  eines Servers am Rand des Tablet-Bildes (820px) und wurde abgeschnitten —
  sie bricht jetzt in ihrer eigenen Spalte um. Auf einem Tablet im Hochformat
  (820px) und einem Phone im Querformat (852x393) waren die Bedienelemente
  unter 44px hoch (32px, 38px) — die Regeln gelten dort jetzt wie auf dem
  Phone, ohne dass sich das Raster des Desktops ändert.

- **`tenant add` der Kommandozeile legte Mandanten an, die die Seite
  `/geraete` nicht anlegen kann**: Der Name wurde ungetrimmt gespeichert,
  Steuerzeichen und Namen über 200 Zeichen kamen in Zeile, Ketteneintrag und
  Geräte-Export, der Vertragsstatus blieb ungetrimmt, ungekürzt oder leer
  (`--status ""`), und ein zu langer Name hinterließ einen `tenant_add`-Eintrag
  in der Kette, obwohl das Speichern danach scheiterte. Die Regel steht jetzt in
  `src/features/devices/tenantRule.ts` und wird von beiden Wegen geteilt: Name
  getrimmt, 1 bis 200 Zeichen, keine Steuerzeichen; Vertragsstatus getrimmt, ohne
  Angabe `active`, höchstens 64 Zeichen. Die Kommandozeile verweigert vor dem
  Ketteneintrag und nennt in ihrer Antwort den Vertragsstatus, den sie
  gespeichert hat. Neue Tests: `src/features/devices/tenantRule.test.ts`,
  `tests/db/mandanten-cli.db.test.ts`.
- **Die Hilfe der Kommandozeile erklärte den Notfallweg für unmöglich**: Der
  Aufruftext nannte für `person unlock` nur den Passkey, obwohl die Regel auch
  eine SSO-Verknüpfung oder ein offenes Einrichtungswort aus `person passkey-reset`
  gelten lässt — genau der Weg, den `docs/ausfallplan.md` (Fall 4) beschreibt.
  Der Aufruftext nennt jetzt alle drei Wege und die Regeln von `tenant add`.
- **`console/README.md` behauptete, die Kommandozeile kenne die Personenbefehle
  nicht**: Die Zeile nennt jetzt die Seite `/benutzer` und die Kommandozeile
  (`person lock`, `person unlock`, `person passkey-reset`) mit der gemeinsamen
  Regel und dem Verweis auf den Ausfallplan.

- **Ein Domain-Login konnte eine gerade entzogene Verknüpfung noch passieren**:
  Entziehung und SSO-Callback liefen ohne gemeinsame Sperre. Ein Callback, der
  die Verknüpfung vor der Entziehung gelesen hatte, öffnete seine Sitzung,
  nachdem die Entziehung alle zu diesem Zeitpunkt sichtbaren Sitzungen beendet
  hatte — der Domänenweg blieb trotz Entziehung offen. Beide nehmen jetzt
  dieselbe Personensperre in der Datenbank; der Callback liest Verknüpfung und
  Person darunter erneut und weist eine inzwischen entzogene Verknüpfung mit
  `sso_revoked` ab. Im selben Zug ist das Wiederherstellen serialisiert und
  bedingt (es hebt nur den Zustand, den es gelesen hat, und kann eine frische
  Entziehung nicht mehr still rückgängig machen), und ein Domain-Login weckt
  keine zwischenzeitlich gesperrte Person mehr. Fünf DB-Tests erzwingen die
  Fälle, darunter den Wettlauf in beide Richtungen.
- **Sperren, Freischalten und Passkey-Reset nahmen dieselbe Personensperre
  nicht**: Entziehung und SSO-Callback hatten sie bereits, alles andere an den
  Wegen in ein Konto nicht. Eine Passkey-Anmeldung, die während eines
  Passkey-Resets unterwegs war, öffnete eine Sitzung, die der Reset nicht mehr
  sah und gültig ließ — der Passkey-Weg blieb trotz Reset offen, und die
  gemeldete Zahl der beendeten Sitzungen nannte ihn nicht. Jetzt nehmen alle
  Entscheidungen über die Wege in ein Konto dieselbe Personensperre
  (`persons/lock.ts`): Sperren und Freischalten lesen Zustand und
  Sackgassen-Zahlen unter der Sperre erneut, der Passkey-Reset nimmt sie
  ebenfalls, und die Passkey-Anmeldung liest Schlüssel und Person unter der
  Sperre und weist einen inzwischen entzogenen Schlüssel oder eine gesperrte
  Person mit der üblichen Antwort wie auf eine falsche Signatur ab. Das
  Sperren nennt in `sessions_ended` jetzt die genaue Zahl, auch für eine
  Anmeldung, die die Sperre zuerst gewonnen hatte. Sieben DB-Tests erzwingen
  die Fälle; mit entfernter Sperre scheitern vier davon.
- **Die Spalte „Domänen-SSO“ behauptete „Nur Passkey“**, auch für eingeladene
  Personen und nach einem Passkey-Reset, die gar keinen Passkey haben. Sie
  nennt jetzt den tatsächlichen Weg: Passkey, Einrichtungswort oder keine
  Verknüpfung.
- **Ein gesperrtes Konto kam über die Weboberfläche nicht zurück**: ein Konto
  ohne Passkey und ohne Domänen-SSO ließ sich sperren, dann aber weder
  freischalten noch mit einem neuen Einrichtungswort versorgen — beide Knöpfe
  zeigten nur ihren Grund. Die Weboberfläche kannte das offene
  Einrichtungswort nicht als Weg zurück, obwohl die Prüfung im Hintergrund
  es zählt. Jetzt ist ein gesperrtes Konto ohne jeden Zugang über
  „Neues Einrichtungswort“ wieder freizuschalten; das Konto bleibt bis zur
  Freischaltung gesperrt.
- **Die Kommandozeile kannte die Rolle „Auditor“ nicht**: `person add … auditor`
  wurde abgewiesen, obwohl die Benutzerseite genau diese Rolle anbietet. Die
  CLI nimmt jetzt dieselben Rollen an wie die Seite.
- **Die Weboberfläche wies auch ein Gerät einem Mandanten zu, das nicht
  wartete**: der Aufruf der API setzte ein gesperrtes Gerät ungefragt wieder
  frei, während die Kommandozeile das ablehnt. Die API weist jetzt wie die
  CLI nur wartende Geräte zu.
- **Freischalten ohne Sackgasse**: ein gesperrtes Konto ohne Schlüssel und
  SSO-Verknüpfung ließ sich weder über die Weboberfläche noch über die CLI
  wieder freischalten, obwohl die Meldung selbst zum Passkey-Reset riet — die
  Freischalt-Prüfung zählte das offene Einrichtungswort nicht mit, das der
  Reset ausstellt. Ein solches Wort kann auf einer gesperrten Person nur nach
  der Sperrung entstanden sein (die Sperre lässt offene Worte verfallen) und
  zählt jetzt als Weg zurück. Weboberfläche und CLI teilen sich dieselbe
  Regel; die Sperre selbst ändert sich nicht.
- **Ein Passkey-Reset ließ alte Einrichtungsworte offen**: der Reset entzog die
  Schlüssel und beendete die Sitzungen, aber ein früher ausgegebenes,
  unbenutztes Einrichtungswort blieb einlösbar — wer es hielt, konnte nach dem
  Reset einen **neuen** Schlüssel registrieren. Das widersprach dem Zweck des
  Resets. Beide Reset-Wege (Weboberfläche und `person passkey-reset`) nehmen
  jetzt die Personensperre, ziehen offene Worte mit den Schlüsseln ein
  (`used_at`, damit auch eine bereits laufende Einlösung sie als verbraucht
  liest) und geben erst danach das neue Wort aus. Die Kommandozeile nimmt die
  Sperre damit erstmals überhaupt; drei DB-Tests in `setupReset.db.test.ts`
  erzwingen Einziehung, beide Reset-Wege und den Warte-Nachweis.
- **Einrichtungswort öffnete neben einer gleichzeitigen Sperre eine wertlose
  Sitzung**: die Erstanmeldung nach Einladung oder Passkey-Reset nahm die
  Personensperre nicht. Eine Sperre, die zwischen Prüfung und Abschluss
  abschloss, ließ Schlüssel und Sitzung für ein gesperrtes Konto zurück; die
  Konsole lehnte danach jede Anfrage ab, die Sitzung stand aber bis zum
  Idle-Ablauf in der Liste. Die Einlösung läuft jetzt in einer Transaktion mit
  derselben Sperre wie jede andere Weg-Entscheidung, liest Person und Wort
  darunter erneut und öffnet die Sitzung im selben Zug. Ein zweites
  Einrichtungswort-Rennen um dasselbe Wort bekommt die übliche Absage
  („unbekannt, schon benutzt oder abgelaufen“) statt eines Serverfehlers.
  Fünf DB-Tests in `setupLock.db.test.ts` erzwingen den Warte-Nachweis, beide
  Wettlauf-Richtungen, das einmalige Wort und den Ketten-Pool; ein sechster
  prüft die Rollenregel unter der Sperre (eine Beförderung während der
  Einlösung macht einen nicht gebundenen Schlüssel ungültig, bevor er
  gespeichert wird). Mit entfernter Sperre scheitern drei davon, ohne die
  Rollenprüfung unter der Sperre der sechste.
- **Die Audit-Liste nannte den Filter eines Sitzungsexports nicht**: der
  Eintrag „Sitzungen exportiert“ sagte Dateiformat und Zeilenzahl, aber
  weder Gerät, Zone noch Zeitraum, mit denen die Datei gelesen wurde —
  obwohl der Eintrag genau diese Filterwerte speichert und der
  Geräteexport seine schon nennt. Die Zeile unter dem Satz nennt jetzt
  Gerät, Zone und die Tage des Zeitraums in der Zeitzone der Seiten
  („CSV · 3 Sitzungen · Gerät 410200301 · Zone Kunden · 03.12.2026 bis
  04.12.2026“); Einträge ohne Filter lesen sich wie bisher. Vier
  Unit-Tests in `auditLabels.test.ts` und drei in `pageTime.test.ts`
  decken Winter- und Sommerzeit, einzelne Grenzen und Werte, die kein
  Datum sind. Am gespeicherten Eintrag ändert sich nichts.
- **Der Audit-Export las den getippten Filter statt des angewandten**: wer
  im Filterformular einen anderen Namen eingab, ohne die Liste damit neu zu
  lesen, bekam eine Datei und einen Ketten-Eintrag zu diesem getippten
  Filter, während die Liste auf dem Bildschirm den alten zeigte. Der Export
  nimmt jetzt den Filter, mit dem die Einträge auf dem Bildschirm gelesen
  wurden; Datei, Eintrag und Liste können nicht mehr auseinanderlaufen. Der
  End-zu-End-Test `17-audit-export` vergleicht Zeilenzahl der Datei, Filter
  und Zählung des Eintrags mit der Liste.
- **Der Protokoll-Link der Sitzungsliste zeigte mehr als das eine Gerät**:
  er trug nur die RustDesk-ID. Das Audit-Log benennt ein Gerät erst mit ID,
  UUID und Zone; die ID allein listet jedes Gerät, das sie trägt, und der
  Nachweis einer Sitzung stand so zwischen den Einträgen eines anderen
  Geräts. Sitzungsliste und Geräteseite bauen den Link jetzt aus einer Stelle
  mit allen drei Teilen (`auditDeviceLink`). Der End-zu-End-Test
  `11-sitzungen` liest den Link zurück; je ein Unit-Test in
  `sessions.test.ts` und `audit-actions.test.ts` prüft Adresse und Rücklesen.
- **Die Bestandsaufnahme verschluckte einen Adresswechsel**: meldete ein
  Gerät nach einem Wechsel seiner Adresse zuerst die Bestandsaufnahme
  (Sysinfo), nahm die Zeile das Kürzel der neuen Adresse an, ohne einen
  Eintrag zu schreiben — und der nächste Heartbeat sah keinen Wechsel mehr.
  Die Geräteliste zeigte den Wechsel nie. Die Bestandsaufnahme lässt das
  Kürzel jetzt stehen: der Wechsel steht mit dem nächsten Heartbeat oder
  Sitzungsbericht in der Kette, wie jeder andere auch. Der DB-Test
  `contract_theInventoryLeavesTheChangeOfTheAddressToTheHeartbeat` in
  `heartbeat.db.test.ts` beweist es.
- **Ein Sitzungsbericht verschluckte einen Adresswechsel gleich mit**: meldete
  ein Gerät, das nicht freigegeben war (wartend oder gesperrt), einen
  Sitzungsbericht von einer neuen Adresse, nahm die Zeile das Kürzel der
  Adresse an, ohne dass ein Eintrag entstand — nach der Freigabe sah jeder
  folgende Bericht keinen Wechsel mehr, und die Geräteliste zeigte ihn nie.
  Das Gleiche geschah, wenn die Protokollkette einen Bericht nicht nahm: Die
  Zeile trug das neue Kürzel, und der wiederholte Bericht meldete „kein
  Wechsel“. Die Sitzungsberichte (Verbindung, Datei, Alarm) folgen jetzt der
  Regel des Heartbeats: Der Eintrag steht zuerst, das Kürzel der Zeile
  danach; ohne Eintrag bleibt das Kürzel stehen, und der Wechsel wartet auf
  den nächsten Bericht. Wiederholt der Client einen Bericht, dessen Eintrag
  schon steht, folgt die Zeile dem Eintrag mit dem Kürzel, das er trägt.
  Zwei DB-Tests in `reportAddress.db.test.ts` beweisen beides auf dem
  echten Reportpfad der Routen, samt der Antwort 503 und der Zählung auf der
  Geräteliste.
- **Ein Gerät ohne Mandanten ließ sich sperren und kam nicht zurück**: die
  Geräte-Seite bietet für ein wartendes Gerät keine Sperre an, der
  API-Aufruf und `device disable` aber schon. Gesperrt und ohne Mandanten
  hatte das Gerät keinen Weg zurück: Die Freigabe verlangt einen Mandanten,
  die Zuordnung nimmt nur wartende Geräte, die Zurücknahme nur
  zugeordnete. Die Regel der Sperre steht jetzt an einer Stelle
  (`lockRule.ts`) und liest den Mandanten der Zeile, nicht den Zustand —
  der Mandant ist es, den der Weg zurück braucht. Meist ist das ein
  wartendes Gerät, weil die Zuordnung Mandant und Zustand „aktiv“ zusammen
  setzt; eine Zeile, die einen anderen Zustand ohne Mandanten nennt (kein
  Schritt der Konsole schreibt eine, das Schema verbietet sie nicht),
  weisen beide Wege ebenfalls ab, und die Seite zeigt die Sperre nach
  derselben Regel. Jede Abweisung kommt vor dem Eintrag, mit demselben Satz
  auf beiden Wegen („Das Gerät ist wartend …“). Sechs DB-Tests in
  `deviceLock.db.test.ts` beweisen beide Wege für eine wartende Zeile ohne
  Mandanten, eine freigegebene ohne und eine wartende mit Mandanten — und
  dass die Kette bei jeder Abweisung leer bleibt.
- **Ein Rollenwechsel zwischen den beiden Auditor-Rollen hieß „von Auditor
  zu Auditor“**: das Audit-Log nannte beide Rollen mit demselben Namen,
  obwohl sie sich im Recht unterscheiden, das Audit-Log zu exportieren. Die
  Zeile nennt jetzt die Namen, unter denen die Benutzer-Seite die Rollen
  anbietet („von Auditor ohne Export zu Auditor mit Export“); Einträge, die
  eine Person mit ihrer Rolle anlegen, lesen sich ebenso. Drei Unit-Tests in
  `auditLabels.test.ts` decken beide Richtungen und die Anlage.
- **`person lock` und `person unlock` nahmen die Personensperre nicht**: die
  Konsole entscheidet über eine Sperre in einer Transaktion mit der Sperre
  der Person; die Kommandozeile las den Zustand ohne sie und schrieb
  bedingungslos. Eine Domänen-Anmeldung, die im Moment der Sperrung ihre
  Sitzung öffnete, konnte diese an einer gesperrten Person behalten, und
  eine Änderung, die zwischen Lesen und Schreiben dazwischenkam, wurde
  überschrieben. Beide Befehle laufen jetzt wie die Konsole: Sie warten auf
  die Sperre der Person, lesen den Zustand darunter, ändern die Zeile nur,
  solange sie den gesehenen Zustand zeigt, und zählen die beendeten
  Sitzungen unter der Sperre — der Eintrag in der Kette nennt sie („N
  Sitzungen beendet“), wie der Eintrag der Konsole. Vier DB-Tests in
  `stateLock.db.test.ts` erzwingen das Warten auf die Sperre, das Nachgeben
  gegenüber der Sperre, die gewonnen hat, das Rennen gegen die
  Domänen-Anmeldung mit nur einem Ausgang und ein Warten, das abläuft. Läuft
  es ab (5 Sekunden), sagt der Befehl den Grund mit einem Satz und hat nichts
  verändert: „Ein anderer Vorgang bearbeitet diese Person gerade, zum
  Beispiel eine Anmeldung. Der Befehl hat 5 Sekunden gewartet und nichts
  verändert. Bitte später wiederholen.“ Prisma reicht den Abbruch seiner
  Rohabfrage verpackt weiter (eigener Code `P2010`, der `55P03` der Datenbank
  nur im Inneren); die Fehlerzeile der Kommandozeile nennt deshalb beide Codes
  (`PrismaClientKnownRequestError (P2010, 55P03), lock wait timed out …`) und
  weiter keine Sperre als die der Protokollkette: der Satz gilt für beide.
  Die Transaktion der beiden Befehle lebt länger als jedes Warten, das sie
  annehmen kann (20 Sekunden).

#### Linux & Kombi-Paket (`deploy/customer-package/`, Apache-2.0)

- **`new-device.txt` nannte die Relay-Adresse nicht**: beide Installer trugen
  die Relay-Adresse in den Client ein, lasen sie zurück und zeigten sie am
  Ende auf dem Bildschirm. Die Datei zum Notieren (`new-device.txt`) führte
  aber nur die API-Adresse, obwohl die Readme des Pakets und die Anleitung
  beide Adressen darin nennen. Jetzt steht die Zeile `Relay-Server:` auch in
  der Datei, wenn das Paket eine Relay-Adresse trägt; ohne Relay-Adresse
  bleibt sie weg. Der Linux-Installer beweist es im Mock-Lauf
  (`test-linux-installer` 11, ohne Adressen Test 7). Der Windows-Installer ist
  am Text geprüft (`install-script`), weil sein Parser-Test nur unter Windows
  läuft.

### Geändert

#### Konsole (`console/`, Apache-2.0)

- **Die Verbindungsliste liest ein Gerät über einen Index**: die Sitzungs-View
  `verbindung` filtert nach RustDesk-ID, der Index der ersten Fassung stand
  aber in der Reihenfolge der Kette — eine Geräteansicht las alle
  Verbindungsmeldungen und sortierte sie. Ein zweiter partieller Index in der
  Reihenfolge der Fenster-Partition (RustDesk-ID, Gerät, Verbindung, Zone,
  Kette) macht die Geräteansicht zur Indexsuche; gemessen an 50 000 Meldungen
  (25 000 Sitzungen, 500 Geräte): 47,3 ms → 1,0 ms. Die ungefilterte erste
  Seite bleibt bei rund 440 ms (die Auswertung des Fensters selbst kostet rund
  300 ms); eine materialisierte Sicht wurde nach der Messung verworfen, weil
  sie eine Refresh-Strategie bräuchte und Read-your-writes bräche. Die Sicht
  selbst bleibt unverändert.

- **Die Länge der Protokollkette steht in einer Zählerzeile (E1)**: Migration
  `20261210100000_ledger_counter` legt `public.ledger_counter` und
  `public.ledger_action_type` an, gefüllt aus dem Bestand. `readHead()`, der
  INSERT-Trigger und die Audit-Liste lesen den Zähler statt `COUNT(*)` je
  Anhang; Trigger auf DELETE/TRUNCATE senken bzw. nullen ihn, damit eine
  gelöschte Zeile weiterhin als „chain is damaged" auffällt, und
  `verifyLedger()` vergleicht ihn zusätzlich mit `COUNT(*)`. Gemessen an
  1 000 000 Einträgen: Audit-Liste 1 188,6 ms → 2,1 ms, einzelner Append des
  nebenläufigen Schreibers 1 239,4 ms → 65,4 ms, `readHead()` 11,6 ms → 0,5 ms,
  Batch über 100 Geräte 13,4 s → 2,8 s. Die 2-s-Grenze des Batches wird auf dem
  Messknoten weiterhin verfehlt (zwei dauerhafte Commits je Gerät bei 7,7 ms
  `fsync`); sie steht als offene Eigentümer-Entscheidung im Messprotokoll
  `docs/proof/wave-6/messung-stufe-7.md`. Die Anwendungsrolle erhält auf den
  beiden neuen Tabellen nur `SELECT`.


---

## [1.0.1] – 2026-12-08

Nachziehender Feinschliff der Konsole gegen die Befundliste des visuellen Gates
vom 2026-12-03: Kontrast, Audit-Filter, Telefon-Tastatur, 3D-Tafeln, Seitenköpfe.
Keine Änderung an Schnittstellen oder Datenschema; Unit- und E2E-Prüfungen prüfen
jetzt die neuen Töne, Texte und Raster.

### Geändert

#### Konsole (`console/`, Apache-2.0)

- **Abgeschaltete Knöpfe lesbar**: der gedimmte Stil mischt keine Opazität mehr
  unter die Fläche; die Farbe liegt mit 5,7:1 wieder über der WCAG-Grenze von
  4,5:1. Betroffen sind Filter und Aktionen im Audit-Log.
- **Audit-Filter auf einem Raster**: sechs Spalten mit Span-Regeln statt drei
  Spalten mit inneren Kästchen — der Zeitraum ist Teil desselben Rasters, jede
  Zeile schließt bündig an der Kante. Die rein dekorativen Pillen je Eintrag
  sind entfernt; der Mandant in der Geräteliste sitzt ab 721 px auf
  Textzeilenhöhe, am Telefon bleibt die große Touch-Höhe.
- **Telefon-Tastatur mit festen Halbreihen**: unter 720 px bricht die Tastatur
  nicht mehr frei um, sondern teilt sich in Sieben-Spalten-Reihen; die
  Leertaste erhält drei Spalten, die Pfeiltasten eine eigene Zeile, die
  Maustasten reichen bis zur Außenkante.
- **3D-Steuerpult**: Mindestschriftgröße 24 px in allen vier Tafeln, volle
  Textur-Anisotropie, die Gesamtansicht steht so weit, dass beide Flügel mit
  ihrem Rand im Bild bleiben (Kamera 1,74 → 1,78), der
  nur scheinbare Befehl „Dienst neu starten“ ist entfernt — die Schnellbefehle
  enthalten nur noch Kommandos, die das Steuerpult wirklich sendet. Der
  Nur-lesen-Hinweis steht einmal unter der Befehlsreihe statt auf jeder
  Kachel, der Hostname an der Innenkante der Karten.
- **Nur-lesen-Sitzung klar benannt**: der Sitzungshinweis heißt „Nur lesen ·
  Eingaben werden nicht gesendet“; das Rollenwort steht nur noch an drei
  gepinnten Stellen.
- **Benutzer- und Steuerpult-Seiten**: das Einladungsformular steht vor der
  Tabelle, das Dialogfeld des Einrichtungsworts erklärt seine zweite Zeile,
  der Steuerpult-Untertitel erscheint erst ab 1200 px Breite, der Kopf bleibt
  einzeilig.
- **Der Stand auf dem Telefon hat jetzt ein Bild**: die Showcase-Reihe zeigte
  nur Desktop- und Laptop-Größe, obwohl die Konsole für das Telefon eigens
  gebaut ist (Tastatur in festen Halbreihen, große Ziele, Zahlenreihen auf
  Zeilenhöhe). Drei neue Bilder zeigen die Geräteliste, das Audit-Log und das
  Bedienfeld des Steuerpults auf 390 × 844 px. Der 3D-Raum fehlt dort, weil er
  ab 1200 px gebaut wird — auf einem Telefon steht das Bedienfeld allein.
- **Die grünen Nullen**: die Kennzahlen „Online" und „Aktiv" standen in Grün,
  auch wenn die Zahl 0 war. Eine Null ist aber kein gesunder Zustand, sondern
  ein neutraler — ein Gerät, das online ist, ist gut, aber keines online ist
  kein Lob. Die Tönung folgt jetzt dem Wert, wie es „Gesperrt" und „Adresse
  geändert" schon tun.
- **Der Satz zum Hardware-Schlüssel war missverständlich**: „ohne Pflicht wird
  jeder Vorgang ohne ihn als Ausnahme im Audit-Log vermerkt" las sich wie eine
  Beschreibung der Pflicht selbst, nicht der Ausnahme. Der Satz sagt jetzt,
  was wann passiert: Steht die Pflicht auf „aus", vermerkt die Konsole jeden
  Vorgang ohne Schlüssel als Ausnahme. Die Tönung bleibt, denn sie ist richtig:
  die Pflicht in Kraft ist die strenge Einstellung, und ohne sie füllt sich das
  Audit-Log mit Ausnahmen.

### Behoben

- **Steuerpult-Nachweis schickte eine echte Taste**: der E2E-Nachweis wartet
  auf den Online-Zustand und klickt dann die Sperre; erwartet wird
  „Win+L — gesendet“. Vorher bezog er sich auf einen Neustart-Befehl, den das
  Steuerpult nicht mehr anbietet.
- **Veraltete Grenzen-Notiz von 1.0.0 entfernt**: der CI-Lauf führt die drei
  Kundenpaket-Suiten bereits aus (`install-script`, `test-combined-package`,
  `test-linux-installer`); die Notiz über eine unmögliche Workflow-Änderung
  beschrieb einen Stand, der inzwischen überholt ist.
- **Die Konsole hatte kein eigenes Tor**: die CI prüfte Kundenpaket, Client-Setup
  und Windows-Bau, aber keine der 65 Unit- und Datenbank-Suiten der Konsole,
  ihren ESLint und den Production-Build. Der neue Job `verify-console` führt
  dieses Quartett bei jedem Push und Pull-Request aus; lokal folgen dieselben
  Befehle der Contribution-Anleitung und dem README.
- **Versionsfelder ohne Bezug zur Release-Reihe**: die Konsole trug `0.1.0`, die
  Windows-Installer trugen `1.0.0`, während die Fassung `1.0.1` heißt. Paket-
  und Manifest-Versionen stehen jetzt auf `1.0.1` (bzw. `1.0.1.0`); die
  winget-/scoop-Entwürfe bleiben bewusst beim Tagging-Zug.
- **Kundenpaket verlor Konsolen- und Relay-Adresse** (Befund D des
  Upstream-Audits): `rustdesk --config host=…,key=…` setzt im Client alle vier
  Server-Felder und räumt die nicht mitgelieferten weg — der Windows-Installer
  des Kundenpakets kannte `api-server`/`relay-server` aber gar nicht. Bei
  getrenntem Konsolen-Host meldete sich das Gerät nie in der Wartungszentrale,
  ohne Fehlermeldung (der Heartbeat schickt still ins Leere). Beide Installer
  (Windows und Linux) nehmen jetzt optionale API-/Relay-Adressen entgegen
  (`--api-server`/`--relay-server` bzw. `RUSTDESK_API_SERVER`/`RUSTDESK_RELAY_SERVER`
  beim Paketbau), prüfen ihre Form (API: vollständige https-Adresse, Relay:
  Host/IP mit optionalem Port), tragen sie **nach** dem `--config`-Schritt ein,
  lesen sie zurück und nehmen sie in `new-device.txt` auf. Ohne Adressen bleibt
  der Single-Host-Betrieb unverändert — der Builder warnt dann laut über die
  fehlende Konsolen-Adresse. Drei Testsuiten prüfen Reihenfolge, Formen und
  Warnung (`install-script`, `test-linux-installer` 10–11, `test-combined-package` 14–15).
- **Die Datenbank-Suite starb auf der Linux-CI**: `embedded-postgres` stoppt den
  Wegwerf-Cluster unter Windows mit `taskkill /f` — der Server stirbt ohne eine
  Meldung an die Clients. Unter Linux schickt es SIGINT, und das ist ein
  PostgreSQL-Schnellshutdown: er beendet jede noch offene Session und sagt es
  jedem Client. Der Pool meldete das als Fehler, den niemand hörte, und der
  Testprozess starb daran — während dieselbe Suite auf Windows grün blieb.
  Jeder Pool einer Testdatei kommt jetzt aus einem gemeinsamen Helfer: er
  nimmt die Meldung einer Session, die endet, während sein Pool am Ende ist,
  und wirft jeden anderen Fehler weiter, damit ein echter Fehler laut bleibt.
- **Der 3D-Raum schnitt den Titel seiner Flügel ab**: in der Gesamtansicht
  stand die Kamera so nah am Raum, dass die seitlichen Tafeln aus dem Bild
  liefen. Die Canvas schnitt ihren Außenrand ab und nahm den ersten Buchstaben
  mit — „Geräte" las sich als „eräte", bei den Hostnamen der Geräte fehlte das
  erste Zeichen. Die Gesamtansicht steht jetzt so weit, dass beide Flügel mit
  ihrem Rahmen vollständig im Bild stehen; die an der gerenderten Übersicht
  nachgewiesene Kante ist weg.

### Bekannte Grenzen

- **Die Bilder der Konsole laufen nicht in der CI.** Der Showcase-Lauf schreibt die Bilder unter
  `docs/showcase/screenshots/` neu, läuft aber nur auf Zuruf (`SHOWCASE=1`) und nicht im CI-Lauf.
  Ein abgeschnittener Text im 3D-Raum blieb deshalb unentdeckt, bis die Bilder dieser Welle von Hand
  angesehen wurden. Ein Bildvergleich im CI — die Bilder neu rendern und gegen die eingecheckten
  halten — wäre das Tor, das eine solche Kante künftig selbst schlägt.
- **Der Abstand der Gesamtansicht ist eine Zahl, keine Rechnung.** Dass die Flügel des Raums mit
  ihrem Rand im Bild bleiben, hängt am Kamerapreset (`console/src/features/vr-desk/commandCenterState.ts`).
  Wer die Tafeln größer, schräger oder weiter außen setzt, schiebt sie wieder aus dem Bild. Ein
  Test, der die Flügelkanten gegen den Bildrand rechnet, wäre die dauerhafte Absicherung.
- **Die Datumsfelder folgen dem Browser, nicht der Seite.** Die Filter des Audit-Logs nehmen ein
  Datum über das native `<input type="date">`; dessen Format gibt der Browser nach seiner eigenen
  Sprache vor (auf einem englischen Browser `mm/dd/yyyy`). Die Seite spricht Deutsch, das Feld
  trotzdem nicht — ohne ein eigenes Datumsfeld ist das nicht zu ändern.
- **Die Showcase-Bilder sind nicht bitweise reproduzierbar.** Die Wiederherstellungscodes sind
  zufällig und die Zeiten relativ („vor 2 Minuten"), deshalb ändert jeder Showcase-Lauf die Bilder
  und macht den Arbeitsbaum schmutzig. Eine festgehaltene Uhr im Showcase-Lauf würde das beheben.

---

## [1.0.0] – 2026-12-08

Erste öffentliche Fassung. Der Umfang ist die selbstgehostete Verwaltungsschicht
(„eigene Pro-Alternative“) **plus** die Ausrollwerkzeuge für Endkunden — in einem
Repository, aus einem Guss.

### Hinzugefügt

#### Konsole (`console/`, Apache-2.0)

- **Geräte-API** für den unveränderten RustDesk-Client: `/api/heartbeat`,
  `/api/sysinfo`, `/api/audit/conn`, `/api/audit/file`, `/api/audit/alarm`,
  `/api/herkunft`.
- **Anmeldung ohne Passwort**: Passkey (WebAuthn) mit mehreren Schlüsseln je Person
  und **OIDC-Domain-SSO** (Entra ID, ADFS, Keycloak) inkl. Gruppen-Zuordnung.
- **Rollenmodell** `owner`, `admin`, `technician`, `observer`; Mandantentrennung
  über die Zonen `kunden` und `intern`.
- **Manipulationssicheres Audit-Ledger**: hash-verkettete Einträge
  (`ledger_entry`) mit externem Anker-Volume, Export und Verifikations-Endpunkt.
- **Seiten** `/geraete`, `/audit`, `/benutzer`, `/server`, `/anmeldung`,
  `/einrichtung`, `/wiederherstellung`.
- **WebXR-Steuerpult `/steuerpult`**: 3D-Schreibtisch mit deutscher
  QWERTZ-Tastatur, Trackpad, Monitorumschaltung und RustDesk-Protokoll-Transport
  (Leitung halten, Wiederaufbau, Trennen).
- **CLI** (`console/src/cli`) für Personen, Geräte, Verbindungen und Anker.
- **Barrierefreiheit**: Skip-Link, sichtbarer Fokusring, `prefers-reduced-motion`,
  kontrastgeprüfte Tokens; keine Inline-Styles (strikte CSP).

#### Server-Stack (`deploy/rustdesk-server/`, Apache-2.0-Wrapper um AGPL-3.0-Kern)

- **From-Source-Bau** von `hbbs`/`hbbr` `v1.1.16` über
  [`deploy/rustdesk-server/build/`](deploy/rustdesk-server/build/): `build.sh`
  klont das Tag, **prüft Server- und `hbb_common`-Commit gegen
  [`pins.txt`](deploy/rustdesk-server/build/pins.txt)** und baut ohne jeden
  Build-Time-Patch. Damit ist der ausgelieferte Server der Server dieser Version.
- **Zwei-Instanzen-Trennung** (`kunden` / `intern`) mit eigenen Schlüsseln.
- **Key-Backup mit Restore-Test** (`backup-keys.sh`, `restore-test.sh`): der
  Restore startet ein Wegwerf-Relay ohne Netz und muss denselben Schlüssel melden.
- **Relay-Missbrauchs-Alarme** (`alerts/`): Timer, Cooldown und Webhook für
  abgewiesene Relay-Anmeldungen, blockierte Adressen und doppelte Geräte-IDs.
  Eine beschädigte Cooldown-Datei gilt als „kein Cooldown“ statt als Dauerfeuer.
- **Konsole als Container-Stack** ([`deploy/console-stack/`](deploy/console-stack/)):
  Compose mit PostgreSQL, getrennten Hosts für Konsole und Geräte-API
  (`CONSOLE_HOST` ≠ `DEVICE_API_HOST`) und DB-Härtung.

#### Native Windows 1-Klick-Installer (`deploy/one-click-windows/`, Apache-2.0)

- **C++17-Win32-GUI ohne PowerShell/CMD**; Konfiguration und optional der Client
  liegen als PE-Ressourcen (`RT_RCDATA`) in der EXE. Endkunden tippen weder
  Serveradresse noch Schlüssel ab.
- **Drei Varianten**: `Wartung-Spontan.exe` (ohne Adminrechte, jede Sitzung muss
  bestätigt werden), `Wartung-Festzugang-Arbeitsplatz.exe` und
  `Wartung-Festzugang-Server.exe` (je 1× UAC, Dienst).
- **BSI-OPS.1.2.5-Härtung** mit Readback aller gesetzten Werte; 20-stelliges
  Zufallspasswort aus `BCryptGenRandom`; `new-device.txt` schreibgeschützt über
  SDDL (`SYSTEM` + `Administratoren`).
- **Builder** ([`deploy/one-click-builder/`](deploy/one-click-builder/)): prüft
  Betreiber-Eingaben, injiziert Server, Key, **Relay- und API-Server-Adresse**
  und bettet auf Wunsch den SHA-256-geprüften Original-Client `1.5.3` ein;
  schreibt `SHA256SUMS.txt`.

#### Linux & Kombi-Paket (`deploy/customer-package/`, Apache-2.0)

- **Linux-1-Klick** für Ubuntu/Debian, Fedora/RHEL, openSUSE und Arch auf
  `x86_64`/`aarch64`, mit fest verankerten Prüfsummen und Härtung + Readback.
- **Ein kombiniertes Kundenpaket für Windows *und* Linux**
  (`build-combined-package.mjs`): ein ZIP mit beiden Installern, erzeugt mit
  deterministischem Writer (byte-identischer SHA-256 bei gleichen Eingaben).
- **Harte Gates vor dem Packen**: CRLF-Prüfung für `.cmd`/`.ps1`, NTFS-Case-Konflikte,
  Clean-Manifest (kein `new-device.txt`, keine `.env`, keine Tests im ZIP),
  Prüfung von Serveradresse und öffentlichem Schlüssel auf die Form, die **beide**
  Installer akzeptieren.
- **Die Wrapper besitzen den Gerätetyp**: ein durchgereichtes `--type` wird vor
  `sudo` abgelehnt, statt den Typ still zu überschreiben.

#### Mobile Provisionierung (`deploy/client-setup/`, Apache-2.0)

- **Offline-QR-Generator** (`make-setup-qr.mjs`) für den inoffiziellen
  `config=<reversed URL-safe Base64 JSON>`-Vertrag des offiziellen Clients:
  Android und iOS übernehmen Server, Relay, API und Ed25519-Key per **einem Scan**.

#### Dokumentation & Betrieb

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — Gesamtbild mit Mermaid-Diagramm.
- [`docs/INSTALLATION_ONECLICK.md`](docs/INSTALLATION_ONECLICK.md) — Bau, Härtung
  und Authenticode-Signatur.
- [`docs/SSO_AND_ENTERPRISE_ADMIN.md`](docs/SSO_AND_ENTERPRISE_ADMIN.md) — RBAC & OIDC.
- [`docs/SUPPORT_HANDBUCH.md`](docs/SUPPORT_HANDBUCH.md) — Entscheidungsmatrix & Playbook.
- [`docs/ausfallplan.md`](docs/ausfallplan.md) — Notfall-Runbook.
- [`docs/vertrags-checkliste.md`](docs/vertrags-checkliste.md) — DSGVO-/TOM-/AVV-Arbeitshilfe
  (ausdrücklich keine Rechtsberatung).
- [`packaging/`](packaging/) — **Entwürfe** für winget- und scoop-Manifeste.
- [`docs/showcase/`](docs/showcase/) — Social-Preview und Demo-Ablauf mit Screenshots.

### Sicherheit

- **Web-Wiederherstellung ist standardmäßig geschlossen**; öffentliche
  Einrichtungs-Links werden nicht mehr angezeigt.
- **Trennung von Konsole und Geräte-API** über getrennte Host-Header, damit die
  Proxys nicht ineinandergreifen.
- **Kein Geheimnis im Image-Bau**: Der Server wird aus öffentlichem Quellcode ohne
  `COMMON_PATCH` gebaut — das offizielle Docker-Image ersetzt vor dem Bau
  `src/common.rs` durch ein nicht einsehbares GitHub-Geheimnis.
- **Zero-Leak-Gate** ([`scripts/zero-leak-check.mjs`](scripts/zero-leak-check.mjs)):
  prüft Working Tree **und** vollständige Git-Historie auf Schlüssel, Tokens,
  private Hosts/IP-Bereiche, absolute Benutzerpfade und Binärartefakte.

### Behoben (in dieser Fassung enthalten)

- **Windows-Installer startete nicht**: PowerShell 5.1 las `"*$sid:(F)"` als
  Variable mit Scope-/Laufwerkspräfix und verwarf das ganze Skript. Die Klammern
  `"*${sid}:(F)"` beenden den Namen.
- **Gerätetyp ließ sich überstimmen**: ein durchgereichtes `--type` an einen
  Wrapper wurde still angewendet; die Wrapper brechen jetzt ab.
- **Paket mit unbrauchbaren Serverwerten**: Builder und Windows-Installer prüfen
  Adresse und Key auf dieselbe Form wie der Linux-Installer, bevor etwas entsteht.
- **Testlücke in der Anleitung**: der dokumentierte Befehl `node --test deploy/customer-package/tests/*.test.mjs`
  traf nur `install-script.test.mjs`; die Suiten `test-combined-package.mjs` und `test-linux-installer.mjs`
  liefen nie mit. `README.md` nennt jetzt alle drei.
- **Linux-Installersuite auf Windows**: der PATH wurde POSIX-verkettet an Git Bash
  übergeben, worauf `exec: bash: not found` folgte. Der Suchpfad geht jetzt über
  die Umgebung; der eine Test, der einen Mock vor ein echtes Werkzeug legen muss,
  wird auf Windows mit Begründung übersprungen und läuft im Linux-Job.
- **`deploy/rustdesk-server/build/` fehlte** im öffentlichen Repository, obwohl
  `README.md`, `docs/ARCHITECTURE.md` und das Server-README darauf verweisen. Ein
  unverankertes `build/` in `.gitignore` hatte den Ordner verschluckt.
- **Alarme bei beschädigter Cooldown-Datei** lösten Dauerfeuer aus statt Ruhe.

### Bekannte Grenzen

- Die Konsole ersetzt RustDesk Server Pro **nicht** in jedem Detail; was fehlt,
  steht in [`console/README.md`](console/README.md).
- Die ausgelieferten EXEs sind **nicht signiert**, solange Sie sie nicht selbst mit
  `signtool.exe` und einem eigenen Zertifikat signieren
  ([`docs/INSTALLATION_ONECLICK.md`](docs/INSTALLATION_ONECLICK.md)).
- Die winget-/scoop-Manifeste unter `packaging/` sind **Entwürfe**: Prüfsummen und
  Release-URLs werden erst beim Tagging gesetzt.
- Die Linux-Installersuite prüft gegen simulierte Systemwerkzeuge. Ein Lauf auf
  echter Hardware steht für die aktuelle Fassung aus.

---

## Format für die Zukunft

```text
## [x.y.z] – JJJJ-MM-TT
### Hinzugefügt | Geändert | Veraltet | Entfernt | Behoben | Sicherheit
```

Ein Eintrag nennt das Problem und die Wirkung, nicht nur die Datei. Was nicht
geprüft wurde, steht unter „Bekannte Grenzen“.
