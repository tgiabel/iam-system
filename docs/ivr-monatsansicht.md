# IVR Call-Detailreport – Monatsansicht

Stand 04.12.2026 · Branch `feature/ivr-month-view` (SD-API: `feature/ivr-month-summary`, abgenommen, noch nicht
deployt) · Mock auf sofa-dev:
`https://sofa-dev/reports/ivr-call-details?view=month&mock=1` (Szenarien `mock=normal|gaps|empty`)

## 1. Ziel

Die Tagesansicht zeigt jeden Call einzeln samt KPI-Karten. Die Monatsansicht zeigt nur die **kumulierten
KPI-Zahlen eines Kalendermonats**, mit Export und ohne Call-Tabelle. Sie gruppiert nach denselben Regeln wie die
KPI-Karten der Tagesansicht. Keine Position darf dabei verloren gehen oder in einer Sammelzeile verschwinden.

Hauptzweck ist die **Abrechnung der IVR-Nutzung gegenüber den Kunden**. Auch nicht verbundene Calls werden
angerechnet. Sie zählen deshalb bei ihrem Ziel mit und werden dort nur markiert, damit niemand sie erst suchen und
zusammenrechnen muss.

## 2. Frontend-Konzept (im Mock umgesetzt)

**Einstieg:** Dieselbe Tool-Karte und Route, Umschalter `Tag | Monat` in der Toolbar.
`/reports/ivr-call-details?view=month&month=YYYY-MM`. Standard ist der letzte abgeschlossene Monat. Der laufende
Monat ist wählbar und zeigt den Datenstand.

**Aufbau von oben nach unten:**

1. **Toolbar:** Monat ‹ › mit Monatsauswahl, Filter Servicerufnummer, `CSV exportieren`, Neu laden.
2. **Monatssummen (5 Kacheln):** Gesamt IVR-Zeit (Ø je Call) · Calls (Abschnitte, Ø je Call) ·
   Verbunden (Anteil, IVR-Zeit) · Nicht verbunden (Anteil, IVR-Zeit) · Tage mit Daten (`28 / 30`, fehlende Tage
   werden genannt).
3. **Tabelle „IVR-Zeit nach finalem Ziel“:** Sie ersetzt Kartenleiste und Aufklappliste der Tagesansicht.
   Spalten: Calls · Anteil Calls · Ø Zeit · IVR-Zeit · Anteil IVR-Zeit (Balken).
   - Abschnitt **Ziele** mit Zwischensumme, darunter je KPI-Gruppe eine Zeile. Calls und IVR-Zeit enthalten auch
     die nicht verbundenen Calls zu diesem Ziel. Diese stehen als rote Zahl (`! 703`) unter Calls und IVR-Zeit; der
     Tooltip schlüsselt sie nach Ergebnis auf.
     - Gruppen mit genau einem Zielcode zeigen den Code als zweite Zeile, ohne Aufklappen.
     - Sammelgruppen (z. B. mehrere Zielcodes einer Bezeichnung, `Intern` = alle `DNIS …`) sind aufgeklappt und
       lassen sich zuklappen. Jede Unterposition ist eine eigene Zeile.
   - Abschnitt **Restpositionen** mit Zwischensumme: nur nicht verbundene Calls **ohne zuordenbares Ziel**, eine
     Zeile je finalem Ergebnis × finalem Ziel (Zielcode bzw. „Unbekanntes Ziel“).
   - Fußzeile **Gesamt**. Die Unterpositionen ergeben die Gruppen, die Gruppen die Abschnitte und die Abschnitte die
     Gesamtsumme.
4. **Calls je Tag:** gestapelte Balken (verbunden/nicht verbunden), Tage ohne Lieferung schraffiert, Tooltip mit
   Calls, IVR-Zeit und Quoten. Klick auf einen Tag öffnet die Tagesansicht (`?day=YYYY-MM-DD`). Export `Tageswerte CSV`.

**Exporte** (clientseitig aus der Monatsantwort, `;`-getrennt, UTF-8-BOM, formelsicher wie die Tagesansicht):

- `ivr-monat-<YYYY-MM>[-<Servicenr>].csv`: eine Zeile je kleinster Position (Monat, Servicerufnummer, Bereich,
  Gruppe, Position, Zusatz, Calls, IVR-Zeit Sekunden, Ø Sekunden, davon nicht verbunden Calls / Sekunden). Bereich
  ist `Ziel` oder `Restposition`. Damit gibt es keine Doppelzählung und die Datei ist pivotfähig.
- `…-tage.csv`: eine Zeile je Kalendertag mit Calls, verbunden, nicht verbunden, Abschnitte, IVR-Zeit Sekunden und
  Datenstand (`geliefert` / `keine Daten` / `ausstehend`).

**Zuordnungsregel:** Ein Call zählt bei seinem finalen Ziel, wenn er verbunden ist **oder** das finale Ziel eine
Bezeichnung aus der Zieltabelle (`Telekom116116IVRZiele`) hat. Nur nicht verbundene Calls ohne Bezeichnung sind
Restpositionen. Dazu gehören z. B. die technisch erzeugten 030-Fehlerziele `493040504050…` oder Abbrüche ohne Ziel.
Verbundene Calls ohne Bezeichnung bleiben wie bisher eine eigene Zeile mit ihrem Zielcode.

**Eine Regel für Tag und Monat:** Die Gruppierung (Bezeichnung vor Zielcode, `DNIS …` → `Intern`, Zuordnung
nicht verbundener Calls, Restpositionen nach Ergebnis × Ziel) bleibt allein in `aggregateCallDurationKpis()` in
SOFA. Die KPI-Karten der Tagesansicht folgen deshalb derselben Regel: Fehler zählen beim Ziel mit, rote Zahl in
Karte und Aufklappliste. Die Funktion nimmt dafür jetzt
optional ein Gewicht `callCount` an: Im Tag zählt jeder Call 1, im Monat eine vorab gezählte Position. Das Backend
liefert deshalb **ungruppierte, rohe Ziel-/Ergebniskombinationen** und kennt die Gruppierregel nicht.

**Laden:** Ein Monat kostet die SD-API kalt rund 5 s, warm ~0,1 s (sie cacht abgeschlossene Tage bis 24 h und
erkennt neue Tage selbst). SOFA lädt deshalb jedes Mal frisch, ohne eigenen Cache. Während des Ladens zeigt ein
Ladebalken (`.ui-loading-bar`, erst nach 0,3 s sichtbar) den Fortschritt. Die Monatsnavigation ist gesperrt, damit
nie zwei kalte Monate parallel auf der Datenbank laufen. Der Proxy wartet bis zu 30 s. Fehlertexte der SD-API
(`detail` als Text, z. B. bei doppelten Zielen in der Zieltabelle) stehen in der Tabelle; FastAPI-Validierungslisten
erscheinen generisch.

**Mock:** `app/ivr_call_summary_mock.py` erzeugt Beispieldaten im Vertragsformat, nur mit `APP_ENV=development` und
`?mock=`. Servicerufnummern, Bezeichnungen und Ergebnistexte folgen dem Realbestand; Zielcodes und Mengen sind
erfunden. Ohne `mock` ruft der Proxy den SD-API-Endpunkt auf.

## 3. Anforderungen an die SD-API

### 3.1 Endpunkt

`GET /reporting/ivr/call-summary?month=YYYY-MM`

- Ohne `month`: Standard ist der Vormonat (Kalendermonat vor heute, Europe/Berlin).
- Ungültiges Format → 422 im FastAPI-Format (`detail` ist eine Liste). Der SOFA-Proxy prüft das Format vorher
  selbst (400); nur `0000-01` kommt durch und liefert 422 mit Text.
- **500 bei doppelten Zielen:** Führt `Telekom116116IVRZiele` ein Ziel mehrfach (ohne Rücksicht auf Groß-/Klein-
  schreibung und nachgestellte Leerzeichen), verweigert die SD-API die Summen. `detail` nennt die Ziele; SOFA zeigt
  den Text an. Das ist ein Pflegefehler, kein Netzwerkfehler.
- `service_number` kommt roh: `0116116` und `03040504050`. SOFA vergleicht Servicerufnummern nie mit Bezeichnungen
  (`DNIS 18 - 116116`).
- `null` ist möglich bei `final_target`, `final_target_label` und `final_result`. `is_connected` ist nur bei exakt
  `Verbunden` wahr; SOFA nimmt das Feld, nicht den Text.
- Der laufende und künftige Monate sind **kein Fehler**: Antwort 200 mit den bis `data_available_through`
  vorhandenen Tagen, also ggf. leer. Das entspricht der geplanten Abschaffung der harten Tagesgrenze.

### 3.2 Antwort

```json
{
  "month": "2026-11",
  "first_day": "2026-11-01",
  "last_day": "2026-11-30",
  "data_available_through": "2026-12-03",
  "call_count": 216613,
  "section_count": 364048,
  "total_duration_seconds": 32595044,
  "outcomes": [
    {
      "service_number": "116116",
      "final_target": "4969130259718",
      "final_target_label": "Sperrannahme",
      "final_result": "Ziel besetzt",
      "is_connected": false,
      "call_count": 703,
      "section_count": 1406,
      "total_duration_seconds": 49912
    }
  ],
  "days": [
    {
      "day": "2026-11-03",
      "service_number": "116116",
      "call_count": 9455,
      "connected_call_count": 9248,
      "section_count": 15890,
      "total_duration_seconds": 1418310
    }
  ]
}
```

- `outcomes`: eine Zeile je Kombination `(service_number, final_target, final_target_label, final_result,
  is_connected)` über den ganzen Monat. Die Werte sind roh wie im Tagesreport: Ziel unverändert, Bezeichnung aus
  `Telekom116116IVRZiele` (sonst `null`), Ergebnis nach derselben Übersetzung (`_result`). Keine Gruppierung, kein
  `LIMIT`, keine Sammelzeile.
- `days`: eine Zeile je Tag und Servicerufnummer, **nur für gelieferte Tage**. Fehlt ein Tag bis
  `data_available_through`, zeigt SOFA ihn als „Keine Daten“.
- Die Summen oben sind die Summen über `outcomes` und gleichzeitig über `days`.
- Zeitangaben sind ganze Sekunden.

### 3.3 Fachliche Regeln: identisch zum Tagesreport

Abstimmbarkeit ist das Kernkriterium: **Monatswert = Summe der Tagesreports.** Daraus folgt:

1. Ein Call ist die Menge der Abschnitte mit gleicher `call_id` **innerhalb eines Tages** (`datum` bzw. `tag`),
   gruppiert also nach `(Tag, call_id)`. Calls über Mitternacht zählen damit wie im Tagesreport.
2. Der finale Abschnitt ist der mit der höchsten `sequence`. Bei Gleichstand (Altquelle) gewinnt `source_id`, wie
   `_section_sort_key`.
3. `final_result` und `is_connected` kommen aus derselben Logik wie `_result()` / `_is_connected()`. Wird in SQL
   aggregiert, darf die NuTSS-Übersetzung nicht als zweite Kopie in SQL entstehen: in SQL nach
   `(service_status, sip_status_code, ergebnis)` gruppieren und danach in Python übersetzen und zusammenführen.
4. `total_duration_seconds` eines Calls ist die Summe aller Abschnittsdauern, bei NuTSS je Abschnitt gerundet
   (`ROUND`). `null` zählt 0. `section_count` ist die Zahl der Abschnitte des Calls.
5. Beide Quellen (Altquelle bis 17.11.2026 07:47, NuTSS danach) gehören in denselben Monat (November 2026 enthält
   beide).
6. Die Servicerufnummer wird nicht normalisiert, außer so, wie es der Tagesreport tut.

### 3.4 Performance

Ein Monat hat rund 280.000 Calls bzw. 500.000 Abschnitte. Die Tagesabfrage braucht schon einige Sekunden. Einen
Monat als Detail zu laden und in Python zu gruppieren, scheidet daher aus.

- **Ziel:** ≤ 3 s für einen ganzen Monat ohne Cache, < 0,5 s mit Cache. Antwortgröße einige 10 KB.
- **Gemessen (04.12.2026):** kalt 4,5–5,5 s, warm ~0,13 s. Oktober 289.136 Calls / 128 `outcomes` / 36 KB,
  November 282.191 Calls / 283 `outcomes` / 69 KB. Umgesetzt in der SD-API mit Tagescache; Details dort.
- **Stufe 1, Aggregation in SQL:** finalen Abschnitt je `(Tag, call_id)` über `ROW_NUMBER() OVER (PARTITION BY
  tag, call_id ORDER BY sequence DESC, id DESC)` oder einen `MAX(sequence)`-Join bestimmen. Dauer- und
  Abschnittssummen je Call in derselben Partition bilden, dann nach den Rohspalten gruppieren. Den Join auf
  `Telekom116116IVRZiele` erst **nach** der Aggregation auf die wenigen Zielwerte anwenden. Mit `EXPLAIN` prüfen,
  ob der Tagesindex als Range-Scan über den Monat genutzt wird. Ein zusammengesetzter Index `(tag, sitzungs_id,
  routingabschnitt)` hilft vermutlich auch dem Tagesreport. Index-/DDL-Änderungen am `Reporting`-Schema brauchen
  wie bisher eine gesonderte Freigabe.
- **Stufe 2, nur falls Stufe 1 über dem Ziel liegt:** Tagesaggregate cachen (Tabelle oder Prozesscache, Schlüssel
  = Tag). Abgeschlossene Tage ändern sich nicht. Der Monat ist dann die Summe der Tagesaggregate. Alternativ
  schreibt `sd-telekom-sync` die Aggregate direkt nach dem Import (3–4 Uhr).
- `days` und `outcomes` aus **einem** Durchlauf ableiten, nicht aus zwei getrennten Monatsabfragen.

### 3.5 Abnahme

- [ ] Für einen Prüfmonat (Vorschlag Oktober 2026, nur Altquelle, und November 2026, gemischt): Je KPI-Gruppe der
      Tagesansicht ergibt die Summe über alle Tage Calls und IVR-Zeit der Monatsansicht.
- [ ] `days[*].call_count` / `section_count` je Tag = `call_count` / `section_count` des Tagesreports.
- [ ] Summen oben = Summe `outcomes` = Summe `days`.
- [ ] Monat mit fehlendem Tag: Der Tag fehlt in `days`, kein Fehler.
- [ ] Laufender Monat: nur Tage bis `data_available_through`. Künftiger Monat: 200 mit leeren Listen.
      Ungültiges Format: 422.
- [ ] Laufzeit für November 2026 gemessen und dokumentiert (kalt/warm).
- [ ] Router-, Service- und Repository-Tests analog zu `ivr_call_detail_service`.

## 4. Offene Punkte

1. **Export-Umfang:** Der Mock exportiert die kumulierten Zahlen und Tageswerte. Soll es zusätzlich einen
   Rohdaten-Export des Monats geben (alle Calls/Abschnitte, rund 500.000 Zeilen)? Dafür bräuchte die SD-API einen
   eigenen Streaming-CSV-Endpunkt. Im Browser ist das nicht machbar.
2. **Ergebnis-Vokabular im Umstellungsmonat:** Im November 2026 stehen Altquellen- und NuTSS-Texte nebeneinander
   (`Besetzt` neben `Ziel besetzt`). Das betrifft nur noch die Aufschlüsselung im Fehler-Tooltip und die
   Restpositionen. Eine Angleichung gehört, wenn gewünscht, in die SD-API (`_result`). SOFA übersetzt nicht.
3. **Zuordnung über die Bezeichnung:** Ist ein Ziel nur ohne Eintrag in der Zieltabelle bekannt, landen seine
   Fehler in den Restpositionen. Fehlen dort reale Ziele, ist die Zieltabelle zu pflegen; SOFA leitet nichts ab.
4. **SOFA-Abschluss:** Proxy-Tests, Timeout, Fehleranzeige und Abschnitt in `docs/ivr-call-details.md` sind
   erledigt. Offen: Release-Notes mit `Requires: sd-api >= …` (Version nach dem SD-API-Release) und die Abnahme
   nach dem Deploy: November im Browser gegen drei Tagesansichten und die Gesamtsumme (282.191 Calls), Dezember
   „ausstehend“/„keine Daten“, `2027-01` leer, Laufzeit kalt/warm per `curl` über den SOFA-Proxy.
