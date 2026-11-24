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

Drei Arten von Mails löst der Bearbeiter selbst aus, jeweils mit festem Textblock vorne und optional eigenem Text:

- **Mitwirkung:** an genau eine Person, zur Position oder zur ganzen Kontrolle. Zur Auswahl stehen alle Inhaber
  von P und V außer dem Absender. Die Position trägt danach `assist`.
- **Erinnerung:** an Bearbeiter oder Backlog einer offenen Aufgabe der Position. Der Text steht zugleich als Notiz
  in der Aufgabe, im Namen des Prüfers.
- **Person bzw. Auslöser anschreiben:** nur an aktive Personen, nie an sich selbst.

Bitte über das bestehende `messaging`-Modul, mit einer gemeinsamen Funktion für alle drei Routen und die
Eskalation (1.7).

### 1.7 Benachrichtigung und Eskalation

- **Zähler** am Menüpunkt „Kontrollen“ über `GET /sofa/me` (`control_count`):
  - als P die Läufe, in denen die Person jetzt handeln kann (entscheidbare Pflichtpositionen oder ausstehender
    Upload);
  - als V, die nicht zugleich P ist, nur überfällige, nicht abgeschlossene Läufe.
- **Eskalationsmail:** Ist ein Lauf überfällig (`due_at` vorbei, nicht abgeschlossen), geht **einmal** eine Mail an
  alle Inhaber von V.
  - Gesammelt je Person und Tag: „n Kontrollen überfällig“ mit Links.
  - Ohne V gibt es keine Mail. P sieht die Überfälligkeit am Zähler und an der Kachel.
- Weitere automatische Mails gibt es in v1 nicht, also keine Mail bei Erzeugung und keine Erinnerung vor der
  Fälligkeit. Sonst bekäme z. B. die Akademieleitung zum Quartalsbeginn 16 Mails auf einmal.

### 1.8 Konfiguration

- Je **Rolle** und je **System**: Prüferrolle und Turnus (`QUARTERLY`, `SEMIANNUAL`, `ANNUAL`, `NONE`), bei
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
  | `action` | `GRANT` (Ressource fehlt), `REVOKE` (entfernte Ressource noch da) |
  | `state` | `OPEN` (Aufgabe offen, Nachzug läuft), `SKIPPED` (Neubewertung würde überspringen, `skip_reason` wie dort), `MISSING` (sonst) |
  | `task` | offene Aufgabe zur Ressource mit `current` wie 13.1, sonst `null` |

- Der Befund `PACKAGE_NOT_APPLIED` steht an einer Zuweisung, sobald ein Eintrag `MISSING` ist und kein anderer
  Befund vorliegt. Der Katalog bleibt `REEVALUATE`, `APPLIED_SINCE` (Status fest `RESOLVED`) und `OTHER`, ohne
  `CONFIRMED`.
- Am `CONTENT` steht `drift_summary` je Ressource statt `changes[].reevaluation`:
  `[{"resource": {…}, "action": "GRANT", "missing": 2, "open": 1, "skipped": 1}]`. Die Liste `changes[]`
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
| P1 | Rechte bei `decisions/bulk` und `bulk-confirm` | je Position wie `PUT …/decision` (P oder V, nicht betroffen); Ergebnis je ID |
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

- `roles.control_interval enum('QUARTERLY','SEMIANNUAL','ANNUAL','NONE') NULL` kommt neu dazu, wie bei `systems`.
  Damit entfällt `control_settings.role_control_interval`.
- Neue Tabelle `control_config_logs`: `log_id`, `at`, `by_user_id`, `subject_key` (`role:<id>`, `system:<id>`,
  `process`, `settings`), `field`, `old_value`, `new_value`.
  - Grund: Wer was prüft, ist IKS-relevant. Rollenstammdaten werden heute nicht protokolliert (B10).

**Fälligkeit (Plan 5.1):**

- Rolle: `status = ACTIVE`, `control_role_id` gesetzt, `control_interval` ≠ `NONE`.
- `NULL` beim Turnus ist eine Lücke (`role_without_interval`).
- Im Contract-Release erzwingt die API für aktive Rollen einen gesetzten Turnus (`NONE` ist erlaubt) statt einer
  Prüferrolle.

**Routen:**

- `GET /sofa/controls/config` (`SOFA-PAGE-CTRL`) liefert je Reiter Zeilen:

  ```json
  {"roles": [{"id": 14, "name": "Skill Beschwerde", "type": "SKILL", "status": "ACTIVE",
              "control_role": {"id": 5, "name": "Akademieleitung", "holders": 1},
              "deputy_role": {"id": 3, "name": "Führungskraft", "holders": 3},
              "control_interval": "QUARTERLY", "last_run": {"run_id": 42, "period_to": "…", "status": "OPEN"},
              "next_run": "2027-01-01", "gaps": []}],
   "systems": [{"…": "wie roles", "control_list_source": "IT-Betrieb",
                "account_resource": {"id": 5401, "technical_identifier": "MAIL-ACC"}}],
   "process": {"control_role": {"…"}, "deputy_role": {"…"}, "next_run": "…", "gaps": []},
   "settings": {"completion_days": 30, "active_from": "2026-12-01"},
   "gaps": [{"code": "role_without_control_role", "subject_key": "role:28"}]}
  ```

- `PUT /sofa/controls/config` (`SOFA-FN-CTRL-ADMIN`) setzt viele Einträge auf einmal:

  ```json
  {"entries": [{"subject_key": "role:14", "control_role_id": 5, "control_interval": "QUARTERLY"},
               {"subject_key": "system:101", "control_list_source": "IT-Betrieb"},
               {"subject_key": "settings", "completion_days": 30}]}
  ```

  - Es werden nur die genannten Felder geändert.
  - Die Validierung folgt Plan 4.1: Die Prüferrolle ist aktiv und nicht die Rolle selbst; inhaberlose Rollen sind
    erlaubt und erscheinen als Lücke.
  - **Alles oder nichts:** Bei Fehlern wird nichts geschrieben, Antwort `422 config_invalid` mit
    `errors: [{subject_key, field, code, message}]`.
  - Höchstens 500 Einträge.
  - Antwort: der neue Stand wie bei `GET`.
- `GET /sofa/controls/config/logs?subject_key=&offset=&limit=` (`SOFA-PAGE-CTRL`) liefert das Änderungsprotokoll.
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
  auf `/controls`.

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
| `GET /runs/{id}/items` (alle auf einmal, bis 20 000) | P/V, CTRL | BR 7, 13, 14 |
| `GET /runs/{id}/items/{i}/tasks/{t}/logs` | P/V, CTRL | BR 13.6, P7 |
| `GET /runs/{id}/evidence`, `GET /runs/{id}/upload` | P/V, CTRL, auch abgeschlossen | BR 11 |
| `PUT`/`DELETE /runs/{id}/items/{i}/decision` | P/V | BR 8, 14.4 |
| `POST /runs/{id}/decisions/bulk` | P/V (je Position) | BR 13.4, P1 |
| `POST /runs/{id}/decisions/bulk-confirm` | P/V (je Position); nur Rolle | BR 14.6, P1 |
| `PUT`/`DELETE /runs/{id}/items/{i}/flag` | P/V | BR 10c, 14.4 |
| `POST /runs/{id}/assist` | P/V | BR 10, 3.6 |
| `POST /runs/{id}/items/{i}/task-reminder` (`task_id`) | P/V | BR 10a, 13.7, P5 |
| `POST /runs/{id}/items/{i}/person-mail` (`target`) | P/V | BR 10b, 13.7 |
| `POST /runs/{id}/upload`, `GET …/upload` | P/V; nur System | BR 9 |
| `POST /runs/{id}/complete` | P/V | BR 11 |
| `POST /runs` | ADMIN | BR 6 |
| `GET /config`, `GET /config/logs` | CTRL | 3.7 |
| `PUT /config` | ADMIN | 3.7 |
| `GET /sofa/iks/reports` (Archiv) | CTRL | Plan 9.7 |
| `GET /sofa/me`: `control_reviewer`, `control_count` | jeder | BR 5, 1.7 |
| Rollen- und Systemdetail lesend: `control_role`, `control_interval`, `deputy_role`, `control_list_source`, `account_resource` | wie das Detail | Plan 9.8, 3.7 |
| ~~`GET /inbox`~~, ~~`PUT /settings`~~, Kontrollfelder in Rollen-/Systempflege | entfällt | BR 1, 3.7 |

`control_count` wird bei jedem Seitenaufruf gelesen. Bitte als eine gruppierte Abfrage über die offenen Läufe der
Person, nicht je Lauf (Plan 14, Abfragezahl).

## 5. IKS-Konfiguration (Matrix-Seite, SOFA)

SOFA mockt die Seite vor der Umsetzung. Der Contract steht in 3.7; ändert der Mock etwas daran, kommt es in diese
Datei.

- **Seite** `/controls/config`, erreichbar aus der Kontrollseite. Lesend mit `SOFA-PAGE-CTRL`, bearbeitbar mit
  `SOFA-FN-CTRL-ADMIN`.
- **Reiter:**
  - Rollen: alle aktiven Rollen, inaktive über einen Filter.
  - Systeme.
  - Prozess: eine Zeile.
  - Einstellungen: Frist, aktiv ab.
  - Protokoll.
- **Je Zeile:**
  - der Gegenstand (Name, Typ);
  - Prüferrolle (Auswahl) mit Zahl der Inhaber;
  - Vertretung (abgeleitet, nur lesend) mit Zahl der Inhaber;
  - Turnus (Auswahl, auch „keine Kontrolle“);
  - bei Systemen Listenlieferant und Konto-Ressource;
  - letzter Lauf, nächster Lauf, Lücken als Chips.
- **Mehrfachauswahl** wie in den Tabellenseiten: Zeilen wählen, dann in der Leiste „Prüferrolle setzen“ bzw.
  „Turnus setzen“. Beispiel: 16 Skill-Rollen in einem Schritt auf Akademieleitung und Quartal.
- **Schnellfilter:** Lücken, ohne Inhaber, keine Kontrolle, je Prüferrolle.
- **Speichern** sammelt die Änderungen und schickt sie als ein `PUT /config`. Fehler stehen an der Zeile.
- **Detailseiten** von Rolle und System zeigen Prüferrolle, Vertretung und Turnus nur lesend, mit Link in die
  Matrix.

## 6. Bitte bestätigen oder entscheiden (SD-API)

Diese Punkte aus der Backend-Request-Datei sind noch ohne Antwort. Zu jedem steht der Vorschlag von SOFA:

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

1. **Mock nachziehen auf dieses Konzept:**
   - `package_drift` und `drift_summary` statt `package_rollout` (Modell, Leiste, Details, Filter „Paket“);
   - Katalog aus `run.catalog` statt `CATALOG`/`CONFIRMS`/`fixed` in den drei Modellen;
   - Paar = eine Position in `summary()` (Abschlussdialog) und in den Kopfzahlen des Mocks;
   - P4 (Auffälligkeiten beim Ersetzen mitzählen) und P5 (`limit` aus `422`);
   - Vertretung nach 3.6:
     - `my_capacity` `DEPUTY`, `deputy_role` am Lauf;
     - `alt_reviewer_role` je Position, `alt_open`, Chip „Wartet auf Vertretung“, Filter „Vertretung“ und
       Fortschrittssegment „Bei anderen“ entfallen;
     - gesperrt sind nur noch eigene Positionen;
     - Mitwirkung an alle Inhaber von P und V;
     - Zähler nach 1.7;
     - Chip „Vertretung“ und `escalated_at` im Panel.
   - UX-Doku nachziehen: U1, U4, U5 (Chips), U9, U18, U34.
2. **Matrix-Seite** `/controls/config` als Mock nach Abschnitt 5, vor der Umsetzung.
3. **Proxy** `/api/controls/*` → `/sofa/controls/*`. Dazu das ZIP im BFF aus `/evidence` und `/upload`, mit Spalte
   „Einordnung“ statt „Maßnahme“ bei der Prozesskontrolle.
4. **Sichtbarkeit** von `/controls` und `/controls/{id}` über `control_reviewer` bzw. `SOFA-PAGE-CTRL`. Den
   Menüzähler aus `/sofa/me` mit dem bestehenden Badge-Muster der Aufgaben (`data-…-count-badge`) aktualisieren.
   Die Mock-Weiche entfernen; `pages.py` importiert den Mock dann nicht mehr.
5. **Kennungskorrektur** in der Reihenfolge P10.
6. **Zeitleiste vereinheitlichen:** `control_run.css` hat zwei eigene Zeitleisten (`.ctr-timeline`, `.ctr-tl-*`).
   Die zweite ist eine Kopie von `.tb-timeline` aus `tasks_board.css`. Gemeinsame Teile kommen nach `ui.css`; das
   Kontrollfenster ergänzt nur die Marken für Frist und Stichtag.
7. **Kacheln** „Offen“ und „In Bearbeitung“ überarbeiten (U5). Alle Felder liegen schon im Kopf.
8. **Deep Links** der Userverwaltung (`?user=&action=&note=`) und der Aufgabenseite (`?task=`) für Schnellzugriffe
   und Aufgaben-Links.
9. **Detailseiten** von Rolle und System: Kontrollfelder lesend mit Link in die Matrix (3.7).
10. **Archiv** der alten IKS-Berichte als Liste auf der Kontrollseite (`GET /sofa/iks/reports`, Exporte wie
    bisher).
11. **Ablösung des Provisoriums** nach dem Inventar in [control-system.md](control-system.md). Der heute schon tote
    Code (`iks.html`, `iks.js`, `/api/processes/iks`) kann vorab weg.
