"""Mock der IVR-Monatsansicht (nur Entwicklungsinstanz): `/api/reporting/ivr/call-summary?month=…&mock=`.

Die Form folgt dem SD-API-Vertrag aus docs/ivr-monatsansicht.md (`outcomes` je finalem
Ziel/Ergebnis/Servicerufnummer, `days` je Tag/Servicerufnummer). Mengen, Servicerufnummern, Bezeichnungen
der Zieltabelle und Ergebnistexte (Altquelle bis 16.11.2026, NuTSS ab 17.11.2026) folgen dem Realbestand;
Zielcodes und Anteile sind erfunden.
"""
from __future__ import annotations

import calendar
import os
import random
from datetime import date, timedelta

SCENARIOS = ("normal", "gaps", "empty")
NUTSS_SWITCH = date(2026, 11, 17)
SERVICE_NUMBERS = (("0116116", 1.0), ("03040504050", 0.04))

# (Ziel, Bezeichnung, Anteil an allen Calls, Ø IVR-Sekunden, Ø Abschnitte)
_CONNECTED = (
    ("4969130259700", "X Sprachdialog getrennt", 0.56, 96, 1.0),
    *((f"49345570295{n:02d}", "S-Direkt", 0.012, 214, 2.1) for n in range(22)),
    *((f"4930408188{n:02d}", "Axivas", 0.021, 166, 2.0) for n in range(3)),
    ("4934556968210", "S-Direkt - MC Fraud Shield", 0.018, 139, 2.0),
    ("4934556968500", "S-Direkt Notfallabwurf", 0.0012, 122, 2.0),
    ("4930259718000", "Bundesdruckerei", 0.026, 262, 2.2),
    ("4969130259777", "X Fax empfangen", 0.0009, 41, 1.0),
    ("4969660568270", None, 0.0003, 98, 2.0),
)

# Nur 0116116: interne Weiterleitungen (Sammelgruppe „Intern“ in SOFA).
_DNIS_116116 = (
    ("0691302597", "DNIS 18 - 116116", 0.061, 188, 2.4),
    ("0691302598", "DNIS 24 - 116116 (engl.)", 0.029, 175, 2.3),
    ("0691302599", "DNIS 29 - 116116 (ehm. Ausweis)", 0.004, 201, 2.5),
)

# (Ziel, Bezeichnung, Ergebnis Altquelle, Ergebnis NuTSS, Anteil, Ø IVR-Sekunden, Ø Abschnitte)
_NOT_CONNECTED = (
    ("4934557029500", "S-Direkt", "Ziel besetzt", "Ziel hat abgelehnt", 0.0062, 71, 2.0),
    ("4934557029500", "S-Direkt", "Sonstiges(2)", "Ziel hat nicht angenommen", 0.0071, 64, 2.0),
    ("4934557029503", "S-Direkt", "Aufleger A-Teilnehmer", "Verbindungsaufbau abgebrochen", 0.0025, 38, 2.0),
    ("4930259718000", "Bundesdruckerei", "Sonstiges(2)", "Ziel hat nicht angenommen", 0.0009, 58, 2.0),
    ("493040818801", "Axivas", "Ziel besetzt", "Technischer Fehler am Ziel", 0.0003, 52, 2.0),
    ("4934556968210", "S-Direkt - MC Fraud Shield", "Sonstiges(15)", "Ziel nicht gefunden", 0.0001, 27, 2.0),
    ("4969130259700", "X Sprachdialog getrennt", "Aufleger A-Teilnehmer", "Verbindungsaufbau abgebrochen", 0.0008, 12, 1.0),
    (None, None, "Aufleger A-Teilnehmer", None, 0.0006, 9, 1.0),
)

# Nur 03040504050: bekannter IVR-Fehler mit technisch erzeugten Zielen (siehe Servicerufnummern-Vergleich).
_FAULT_030 = ("493040504050123", None, "Sonstiges(15)", "Verbindungsaufbau fehlgeschlagen", 0.0075, 31, 2.0)


def mock_scenario(query_value: str | None) -> str | None:
    """`?mock=normal|gaps|empty` (oder `1`) liefert in der Entwicklungsinstanz Beispieldaten."""
    if os.getenv("APP_ENV", "production") != "development" or not query_value or query_value == "0":
        return None
    return query_value if query_value in SCENARIOS else "normal"


def _day_volume(rng: random.Random, day: date) -> float:
    base = 9200 if day.weekday() < 5 else 6900
    if day.weekday() == 0:
        base *= 1.12
    return base * rng.uniform(0.9, 1.1)


def _add(bucket: dict, key: tuple, calls: int, sections: int, seconds: int) -> None:
    entry = bucket.setdefault(key, [0, 0, 0])
    entry[0] += calls
    entry[1] += sections
    entry[2] += seconds


def mock_call_summary(month: str, scenario: str, today: date) -> dict:
    year, month_number = (int(part) for part in month.split("-"))
    first_day = date(year, month_number, 1)
    last_day = date(year, month_number, calendar.monthrange(year, month_number)[1])
    available_through = today - timedelta(days=1)
    rng = random.Random(f"{month}:{scenario}")

    missing = set()
    if scenario == "gaps":
        missing = {first_day + timedelta(days=offset) for offset in (6, 19) if first_day + timedelta(days=offset) <= last_day}

    outcomes: dict = {}
    days = []
    day = first_day
    while scenario != "empty" and day <= min(last_day, available_through):
        if day in missing:
            day += timedelta(days=1)
            continue
        nutss = day >= NUTSS_SWITCH
        volume = _day_volume(rng, day)
        for service_number, factor in SERVICE_NUMBERS:
            day_calls = day_connected = day_sections = day_seconds = 0
            connected_rows = _CONNECTED + (_DNIS_116116 if service_number == "0116116" else ())
            rows = [(target, label, "Verbunden", True, share, seconds, sections)
                    for target, label, share, seconds, sections in connected_rows]
            faults = _NOT_CONNECTED + ((_FAULT_030,) if service_number == "03040504050" else ())
            rows += [(target, label, new if nutss else old, False, share, seconds, sections)
                     for target, label, old, new, share, seconds, sections in faults]
            for target, label, result, connected, share, seconds, sections in rows:
                calls = int(round(volume * factor * share * rng.uniform(0.8, 1.2)))
                if calls <= 0:
                    continue
                call_seconds = int(round(calls * seconds * rng.uniform(0.9, 1.1)))
                call_sections = int(round(calls * sections))
                _add(outcomes, (service_number, target, label, result, connected), calls, call_sections, call_seconds)
                day_calls += calls
                day_connected += calls if connected else 0
                day_sections += call_sections
                day_seconds += call_seconds
            days.append({
                "day": day.isoformat(),
                "service_number": service_number,
                "call_count": day_calls,
                "connected_call_count": day_connected,
                "section_count": day_sections,
                "total_duration_seconds": day_seconds,
            })
        day += timedelta(days=1)

    outcome_rows = [
        {
            "service_number": service_number,
            "final_target": target,
            "final_target_label": label,
            "final_result": result,
            "is_connected": connected,
            "call_count": values[0],
            "section_count": values[1],
            "total_duration_seconds": values[2],
        }
        for (service_number, target, label, result, connected), values in sorted(
            outcomes.items(), key=lambda item: tuple("" if part is None else str(part) for part in item[0]))
    ]
    return {
        "month": month,
        "first_day": first_day.isoformat(),
        "last_day": last_day.isoformat(),
        "data_available_through": available_through.isoformat(),
        "call_count": sum(row["call_count"] for row in outcome_rows),
        "section_count": sum(row["section_count"] for row in outcome_rows),
        "total_duration_seconds": sum(row["total_duration_seconds"] for row in outcome_rows),
        "outcomes": outcome_rows,
        "days": days,
    }
