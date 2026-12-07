# IVR Call-Detailreport

Der SOFA-Report ist unter `/reports/ivr-call-details` erreichbar und lädt seine Daten ausschließlich über den geschützten Proxy `GET /api/reporting/ivr/call-details?day=YYYY-MM-DD`. Beide Routen sowie die Tool-Karte verwenden `SOFA-RPRT-TIVR`.

## Backend-Abhängigkeit

Der Proxy erwartet im SD-API den Endpunkt `GET /reporting/ivr/call-details?day=YYYY-MM-DD` (im Reporting-Client: Basis-URL `/reporting` plus Pfad `/ivr/call-details`) mit dem im Arbeitsauftrag definierten Call-/Abschnittsvertrag. Dieser Endpunkt und seine Datenbankableitung sind nicht Teil dieses Frontend-Repositories. SOFA greift nicht direkt auf MariaDB zu und erzeugt keine Ersatzdaten. Solange der SD-API-Endpunkt nicht bereitsteht, zeigt der Report einen technischen Fehlerzustand mit Reload-Möglichkeit.

Der Proxy setzt bei fehlendem `day` gestern ein und lehnt heute, zukünftige Tage sowie ungültige Datumswerte ab.

## UX- und Exportentscheidungen

- Pagination, Suche und Sortierung arbeiten auf Call-Ebene. Detailabschnitte werden nur für geöffnete Calls der sichtbaren Seite in das DOM gerendert.
- Verbunden/nicht verbunden kommt aus `is_connected` (Call und Abschnitt). Nur wenn das Feld fehlt (ältere SD-API), gilt ein Ergebnis als verbunden, wenn sein getrimmter Wert `Verbunden` lautet. `result` wird angezeigt, wie die SD-API es liefert; nicht verbundene Ergebnisse tragen ein Warnsymbol.
- Seit der Telekom-Umstellung (17.11.2026) liefert die SD-API optional `origin_area` (Call) sowie `started_at`, `routing_duration_seconds`, `service_status`, `sip_status_code` und `termination_direction` (Abschnitt); für Altdaten sind sie `null` und werden dann weggelassen. Telekom-Rohwerte und die Beendigungsrichtung (`SENT`/`RECEIVED`) werden unübersetzt angezeigt, durchsucht und hinten an den CSV-Export angehängt.
- Nicht verbundene Calls zählen bei ihrem Ziel mit (rote Markierung), wenn das Ziel eine Bezeichnung aus der Zieltabelle hat. Restpositionen sind nur nicht verbundene Calls ohne Bezeichnung, gruppiert nach finalem Ergebnis und Zielcode.
- Der CSV-Export enthält alle aktuell gefilterten Calls, unabhängig von der sichtbaren Seite. Er verwendet eine Zeile pro Routingabschnitt und wiederholt die Call-Felder. Calls ohne gelieferte Abschnitte bleiben durch eine Summary-Zeile erhalten.
- `rufdauer` wird nicht angezeigt oder exportiert. Der Rohwert ist laut Datenbeschreibung keine Abschnittsdauer und derzeit fachlich nicht eindeutig genug, um ihn missverständnisfrei anzubieten.
- Abschnittsfolge, finales Ziel und finales Ergebnis sowie Gesamt- und Abschnittsdauern werden beim Einlesen tolerant aus den gelieferten Abschnitten normalisiert. Einzelne Abschnittszeiten werden ausdrücklich nicht aus dem Callstart errechnet.

## Monatsansicht

`/reports/ivr-call-details?view=month&month=YYYY-MM` zeigt die kumulierten KPI-Zahlen eines Monats, gruppiert nach
derselben Regel wie die KPI-Karten (`aggregateCallDurationKpis()`), mit Positions- und Tages-CSV. Der Proxy
`GET /api/reporting/ivr/call-summary?month=YYYY-MM` (Recht `SOFA-RPRT-TIVR`) setzt ohne `month` den Vormonat, lehnt
andere Formate mit 400 ab und reicht SD-API-Fehler samt `detail` durch. Er wartet bis zu 30 s, weil ein Monat ohne
SD-API-Cache rund 5 s braucht. Konzept, Vertrag und Zuordnungsregel: `docs/ivr-monatsansicht.md`.
