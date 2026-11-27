# Kontrollsystem: finales Konzept zur Freigabe durch die SD-API

Stand 24.11.2026. Ergebnis der Review des SOFA-Mocks (`feature/control-system`) gegen den SD-API-Plan
(`/var/www/html/api/docs/control-system-plan.md`) und die Contract-Wünsche
([backend-request-control-system.md](backend-request-control-system.md)).

**Für die SD-API-Session:**

- Bitte prüfe dieses Konzept auf Umsetzbarkeit im Backend und gib es frei oder melde Abweichungen zurück.
- Wo diese Datei der Backend-Request-Datei oder dem Plan widerspricht, gilt diese Datei.
- Die Payload-Beispiele der Backend-Request-Datei gelten weiter, außer an den Stellen, die Abschnitt 3 ändert.
- Der Mock zeigt die Form der Payloads. In den Punkten aus Abschnitt 3 ist er noch nicht nachgezogen (Liste in
  Abschnitt 8).

**Abgestimmt am 24.11.2026:** Die SD-API hat dieses Konzept geprüft, der Nutzer hat es mit sieben Korrekturen
abgenommen. Verbindlich ist der SD-API-Plan **Abschnitt 0** (`/var/www/html/api/docs/control-system-plan.md`), dann
diese Datei. Die Korrekturen K1–K7 sind unten eingearbeitet. Mit jedem Umsetzungsbranch schreibt die SD-API den
gelieferten Contract in Abschnitt 9 ihres Plans; für diese Routen gilt dann Abschnitt 9.

**Änderungen am 24.11.2026:**

- Die Ersatzrolle je Position (E2) entfällt. Stattdessen gibt es die **Vertretung** je Lauf mit vollen Rechten
  (1.5, 3.6).
- Neu: Eskalationsmail bei Überfälligkeit (1.7, 3.8).
- Kontrolle und Turnus werden je Rolle eingestellt. Die Konfiguration läuft über eine eigene Matrix-Seite mit
  Änderungsprotokoll (1.8, 3.7, 5).

## 1. So funktioniert das System

### 1.1 Grundsätze

- Es gibt drei feste Kontrollarten: **Rolle**, **Prozess** (Entzüge eines Quartals) und **System** (Benutzerliste
  gegen SOFA). Ein Regelwerk gibt es nicht.
- Ein **Lauf** entsteht kalenderbündig (Scheduler oder manuell). Er friert seine Belege ein und enthält
  **Positionen**.
- Eine Position hat einen automatischen **Befund** (`finding_code`) oder keinen. Sie ist Pflicht
  (`decision_required`) oder Beleg.
- **Bewertet** wird je Position mit Bearbeiter: `CONFIRMED` (kein Missstand bzw. bestätigt) oder `DEVIATION` mit
  Code aus dem Katalog, Stand `RESOLVED`/`INITIATED`, Beleg und Kommentar.
- Befunde werden dokumentiert, nicht automatisch behoben (E4). Schnellzugriffe öffnen bestehende Prozesse in SOFA.
- **Abschluss**: wenn keine Pflichtposition mehr offen ist. Danach ist der Lauf versiegelt (Prüfsumme plus
  API-Sperre, E9). Der Nachweis ist dieselbe Seite im Lesemodus, als Druck und als ZIP.
- **Bearbeiten** darf, wer die Prüferrolle oder die Vertretung effektiv hält (E1, 1.5). Ein Recht dafür gibt es
  nicht.
  - `SOFA-PAGE-CTRL` sieht alles lesend.
  - `SOFA-FN-CTRL-ADMIN` konfiguriert und löst manuell aus.
- Kein Übernehmen (E5): Alle Berechtigten bewerten gleichzeitig, der letzte Stand gilt.

### 1.2 Lebenszyklus

| Schritt | Rolle, Prozess | System |
|---|---|---|
| Erzeugen | Belege sofort eingefroren, `OPEN` | `AWAITING_UPLOAD` |
| Liste | – | Upload (CSV/XLSX, Stand der Liste) friert SOFA-Seite und Positionen ein, `OPEN`; Ersetzen verwirft Bewertungen und Auffälligkeiten mit Spur |
| Bearbeiten | Bewertungen, Auffälligkeiten, Mitwirkung, Erinnerungen | ebenso |
| Überfällig | einmalige Eskalationsmail an die Vertretung (1.7) | ebenso |
| Abschluss | `COMPLETED`, `seal_json` + `seal_digest`; danach `409 run_completed` auf allen Schreibrouten | ebenso |

„In Bearbeitung“ ist kein Status, sondern „mindestens eine Bewertung“.

### 1.3 Was Pflicht ist

| Art | Pflicht | Beleg ohne Pflicht | Ohne Befund |
|---|---|---|---|
| Rolle | `CONTENT` (genau eine), jede direkte Zuweisung `ACTIVE`/`REQUESTED`, Entzug nach Stichtag (`REVOCATION_OVERDUE`) | laufender Entzug vor Stichtag; im Zeitraum entzogene Zuweisung; `PROCESS` | **muss bestätigt werden** (Rezertifizierung): einzeln oder als Auswahl (`bulk-confirm`) |
| Prozess | jeder Prozess mit Befund | – | **vorgeprüft**, gilt mit dem Abschluss als bestätigt (`confirmed_by_completion`) |
| System | jede Position mit Pflichtbefund, `UNCOVERED` | `REQUESTED_IN_SOFA`, `REVOCATION_PENDING` vor Stichtag | unauffällig, keine Pflicht |

In jeder Art kann ein Berechtigter an einer Position ohne Befund eine **Auffälligkeit** erfassen (Text, 500
Zeichen). Danach ist sie Pflicht und wird nur mit `DEVIATION` und dem Katalog für Auffälligkeiten bewertet.

### 1.4 Befund, Einordnung, Maßnahme

Der Befund steht fest. Der Prüfer wählt einen Code aus dem Katalog des Befunds (`remedy_action`). Je nach Art ist
dieser Code etwas anderes:

| Art | `remedy_action` ist | Die Maßnahme steht in |
|---|---|---|
| System, Rolle | die Maßnahme (z. B. „Löschung im System beauftragt“, „Rollenentzug“) bzw. der Stand („Löschung erledigt“) | Code, Stand, Beleg, Kommentar |
| Prozess | die **Einordnung** des Befunds (Ursache „spät gemeldet/umgesetzt“ bzw. Stand „inzwischen erledigt“) | Kommentar mit Stand und Beleg |

- `CONFIRMED` gibt es bei Befunden nur, wo ein harmloser Grund typisch ist (Katalog, `confirm`), und immer mit
  Kommentar.
- Bei Stand-Codes ist der Status fest (`DELETION_DONE`, `DONE_SINCE` usw.).
- `OTHER` ist überall erlaubt.

Den Katalog liefert ab jetzt der Server (3.2). SOFA hält nur Beschriftung, Seite des Fehlers, Vorbelegung und
Schnellzugriff.

### 1.5 Prüferrolle, Vertretung, Eigenbetroffenheit

Jeder Lauf friert beim Erzeugen zwei Rollen ein:

| Rolle | Wer | Rechte | Benachrichtigung |
|---|---|---|---|
| **Prüferrolle P** | `control_role_id` des Gegenstands (Rolle, System bzw. Prozesskontrolle) | alles: bewerten, Auffälligkeit, Mitwirkung, Kontakt, Upload, Ersetzen, Abschluss | Zähler am Menüpunkt für alle Läufe, in denen sie handeln kann |
| **Vertretung V** | `control_role_id` der Prüferrolle P („Prüfer der Prüfer“) | dieselben wie P, ohne Einladung | Zähler nur für überfällige Läufe, dazu die Eskalationsmail (1.7) |

- Die Vertretung ist fachlich verantwortlich für die Bearbeiter in P und hat deshalb immer Zugriff.
- **Keine Kaskade:** Die Prüferrolle von V spielt keine Rolle.
- Ist V nicht konfiguriert, gibt es keine Vertretung. Der Lauf zeigt das als Lücke, sie blockiert aber nichts.
- **Eigenbetroffenheit (nur Rolle, ersetzt E2):**
  - Betroffen sind die Person der Zuweisung und die Auslöser aller Prozesse im Zeitraum an dieser Zuweisung.
  - Betroffene entscheiden diese Position nicht.
  - Es entscheidet jeder andere Inhaber von P oder V.
  - Bleibt niemand übrig, ist die Position **nicht entscheidbar**: Blocker `no_decider`, keine weitere Stufe.
- **Eigenbetroffenheit bei Prozess und System (E3):** nur markiert (`self_affected`), keine Sperre.
- Querzugriff ist gewollt (Entscheidung 24.11.2026): Prüft z. B. `Servodata Führungskraft` die Leitungsrollen, ist
  jede Führungskraft Vertretung der Kontrollen aller Bereiche. Jede Bewertung trägt ihren Bearbeiter.
- Akademie-Fall: Plant die einzige Akademieleitung selbst eine Schulung, entscheiden die übrigen Führungskräfte als
  Vertretung. Mehr braucht es dafür nicht.

### 1.6 Kontakt aus der Kontrolle

Zwei Arten von Mails löst der Bearbeiter selbst aus, jeweils mit festem Textblock vorne und optional eigenem Text:

- **Mitwirkung:** an genau eine Person, zur Position oder zur ganzen Kontrolle. Zur Auswahl stehen alle Inhaber
  von P und V außer dem Absender. Die Position trägt danach `assist`.
- **Erinnerung:** an Bearbeiter oder Backlog einer offenen Aufgabe der Position. Der Text steht zugleich als Notiz
  in der Aufgabe, im Namen des Prüfers.

„Person bzw. Auslöser anschreiben“ entfällt in v1 (K4): Die Mail-Queue kennt kein Reply-To, Antworten kämen nicht
beim Prüfer an.

Versand über das `messaging`-Modul mit einer gemeinsamen Funktion für beide Routen und die Eskalation (1.7).
Fehler, die SOFA abfängt:

- `503 mail_disabled`: Der Versand ist abgeschaltet (`CONTROL_MAILS_ENABLED`).
- `422 recipient_no_mailbox`: Der Empfänger einer Mitwirkung hat kein eindeutiges Postfach.

### 1.7 Benachrichtigung und Eskalation

- **Zähler** am Admin-Menü und am Eintrag „Kontrollsystem“ über `GET /sofa/me` (`control_count`):
  - als P die Läufe, in denen die Person jetzt handeln kann (entscheidbare Pflichtpositionen oder ausstehender
    Upload);
  - als V, die nicht zugleich P ist, nur überfällige, nicht abgeschlossene Läufe.
- **Eskalationsmail:** Ist ein Lauf überfällig (`due_at` vorbei, nicht abgeschlossen), geht **einmal** eine Mail an
  alle Inhaber von V.
  - Gesammelt je Person und Schedulerdurchlauf (K5): „n Kontrollen überfällig“ mit Links.
  - Ohne V gibt es keine Mail. P sieht die Überfälligkeit am Zähler und an der Kachel.
- Weitere automatische Mails gibt es in v1 nicht, also keine Mail bei Erzeugung und keine Erinnerung vor der
  Fälligkeit. Sonst bekäme z. B. die Akademieleitung zum Quartalsbeginn 16 Mails auf einmal.

### 1.8 Konfiguration

- Je **Rolle** und je **System**: Prüferrolle und Turnus (`MONTHLY`, `QUARTERLY`, `SEMIANNUAL`, `ANNUAL`, `NONE`), bei
  Systemen dazu der Listenlieferant.
  - `NONE` heißt: bewusst keine Kontrolle, also keine Lücke.
  - `NULL` heißt: nicht konfiguriert, also eine Lücke.
- **Prozesskontrolle:** Prüferrolle; der Turnus ist fest ein Quartal (Plan 5.1).
- Global bleiben nur `completion_days` und `active_from`.
- Gepflegt wird alles auf einer Seite **IKS-Konfiguration** als Matrix (Abschnitt 5), mit `SOFA-FN-CTRL-ADMIN`.
  Jede Änderung wird protokolliert.

## 2. Getroffene Entscheidungen

Die Entscheidungen E1 und E3–E9 des Plans gelten unverändert. **E2 ist durch S9 ersetzt.**

| # | Entscheidung | Quelle |
|---|---|---|
| S1 | Eigene Seite „Kontrollen“ mit Zähler statt Karten auf der Aufgabenseite. `inbox` entfällt, `runs` mit serverseitiger Sichtbarkeit; B3 entfällt | BR 1, 5 |
| S2 | Vorschau des nächsten Stapels (`planned`), manueller Auslöser dort | BR 2 |
| S3 | Systemkontrolle: Diff Liste ↔ SOFA. Katalog je Befundklasse, Kennung zuordnen (`match_item_id`), Beleg (`remedy_ref`), Listenschema Kennung/Nachname/Vorname | BR 7–9 |
| S4 | Prozesskontrolle: vorgeprüfte Positionen werden mit dem Abschluss bestätigt; `CANCELLED` nur bei `MANUAL`; gemeinsames Bewerten gleicher Befunde | BR 13 |
| S5 | Rollenkontrolle: Prozesse sind Beleg an der Zuweisung (keine Pflicht); `SELF_INITIATED` an der Zuweisung; entzogene Zuweisungen als Beleg; Bestätigen als Auswahl | BR 14.1–14.6 |
| S6 | Paketumsetzung: Drift beim Einfrieren aus dem Probelauf der Neubewertung, nicht aus der Historie je Änderung | 3.1 (ersetzt BR 14.7) |
| S7 | Katalog kommt vom Server je Lauf | 3.2 |
| S8 | Ein zugeordnetes Paar zählt überall als **eine** Position | 3.3 |
| S9 | Vertretung = Prüferrolle der Prüferrolle, mit allen Rechten, ohne Einladung, ohne Kaskade; Querzugriff gewollt. Ersatzrolle je Position entfällt | 1.5, 3.6 (ersetzt E2, BR 14.5) |
| S10 | Kontrolle und Turnus je Rolle; Pflege aller Kontrollvariablen auf einer Matrix-Seite mit `SOFA-FN-CTRL-ADMIN` und Änderungsprotokoll. SOFA mockt sie vor der Umsetzung | 1.8, 3.7, 5 |
| S11 | Benachrichtigung: Zähler für P und V; einmalige Eskalationsmail an V bei Überfälligkeit; sonst keine automatischen Mails | 1.7, 3.8 |

Zu den offenen Punkten des Plans (15) aus Sicht von SOFA:

| # | Stand |
|---|---|
| O4 | einverstanden: Ende des Stichtags ohne Toleranz. Die Einordnung „spät gemeldet“ bzw. „spät umgesetzt“ erklärt jede Verspätung strukturiert |
| O5 | Rolle: ja, als Auswahl mit Bearbeiter je Position, nur ohne Befund und ohne Auffälligkeit. Prozess: unnötig, weil vorgeprüft (S4). System: unauffällige Positionen sind keine Pflicht |
| O6 | einverstanden: Die erste Kontrolle deckt einen Turnus rückwirkend ab |
| O1–O3 | fachlich, bleiben beim Fachbereich (B1, B4, B14); blockieren die Umsetzung nicht |

## 3. Änderungen aus der Review

### 3.1 Paketumsetzung als Drift beim Einfrieren (ersetzt BR 14.7)

Der Mock rekonstruiert je Änderung und Zuweisung einen Stand aus der Historie (`package_rollout` mit
`DONE/OPEN/SKIPPED/MISSING/WITH_ROLE`, dazu `reevaluation: {at, by, …}` je Änderung). Das geht mit den Daten der
SD-API nicht sauber:

- Neubewertungsläufe werden nicht gespeichert. Ihre Aufgaben tragen nur den Kommentar `[ROLE_REEVALUATION: <id>]`.
- Die Gründe fürs Überspringen (`in_process`, `role_requested`, `role_removal_planned`, `offboarding_unlocked`)
  stehen nur in der Antwort des Probelaufs.
- Eine Historie je Änderung würde Personen, die die Ressource über eine andere Rolle halten, fälschlich als
  „fehlt“ zeigen.

Neu:

- Beim Einfrieren läuft die Planung der Neubewertung für R ohne Ausführung (`role_reevaluation_service`, dieselbe
  Berechnung wie der Dry Run). Ausgewertet werden nur die direkten Inhaber, also die `ASSIGNMENT`-Positionen ohne
  `REVOKED`.
- Je `ASSIGNMENT` steht im Payload `package_drift` (leer heißt: Das Paket stimmt):

  ```json
  "package_drift": [{
    "resource": {"id": 6123, "name": "Chat-Vorlagen Beschwerde", "system": "Kundenportal", "type": "PERM"},
    "action": "GRANT",
    "state": "MISSING",
    "skip_reason": null,
    "task": null
  }]
  ```

  | Feld | Werte |
  |---|---|
  | `action` | `GRANT` (Ressource fehlt; Planaktionen `assign`, `reassign`, `reactivate`), `REVOKE` (entfernte Ressource noch da; `revoke`, `abort`) |
  | `state` | `MISSING` oder `SKIPPED` (nur mit `skip_reason = in_process`: die Ressource hängt in einem offenen Prozess) (K1) |
  | `task` | die Aufgabe, die der Plan nennt (Aufgabe des Übersprungs bzw. offene Gegenaufgabe), sonst `null` |

  Personen, die die Neubewertung als Ganzes überspringt (Rolle beantragt, Entzug geplant, Offboarding entsperrt),
  haben keine Drift und keinen Befund. Ein laufender Nachzug (Ressource `REQUESTED`) ist keine Drift.

- Der Befund `PACKAGE_NOT_APPLIED` steht an einer Zuweisung, sobald ein Eintrag `MISSING` ist und kein anderer
  Befund vorliegt. Der Katalog bleibt `REEVALUATE`, `APPLIED_SINCE` (Status fest `RESOLVED`) und `OTHER`, ohne
  `CONFIRMED`.
- Am `CONTENT` steht `drift_summary` je Ressource statt `changes[].reevaluation`:
  `[{"resource": {…}, "action": "GRANT", "missing": 2, "skipped": 1}]`. Die Liste `changes[]`
  (`role_resource_logs`) bleibt unverändert.
- Es entfallen `package_rollout`, die Stände `DONE` und `WITH_ROLE`, `reevaluation` je Änderung und der Hinweis
  „Keine Neubewertung“.
- Folge: Die Kontrolle findet auch Drift aus Änderungen vor dem Zeitraum. Das ist gewollt, denn wer die Rolle hat,
  soll ihr Paket haben.
  - **Bitte vor der Aktivierung** je Rolle mit Kontrolle die Drift in Prod zählen (nur Aggregate), damit die erste
    Kontrolle nicht überrascht.

### 3.2 Katalog vom Server

Die Regeln stehen heute viermal im Code: in der Validierung der SD-API und in den drei SOFA-Modellen. Das gilt
für die erlaubten Codes je Befund, den festen Status, `CONFIRMED` erlaubt und die Liste für Hauptrollen.

`GET …/runs/{run_id}` liefert deshalb neu:

```json
"catalog": {
  "REVOCATION_PENDING": {"actions": [{"code": "DELETION_DONE", "status": "RESOLVED"},
                                     {"code": "DELETION_PENDING", "status": "INITIATED"},
                                     {"code": "REVOCATION_WITHDRAWN", "status": "RESOLVED"},
                                     {"code": "OTHER", "status": null}],
                         "confirm": false},
  "FLAG": {"actions": [{"code": "OTHER", "status": null}], "confirm": false}
}
```

- Schlüssel sind die Befunde des Laufs und dazu `FLAG` (Auffälligkeit) bzw. bei der Rolle `FLAG_CONTENT`.
- Die Hauptrollen-Regel (BR 14.4) ist schon aufgelöst.
- `status` ist der feste Stand, `null` heißt frei wählbar.
- `IDENT_SOFA`/`IDENT_SYSTEM` stehen nicht im Katalog; sie gelten nur mit `match_item_id`.
- Der Server validiert `PUT …/decision` gegen dieselbe Tabelle.
- SOFA zeigt nur, was der Katalog nennt. Einen unbekannten Code zeigt SOFA als Code.

### 3.3 Zählweise: ein Paar ist eine Position

- Ein zugeordnetes Paar (`match_item_id`) zählt in `progress.required`, `progress.decided`, `progress.findings`,
  `progress.deviations` und `complete_blockers.items_open` **einmal**. Gezählt wird die Position mit der kleineren
  `item_id`.
- Vor der Zuordnung sind es zwei offene Positionen, danach eine entschiedene. Das Fenster zählt schon so (U21).
- Im Siegel bleiben es zwei Positionen, die aufeinander verweisen.

### 3.4 Kleinere Präzisierungen

| # | Punkt | Festlegung |
|---|---|---|
| P1 | Rechte bei `decisions/bulk` | je Position wie `PUT …/decision` (P oder V, nicht betroffen); Ergebnis je ID. Es gibt nur diese eine Route (K6): alle Positionen mit demselben `finding_code`, „kein Befund“ als eigener Wert, sonst `422 mixed_findings`; „Alle gezeigten bestätigen“ ist `bulk` mit `CONFIRMED` |
| P2 | Rechte zum Zeitpunkt der Aktion | Inhaberschaft von P und V wird bei jeder Aktion geprüft (wie Plan 7). Wer nach dem Einfrieren Inhaber wurde, darf mitbearbeiten, aber nicht bei eigenen Positionen |
| P3 | `change` an `ASSIGNMENT` | `user_roles` ist je Person und Rolle eindeutig, eine Wiedervergabe ist dieselbe Zeile. Daher über den Zustand: `ADDED` = gehalten (`ACTIVE`/`REQUESTED`/`REVOCATION_REQUESTED`) beim Einfrieren, nicht gehalten zu `period_from`; `REMOVED` = `REVOKED` beim Einfrieren mit Entzug im Zeitraum; sonst `null` |
| P4 | Ersetzen der Liste | `409 decisions_exist.count` und `replaced[].discarded` zählen Bewertungen **und** Auffälligkeiten ohne Bewertung. Beides geht verloren, und Mitwirkungs-Links führen danach ins Leere |
| P5 | Aufgaben-Notiz bis 255 Zeichen | Den festen Block baut der Server. Bei Überlänge kommt `422 too_long` mit `limit` (Zeichen für den eigenen Text). SOFA rechnet vorab nur als Vorschau |
| P6 | Live-Felder | `current` (13.1, 14.3, 3.1) und Aufgabenverläufe (13.6) stehen weder in `evidence_digest` noch in `/evidence` oder `seal_json`. Das ZIP eines abgeschlossenen Laufs ist damit jederzeit gleich |
| P7 | Verlauf einer Entzugsaufgabe (13.6) | `MAIL_SENT` ohne Text (`body`), nur Empfänger und Betreff |
| P8 | Vorgeprüft bestätigt (13.5) | je Position `"confirmed_by_completion": true` in `/evidence` und `seal_json`; die Variante `prechecked_count` entfällt |
| P9 | Zuordnen gleichzeitig | Beide Positionen werden beim Schreiben gesperrt (`FOR UPDATE`), damit zwei Prüfer nicht dasselbe Gegenstück vergeben |
| P10 | Kennungskorrektur (U14) | SOFA ruft zuerst `POST /users/{id}/resources/{rid}/account-identifier` mit `expected_account_identifier` und speichert `IDENT_SOFA`/`RESOLVED` erst nach Erfolg. Kein Contract-Bedarf, nur zur Information |

### 3.5 Siegel: vollständiger Umfang

Plan 11 ergänzt um alle Felder, die das Konzept einführt:

- **Lauf:** `run_id`, `control_type`, `subject`, `reviewer_role`, `deputy_role`, `period`, `evidence_digest`,
  `upload_sha256`, `replaced` (9), `completed_by_user_id`, `completed_at`, `completion_comment`.
- **Je Position, sortiert nach `item_key`:** `item_key`, `decision`, `remedy_action`, `remedy_status`,
  `remedy_ref`, `match_item_key`, `flag` (`note`, `by`, `at`), `comment`, `decided_by_user_id`, `decided_at`,
  `confirmed_by_completion`.
- Zuordnung im Siegel über `item_key` statt `item_id`, damit die Fassung ohne Datenbank-IDs lesbar bleibt.
- `assist` und die Eskalation gehören nicht ins Siegel. Sie sind Arbeitshilfen, kein Ergebnis.

### 3.6 Vertretung statt Ersatzrolle (ersetzt E2, Plan 7, BR 1, 3, 4, 10, 14.5)

**Datenmodell:**

- `control_runs.deputy_role_id int NULL` (FK `roles`), beim Erzeugen eingefroren als `control_role_id` der
  Prüferrolle, wie `reviewer_role_id` (B10).
- `control_items.alt_reviewer_role_id` entfällt samt Index.

**Rechte** (alle Schreibrouten, geprüft zum Zeitpunkt der Aktion):

- Erlaubt ist, wer P oder V effektiv hält (E1). Sonst `403 not_reviewer`.
- Rollenkontrolle zusätzlich: nicht betroffen, sonst `403 self_affected`.

**Kopf und Detail:**

| Feld | Inhalt |
|---|---|
| `my_capacity` | `REVIEWER` (hält P), `DEPUTY` (hält nur V) oder `null` (Einsicht). Wer beides hält, ist `REVIEWER` |
| `deputy_role` | `{id, name, holders}` oder `null`; ersetzt `alt_reviewer_role` am Lauf |
| `progress.alt_open` | entfällt |
| `progress.no_decider` | neu: Pflichtpositionen, die gerade niemand entscheiden darf |
| `complete_blockers` | `alt_open` entfällt, `no_decider` (`count`) kommt dazu |
| `config_gap` | Codes `control_role_without_holders`, `deputy_missing` (V nicht konfiguriert oder ohne Inhaber; nur Hinweis), `no_decider` |

**Je Position:** `self_affected` und `can_decide` bleiben; `alt_reviewer_role` entfällt.

**Sichtbarkeit (BR 1):**

- Inhaber von P und V sehen alle Läufe, in denen ihre Rolle P bzw. V ist, über alle Zeiträume.
- Die Sonderregel für die Ersatzrolle entfällt.
- `SOFA-PAGE-CTRL` sieht wie bisher alle Läufe.

**Weitere Routen:**

- `assist`: Empfänger sind alle Inhaber von P und V außer dem Absender (`422 recipient_invalid`).
- `/sofa/me`:
  - `control_reviewer` ist `true`, wenn die Person eine Rolle hält, die bei einem konfigurierten Gegenstand P oder
    V ist;
  - `control_count` nach 1.7.

### 3.7 Konfiguration je Rolle und Matrix (ersetzt Plan 3.1/3.2 teilweise, 4.1, 9.7, 9.8)

**Datenmodell:**

- `roles.control_interval enum('MONTHLY','QUARTERLY','SEMIANNUAL','ANNUAL','NONE') NULL` kommt neu dazu, wie bei
  `systems.control_interval` (dort ebenfalls um `MONTHLY` erweitert; Wunsch 24.11.2026). Monatlich heißt
  kalenderbündig zum Monatsersten.
  Damit entfällt `control_settings.role_control_interval`.
- Neue Tabelle `control_config_logs`: `log_id`, `at`, `by_user_id`, `subject_key` (`role:<id>`, `system:<id>`,
  `process`, `settings`), `subject_name`, `field`, `old_value`, `new_value`.
  - Grund: Wer was prüft, ist IKS-relevant. Rollenstammdaten werden heute nicht protokolliert (B10).

**Fälligkeit (Plan 5.1):**

- Rolle: `status = ACTIVE`, `control_role_id` gesetzt, `control_interval` ≠ `NONE`.
- Fehlt Turnus oder Prüferrolle, ist das eine Lücke. Die API erzwingt beides nicht, auch später nicht (K3).

**Routen** (Stand nach dem Matrix-Mock vom 24.11.2026, `app/control_config_mock.py`, mit den Präzisierungen M1–M6
aus SD-API-Plan 0.5):

- `GET /sofa/controls/config` (`SOFA-PAGE-CTRL`) liefert je Reiter Zeilen:

  ```json
  {"roles": [{"subject_key": "role:14", "id": 14, "name": "Skill Beschwerde", "type": "SKILL", "assignments": 35,
              "control_role": {"id": 5, "name": "Akademieleitung", "holders": [{"id": 9001, "name": "Sabine Roth"}]},
              "deputy_role": {"id": 3, "name": "Führungskraft", "holders": [{"id": 9001, "name": "…"}, …]},
              "control_interval": "QUARTERLY", "next_run": "2027-01-01", "gaps": []}],
   "systems": [{"subject_key": "system:101", "id": 101, "name": "Verzeichnisdienst", "short_name": "VZD",
                "protection": "CRITICAL", "control_role": {…}, "deputy_role": {…}, "control_interval": "QUARTERLY",
                "control_list_source": "IT-Betrieb", "account_resource": {"id": 5101, "technical_identifier": "VZD-ACC"},
                "next_run": "2027-01-01", "gaps": []}],
   "process": {"subject_key": "process", "name": "Entzüge", "control_role": {…}, "deputy_role": {…},
               "control_interval": "QUARTERLY", "next_run": "…", "gaps": []},
   "settings": {"completion_days": 30, "active_from": "2026-12-01"}}
  ```

  | Feld | Grund |
  |---|---|
  | `holders` als `[{id, name}]` statt Zahl | Effektive Inhaber (E1), nur aktive Personen, nach Name sortiert wie `reviewer_role.holders` im Laufdetail (M3). Die Matrix zeigt sie als Kreise mit Initialen und die Namen im Tooltip; leer heißt „niemand“ (rot) |
  | `type` (Rolle), `protection` (System) | Gruppierung: Rollen nach Typ, Systeme nach Schutzbedarf. `protection` ist `protection_need.overall`, `null` heißt ohne Einstufung (eigene Gruppe „Ohne Einstufung“, M6) |
  | `short_name` (System) | Kürzel neben dem Namen |
  | `assignments` (Rolle) | Umfang der Rollenkontrolle: direkte Zuweisungen mit Status `ACTIVE`, `REQUESTED` oder `REVOCATION_REQUESTED`, also die `ASSIGNMENT`-Positionen ohne `REVOKED` (M1) |
  | `deputy_role` | abgeleitet: Prüferrolle der Prüferrolle (3.6), nur lesend |
  | `next_run` | dieselbe Fälligkeitslogik wie `planned` (BR 2): nächste Periodengrenze nach heute, nicht vor `active_from`. Gesetzt, sobald ein Lauf entstünde, also auch bei `control_role_without_holders` (Plan 9.0 B2); `null` bei fehlender Prüferrolle oder Turnus, `NONE`, System ohne genau eine `ACC`-Ressource und solange `active_from` `null` ist (M2); die Matrix zeigt dann „Kontrollen nicht aktiv“ im Tooltip des Takts |
  | `gaps` je Zeile | Codes `no_control_role`, `control_role_without_holders`, `no_interval`, `no_account_resource` (nur Systeme); bei `NONE` keine. Eine globale `gaps`-Liste braucht SOFA nicht |
  | `last_run` | entfällt, die Matrix zeigt ihn nicht |
  | Rechte | Ob bearbeitet werden darf, leitet SOFA aus `SOFA-FN-CTRL-ADMIN` ab; kein Feld nötig |

  Nicht aktive Rollen braucht die Matrix in v1 nicht.

- `PUT /sofa/controls/config` (`SOFA-FN-CTRL-ADMIN`) setzt viele Einträge auf einmal:

  ```json
  {"entries": [{"subject_key": "role:14", "control_role_id": 5, "control_interval": "QUARTERLY"},
               {"subject_key": "system:101", "control_list_source": "IT-Betrieb"},
               {"subject_key": "settings", "completion_days": 30}]}
  ```

  - Es werden nur die genannten Felder geändert.
  - Die Validierung folgt Plan 4.1: Die Prüferrolle ist aktiv und nicht die Rolle selbst; inhaberlose Rollen sind
    erlaubt und erscheinen als Lücke.
  - Der Turnus der Prozesskontrolle ist fest ein Quartal: `control_interval` für `process` ergibt einen Fehler mit
    `code = field_not_allowed` (M5). Die Matrix bietet ihn dort nicht an.
  - **Alles oder nichts:** Bei Fehlern wird nichts geschrieben, Antwort `422 config_invalid` mit
    `errors: [{subject_key, field, code, message}]`.
  - Höchstens 500 Einträge.
  - Antwort: der neue Stand wie bei `GET`.
- `GET /sofa/controls/config/logs?subject_key=&offset=&limit=` (`SOFA-PAGE-CTRL`) liefert das Änderungsprotokoll,
  neueste zuerst: `{"total", "items": [{"at", "by": {id, name}, "subject_key", "subject", "field", "old_value",
  "new_value"}]}`. `subject` ist der Anzeigename zum Zeitpunkt der Änderung (Spalte `subject_name`). Bei
  `field = control_role_id` kommen `old_label` und `new_label` dazu (Rollenname beim Schreiben, sonst `null`, M4);
  SOFA zeigt diese statt einer eigenen Auflösung über die Matrixzeilen, die inaktive Rollen nicht enthalten. Den
  Turnus beschriftet SOFA selbst. SOFA fasst Einträge mit gleichem `at`, `by`, `field` und gleichen Werten zu einem
  zusammen.
- `PUT /sofa/controls/settings` entfällt; die Einstellungen laufen über `config`.

**Folgen für die Rollen- und Systempflege (Plan 9.8):**

- Rollen- und Systempflege nehmen die Kontrollfelder **nicht mehr an**. Es gibt einen Schreibweg mit Recht und
  Protokoll.
- Gelesen werden sie weiter im Rollen- und Systemdetail (`control_role`, `control_interval`, `deputy_role`), damit
  die Detailseiten sie anzeigen können.

### 3.8 Eskalation (ersetzt Plan 5.4 teilweise)

- Neuer Scheduler-Schritt im bestehenden Loop: Läufe mit `due_at` < jetzt, nicht `COMPLETED`, `escalated_at IS
  NULL`.
- Für diese Läufe geht eine Mail an alle aktiven Inhaber von `deputy_role` (effektiv, E1), gesammelt je Person.
  Danach wird `escalated_at` gesetzt.
- Neue Spalte `control_runs.escalated_at datetime NULL`. Der Kopf liefert sie als `escalated_at`; SOFA zeigt sie im
  Panel.
- Ohne V oder ohne Inhaber wird keine Mail gesendet, aber `escalated_at` trotzdem gesetzt, damit nichts nachläuft.
- Idempotent wie `process_due_controls`. Bei mehreren Scheduler-Instanzen gilt dieselbe Betriebsregel (eine je
  Produktiv-DB).
- Mailtext: Betreff „Kontrollen überfällig“, fester Text mit Liste (Kontrolle, Prüferrolle, fällig seit) und Link
  auf `/iks`.

## 4. Routen und Rechte (Gesamtbild)

Alle Routen liegen unter `/sofa/controls`. Der Akteur kommt aus der Sitzung.

- **P/V:** Inhaber der Prüferrolle oder der Vertretung. In der Rollenkontrolle gilt das nur für Positionen, die die
  Person nicht selbst betreffen.
- **CTRL:** `SOFA-PAGE-CTRL`.
- **ADMIN:** `SOFA-FN-CTRL-ADMIN`.

| Route | Wer | Quelle |
|---|---|---|
| `GET /runs` (mit `planned`) | P/V, CTRL | BR 1–3, 3.6 |
| `GET /runs/{id}` (mit `catalog`) | P/V, CTRL | BR 4, 3.2, 3.6 |
| `GET /runs/{id}/items` (immer alle als `{"items": […]}`, ohne Seitenbildung und Filter, K7) | P/V, CTRL | BR 7, 13, 14 |
| `GET /runs/{id}/items/{i}/tasks/{t}/logs` | P/V, CTRL | BR 13.6, P7 |
| `GET /runs/{id}/evidence`, `GET /runs/{id}/upload` | P/V, CTRL, auch abgeschlossen | BR 11 |
| `PUT`/`DELETE /runs/{id}/items/{i}/decision` | P/V | BR 8, 14.4 |
| `POST /runs/{id}/decisions/bulk` | P/V (je Position) | BR 13.4, P1 |
| `PUT`/`DELETE /runs/{id}/items/{i}/flag` | P/V | BR 10c, 14.4 |
| `POST /runs/{id}/assist` | P/V | BR 10, 3.6 |
| `POST /runs/{id}/items/{i}/task-reminder` (`task_id`) | P/V | BR 10a, 13.7, P5 |
| `POST /runs/{id}/upload`, `GET …/upload` | P/V; nur System | BR 9 |
| `POST /runs/{id}/complete` | P/V | BR 11 |
| `POST /runs` | ADMIN | BR 6 |
| `GET /config`, `GET /config/logs` | CTRL | 3.7 |
| `PUT /config` | ADMIN | 3.7 |
| `GET /sofa/iks/reports` (Archiv) | CTRL | Plan 9.7 |
| `GET /sofa/me`: `control_reviewer`, `control_count` | jeder | BR 5, 1.7 |
| Rollen- und Systemdetail lesend: `control_role`, `control_interval`, `deputy_role`, `control_list_source`, `account_resource` | wie das Detail | Plan 9.8, 3.7 |
| ~~`GET /inbox`~~, ~~`PUT /settings`~~, ~~`bulk-confirm`~~ (K6), ~~`person-mail`~~ (K4), Kontrollfelder in Rollen-/Systempflege | entfällt | BR 1, 3.7 |

`control_count` wird bei jedem Seitenaufruf gelesen. Bitte als eine gruppierte Abfrage über die offenen Läufe der
Person, nicht je Lauf (Plan 14, Abfragezahl).

## 5. IKS-Konfiguration (Matrix-Seite, SOFA)

Der Mock steht (24.11.2026): `/iks/config?mock=admin`, erreichbar über „Konfiguration“ im Kopf der
Kontrollseite. Er nutzt den Contract aus 3.7 unverändert.

- **Rechte:** Lesend sieht die Seite, wer `SOFA-PAGE-CTRL` hat. Bearbeiten darf nur `SOFA-FN-CTRL-ADMIN`. Ohne
  diese Rechte leitet die Seite auf die Kontrollseite um.
- **Kopf:**
  - Umschalter Rollen · Systeme · Prozess; ein roter Punkt markiert Reiter mit Lücken.
  - Suche über Gegenstand, Prüferrolle, Vertretung und Listenlieferant.
  - Die globalen Einstellungen stehen als Text-Button („Frist 30 T · ab 01.04.2026“) und öffnen einen kleinen
    Dialog.
  - Das Änderungsprotokoll öffnet sich über ein Symbol.
- **Eigenes Raster statt `ui-table`** (Wunsch 24.11.2026):
  - Jede Gruppe ist eine ruhige Karte: Rollen nach Typ, Systeme nach Schutzbedarf mit einem Punkt in der Farbe der
    Stufe. Ein feiner Balken im Gruppenkopf zeigt das Verhältnis aktiv, Lücke und ohne Kontrolle.
  - Oben steht eine schmale, feste Leiste mit den Spaltennamen.
- **Je Zeile:**
  - links der Zustandspunkt: grün aktiv, rot Lücke, Ring für keine Kontrolle;
  - der Gegenstand, bei Systemen mit Kürzel;
  - Prüferrolle mit ihren Inhabern als Kreise mit Initialen (Namen im Tooltip). Ein gestrichelter roter Kreis heißt
    „keine Inhaber“;
  - Vertretung, kleiner und leiser gesetzt, weil sie abgeleitet ist;
  - **Takt** aus vier Quartalsstrichen: ●●●● Quartal, ●○●○ Halbjahr, ●○○○ Jahr, leere Striche für keine
    Kontrolle, rot umrandet für einen fehlenden Turnus. Der nächste Lauf steht im Tooltip;
  - bei Systemen Liste und Konto-Ressource;
  - bei Rollen die Zahl der Zuweisungen.
- **Lücken:** Die Zeile hat eine rote Kante. Die fehlende Angabe ist ein roter, gestrichelter Platzhalter an ihrer
  Stelle, der Grund steht im Tooltip.
- **Keine Kontrolle:** Die Zeile ist blass, bleibt aber wählbar.
- **Filterleiste:** Lücken, Keine Kontrolle und „Prüft“: je Prüferrolle die Zahl ihrer aktiven Gegenstände.
  - Ein Klick filtert.
  - Das Überfahren einer Prüferrolle (in der Leiste oder in einer Zeile) hebt alle Zeilen dieser Prüferrolle hervor;
    der Rest tritt zurück.
- **Bearbeiten:**
  - Ein Klick auf Prüferrolle oder Takt öffnet ein Auswahlmenü direkt an der Zelle und speichert sofort.
  - Mehrere Zeilen: Der Zustandspunkt wird beim Überfahren zum Kästchen, im Gruppenkopf wählt das Kästchen die ganze
    Gruppe. Eine schwebende Leiste unten setzt Prüferrolle, Takt und bei Systemen den Listenlieferanten. Leere Felder
    heißen „unverändert“.
  - Jede Übernahme ist ein `PUT /config`. Eine gesammelte Speichern-Ebene gibt es nicht, wie überall im
    Kontrollsystem (U8).
  - Bei Fehlern wird nichts gespeichert, und die Meldung nennt den ersten Gegenstand.
  - Eine Rolle steht nicht in ihrer eigenen Auswahl der Prüferrollen.
- **Protokoll:**
  - neueste Änderung zuerst;
  - gleiche Änderungen derselben Speicherung sind ein Eintrag („16 Gegenstände“ mit Namen);
  - Rollen erscheinen mit dem Namen aus dem Protokoll (`old_label`/`new_label`), der Turnus mit Beschriftung.
- **Detailseiten** von Rolle und System zeigen Prüferrolle, Vertretung und Turnus nur lesend, mit Link in die
  Matrix (Integration).
- Code:
  - Daten und Regeln: `app/control_config_mock.py`;
  - Modell: `control_config_model.js`;
  - Seite: `control_config.js`, `control_config.html`, `control_config.css`.

## 6. Bitte bestätigen oder entscheiden (SD-API)

Beantwortet am 24.11.2026 (SD-API-Plan 0.2/0.3): A1, A2, A4, A6, A8 wie vorgeschlagen; A3 durch K7, A5 durch K2
(entfällt), A7 durch K1, A9 zurückgestellt bis zum Matrix-Mock (0.5), A10: 20–23 PT. Offen ist nur noch:

| # | Frage | Vorschlag SOFA |
|---|---|---|
| A11 | Matrix-Contract (3.7) nach dem Mock: `holders` als Liste, Felder `type`, `assignments`, `short_name`, `protection`, Zeilen-`gaps`, kein `last_run`, Protokoll mit `subject` | so übernehmen; die Spalten aus 0.5 bleiben, nur das Enum wächst (A12) |
| A12 | Turnus `MONTHLY` für Rollen und Systeme (Enum von `roles.control_interval` und `systems.control_interval`, Fälligkeit 5.1 und Vorschau `planned` monatlich zum Monatsersten) | ergänzen; additiv, keine Umbenennung |
| A13 | Zielbild der SOFA-Pfade: Übersicht `/iks`, Matrix `/iks/config`, Kontrollfenster `/iks/<run_id>`. Die Links in den Mails bauen darauf auf: Mitwirkung `<SOFA_URL>/iks/<run_id>?item=<item_id>` bzw. `/iks/<run_id>`, Eskalation `/iks` | Links so bauen; die API-Routen bleiben unter `/sofa/controls` |

Stand vor der Abstimmung:

| # | Frage | Vorschlag SOFA |
|---|---|---|
| A1 | `period_to` der Systemkontrolle (BR 6) | `period_to` = Erzeugung, `frozen_at` = Upload |
| A2 | `UNCOVERED`: Code oder `reason` als `finding_code` (BR 7) | `finding_code = UNCOVERED`, Grund in `reason` |
| A3 | `limit` bis 20 000 bzw. Route ohne Seitenbildung (BR 7) | `limit` bis 20 000 |
| A4 | `REQUESTED` und in der Liste; `REVOCATION_REQUESTED` bzw. `REVOKED` und nicht in der Liste (BR 12) | unauffällig bzw. keine Position |
| A5 | Notiz für neu angelegte Aufgaben (BR 10d) | optionales `comment` an den Anlage-Routen für Rollenvergabe, Rollenentzug, Abteilungswechsel, Offboarding und temporäre Rolle. Geht das nicht überall, schreibt SOFA die Notiz danach (Backlog-Zugriff prüfen) |
| A6 | Mails über `messaging`: drei Kontaktwege (1.6) und die Eskalation (3.8) | ja, eine gemeinsame Funktion |
| A7 | Drift beim Einfrieren (3.1): Lässt sich die Planung der Neubewertung ohne Sperren und für viele Rollen in einem Einfrieren mit fester Abfragezahl nutzen? | ja, `_load(lock=False)` plus `_plan` je Rolle; sonst bitte die Grenze nennen |
| A8 | Vertretung (3.6): `deputy_role_id` am Lauf, `alt_reviewer_role_id` entfällt. Passt das zu den geplanten Rechte- und Inbox-Abfragen? | ja; die Sichtbarkeit wird eine Vereinigung zweier Rollenmengen statt einer Sonderregel je Position |
| A9 | Konfiguration (3.7): eine Schreibroute für Rollen, Systeme, Prozess und Einstellungen, alles oder nichts, mit Protokolltabelle | ja |
| A10 | Aufwand: Das Konzept erweitert Plan 14 (12–15 PT) | bitte neu schätzen, vor allem 3.1, 3.7, 3.8, Mails, `bulk`, Siegelumfang |

## 7. Nicht in v1, bewusst

- Bestätigen nur für eine Gruppe (Team, Hauptrolle): „Alle gezeigten“ reicht. Jede Bestätigung trägt ihren
  Bearbeiter, Befunde und Auffälligkeiten sind ausgeschlossen, höchstens 200 je Abruf.
- Eigene Prozessliste im Druck der Rollenkontrolle: Die Prozesse stehen an ihrer Zuweisung. Im ZIP stehen sie als
  eigene Zeilen in `positionen.csv` (Art `PROCESS`, Verweis auf die Zuweisung).
- Bewertung aus dem Vorquartal am Übertrag (Prozesskontrolle).
- Mitwirkung für mehrere Positionen in einer Anfrage: Die Anfrage zur ganzen Kontrolle deckt das ab.
- Automatische Mails außer der Eskalation (1.7): keine Mail bei Erzeugung, keine Erinnerung vor der Fälligkeit.
- Liste aus einer Schnittstelle statt Upload (U15).
- Namentliche Hauptbearbeiter oder eigene Vertretungsrollen: Die Vertretung ergibt sich aus der Konfiguration (1.5).
- Turnus der Prozesskontrolle einstellbar: bleibt ein Quartal.

## 8. Nur SOFA (Integration, keine SD-API-Arbeit)

Damit nichts liegen bleibt, gilt diese Liste für die Integrationssession:

1. **Mock nachziehen** – erledigt am 24.11.2026:
   - Drift nach 3.1 mit K1 (`package_drift`, `drift_summary`; Leiste „Paket bei den Inhabern“, Details, Filter);
   - Katalog aus `run.catalog`, die Modelle halten nur noch Beschriftungen;
   - ein Paar ist eine Position (Kopfzahlen, Abschlussdialog);
   - P4, P5 (`422 too_long` mit `limit`), `503 mail_disabled`, `422 recipient_no_mailbox`;
   - Vertretung nach 3.6 (`DEPUTY`, `deputy_role`, `no_decider`, Zähler nach 1.7, `escalated_at`);
   - K4 (keine `person-mail`), K2 (Schnellzugriff ohne Notiz), K6 (nur `decisions/bulk`), K7 (`{"items": […]}`);
   - UX-Doku nachgezogen.
   Das Fortschrittssegment „Bei anderen“ bleibt für eigene Positionen, die andere entscheiden.
   Am 24.11.2026 auf die echten Werte aus SD-API-Plan 9.0 (B1) nachgezogen: Aufgabenstatus `COMPLETED`,
   Ereignisart `TRAINING_SCHEDULE` mit `event.label`, Paketänderung `REQUIREMENT_CHANGED` mit `old_requirement`,
   `requirement` und Bearbeitung `BOT`/`INTERNAL`/`EXTERNAL`/`EVENT` im Paket, Aufgaben „Ressource vergeben/entziehen“,
   Rollentypen `PRIMARY`/`SECONDARY`/`SKILL`/`TEMPLATE` (auch in der Matrix: Gruppe „Nebenrollen“).
2. **Matrix-Seite** – angebunden am 24.11.2026 (SD-API B2, Plan 9.0): `/iks/config` gegen `/api/controls/config`
   und `/config/logs` (neueste 200), Mock auf die B2-Codes und Protokollwerte als Text nachgezogen. Mit `?type=&q=`
   öffnet sie vorgefiltert (Link aus den Detailseiten).
3. **Proxy** `/api/controls/*` → `/sofa/controls/*` – für B1 steht er (24.11.2026, `app/routes/controls.py`, nur
   ausdrückliche Routen, Akteur aus der Sitzung, Fehler unverändert). Die Seiten `/iks` und `/iks/<run_id>` laufen ohne
   `?mock=` gegen die echte API, wo `controls_live()` gilt (Entwicklungsinstanz oder `CONTROLS_LIVE=1`,
   `app/controls_access.py`); in Prod bleibt `/iks` bis zur Freigabe beim IKS-Werkzeug. `/iks/config` folgt mit B2. Dazu das ZIP im BFF aus `/evidence` und `/upload`, mit Spalte
   „Einordnung“ statt „Maßnahme“ bei der Prozesskontrolle.
   B3 (25.11.2026, Plan 9.0 Teil B3): `POST …/upload` als multipart (`file`, `list_date`, `replace` als Formularfeld),
   `GET …/upload` reicht Datei und `Content-Disposition` unverändert durch. Mock angeglichen: `uploaded_by` und
   `replaced[].by` als `{id, name}`, Listenseite mit `null`-Namen und `name` bei der Spalte `Name`, Konten ohne Kennung
   (`account-unset:`), archivierte Kennung ohne Aufgabe, Stichtag von `REVOCATION_PENDING` gegen den Upload, Laufbeleg
   mit `rows`, `matched`, `findings`, `list_date`, `frozen_at`.
   B4 (25.11.2026, Plan 9.0 Teil B4): Bewertung, Bulk, Auffälligkeit, Abschluss, `/evidence` und Aufgabenverlauf
   durchgereicht. Das ZIP (`/api/controls/runs/{id}/evidence.zip`) baut `app/controls_evidence.py` aus `/evidence` und
   `/upload`, für Mock und Echtbetrieb gleich (Spalten Stand, Zuordnung, Auffälligkeit; „Einordnung“ in der
   Prozesskontrolle; vorgeprüfte Positionen als `CONFIRMED_BY_COMPLETION`). `match_item_id` steht an der Position, nicht
   in `decision`. „Auffälligkeit erfassen“ hängt an `actions.can_decide` des Laufs (P/V, `OPEN`), weil `can_decide` der
   Position bei unauffälligen System- und Prozesspositionen `false` ist; in der Rollenkontrolle weiter an der Position.
   `integrity.verified` holt das Kontrollfenster beim Öffnen des Abschlusses aus `/evidence`. `completed.by` ist
   `{id, name}`.
   B5 (25.11.2026, Plan 9.0 Teil B5): `assist` und `task-reminder` durchgereicht; Mock auf Prüfreihenfolge, `too_long`
   mit `field`/`limit`, Aufgabenwahl (`task_required`, `task_not_found`, `task_not_open`) und `recipients`. Erinnern
   wird nur angeboten, wenn die Aufgabe live offen ist (`OPEN`, `IN_PROGRESS`, `BLOCKED`) und Bearbeiter oder Backlog
   hat (`ControlRunModel.reminderOption`, für alle drei Kontrollarten). In Dev ist der Versand aus
   (`503 mail_disabled`). Übersicht `/iks`, Matrix `/iks/config`, Kontrollfenster `/iks/{run_id}` (Mock schon dort;
   ohne `?mock=` führt `/iks` bis zur Ablösung weiter zum IKS-Werkzeug `/reports/iks`). **Einstieg** ist kein
   eigener Hauptmenüpunkt, sondern Admin › Kontrollsystem (Nutzer 24.11.2026, im Mock umgesetzt). **Sichtbarkeit**
   des Eintrags über `control_reviewer` bzw. `SOFA-PAGE-CTRL`; das Admin-Menü erscheint dafür auch ohne die übrigen
   Admin-Seitenrechte. Den Zähler aus `/sofa/me` am Admin-Menü und am Eintrag zeigen (`data-controls-count-badge`,
   Badge-Muster der Aufgaben). Stand 24.11.2026: `control_reviewer` kommt aus `permissions` von `/users/me`; die
   Zähler `task_count` und `control_count` (B4) nur aus dem Poll `/api/session/authz` → `/sofa/me`
   (Sitzungs-Contract 4.2). Die Seite holt ihn beim Aufbau sofort, wenn der gemerkte Stand älter als eine Minute ist.
   Den Kachelstand (offen, in Bearbeitung, erledigt) leitet SOFA aus `status`, `started_at` und `progress` ab;
   `board_stage` liefert die API nicht mehr.
   Die Mock-Weiche entfernen; `pages.py` importiert den Mock dann nicht mehr.
5. **Kennungskorrektur** in der Reihenfolge P10 – erledigt am 25.11.2026: Beim Zuordnen mit „Kennung in SOFA ändern“
   ruft das Kontrollfenster zuerst `POST /api/users/{id}/resources/{acc}/account-identifier` (Listenkennung,
   Kommentar der Bewertung, `expected_account_identifier` = bisherige SOFA-Kennung bzw. `null`) und speichert
   `IDENT_SOFA` erst nach Erfolg.
6. **Zeitleiste vereinheitlichen** – erledigt am 24.11.2026: Die Grundform ist `.ui-timeline` in `ui.css`, mit Tag,
   Eintrag, Kopf, Notizblase und Fehlertext. Das Aufgabenmodal ergänzt neue Einträge und den Mailinhalt, das
   Kontrollfenster (`.ctr-tl`) die Marken Frist und Stichtag, verspätete und spätere Einträge sowie die Mailzeile.
   Maßstab war das Aufgabenmodal. `.ctr-timeline` (Verlauf in den Details) hat ein eigenes Layout mit Datum links und
   bleibt.
7. **Kacheln** „Offen“ und „In Bearbeitung“ – überarbeitet am 26.11.2026 (U5): Kennzahlen „offen“ und „Befunde“, Leiste
   mit gesperrtem Anteil, Prüferrolle nur bei fremder Rolle. `progress.findings_open` gibt es im Contract nicht
   (Plan 9.0 B1); Chip „Befunde offen“ und Panelzeile lasen es und blieben live leer, jetzt `findings`.
8. **Deep Links** – erledigt am 24.11.2026: Userverwaltung `/users?user_id=&action=&role_id=` (Panel, dann Dialog
   mit vorgewählter Rolle; `note` entfällt nach K2, `role` ist dort schon der Listenfilter) und Aufgabenseite
   `/tasks?task=` (Aufgabenmodal). Gebaut und gelesen über `SofaContract` (`userLink`, `parseUserLink`, `taskLink`,
   `parseTaskLink`), Details in [control-system.md](control-system.md) U13.
9. **Detailseiten** von Rolle und System – erledigt am 24.11.2026: Angabe „Kontrolle“ (Turnus · prüft · Vertretung,
   beim System dazu „Benutzerliste“) aus `GET /access/roles|systems/{id}`; der Turnus verlinkt mit `SOFA-PAGE-CTRL`
   in die Matrix (`DetailShared.controlFacts`).
10. **Archiv** der alten IKS-Berichte – gebaut am 26.11.2026 (SD-API Plan 9.0, Nachtrag zu E1, ad4f3b4): eigene Seite
    `/iks/archiv` (Knopf „Archiv“ in der Übersicht, `SOFA-PAGE-CTRL`, nur wo `controls_live()` gilt, nicht im Mock),
    Liste über `/api/controls/archive` (je 200, „Weitere laden“), Exporte HTML/CSV/JSON über
    `/api/controls/archive/{id}/exports/{format}`. Braucht die SD-API mit dem Listing (nach v3.6.4).
11. **Ablösung des Provisoriums** nach dem Inventar in [control-system.md](control-system.md). Der tote Code
    (`iks.html`, `iks.js`, `/api/processes/iks`) ist am 24.11.2026 entfernt.
