# Kontrollsystem: UX-Konzept in SOFA

Stand 23.11.2026, Branch `feature/control-system`. Etappe 1 (Übersicht und Detailpanel) und aus Etappe 3 die
Kontrollfenster aller drei Kontrollarten (System, Prozess, Rolle) stehen als Mock auf `sofa-dev`. Grundlage ist das technische Konzept der SD-API (`/var/www/html/api/docs/control-system-plan.md`,
dort E1–E9, Abschnitt 9 als Contract). Was SOFA am Contract ändern möchte, steht in
[backend-request-control-system.md](backend-request-control-system.md).

Das Kontrollsystem ersetzt das IKS-Provisorium (`/reports/iks`) vollständig. Ziel am Ende: kein toter Code, keine
zweite Darstellung derselben Läufe (Inventar unten).

## Etappen

1. **Übersicht und Detailpanel** (Mock steht): Seite `/iks` mit Zeitachse, Kacheln, Panel, manuellem Auslöser.
2. **Konfiguration und Archiv** für `SOFA-PAGE-CTRL`: Lücken (`gaps`), Einstellungen, Archiv der alten Snapshots.
3. **Kontrollfenster** `/iks/<run_id>` je Lauf: Positionen, Bewertung, Sammelbestätigung, Upload,
   Abschluss, Nachweis und Druck. System-, Prozess- und Rollenkontrolle stehen als Mock (U11–U22, U23–U28,
   U29–U36).
4. **Pflege** der verantwortlichen Rolle in den Rollendetails, dazu Turnus und Listenlieferant in den
   Systemdetails.

## Stand zur Abnahme (23.11.2026)

**Review abgeschlossen (23.11.2026):** Das finale Konzept für die SD-API steht in
[control-system-final.md](control-system-final.md). Es schließt die offenen Punkte unten (Entscheidungen S6–S10,
Abschnitt 7 „Nicht in v1“) und listet in Abschnitt 8, was SOFA am Mock noch nachziehen muss.

Einstieg für die Review-Session: Umsetzung gegen dieses Konzept abgleichen, dann das finale Konzept festziehen.
Nichts ist committet (Branch `feature/control-system`, Freigabe zum Commit gibt der Nutzer). Suite am 23.11.2026
grün (475 Tests, Befehl unter „Übergabe … Prüfen“).

| Teil | Aufruf (`sofa-dev`) | Konzept | Contract | Stand |
|---|---|---|---|---|
| Übersicht und Panel | `/iks?mock=akademie\|fuehrung\|admin` | U1–U10 | 1–6 | zur Abnahme |
| Systemkontrolle | `/iks/<run_id>?mock=admin` (Mail & Office) | U11–U22 | 7–12 | zur Abnahme |
| Prozesskontrolle | Kachel „Entzüge“, Persona `fuehrung` | U23–U28 | 13 | erster Entwurf freigegeben |
| Rollenkontrolle | Skill Beschwerde (`akademie`), Homeoffice und Verwaltungsleitung (`fuehrung`) | U29–U36, U31a | 14 | zwei Runden, Abnahme offen |

Was in der Review zu prüfen ist:

- **Durchgängig:** Befund, Einordnung und Maßnahme getrennt (U26, U33), Stand eingeleitet/behoben am Label, nie
  „Abweichung eingeleitet“; flache Symbole, keine Cards in aufgeklappten Zeilen, deckende Flächen, knappe Texte,
  Orange über `--ctr-orange`.
- **Nutzerentscheidungen, die bewusst vom SD-API-Plan abweichen:**
  - Prozesskontrolle: vorgeprüfte Prozesse gelten mit dem Abschluss als bestätigt (U24).
  - Rollenkontrolle: unauffällige Zuweisungen sind Pflicht und werden als Auswahl bestätigt (U32); Prozesse sind
    Beleg-Karten ohne Pflicht, `SELF_INITIATED` hängt an der Zuweisung (U30); im Zeitraum entzogene Zuweisungen
    stehen als Beleg in der Tabelle (U29).
  - Rollenkontrolle: Umsetzung von Paketänderungen bei Bestandsinhabern als eigener Befund „Paketänderung nicht
    umgesetzt“ (U31a, 14.7). Braucht neue Arbeit in der SD-API (Neubewertung ist prozesslos).
  - Gemeinsames Bewerten gleicher Befunde (U27) gilt für Prozess- und Rollenkontrolle.
- **Code-Schnitt:** ein Fenster für alle Arten; Gerüst `control_run.js`, Ansichten `control_run_process.js` und
  `control_run_role.js` über `window.ControlRunViews`, Modelle mit gleicher Schnittstelle (Liste unter „Mock“).
- **Offen für das finale Konzept:** siehe „Offene Punkte“ (Akademie-Fall, Bestätigen auf Gruppe begrenzen,
  Prozessliste im Druck, Kacheln U5, Mitwirkung für mehrere Positionen), dazu Etappe 2 und 4. Deep Links sind
  seit 24.11.2026 umgesetzt (U13).

## Entscheidungen (Dialog 18.11.2026)

### U1 Eigene Seite statt Aufgabenseite

- Die Seite ist **kein eigener Hauptmenüpunkt**, sondern liegt unter **Admin › Kontrollsystem** (Nutzer 24.11.2026,
  ersetzt den Hauptmenüpunkt „Kontrollen“ vom 18.11.). Sie steht nicht auf der Aufgabenseite, denn die ist voll genug.
- Das Admin-Menü erscheint deshalb auch für Prüfer ohne `SOFA-PAGE-USER/SYS/ROLE/COMPUTER` (Leitungen,
  Teamleitungen, Betriebsrat); bei ihnen steht dort nur „Kontrollsystem“. Der Zähler sitzt am Admin-Menü und am
  Eintrag.
- Sichtbar ist der Eintrag für Inhaber einer Prüferrolle oder einer Vertretung (Prüfer der Prüferrolle, finales
  Konzept 3.6) und für `SOFA-PAGE-CTRL`. Ein Seitenrecht für Prüfer gibt es nicht; die Prüferrolle ist das Recht (Kern des Modells).
- Folge für Befund B3: Leitungen brauchen **kein** `SOFA-PAGE-TODO`. Damit sehen sie auch keine Aufgaben ohne
  Backlog.
- Folge für den Contract: `board_stage` und die Inbox als Kartenquelle der Aufgabenseite entfallen. Die Seite
  nutzt eine Liste mit serverseitiger Sichtbarkeit (Backend-Request, Abschnitt 1).
- Zähler: Läufe, in denen die Person jetzt etwas tun kann. Als Prüfer sind das entscheidbare Positionen oder ein
  ausstehender Upload, als Vertretung nur überfällige Läufe (Eskalation, finales Konzept 1.7).

### U2 Senkrechte Zeitachse nach Quartalen

- Alle Läufe entstehen kalenderbündig (1.1./1.4./1.7./1.10.). Eine Monatsachse hätte deshalb wenige sehr volle
  und viele leere Monate. Die Achse hat einen Abschnitt je Quartal, der Umschalter hat Quartal und Jahr.
- Von oben nach unten: Bevorstehendes, das aktuelle Quartal (immer offen), vergangene Quartale. Vergangene sind
  zugeklappt, mit Kennzahlen im Kopf („20 erledigt · 12 Abweichungen“). Offen bleiben sie nur, solange noch
  Unerledigtes darin steht.
- Innerhalb eines Quartals gibt es eine Spalte je Monat, im Jahresmodus eine je Quartal; leere Spalten
  bleiben stehen. Die Spalten liegen flach auf der Seite, mit Überschrift und dezenter Trennlinie, ohne
  Kanban-Fläche. Je nach Breite stehen 1 bis 3 Kacheln nebeneinander, mobil untereinander ohne leere Monate.
- Einordnung nach dem maßgeblichen Tag: erledigt nach dem Abschlusstag, offen nach der Fälligkeit,
  bevorstehend nach dem Erzeugungstag. Nach dem Erzeugungsdatum stünde alles im ersten Monat, weil alle Läufe
  zum Quartalsbeginn entstehen. Ein spät erledigter Lauf wandert ins Quartal seines Abschlusses; ein
  überfälliger bleibt im Monat seiner Frist stehen. Den geprüften Zeitraum zeigt die Kachel („prüft Q3/2026“).
- Abschnittsköpfe sind reiner Text ohne Fläche und Rahmen (Quartal groß, Kennzahlen daneben).
- Reihenfolge in einer Spalte: überfällig, für mich offen, offen, in Bearbeitung, erledigt; danach Fälligkeit,
  Kontrollart, Name.
- Filter für die ganze Seite: Suche, Kontrollart (Segment), „Nur meine“ (nur mit `SOFA-PAGE-CTRL`), Schnellfilter
  mit Zählern (Überfällig, Für mich offen, Offen, In Bearbeitung, Erledigt). Zeitachse, Art und „Nur meine“
  werden je Browser gespeichert.

### U3 Bevorstehendes dezent

- Sichtbar ist nur der nächste Stapel, und zwar zugeklappt: Kopf mit Anzahl und Startdatum. Aufgeklappt wird er
  erst 31 Tage vor Beginn („ein Monat im Voraus“). Spätere Stapel holt der Link „Weitere bevorstehende (n)“.
- Bevorstehende Kacheln sind kompakt, gestrichelt, ohne Schatten und ohne Farbkante. Die Achse ist in diesem
  Bereich gestrichelt.
- Grund: Ein Stapel hat 20 bis 40 Kacheln und schob die aktuelle Arbeit sonst aus dem ersten Bildschirm.

### U4 Sichtbarkeit wie beim Backlog

- Prüfer sehen alle Läufe ihrer Prüferrollen über alle Zeiträume, auch die abgeschlossenen. Das ist ihr
  Nachweis.
- Die Vertretung (Prüferrolle der Prüferrolle) sieht alle Läufe, in denen ihre Rolle Vertretung ist, ebenfalls über
  alle Zeiträume, und darf sie wie der Prüfer bearbeiten (finales Konzept 3.6).
- `SOFA-PAGE-CTRL` sieht alle Läufe. Fremde Läufe stehen flach ohne Schatten da.

### U5 Kachel

- Kopfzeile: Art des Gegenstands kurz („Rolle“, „System“, „Prozesse“) links, Statusbadge (`ui-status-badge`)
  rechts: Offen (blau), In Bearbeitung (orange), Erledigt (grün, mit Haken), Überfällig (rot, mit
  Warnzeichen). Keine Farbkante. Das Panel nutzt dasselbe Badge und den vollen Kontrollnamen.
- Darunter der Gegenstand als Titel (Rolle, System, „Entzüge“).
- **Erledigt** (ausgegraut, deckend): nur, was danach noch zählt. In der Mitte die Kennzahlen untereinander
  („3 Befunde“, „1 Abweichung“, kräftiger gesetzt) bzw. „Ohne Befund“, unten dezent „Kontrolliert am <Datum>
  von <Bearbeiter>“. Prüfzeitraum und Prüferrolle stehen nur im Panel.
- **Offen und In Bearbeitung** (überarbeitet 26.11.2026): „prüft <Zeitraum>“, die Prüferrolle nur, wenn sie nicht die
  eigene ist (Vertretung, Einsicht). Darunter die Kennzahlen in einer Zeile wie beim erledigten Lauf („7 offen“,
  „2 Befunde“ aus `progress.findings`; Abweichungen nur im Panel), bei der Systemkontrolle vor dem Upload stattdessen
  „Wartet auf Liste“. Dann die Leiste wie im Kontrollfenster (entschieden grün, für mich gesperrt grau aus
  `self_blocked` + `no_decider`, offen als Spur) mit `entschieden / Pflicht`, Hinweise als Chips, unten die
  Fälligkeit (überfällig rot, heute oder in ≤ 3 Tagen orange) und bei „In Bearbeitung“ „Seit <Datum> · <Bearbeiter>“.
  Das Panel nutzt dieselbe Leiste.
- Hinweise als Chips:

  | Chip | Bedeutung |
  |---|---|
  | Vertretung | Die Person wirkt als Vertretung mit (Prüfer ist der Normalfall und bekommt keinen Chip). |
  | Keine Prüfer | Die Prüferrolle hat keine Inhaber. |
  | n ohne Entscheider | Positionen, die niemand aus Prüferrolle und Vertretung entscheiden darf (`no_decider`). |
  | n eigene gesperrt | Positionen, die die Person selbst betreffen (E2). |

- **Bevorstehend**: nur Art und Titel, gestrichelt, ohne Badge.
- Fremde Läufe (Einsicht) flach ohne Schatten.
- „Begonnen“ heißt: mindestens eine Bewertung (E5). Einen eigenen Status gibt es dafür nicht.

### U6 Detailpanel

- Ein Klick auf die Kachel öffnet das Seitenpanel (`ui-sidepanel` mit `dp-*` aus `detail.css`, wie bei den
  Rollen- und Systemdetails).
- Inhalt, der Reihe nach:
  - Fakten: Prüfzeitraum, Fälligkeit, Erzeugung (mit „manuell“ bei manuellen Läufen).
  - Benutzerliste (Systemkontrolle).
  - Fortschritt bzw. Ergebnis.
  - „Bis zum Abschluss“: Abschlussblocker der API.
  - Abschluss mit Siegel: Prüfsumme kopierbar, Prüfstatus „Prüfsumme bestätigt“ bzw. „weicht ab“ (E9).
  - Verantwortung: Prüferrolle mit Inhabern, Vertretung mit Inhabern und offenen Positionen, eigene Rolle
    (Prüfer, Vertretung, Einsicht).
  - Bearbeitung: Bearbeiter mit Anzahl Bewertungen und letzter Aktivität.
- Aktion: „Kontrolle öffnen“ (Prüfer, Vertretung), „Ansehen“ (Einsicht) oder „Nachweis öffnen“ (erledigt). Sie
  führt bei allen drei Kontrollarten ins Kontrollfenster.

### U7 Ausführung im eigenen Tab

- „Kontrolle öffnen“ öffnet `/iks/<run_id>` in einem eigenen Tab mit festem Fensternamen je Lauf
  (`sofa-control-<id>`). Ein zweiter Klick holt denselben Tab nach vorn. Ein Popup-Fenster gibt es nicht.
- Der Nachweis ist dieselbe Seite im Lesemodus mit Druckansicht. Einen zweiten Renderer gibt es nicht.

### U8 Speichern

- Jede Bewertung wird sofort gespeichert (`PUT …/decision`, wie im Contract) und ist für Mitprüfer sichtbar.
- Beim Schließen warnt SOFA nur bei einem offenen Kommentarentwurf oder einer laufenden Anfrage.

### U9 Vertretung (neu gefasst am 24.11.2026, finales Konzept 1.5, 3.6)

- Jeder Lauf hat eine Vertretung: die Prüferrolle der Prüferrolle. Sie hat dieselben Rechte wie der Prüfer, ohne
  Einladung, wird aber nur bei Überfälligkeit benachrichtigt. Es gibt keine weitere Stufe.
- Eine zweite verantwortliche Rolle als Mitprüferin bleibt verworfen: Coach B könnte sonst die Schulungen von
  Coach A bestätigen, und die Funktionstrennung „Antrag und Kontrolle bei verschiedenen Rollen“ (UHB 2.1) fiele weg.
- Die Kachel zeigt den Chip „Vertretung“. Nur die Rollenkontrolle sperrt eigene Positionen; Prozess- und
  Systemkontrolle markieren nur (E3).

### U10 Manueller Auslöser

- Das Panel einer bevorstehenden Kachel bietet mit `SOFA-FN-CTRL-ADMIN` „Jetzt erzeugen“ an, mit der Bestätigung
  „Prüfzeitraum endet heute“.
- Der Auslöser sitzt dort, wo der Gegenstand schon gewählt ist. Ein eigenes Formular ist nicht nötig.

## Kontrollfenster der Systemkontrolle (Dialog 19.11.2026)

### U11 Diff statt zwei Tabellen

- Eine Tabelle mit zwei Hälften: links die Benutzerliste (Zeile, Kennung, Name), in der Mitte eine schmale
  Diff-Spalte, rechts SOFA (Kennung, Person, Zugang mit Status, Datum und gewährender Rolle). Ganz links steht der
  Status, ganz rechts stehen die Aktionen (U12). Weil es eine Tabelle ist, werden beide Hälften immer gemeinsam sortiert und gefiltert; das
  Zeilenmatching bleibt bestehen.
- Eigenes Tabellendesign statt `ui-table-card`, weil die Anforderungen andere sind (Dialog 19.11.2026): Die
  Statusspalte liegt außerhalb der Karte auf dem Seitenhintergrund. Der Kopf ist in zwei getönte Blöcke geteilt,
  System lila und SOFA blau wie die Seiten-Tags im Editor. In der ersten Zeile steht mittig und etwas größer der
  Name (System bzw. „SOFA“), oben rechts der Umfang („71 Zeilen“, „69 Konten“, „n Zuweisungen“), darunter die
  sortierbaren Spalten. Stand der Liste und Konto-Ressource stehen im ⓘ. Die Diff-Spalte trennt die Blöcke und sortiert nach Befund. Der Kopf steht über dem Scrollbereich, nur
  der Körper scrollt. Die Spaltenbreiten sind fest, damit die Trennung beim Filtern nicht wandert.
- Fehlt eine Seite, ist die Hälfte schraffiert und trägt den Befund an der Stelle, an der etwas fehlt („Kein Konto
  in SOFA“, „Nicht in der Liste“, „Noch nicht in der Liste“), dazu Hinweise wie „Person in SOFA: …“ oder „1 mögliche
  Zuordnung“. Die ganze Zeile ist in der Befundfarbe getönt, mit Farbkante links.
- Zeichen der Diff-Spalte: `−` nur in der Liste, `+` nur in SOFA, `≠` Status weicht ab, `!` ohne Rolle, `~` Name
  weicht ab, `⇄` zugeordnet, `=` unauffällig.
- Farben: rot offen (Pflicht), blau Befund ohne Pflicht, orange Namenshinweis bzw. Abweichung, grün in Ordnung.
- Standardsortierung (Spalte „Status“): offene Pflichtpositionen nach Klasse, dann entschiedene, Befunde ohne
  Pflicht, Hinweise, Unauffälliges. Im Nachweis stehen so die Bewertungen oben.
- Schnellfilter mit Zählern: Offen, Befunde, Namenshinweise, Abweichungen, Unauffällig; „Angefragt“ und „Eigenes
  Konto“ nur, wenn es welche gibt. Suche über Kennung, Name und PNR beider Seiten.
- Zuweisungen ohne deckende Rolle (E8) stehen in einem eigenen Block „Ohne deckende Rolle“ unter dem Diff, mit
  demselben Zeilenmuster. Sie sind keine Listenzeilen und hätten im Diff nur leere linke Spalten.

### U12 Status links, Aktionen rechts

Status und Aktionen sind getrennt, damit klar ist, was klickbar ist. Text steht im Tooltip.

- **Status** in einer schmalen Spalte ganz links, außerhalb der Tabelle, nur das farbige Symbol ohne Fläche oder
  Rahmen, nicht klickbar: Haken grün für abgeglichen; Haken im Kreis für entschieden (grün kein Missstand, orange
  Abweichung behoben), Uhr lila eingeleitet, Tooltip mit Bearbeiter und Datum; Brief lila für eine offene Position
  mit Mitwirkungsanfrage. Ein Klick auf den Kopf der Diff-Spalte sortiert nach Status und Befund.
- **Aktionen** rechts als runde Buttons (`ui-icon-button` in klein):

  | Zeile | Aktionen | Klick auf die Zeile |
  |---|---|---|
  | Offen (Pflicht) | ✎ Bearbeiten, ✉ Anschreiben | Bearbeiten |
  | Befund ohne Pflicht | ✉ Anschreiben | Details |
  | Abgeglichen (auch Namenshinweis) | ⚠ Auffälligkeit erfassen | Details |
  | Entschieden | – | Details |

  ⓘ entfällt: Der Klick auf die Zeile öffnet die Details überall, wo nicht bearbeitet wird.
- **✉ Anschreiben** öffnet ein Menü mit den Kontaktwegen der Position (U18, U20): je übriger Person aus Prüferrolle
  und Vertretung „Mitwirkung: <Name>“ und „<Bearbeiter> erinnern · Aufgabe #…“ bzw. „Backlog <Team> erinnern ·
  Aufgabe #…“ (offene Aufgabe am Konto). Die betroffene Person anzuschreiben entfällt in v1 (SD-API K4: kein
  Reply-To). Die aufgeklappte Zeile enthält dafür keine Buttons.
- **⚠ Auffälligkeit erfassen** (U22): erst beschreiben, dann ist die Position offen und braucht eine Maßnahme.
- Die aufgeklappte Zeile ist keine eigene Karte. Sie liegt direkt unter der Zeile auf einer etwas dunkleren Fläche
  mit Schatten an der Oberkante, damit sie sich von der Zeile absetzt.
- **Details** (lesend) beantworten zwei Fragen: Woher kommen die Daten, und was war der Missstand und was wurde
  dagegen getan? (Dialog 23.11.2026)
  - Oben, direkt unter der Zeile und jeweils unter ihrer Tabellenhälfte: links der **Nachweis** als beschriftete
    Angaben ohne Rahmen (Datei, Zeile, Stand, Hochgeladen am/von, Geliefert von = wer die Liste aus dem System
    exportiert hat), rechts der **Verlauf in SOFA** als kleine Zeitleiste: eingerichtet bzw. beantragt (mit Rolle und
    Aufgabe), Entzug angefragt (fällig) oder entzogen, Austritt. Jede Aufgabe mit Nummer, Bezeichnung, Backlog und
    Stand. Dazu Gleichnamige ohne Zugang und die Ressource bei Zuweisungen ohne Rolle.
  - Darunter nach einer Trennlinie die Bewertung als beschriftete Schritte mit Symbol:
    - **Befund**: der Missstand in einem Satz („In SOFA am 15.05.2026 entzogen, im System noch vorhanden“,
      „Kennung weicht ab: greta.becker in der Liste, greta.ulrich in SOFA“), bei einer Auffälligkeit deren Text
      mit „erfasst von … am …“. Rot bei Abweichung oder offen, grau bei „Kein Missstand“, blau ohne Pflicht.
    - **Maßnahme**: was getan wurde, mit Seiten-Tag und Stand-Chip „eingeleitet“ (lila) bzw. „behoben“ (orange),
      darunter Bearbeiter, Datum und Beleg. Bei Bestätigung heißt der Schritt **Ergebnis**: „Kein Missstand:
      Funktionskonto, kein Personenkonto“.
    - **Kommentar** im Klartext. Ohne Bewertung statt Maßnahme die **Einordnung** („Bewertung nötig, falls …“,
      „Noch nicht bewertet“). Mitwirkung angefragt als eigener Schritt.
    - Rechts „Ändern“ und „Zurücksetzen“, solange bearbeitet werden darf.
  - Abgeglichene Zeilen und Namenshinweise haben keinen Bewertungsteil. Rechts unter SOFA steht das ✓ und daneben
    die erledigte Einrichtungsaufgabe: Nummer und Bezeichnung, „Erledigt 09.07.2025 von Tobias Wendt“, Grund (Rolle
    bzw. Prozess), Backlog.
  - Status-Tooltip und Druck sagen „Maßnahme eingeleitet“ bzw. „Abweichung behoben“, nicht „Abweichung eingeleitet“.
- Seiten-Tags nennen das System beim Namen („Mail & Office“) statt „System“.
- Unauffällige Zeilen und Namenshinweise sind in der Systemkontrolle keine Pflicht (6.3). Eine Sammelbestätigung
  braucht diese Kontrolle deshalb nicht; sie kommt mit der Rollenkontrolle.
- Eigenes Konto: Chip „Eigenes Konto“, keine Sperre (E3).
- Im Lesemodus (abgeschlossen, Einsicht) gibt es keine Aktionen; die Zeilen öffnen die Details.

### U13 Bearbeiten: nur passende Optionen, in zwei Schritten

Bearbeiten ist ein Dialog mit zwei Seiten im selben Raum unter der Zeile:

1. **Maßnahme wählen:** Die Optionen der Befundklasse stehen als Kacheln. Darüber steht in einer Zeile nur, was für
   die Wahl zählt: die laufende Aufgabe, ein Namenstreffer ohne Zugang, Anfragen.
2. **Angaben:** Ein Klick auf eine Kachel schwenkt auf die zweite Seite. Oben links steht „← Maßnahme wechseln“,
   daneben die Maßnahme mit Seiten-Tag. Darunter steht links „Stand“ mit dem Umschalter eingeleitet/behoben (bei
   festem Stand als Chip) und dem Schnellzugriff. Ganz rechts übersah man den Umschalter beim Ausfüllen (Dialog
   23.11.2026). Darunter folgen in einer Zeile Beleg, Kommentar (Pflicht) und Speichern. Einen
   Abbrechen-Button gibt es nicht: Ein erneuter Klick auf die Zeile oder Esc klappt zu.
   Bei einer gespeicherten Bewertung öffnet „Ändern“ direkt diese Seite.

| Klasse | Optionen (Seite, Vorbelegung) |
|---|---|
| Nur in Liste | Kennung zuordnen (U14) · Zugang in SOFA nachtragen (SOFA, eingeleitet, Rollenvergabe ↗) · Löschung im System beauftragt (System, eingeleitet) · Sonstige · **Funktionskonto, kein Personenkonto** (kein Missstand) |
| In SOFA entzogen | Löschung im System beauftragt · Zugang in SOFA wieder vergeben (SOFA, eingeleitet, Rollenvergabe ↗) · Sonstige · **Im System gesperrt** (kein Missstand) |
| Entzug angefragt, Stichtag vorbei | Löschung erledigt (System, behoben) · Löschung noch offen (System, eingeleitet) · Entzug zurückgenommen (SOFA, behoben) · Sonstige |
| Nur in SOFA | Kennung zuordnen (U14) · Zugang in SOFA entzogen (SOFA, eingeleitet, Rollenentzug ↗) · Konto im System anlegen lassen (System, eingeleitet) · Sonstige |
| Ohne deckende Rolle | Deckende Rolle vergeben (SOFA, eingeleitet, Rollenvergabe ↗) · Zugang in SOFA entzogen · Sonstige |
| Abgeglichen, über ⚠ (U22) | keine Vorschläge, nur „Maßnahme zur Auffälligkeit“ (frei, Status wählbar) |

- Ein allgemeines „Bestätigt“ gibt es nicht. Bei schweren Befunden ist eine Maßnahme Pflicht. „Kein Missstand“
  (`CONFIRMED`) gibt es nur, wo ein harmloser Grund typisch ist, und dann mit diesem Grund als Option.
- „Sonstige“ steht in jeder Klasse, damit kein Fall ohne passende Maßnahme bleibt; der Status ist dort frei zu wählen.
- Entzug angefragt: Die Löschung ist mit der Entzugsaufgabe schon beauftragt. „Löschung im System beauftragt“ wäre
  deshalb irreführend. Gefragt ist der Stand: erledigt (die Liste ist älter), noch offen, oder der Entzug wurde
  zurückgenommen. Der Stand folgt aus der Maßnahme, ein Umschalter entfällt. Nachfassen geht über ✉ (U20).
- Beleg (optional, max. 60 Zeichen): Prozess-ID aus SOFA oder Ticketnummer beim Systembetreiber. Damit ist E4
  „Prozess-ID als Beleg“ beantwortet, ohne Verknüpfung zu Prozessen.
- Schnellzugriffe öffnen den bestehenden Dialog in der Userverwaltung in einem neuen Tab, Person und Rolle
  vorgewählt: Deep Link `/users?user_id=<id>&action=<skill|revoke|change|offboarding|temporary>&role_id=<id>`
  (`SofaContract.userLink`). Erst öffnet das Panel, dann der Dialog, wenn Recht und Personenstatus ihn erlauben
  (`SOFA-FN-RL`, `-RMRL`, `-ROLE`, `-OFFB`, `-TMPR`); sonst bleibt nur das Panel. `role_id` setzt die Rolle vor, wenn
  sie in der Auswahl steht (Rollenkontrolle: die geprüfte Rolle, Prozesskontrolle: die Rolle des Prozesses). Im Mock
  meldet das Fenster nur den Link, die Mock-Personen gibt es in SOFA nicht.
- Aufgaben-Links (`#1234`) öffnen `/tasks?task=<id>` in einem neuen Tab (`SofaContract.taskLink`): das
  Aufgabenmodal, unabhängig von Filter und Suche. Steht die Aufgabe nicht in der geladenen Übersicht, meldet die
  Seite „Aufgabe #id ist hier nicht sichtbar.“
- Namen korrigiert SOFA nicht: Es gibt keine Route dafür, Namen kommen aus On- und Rehire.

### U14 Kennung zuordnen

- Eine offene Zeile „nur in Liste“ lässt sich einer offenen Zeile „nur in SOFA“ zuordnen und umgekehrt. Die
  Option „Kennung zuordnen“ erscheint nur, wenn es solche Gegenstücke gibt; sie zeigt die Kandidaten, die
  ähnlichsten zuerst (gleicher Vor- oder Nachname, gemeinsamer Anfang der Kennung), passende als „Vorschlag“.
- Eine Zuordnung ist immer eine Abweichung. Nach der Wahl des Gegenstücks fragt SOFA „Fehler in SOFA | System“: SOFA
  heißt „Kennung in SOFA korrigiert“ (behoben), System heißt „Kennung im System korrigieren lassen“ (eingeleitet). Beide Positionen bekommen dieselbe Bewertung und erscheinen als eine
  Zeile mit `⇄`. Zurücksetzen löst beide.
- Mit `SOFA-FN-EDITACC` korrigiert ein Häkchen („Kennung in SOFA auf … ändern“, vorbelegt) die Kennung direkt über die
  bestehende Kennungskorrektur, mit dem Kommentar als Begründung. Die eingefrorenen Belege bleiben unverändert. Im
  Mock nur als Meldung.

### U15 Listenschema

- Spalten `Kennung` (Pflicht), `Nachname`, `Vorname`; `Name` als kombinierte Spalte bleibt erlaubt (Vergleich über
  Wortmengen). Weitere Spalten werden ignoriert und gemeldet.
- Namen werden verglichen, eine Abweichung ist nur ein Hinweis (Umlaut-Schreibweisen gelten als gleich).
- Status (aktiv/gesperrt) und Personalnummer sind bewusst nicht im Schema. Gesperrte Konten soll der Fachbereich
  nicht exportieren; das gehört in die Anleitung. Beides bleibt additiv möglich.
- Eine Liste aus einer Schnittstelle statt eines Uploads ist später eine zweite Quelle desselben Belegs; der Kopf
  zeigt dann den Lieferanten statt des hochladenden Prüfers. Nicht vorgebaut.

### U16 Upload und Ersetzen

- Ohne Liste zeigt das Fenster nur die Upload-Karte: Datei, Stand der Liste (Pflicht, nicht in der Zukunft),
  Spaltenhinweis in einer Zeile, Vorlage als CSV. Fehler stehen darunter mit Zeilennummer.
- „Liste ersetzen“ sitzt im ⋯-Menü des Kopfes, neben „Liste herunterladen“. Der Dialog nennt vorab, wie viele
  Bewertungen verworfen werden, der Knopf ist dann rot. Kommt trotzdem `409 decisions_exist` (jemand hat inzwischen
  bewertet), nennt SOFA die Zahl und fragt erneut.
- Der Kopf zeigt „ersetzt n×“; die Ersetzungen gehören in den Nachweis (Backend-Request).

### U17 Kopf, Abschluss, Nachweis

Ziel: Auf einem Laptop (1366×768) soll die Tabelle den größten Teil der Höhe bekommen. Vorher waren dort nur
4 Zeilen sichtbar, jetzt etwa 8.

- Kopf in einer Zeile wie bei den Verwaltungsseiten: Eyebrow und Gegenstand, Suche; rechts ⓘ Laufinfos, Drucken und
  ⋯ als runde Buttons. Kein Statusbadge (Dialog 20.11.2026); nur bei Einsicht der Chip „Einsicht“.
- Eyebrow über dem Titel: nur Kontrollart und Kennung. Im Mock steht dort am Ende der Persona-Umschalter.
- Filterzeile: links die Schnellfilter (brechen nie um, scrollen bei wenig Platz seitlich), rechts der Fortschritt
  (U21) und „Abschließen“ als runder Button. Der Button ist inaktiv, bis nichts mehr offen ist; die Blocker stehen
  im Tooltip.
- Abgeschlossen: statt Fortschritt und Abschließen ein grünes Badge „✓ Erledigt <Datum>“. Es öffnet den technischen
  Nachweis: abgeschlossen von/am, Kommentar, Siegel mit Prüfstatus, Prüfsummen der Belege und der Liste (je mit
  Kopierknopf) und „Nachweis herunterladen (ZIP)“: `nachweis.json` (versiegelte Gesamtfassung), `positionen.csv`,
  `siegel.txt` und die Originalliste unter `liste/`.
- Hinter ⓘ (Popover): Verantwortung (Prüferrolle), Fälligkeit (rot mit „n Tage überfällig“), Liste (Stand,
  Zeilen), Datei, hochgeladen von/am (ersetzt n×), SOFA (Konten, Ressource), Lieferant, Bearbeitung.
- Der Link „n Pflichtpositionen offen“ entfällt, weil er den Filter „Offen“ doppelt.
- ⋯: Liste herunterladen, Liste ersetzen.
- Abschließen öffnet einen Dialog mit Zusammenfassung (Pflicht, Abweichungen davon eingeleitet, Stand) und
  optionalem Kommentar. Danach ist dieselbe Seite die Lesefassung.
- Drucken setzt Filter und Suche zurück und druckt alle Positionen. Über der Tabelle stehen alle Laufinfos
  (Eyebrow, Popover und Umfang, Siegel vollständig), unter jeder Bewertung Maßnahme, Beleg, Kommentar und Bearbeiter.
- Einsicht (`SOFA-PAGE-CTRL` ohne Prüferrolle): dieselbe Seite lesend mit Chip „Einsicht“.

### U18 Mitwirkung anfragen

- Im ✉-Menü der Zeile (U12) steht je übrigem Inhaber von Prüferrolle und Vertretung ein Eintrag „Mitwirkung:
  <Name>“. Eine Anfrage geht an genau eine Person; schon Angefragte tragen „(angefragt)“.
- Hat der Empfänger kein eindeutiges Postfach (`422 recipient_no_mailbox`) oder ist der Versand abgeschaltet
  (`503 mail_disabled`), nennt der Dialog das unter dem Text.
- Der Dialog hat einen Umschalter „Diese Position | Ganze Kontrolle“. Er ändert Betreff, festen Text und Link:
  - Position: „Mitwirkung an einer Position: <Kontrolle>“, „<Name> bittet dich um Mitwirkung an einer Position der
    Kontrolle <KTR-…>.“, Link `/iks/<run_id>?item=<item_id>` (öffnet das Fenster, klappt die Position auf).
  - Kontrolle: „Mitwirkung: <Kontrolle>“, „<Name> bittet dich um Mitwirkung an der Kontrolle <KTR-…>.“, Link auf das
    Fenster.
- Nachrichten haben immer einen festen, nicht bearbeitbaren Block vorne (grau, gestrichelt abgesetzt) und darunter
  optional eigenen Text (bis 1000 Zeichen). Der feste Block enthält keine Daten der Position; was der Prüfer selbst
  schreibt, verantwortet er.
- An der Position steht danach „Angefragt · T. Wendt“; Schnellfilter „Angefragt“. Eine Anfrage zur ganzen
  Kontrolle markiert keine Position.

### U19 Folgen der Entscheidungen U7 und U8

- Eigener Tab: Die Übersicht öffnet `/iks/<run_id>` mit `window.open(url, "sofa-control-<id>")`. Damit gibt es
  keine Rückmeldung an die Übersicht; sie zeigt neue Stände erst nach dem Neuladen bzw. dem nächsten Öffnen des
  Panels. Im Kontrollfenster selbst wirkt jede Bewertung sofort auf Kopf und Zähler.
- Gleichzeitiges Bewerten (E5) überschreibt ohne Konfliktprüfung; maßgeblich ist der letzte Stand mit Bearbeiter.
  Eine Aktualisierung fremder Bewertungen im offenen Fenster gibt es nicht (Neuladen).
- Speichern sofort: Es gibt keinen Speichern-Zustand der Seite. Gewarnt wird nur bei einem Kommentarentwurf, der vom
  gespeicherten Stand abweicht, oder bei einer laufenden Anfrage. Das Zuklappen einer Zeile mit Entwurf fragt nach.

### U20 Aufgaben, Erinnerung und Notizen

- Positionen verweisen auf Aufgaben: die Aufgabe, die den Zugang eingerichtet hat, und die laufende oder letzte
  Aufgabe am Konto (Entzug, Einrichtung, Offboarding).
- In den Details stehen Aufgaben nur als Information im Verlauf: Nummer, Bezeichnung, Backlog, Stand (offen, in
  Bearbeitung bei …, erledigt von …). Die Nummer ist ein Link, wenn der Prüfer den Backlog sieht. SOFA prüft das mit
  den Backlogs aus `/sofa/me` (`accessible_backlogs`, `has_all_backlog_access`). Sonst nennt der Tooltip den Backlog.
- Erinnern steht im ✉-Menü der Zeile, sobald am Konto eine offene Aufgabe hängt, unabhängig von der Sichtbarkeit.
  Empfänger sind der Bearbeiter, wenn die Aufgabe übernommen ist, sonst alle des Backlogs. Fester Block „Erinnerung
  aus Kontrolle <KTR-…>: bitte erledigen, fällig <Datum>.“, dazu eigener Text. Block und Text stehen danach auch als
  Notiz in der Aufgabe; zusammen höchstens 255 Zeichen (`task_logs.comment`), der Zähler zeigt den Rest.
- Den festen Block baut der Server; SOFA zeigt ihn als Vorschau. Ist der Text zu lang, nennt `422 too_long` mit
  `limit` die erlaubte Länge des eigenen Texts (P5).
- Schnellzugriffe (Rollenvergabe, Rollenentzug …) öffnen den bestehenden Dialog direkt in einem neuen Tab. Eine Notiz
  für die neue Aufgabe gibt es nicht (SD-API K2: Rollenentzug und Wechsel legen ihre Aufgaben erst am Meilenstein
  an); den Bezug dokumentiert der Beleg (Prozess-ID).

### U21 Fortschritt über alle Positionen

- Die Leiste zählt alle Positionen, nicht nur die Pflicht: „erledigt / gesamt“, z. B. 70 / 76. Offen sind die
  fehlenden. Zugeordnete Paare zählen als eine Position.
- Je Status ein Segment in den Farben der Statussymbole (U12): abgeglichen (hellgrün), kein Missstand (grün),
  behoben (orange), eingeleitet (lila), Befund ohne Pflicht (blau). Offen ist der ungefüllte Rest. Der Tooltip
  nennt die Zahlen je Segment.
- Bei aktivem Schnellfilter oder Suche leuchten die Anteile der gezeigten Positionen, der Rest wird blass. Beim
  Filter „Offen“ leuchtet der Rest rot.
- Die Leiste rechnet SOFA aus den Positionen, ohne neues Feld im Contract. `progress.required/decided` am Lauf
  bleibt für die Übersicht.

### U22 Auffälligkeit erfassen

- ⚠ an einer abgeglichenen Zeile (unauffällig oder Namenshinweis). Der Abgleich konnte das Problem nicht
  klassifizieren, deshalb wird es zuerst beschrieben: Unter der Zeile erscheint ein Textfeld „Was fällt auf?“ mit
  „Als offen markieren“.
- Danach ist die Position Pflicht und offen (rot, Zeichen `!`, zählt im Fortschritt als offen und blockiert den
  Abschluss). Die Bearbeitung öffnet direkt die Angaben: Es gibt keine Vorschläge, nur eine frei beschriebene
  Maßnahme mit eingeleitet/behoben, Beleg und Kommentar.
- Die Auffälligkeit steht als Zitat über der Bearbeitung und in den Details (wer, wann, Text). In der Bearbeitung
  lässt sie sich zurücknehmen; dann entfällt auch ihre Bewertung und die Zeile ist wieder abgeglichen.
- Schnellfilter „Befunde“ enthält erfasste Auffälligkeiten, „Unauffällig“ nicht mehr.

## Kontrollfenster der Prozesskontrolle (Dialog 23.11.2026)

Die Prozesskontrolle prüft je Quartal alle Prozesse mit Entzugsaufgaben (SD-API-Plan 6.2): Offboarding,
Rollenentzug, Abteilungswechsel (`CHANGE`, wie in SOFA sonst auch), Ablauf temporärer Rollen, Rücknahme. Das Fenster nutzt Kopf, Filterzeile, Fortschritt,
Bearbeiten, Nachrichten, Abschluss und Druck der Systemkontrolle. Eigen sind Tabelle, Details, Katalog und die
gemeinsame Bewertung. Einen Diff gibt es nicht, weil alle Daten aus SOFA kommen.

### U23 Eine Zeile je Prozess

- Titel „Entzüge Q3/2026“ (Gegenstand und Prüfzeitraum). Im ⓘ stehen Zeitraum, Prozesse je Art, Zahl der Entzüge und
  der Stand der Daten (Einfrierzeitpunkt).
- Eine Tabelle im Tabellendesign des Kontrollfensters (U11), Kopf blau mit „Entzugsprozesse“ und dem Umfang
  („37 Prozesse · 162 Entzüge“). Spalten:
  - **Prozess:** Art und Nummer, darunter Rolle bzw. Wechsel und Auslöser.
  - **Person:** mit PNR und Austritt.
  - **Frist:** Stichtag mit Bedeutung (Austritt, Entzug, Wechsel, Ablauf), „unbekannt“ rot.
  - **Entzüge:** je Entzugsaufgabe ein Kästchen, darunter „7/8 erledigt · 2 verspätet“.
  - **Prüfung:** „Vorgeprüft“ oder der Befund mit Maß („bis 3 T verspätet“, „seit 23 T offen“), nach der Bewertung
    deren Ergebnis.
- Die Kästchen sind die schnellste Antwort auf die Hauptfrage, ob fristgerecht entzogen wurde: grün fristgerecht,
  orange verspätet, rot zum Stichtag offen und überfällig, grau ohne Frist, blass durchgestrichen storniert.
- Status links und Aktionen rechts wie U12. Das Häkchen heißt hier „Vorgeprüft“.
- Schnellfilter: Offen, Befunde, Abweichungen, Vorgeprüft, dazu Übertrag, Angefragt und Eigenbeteiligt, wenn es
  welche gibt. Die Suche läuft über Person, PNR, Prozessnummer, Art, Auslöser, Rolle, Ressource, System und Backlog.
- Standardsortierung: offene Befunde nach Klasse (offen und überfällig, abgebrochen, Frist unbekannt, verspätet),
  dann bewertete, dann vorgeprüfte. Die Spalte „Entzüge“ sortiert die am stärksten verspäteten nach oben.
- Chips am Prozess: „Übertrag“ (offener Entzug mit Frist vor dem Zeitraum), „Selbst ausgelöst“ bzw. „Eigener Prozess“
  (E3, nur Markierung).

### U24 Vorprüfung statt Blindbestätigung

- Ohne Befund ist ein Prozess **vorgeprüft**. Er zählt im Fortschritt als erledigt (Segment „Vorgeprüft“) und braucht
  keinen Klick. Mit dem Abschluss gilt er als bestätigt. Der Abschlussdialog nennt „n vorgeprüft, mit dem Abschluss
  bestätigt“. Im ZIP steht er als `PRECHECKED` mit Abschließendem und Zeitpunkt. Eine eigene Sammelbestätigung gibt
  es nicht (Dialog 23.11.2026).
- Was geprüft wurde, steht in den Details als **Vorprüfung**, je Punkt mit ✓, ✗ (Befund) oder ⚠ (Hinweis):
  - **Frist:** ermittelbar („Austritt 15.08.2026“).
  - **Angelegt:** wann, und wie viele Tage vor der Frist. Ein Prozess, der nach der Frist angelegt wurde, ist ein
    Hinweis „n Tage nach der Frist“, kein eigener Befund. Er erklärt eine Verspätung: Die Meldung kam zu spät,
    nicht die Umsetzung.
  - **Erledigt:** „8 von 8 am …“ bzw. „1 von 6 zum Stichtag offen“.
  - **Fristgerecht:** „alle bis Ende des Stichtags“ bzw. „2 nach Fristende erledigt, bis 3 Tage“.
  - **Abgebrochen / Abgelöst:** mit Bearbeiter und Begründung bzw. dem übernehmenden Prozess.
- Ein Rollenentzug, der durch ein Offboarding derselben Person abgelöst wurde (`SUPERSEDED`), ist vorgeprüft. Die
  Vorprüfung verlinkt auf das Offboarding, das als eigene Position mitgeprüft wird. Nur ein manueller Abbruch ist ein
  Befund (Backend-Request 13).
- ⚠ Auffälligkeit erfassen gilt an vorgeprüften Zeilen wie U22.

### U25 Details: Vorprüfung und Entzüge

- Links, unter Prozess und Person: Vorprüfung, darunter Auslöser (mit Zeitpunkt) und Rolle bzw. Wechsel.
- Rechts, unter den übrigen Spalten: die Entzüge als Liste mit Kästchen, System · Ressource, Aufgabennummer (Link,
  wenn der Backlog sichtbar ist, U20), Backlog, BOT; Frist; erledigt am, von wem bzw. BOT, Verspätung als Chip
  „+3 T“. Ein BOT-Entzug, der manuell abgeschlossen wurde, trägt „manuell“ mit der Notiz im Tooltip.
- Offene Entzüge zeigen den Stand zum Stichtag („offen“, „in Bearbeitung bei …“, „23 T überfällig“) und darunter
  den Stand **heute** („heute: erledigt 04.10.2026“ bzw. „heute: weiter offen“, Backend-Request 13).
- **Verlauf je Entzug** (Dialog 23.11.2026): Ein Klick auf einen Entzug öffnet seinen Verlauf (`task_logs`) in einem
  kleinen Modal. Das flache Verlaufssymbol am Zeilenende (`ui-flat-button`, ohne Rahmen) erscheint beim Überfahren;
  ohne Hover (Touch) steht es immer da. Geladen wird beim ersten Öffnen, danach aus dem Zwischenspeicher.
  - Kopf: Aufgabennummer, Kästchen, System · Ressource, Backlog, Frist und Verspätung bzw. Überfälligkeit.
  - Zeitleiste wie im Aufgabenmodal: Tagestrenner, Punkte an der Linie, Bearbeiter fett mit Aktion darunter,
    Uhrzeit rechts, Notizen als Blase. Einträge: angelegt, übernommen, freigegeben, per Mail beauftragt (an, Betreff),
    Automatisierung gestartet bzw. fehlgeschlagen (rot, mit Grund), Notiz, erledigt, storniert.
  - Dazu zwei Trenner: **Frist** (rot gestrichelt, Ende des Stichtags) und **Stichtag der Kontrolle** (blau, nur wenn
    der Entzug offen war oder danach noch etwas geschah). Punkte und Uhrzeiten nach der Frist sind orange, Einträge
    nach dem Stichtag blasser (Stand heute).
  - So lässt sich eine Verspätung ohne Rückfrage einordnen: spät übernommen, im Urlaub zurückgegeben, Bot-Fehler,
    Dienstleister rechtzeitig beauftragt, aber spät bestätigt, oder der Prozess wurde erst nach der Frist angelegt.
- Darunter Bewertung wie U12 (Befund → Maßnahme/Ergebnis → Kommentar). Vorgeprüfte Prozesse haben keinen
  Bewertungsteil.
- Weil die Zeile nur Kennzahlen zeigt, stehen Vorprüfung und Entzüge auch **beim Bearbeiten** über dem Editor. Der
  Prüfer entscheidet mit den Belegen vor Augen.

### U26 Erst den Befund einordnen, dann die Maßnahme

„Spät gemeldet“ ist keine Maßnahme, sondern die Einordnung des Befunds (Dialog 23.11.2026). Bearbeiten hat deshalb
in der Prozesskontrolle zwei andere Schritte als in der Systemkontrolle:

1. **Befund einordnen:** Ursache bzw. Stand als Kacheln, mit Vorschlag aus der Vorprüfung.
2. **Maßnahme:** Kopf „← Einordnung ändern“ mit der Einordnung. Darunter links „Maßnahme“ mit eingeleitet/behoben
   direkt am Label und dem Schnellzugriff, dann Beleg und das Textfeld „Was wurde unternommen?“. Bei „kein
   Missstand“ fehlt der Umschalter, und das Feld heißt „Begründung“.

Die Seiten-Tags nennen die Ursache: **Meldung** (der Prozess kam zu spät) oder **Umsetzung** (der Backlog war zu
spät). In der Systemkontrolle nennen sie SOFA oder das System.

| Befund | Einordnung (Ursache bzw. Stand, Vorbelegung der Maßnahme) |
|---|---|
| Verspätet | Spät gemeldet (Meldung, behoben) · Spät umgesetzt (Umsetzung, behoben) · Sonstige · **Zugang war vorher gesperrt** (kein Missstand) |
| Offen, überfällig | Inzwischen erledigt (behoben) · Weiter offen (eingeleitet) · Entzug zurückgenommen (behoben) · Sonstige |
| Abgebrochen | Abbruch unbegründet (eingeleitet, Rollenentzug ↗) · Sonstige · **Abbruch begründet** (kein Missstand) |
| Frist unbekannt | Spät gemeldet · Spät umgesetzt · Sonstige · **Frist geprüft, eingehalten** (kein Missstand) |

- Bei einer Verspätung ist der Zugang schon weg. Vorbelegt ist deshalb „behoben“. „Eingeleitet“ heißt: Eine
  Maßnahme gegen Wiederholung läuft (Beleg: Ticket).
- Bei „Offen, überfällig“ folgt der Status aus dem Stand wie bei „Entzug angefragt“ (U13) und steht als Chip am
  Label. „Kein Missstand“ gibt es dort nicht, der Zugang bestand über die Frist hinaus.
- **Vorschlag** als Chip an der Kachel: Ist ein Prozess nach der Frist angelegt, ist „Spät gemeldet“ vorgeschlagen,
  sonst „Spät umgesetzt“. Ist ein offener Entzug heute erledigt, ist „Inzwischen erledigt“ vorgeschlagen, sonst
  „Weiter offen“.
- In den Details steht die Einordnung beim Befund („eingeordnet: Spät gemeldet“). Der Schritt „Maßnahme“ zeigt den
  Text mit Stand, Bearbeiter und Beleg. Bei „kein Missstand“ folgen „Ergebnis“ und „Begründung“.

### U27 Gleiche Bewertung für mehrere

- Die erste Kontrolle hat viele gleichartige Befunde (B9: 148 von 291 Entzügen verspätet, alle bei Offboardings).
  Mehrere Befunde lassen sich deshalb gemeinsam bewerten (Dialog 23.11.2026).
- Der Einstieg ist die einzelne Position: Maßnahme wählen, dann steht unter der Maßnahme „Gleiche Bewertung auch für“
  mit allen übrigen **offenen Positionen desselben Befunds** als Chips (Person, Art, „spät angelegt“, Maß). Nichts ist
  vorausgewählt, „alle n“ wählt alle. Chips, deren Vorschlag zur gewählten Maßnahme passt, stehen vorn.
- Der Button heißt dann „Für n speichern“. Jede Position wird einzeln mit Bearbeiter gespeichert, Kommentar und
  Beleg sind gleich. Positionen, die der Server ablehnt, nennt die Meldung.
- Gemeinsam bewerten heißt nicht blind bestätigen: Es geht nur bei Befunden, und es dokumentiert eine Abweichung
  oder einen Grund. Vorgeprüfte Positionen brauchen es nicht (U24).

### U28 Kontakt

- Im ✉-Menü der Zeile stehen:
  - je übriger Person aus Prüferrolle und Vertretung die Mitwirkung (U18);
  - je **offener** Entzugsaufgabe die Erinnerung an Bearbeiter oder Backlog (U20). Ist der Entzug heute erledigt,
    entfällt die Erinnerung.
- Auslöser oder Person anschreiben entfällt in v1 (SD-API K4).
- Schnellzugriff bei „Abbruch unbegründet“: Rollenentzug im neuen Tab, ohne Notiz (U20).

## Kontrollfenster der Rollenkontrolle (Dialog 23.11.2026)

Die Rollenkontrolle rezertifiziert eine Rolle: Stimmt ihr Inhalt, und sind alle, die sie direkt halten, noch
berechtigt? Das Fenster nutzt Kopf, Filterzeile, Fortschritt, Editor, Nachrichten, Abschluss und Druck des Gerüsts.
Eigen sind die Tabelle der Zuweisungen, die Prozesskarten daneben, die Leiste „Rolleninhalt“ und das Bestätigen als
Auswahl.

### U29 Alle Zuweisungen in einer Tabelle

- Titel ist die Rolle („Skill Beschwerde“). Im ⓘ stehen Zeitraum, Rollentyp mit Vererbung („erbt von Führungskraft →
  Backoffice → Mitarbeiter“), Zuweisungen („35 aktuell · 6 neu · 2 entzogen“), Paket, Zahl der Prozesse, Vertretung
  mit Inhabern und offenen Positionen sowie der Stand der Daten.
- Kopf „Zuweisungen“ mit Umfang („35 aktuell · +6 · −2“). Spalten: Status (außerhalb), Änderung, Person (PNR,
  Austritt), Hauptrolle · Team, Zuweisung (Status, seit/bis bzw. fällig/entzogen), Prüfung, Aktionen.
- Die Tabelle zeigt alle **direkten** Zuweisungen (6.1): aktive, beantragte und solche mit laufendem Entzug. Dazu
  kommen die **im Zeitraum entzogenen** als Beleg ohne Pflicht. So sieht der Prüfer den ganzen Wechsel im Zeitraum an
  einer Stelle (Wunsch des Nutzers).
- Änderung im Zeitraum wie im Diff der Systemkontrolle: `+` grün und die Zeile leicht grün getönt (im Zeitraum
  zugewiesen), `−` rot, Zeile gedämpft und durchgestrichen (im Zeitraum entzogen).
- Schnellfilter: Offen, Befunde, Neu, Entzogen, dazu Paket (U31a), Eigene und Angefragt, wenn es welche gibt. „Offen“
  zählt nur, was der Betrachter jetzt entscheiden kann. Die Suche läuft über Person, PNR, Hauptrolle, Team und die
  Prozesse der Zeile.
- Standardsortierung: Befunde nach Klasse (Entzug überfällig, Person ausgetreten, Ablauf überschritten,
  Paketänderung nicht umgesetzt, selbst vergeben), dann zu bestätigende (neue zuerst), dann gesperrte, bewertete, laufende Entzüge, entzogene. Die Spalte
  „Hauptrolle · Team“ gruppiert für das Bestätigen nach Team.
- Bei vielen Zeilen bleiben die Aktionen unauffälliger Zeilen verborgen, bis man die Zeile überfährt (Touch: immer
  sichtbar).

### U30 Prozesse als Karten neben der Tabelle

- Rechts neben der Tabelle steht die Spalte „Prozesse im Zeitraum“. Jeder Prozess mit Wirkung auf die Rolle ist eine
  Karte auf Höhe seiner Zeile, mit einer Linie zur Zeile (Wunsch des Nutzers). Überlappende Karten rücken nach unten.
- Karte: Wirkung als Zeichen und Farbkante (`+` vergeben/aktiviert grün, `+` beantragt blau, `−` Entzug angefragt
  orange, `−` entzogen rot, `↺` Entzug zurückgenommen grün, `×` abgebrochen grau, `◷` geplant lila), Art und Nummer,
  Datum, Person, Wirkung („aktiviert · Schulung 16.07.2026“), Auslöser. Chip „selbst“, wenn die Person sich selbst
  vergeben hat.
- Überfahren hebt Karte, Linie und Zeile gemeinsam hervor. Ein Klick auf die Karte klappt die Zeile auf und markiert
  den Prozess im Verlauf.
- Prozesse sind **Beleg an der Zuweisung, keine eigene Pflichtposition** (Dialog 23.11.2026, abweichend von 6.1).
  Bewertet wird die Zuweisung, auf die der Prozess gewirkt hat. Sonst stünde bei der ersten Kontrolle (Migration,
  B7) fast jede Zeile doppelt in der Pflicht.
- Unter 1280 px Breite entfällt die Spalte. Die Zeile zeigt dann die Zahl ihrer Prozesse (↺ n), der Verlauf steht in
  den Details.

### U31 Rolleninhalt als Leiste

- Am linken Fensterrand angedockt ein Reiter „Rolleninhalt“ wie die Leiste „Zurückgestellt“ der Aufgabenseite
  (Dialog 23.11.2026: nicht schwebend am Tabellenbereich): Stand der
  Position (roter Ring offen, Symbol nach Bewertung), Zahl der Ressourcen, Zahl der Änderungen im Zeitraum (±n).
- Aufgeklappt legt sich ein deckendes Panel über die Tabelle: Kopf mit Rolle, Typ und Vererbung; „Änderungen im
  Zeitraum“ (Ressource, System, Typ, wann, von wem, „an Backoffice, geerbt“ bei Änderungen an Vorfahren); „Paket“
  nach System gruppiert mit Typ, Bereitstellung, Kennung und „von <Elternrolle>“. Im Zeitraum hinzugekommene
  Ressourcen grün mit `+`, entfernte durchgestrichen mit `−`.
- Paketänderungen im Mock: Skill Beschwerde (`akademie`, eigene Rolle: eine Ressource entfernt, eine hinzugefügt) und
  alle Kinder von Backoffice, z. B. Verwaltungsleitung oder Akademieleitung (Änderung an der Elternrolle, geerbt).
- Unten die Bewertung der Position `CONTENT`: „Inhalt bestätigen“ oder „Auffälligkeit erfassen“ (U22), danach
  Maßnahme „Paketänderung“ oder „Sonstige“. Bewertung, Ändern und Zurücksetzen stehen im Panel.

### U31a Kam die Paketänderung bei allen an? (Dialog 23.11.2026, neu gefasst 24.11.2026)

Eine Paketänderung wirkt auf alle, die die Rolle schon vorher hatten. Die Kontrolle prüft deshalb nicht die
Historie je Änderung, sondern beim Einfrieren den Stand: Was würde die Paket-Neubewertung für R jetzt tun (Probelauf,
finales Konzept 3.1 mit SD-API K1)?

- Je Zuweisung die **Drift** (`package_drift`): eine Ressource **fehlt** (`GRANT`) bzw. ist **noch vorhanden**
  (`REVOKE`), oder sie wurde **übersprungen**, weil sie in einem offenen Prozess hängt (mit dessen Aufgabe).
- Personen, die die Neubewertung ganz überspringt (Rolle beantragt, Entzug geplant, Offboarding), haben keine Drift.
  Ein laufender Nachzug ist keine Drift.
- **Fehlt** ist Befund an der Zuweisung: „Paketänderung nicht umgesetzt“ („Chat-Vorlagen Beschwerde nicht vergeben“
  bzw. „… nicht entzogen“). Maßnahmen: „Nachzug beauftragt“ (eingeleitet, Vorschlag) oder „Inzwischen umgesetzt“
  (behoben, fest), „Sonstige“. Kein „kein Missstand“: Wer die Rolle hat, soll ihr Paket haben.
- **Übersprungen** ist ein Hinweis ohne Befund („Paket: übersprungen“ unter der Prüfung).
- In der Leiste steht unter „Paket bei den Inhabern“ je Ressource die Bilanz („2 fehlt · 1 übersprungen“), ohne
  Drift „Bei allen Inhabern vollständig“. „Betroffene zeigen“ schließt die Leiste und setzt den Schnellfilter
  **Paket** (alle Zeilen mit Drift).
- Die Details zeigen unter „Paket“ je Ressource den Stand, bei „übersprungen“ mit Aufgabennummer.
- Die Drift umfasst auch ältere Änderungen. Das ist gewollt.
- Weil eine ausgelassene Neubewertung viele Bestandsinhaber gleichzeitig trifft, gibt es wie in der
  Prozesskontrolle „Gleiche Bewertung auch für“ (U27) für offene Positionen mit demselben Befund.
- Mock: Skill Beschwerde (`akademie`): Altvorlagen bei einer Person noch vorhanden, Chat-Vorlagen fehlen bei zweien,
  bei einer übersprungen (offener Prozess).

### U32 Bestätigen als Auswahl (Rezertifizierung)

- Unauffällige Zuweisungen sind **Pflicht** und werden bestätigt. Anders als in der Prozesskontrolle (U24) gelten
  sie nicht mit dem Abschluss als bestätigt (Dialog 23.11.2026): „Kein technischer Befund“ heißt nicht „Person ist
  noch berechtigt“. Genau diese Aussage ist die Rezertifizierung (O5).
- In der Statusspalte steht je zu bestätigender Zeile ein Kästchen, im Tabellenkopf „Alle gezeigten wählen“
  (berücksichtigt Filter und Suche). Umschalt-Klick wählt einen Bereich. Unten erscheint die Leiste „n ausgewählt ·
  n bestätigen · Auswahl aufheben“.
- Jede Position wird einzeln mit Bearbeiter gespeichert (`decisions/bulk` mit `CONFIRMED`, SD-API K6). Eigene
  Positionen und solche ohne Pflicht meldet die Antwort je Position; Positionen mit Befund lassen sich nicht wählen. Einzeln bestätigen geht auch in den Details („Bestätigen“).
- Bestätigt heißt im Symbol-Tooltip, in der Spalte Prüfung und im Nachweis „Bestätigt“, nicht „Kein Missstand“.
- Wer eine Zuweisung nicht bestätigen will, erfasst eine Auffälligkeit (⚠, U22, „Was spricht gegen die
  Zuweisung?“). Danach folgt die Maßnahme.

### U33 Befunde und Maßnahmen

Der Befund steht fest (Abgleich), gewählt wird die Maßnahme mit Stand eingeleitet/behoben am Label (wie U13).

| Befund | Maßnahmen (Vorbelegung) | Kein Missstand |
|---|---|---|
| Person ausgetreten (`INACTIVE_PERSON`) | Rollenentzug ↗ (eingeleitet) · Offboarding ↗ · Sonstige | – |
| Ablauf überschritten (`TEMPORARY_EXPIRED`) | Rollenentzug ↗ · Ablauf verlängert (behoben, Temporäre Rolle ↗) · Sonstige | – |
| Entzug überfällig (`REVOCATION_OVERDUE`) | Inzwischen entzogen (behoben) · Entzug weiter offen (eingeleitet) · Entzug zurückgenommen (behoben) · Sonstige; Stand fest, Vorschlag aus dem Stand heute | – |
| Selbst vergeben (`SELF_INITIATED`) | Rollenentzug ↗ · Sonstige | Vergabe abgestimmt (mit Begründung) |
| Paketänderung nicht umgesetzt (`PACKAGE_NOT_APPLIED`, U31a) | Nachzug beauftragt (eingeleitet) · Inzwischen umgesetzt (behoben, fest) · Sonstige; gemeinsam bewertbar | – |
| Auffälligkeit an einer Zuweisung | Rollenentzug ↗ · Sonstige | – |
| Auffälligkeit am Inhalt | Paketänderung · Sonstige | – |

- **Hauptrollen** werden nicht einfach entzogen (6.1). Statt „Rollenentzug“ bietet der Katalog „Abteilungswechsel“
  bzw. „Offboarding“, der Editor nennt „Korrektur über Abteilungswechsel oder Offboarding“, die Details ebenso.
- Ein laufender Entzug vor dem Stichtag ist keine Pflicht (blau, „Entzug läuft“). Nach dem Stichtag wird er Befund.
  Erinnern an die Entzugsaufgabe geht über ✉, solange sie heute offen ist.
- `SELF_INITIATED` hängt an der Zuweisung, die der selbst ausgelöste Prozess gesetzt hat (U30).

### U34 Eigene Positionen und Vertretung (neu gefasst 24.11.2026)

- Betroffen ist, wer die Zuweisung hält oder einen ihrer Prozesse im Zeitraum ausgelöst hat. Die Zeile zeigt den
  Chip „Eigene“ bzw. „Selbst ausgelöst“, links ein graues Schloss (grau = blockiert), in der Spalte Prüfung „Eigene
  Position“ mit den Entscheidern. Kästchen, ✎ und ⚠ fehlen.
- Entscheiden dürfen alle übrigen Inhaber von Prüferrolle und Vertretung. Bleibt niemand übrig, ist die Position
  ohne Entscheider (`no_decider`, Abschlussblocker); eine weitere Stufe gibt es nicht.
- Die Einordnung in den Details nennt die Entscheider mit Namen. Über ✉ lässt sich die Mitwirkung anfragen.
- Die **Vertretung** sieht dasselbe Fenster mit dem Chip „Vertretung“ und hat dieselben Rechte wie der Prüfer, auch
  Abschließen.
- Im Fortschritt bilden eigene Positionen ein graues Segment „Bei anderen“. Sie sind nicht erledigt, aber der
  Betrachter kann sie nicht erledigen.

### U35 Details einer Zuweisung

- Links „Zuweisung“: Status, zugewiesen am, Ablauf, entzogen am, Entzug fällig, Entzugsaufgabe mit Stand heute,
  Person (PNR, Hauptrolle, Team), Austritt, bei Hauptrollen der Korrekturhinweis.
- Rechts „Verlauf im Zeitraum“ als Zeitleiste (wie U12): „Zugewiesen … vor dem Zeitraum“ und je Prozess Art, Nummer,
  Wirkung, Auslöser, Stand, Aufgaben, bei Abbruch die Begründung.
- Darunter die Bewertung wie U12. Entzogene Zuweisungen und laufende Entzüge haben keinen Bewertungsteil.

### U36 Abschluss und Nachweis

- Abschlussdialog: Pflicht entschieden, Abweichungen, „Bestätigt n Zuweisungen ohne Befund“, Stand des Rolleninhalts.
- Druck: Laufinfos, Rolleninhalt mit Änderungen und Paket, dann alle Zuweisungen mit Bewertung. Prozesskarten und
  Leiste entfallen.
- ZIP: `positionen.csv` mit Position, Art, Person, PNR, Status, Änderung, Befund, Bewertung, Maßnahme, Beleg,
  Kommentar, Bearbeiter.

## Offene Punkte

Am 23./24.11.2026 entschieden, siehe [control-system-final.md](control-system-final.md): Akademie-Fall über die
Vertretung (Prüfer der Prüferrolle mit vollen Rechten, ersetzt E2 und die Ersatzrolle je Position, S9),
Bestätigen ohne Gruppenbegrenzung, Prozesse im Druck über die Zeilen, Übertrag und Mitwirkung für mehrere ohne v1
(Abschnitt 7); Kacheln, Deep Links, Etappen 2 und 4 sind Integrationsaufgaben (Abschnitt 8). Der Text unten ist der
Stand davor.

- **Akademie-Fall (nach dem Mock klären):** Plant die einzige Akademieleitung selbst eine Schulung,
  entscheiden nach E2 die anderen Führungskräfte. Fachlich können sie das nicht. Diskutierte Varianten:
  - optionale Vertretungsrolle an der Prüferrolle (z. B. Akademieleitung → Coach), nur für eigenbetroffene
    Positionen;
  - Coach-Rolle als verantwortliche Rolle mit der Akademieleitung als Rückfall;
  - Coaches prüfen sich gegenseitig.

  Jede Variante ändert E2 bzw. die Funktionstrennung und braucht eine fachliche Entscheidung.
- Rollenkontrolle (Abnahme offen): Reicht „Alle gezeigten wählen“ gegen Blindbestätigung, oder soll das Bestätigen
  auf eine Gruppe (Team, Hauptrolle) begrenzt werden? Die Prozesse stehen im Druck nur über die Zeilen, nicht als
  eigene Liste.
- Prozesskontrolle: Ein Übertrag könnte die Bewertung aus dem Vorquartal zeigen („Vorquartal: weiter offen,
  Backlog erinnert“). Dafür bräuchte die Position einen Verweis auf die frühere Position.
- Mitwirkung für mehrere Positionen in einer Anfrage (U18).

## Übergabe an Integration und SD-API (Stand 23.11.2026)

Für die Integrationssession und die SD-API-Session. Der Branch `feature/control-system` ist uncommittet. Alles
läuft als Mock auf `sofa-dev` gegen `/api/controls-mock/*`. Die Abnahme durch den Nutzer erfolgt etappenweise:
Übersicht und Systemkontrolle stehen zur Abnahme, die Prozesskontrolle ist als erster Entwurf freigegeben, die
Rollenkontrolle steht nach zwei Runden zur Abnahme (siehe „Stand zur Abnahme“).

**Contract:** Alle Abweichungen vom SD-API-Plan stehen in
[backend-request-control-system.md](backend-request-control-system.md). Das Änderungsprotokoll am Anfang zeigt,
was je Runde neu ist. Die SD-API-Session arbeitet diese Datei in ihren Plan ein und meldet Abweichungen zurück.

**Was am 23.11.2026 dazukam (Prozesskontrolle, UX U23–U28):**

- Kontrollfenster `/iks/<run_id>` für `PROCESS`: eine Zeile je Entzugsprozess, Kästchen je Entzug, Details mit
  Vorprüfung und Entzügen, Verlauf je Entzug im Modal (`task_logs` mit Marken Frist/Stichtag), zweistufiges
  Bearbeiten (Befund einordnen → Maßnahme), gemeinsame Bewertung gleicher Befunde, Kontakt an Auslöser und offene
  Aufgaben.
- Vorgeprüfte Prozesse gelten mit dem Abschluss als bestätigt (keine Sammelbestätigung). Im ZIP stehen sie als
  `PRECHECKED`.
- Für alle Kontrollarten geändert:
  - Im Editor steht eingeleitet/behoben links am Label („Stand“ bzw. „Maßnahme“), nicht mehr rechts im Kopf.
  - Orange für Symbole und Kästchen kommt aus `--ctr-orange`, im hellen Theme heller als `--orange-text`.
  - Kontakt-IDs für Erinnerungen lauten `task:<id>`.
- Das Fenster ist eins für alle Kontrollarten. Die Seite bekommt `control_type` im Seitenkontext
  (`routes/pages.py`) und wählt damit das Modell (`ControlRunModel` bzw. `ControlProcessModel`, beide mit derselben
  Schnittstelle). Tabelle und Details der Prozesskontrolle stehen in einem eigenen Abschnitt von `control_run.js`.
  Spätestens mit der Rollenkontrolle sollte geprüft werden, ob Tabelle und Details je Art in eigene Dateien gehören.

**Was am 23.11.2026 außerdem dazukam (Rollenkontrolle, UX U29–U36):**

- Kontrollfenster für `ROLE`: Tabelle aller direkten Zuweisungen samt im Zeitraum entzogener, Prozesse als Karten
  mit Linie zur Zeile, Rolleninhalt als Leiste links, Bestätigen als Auswahl (`decisions/bulk`), Sperre und Vertretung
  nach E2.
- Contract-Wünsche in Abschnitt 14 der Backend-Request-Datei: Prozesse ohne Pflicht mit `assignment_key`,
  `SELF_INITIATED` an der Zuweisung, entzogene Zuweisungen als Beleg, Payloads, Katalog, Schreibregeln.
- Schnitt im Code: `control_run.js` ist das Gerüst für alle Arten und enthält die Tabelle der Systemkontrolle.
  Prozess- und Rollenkontrolle stehen als Ansicht in `control_run_process.js` bzw. `control_run_role.js` und
  registrieren sich unter `window.ControlRunViews`. Das Gerüst reicht ihnen Zustand, Modell und Bausteine (`kit`),
  die Ansicht liefert Hooks (`body`, `details`, `mark`, `onClick` …, Liste in `control_run.js`). Ein Framework ist es
  nicht. Die Systemkontrolle könnte bei Bedarf genauso herausgezogen werden.
- Rechte je Position: Das Fenster fragt `item.can_decide` statt nur `my_capacity`, weil in der Rollenkontrolle
  eigene Positionen gesperrt sind (Prüferrolle und Vertretung bearbeiten sonst alles, 3.6).
- Die Prozesskontrolle nennt `CHANGE` jetzt „Abteilungswechsel“ wie `SofaContract.PROCESS_TYPE_LABELS`.

**Was die Integration für den Echtbetrieb braucht (SOFA-BFF):**

- Proxy `/api/controls/*` → `/sofa/controls/*` für alle Routen aus `app/routes/controls_mock.py`:
  - Lesen: `runs`, `runs/{id}`, `runs/{id}/items`, `items/{item}/tasks/{task}/logs` (neu), `config`, `config/logs`.
  - Konfiguration: `config` (PUT).
  - Schreiben: `decision` (PUT, DELETE), `decisions/bulk` (neu, auch Bestätigen, K6), `flag` (PUT, DELETE), `assist`,
    `task-reminder` (mit `task_id`), `upload` (POST, GET), `complete`, `runs` (POST,
    manueller Auslöser).
- Nur im Mock:
  - `runs/{id}/sample` (Beispielliste).
  - `runs/{id}/evidence.zip`: Im Echtbetrieb baut der BFF das ZIP aus `/evidence` und `/upload`
    (Backend-Request 11); für die Prozesskontrolle mit den `PRECHECKED`-Zeilen aus 13.5.
- Weiche entfernen: Umleitung ohne `?mock=`, `controls_nav` aus dem Mock, `apiBase` in `controls.js` und
  `control_run.js`. Sichtbarkeit und Zähler kommen aus `/sofa/me` (Backend-Request 5).
- Deep Links (U13, U20) stehen; im Echtbetrieb öffnen Schnellzugriff und Aufgaben-Link einen neuen Tab statt der
  Mock-Meldung.

**Prüfen:**

- Testsuite: `tests/test_controls.py` (Mock und Routen), `tests/controls_model_checks.js` (Modelle, auch per
  `test_controls`). Lauf im `sofa-app`-Image mit dem node des Hosts:
  `docker run --rm -v $PWD:/app -v /usr/local/bin/node:/usr/local/bin/node:ro -v /usr/share/zoneinfo:/usr/share/zoneinfo:ro -w /app sofa-app python -W ignore -m unittest discover -s tests -p 'test_*.py'`.
- Schreibaktionen leben im Serverprozess, für Klicktests `sofa-dev` bzw. den Testserver neu starten.

## Mock

- Aufruf nur auf `sofa-dev`: `/iks?mock=akademie|fuehrung|admin`. Die Persona lässt sich in der
  Werkzeugleiste wechseln.
  - `akademie`: Akademieleitung mit 16 Skill-Läufen. Die selbst geplante Schulung entscheidet eine andere Führungskraft (Vertretung).
    Dazu kommt ein überfälliger Lauf aus dem Vorquartal.
  - `fuehrung`: Verwaltungsleitung. Homeoffice gegenseitig, eigene Leitungsrolle gesperrt, Prozesskontrolle,
    Vertretung beim Skill-Lauf.
  - `admin`: IT mit `SOFA-PAGE-CTRL` und `SOFA-FN-CTRL-ADMIN`. Prüfer zweier Systeme (eines wartet auf die
    Liste), sieht alle Läufe inklusive der Betriebsrats-Läufe ohne Prüfer.
- Kontrollfenster: „Kontrolle öffnen“ bzw. „Nachweis öffnen“ im Panel einer Systemkontrolle, oder direkt
  `/iks/<run_id>?mock=admin`. Szenarien der Persona `admin`:
  - Mail & Office im aktuellen Quartal: alle Abweichungsklassen, Namenshinweise, eigenes Konto, 4 von 10
    entschieden, eine Mitwirkungsanfrage, ein Kennungspaar zum Zuordnen.
  - Verzeichnisdienst im aktuellen Quartal: wartet auf die Liste. Die Upload-Karte bietet im Mock eine gültige
    Beispielliste und eine mit Fehlern zum Herunterladen.
  - Mail & Office und Verzeichnisdienst der Vorquartale: versiegelte Lesefassung mit Druck.
  - Telefonie und Planung: Einsicht (andere Prüferrolle).
- Kontrollfenster der Rollenkontrolle: „Kontrolle öffnen“ im Panel einer Rollenkachel.
  - `akademie`, Skill Beschwerde im aktuellen Quartal: 37 Zuweisungen (6 neu, 2 entzogen), 12 Prozesse, alle vier
    Befundklassen, eine selbst geplante Schulung (entscheidet die Vertretung, Mitwirkung angefragt), ein abgebrochener
    Rollenentzug mit Rücknahme, ein laufender und ein überfälliger Entzug (heute erledigt), Paketänderungen mit Umsetzung bei den
    Bestandsinhabern (U31a: 3 × „Paketänderung nicht umgesetzt“, einmal übersprungen). 14
    Positionen schon bestätigt bzw. bewertet. Die übrigen 15 Skill-Läufe folgen einem allgemeinen Muster, einige
    sind abgeschlossen (Lesefassung).
  - `fuehrung`: Skill Beschwerde als Vertretung (alle Positionen bearbeitbar), Homeoffice (gegenseitig: Petra vergeben von Martin,
    entscheidet Sabine; Martin von Petra bestätigt; abgelaufen, neu, zum Ablauf entzogen), Verwaltungsleitung
    (Hauptrolle mit Vererbung über drei Ebenen und Änderung an Backoffice, eigene Zuweisung gesperrt).
- Kontrollfenster der Prozesskontrolle: „Kontrolle öffnen“ im Panel der Kachel „Entzüge“ (Persona `fuehrung`, als
  `admin` Einsicht).
  - Aktuelles Quartal: 37 Prozesse, 12 Befunde (alle Klassen), 3 davon bewertet. Dazu gehören ein Übertrag, ein
    abgelöster Rollenentzug mit Verweis, zwei selbst ausgelöste Rollenentzüge, zwei nach der Frist angelegte
    Offboardings, ein manuell abgeschlossener BOT-Entzug sowie ein offener Entzug, der heute erledigt ist, und einer,
    der weiter offen ist.
  - Vorquartale: versiegelte Lesefassung.
- Schreibaktionen (Bewerten, gemeinsam Bewerten, Bestätigen, Zuordnen, Upload, Ersetzen, Abschluss, Mitwirkung) wirken prozesslokal je Tag; ein
  Neustart von `sofa-dev` setzt sie zurück.
- Dateien:
  - Daten: `app/control_system_mock.py`, Payloads nach Contract 9 plus Wunschfelder; Positionen, Parser und
    Abgleich der Systemkontrolle in `app/control_items_mock.py`; Positionen der Prozesskontrolle (Drehbuch) in
    `app/control_process_mock.py`, der Rollenkontrolle (Rollenbaum, Paket, Drehbücher) in `app/control_role_mock.py`.
  - Kontrollfenster: `app/templates/control_run.html`; Modelle `control_run_model.js`, `control_process_model.js`,
    `control_role_model.js` (getestet in `tests/controls_model_checks.js`); Gerüst und Systemkontrolle
    `control_run.js`, Ansichten `control_run_process.js` und `control_run_role.js`; `app/static/css/control_run.css`.
  - Mock-Routen: `app/routes/controls_mock.py`, nur bei `APP_ENV=development` eingebunden.
  - Seite: `app/templates/controls.html`, `app/static/js/controls_model.js` (getestet in
    `tests/controls_model_checks.js`), `app/static/js/controls.js`, `app/static/css/controls.css`.
- Die Seite spricht `/api/controls-mock/*`. Für den Echtbetrieb ändert sich nur das Präfix (`/api/controls/*` als
  Proxy auf `/sofa/controls/*`).
- Der manuelle Auslöser wirkt prozesslokal.
- Ohne `?mock=` leitet `/iks` zum IKS-Werkzeug `/reports/iks` um, bis die SD-API liefert. Auf den Mock-Seiten führt
  Admin › Kontrollsystem zur Mock-Übersicht (mit Zähler), sonst wie bisher über `SOFA-TOOL-IKS` zum Werkzeug.

## Ablösung des Provisoriums (SOFA)

Toter Code, **entfernt am 24.11.2026** (vorher per grep ohne Aufrufer bestätigt):

- `app/templates/iks.html` und `app/static/js/iks.js` (leer).
- Die Proxy-Route `POST /api/processes/iks` mit `api_client.trigger_iks_process_report`. Die SD-API-Route
  `/sofa/processes/iks` entfällt dort mit dem Contract (Plan 12.1).

Nach dem Parallelzyklus (SD-API C1, SOFA S2):

- `templates/tools/iks_tool.html`, `static/js/tools/iks.js`, `static/css/iks.css`, `tests/test_iks.py`.
- Routen `/iks`, `/reports/iks`, `/api/iks/catalog`, `/api/iks/reports` (die Exporte ziehen ins Archiv),
  `IKS_REPORT_PERMISSIONS`, `api_client`-Methoden für Catalog und Report-Erzeugung.
- Eintrag `iks` in `workspace_catalog.py`, die Bedingung `SOFA-TOOL-IKS` am Eintrag „Kontrollsystem“ im Admin-Menü
  (`base.html`, Desktop und Mobil; der Eintrag selbst bleibt und führt zur neuen Seite), `SOFA-TOOL-IKS` in `base.js`
  (`getRequiredPageForPath`), `iks` in `LEGACY_REPORT_SLUGS`.
- `docs/iks-access-review.md` wird historisch; das Archiv beschreibt Etappe 2.
- Mock-Weiche: Umleitung ohne `?mock=` und Menüpunkt nur auf der Mock-Seite. An ihre Stelle tritt die
  Sichtbarkeit aus `/sofa/me`.
