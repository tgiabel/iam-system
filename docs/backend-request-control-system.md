# Anfrage an die SD-API: Kontrollsystem, Änderungen am Contract

Stand 23.11.2026, Etappe 1 (Übersicht und Detailpanel) und Etappe 3 für die Systemkontrolle (Abschnitte 7–12),
die Prozesskontrolle (Abschnitt 13) und die Rollenkontrolle (Abschnitt 14). Bezug ist `docs/control-system-plan.md` der SD-API,
Abschnitt 9. Die UX dazu steht in [control-system.md](control-system.md). Der Mock
`app/control_system_mock.py` liefert schon die hier beschriebene Form. Die Etappen 2 bis 4 (Konfiguration,
Kontrollfenster, Pflege) ergänzen diese Datei.

E1–E9 bleiben unverändert. Die Änderungen betreffen Routen, Felder und Rechte.

**Ab 23.11.2026 maßgeblich:** [control-system-final.md](control-system-final.md) (finales Konzept nach der Review).
Wo es abweicht, gilt es. Ersetzt sind dort:

- 14.7 durch 3.1: Drift beim Einfrieren statt `package_rollout`.
- Die Ersatzrolle (`alt_reviewer_role`, `alt_open`, 14.5) durch 3.6: Vertretung je Lauf mit vollen Rechten.
- Die Pflege der Kontrollfelder in der Rollen- und Systempflege durch 3.7: Matrix mit `PUT /config`.

## Änderungsprotokoll

Für die SD-API-Session: Was je Runde dazukam. Maßgeblich ist der Text der Abschnitte; der Mock
(`app/control_system_mock.py`, `app/control_process_mock.py`, `app/control_role_mock.py`) liefert die beschriebene Form schon und dient als
Beispiel für Payloads und Fehlercodes.

| Datum | Abschnitte | Inhalt |
|---|---|---|
| 18.11.2026 | 1–6 | Liste statt Inbox, `planned`, Kopf- und Detailfelder, `/sofa/me`, Klärungen |
| 19.–20.11.2026 | 7–12 | Systemkontrolle: Positionen `ACCOUNT`/`UNCOVERED`, Katalog und Zuordnung, Upload, Mitwirkung, Erinnerung, Person anschreiben, Auffälligkeit, Notiz für neue Aufgaben, Abschluss |
| 23.11.2026 | 13 | Prozesskontrolle (unten), dazu zwei Erweiterungen bestehender Routen (13.7) |
| 23.11.2026 | 14 | Rollenkontrolle: Prozesse ohne Pflicht, entzogene Zuweisungen als Beleg, Payloads, Katalog, E2-Regeln, `bulk-confirm` |

**Neu am 23.11.2026, Rollenkontrolle (Abschnitt 14):**

- **14.1 Prozesse sind Beleg, keine Pflicht.** `PROCESS` mit `decision_required = false`, Verweis `assignment_key`.
  `SELF_INITIATED` hängt an der Zuweisung. Weicht von 6.1 ab.
- **14.2 Im Zeitraum entzogene Zuweisungen** (`REVOKED`) als `ASSIGNMENT` ohne Pflicht, Feld `change`.
- **14.3 Payloads** `CONTENT`, `ASSIGNMENT`, `PROCESS` und Laufbeleg `evidence`.
- **14.4 Katalog** mit Hauptrollen-Regel, `CONFIRMED` bei unauffälligen Positionen ohne Kommentar.
- **14.5 E2 je Position:** `can_decide`, `self_affected`, `alt_reviewer_role`; Betroffene inkl. Auslöser der Prozesse.
- **14.6 `bulk-confirm`** wie 9.4, mit Fehlercodes je Position.
- **14.7 Umsetzung von Paketänderungen:** `package_rollout` je Zuweisung, `reevaluation` je Änderung, neuer Befund
  `PACKAGE_NOT_APPLIED`; `decisions/bulk` (13.4) auch für die Rollenkontrolle.

**Neu am 23.11.2026, Prozesskontrolle:**

- **13.1 Payload `REVOCATION`:** `process` (mit `started_at`, `due`, `due_label`, `role`, `change`,
  `cancellation`), `person`, `tasks[]` (mit `late_days`, `overdue_days`, `backlog`, `assignee`, `handling`,
  `manual_completion`, `manual_note`, `current`), `carried_over`. Laufbeleg `evidence` mit `processes`, `tasks`,
  `by_type`, `frozen_at`.
- **13.2 Befundregel geändert:** `CANCELLED` nur bei `kind = MANUAL`; `SUPERSEDED` ist ohne Befund (Verweis
  `superseded_by`). Das weicht von 6.2 des Plans ab.
- **13.3 Katalog:** `LATE`/`DUE_UNKNOWN` → `LATE_NOTICE`, `LATE_EXECUTION`; `OPEN_OVERDUE` → `DONE_SINCE`,
  `STILL_OPEN`, `REVOCATION_WITHDRAWN` (Status fest); `CANCELLED` → `CANCEL_UNJUSTIFIED`; `CONFIRMED` bei `LATE`,
  `DUE_UNKNOWN`, `CANCELLED`. In der Prozesskontrolle bedeutet `remedy_action` die **Einordnung** des Befunds,
  die Maßnahme steht im Kommentar.
- **13.4 Neue Route** `POST …/decisions/bulk`: gleiche Bewertung für mehrere Positionen mit demselben Befund.
- **13.5 Abschluss bestätigt vorgeprüfte Positionen** (ohne Befund, ohne Bewertung). `/evidence` und
  `seal_json` sollen das ausdrücklich tragen.
- **13.6 Neue Route** `GET …/items/{item_id}/tasks/{task_id}/logs`: `task_logs` einer Entzugsaufgabe für alle,
  die den Lauf sehen, Form wie `/sofa/tasks/{id}/logs`.
- **13.7 Erweiterungen:** `task-reminder` bekommt `task_id`, `person-mail` bekommt `target` (`person`|`initiator`).

## 1. Keine Karten auf der Aufgabenseite: Liste statt Inbox

SOFA zeigt Kontrollen auf einer eigenen Seite „Kontrollen“ mit eigenem Menüpunkt, nicht als Kartenart auf der
Aufgabenseite (UX U1). Prüfer brauchen damit kein `SOFA-PAGE-TODO`, Befund B3 entfällt in dieser Form.

- **`GET /sofa/controls/inbox` entfällt**, ebenso `completed_since`.
- **`GET /sofa/controls/runs`** wird die einzige Liste. Die Sichtbarkeit prüft der Server, die Route braucht kein
  Seitenrecht:

  | Wer | Sieht |
  |---|---|
  | Inhaber der Prüferrolle (effektiv, E1) | alle Läufe dieser Rolle, alle Zeiträume, auch abgeschlossene |
  | Inhaber der Ersatzrolle (E2) | den Lauf, solange eine Position für ihn offen ist, und danach, wenn er dort bewertet hat |
  | `SOFA-PAGE-CTRL` | alle Läufe, fremde mit `my_capacity: null` |

- Grund: Prüfer sehen ihre abgeschlossenen Läufe als Nachweis, also mehr als eine Inbox.
- Die Filterparameter aus 9.7 (`type`, `status`, `subject`) braucht SOFA nicht; die Seite filtert im Client.
- Zeitraum: `from`/`to` auf `created_at`. SOFA lädt standardmäßig die letzten 12 Monate.
- `board_stage` bleibt im Kopf (`open`/`progress`/`done`), damit SOFA keine eigene Regel pflegt.

## 2. Vorschau bevorstehender Läufe (`planned`)

Die Seite zeigt den nächsten Stapel, bevor er erzeugt wird (UX U3). Der manuelle Auslöser sitzt an diesen
Einträgen (UX U10).

`GET /sofa/controls/runs` liefert zusätzlich `planned` bis `planned_until` (Standard: heute + 12 Monate):

```json
{
  "items": [ … ],
  "planned": [
    {
      "control_type": "ROLE",
      "title": "Rollenkontrolle · Skill Beschwerde",
      "subject": {"kind": "role", "id": 14, "name": "Skill Beschwerde"},
      "reviewer_role": {"id": 5, "name": "Akademieleitung"},
      "my_capacity": "REVIEWER",
      "planned_at": "2027-01-01",
      "period": {"from": "2026-10-01T00:05:12+02:00", "to": "2027-01-01T00:00:00+01:00"}
    }
  ]
}
```

- Die Vorschau kommt aus derselben Fälligkeitslogik wie `process_due_controls` (5.1) und listet nur Gegenstände
  mit vollständiger Konfiguration. `period.to` ist die Periodengrenze; der echte Wert ist später der
  Einfrierzeitpunkt.
- Sichtbarkeit wie in Abschnitt 1. `my_capacity` ist `REVIEWER` oder `null`; eine Vertretung ist vorab nicht
  bekannt.
- Bei der Prozesskontrolle ist der Gegenstand `{"kind": "process", "id": null, "name": "Entzüge"}`. SOFA nutzt
  `subject.name` als Kacheltitel.

## 3. Kopf eines Laufs (Liste und Detail)

| Feld | Änderung | Grund |
|---|---|---|
| `my_capacity` | zusätzlich `null` | Einsicht über `SOFA-PAGE-CTRL` (gedämpfte Kachel, Aktion „Ansehen“) |
| `progress.findings` | neu: Positionen mit automatischem Befund gesamt | Kennzahl erledigter Läufe („3 Befunde · 1 Abweichung“) |
| `progress.deviations` | neu: als Abweichung bewertete Positionen | dito, Summen im Quartalskopf |
| `progress.alt_open` | neu: offene Positionen bei der Ersatzrolle | Chip „Wartet auf Vertretung“; der Prüfer sieht, dass er nicht abschließen kann |
| `trigger_kind` | neu im Kopf (Spalte existiert) | „manuell“ im Panel |
| `started_at` | neu: Zeitpunkt der ersten Bewertung | „Seit … in Bearbeitung“ |
| `contributors` | neu: `[{id, name, decisions, last_at}]`, alle Bearbeiter des Laufs | „von wem“ auf Kachel und Panel, Bearbeiterliste |
| `completed` | neu: `{at, by}` oder `null` | „Erledigt … von …“ ohne Detailabruf |
| `config_gap` | aus dem Detail auch in den Kopf, Form `{code}` oder `null`; Codes `control_role_without_holders`, `alt_role_without_holders` | Chip „Keine Prüfer“ auf der Kachel |
| `last_activity` | **entfällt** | aus `contributors` ableitbar |

- Bei `ALT_REVIEWER` gilt `progress` nur für die eigenen Positionen, wie in 9.2. `findings` und `deviations`
  bleiben dort 0.
- Das Feld `progress.self_blocked` bleibt in der Form von 9.2.

## 4. Detail `GET /sofa/controls/runs/{run_id}`

| Feld | Änderung | Grund |
|---|---|---|
| `reviewer_role.holders` | neu: `[{id, name}]`, effektive Inhaber | „Verantwortung einsehen“ im Panel |
| `alt_reviewer_role` | neu: `{id, name, holders, open}` oder `null` | Vertretung mit offenen Positionen. Ein Objekt reicht, die Ersatzrolle ist je Lauf eindeutig (`control_role(reviewer_role)`). `holders` ohne die Inhaber der Prüferrolle: Die Ersatzrolle greift nur, wenn alle betroffen sind, sonst stünde dort genau die gesperrte Person. |
| `actions.complete_blockers` | strukturiert statt Text: `[{code, count}]` | SOFA formuliert die Texte und verlinkt in Etappe 3 auf den passenden Positionsfilter |
| `completion_comment` | neu | Abschlussblock im Panel |
| `upload` | Form festlegen: `{filename, list_date, rows, matched, uploaded_at, uploaded_by}` oder `null` | Block „Benutzerliste“ |

Codes für `complete_blockers`:

| Code | Bedeutung |
|---|---|
| `awaiting_upload` | Benutzerliste fehlt |
| `items_open` | offene Pflichtpositionen gesamt (`count`) |
| `alt_open` | davon bei der Ersatzrolle (`count`) |
| `deviation_incomplete` | Abweichungen ohne Kommentar oder Maßnahme (`count`) |

- `items_open` ist eine Lauf-Kennzahl und hängt nicht davon ab, wer fragt.
- `evidence` braucht das Panel nicht. Es kommt in Etappe 3 (Kontrollfenster) zur Sprache.

## 5. Menüpunkt und Zähler über `/sofa/me`

SOFA zeigt „Kontrollen“ im Hauptmenü nur Berechtigten, mit Zähler wie bei „Aufgaben“. Dafür liefert
`GET /sofa/me` zwei neue Felder:

| Feld | Inhalt |
|---|---|
| `control_reviewer` | `true`, wenn die Person effektiv eine Rolle hält, die irgendwo `control_role_id` ist (Rollen, Systeme, Prozesskontrolle), oder eine offene Ersatzposition hat |
| `control_count` | nicht abgeschlossene Läufe, in denen die Person jetzt handeln kann: als Prüfer entscheidbare Pflichtpositionen (`required − decided − self_blocked − alt_open > 0`) oder `AWAITING_UPLOAD`; als Vertretung eigene offene Positionen |

Der Menüpunkt erscheint bei `control_reviewer` oder bei der wörtlichen Zeile `SOFA-PAGE-CTRL` (Menüs brauchen die
konkrete Ressourcenzeile).

## 6. Klärungen

- **`period.to` der Systemkontrolle:** Der Unique-Key braucht `period_to` schon bei der Erzeugung. Der Upload
  friert die Belege aber erst später ein (6.3).
  - Vorschlag: `period_to` = Erzeugung, `frozen_at` = Upload.
  - SOFA zeigt den Stand der Liste getrennt an (`upload.list_date`).
  - Bitte bestätigen oder korrigieren.
- **Manueller Auslöser:** `POST /sofa/controls/runs` bleibt wie in 9.7. Die Antwort ist der Kopf nach Abschnitt 3.
  SOFA nutzt den Auslöser nur aus einem `planned`-Eintrag (`subject.id`).
- **Seitenrecht:** `SOFA-PAGE-CTRL` gewährt die Gesamtsicht, nicht den Zugang zur Seite. Den hat jeder Prüfer
  über `control_reviewer`.

## 7. Positionen der Systemkontrolle (`ACCOUNT`, `UNCOVERED`)

9.3 legt das Payload nur für die Rollenkontrolle fest. Das Kontrollfenster zeigt Liste und SOFA als Diff (UX U11)
und braucht je Position beide Seiten. Vorschlag für `item_kind = ACCOUNT`:

```json
{
  "list": {"line": 14, "identifier": "greta.becker", "last_name": "Becker", "first_name": "Greta"},
  "sofa": {
    "identifier": "greta.ulrich",
    "status": "ACTIVE",
    "archived": false,
    "person": {"id": 811, "name": "Greta Ulrich", "first_name": "Greta", "last_name": "Ulrich",
               "pnr": "…", "is_active": true, "exit_date": null},
    "since": "2025-02-02",
    "revoked_at": null,
    "revocation_due": null,
    "task": {"id": 6120, "label": "Zugang entziehen", "status": "OPEN",
             "backlog": {"identifier": "OFFICE", "name": "Office-Team"}, "assignee": null,
             "due": "2026-09-27", "completed_at": null, "completed_by": null},
    "granted_by": {"id": 47013, "label": "Zugang einrichten", "status": "DONE",
                   "backlog": {"identifier": "IT", "name": "IT-Support"}, "assignee": null,
                   "due": null, "completed_at": "2025-07-09", "completed_by": {"id": 9009, "name": "…"}},
    "via_roles": [{"id": 1, "name": "Mitarbeiter"}]
  },
  "name_match": "EQUAL",
  "name_candidates": [{"id": 902, "name": "Nils Albrecht", "pnr": "…", "is_active": true}]
}
```

| Feld | Grund |
|---|---|
| `list` / `sofa` | je eine Seite des Diffs, `null` für die fehlende Seite. `line` ist die Zeile der Datei (Kopfzeile = 1), damit Prüfer und Fachbereich dieselbe Zeile finden |
| `sofa.status`, `archived`, `revoked_at`, `revocation_due`, `task` | Spalte „Zugang“ und die Fakten zum Befund (entzogen am, archivierte Kennung, Entzug fällig am, Aufgabe ↗) |
| `sofa.task` | laufende oder letzte Aufgabe am Konto (Entzug, Einrichtung, Offboarding). `status`, `backlog` und `assignee` entscheiden, ob SOFA die Aufgabe verlinkt oder eine Erinnerung anbietet (Abschnitt 10a, UX U20) |
| `sofa.granted_by` | die erledigte Aufgabe, die den Zugang eingerichtet hat; Gegenstück zur Listenzeile in den Details (UX U12). `null` bei Altbestand ohne Aufgabe |
| `sofa.via_roles` | welche Rolle den Zugang gewährt, damit der Prüfer „Zugang in SOFA entziehen“ einordnen kann |
| `person.is_active`, `exit_date` | „ausgetreten am“ bei entzogenen und ungedeckten Zugängen |
| `name_match` | `EQUAL`, `DIFFERENT` oder `null` (Liste ohne Namen). Ersetzt den freien „Hinweis im Payload“ aus 6.3. Vergleich nach `fold` (trim, casefold, ä→ae, ö→oe, ü→ue, ß→ss, Akzente weg); bei getrennten Spalten Vor- und Nachname einzeln, bei `Name` die Wortmenge |
| `name_candidates` | nur bei `NOT_IN_SOFA`: Personen in SOFA mit gleichem Namen und ohne aktives Konto im System („Person in SOFA: …“, Maßnahme „Zugang nachtragen“) |

`UNCOVERED`: `{"person": {...wie oben}, "resource": {"id", "name", "technical_identifier"}, "reason":
"no_role"|"expired"|"inactive_person", "since", "valid_until"}`, `finding_code = "UNCOVERED"`. Bitte bestätigen, ob
der Code so heißt oder ob `reason` als `finding_code` kommt.

Laufbeleg im Detail (`evidence`), soweit das Fenster ihn zeigt:
`{"account_resource": {"id", "technical_identifier"}, "list_source": "IT-Betrieb", "sofa_accounts": 69}`.
`sofa_accounts` = eingefrorene Konten ohne `REVOKED`, `null` vor dem Upload.

Die Systemkontrolle lädt alle Positionen auf einmal, weil Sortierung und Filter beide Hälften gemeinsam betreffen.
Bitte `limit` bis 20 000 (Grenze des Uploads) zulassen oder eine Route ohne Seitenbildung anbieten.

## 8. Bewertung: Maßnahme, Beleg, Zuordnung

`PUT …/items/{item_id}/decision` bekommt drei optionale Felder; `decision` im Positions-Payload trägt sie zurück.

| Feld | Inhalt | Grund |
|---|---|---|
| `remedy_action` | Code aus dem Katalog der Befundklasse, Pflicht bei `DEVIATION` | Die Maßnahme steht strukturiert im Nachweis, mit der Seite des Fehlers (SOFA oder System). UX U13 |
| `remedy_ref` | Freitext, max. 60 Zeichen | Beleg: Prozess-ID in SOFA oder Ticketnummer beim Betreiber (E4) |
| `match_item_id` | ID einer offenen Gegenposition | Kennung zuordnen (UX U14) |

Katalog (Server prüft, `OTHER` immer erlaubt, `IDENT_*` nur mit `match_item_id`):

| `finding_code` | erlaubte `remedy_action` |
|---|---|
| `NOT_IN_SOFA` | `GRANT_IN_SOFA`, `DELETE_IN_SYSTEM` |
| `REVOKED_IN_SOFA` | `DELETE_IN_SYSTEM`, `REGRANT_IN_SOFA` |
| `REVOCATION_PENDING` | `DELETION_DONE`, `DELETION_PENDING`, `REVOCATION_WITHDRAWN` |
| `MISSING_IN_SYSTEM` | `REVOKE_IN_SOFA`, `CREATE_IN_SYSTEM` |
| `UNCOVERED` | `GRANT_ROLE`, `REVOKE_IN_SOFA` |
| mit `match_item_id` | `IDENT_SOFA`, `IDENT_SYSTEM` |

Positionen ohne Befund lassen sich nur bewerten, wenn vorher eine Auffälligkeit erfasst ist (Abschnitt 10c), sonst
`409 flag_required`. Dann ist nur `OTHER` erlaubt (keine Vorschläge, UX U22), `CONFIRMED` nicht.

Bei `REVOCATION_PENDING` ist die Löschung mit der Entzugsaufgabe schon beauftragt. Gefragt ist der Stand, und der
ergibt den Status: `DELETION_DONE` (System, `RESOLVED`), `DELETION_PENDING` (System, `INITIATED`),
`REVOCATION_WITHDRAWN` (SOFA, Entzug zurückgenommen, `RESOLVED`). Ein anderer Status gibt `422 remedy_status_invalid`.

`CONFIRMED` („kein Missstand“) ist bei Pflichtbefunden nur für `NOT_IN_SOFA` (Funktionskonto) und
`REVOKED_IN_SOFA` (im System gesperrt) erlaubt, sonst `422 confirm_not_allowed`. Bei den übrigen schweren Befunden
muss eine Maßnahme dokumentiert werden (UX U13). `REQUESTED_IN_SOFA` braucht keinen Katalog, die Position ist keine
Pflicht.

Die Seite (SOFA/System) leitet SOFA aus dem Code ab; eine eigene Spalte ist nicht nötig. Spalten an
`control_items`: `remedy_action varchar(30)`, `remedy_ref varchar(60)`, `match_item_id int NULL` (additiv, wie
`remedy_process_id` in 3.4 vorgesehen; `remedy_ref` ersetzt diesen Vorschlag). Alle drei gehören in `seal_json`.

Zuordnung:

- Nur zwischen `NOT_IN_SOFA` und `MISSING_IN_SYSTEM` desselben Laufs; die Gegenposition ist offen oder schon mit
  dieser zugeordnet. Sonst `422 match_invalid`.
- `decision = DEVIATION`. Beide Positionen bekommen dieselbe Bewertung und verweisen aufeinander.
- Eine neue Bewertung ohne `match_item_id` oder `DELETE` auf einer der beiden löst die Zuordnung, die Gegenposition
  verliert ihre Bewertung.
- Die eigentliche Kennungskorrektur ruft SOFA separat über
  `POST /users/{id}/resources/{rid}/account-identifier` auf (`SOFA-FN-EDITACC`, Kommentar als Begründung). Die
  Kontrolle selbst ändert keine Stammdaten.

Antwort von `PUT` und `DELETE …/decision`: `{"items": [geänderte Positionen], "run": Laufdetail}`. Bei einer
Zuordnung ändern sich zwei Positionen, und Kopf, Zähler und `complete_blockers` sollen ohne zweiten Abruf stimmen.

Neue Fehlercodes: `422 remedy_action_invalid`, `422 remedy_status_invalid`, `422 match_invalid`,
`422 decision_invalid` (Wert fehlt), `422 confirm_not_allowed`.

## 9. Upload: Schema und Antwort

- Kopfzeile: `Kennung` (Pflicht), dazu `Nachname` und `Vorname`; `Name` als kombinierte Spalte bleibt erlaubt. Status
  und Personalnummer bewusst nicht (UX U15).
- `warnings`: Objekte statt Text, `[{"code": "columns_ignored"|"no_names", "message": "…"}]`.
- `422 upload_invalid`: `errors` wie in 9.5 (`line` ist `null` bei Dateifehlern wie falschem Format), dazu
  `error_count`, falls die Liste gekürzt wird (SOFA zeigt bis zu 200).
- Stand der Liste fehlt oder liegt in der Zukunft: `422 list_date_invalid` (Code fehlt in 9.5).
- `409 decisions_exist` mit `count` (Zahl der Bewertungen, die verfallen); SOFA zeigt sie in der Warnung.
- Erfolg: wie 9.5, `run` ist das Laufdetail.

`upload` im Detail (ergänzt Abschnitt 4):
`{filename, list_date, rows, matched, uploaded_at, uploaded_by, sha256, replaced: [{at, by, filename, discarded}]}`.

- `sha256`: Der Nachweis nennt die Prüfsumme der Liste, auf die sich die Bewertungen beziehen.
- `replaced`: Ein Ersetzen verwirft Bewertungen. Ohne Spur ließe sich eine Abweichung durch erneuten Upload
  stillschweigend entfernen. Eine kleine Tabelle `control_run_uploads` oder ein JSON-Feld am Lauf reicht; das
  Original der ersetzten Liste muss nicht aufbewahrt werden. Gehört in `seal_json`.
- Positions-IDs nach einem Ersetzen sind neu, alte Links (Mitwirkung) führen ins Leere statt auf eine andere Position.

## 10. Mitwirkung anfragen

`POST /sofa/controls/runs/{run_id}/assist` mit `{"user_id": 9009, "item_id": 41 | null, "message": "…"}`:

- Erlaubt: Inhaber der Prüferrolle, Lauf nicht abgeschlossen (`409 run_completed`).
- Genau ein Empfänger: ein effektiver Inhaber der Prüferrolle außer dem Absender; bei Positionen mit
  `alt_reviewer_role` auch deren Inhaber. Sonst `422 recipient_invalid`.
- `item_id` gesetzt: Anfrage zu einer Position. Betreff „Mitwirkung an einer Position: <title>“, fester Text „<Name>
  bittet dich um Mitwirkung an einer Position der Kontrolle <display_id>.“, Link
  `<SOFA>/controls/<run_id>?item=<item_id>`. Die Position trägt danach `assist: [{to, by, at}]`; eine erneute
  Anfrage an dieselbe Person ersetzt den Eintrag.
- `item_id` null: Anfrage zur ganzen Kontrolle. Betreff „Mitwirkung: <title>“, fester Text „<Name> bittet dich um
  Mitwirkung an der Kontrolle <display_id>.“, Link `<SOFA>/controls/<run_id>`. Keine Position wird markiert.
- `message` optional, höchstens 1000 Zeichen (`422 too_long`), steht in der Mail unter dem festen Text. Der feste Text
  enthält keine Daten der Position.
- Antwort: `{"to": "<Name>", "items": [geänderte Positionen], "run": Laufdetail}`.
- Grund: E5 lässt alle Inhaber bewerten, aber niemand wird auf eine bestimmte Position aufmerksam gemacht. Eine Bitte
  per Mail mit Sprungmarke ist der leichteste Weg, ohne Zuweisung oder „Übernehmen“ einzuführen. Ein Empfänger je
  Anfrage, damit die Bitte persönlich bleibt.

## 10a. Erinnerung an eine Aufgabe

`POST /sofa/controls/runs/{run_id}/items/{item_id}/task-reminder` mit `{"message": "…"}` (optional):

- Erlaubt: Inhaber der Prüferrolle, Lauf nicht abgeschlossen. Die Aufgabe ist `sofa.task` der Position und nicht
  erledigt, sonst `409 task_not_open`. Das gilt unabhängig davon, ob der Prüfer den Backlog sieht.
- Empfänger bestimmt der Server: der Bearbeiter, wenn die Aufgabe übernommen ist, sonst alle Mitglieder ihres
  Backlogs.
- Mail: Betreff „Erinnerung: Aufgabe #<id>“, fester Text „Erinnerung aus Kontrolle <display_id>: bitte erledigen,
  fällig <Datum>.“, danach `message`, Link auf die Aufgabe.
- Derselbe Text (fester Text, Leerzeichen, `message`) wird als Notiz an die Aufgabe geschrieben, wie
  `POST /sofa/tasks/{id}/comments`, aber serverseitig im Namen des Prüfers: Der Prüfer hat oft keinen Zugriff auf
  den Backlog (`TaskScopeDenied`). Zusammen höchstens 255 Zeichen (`task_logs.comment`), sonst `422 too_long`.
- Antwort: `{"target": "assignee"|"backlog", "to": "<Name bzw. Backlog>", "task_id": 6120, "note": "<Notiztext>"}`.
- Grund: Prüfer sehen die Backlogs der Aufgaben oft nicht (z. B. IT prüft ein System, dessen Entzüge das Office-Team
  umsetzt). Die Kontrolle soll trotzdem nachfassen können, ohne Backlog-Rechte zu erweitern, und die Aufgabe soll
  die Nachfrage in ihrer Historie zeigen.

## 10b. Betroffene Person anschreiben

`POST /sofa/controls/runs/{run_id}/items/{item_id}/person-mail` mit `{"message": "…"}` (optional):

- Erlaubt: Inhaber der Prüferrolle, Lauf nicht abgeschlossen.
- Person: `sofa.person` bzw. `person` der Zuweisung, sonst der einzige Eintrag in `name_candidates`. Sie muss aktiv
  sein und darf nicht der Absender sein, sonst `409 person_unavailable`.
- Mail an die Person: Betreff „Rückfrage zu deinem Zugang: <System>“, fester Text „<Name> bittet um Rückmeldung zu
  deinem Konto <Kennung> in <System> (Kontrolle <display_id>).“, danach `message` (höchstens 1000 Zeichen),
  Antwort an den Absender.
- Antwort: `{"to": "<Name>"}`.
- Grund: Oft weiß nur die Person selbst, ob ein Konto noch gebraucht wird oder eine Kennung zu ihr gehört. Der feste
  Text enthält nur Daten der Person selbst.

## 10c. Auffälligkeit erfassen

`PUT /sofa/controls/runs/{run_id}/items/{item_id}/flag` mit `{"note": "…"}`, `DELETE` zum Zurücknehmen:

- Erlaubt: Inhaber der Prüferrolle, Lauf nicht abgeschlossen. Nur an Positionen ohne `finding_code` und ohne
  Bewertung, sonst `409 flag_not_allowed`. `note` Pflicht, höchstens 500 Zeichen (`422 note_required`,
  `422 too_long`).
- Die Position trägt danach `flag: {note, by: {id, name}, at}` und `decision_required = true`; sie zählt in
  `progress.required` und blockiert den Abschluss, bis sie bewertet ist. Bewertet wird nur mit `DEVIATION` und
  `remedy_action = OTHER` (Abschnitt 8).
- `DELETE`: entfernt `flag` und eine Bewertung der Position, `decision_required = false`. Ohne Auffälligkeit
  `409 flag_not_found`.
- `flag` gehört in `seal_json`. Spalten an `control_items`: `flag_note varchar(500) NULL`, `flag_by int NULL`,
  `flag_at timestamptz NULL`.
- Antwort wie bei `PUT …/decision`.
- Grund: Der Abgleich erkennt manche Probleme nicht (z. B. ein bekannter Austritt mit noch aktivem Konto). Weil das
  Problem keine Befundklasse hat, muss es zuerst beschrieben werden; erst dann ist eine Maßnahme sinnvoll.

## 10d. Notiz für neu angelegte Aufgaben

Kein neuer Endpunkt der Kontrolle. Legt der Prüfer aus der Kontrolle heraus eine Aufgabe an (Rollenvergabe oder
Rollenentzug in der Userverwaltung), gibt SOFA eine Notiz mit („Anlass: Kontrolle <display_id> (<System>), Position
<Kennung>.“ plus eigener Text, zusammen höchstens 255 Zeichen). Die Anlage-Routen nehmen heute keine Notiz an;
SOFA schreibt sie danach über `POST /sofa/tasks/{id}/comments`. Offen: ob der Anlegende dafür Zugriff auf den
Backlog der neuen Aufgabe hat, oder ob die Anlage-Routen ein optionales `comment` bekommen (vorzuziehen, eine
Anfrage statt zwei).

## 11. Abschluss

- `409 incomplete` mit `blockers` in der Form von `complete_blockers` (Abschnitt 4) statt Textliste.
- Antwort: Laufdetail (nicht nur der Kopf), damit SOFA die Lesefassung mit Siegel ohne zweiten Abruf zeigt.
- Archivierter Nachweis als ZIP: Den baut der SOFA-BFF selbst aus `GET …/runs/{run_id}/evidence` (versiegelte
  Gesamtfassung) und `GET …/runs/{run_id}/upload` (Originalliste). Dafür muss `/evidence` die Bewertungen samt
  Bearbeiter und `integrity` (`seal_digest`, `evidence_digest`, `verified`) liefern und `upload.sha256` im Detail
  stehen. Beide Abrufe auch für abgeschlossene Läufe mit `SOFA-PAGE-CTRL` (Einsicht). Kein eigener ZIP-Endpunkt nötig.

## 12. Klärungen zur Systemkontrolle

- **`REQUESTED` und in der Liste:** in 6.3 nicht geregelt. Vorschlag: unauffällig (`NULL`), das Konto ist angelegt
  und die Aufgabe noch offen. Der Mock macht es so.
- **`REVOCATION_REQUESTED` und nicht in der Liste:** ebenso offen. Vorschlag: keine Position, das Konto ist im System
  schon weg.
- **`REVOKED` und nicht in der Liste:** keine Position (sonst stünde jeder Ehemalige in jedem Lauf). Bitte bestätigen.
- **Zählweise:** `progress` und `deviations` zählen Positionen. Eine Zuordnung sind zwei entschiedene Positionen und
  zwei Abweichungen. SOFA zeigt die Zahlen so; falls der Nachweis „eine Abweichung“ zählen soll, bräuchte es eine
  eigene Kennzahl.

## 13. Prozesskontrolle

Das Kontrollfenster zeigt eine Zeile je Entzugsprozess mit Vorprüfung und Entzügen (UX U23–U28). Es lädt alle
Positionen auf einmal wie die Systemkontrolle (Abschnitt 7).

### 13.1 Payload einer Position (`item_kind = REVOCATION`)

6.2 nennt Prozesskopf, Person, Initiator und je Entzugsaufgabe Ressource, System, Frist, Abschluss, Bearbeiter und
Verspätung. Vorschlag für die Form:

```json
{
  "process": {
    "id": 5892, "type": "OFFBOARDING", "label": "Offboarding",
    "started_at": "2026-07-20T09:14:00+02:00", "initiator": {"id": 9006, "name": "…", "is_active": true},
    "status": "COMPLETED", "ended_at": "2026-08-12T13:33:00+02:00",
    "due": "2026-08-03", "due_label": "Austritt",
    "role": {"id": 27, "name": "Skill Rückruf"}, "change": {"from": "Team Nord", "to": "Team Süd"},
    "cancellation": {"kind": "MANUAL", "at": "…", "by": {"id": 9006, "name": "…"}, "reason": "…",
                     "superseded_by": {"id": 5910, "type": "OFFBOARDING", "label": "Offboarding"}}
  },
  "person": {"id": 7012, "name": "…", "pnr": "…", "is_active": false, "exit_date": "2026-08-03"},
  "tasks": [{
    "id": 70005, "label": "Zugang entziehen",
    "resource": {"id": 5401, "name": "Zugang", "system": "Planung"},
    "due": "2026-08-03", "due_source": "MILESTONE",
    "status": "DONE", "completed_at": "2026-08-12T13:33:00+02:00", "completed_by": {"id": 9008, "name": "…"},
    "late_days": 9, "overdue_days": 0,
    "backlog": {"identifier": "OFFICE", "name": "Office-Team"}, "assignee": null,
    "handling": "MANUAL", "manual_completion": false, "manual_note": null,
    "current": null
  }],
  "carried_over": false
}
```

| Feld | Grund |
|---|---|
| `process.started_at` | Vorprüfung „Angelegt n Tage vor/nach der Frist“. Ein Prozess, der nach der Frist angelegt wurde, erklärt eine Verspätung (Meldung statt Umsetzung) und begründet den Vorschlag „Spät gemeldet“ |
| `process.due`, `due_label` | Frist des Prozesses mit Bedeutung (Austritt, Entzug, Wechsel, Ablauf); `null` bei `DUE_UNKNOWN` |
| `process.role`, `change` | Kontext in der Zeile: welche Rolle entzogen wurde bzw. von wo nach wo gewechselt wurde |
| `process.cancellation` | `process_cancellations` mit `kind` (`MANUAL`, `SUPERSEDED`), Bearbeiter, Begründung, übernehmender Prozess |
| `tasks[].due_source` | `MILESTONE` bzw. `ACTIVE_AT` (Rückfall B12), `null` ohne Frist |
| `tasks[].late_days`, `overdue_days` | Verspätung erledigter bzw. Überfälligkeit zum Stichtag offener Entzüge in Tagen; die Kästchen und das Maß in der Zeile |
| `tasks[].backlog`, `assignee` | Link oder Erinnerung wie Abschnitt 10a |
| `tasks[].handling`, `manual_completion`, `manual_note` | „BOT“ bzw. „manuell“ mit Notiz (manueller BOT-Abschluss aus v1.7.6) |
| `tasks[].current` | Stand **beim Abruf** für zum Stichtag offene Entzüge: `{status, completed_at, completed_by}`, sonst `null`. Eingefroren bleibt der Stand zum Stichtag; der Prüfer muss aber wissen, ob der Entzug inzwischen erledigt ist (Vorschlag „Inzwischen erledigt“, keine Erinnerung mehr). Nicht Teil von `evidence_digest` |
| `carried_over` | Position kam über den Übertrag (offene Aufgabe mit Frist vor dem Zeitraum), Chip „Übertrag“ |

Eigenbetroffenheit wie 6.2 über `self_affected` (Person oder Initiator ist Inhaber der Prüferrolle).

Laufbeleg (`evidence`): `{"processes": 37, "tasks": 162, "by_type": {"Offboarding": 19, …}, "frozen_at": "…"}`.

### 13.2 Befund bei Ablösung

`CANCELLED` nur bei `kind = MANUAL`. Ein Prozess mit `kind = SUPERSEDED` (Rollenentzug durch Offboarding derselben
Person abgelöst) bekommt keinen Befund: Die Entzüge übernimmt das Offboarding, und das wird selbst geprüft. Der
Verweis steht in `cancellation.superseded_by`. Sonst stünde jeder solche Rollenentzug als Pflichtposition in der
Kontrolle, obwohl nichts zu entscheiden ist.

### 13.3 Katalog

Ergänzt die Tabelle aus Abschnitt 8. `OTHER` ist wie dort immer erlaubt. In der Prozesskontrolle trägt
`remedy_action` die **Einordnung des Befunds** (Ursache bzw. Stand). Die Maßnahme selbst steht im Kommentar, mit
`remedy_status` und `remedy_ref` (UX U26). Ein eigenes Feld braucht es dafür nicht: Je Befundklasse ist klar, was der
Code bedeutet, und der Nachweis beschriftet ihn als „Einordnung“.

| `finding_code` | erlaubte `remedy_action` | `CONFIRMED` |
|---|---|---|
| `LATE` | `LATE_NOTICE`, `LATE_EXECUTION` | ja (Zugang war vorher gesperrt) |
| `DUE_UNKNOWN` | `LATE_NOTICE`, `LATE_EXECUTION` | ja (Frist geprüft, eingehalten) |
| `OPEN_OVERDUE` | `DONE_SINCE` (`RESOLVED`), `STILL_OPEN` (weiter offen, `INITIATED`), `REVOCATION_WITHDRAWN` (`RESOLVED`) | nein |
| `CANCELLED` | `CANCEL_UNJUSTIFIED` (Abbruch unbegründet) | ja (Abbruch begründet) |

Bei `OPEN_OVERDUE` ist der Status wie bei `REVOCATION_PENDING` fest (`422 remedy_status_invalid`). Bei `LATE` ist
`RESOLVED` der Normalfall (der Zugang ist weg), `INITIATED` heißt: Eine Maßnahme gegen Wiederholung läuft.

### 13.4 Gemeinsam bewerten

`POST /sofa/controls/runs/{run_id}/decisions/bulk` mit den Feldern von `PUT …/decision` plus `item_ids`:

```json
{"item_ids": [12, 17, 23], "decision": "DEVIATION", "remedy_action": "LATE_EXECUTION",
 "remedy_status": "RESOLVED", "remedy_ref": null, "comment": "…"}
```

- Alle Positionen müssen denselben `finding_code` haben, sonst `422 mixed_findings`. Positionen ohne Befund sind
  ausgeschlossen. Für sie gibt es `bulk-confirm` (9.4), das die Prozesskontrolle nicht braucht (13.5).
- 1 bis 200 verschiedene IDs (`422 items_invalid`), `match_item_id` nicht erlaubt (`422 match_invalid`).
- Jede Position wird wie bei `PUT` geprüft und mit Bearbeiter gespeichert. Die Antwort meldet je ID das Ergebnis
  im Muster der Task-Bulk-Routen: `{"results": [{"item_id", "ok", "code", "message"}], "items": [geänderte], "run": Laufdetail}`.
- Grund: B9. Die erste Kontrolle hat viele gleichartige Verspätungen. Gemeinsam dokumentiert wird eine Abweichung
  oder ein Grund, bestätigt wird nichts blind (O5 bleibt gewahrt).

### 13.5 Vorgeprüfte Positionen

Positionen ohne Befund sind keine Pflicht (6.2) und werden nicht einzeln bestätigt. Mit dem Abschluss gelten sie als
bestätigt (Dialog 23.11.2026). `GET …/evidence` und `seal_json` sollen das ausdrücklich tragen, z. B. je Position
ohne Befund und ohne Bewertung `"confirmed_by_completion": true` oder am Lauf `prechecked_count`. Der Nachweis sagt
dann „n vorgeprüft, mit dem Abschluss durch <Name> am <Zeitpunkt> bestätigt“. Das Mock-ZIP schreibt dafür
`PRECHECKED` mit Abschließendem und Zeitpunkt in die CSV.

### 13.6 Verlauf einer Entzugsaufgabe

`GET /sofa/controls/runs/{run_id}/items/{item_id}/tasks/{task_id}/logs` liefert `task_logs` der Aufgabe in der Form von
`GET /sofa/tasks/{id}/logs` (`log_id`, `timestamp`, `task_id`, `action`, `user_id`, `user_name`, `details`,
`comment`), aufsteigend sortiert.

- Erlaubt für alle, die den Lauf sehen (Prüfer, Vertretung, `SOFA-PAGE-CTRL`), auch abgeschlossene Läufe.
- Die Aufgabe muss zu `payload.tasks` der Position gehören, sonst `404 task_not_found`.
- Grund: Prüfer sehen die Backlogs der Entzüge meist nicht (`/sofa/tasks/{id}/logs` ist über SOFA an den Backlog
  gebunden). Der Verlauf zeigt aber, wo eine Verspätung entstand, und erspart die Rückfrage beim Bearbeiter (UX U25).
- Live gelesen, nicht eingefroren: `task_logs` ist ein Protokoll, an das nur angehängt wird; SOFA markiert Einträge
  nach dem Einfrierzeitpunkt. Gehört deshalb nicht in `evidence_digest`.
- `MAIL_SENT` trägt in `details` Empfänger, Betreff und Text. SOFA zeigt Empfänger und Betreff. Falls das für
  Prüfer zu viel ist, reicht ein gekürztes `details` (ohne `body`).

### 13.7 Kontakt

- `POST …/items/{item_id}/task-reminder` bekommt `task_id`. Eine Prozessposition hat mehrere Entzugsaufgaben; Pflicht,
  wenn es mehr als eine gibt. Erlaubt sind nur offene Aufgaben der Position (`409 task_not_open`).
- `POST …/items/{item_id}/person-mail` bekommt `target`: `person` (Standard) oder `initiator`. Der Auslöser ist bei
  Verspätungen der richtige Ansprechpartner („Warum kam die Meldung erst nach dem Austritt?“). Fester Text: „<Name>
  bittet um Rückmeldung zum <Art> #<Prozess> (Kontrolle <display_id>).“ Regeln wie 10b (aktiv, nicht der Absender).

## 14. Rollenkontrolle

Das Kontrollfenster zeigt alle direkten Zuweisungen der Rolle in einer Tabelle, die Prozesse im Zeitraum als Karten
an ihrer Zeile und den Rolleninhalt in einer Leiste (UX U29–U36). Es lädt alle Positionen auf einmal (bis rund 140
Zuweisungen bei `Mitarbeiter`), wie die übrigen Kontrollen (Abschnitt 7).

### 14.1 Prozesse sind Beleg an der Zuweisung

6.1 macht jeden Prozess mit Wirkung auf R zur Pflichtposition. Vorschlag (Dialog 23.11.2026):

- `PROCESS` bleibt als Position (Beleg, `item_key = process:<id>`), aber mit `decision_required = false` und ohne
  `finding_code`. Bewertet wird die Zuweisung, auf die der Prozess gewirkt hat.
- `SELF_INITIATED` (Auslöser = betroffene Person) wird Befund der **Zuweisung**, deren aktuellen Status ein solcher
  Prozess im Zeitraum gesetzt hat (Vergabe, Aktivierung, Verlängerung). Ein selbst ausgelöster Entzug ist kein Befund.
- Grund: Die erste Kontrolle enthält die Migrations-Vergaben (B7: 899 Rollenvergaben in 6 Monaten). Mit Prozessen als
  Pflicht stünde fast jede Zuweisung doppelt in der Pflicht, ohne zusätzliche Aussage: Ob die Vergabe richtig war,
  beantwortet die Bestätigung der Zuweisung.
- `PUT …/decision` auf eine Position ohne Pflicht: `409 not_required`.

### 14.2 Entzogene Zuweisungen als Beleg

`user_roles` von R mit Status `REVOKED`, deren Entzug im Zeitraum liegt, kommen als `ASSIGNMENT` ohne Pflicht dazu
(`change = REMOVED`). Der Prüfer sieht Zugänge und Abgänge an derselben Stelle, und die Karten der Entzugsprozesse
haben eine Zeile, auf die sie zeigen. Ältere Entzüge kommen nicht vor.

### 14.3 Payloads

`CONTENT` (genau eine, Pflicht):

```json
{
  "role": {"id": 6, "name": "Verwaltungsleitung", "type": "PRIMARY", "type_label": "Hauptrolle",
           "parents": [{"id": 3, "name": "Führungskraft"}, {"id": 2, "name": "Backoffice"}, {"id": 1, "name": "Mitarbeiter"}]},
  "package": [{"id": 6123, "name": "Laufwerk Archiv", "system": "Verzeichnisdienst", "type": "GROUP",
               "provisioning": "BOT", "technical_identifier": "VZD-LAUFWERK-ARCHIV", "inherited_from": {"id": 2, "name": "Backoffice"}}],
  "changes": [{"at": "…", "action": "ADDED", "role": {"id": 2, "name": "Backoffice"},
               "resource": {"…": "wie package"}, "by": {"id": 9006, "name": "…"}}]
}
```

| Feld | Grund |
|---|---|
| `role.parents` | Elternkette, nächste zuerst: „erbt von …“ im Kopf der Leiste |
| `package[].inherited_from` | `null` bei eigenen Ressourcen, sonst die Rolle, von der geerbt wird (Tag „von Backoffice“) |
| `package[].type`, `provisioning`, `technical_identifier` | Typ, Bereitstellung (BOT/manuell) und Kennung je Ressource |
| `changes[]` | `role_resource_logs` für R und alle Vorfahren im Zeitraum (6.1). `role` zeigt, wo geändert wurde; entfernte Ressourcen stehen nur hier |

`ASSIGNMENT`:

```json
{
  "user_role_id": 33120,
  "person": {"id": 7012, "name": "…", "pnr": "…", "is_active": true, "exit_date": null,
             "primary_role": "Agent", "team": "Team Nord"},
  "status": "REVOCATION_REQUESTED", "assigned_at": "…", "valid_until": null,
  "revoked_at": null, "revocation_due": "2026-09-22",
  "change": null,
  "process": {"id": 5237, "type": "SKILL_REMOVAL", "label": "Rollenentzug"},
  "task": {"id": 64012, "label": "Rolle entziehen", "status": "OPEN", "backlog": {"…"}, "assignee": null,
           "due": "2026-09-22", "current": {"status": "DONE", "completed_at": "…", "completed_by": {"…"}}}
}
```

| Feld | Grund |
|---|---|
| `person.primary_role`, `team` | Spalte „Hauptrolle · Team“; bei 60 Zuweisungen gruppiert der Prüfer danach beim Bestätigen |
| `change` | `ADDED` (im Zeitraum erstmals zugewiesen), `REMOVED` (im Zeitraum entzogen), sonst `null`; `+`/`−` in der Zeile |
| `revoked_at` | nur `REVOKED` (14.2) |
| `task` | offene Entzugsaufgabe bei `REVOCATION_REQUESTED`, mit `current` wie 13.1: Vorschlag „Inzwischen entzogen“ und Erinnerung (10a, `task_id`) |

`PROCESS` (ohne Pflicht):

```json
{
  "process": {"id": 5252, "type": "SKILL_REMOVAL", "label": "Rollenentzug", "started_at": "…",
              "initiator": {"id": 9006, "name": "…", "is_active": true}, "status": "CANCELLED", "ended_at": "…",
              "cancellation": {"kind": "MANUAL", "at": "…", "by": {"…"}, "reason": "…"}},
  "person": {"…": "wie ASSIGNMENT"},
  "assignment_key": "assignment:33120",
  "effects": [{"at": "…", "from": "ACTIVE", "to": "REVOCATION_REQUESTED"}],
  "event": {"kind": "TRAINING", "label": "Schulung", "at": "2026-10-10"},
  "tasks": {"total": 3, "done": 0, "late": 0}
}
```

| Feld | Grund |
|---|---|
| `assignment_key` | Die Karte zeigt auf ihre Zeile. Aus `user_role_logs` bzw. `events` mit `role_id = R` und der Person |
| `effects` | Statusübergänge von R im Zeitraum (6.1 „Statusübergänge der Rolle R“); die letzte Wirkung steht auf der Karte |
| `event` | geplante Ereignisse ohne Statuswechsel (Schulung), Bedingung 2 aus 6.1 |
| `tasks` | Aufgabenübersicht nach 6.1 |

Laufbeleg (`evidence`): `{"role": {…wie CONTENT}, "assignments": 35, "added": 6, "removed": 2, "processes": 12,
"package": 4, "changes": 2, "frozen_at": "…"}`. `assignments` zählt ohne `REVOKED`.

### 14.4 Katalog und Bewertung

Ergänzt Abschnitt 8; `OTHER` ist immer erlaubt. Hauptrollen (`PRIMARY`) werden nicht einfach entzogen (6.1), deshalb
je Befund zwei Listen:

| Befund | sonst | Hauptrolle | `CONFIRMED` |
|---|---|---|---|
| `INACTIVE_PERSON` | `REVOKE_ROLE`, `OFFBOARDING` | `OFFBOARDING` | nein |
| `TEMPORARY_EXPIRED` | `REVOKE_ROLE`, `EXTEND` | `EXTEND` | nein |
| `REVOCATION_OVERDUE` | `DONE_SINCE` (`RESOLVED`), `STILL_OPEN` (`INITIATED`), `REVOCATION_WITHDRAWN` (`RESOLVED`) | wie sonst | nein |
| `SELF_INITIATED` | `REVOKE_ROLE` | `ROLE_CHANGE` | ja (Vergabe abgestimmt, Kommentar Pflicht) |
| Auffälligkeit an `ASSIGNMENT` | `REVOKE_ROLE` | `ROLE_CHANGE`, `OFFBOARDING` | nein |
| Auffälligkeit an `CONTENT` | `PACKAGE_CHANGE` | `PACKAGE_CHANGE` | nein |

- Status bei `REVOCATION_OVERDUE` fest wie 13.3 (`422 remedy_status_invalid`).
- **Unauffällige Pflichtpositionen** (`ASSIGNMENT` und `CONTENT` ohne Befund und ohne Auffälligkeit) nehmen
  `CONFIRMED` **ohne Kommentar** an. `DEVIATION` geht dort nur nach einer Auffälligkeit (10c, sonst
  `409 flag_required`). Das ist die Rezertifizierung (O5); in System- und Prozesskontrolle bleiben unauffällige
  Positionen ohne Pflicht.
- Auffälligkeit (10c) in der Rollenkontrolle nur an Pflichtpositionen, die der Akteur entscheiden darf
  (`409 flag_not_allowed`). `DELETE …/flag` lässt die Position Pflicht (`decision_required` bleibt `true`).
- `remedy_action` ist hier die Maßnahme (wie Systemkontrolle), nicht die Einordnung (wie Prozesskontrolle).

### 14.5 Eigenbetroffenheit je Position (E2)

- Betroffen sind die Person der Zuweisung und die **Auslöser aller Prozesse im Zeitraum** an dieser Zuweisung
  (7 sagt „selbst ausgelöster Prozess“; da Prozesse keine eigenen Positionen mehr sind, wandert die Sperre an die
  Zuweisung). Beispiel Homeoffice: Martin hat Petra die Rolle vergeben, also entscheidet Sabine.
- `CONTENT` hat keine Betroffenen.
- Je Position liefert `GET …/items`:
  - `self_affected`: der Abrufende ist betroffen;
  - `can_decide`: er darf jetzt entscheiden (nicht betroffen; Pflichtposition; Inhaber der Prüferrolle bzw. bei
    gesetzter `alt_reviewer_role` deren Inhaber);
  - `alt_reviewer_role`: `{id, name}` oder `null`.
- Fehler beim Bewerten: `403 self_affected` vor `403 not_reviewer`. Die Ersatzrolle darf ihre Positionen bewerten,
  zurücksetzen und eine Auffälligkeit erfassen, aber nicht abschließen, nicht ersetzen, nicht anschreiben.
- `assist` (10): Bei einer Position mit `alt_reviewer_role` gehören deren Inhaber zu den erlaubten Empfängern.

### 14.6 `bulk-confirm`

`POST /sofa/controls/runs/{run_id}/decisions/bulk-confirm` mit `{"item_ids": [...]}` wie 9.4:

- 1 bis 200 verschiedene IDs (`422 items_invalid`), nur bei `ROLE` (`409 not_role_control`).
- Erlaubt für Prüfer und Ersatzrolle; jede Position wird wie bei `PUT …/decision` mit `CONFIRMED` geprüft und mit
  Bearbeiter gespeichert.
- Antwort: `{"results": [{"item_id", "ok", "code", "message"}], "items": [geänderte], "run": Laufdetail}` wie 13.4.
  Codes je Position: `finding_present` (Befund oder Auffälligkeit, einzeln bewerten), `self_affected`, `not_reviewer`,
  `not_required`, `item_not_found`.
- 200 reicht: SOFA bestätigt eine Auswahl aus der gefilterten Tabelle; größere Rollen (`Mitarbeiter`) brauchen zwei
  Abrufe.

### 14.7 Umsetzung von Paketänderungen bei Bestandsinhabern

> **Ersetzt** durch [control-system-final.md](control-system-final.md), Abschnitt 3.1: `package_drift` und
> `drift_summary` aus dem Probelauf der Neubewertung beim Einfrieren. Der Text unten zeigt den Stand des Mocks.

6.1 zeigt Paketänderungen nur am Inhalt. Ob eine hinzugefügte Ressource bei allen ankam, die die Rolle schon vorher
hatten (bzw. eine entfernte bei ihnen entzogen wurde), sieht der Prüfer damit nicht. Das ist aber genau die Frage nach
einer Paketänderung (UX U31a). Die Paket-Neubewertung (`POST /roles/{id}/resources/reevaluate`) ist prozesslos und
heute in keiner Kontrolle enthalten (B12).

Je `ASSIGNMENT` ohne `REVOKED`, zusätzlich im Payload:

```json
"package_rollout": [{
  "resource": {"id": 6123, "name": "Chat-Vorlagen Beschwerde", "system": "Kundenportal", "type": "PERM"},
  "action": "ADDED", "changed_at": "2026-08-11T14:03:00+02:00", "role": {"id": 14, "name": "Skill Beschwerde"},
  "state": "MISSING", "skip_reason": "in_process",
  "task": {"id": 65446, "label": "Ressource vergeben", "status": "CANCELLED", "backlog": {"…"}, "assignee": null,
           "completed_at": null, "current": null}
}]
```

| `state` | Bedeutung zum Einfrierzeitpunkt |
|---|---|
| `DONE` | Aufgabe der Neubewertung erledigt (bzw. Ressource vorhanden/entzogen) |
| `OPEN` | Aufgabe offen (Nachzug läuft), Hinweis |
| `SKIPPED` | von der Neubewertung übersprungen, `skip_reason` wie dort (`offboarding_unlocked`, `role_requested`, `role_removal_planned`, `in_process`), Hinweis |
| `MISSING` | keine Aufgabe oder storniert und die Ressource fehlt bzw. ist noch da; `skip_reason`, falls damals übersprungen und nie nachgeholt |
| `WITH_ROLE` | Zuweisung nach der Änderung, das neue Paket kam mit der Zuweisung |

- Ermittlung je Änderung aus `role_resource_logs` (auch an Vorfahren, wie 6.1) gegen den Ist-Stand der
  Ressourcen-Zuweisungen der Person und die Aufgaben der Neubewertung. `task.current` wie 13.1 (Stand beim Abruf).
- Befund `PACKAGE_NOT_APPLIED` („Paketänderung nicht umgesetzt“) an der Zuweisung, sobald ein Eintrag `MISSING` ist und kein anderer Befund vorliegt.
  Katalog: `REEVALUATE` (Nachzug beauftragt), `APPLIED_SINCE` (Inzwischen umgesetzt, Status fest `RESOLVED`),
  `OTHER`; `CONFIRMED` nicht erlaubt.
- Je Änderung an `CONTENT.changes[]`: `reevaluation: {at, by, done, open, skipped, missing, with_role}` oder `null`,
  wenn keine Neubewertung lief. SOFA zeigt daraus die Bilanz in der Leiste.
- `POST …/decisions/bulk` (13.4) gilt auch für die Rollenkontrolle: Eine ausgelassene Neubewertung trifft viele
  Bestandsinhaber mit demselben Befund.

