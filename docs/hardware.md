# Hardwareverwaltung · H1.4

Stand: 07.12.2026. Die Hardwareverwaltung ist als reguläres Feature unter
`/hardware` und Admin → Hardware eingebunden. Dev: `https://sofa-dev/hardware`.
Die frühere Mock-Route und alle lokalen Schreibsimulationen sind entfernt.
Releaseziel: SOFA 1.8.0. Erfolgreich ausgelieferte Stände werden durch den
Versions-Tag und `/health` ausgewiesen.

## Vertrag und Umfang

Verbindliche Grundlage: SD-API `docs/hardware-inventory-api.md` unter
`/var/www/html/api`, geprüft gegen `f266b2dc07866ed1d53a2033bbdfdada928e5bb2`;
Fachkonzept und H1-Roadmap liegen daneben. Laut Übergabe sind die API-Funktionen
bereits produktiv. SOFA benötigt keine eigene Migration oder neue Konfiguration.
Dev und Produktion behalten ihre jeweiligen API-Verbindungen.

H1.4 umfasst Geräte-/Modellpflege, Mengenbuchungen, Übersichten und Verlauf:

- PC/Notebook mit optionaler Seriennummer, Monitor/Firmenhandy mit Pflichtfeld;
  nachträgliche Seriennummernkorrektur am selben Gerät, einschließlich Archiv.
- Modellpflicht für Einzelgeräte, Headsets und Token; Maus/Tastatur ohne Modell.
- Lager/Büro, Deaktivierung, Reaktivierung, endgültige Archivierung,
  Kennungswechsel mit Historie sowie PC-/Notebook-Kategoriekorrektur mit Zielmodell.
- Zugang, Abgang, Mengenumbuchung und Inventur einschließlich Nullzählung/No-op.
- Inaktive Modelle bleiben sichtbar. Kein neuer Zugang; Abgang, Umbuchung,
  Inventur und Pflege vorhandener Geräte bleiben möglich.
- Serverereignisse und Journal mit Begründung, Akteur-ID und historischen
  Modellbezeichnungen. Kein Löschen oder nachträgliches Umschreiben des Journals.

Persönliche Zuordnung, Ausgabe/Rücknahme, Hardwaretasks, Arbeitsplätze und
Worker-/Sync-Anbindung gehören nicht zu H1.4. Der bestehende Rechner-PoC bleibt
unverändert.

## Aufbau und Datenstrategie

`app/routes/hardware.py` bietet ausschließlich die ausdrücklich aufgeführten
Inventarrouten unter `/api/hardware/…`. Der bestehende API-Client übernimmt den
Dienstnachweis und die verifizierte Sitzung; die zentrale Session-Middleware
prüft Browser-CSRF und Origin. API-Fehler, Feldkontexte und Warnungsschlüssel
bleiben erhalten; Transportfehler enthalten keine internen Details.

Lesen und Seitenzugriff verlangen `SOFA-PAGE-HW`, Schreiben zusätzlich
`SOFA-FN-HW-EDIT`. Die vorhandenen PAGE-/FN-Wildcards gelten. Die serverseitige
Rechteprüfung erfolgt unabhängig von der Anzeige der Buttons; die SD-API prüft
erneut. Hardwarezugriff allein öffnet auch den Admin-Navigationseintrag.

Bestandslisten werden je Kategorie vollständig in API-Seiten à 200 Einträgen
abgerufen, das Journal erst beim Öffnen. Sortierung und Filter greifen danach auf
alle Einträge dieser Kategorie zu. Das erhält die freigegebene Spaltensortierung
ohne zusätzliche API-Änderung; der aktuelle Vertrag kennt keine Sortierparameter.
Unvollständige Abrufe werden als Fehler angezeigt. Nach bestätigtem Schreiben
werden Modelle, Bestände, Übersichten und die ausgewählte Liste neu gelesen.
Geräte-/Modelldetails und deren Verlauf werden beim Öffnen frisch abgerufen.

Diese Strategie passt zu den aktuellen Bestandsgrößen. Für deutlich größere
Kataloge/Journale sollten globale Sortierparameter und serverseitige Pagination
mit SD-API erweitert werden. Nur eine geladene Teilseite lokal zu sortieren ist
keine gleichwertige Alternative. Mehrseitige Lesungen sind keine atomare Momentaufnahme;
Schreibrevisionen bleiben deshalb in jedem Fall maßgeblich.

Die Oberfläche verwendet zentrale Themes, Tabellen, Sortierung, Buttons, Felder
und Dialoghelfer. Eigene Styles beschränken sich auf Hardwarelayout und
Bestandsdiagramm. Der Ring zeigt bei Einzelgeräten vier disjunkte Anteile
Lager/Büro jeweils aktiv/deaktiviert, bei Mengenartikeln Lager/Büro. Archive zählen
nicht zum aktuellen Bestand. Negative Salden erscheinen als Zahlen mit Befund,
ohne irreführende Kreisanteile.

## Schreiben, Konflikte und Bestätigungen

Formulare senden die gelesene Revision unverändert; Mengenpools starten bei `0`.
Es gibt keine lokale Fortschreibung von Revisionen, Kennungshistorien oder Journal.
Während des Aufrufs sind Mehrfachversand und Schließen des Formulars gesperrt.

Ein `revision_conflict` blockiert den erneuten Versand dieses Formulars. Die
Eingaben bleiben bis zur bewussten Prüfung sichtbar. „Aktuellen Stand prüfen“ lädt
Bestand/Verlauf und öffnet bei bestehenden Geräten/Modellen das aktuelle Detail.
Eine neue Bearbeitung beginnt ausdrücklich auf dessen Revision; kein automatisches
Übernehmen einer neueren Revision und kein automatisches Wiederholen.

Unterdeckung wird erst nach `confirmation_required` bestätigt. Die Checkbox
bindet die tatsächlich von der API gelieferten Schlüssel an denselben Request.
Änderungen an Modell, Richtung, Menge oder Grund verwerfen die Bestätigung;
auch ohne Input-Event verhindert der vollständige Requestvergleich einen
abweichenden Versand. Die API prüft Revision und Schlüssel erneut.

Bei Netzwerkfehlern/unklarem Ergebnis oder Serverfehlern wird ebenfalls kein
Schreibrequest wiederholt. Der Benutzer wird zur Prüfung des Bestands und des
Journals beziehungsweise Verlaufs geführt. Das gilt auch für Neuanlagen ohne
bekannte Antwort-ID. Nur bestätigte Erfolge schließen das Formular regulär;
ein anschließender Lesefehler macht den bereits bestätigten Schreibvorgang nicht
zu einem erneut ausführbaren Auftrag.

`hardware_data.js` liest unsichere JSON-Ganzzahlen über die originale Zahlquelle
als `BigInt` und schreibt sie wieder als JSON-Zahlen. Mengen bis einschließlich
18.446.744.073.709.551.615, negative Salden und große Journalrevisionen werden so
nicht gerundet. Ein älterer Browser ohne originale JSON-Zahlquelle lehnt solche
Lesedaten ausdrücklich ab. Die Diagrammwinkel verwenden Näherungen; angezeigte
Bestände und Buchungswerte bleiben exakt.

## Prüfung und Auslieferung

Docker-Prüfimage erfolgreich gebaut und ohne Netzwerk mit Produktionskonfiguration
geprüft: App-Startup, `/health`, statische Hardware-Dateien und Login-Schutz.
Das temporäre Prüfimage wird nicht als Release verwendet.


Repository-Prüfung: 37 Python-Testdateien und 23 JavaScript-Prüfdateien erfolgreich.
Die bestehende Legacy-Weiterleitung `/iks` erwartet Produktionskonfiguration;
ihr Test wurde entsprechend mit `APP_ENV=production` bestätigt. In Dev ist das
neue Kontrollsystem bereits aktiv und verlangt dort eine Sitzung.


- 12 isolierte Python-Prüfungen: Anmeldung, PAGE-/FN-Rechte/Wildcards,
  serverseitiger CSRF-/Origin-Schutz, explizite Routen, unveränderte Payloads und
  Ganzzahlen, Feld-/Warnungskontexte, unsicheres Schreibergebnis und Registrierung
  unter Produktionskonfiguration.
- `node tests/hardware_data_checks.js`: Eingabegrenzen, exakte Serialisierung,
  sicheres Ablehnen durch ältere Engines sowie Sortierung großer/negativer Zahlen.
  Mit Node 22 zusätzlich verlustfreie JSON-Lesung großer Ganzzahlen geprüft.
- `tests/hardware_browser_smoke.cjs`: vollständiger Ablauf über SOFA-Dev mit echten
  API-Schreibaufrufen in eigenen synthetischen Modellen/Pools. Geräteanlage ohne
  Seriennummer, Nachtragen, konkurrierende Korrektur, PC→Notebook, Kennungswechsel,
  Lager→Büro, Deaktivierung/Archiv, Historie; Mengenzyklus, servergebundene
  Unterdeckung, Inventur/No-op, maximale Ganzzahl, unklare Antwort nach erfolgreichem
  Commit, inaktives Modell, historische Bezeichnungen und numerische Sortierung.
  Testgeräte werden archiviert, synthetische Pools ausgeglichen und Testmodelle
  deaktiviert. Reale Bestände und Produktionskonten bleiben unberührt.

Python mit den Projektabhängigkeiten und `PYTHONPATH=.:tests` ausführen:

```sh
python -m unittest discover -s tests -p test_hardware.py
node tests/hardware_data_checks.js
```

Der optionale Browserlauf benötigt Playwright, Chromium und das dokumentierte
synthetische Dev-Konto der SD-API. `PLAYWRIGHT_MODULE` kann den lokalen Modulpfad
angeben. Er verweigert andere Hosts als `sofa-dev` und prüft `APP_ENV=development`:

```sh
node tests/hardware_browser_smoke.cjs
```

Der anschließende SOFA-Release verwendet den normalen Workflow in
[deployment.md](deployment.md) und [release-notes.md](release-notes.md).
Die benötigten API-Funktionen und die produktive Vergabe der Inventarrechte müssen
vor Freigabe vorhanden sein; das Feature vergibt keine Rollenrechte selbst.
