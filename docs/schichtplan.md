# Schichtplan (Bericht für die Schulungsplanung)

Stand 01.12.2026, Branch `feature/schichtplan`. Verbindlicher Vertrag: SD-API
`docs/schichtplan-contract.md` (Route seit SD-API `6424733`, Version 3.7.0).

## Dateien

| Datei | Inhalt |
|---|---|
| `app/routes/schichtplan.py` | BFF `GET /api/reporting/schichtplan` |
| `app/api_client.py` | `schichtplan_request`, Person allein aus der Sitzung (kein `X-User-Id`) |
| `app/routes/pages.py` | Seite `/reports/schichtplan` |
| `app/workspace_catalog.py` | Berichtskarte „Schichtplan“ |
| `app/templates/reports/schichtplan.html` | Seite |
| `app/static/js/reports/schichtplan_model.js` | Logik ohne DOM: URL, Wochen, Tagesteile, Pins/Suche, Warnungen |
| `app/static/js/reports/schichtplan.js` | Laden und Darstellen, Inhalte nur über `textContent` |
| `app/static/css/schichtplan.css` | Wochenraster (Präfix `sp-`) |
| `tests/test_schichtplan.py`, `tests/schichtplan_model_checks.js` | BFF, Rechte, Seite; Modell in mehreren Zeitzonen |

## Rechte

Seite und BFF prüfen serverseitig `SOFA-RPRT-SCHICHTPLAN` (Wildcard `SOFA-RPRT-ALL` gilt);
SD-API prüft dasselbe Recht noch einmal. Rollen vergibt allein die SD-API-Migration
`20261201_schichtplan_permission.sql` (`Coach/ Trainer`, `Akademie Leitung`). Im Frontend
gibt es keine Rollenprüfung.

## URL-Schema

```text
/reports/schichtplan?week_start=2026-12-07&person=pnr%3A00123&person=wfm%3A42
```

- `week_start`: Montag der Woche, `JJJJ-MM-TT`. Er fehlt in der URL, wenn die aktuelle Woche gezeigt wird.
- `person`: wiederholbar, exakte `person_id` aus der API. Werte bleiben unverändert, PNR mit
  führenden Nullen eingeschlossen (`pnr:00123` ≠ `pnr:123`). Höchstens 100 Werte.
- Das BFF reicht nur die `person`-Werte durch. Sie begrenzen schon die Antwort der SD-API.
- Pins und Suche stehen nicht in der URL.

## Verhalten

- **Ein Abruf je Filterstand.** Wochenwechsel, Suche und Pins brauchen keinen weiteren Abruf.
  Ein Reload liest nur den vorhandenen Snapshot; es gibt keinen Auto-Refresh.
- **Wochen:** von der Woche von `today` (aus der API, nicht aus der Browseruhr) bis zur Woche
  von `freigegeben_bis`. Es gibt keine Rückschau.
- **Link auf eine vergangene, nicht freigegebene oder ungültige Woche:** Statt des Rasters
  erscheint ein Hinweis mit „Zur aktuellen Woche“. Personenfilter bleiben erhalten.
- **Personenfilter** stehen als Marken über dem Raster. Ein Filter ohne Treffer ist rot markiert
  („nicht im Plan“). Trifft keiner, erscheint ein eigener Zustand mit „Filter entfernen“; nie
  still die Gesamtansicht.
- **Pins:**
  - Sie leben nur im Speicher der geöffneten Seite und stehen oben in der Reihenfolge des
    Anheftens. Sie bleiben beim Wochenwechsel.
  - Lösen geht einzeln oder mit „Alle lösen“.
  - Pins erweitern einen Deep-Link-Filter nicht.
- **Zeilen unter den Pins:**
  - beim Suchen alle Treffer (Name, PNR, WFM-ID, `person_id`), auch ohne Planung in der Woche;
  - mit Deep-Link-Filter alle gelieferten Personen;
  - sonst nur Personen mit Planung in der Woche.
  - Der Zähler zeigt beim Suchen die Treffer unter den Pins.
- **Leere Zelle:** „Nichts geplant“, nie „frei“ oder „verfügbar“.

## Darstellung

Das zentrale `ui-table-compact` ist einzeilig (`nowrap`) und trägt keine mehreren Dienste
und Tätigkeiten je Tag. Ein Balken- oder Gantt-Raster ist bei sieben Tagesspalten zu schmal
für frei formulierte Tätigkeitsnamen. Deshalb gibt es ein eigenes Wochenraster
`sp-week` in der zentralen `ui-table-card ui-list-card`:

- **Aufbau:** Eine Zeile je Person, Mo–So als Spalten. Kopf und Namensspalte bleiben beim
  Scrollen stehen. Die Tabelle bleibt semantisch eine Tabelle (`th scope`, `caption`).
- **Je Tag:** Jeder Dienst ist ein Kasten mit Linie links. Darin steht je Tätigkeitsblock eine
  Zeile „HH:MM–HH:MM Label“. Mehrere Dienste am Tag stehen chronologisch untereinander;
  Überschneidungen aus der Quelle werden nicht repariert.
- **Nachtdienste:** Sie werden nur zur Anzeige an Mitternacht geteilt.
  - Der erste Teil endet mit „→ Dienst bis …“, der Folgeteil beginnt mit „← Dienst seit …“,
    jeweils mit dem Originalende bzw. -beginn.
  - Ein Block bis Mitternacht wird als „–24:00“ angezeigt.
  - Über den Wochenwechsel gilt dasselbe.
- **Nicht angebotene Tage:** Vergangene Tage und Tage nach der Freigabe sind im Kopf markiert
  und schraffiert. Überhänge sichtbarer Dienste bleiben dort gedämpft lesbar, damit kein Block
  verloren geht.
- **Keine Farben je Tätigkeit:** Sie wären eigene Kategorien. Labels und Codes erscheinen
  unverändert.
- **Personenkopf:** Unter dem Namen PNR und WFM-IDs. Fehlt die SOFA-Zuordnung, steht dort
  „nicht in SOFA“.
- **Kein neuer zentraler Baustein:** Das Raster braucht im Moment nur dieser Bericht.
  Wiederverwendet werden Werkzeugleiste, Chips, Filtermarken, Table-Card und Leerzustand aus
  `ui.css`.

## Zeiten

- **Quellzeiten:** Berliner Ortszeit ohne Offset. Sie werden nur per Regex zerlegt, nie als
  `Date` geparst; es kommt kein `Z` dazu.
- **Kalenderrechnung:** über `Date.UTC` als reine Datumsarithmetik. Die Node-Checks laufen in
  mehreren Zeitzonen, einschließlich eines Tages mit Zeitumstellung.
- **`*_utc`:** Nur diese Felder werden als UTC gelesen und in `Europe/Berlin` angezeigt.

## Datenstand und Zustände

- **Meta-Zeile:** WFM-Abruf (`fetched_at_utc`), Datenalter (`age_seconds`) und
  „freigegeben bis“.
  - Datenalter über 24 h: orange.
  - Abgelaufene Freigabe: rot, dazu der Chip „Freigabe abgelaufen“.
- **Warnungen** gelten immer für den ganzen Snapshot, auch bei Filterung. Bekannte Typen
  haben einen deutschen Text, unbekannte erscheinen generisch als „Hinweis <typ> · <anzahl>“,
  alle Felder im Tooltip.
- **Zustände**, jeweils mit eigenem Text:
  - kein Snapshot (503 `snapshot_unavailable`)
  - Freigabe abgelaufen ohne Überhänge
  - nichts geplant im Zeitraum
  - nichts geplant in der Woche
  - Suche ohne Treffer
  - gefilterte Personen nicht im Plan
  - kein Recht (403)
  - Sitzung abgelaufen (401)
  - technischer Fehler (502/503, mit „Erneut laden“)

## Bereitstellung

1. SD-API 3.7.0 (enthält `6424733`) deployen und die Migration
   `20261201_schichtplan_permission.sql` in Prod anwenden.
2. In Prod muss ein WFM-Snapshot vorliegen. Sync-Timer und Watch-Check sind aus; ein Abruf
   ist bisher nur manuell erfolgt.
3. Erst danach SOFA releasen (Commit trägt `Requires: sd-api >= 3.7.0`).
