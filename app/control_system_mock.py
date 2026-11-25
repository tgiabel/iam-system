"""Mock-Daten fuer das Kontrollsystem (nur Entwicklungsinstanz, `/iks?mock=<persona>`).

Die Payloads folgen dem Contract der SD-API (control-system-plan.md, Abschnitt 9). Felder, die SOFA
zusaetzlich braucht, stehen in docs/backend-request-control-system.md und sind hier mit "Wunsch"
markiert. Alle Namen und Zahlen sind synthetisch.

Die Welt entsteht je Kalendertag deterministisch: Kontrollen laufen seit Beginn des vorletzten
Quartals, Rollen quartalsweise. Damit der aktuelle Stapel im Mock nicht schon ueberfaellig ist, liegt
die Bearbeitungsfrist bis zwei Wochen nach heute (mindestens 30 Tage, wie die Standardeinstellung).
Schreibaktionen (manueller Ausloeser, Bewerten, Upload, Abschluss, Mitwirkung) wirken nur prozesslokal.

Laeufe der System- und der Prozesskontrolle tragen echte Positionen (control_items_mock, control_process_mock);
ihre Kennzahlen im Kopf werden aus den Positionen abgeleitet, damit Uebersicht und Kontrollfenster zusammenpassen.
"""
from __future__ import annotations

import hashlib
import json
import os
import random
from collections import Counter
from datetime import date, datetime, time, timedelta
from functools import lru_cache
from zoneinfo import ZoneInfo

from app import control_items_mock as items_mock
from app import controls_evidence
from app import control_process_mock as process_mock
from app import control_role_mock as role_mock

BERLIN = ZoneInfo("Europe/Berlin")

# Persona je Szenario: wer schaut, welche Rechte hat die Person (SOFA-PAGE-CTRL, SOFA-FN-CTRL-ADMIN,
# SOFA-FN-EDITACC fuer die direkte Kennungskorrektur beim Zuordnen).
PERSONAS = {
    "akademie": {"user_id": 9001, "label": "Akademieleitung", "view_all": False, "admin": False, "edit_accounts": False},
    "fuehrung": {"user_id": 9003, "label": "Verwaltungsleitung", "view_all": False, "admin": False, "edit_accounts": False},
    "admin": {"user_id": 9006, "label": "IT · Übersicht", "view_all": True, "admin": True, "edit_accounts": True},
}
SCENARIOS = tuple(PERSONAS)

PERSONS = {
    9001: "Sabine Roth", 9002: "Martin Krause", 9003: "Petra Lindner", 9004: "Jana Fuchs",
    9005: "Ole Brandt", 9006: "Kai Seidel", 9007: "Lars Kühn", 9008: "Mira Engel",
    9009: "Tobias Wendt", 9010: "Nora Vogt", 9011: "Emil Hahn",
}

# Effektive Inhaber (E1, mit Vererbung) der Rollen, die als Pruefer auftreten.
HOLDERS = {
    3: (9001, 9002, 9003),  # Führungskraft: alle drei Leitungen erben davon
    4: (9002,), 5: (9001,), 6: (9003,), 9: (9007,), 10: (9008,),
    33: (),  # Betriebsrat ohne Inhaber (Befund B1)
    35: (9006, 9009), 36: (9010, 9011), 37: (9001, 9004),
}

_SKILLS = (
    "Beschwerde", "Reklamation", "Kündigung", "Rückruf", "Vertragswechsel", "Störung", "Rechnung",
    "Neukunde", "Umzug", "Tarif", "Mahnung", "Chat", "Social Media", "Premium", "Englisch", "Sperre",
)

# role_id, Name, verantwortliche Rolle, direkte Zuweisungen (ungefaehr)
ROLES = (
    (1, "Mitarbeiter", 33, 140), (2, "Backoffice", 33, 22), (3, "Führungskraft", 33, 3),
    (4, "Produktionsleitung", 3, 1), (5, "Akademieleitung", 3, 1), (6, "Verwaltungsleitung", 3, 1),
    (7, "Agent", 4, 118), (8, "Teamleiter", 4, 6), (9, "Teamleiter Nord", 4, 1), (10, "Teamleiter Süd", 4, 1),
    (11, "Team Nord", 9, 31), (12, "Team Süd", 10, 27), (13, "Coach", 5, 2),
    *((14 + i, f"Skill {name}", 5, 35 + (i * 7) % 31) for i, name in enumerate(_SKILLS)),
    (30, "IT", 6, 3), (31, "Personal", 6, 2), (32, "Homeoffice", 3, 6),
    (33, "Betriebsrat", None, 0), (34, "Extern", None, 4),
    (35, "Systemverantwortung IT", 6, 2), (36, "Systemverantwortung Produktion", 6, 2),
    (37, "Systemverantwortung Akademie", 6, 2),
)
ROLE_NAMES = {role_id: name for role_id, name, _, _ in ROLES}
ROLE_BY_NAME = {name: role_id for role_id, name, _, _ in ROLES}

# system_id, Name, Kennung der ACC-Ressource, verantwortliche Rolle, Turnus
SYSTEMS = (
    (101, "Verzeichnisdienst", "VZD-ACC", 35, "QUARTERLY"),
    (102, "Mail & Office", "MSO-ACC", 35, "QUARTERLY"),
    (103, "Telefonie", "TEL-ACC", 36, "QUARTERLY"),
    (104, "Planung", "PLN-ACC", 36, "SEMIANNUAL"),
    (105, "Wissensdatenbank", "WIKI-ACC", 37, "ANNUAL"),
    (106, "Kundenportal", None, 36, "SEMIANNUAL"),  # ohne Konto-Ressource: Luecke, kein Lauf
    (107, "Abrechnung", "ABR-ACC", None, None),  # nicht konfiguriert: Luecke, kein Lauf
)

PROCESS_CONTROL_ROLE = 6  # Verwaltungsleitung; fachlich offen (UHB), hier nur fuer den Mock gesetzt
ROLE_INTERVAL = "QUARTERLY"

_INTERVAL_MONTHS = {"MONTHLY": 1, "QUARTERLY": 3, "SEMIANNUAL": 6, "ANNUAL": 12}
_TYPE_TITLES = {"ROLE": "Rollenkontrolle", "PROCESS": "Prozesskontrolle", "SYSTEM": "Systemkontrolle"}

# Zustand im aktuellen Quartal (Index 0) bzw. im Vorquartal (-1); alles Aeltere ist abgeschlossen.
# Werte: (Zustand, Anteil entschieden). Fehlende Eintraege im aktuellen Quartal: zufaellig.
_PLAN = {
    (0, "role:1"): ("open", 0), (0, "role:2"): ("open", 0), (0, "role:3"): ("open", 0),
    (0, "role:4"): ("done", 1), (0, "role:5"): ("progress", 0.5), (0, "role:6"): ("open", 0),
    (0, "role:7"): ("progress", 0.35), (0, "role:8"): ("open", 0),
    (0, "role:9"): ("done", 1), (0, "role:10"): ("done", 1),
    (0, "role:11"): ("progress", 0.6), (0, "role:12"): ("open", 0), (0, "role:13"): ("done", 1),
    (0, "role:30"): ("progress", 0.7), (0, "role:31"): ("done", 1), (0, "role:32"): ("progress", 0.5),
    (0, "role:35"): ("open", 0), (0, "role:36"): ("open", 0), (0, "role:37"): ("open", 0),
    (0, "process"): ("progress", 0.4),
    (0, "system:101"): ("upload", 0), (0, "system:102"): ("scripted", 0), (0, "system:103"): ("open", 0),
    (-1, "role:15"): ("progress", 0.6),  # Skill Reklamation aus dem Vorquartal, ueberfaellig
    (-1, "system:104"): ("progress", 0.2),  # Planung aus dem Vorquartal, ueberfaellig
}
# Index 0 = Skill Beschwerde (eigene Schulung der Akademieleitung offen), 14 = Skill Englisch.
_SKILL_STATES = ("progress", "done", "done", "open", "progress", "done", "open", "progress",
                 "done", "open", "progress", "open", "done", "progress", "done", "open")

_EXTRA_RUNS: dict[date, list[dict]] = {}
# Laeufe, an denen im Mock geschrieben wurde (Bewertung, Upload, Abschluss), je Kalendertag und run_id.
_STATE: dict[tuple[date, int], dict] = {}

# Lieferant der Benutzerliste je System (control_list_source, Freitext).
LIST_SOURCES = {101: "IT-Betrieb", 102: "IT-Betrieb", 103: "Dienstleister Telefonie", 104: "Personalplanung",
                105: "Akademie"}

# Massnahmenkatalog je Befundklasse (Wunsch remedy_action); OTHER gibt es ueberall, IDENT_* nur beim Zuordnen.
# Eine erfasste Auffaelligkeit (flag) hat keinen Katalog, nur OTHER.
REMEDY_ACTIONS = {
    "NOT_IN_SOFA": ("GRANT_IN_SOFA", "DELETE_IN_SYSTEM"),
    "REVOKED_IN_SOFA": ("DELETE_IN_SYSTEM", "REGRANT_IN_SOFA"),
    "REVOCATION_PENDING": ("DELETION_DONE", "DELETION_PENDING", "REVOCATION_WITHDRAWN"),
    "MISSING_IN_SYSTEM": ("REVOKE_IN_SOFA", "CREATE_IN_SYSTEM"),
    "UNCOVERED": ("GRANT_ROLE", "REVOKE_IN_SOFA"),
    # Prozesskontrolle: Einordnung des Befunds (Ursache einer Verspaetung, Stand eines offenen Entzugs, Abbruch);
    # die Massnahme selbst steht im Kommentar mit Status und Beleg.
    "LATE": ("LATE_NOTICE", "LATE_EXECUTION"),
    "DUE_UNKNOWN": ("LATE_NOTICE", "LATE_EXECUTION"),
    "OPEN_OVERDUE": ("DONE_SINCE", "STILL_OPEN", "REVOCATION_WITHDRAWN"),
    "CANCELLED": ("CANCEL_UNJUSTIFIED",),
}
# Rollenkontrolle (Backend-Request 14.4): Massnahmen je Befund als (sonst, Hauptrolle). Hauptrollen werden nicht einfach
# entzogen, die Korrektur laeuft ueber Abteilungswechsel oder Offboarding (6.1). FLAG: Auffaelligkeit an einer
# unauffaelligen Zuweisung, FLAG_CONTENT: am Rolleninhalt.
ROLE_REMEDY_ACTIONS = {
    "INACTIVE_PERSON": (("REVOKE_ROLE", "OFFBOARDING"), ("OFFBOARDING",)),
    "TEMPORARY_EXPIRED": (("REVOKE_ROLE", "EXTEND"), ("EXTEND",)),
    "REVOCATION_OVERDUE": (("DONE_SINCE", "STILL_OPEN", "REVOCATION_WITHDRAWN"),) * 2,
    "SELF_INITIATED": (("REVOKE_ROLE",), ("ROLE_CHANGE",)),
    # Paketaenderung bei einem Bestandsinhaber nicht umgesetzt: Nachzug beauftragen oder inzwischen erledigt.
    "PACKAGE_NOT_APPLIED": (("REEVALUATE", "APPLIED_SINCE"),) * 2,
    "FLAG": (("REVOKE_ROLE",), ("ROLE_CHANGE", "OFFBOARDING")),
    "FLAG_CONTENT": (("PACKAGE_CHANGE",),) * 2,
}
FLAG_NOTE_MAX = 500
MESSAGE_MAX = 1000
TASK_NOTE_MAX = 255  # task_logs.comment in der SD-API
# Massnahmen, deren Stand schon feststeht (Entzug angefragt: Loeschung erledigt, noch offen, Entzug zurueckgenommen).
FIXED_STATUS = {"DELETION_DONE": "RESOLVED", "DELETION_PENDING": "INITIATED", "REVOCATION_WITHDRAWN": "RESOLVED",
                "DONE_SINCE": "RESOLVED", "STILL_OPEN": "INITIATED", "APPLIED_SINCE": "RESOLVED"}
# Pflichtbefunde, die ohne Massnahme als "kein Missstand" (CONFIRMED) gelten duerfen; sonst ist eine Abweichung Pflicht.
CONFIRMABLE = {"NOT_IN_SOFA", "REVOKED_IN_SOFA", "LATE", "CANCELLED", "DUE_UNKNOWN", "SELF_INITIATED"}
MATCH_ACTIONS = ("IDENT_SOFA", "IDENT_SYSTEM", "OTHER")  # 9.0 B4: beim Zuordnen auch OTHER
# Mails (finales Konzept 1.6, SD-API 0.4): abschaltbar (503 mail_disabled); Personen ohne eindeutiges Postfach
# (422 recipient_no_mailbox). Im Mock hat Jana Fuchs kein eindeutiges Postfach.
MAILS_ENABLED = True
NO_MAILBOX = {9004}
MATCH_CLASSES = {"NOT_IN_SOFA", "MISSING_IN_SYSTEM"}


class MockError(Exception):
    """Fehler im Muster der SD-API: HTTP-Status, Code, Text, optionale Zusatzfelder (z. B. errors)."""

    def __init__(self, status: int, code: str, message: str, **extra):
        super().__init__(message)
        self.status, self.code, self.message, self.extra = status, code, message, extra


def mock_scenario(query_value: str | None) -> str | None:
    """`?mock=akademie|fuehrung|admin` (oder `1`) zeigt in der Entwicklungsinstanz den Entwurf."""
    if os.getenv("APP_ENV", "production") != "development" or not query_value or query_value == "0":
        return None
    return query_value if query_value in PERSONAS else "akademie"


def berlin_now() -> datetime:
    return datetime.now(BERLIN).replace(microsecond=0)


def _stamp(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def _digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def _add_months(day: date, months: int) -> date:
    index = day.year * 12 + day.month - 1 + months
    return date(index // 12, index % 12 + 1, 1)


def _quarter_start(day: date) -> date:
    return date(day.year, 3 * ((day.month - 1) // 3) + 1, 1)


def _boundaries(interval: str, start: date, end: date) -> list[date]:
    """Kalenderbuendige Periodengrenzen im Intervall [start, end] (Quartal, Halbjahr, Jahr)."""
    step = _INTERVAL_MONTHS[interval]
    day, result = date(start.year, 1, 1), []
    while day <= end:
        if day >= start:
            result.append(day)
        day = _add_months(day, step)
    return result


def _person(user_id: int) -> dict:
    return {"id": user_id, "name": PERSONS[user_id]}


def sorted_people(people) -> list[dict]:
    """Personenlisten nach Name (holders im Laufdetail und in der Matrix, M3)."""
    return sorted(people, key=lambda person: (person["name"].casefold(), person["id"]))


def _subjects() -> list[dict]:
    subjects = [
        {"control_type": "ROLE", "key": f"role:{role_id}", "subject": {"kind": "role", "id": role_id, "name": name},
         "reviewer_role_id": control_role, "interval": ROLE_INTERVAL, "size": size}
        for role_id, name, control_role, size in ROLES if control_role
    ]
    subjects.append({"control_type": "PROCESS", "key": "process", "subject": {"kind": "process", "id": None, "name": "Entzüge"},
                     "reviewer_role_id": PROCESS_CONTROL_ROLE, "interval": "QUARTERLY", "size": 38})
    subjects.extend(
        {"control_type": "SYSTEM", "key": f"system:{system_id}", "subject": {"kind": "system", "id": system_id, "name": name},
         "reviewer_role_id": role_id, "interval": interval, "size": 60 + system_id % 7 * 9}
        for system_id, name, acc, role_id, interval in SYSTEMS if acc and role_id and interval
    )
    return subjects


def _state_for(quarter_index: int, subject: dict, rng: random.Random) -> tuple[str, float]:
    planned = _PLAN.get((quarter_index, subject["key"]))
    if planned:
        return planned
    if quarter_index < 0:
        return "done", 1
    role_id = subject["subject"]["id"] if subject["control_type"] == "ROLE" else None
    if role_id and 14 <= role_id < 30:
        state = _SKILL_STATES[role_id - 14]
        return state, {"done": 1, "open": 0}.get(state, round(rng.uniform(0.2, 0.8), 2))
    return rng.choice((("open", 0), ("progress", 0.5), ("done", 1)))


def _build_run(run_id: int, subject: dict, created: datetime, period_from: datetime, completion_days: int,
               state: str, fraction: float, now: datetime, rng: random.Random, trigger: str = "SCHEDULED") -> dict:
    if subject["control_type"] == "SYSTEM":
        run = _build_system_run(run_id, subject, created, period_from, completion_days, state, fraction, now, rng,
                                trigger)
    elif subject["control_type"] == "PROCESS":
        run = _build_process_run(run_id, subject, created, period_from, completion_days, state, now, rng, trigger)
    else:
        run = _build_role_run(run_id, subject, created, period_from, completion_days, state, fraction, now, rng, trigger)
    # Vertretung (3.6): Prueferrolle der Prueferrolle, beim Erzeugen eingefroren.
    run.setdefault("deputy_role_id", _controller(run["reviewer_role_id"]))
    return run


# ---------- Systemkontrolle: Positionen, Bewertungen, Kopfzahlen ----------

@lru_cache(maxsize=64)
def _case(system_id: int, anchor: date) -> dict:
    return items_mock.build_case(system_id, PERSONS, anchor)


def _slug(subject: dict) -> str:
    return subject["subject"]["name"].lower().replace(" & ", "_").replace(" ", "_")


def _set_positions(run: dict, positions: list[dict]) -> None:
    """Positionen eines Uploads; IDs laufen je Lauf weiter, damit alte Links nach dem Ersetzen ins Leere gehen."""
    run["items"] = []
    for position in positions:
        run["item_seq"] += 1
        run["items"].append({**position, "item_id": run["item_seq"], "decision": None, "assist": [], "flag": None})


def _decision(value, action, status, comment, by, at, ref=None, match=None) -> dict:
    """Bewertung nach 9.3 plus Wunschfelder remedy_action, remedy_ref und match_item_id."""
    return {"value": value, "remedy_status": status, "remedy_action": action, "remedy_ref": ref,
            "comment": comment, "match_item_id": match, "by": _person(by), "at": _stamp(at)}


def _pairs(positions: list[dict]) -> dict[int, int]:
    """Kennungspaare fuer den Mock: nur-Liste und nur-SOFA mit gleichem Vornamen (Namenswechsel)."""
    missing = [i for i in positions if i["finding_code"] == "MISSING_IN_SYSTEM"]
    pairs = {}
    for item in positions:
        listed = item["payload"].get("list") if item["item_kind"] == "ACCOUNT" else None
        if item["finding_code"] != "NOT_IN_SOFA" or item["payload"]["name_candidates"] or not listed["first_name"]:
            continue
        partner = next((m for m in missing if m["item_id"] not in pairs.values()
                        and m["payload"]["sofa"]["person"]["first_name"] == listed["first_name"]), None)
        if partner:
            pairs[item["item_id"]] = partner["item_id"]
    return pairs


_GENERIC = {
    "NOT_IN_SOFA": ("DEVIATION", "DELETE_IN_SYSTEM", "INITIATED", "Konto ohne Zugang in SOFA, Löschung beauftragt."),
    "REVOKED_IN_SOFA": ("DEVIATION", "DELETE_IN_SYSTEM", "INITIATED", "In SOFA entzogen, Löschung beauftragt."),
    "REVOCATION_PENDING": ("DEVIATION", "DELETION_PENDING", "INITIATED", "Entzug überfällig, Löschung noch offen."),
    "MISSING_IN_SYSTEM": ("DEVIATION", "CREATE_IN_SYSTEM", "INITIATED", "Konto fehlt im System, Anlage beauftragt."),
    "UNCOVERED": ("DEVIATION", "REVOKE_IN_SOFA", "RESOLVED", "Zuweisung ohne Rolle entzogen."),
}


def _generic_decisions(run: dict, count: int, holders: tuple, horizon: datetime, rng: random.Random) -> None:
    """Die ersten `count` Pflichtpositionen bewerten; ein Kennungspaar wird zugeordnet, ein Funktionskonto bestaetigt."""
    by_id = {item["item_id"]: item for item in run["items"]}
    pairs = _pairs(run["items"])
    partners = {b: a for a, b in pairs.items()}
    start = run["created_at"] + timedelta(days=rng.randint(1, 6), hours=rng.randint(8, 11))
    required = [item for item in run["items"] if item["decision_required"]]
    for index, item in enumerate(required[:count]):
        if item["decision"]:
            continue
        by = holders[index % len(holders)] if rng.random() < 0.7 else holders[0]
        at = min(horizon, start + timedelta(days=index // 3, hours=index % 5))
        partner = pairs.get(item["item_id"]) or partners.get(item["item_id"])
        if partner:
            comment = "Kennung nach Namenswechsel in SOFA korrigiert."
            item["decision"] = _decision("DEVIATION", "IDENT_SOFA", "RESOLVED", comment, by, at, match=partner)
            by_id[partner]["decision"] = _decision("DEVIATION", "IDENT_SOFA", "RESOLVED", comment, by, at,
                                                   match=item["item_id"])
        elif item["finding_code"] == "NOT_IN_SOFA" and item["payload"]["list"]["identifier"].startswith("svc-"):
            item["decision"] = _decision("CONFIRMED", None, None, "Funktionskonto, kein Personenkonto.", by, at)
        else:
            value, action, status, comment = _GENERIC[item["finding_code"]]
            item["decision"] = _decision(value, action, status, comment, by, at)


def _scripted_decisions(run: dict, now: datetime) -> None:
    """Mail & Office im aktuellen Quartal: einige Befunde bewertet, die interessanten offen, eine Mitwirkungsanfrage."""
    created = run["created_at"]
    at = lambda days, hours: min(now, created + timedelta(days=days, hours=hours))  # noqa: E731
    pairs = _pairs(run["items"])
    for item in run["items"]:
        code, payload = item["finding_code"], item["payload"]
        listed, sofa = payload.get("list"), payload.get("sofa")
        if code == "NOT_IN_SOFA" and listed["identifier"].startswith("svc-"):
            item["decision"] = _decision("CONFIRMED", None, None, "Funktionskonto des Netzwerkscanners, kein Personenkonto.",
                                         9009, at(3, 9))
        elif code == "REVOKED_IN_SOFA" and sofa["archived"]:
            item["decision"] = _decision("DEVIATION", "DELETE_IN_SYSTEM", "INITIATED",
                                         "Austritt 09/2026, Konto noch aktiv. Löschung beim IT-Betrieb beauftragt.",
                                         9009, at(3, 10), ref="INC-20417")
        elif code == "REVOCATION_PENDING" and item["decision_required"]:
            item["decision"] = _decision("DEVIATION", "DELETION_PENDING", "INITIATED",
                                         "Entzug überfällig, Löschung beim IT-Betrieb noch offen; Bearbeiter erinnert.",
                                         9006, at(5, 14))
        elif code == "UNCOVERED" and payload["reason"] == "inactive_person":
            item["decision"] = _decision("DEVIATION", "REVOKE_IN_SOFA", "RESOLVED",
                                         "Postfachzugriff nach Austritt entzogen.", 9009, at(6, 11))
        elif code == "MISSING_IN_SYSTEM" and item["item_id"] not in pairs.values():
            item["assist"] = [{"to": _person(9006), "by": _person(9009), "at": _stamp(at(6, 12))}]


def _when(value: str) -> datetime:
    return datetime.fromisoformat(value)


def _refresh_system(run: dict) -> None:
    """Kopfzahlen, Bearbeiter und Status aus den Positionen ableiten (System- und Prozesskontrolle)."""
    positions = run["items"]
    decided = [item for item in positions if item["decision"]]
    # Ein zugeordnetes Paar zaehlt als eine Position (finales Konzept 3.3): gezaehlt wird die mit der kleineren ID.
    units = [item for item in positions
             if not (item["decision"] and item["decision"].get("match_item_id") and item["item_id"] > item["decision"]["match_item_id"])]
    required = [item for item in units if item["decision_required"]]
    run["required"] = len(required)
    run["decided"] = sum(1 for item in required if item["decision"])
    run["findings"] = sum(1 for item in units if item["finding_code"])
    run["findings_open"] = sum(1 for item in required if item["finding_code"] and not item["decision"])
    run["deviations"] = sum(1 for item in units if item["decision"] and item["decision"]["value"] == "DEVIATION")
    run["kinds"] = dict(Counter(item["item_kind"] for item in positions))
    run["finding_counts"] = dict(Counter(item["finding_code"] for item in positions if item["finding_code"]))
    people: dict[int, dict] = {}
    for item in decided:
        decision = item["decision"]
        entry = people.setdefault(decision["by"]["id"], {**decision["by"], "decisions": 0, "last_at": decision["at"]})
        entry["decisions"] += 1
        if _when(decision["at"]) > _when(entry["last_at"]):
            entry["last_at"] = decision["at"]
    run["contributors"] = sorted(people.values(), key=lambda entry: _when(entry["last_at"]))
    run["started_at"] = min((_when(item["decision"]["at"]) for item in decided), default=None)
    run["last"] = run["contributors"][-1] if run["contributors"] else None
    if run["control_type"] == "ROLE":
        # Eigenbetroffenheit (3.6): offene Positionen, die Berechtigte selbst betreffen (Zaehler je Person), und solche,
        # die gerade niemand entscheiden darf (keine Kaskade ueber die Vertretung hinaus).
        deciders = _deciders(run)
        open_items = [item for item in required if not item["decision"]]
        run["self_open"] = dict(Counter(user for item in open_items for user in item["_affected"] & deciders))
        run["no_decider"] = sum(1 for item in open_items if not deciders - item["_affected"])
    awaiting = run["control_type"] == "SYSTEM" and run["upload"] is None
    run["status"] = "COMPLETED" if run["completed"] else ("AWAITING_UPLOAD" if awaiting else "OPEN")


def _upload_info(run: dict, filename: str, content: bytes, list_day: date, at: datetime, by: int,
                 replaced: list[dict]) -> dict:
    """`upload` im Laufdetail nach 9.0 B3; `matched` = Listenzeilen mit Konto-Seite in SOFA (rows minus NOT_IN_SOFA)."""
    listed = [item for item in run["items"] if item["item_kind"] == "ACCOUNT" and item["payload"]["list"]]
    return {"filename": filename, "list_date": list_day.isoformat(), "rows": len(listed),
            "matched": sum(1 for item in listed if item["payload"]["sofa"]), "uploaded_at": _stamp(at),
            "uploaded_by": _person_ref(by), "sha256": hashlib.sha256(content).hexdigest(), "replaced": replaced}


def _person_ref(user_id: int) -> dict:
    return {"id": user_id, "name": PERSONS[user_id]}


def _seal(run: dict) -> str:
    """Siegel (11): SHA-256 ueber die kanonische Abschlussfassung."""
    body = {
        "run_id": run["run_id"], "control_type": run["control_type"], "subject": run["subject"],
        "reviewer_role_id": run["reviewer_role_id"], "period": [_stamp(run["period_from"]), _stamp(run["created_at"])],
        "upload_sha256": (run["upload"] or {}).get("sha256"), "completed": run["completed"],
        "items": sorted(({"item_key": item["item_key"], **(item["decision"] or {})} for item in run["items"]),
                        key=lambda entry: entry["item_key"]),
    }
    return _digest(json.dumps(body, sort_keys=True, ensure_ascii=False, separators=(",", ":")))


def _build_system_run(run_id: int, subject: dict, created: datetime, period_from: datetime, completion_days: int,
                      state: str, fraction: float, now: datetime, rng: random.Random, trigger: str) -> dict:
    system_id, reviewer_id = subject["subject"]["id"], subject["reviewer_role_id"]
    holders = HOLDERS.get(reviewer_id, ())
    due = created + timedelta(days=completion_days)
    run = {"run_id": run_id, "subject_key": subject["key"], "control_type": "SYSTEM", "subject": subject["subject"],
           "reviewer_role_id": reviewer_id, "trigger_kind": trigger, "created_at": created, "period_from": period_from,
           "due_at": due, "items": [], "item_seq": 0, "upload": None, "upload_content": None, "completed": None,
           "seal_digest": None, "self_open": {}, "no_decider": 0}
    list_day = (created + timedelta(days=rng.randint(1, 4))).date()
    if state != "upload" and holders and list_day <= now.date():
        case = _case(system_id, created.date())
        uploaded = min(now, datetime.combine(list_day, time(10, 20), BERLIN))
        _set_positions(run, items_mock.compare(case["rows"], case, uploaded.date()))
        content = items_mock.sample_csv(case, "valid")
        run["upload"] = _upload_info(run, f"{_slug(subject)}_{list_day.isoformat()}.csv", content, list_day, uploaded,
                                     holders[0], [])
        run["upload_content"] = content
        if state == "scripted":
            _scripted_decisions(run, now)
        else:
            required = sum(1 for item in run["items"] if item["decision_required"])
            count = required if state == "done" else round(required * fraction)
            _generic_decisions(run, count, holders, min(now, due), rng)
        _refresh_system(run)
        if state == "done":
            last = _when(run["last"]["last_at"]) if run["last"] else created + timedelta(days=3)
            by = {"id": run["last"]["id"], "name": run["last"]["name"]} if run["last"] else _person(holders[0])
            comment = "Abweichungen mit dem IT-Betrieb abgestimmt." if run["deviations"] and rng.random() < 0.5 else None
            run["completed"] = {"at": _stamp(last + timedelta(minutes=rng.randint(3, 40))), "by": by, "comment": comment}
            run["seal_digest"] = _seal(run)
    _refresh_system(run)
    return run


_PROCESS_DECISIONS = {
    "notice": ("DEVIATION", "LATE_NOTICE", "RESOLVED",
               "Mit Personal vereinbart: Austritte spätestens am Vortag melden.", None),
    "execution": ("DEVIATION", "LATE_EXECUTION", "INITIATED",
                  "Office-Team prüft fällige Entzüge künftig täglich; Umstellung läuft.", "INC-21877"),
    "confirm": ("CONFIRMED", None, None,
                "Teamleitung hat den Entzug zurückgezogen, die Rolle wird für die Urlaubsvertretung gebraucht.", None),
}
_PROCESS_GENERIC = {
    "LATE": ("DEVIATION", "LATE_EXECUTION", "RESOLVED", "Mit der Backlog-Leitung besprochen, Entzüge nachgeholt.", None),
    "DUE_UNKNOWN": ("CONFIRMED", None, None, "Frist laut Antrag geprüft, Entzug am selben Tag erledigt.", None),
    "OPEN_OVERDUE": ("DEVIATION", "STILL_OPEN", "INITIATED", "Backlog erinnert.", None),
    "CANCELLED": ("CONFIRMED", None, None, "Abbruch mit der Teamleitung abgestimmt.", None),
}


def _build_process_run(run_id: int, subject: dict, created: datetime, period_from: datetime, completion_days: int,
                       state: str, now: datetime, rng: random.Random, trigger: str) -> dict:
    """Prozesskontrolle (6.2): Positionen entstehen beim Erzeugen; der aktuelle Lauf folgt dem Drehbuch."""
    reviewer_id = subject["reviewer_role_id"]
    holders = HOLDERS.get(reviewer_id, ())
    due = created + timedelta(days=completion_days)
    run = {"run_id": run_id, "subject_key": subject["key"], "control_type": "PROCESS", "subject": subject["subject"],
           "reviewer_role_id": reviewer_id, "trigger_kind": trigger, "created_at": created, "period_from": period_from,
           "due_at": due, "items": [], "item_seq": 0, "upload": None, "upload_content": None, "completed": None,
           "seal_digest": None, "self_open": {}, "no_decider": 0}
    current = state != "done"
    _set_positions(run, process_mock.build_case(period_from, created, PERSONS, current))
    horizon = min(now, due)
    by = holders[0] if holders else 9003
    for index, item in enumerate(run["items"]):
        script = item.pop("_decided", None)
        choice = _PROCESS_DECISIONS.get(script) if current and trigger == "SCHEDULED" else None
        if not current and item["finding_code"]:
            choice = _PROCESS_GENERIC[item["finding_code"]]
        if choice:
            value, action, status, comment, ref = choice
            at = min(horizon, created + timedelta(days=4 + index // 4, hours=9 + index % 5))
            item["decision"] = _decision(value, action, status, comment, by, at, ref=ref)
    _refresh_system(run)
    if not current:
        last = _when(run["last"]["last_at"]) if run["last"] else created + timedelta(days=5)
        run["completed"] = {"at": _stamp(last + timedelta(minutes=rng.randint(5, 50))), "by": _person(by),
                            "comment": "Verspätungen mit IT und Office-Team besprochen." if run["deviations"] else None}
        _refresh_system(run)
        run["seal_digest"] = _seal(run)
    return run


# ---------- Rollenkontrolle (6.1, Backend-Request 14) ----------

@lru_cache(maxsize=256)
def _role_case(role_id: int, size: int, period_from: datetime, frozen_at: datetime, current: bool) -> tuple:
    return tuple(role_mock.build_case(role_id, ROLE_NAMES[role_id], size, ROLE_NAMES, PERSONS, period_from, frozen_at,
                                      current))


def _controller(role_id: int) -> int | None:
    """Verantwortliche Rolle einer Rolle; fuer die Prueferrolle eines Laufs ist das die Vertretung (3.6)."""
    return next((control for rid, _, control, _ in ROLES if rid == role_id), None)


def _deciders(run: dict) -> set[int]:
    """Wer bearbeiten darf (3.6): Inhaber der Prueferrolle und der Vertretung."""
    return set(HOLDERS.get(run["reviewer_role_id"], ())) | set(HOLDERS.get(run.get("deputy_role_id"), ()))


def _role_actions(run: dict, item: dict) -> tuple:
    key = ("FLAG_CONTENT" if item["item_kind"] == "CONTENT" else "FLAG") if item.get("flag") else item["finding_code"]
    choices = ROLE_REMEDY_ACTIONS.get(key)
    return choices[run["role_type"] == "PRIMARY"] if choices else ()


def _decider(run: dict, item: dict, rng: random.Random) -> int | None:
    """Wer eine Position im Mock bewertet hat: ein nicht betroffener Pruefer, sonst jemand aus der Vertretung."""
    holders = HOLDERS.get(run["reviewer_role_id"], ())
    others = [user for user in holders if user not in item["_affected"]]
    if not others:
        others = sorted(_deciders(run) - item["_affected"])
    return rng.choice(others) if others else None


def _role_generic(run: dict, item: dict) -> tuple:
    if not item["finding_code"]:
        return ("CONFIRMED", None, None, None, None)
    if item["finding_code"] == "SELF_INITIATED":
        return ("CONFIRMED", None, None, "Vergabe mit der Leitung abgestimmt.", None)
    if item["finding_code"] == "REVOCATION_OVERDUE":
        return ("DEVIATION", "STILL_OPEN", "INITIATED", "Entzug überfällig, Backlog erinnert.", None)
    action = _role_actions(run, item)[0]
    return ("DEVIATION", action, "RESOLVED" if action == "EXTEND" else "INITIATED", "Mit der Teamleitung geklärt.", None)


def _build_role_run(run_id: int, subject: dict, created: datetime, period_from: datetime, completion_days: int,
                    state: str, fraction: float, now: datetime, rng: random.Random, trigger: str) -> dict:
    """Rollenkontrolle (6.1): Inhalt, Zuweisungen, Prozesse als Beleg. Die Sperre eigener Positionen folgt aus den
    Betroffenen je Position, entscheiden duerfen Prueferrolle und Vertretung (3.6); Kopfzahlen aus den Positionen."""
    role_id, reviewer_id = subject["subject"]["id"], subject["reviewer_role_id"]
    holders = HOLDERS.get(reviewer_id, ())
    due = created + timedelta(days=completion_days)
    run = {"run_id": run_id, "subject_key": subject["key"], "control_type": "ROLE", "subject": subject["subject"],
           "reviewer_role_id": reviewer_id, "trigger_kind": trigger, "created_at": created, "period_from": period_from,
           "due_at": due, "items": [], "item_seq": 0, "upload": None, "upload_content": None, "completed": None,
           "seal_digest": None, "self_open": {}, "no_decider": 0, "role_type": role_mock.role_type(role_id),
           "deputy_role_id": _controller(reviewer_id)}
    # Drehbuch nur fuer den planmaessigen Lauf des aktuellen Quartals; ein manueller Lauf ist frisch und offen.
    current = created.date() >= _quarter_start(now.date()) and trigger == "SCHEDULED"
    _set_positions(run, _role_case(role_id, subject["size"], period_from, created, current))
    for item in run["items"]:
        item["_base_required"] = item["decision_required"]
    if not holders:
        state = "open"  # niemand kann bewerten (Befund B1)
    horizon = min(now, due)
    required = [item for item in run["items"] if item["decision_required"]]
    scripted = current and role_id in (14, 32)
    if state == "done":
        targets = required
    elif state == "open" or scripted:
        targets = []
    else:
        order = {"ASSIGNMENT": 0, "CONTENT": 1}
        decidable = sorted((item for item in required if not set(holders) <= item["_affected"]),
                           key=lambda item: (bool(item["finding_code"]), order[item["item_kind"]]))
        targets = decidable[:round(len(required) * fraction)]
    chosen = {item["item_id"]: _role_generic(run, item) for item in targets}
    for item in run["items"]:
        hint = item.pop("_decided", None)
        if hint and item["item_id"] not in chosen:
            if hint == "confirm" or hint[0] == "confirm":
                chosen[item["item_id"]] = ("CONFIRMED", None, None, None, None if hint == "confirm" else hint[1])
            else:
                chosen[item["item_id"]] = ("DEVIATION", *hint[:2], hint[2], hint[3])
    for index, item in enumerate(run["items"]):
        if item["item_id"] not in chosen:
            continue
        value, action, status, comment, extra = chosen[item["item_id"]]
        by = extra if isinstance(extra, int) else _decider(run, item, rng)
        if by is None:
            continue
        at = min(horizon, created + timedelta(days=3 + index // 18, hours=9 + index % 6, minutes=index % 50))
        ref = extra if isinstance(extra, str) else None
        item["decision"] = _decision(value, action, status, comment, by, at, ref=ref)
    for item in run["items"]:
        asked = item.pop("_assist", None)
        if asked and not item["decision"] and holders:
            item["assist"] = [{"to": _person(asked), "by": _person(holders[0]), "at": _stamp(min(now, created + timedelta(days=6, hours=10)))}]
    _refresh_system(run)
    if state == "done" and run["last"]:
        last = _when(run["last"]["last_at"])
        run["completed"] = {"at": _stamp(last + timedelta(minutes=rng.randint(4, 40))), "by": {"id": run["last"]["id"], "name": run["last"]["name"]},
                            "comment": "Abweichungen mit den Teamleitungen abgestimmt." if run["deviations"] else None}
        _refresh_system(run)
        run["seal_digest"] = _seal(run)
    return run


def _role_evidence(run: dict) -> dict:
    """Laufbeleg der Rollenkontrolle (Wunsch 14.1): Rollenkopf und Umfang; Paket und Aenderungen stehen an CONTENT."""
    content = next(item for item in run["items"] if item["item_kind"] == "CONTENT")["payload"]
    assignments = [item["payload"] for item in run["items"] if item["item_kind"] == "ASSIGNMENT"]
    return {"role": content["role"], "assignments": sum(1 for entry in assignments if entry["status"] != "REVOKED"),
            "added": sum(1 for entry in assignments if entry["change"] == "ADDED" and entry["status"] != "REVOKED"),
            "removed": sum(1 for entry in assignments if entry["change"] == "REMOVED"),
            "processes": sum(1 for item in run["items"] if item["item_kind"] == "PROCESS"),
            "package": len(content["package"]), "changes": len(content["changes"]), "frozen_at": _stamp(run["created_at"])}


def _world(today: date, now: datetime) -> dict:
    rng = random.Random(f"controls-{today.isoformat()}")
    current = _quarter_start(today)
    active_from = _add_months(current, -6)
    completion_days = max(30, (today - current).days + 14)
    runs, planned = [], []
    for subject in _subjects():
        interval = subject["interval"]
        step = _INTERVAL_MONTHS[interval]
        previous = datetime.combine(_add_months(active_from, -step), time(0, 0), BERLIN)
        for boundary in _boundaries(interval, active_from, today):
            created = datetime.combine(boundary, time(0, 5, 12), BERLIN)
            quarter_index = (boundary.year - current.year) * 4 + (boundary.month - current.month) // 3
            state, fraction = _state_for(quarter_index, subject, rng)
            runs.append(_build_run(0, subject, created, previous, completion_days, state, fraction, now, rng))
            previous = created
        for boundary in _boundaries(interval, today + timedelta(days=1), _add_months(today, 12)):
            planned.append({"subject": subject, "planned_at": boundary,
                            "period_from": previous, "period_to": datetime.combine(boundary, time(0, 0), BERLIN)})
            previous = datetime.combine(boundary, time(0, 0), BERLIN)
    runs.sort(key=lambda run: (run["created_at"], run["control_type"], run["subject"]["name"]))
    for index, run in enumerate(runs, start=1):
        run["run_id"] = 4000 + index
    return {"runs": runs, "planned": planned, "completion_days": completion_days, "active_from": active_from}


def _all_runs(today: date, now: datetime) -> tuple[dict, list[dict]]:
    world = _world(today, now)
    runs = [_STATE.get((today, run["run_id"]), run) for run in world["runs"]]
    return world, runs + _EXTRA_RUNS.get(today, [])


def _holds(user_id: int, role_id: int | None) -> bool:
    return role_id is not None and user_id in HOLDERS.get(role_id, ())


def _capacity(run: dict, user_id: int) -> str | None:
    """REVIEWER (haelt die Prueferrolle), DEPUTY (haelt nur die Vertretung) oder None (Einsicht)."""
    if _holds(user_id, run["reviewer_role_id"]):
        return "REVIEWER"
    return "DEPUTY" if _holds(user_id, run.get("deputy_role_id")) else None


def _visible(run: dict, persona: dict) -> bool:
    return persona["view_all"] or _capacity(run, persona["user_id"]) is not None


def _progress(run: dict, capacity: str | None, user_id: int) -> dict:
    return {
        "required": run["required"], "decided": run["decided"], "findings_open": run["findings_open"],
        "self_blocked": run["self_open"].get(user_id, 0) if capacity else 0,
        # Wunsch: Befunde und Abweichungen gesamt; Positionen, die gerade niemand entscheiden darf (3.6).
        "findings": run["findings"], "deviations": run["deviations"], "no_decider": run["no_decider"],
    }


def _config_gap(run: dict) -> dict | None:
    """Wichtigste Luecke des Laufs: Prueferrolle ohne Inhaber, Positionen ohne Entscheider, Vertretung fehlt."""
    if run["status"] == "COMPLETED":
        return None
    if not HOLDERS.get(run["reviewer_role_id"], ()) and run["reviewer_role_id"] in HOLDERS:
        return {"code": "control_role_without_holders"}
    if run["no_decider"]:
        return {"code": "no_decider"}
    if not HOLDERS.get(run.get("deputy_role_id"), ()):
        return {"code": "deputy_missing"}
    return None


def _escalated_at(run: dict, now: datetime) -> str | None:
    """Eskalation (3.8): der Schedulerdurchlauf nach der Faelligkeit setzt den Zeitpunkt einmal."""
    at = run["due_at"] + timedelta(minutes=5)
    return _stamp(at) if run["status"] != "COMPLETED" and at <= now else None


def _head(run: dict, persona: dict, now: datetime) -> dict:
    user_id = persona["user_id"]
    capacity = _capacity(run, user_id)
    reviewer_id = run["reviewer_role_id"]
    return {
        "run_id": run["run_id"],
        "display_id": f"KTR-{run['created_at'].year}-{run['run_id']:06d}",
        "control_type": run["control_type"],
        "title": f"{_TYPE_TITLES[run['control_type']]} · {run['subject']['name']}",
        "subject": run["subject"],
        "reviewer_role": {"id": reviewer_id, "name": ROLE_NAMES[reviewer_id]},
        "my_capacity": capacity,
        "period": {"from": _stamp(run["period_from"]), "to": _stamp(run["created_at"])},
        "status": run["status"],
        "created_at": _stamp(run["created_at"]),
        "due_at": _stamp(run["due_at"]),
        "overdue": run["status"] != "COMPLETED" and run["due_at"] < now,
        "progress": _progress(run, capacity, user_id),
        # Wunsch: Ausloeser, Beginn, Bearbeiter, Abschluss und Konfigurationsluecke schon im Kopf.
        "trigger_kind": run["trigger_kind"],
        "started_at": _stamp(run["started_at"]),
        "contributors": [{"id": c["id"], "name": c["name"], "decisions": c["decisions"], "last_at": c["last_at"]}
                         for c in run["contributors"]],
        "completed": {"at": run["completed"]["at"], "by": run["completed"]["by"]} if run["completed"] else None,
        "config_gap": _config_gap(run),
        "escalated_at": _escalated_at(run, now),
    }


def _role_with_holders(role_id: int, exclude: tuple = ()) -> dict:
    holders = sorted_people(_person(user) for user in HOLDERS.get(role_id, ()) if user not in exclude)
    return {"id": role_id, "name": ROLE_NAMES[role_id], "holders": holders}


def _blockers(run: dict) -> list[dict]:
    """Abschlussblocker des ganzen Laufs, unabhaengig davon, wer schaut."""
    if run["status"] == "COMPLETED":
        return []
    if run["status"] == "AWAITING_UPLOAD":
        return [{"code": "awaiting_upload"}]
    blockers = []
    open_items = run["required"] - run["decided"]
    if open_items:
        blockers.append({"code": "items_open", "count": open_items})
    if run["no_decider"]:
        blockers.append({"code": "no_decider", "count": run["no_decider"]})
    return blockers


def _detail(run: dict, persona: dict, now: datetime) -> dict:
    head = _head(run, persona, now)
    capacity = head["my_capacity"]
    blockers = _blockers(run)
    completed = run["status"] == "COMPLETED"
    return {
        **head,
        "counts_by_kind": run["kinds"],
        "counts_by_finding": run["finding_counts"],
        "upload": run["upload"],
        "integrity": {
            "evidence_digest": None if run["status"] == "AWAITING_UPLOAD" else _digest(f"evidence:{run['run_id']}"),
            "seal_digest": (run.get("seal_digest") or _digest(f"seal:{run['run_id']}")) if completed else None,
            "verified": None,  # 9.0 B4: nachgerechnet nur in GET …/evidence
        },
        "actions": {
            "can_decide": capacity is not None and run["status"] == "OPEN",
            "can_complete": not completed and capacity is not None and not blockers,
            "complete_blockers": blockers,  # Wunsch: strukturiert statt Freitext
            "can_upload": not completed and capacity is not None and run["control_type"] == "SYSTEM",
        },
        # Wunsch: Inhaber von Prueferrolle und Vertretung fuer "Verantwortung einsehen" (3.6).
        "reviewer_role": _role_with_holders(run["reviewer_role_id"]),
        "deputy_role": _role_with_holders(run["deputy_role_id"]) if run.get("deputy_role_id") else None,
        "catalog": _catalog(run),
        "completion_comment": run["completed"]["comment"] if run["completed"] else None,
        "evidence": {"SYSTEM": _system_evidence, "PROCESS": _process_evidence, "ROLE": _role_evidence}[run["control_type"]](run),
    }


def _catalog(run: dict) -> dict:
    """Katalog je Befund des Laufs (finales Konzept 3.2): erlaubte Codes mit festem Status, CONFIRMED erlaubt.
    Hauptrollen-Regel schon aufgeloest; FLAG (bzw. FLAG_CONTENT) fuer Auffaelligkeiten."""
    def entry(actions, confirm):
        return {"actions": [{"code": code, "status": FIXED_STATUS.get(code)} for code in (*actions, "OTHER")],
                "confirm": confirm}

    codes = sorted({item["finding_code"] for item in run["items"] if item["finding_code"]})
    if run["control_type"] == "ROLE":
        primary = run["role_type"] == "PRIMARY"
        catalog = {code: entry(ROLE_REMEDY_ACTIONS[code][primary], code in CONFIRMABLE)
                   for code in codes if code in ROLE_REMEDY_ACTIONS}
        catalog["FLAG"] = entry(ROLE_REMEDY_ACTIONS["FLAG"][primary], False)
        catalog["FLAG_CONTENT"] = entry(ROLE_REMEDY_ACTIONS["FLAG_CONTENT"][primary], False)
        return catalog
    catalog = {code: entry(REMEDY_ACTIONS[code], code in CONFIRMABLE) for code in codes if code in REMEDY_ACTIONS}
    catalog["FLAG"] = entry((), False)
    return catalog


def _system_evidence(run: dict) -> dict:
    """Laufbeleg der Systemkontrolle nach 9.0 B3. Vor dem Upload nur Ressource und Quelle."""
    system_id = run["subject"]["id"]
    acc = next(entry[2] for entry in SYSTEMS if entry[0] == system_id)
    evidence = {"account_resource": {"id": 5000 + system_id, "technical_identifier": acc},
                "list_source": LIST_SOURCES.get(system_id), "sofa_accounts": None}
    upload = run["upload"]
    if upload:
        sofa = {item["item_key"] for item in run["items"] if item["item_kind"] == "ACCOUNT" and item["payload"]["sofa"]
                and item["payload"]["sofa"]["status"] != "REVOKED"}
        evidence.update(sofa_accounts=len(sofa), rows=upload["rows"], matched=upload["matched"],
                        findings=dict(sorted(run["finding_counts"].items())), list_date=upload["list_date"],
                        frozen_at=upload["uploaded_at"])
    return evidence


def _process_evidence(run: dict) -> dict:
    """Laufbeleg der Prozesskontrolle (Wunsch): Umfang je Prozessart und Zahl der Entzugsaufgaben."""
    processes = [item["payload"]["process"] for item in run["items"]]
    by_type = Counter(process["label"] for process in processes)
    return {"processes": len(processes), "tasks": sum(len(item["payload"]["tasks"]) for item in run["items"]),
            "by_type": dict(by_type.most_common()), "frozen_at": _stamp(run["created_at"])}


def _planned_entry(entry: dict, persona: dict) -> dict:
    subject = entry["subject"]
    reviewer_id = subject["reviewer_role_id"]
    return {
        "control_type": subject["control_type"],
        "title": f"{_TYPE_TITLES[subject['control_type']]} · {subject['subject']['name']}",
        "subject": subject["subject"],
        "reviewer_role": {"id": reviewer_id, "name": ROLE_NAMES[reviewer_id]},
        "my_capacity": "REVIEWER" if _holds(persona["user_id"], reviewer_id) else None,
        "planned_at": entry["planned_at"].isoformat(),
        "period": {"from": _stamp(entry["period_from"]), "to": _stamp(entry["period_to"])},
    }


def list_runs(scenario: str, now: datetime | None = None) -> dict:
    """Wunsch: GET /sofa/controls/runs liefert die sichtbaren Laeufe plus die Vorschau (`planned`)."""
    now = now or berlin_now()
    persona = PERSONAS[scenario]
    world, runs = _all_runs(now.date(), now)
    items = [_head(run, persona, now) for run in runs if _visible(run, persona)]
    planned = [_planned_entry(entry, persona) for entry in world["planned"]
               if persona["view_all"] or _holds(persona["user_id"], entry["subject"]["reviewer_role_id"])]
    planned.sort(key=lambda entry: (entry["planned_at"], entry["control_type"], entry["subject"]["name"]))
    return {"items": items, "planned": planned}


def run_detail(scenario: str, run_id: int, now: datetime | None = None) -> dict | None:
    now = now or berlin_now()
    persona = PERSONAS[scenario]
    _, runs = _all_runs(now.date(), now)
    run = next((run for run in runs if run["run_id"] == run_id), None)
    return _detail(run, persona, now) if run and _visible(run, persona) else None


def action_count(scenario: str, now: datetime | None = None) -> int:
    """Zaehler im Menue: offene Laeufe, in denen die Person etwas tun kann (Wunsch: Feld in /sofa/me)."""
    now = now or berlin_now()
    persona = PERSONAS[scenario]
    _, runs = _all_runs(now.date(), now)
    count = 0
    for run in runs:
        if run["status"] == "COMPLETED":
            continue
        capacity = _capacity(run, persona["user_id"])
        progress = _progress(run, capacity, persona["user_id"])
        # 1.7: als Pruefer, was jetzt zu tun ist; als Vertretung nur Ueberfaelliges (Eskalation).
        if capacity == "DEPUTY" and run["due_at"] < now:
            count += 1
        elif capacity == "REVIEWER" and (run["status"] == "AWAITING_UPLOAD"
                                         or progress["required"] - progress["decided"] - progress["self_blocked"] - progress["no_decider"] > 0):
            count += 1
    return count


def trigger_run(scenario: str, control_type: str, subject_id: int | None, now: datetime | None = None) -> dict:
    """Manueller Ausloeser (POST /sofa/controls/runs); der Lauf lebt nur in diesem Prozess."""
    now = now or berlin_now()
    persona = PERSONAS[scenario]
    if not persona["admin"]:
        raise PermissionError("forbidden")
    key = "process" if control_type == "PROCESS" else f"{control_type.lower()}:{subject_id}"
    subject = next((s for s in _subjects() if s["key"] == key), None)
    if subject is None:
        raise LookupError("subject_not_found")
    world, runs = _all_runs(now.date(), now)
    previous = [run for run in runs if run["subject_key"] == key]
    if previous and (now - previous[-1]["created_at"]) < timedelta(minutes=1):
        raise FileExistsError("run_exists")
    period_from = previous[-1]["created_at"] if previous else datetime.combine(world["active_from"], time(0, 0), BERLIN)
    rng = random.Random(f"manual-{key}-{now.isoformat()}")
    state = "upload" if control_type == "SYSTEM" else "open"
    run = _build_run(0, subject, now, period_from, world["completion_days"], state, 0, now, rng, trigger="MANUAL")
    run["run_id"] = 4000 + len(runs) + 1
    _EXTRA_RUNS.setdefault(now.date(), []).append(run)
    return _head(run, persona, now)


def page_context(scenario: str) -> dict:
    persona = PERSONAS[scenario]
    return {
        "mock": scenario,
        "persona": persona["label"],
        "personas": [{"key": key, "label": value["label"]} for key, value in PERSONAS.items()],
        "can_view_all": persona["view_all"],
        "can_admin": persona["admin"],
    }


def run_page_context(scenario: str) -> dict:
    """Kontext des Kontrollfensters: wer schaut und welche SOFA-Funktionen die Schnellzugriffe brauchen."""
    persona = PERSONAS[scenario]
    # Backlogs der Person (im Echtbetrieb aus /sofa/me): entscheidet, ob ein Aufgaben-Link Sinn ergibt.
    return {**page_context(scenario), "me": _person(persona["user_id"]), "can_edit_accounts": persona["edit_accounts"],
            "backlogs": ["IT"] if persona["admin"] else [], "all_backlogs": False}


# ---------- Kontrollfenster: Positionen und Schreibaktionen (9.3–9.6 plus Wuensche) ----------

def _locate(scenario: str, run_id: int, now: datetime) -> tuple[dict, dict]:
    persona = PERSONAS[scenario]
    _, runs = _all_runs(now.date(), now)
    run = next((run for run in runs if run["run_id"] == run_id), None)
    if run is None or not _visible(run, persona):
        raise MockError(404, "run_not_found", "Kontrolle nicht gefunden.")
    return run, persona


def _open_for_write(run: dict, now: datetime) -> None:
    if run["status"] == "COMPLETED":
        raise MockError(409, "run_completed", "Die Kontrolle ist abgeschlossen.")
    _STATE[(now.date(), run["run_id"])] = run


def _check_actor(run: dict, item: dict, persona: dict) -> None:
    """9.0 B4: eigene Position (nur Rollenkontrolle) vor fehlender Pruefer-Eigenschaft."""
    if run["control_type"] == "ROLE" and persona["user_id"] in item.get("_affected", {item["_subject"]}):
        raise MockError(403, "self_affected", "Eigene Positionen entscheiden andere Prüfer.")
    if _capacity(run, persona["user_id"]) is None:
        raise MockError(403, "not_reviewer", "Nur Prüferrolle oder Vertretung dürfen bewerten.")


def _writable(run: dict, persona: dict, now: datetime) -> None:
    """Schreibende Routen am Lauf (Upload, Abschluss): abgeschlossene Laeufe sind gesperrt (E9); schreiben duerfen
    Prueferrolle und Vertretung mit denselben Rechten (3.6)."""
    _open_for_write(run, now)
    if _capacity(run, persona["user_id"]) is None:
        raise MockError(403, "not_reviewer", "Nur Inhaber der Prüferrolle oder der Vertretung können hier bearbeiten.")


def _write_item(run: dict, persona: dict, item_id: int, now: datetime) -> dict:
    """Pruefreihenfolge 9.0 B4: run_completed, item_not_found, self_affected, not_reviewer."""
    _open_for_write(run, now)
    item = _find_item(run, item_id)
    _check_actor(run, item, persona)
    return item


def _rule(run: dict, item: dict, catalog: dict) -> str | None:
    """Katalogschluessel der Position (9.0 B4): Auffaelligkeit vor Befund; None ohne Katalog."""
    if item.get("flag"):
        return "FLAG_CONTENT" if run["control_type"] == "ROLE" and item["item_kind"] == "CONTENT" else "FLAG"
    code = item["finding_code"]
    return code if code and code in catalog else None


def _item_view(item: dict, run: dict, persona: dict, catalog: dict | None = None) -> dict:
    user = persona["user_id"]
    capacity = _capacity(run, user)
    mine = user in item.get("_affected", {item["_subject"]})
    catalog = _catalog(run) if catalog is None else catalog
    # 9.0 B4: P/V, OPEN, nicht selbst betroffen (nur Rolle) und Pflicht oder Befund mit Katalog.
    can_decide = (capacity is not None and run["status"] == "OPEN"
                  and not (run["control_type"] == "ROLE" and mine)
                  and (item["decision_required"] or _rule(run, item, catalog) is not None))
    return {
        "item_id": item["item_id"], "item_key": item["item_key"], "item_kind": item["item_kind"],
        "finding_code": item["finding_code"], "decision_required": item["decision_required"],
        "payload": item["payload"],
        # E3: in System- und Prozesskontrolle nur markiert, nicht gesperrt (Prozess: Person oder Ausloeser).
        "self_affected": mine,
        "can_decide": can_decide,
        # 9.0: die Zuordnung steht an der Position, nicht in der Bewertung (intern haelt der Mock sie dort).
        "decision": {key: value for key, value in item["decision"].items() if key != "match_item_id"}
        if item["decision"] else None,
        "match_item_id": (item["decision"] or {}).get("match_item_id"),
        "assist": item["assist"],  # Wunsch: Mitwirkungsanfragen an der Position
        "flag": item.get("flag"),  # Wunsch: vom Pruefer erfasste Auffaelligkeit an einer Position ohne Befund
    }


def run_items(scenario: str, run_id: int, now: datetime | None = None) -> dict:
    """GET …/items: immer alle Positionen des Laufs (K7); Filter und Sortierung im Client."""
    now = now or berlin_now()
    run, persona = _locate(scenario, run_id, now)
    catalog = _catalog(run)
    return {"items": [_item_view(item, run, persona, catalog) for item in run["items"]]}


def _find_item(run: dict, item_id: int) -> dict:
    item = next((item for item in run["items"] if item["item_id"] == item_id), None)
    if item is None:
        raise MockError(404, "item_not_found", "Position nicht gefunden.")
    return item


def _changed(run: dict, persona: dict, now: datetime, changed: list[dict]) -> dict:
    _refresh_system(run)
    catalog = _catalog(run)
    unique = list({id(item): item for item in changed}.values())
    return {"items": [_item_view(item, run, persona, catalog) for item in unique], "run": _detail(run, persona, now)}


def _release_partner(run: dict, item: dict, keep: int | None = None) -> list[dict]:
    """Eine Zuordnung aufloesen: der Partner verliert seine Bewertung (sie war dieselbe)."""
    partner_id = (item["decision"] or {}).get("match_item_id")
    if not partner_id or partner_id == keep:
        return []
    partner = _find_item(run, partner_id)
    partner["decision"] = None
    return [partner]


def _apply_decision(run: dict, item: dict, body: dict, persona: dict, now: datetime) -> list[dict]:
    """Bewertung pruefen und schreiben wie SD-API 9.0 B4 (decision_service._validate); liefert die geaenderten
    Positionen. Den Akteur prueft der Aufrufer (_write_item bzw. je Position im Bulk)."""
    item_id = item["item_id"]
    value = body.get("decision")
    if value not in ("CONFIRMED", "DEVIATION"):
        raise MockError(422, "decision_invalid", "decision ist CONFIRMED oder DEVIATION.", field="decision")
    comment = str(body.get("comment") or "").strip() or None
    ref = str(body.get("remedy_ref") or "").strip() or None
    for field, text, limit in (("comment", comment, 1000), ("remedy_ref", ref, 60)):
        if text and len(text) > limit:
            raise MockError(422, "too_long", f"{field} hat höchstens {limit} Zeichen.", field=field, limit=limit)
    action = body.get("remedy_action") or None
    status = body.get("remedy_status") or None
    if status is not None and status not in ("RESOLVED", "INITIATED"):
        raise MockError(422, "remedy_status_invalid", "remedy_status ist RESOLVED oder INITIATED.", field="remedy_status")
    match_id = body.get("match_item_id") or None
    role = run["control_type"] == "ROLE"
    catalog = _catalog(run)
    key = _rule(run, item, catalog)

    if key is None:
        if item["finding_code"]:
            raise MockError(409, "not_required", "Diese Position wird nicht bewertet.")
        if not item["decision_required"]:
            if role:
                raise MockError(409, "not_required", "Diese Position ist Beleg und wird nicht bewertet.")
            raise MockError(409, "flag_required", "Ohne Befund zuerst eine Auffälligkeit erfassen.")
        # Unauffaellige Pflichtposition der Rollenkontrolle: Rezertifizierung (BR 14.4, O5).
        if value == "DEVIATION":
            raise MockError(409, "flag_required", "Eine Abweichung braucht zuerst eine Auffälligkeit.")
        if action:
            raise MockError(422, "remedy_action_invalid", "Eine Bestätigung hat keine Maßnahme.", field="remedy_action")
        if status:
            raise MockError(422, "remedy_status_invalid", "Eine Bestätigung hat keinen Stand.", field="remedy_status")
        if match_id:
            raise MockError(422, "match_invalid", "Zuordnen gibt es nur zwischen NOT_IN_SOFA und MISSING_IN_SYSTEM.")
    elif value == "CONFIRMED":
        if match_id:
            raise MockError(422, "match_invalid", "Eine Zuordnung ist immer eine Abweichung.")
        if not catalog[key]["confirm"]:
            raise MockError(422, "confirm_not_allowed", "Bei diesem Befund muss eine Maßnahme dokumentiert werden.")
        if action:
            raise MockError(422, "remedy_action_invalid", "Eine Bestätigung hat keine Maßnahme.", field="remedy_action")
        if status:
            raise MockError(422, "remedy_status_invalid", "Eine Bestätigung hat keinen Stand.", field="remedy_status")
        if not comment:
            raise MockError(422, "comment_required", "Eine Bestätigung trotz Befund braucht einen Kommentar.",
                            field="comment")
    else:
        if not action:
            raise MockError(422, "remedy_required", "Eine Abweichung braucht eine Maßnahme.", field="remedy_action")
        allowed = {entry["code"]: entry["status"] for entry in catalog[key]["actions"]}
        if match_id:
            allowed = {code: None for code in MATCH_ACTIONS}
        if action not in allowed:
            raise MockError(422, "remedy_action_invalid", f"Maßnahme {action} passt nicht zu dieser Position.",
                            field="remedy_action")
        fixed = allowed[action]
        if fixed:
            if status not in (None, fixed):
                raise MockError(422, "remedy_status_invalid", f"Bei {action} ist der Stand {fixed}.", field="remedy_status")
            status = fixed
        elif not status:
            raise MockError(422, "remedy_required", "Eine Abweichung braucht einen Stand.", field="remedy_status")
        if not comment:
            raise MockError(422, "comment_required", "Eine Abweichung braucht einen Kommentar.", field="comment")
    if value == "CONFIRMED":
        action = status = None

    partner = None
    if match_id:
        partner = next((other for other in run["items"] if other["item_id"] == int(match_id)), None)
        own_partner = ((partner or {}).get("decision") or {}).get("match_item_id")
        if (partner is None or partner is item or {item["finding_code"], partner["finding_code"]} != MATCH_CLASSES
                or (partner["decision"] and own_partner != item_id)):
            raise MockError(422, "match_invalid",
                            "Zuordnen nur zu einer offenen Gegenposition (NOT_IN_SOFA ↔ MISSING_IN_SYSTEM).")
    changed = [item] + _release_partner(run, item, keep=partner["item_id"] if partner else None)
    item["decision"] = _decision(value, action, status, comment, persona["user_id"], now, ref=ref,
                                 match=partner["item_id"] if partner else None)
    if partner:
        changed += _release_partner(run, partner, keep=item_id)
        partner["decision"] = {**item["decision"], "match_item_id": item_id}
        changed.append(partner)
    return changed


def decide(scenario: str, run_id: int, item_id: int, body: dict, now: datetime | None = None) -> dict:
    """PUT …/items/{item_id}/decision nach 9.4, plus remedy_action, remedy_ref und match_item_id (Wunsch)."""
    now = now or berlin_now()
    run, persona = _locate(scenario, run_id, now)
    item = _write_item(run, persona, item_id, now)
    return _changed(run, persona, now, _apply_decision(run, item, body, persona, now))


BULK_MAX = 200


def decide_bulk(scenario: str, run_id: int, body: dict, now: datetime | None = None) -> dict:
    """POST …/decisions/bulk (K6): dieselbe Bewertung fuer mehrere Positionen mit demselben finding_code; "kein Befund"
    zaehlt als eigener Wert. Damit auch "Alle gezeigten bestaetigen" der Rollenkontrolle (decision CONFIRMED).
    Jede Position wird wie bei PUT …/decision geprueft und mit Bearbeiter gespeichert; die Antwort meldet je ID das
    Ergebnis im Muster der Task-Bulk-Routen. Zuordnungen gehen nur einzeln."""
    now = now or berlin_now()
    ids = _bulk_ids(body)
    if body.get("match_item_id"):
        raise MockError(422, "match_invalid", "Zuordnen geht nur einzeln.")
    run, persona = _locate(scenario, run_id, now)
    _open_for_write(run, now)
    by_id = {item["item_id"]: item for item in run["items"]}
    # 9.0 B4: mixed_findings nur ueber die gefundenen Positionen; unbekannte IDs als Ergebnis item_not_found.
    if len({by_id[item_id]["finding_code"] for item_id in ids if item_id in by_id}) > 1:
        raise MockError(422, "mixed_findings", "Gemeinsam bewertet werden nur Positionen mit demselben Befund.")
    payload = {key: body.get(key) for key in ("decision", "remedy_status", "remedy_action", "remedy_ref", "comment")}
    results, changed = [], []
    for item_id in ids:
        try:
            item = by_id.get(item_id)
            if item is None:
                raise MockError(404, "item_not_found", f"Position [{item_id}] gehört nicht zu diesem Lauf.")
            _check_actor(run, item, persona)
            changed += _apply_decision(run, item, payload, persona, now)
            results.append({"item_id": item_id, "ok": True, "code": None, "message": None})
        except MockError as error:
            results.append({"item_id": item_id, "ok": False, "code": error.code, "message": error.message})
    return {"results": results, **_changed(run, persona, now, changed)}


def _bulk_ids(body: dict) -> list[int]:
    ids = [int(value) for value in (body or {}).get("item_ids") or [] if str(value).isdigit()]
    if not ids or len(ids) > BULK_MAX or len(set(ids)) != len(ids):
        raise MockError(422, "items_invalid", f"1 bis {BULK_MAX} verschiedene Positionen wählen.")
    return ids


def undecide(scenario: str, run_id: int, item_id: int, now: datetime | None = None) -> dict:
    """DELETE …/decision: setzt die Bewertung zurueck, bei einer Zuordnung beide Positionen."""
    now = now or berlin_now()
    run, persona = _locate(scenario, run_id, now)
    item = _write_item(run, persona, item_id, now)
    if not item["decision"]:
        raise MockError(409, "decision_not_found", "Die Position ist nicht bewertet.")
    changed = [item] + _release_partner(run, item)
    item["decision"] = None
    return _changed(run, persona, now, changed)


def upload(scenario: str, run_id: int, filename: str, content: bytes, list_date: str | None, replace: bool,
           now: datetime | None = None) -> dict:
    """POST …/upload nach 9.5 und 10: Parsen, Stand pruefen, bei vorhandenen Bewertungen 409 ohne replace."""
    now = now or berlin_now()
    run, persona = _locate(scenario, run_id, now)
    if run["control_type"] != "SYSTEM":
        raise MockError(409, "not_system_control", "Upload nur bei der Systemkontrolle.")
    _writable(run, persona, now)
    try:
        list_day = date.fromisoformat(str(list_date or ""))
    except ValueError:
        raise MockError(422, "list_date_invalid", "Stand der Liste fehlt.") from None
    if list_day > now.date():
        raise MockError(422, "list_date_invalid", "Stand der Liste liegt in der Zukunft.")
    rows, errors, warnings = items_mock.parse_upload(filename, content)
    if errors:
        raise MockError(422, "upload_invalid", "Die Liste enthält Fehler.", errors=errors[:200],
                        error_count=len(errors))
    if not rows:
        raise MockError(422, "upload_invalid", "Die Liste enthält keine Zeilen.", errors=[], error_count=0)
    # P4: verworfen werden Bewertungen und Auffaelligkeiten ohne Bewertung.
    decided = sum(1 for item in run["items"] if item["decision"] or item.get("flag"))
    if decided and not replace:
        raise MockError(409, "decisions_exist", "Es gibt schon Bewertungen.", count=decided)
    replaced = list((run["upload"] or {}).get("replaced", []))
    if run["upload"]:
        replaced.append({"at": _stamp(now), "by": _person_ref(persona["user_id"]), "filename": run["upload"]["filename"],
                         "discarded": decided})
    case = _case(run["subject"]["id"], run["created_at"].date())
    _set_positions(run, items_mock.compare(rows, case, now.date()))
    run["upload"] = _upload_info(run, filename, content, list_day, now, persona["user_id"], replaced)
    run["upload_content"] = content
    _refresh_system(run)
    return {"rows": run["upload"]["rows"], "matched": run["upload"]["matched"], "findings": run["finding_counts"],
            "warnings": warnings, "run": _detail(run, persona, now)}


def complete(scenario: str, run_id: int, comment: str | None, now: datetime | None = None) -> dict:
    """POST …/complete nach 9.6: nur ohne Blocker, danach versiegelt (11)."""
    now = now or berlin_now()
    run, persona = _locate(scenario, run_id, now)
    _writable(run, persona, now)
    comment = str(comment or "").strip() or None
    if comment and len(comment) > 1000:
        raise MockError(422, "too_long", "Kommentar höchstens 1000 Zeichen.")
    blockers = _blockers(run)
    if blockers:
        raise MockError(409, "incomplete", "Die Kontrolle kann noch nicht abgeschlossen werden.", blockers=blockers)
    run["completed"] = {"at": _stamp(now), "by": _person(persona["user_id"]), "comment": comment}
    _refresh_system(run)
    run["seal_digest"] = _seal(run)
    return _detail(run, persona, now)


def _mails_enabled() -> None:
    if not MAILS_ENABLED:
        raise MockError(503, "mail_disabled", "Der Mailversand ist abgeschaltet.")


def _message(body: dict, limit: int) -> str:
    message = str((body or {}).get("message") or "").strip()
    if len(message) > limit:
        raise MockError(422, "too_long", f"Die Nachricht hat höchstens {limit} Zeichen.", field="message", limit=limit)
    return message


def assist(scenario: str, run_id: int, body: dict, now: datetime | None = None) -> dict:
    """Wunsch POST …/runs/{run_id}/assist: Bitte um Mitwirkung an eine Person aus der Prueferrolle (ohne den
    Absender), zur ganzen Kontrolle oder mit item_id zu einer Position; optional eigener Text."""
    now = now or berlin_now()
    run, persona = _locate(scenario, run_id, now)
    _writable(run, persona, now)
    # 9.0 B5: too_long, item_not_found, recipient_invalid, mail_disabled, recipient_no_mailbox.
    _message(body, MESSAGE_MAX)
    item = _find_item(run, int(body["item_id"])) if body.get("item_id") is not None else None
    pool = _deciders(run) - {persona["user_id"]}  # Pruefer und Vertretung (3.6)
    user_id = body.get("user_id") if isinstance(body.get("user_id"), int) else None
    if user_id not in pool:
        raise MockError(422, "recipient_invalid", "Empfänger ist ein anderer Inhaber von Prüferrolle oder Vertretung.")
    _mails_enabled()
    if user_id in NO_MAILBOX:
        raise MockError(422, "recipient_no_mailbox", "Der Empfänger hat kein eindeutiges Postfach.")
    changed = []
    if item is not None:
        item["assist"] = [entry for entry in item["assist"] if entry["to"]["id"] != user_id] + [
            {"to": _person(user_id), "by": _person(persona["user_id"]), "at": _stamp(now)}]
        changed.append(item)
    return {"to": PERSONS[user_id], **_changed(run, persona, now, changed)}


def flag(scenario: str, run_id: int, item_id: int, body: dict, now: datetime | None = None) -> dict:
    """Wunsch PUT …/items/{item_id}/flag: Auffaelligkeit an einer Position ohne Befund. Die Position wird Pflicht,
    bewertet wird sie mit einer freien Massnahme (OTHER)."""
    now = now or berlin_now()
    run, persona = _locate(scenario, run_id, now)
    item = _write_item(run, persona, item_id, now)
    if item["finding_code"] or item["decision"] or (run["control_type"] == "ROLE" and not item["decision_required"]):
        raise MockError(409, "flag_not_allowed", "Eine Auffälligkeit gibt es nur an unbewerteten Positionen ohne Befund.")
    note = str((body or {}).get("note") or "").strip()
    if not note:
        raise MockError(422, "note_required", "Auffälligkeit beschreiben.")
    if len(note) > FLAG_NOTE_MAX:
        raise MockError(422, "too_long", f"Höchstens {FLAG_NOTE_MAX} Zeichen.")
    item["flag"] = {"note": note, "by": _person(persona["user_id"]), "at": _stamp(now)}
    item["decision_required"] = True
    return _changed(run, persona, now, [item])


def unflag(scenario: str, run_id: int, item_id: int, now: datetime | None = None) -> dict:
    """Wunsch DELETE …/items/{item_id}/flag: Auffaelligkeit zuruecknehmen, samt ihrer Bewertung."""
    now = now or berlin_now()
    run, persona = _locate(scenario, run_id, now)
    item = _write_item(run, persona, item_id, now)
    if not item.get("flag"):
        raise MockError(409, "flag_not_found", "Die Position hat keine Auffälligkeit.")
    item["flag"] = item["decision"] = None
    item["decision_required"] = item.get("_base_required", False)  # Rollenkontrolle: bleibt Pflicht
    return _changed(run, persona, now, [item])


def upload_original(scenario: str, run_id: int, now: datetime | None = None) -> tuple[str, bytes]:
    now = now or berlin_now()
    run, _ = _locate(scenario, run_id, now)
    if not run.get("upload_content"):
        raise MockError(404, "upload_not_found", "Keine Liste hochgeladen.")
    return run["upload"]["filename"], run["upload_content"]


def _confirmed_by_completion(run: dict, item: dict) -> bool:
    """P8: vorgepruefte Prozesspositionen gelten mit dem Abschluss als bestaetigt."""
    return (run["status"] == "COMPLETED" and run["control_type"] == "PROCESS" and not item["finding_code"]
            and not item.get("flag") and not item["decision"])


def _seal_json(run: dict) -> dict | None:
    """Siegelumfang nach 9.0 B4 (final 3.5); im Siegel ist flag.by die User-ID."""
    if not run["completed"]:
        return None
    keys = {item["item_id"]: item["item_key"] for item in run["items"]}
    items = []
    for item in run["items"]:
        decision, flag = item["decision"] or {}, item.get("flag")
        items.append({
            "item_key": item["item_key"], "decision": decision.get("value"), "remedy_action": decision.get("remedy_action"),
            "remedy_status": decision.get("remedy_status"), "remedy_ref": decision.get("remedy_ref"),
            "match_item_key": keys.get(decision.get("match_item_id")),
            "flag": {"note": flag["note"], "by": flag["by"]["id"], "at": flag["at"]} if flag else None,
            "comment": decision.get("comment"), "decided_by_user_id": (decision.get("by") or {}).get("id"),
            "decided_at": decision.get("at"), "confirmed_by_completion": _confirmed_by_completion(run, item),
        })
    return {"run_id": run["run_id"], "control_type": run["control_type"], "subject": run["subject"],
            "reviewer_role": _person_role(run["reviewer_role_id"]),
            "deputy_role": _person_role(run["deputy_role_id"]) if run.get("deputy_role_id") else None,
            "period": {"from": _stamp(run["period_from"]), "to": _stamp(run["created_at"])},
            "upload_sha256": (run["upload"] or {}).get("sha256"), "replaced": (run["upload"] or {}).get("replaced", []),
            "completed_by_user_id": run["completed"]["by"]["id"], "completed_at": run["completed"]["at"],
            "completion_comment": run["completed"]["comment"],
            "items": sorted(items, key=lambda entry: entry["item_key"])}


def _person_role(role_id: int) -> dict:
    role = _role_with_holders(role_id)
    return {"id": role["id"], "name": role["name"]}


def evidence(scenario: str, run_id: int, now: datetime | None = None) -> dict:
    """GET …/evidence nach 9.0 B4: Laufdetail mit nachgerechnetem integrity, alle Positionen nach item_id mit
    eingefrorenem Payload (ohne Live-Felder), Bewertung, Zuordnung, Auffaelligkeit und Siegel."""
    now = now or berlin_now()
    run, persona = _locate(scenario, run_id, now)
    detail = _detail(run, persona, now)
    awaiting = run["status"] == "AWAITING_UPLOAD"
    integrity = {**detail["integrity"], "verified": None if awaiting else True}  # der Mock wird nicht manipuliert
    detail["integrity"] = integrity
    keys = {item["item_id"]: item["item_key"] for item in run["items"]}
    items = []
    for item in sorted(run["items"], key=lambda entry: entry["item_id"]):
        decision = item["decision"]
        match_id = (decision or {}).get("match_item_id")
        items.append({
            "item_id": item["item_id"], "item_key": item["item_key"], "item_kind": item["item_kind"],
            "finding_code": item["finding_code"], "decision_required": item["decision_required"],
            "payload": item["payload"],
            "decision": {key: decision[key] for key in ("value", "remedy_action", "remedy_status", "remedy_ref",
                                                         "comment", "by", "at")} if decision else None,
            "match_item_id": match_id, "match_item_key": keys.get(match_id),
            "flag": item.get("flag"), "confirmed_by_completion": _confirmed_by_completion(run, item),
        })
    return {"run": detail, "items": items, "seal": _seal_json(run), "integrity": integrity}


def evidence_archive(scenario: str, run_id: int, now: datetime | None = None) -> tuple[str, bytes]:
    """Archivierter Nachweis als ZIP aus evidence() und der Originalliste, wie der BFF im Echtbetrieb."""
    now = now or berlin_now()
    run, _ = _locate(scenario, run_id, now)
    if run["status"] != "COMPLETED":
        raise MockError(409, "run_not_completed", "Die Kontrolle ist noch nicht abgeschlossen.")
    upload = (run["upload"]["filename"], run["upload_content"]) if run.get("upload_content") else None
    return controls_evidence.build_archive(evidence(scenario, run_id, now), upload)


def sample_list(scenario: str, run_id: int, variant: str, now: datetime | None = None) -> tuple[str, bytes]:
    """Nur Mock: Beispielliste zum Ausprobieren des Uploads (gueltig oder mit Fehlern)."""
    now = now or berlin_now()
    run, _ = _locate(scenario, run_id, now)
    if run["control_type"] != "SYSTEM":
        raise MockError(404, "run_not_found", "Kontrolle nicht gefunden.")
    case = _case(run["subject"]["id"], run["created_at"].date())
    name = "fehlerhaft" if variant == "invalid" else "liste"
    return f"{_slug(run)}_{name}.csv", items_mock.sample_csv(case, "invalid" if variant == "invalid" else "valid")


def task_reminder(scenario: str, run_id: int, item_id: int, body: dict | None = None,
                  now: datetime | None = None) -> dict:
    """Wunsch POST …/items/{item_id}/task-reminder: Erinnerung an die offene Aufgabe der Position.
    In Bearbeitung → an den Bearbeiter, sonst an alle des Backlogs. Der Text steht danach als Notiz in der Aufgabe
    (fester Block plus eigener Text, zusammen hoechstens 255 Zeichen)."""
    now = now or berlin_now()
    run, persona = _locate(scenario, run_id, now)
    _writable(run, persona, now)
    message = _message(body, MESSAGE_MAX)
    item = _find_item(run, item_id)
    task = _item_task(item, (body or {}).get("task_id"))
    block = _reminder_block(run, task)
    limit = TASK_NOTE_MAX - len(block) - 1
    if message and len(message) > limit:  # P5: den festen Block baut der Server, limit = Zeichen fuer den eigenen Text
        raise MockError(422, "too_long", f"Die Nachricht hat höchstens {limit} Zeichen.", field="message", limit=limit)
    target = "assignee" if task.get("assignee") else "backlog"
    to = task["assignee"]["name"] if task.get("assignee") else (task.get("backlog") or {}).get("name") or "ohne Backlog"
    _mails_enabled()
    if target == "assignee":
        sent = [task["assignee"]["id"]]
        if sent[0] in NO_MAILBOX:
            raise MockError(422, "recipient_no_mailbox", "Der Bearbeiter hat kein eindeutiges Postfach.")
    else:
        members = BACKLOG_MEMBERS.get((task.get("backlog") or {}).get("identifier"), ())
        sent = [user for user in members if user not in NO_MAILBOX]
        if not sent:
            raise MockError(422, "recipient_no_mailbox", "Im Backlog der Aufgabe ist niemand mit eindeutigem Postfach.")
    return {"target": target, "to": to, "task_id": task["id"], "note": " ".join(filter(None, (block, message))),
            "recipients": [_person(user) for user in sent]}


OPEN_TASK_STATUSES = ("OPEN", "IN_PROGRESS", "BLOCKED")
# Mitglieder der Backlogs im Mock (Empfaenger einer Erinnerung ohne Bearbeiter).
BACKLOG_MEMBERS = {"IT": (9009, 9004), "OFFICE": (9007,)}


def _item_task(item: dict, task_id) -> dict:
    """9.0 B5: Aufgabe aus dem eingefrorenen Beleg (task, tasks[], granted_by, auch verschachtelt), live offen.
    Ohne task_id die einzige offene; mehrere → task_required, keine → task_not_open."""
    tasks = _payload_tasks(item["payload"])
    open_tasks = {key: task for key, task in tasks.items() if task.get("status") in OPEN_TASK_STATUSES}
    if task_id is None:
        if len(open_tasks) > 1:
            raise MockError(422, "task_required", "Die Position hat mehrere offene Aufgaben; task_id fehlt.")
        if not open_tasks:
            raise MockError(409, "task_not_open", "Die Position hat keine offene Aufgabe.")
        return next(iter(open_tasks.values()))
    if not isinstance(task_id, int) or task_id not in tasks:
        raise MockError(404, "task_not_found", f"Aufgabe [{task_id}] gehört nicht zu dieser Position.")
    if task_id not in open_tasks:
        raise MockError(409, "task_not_open", f"Aufgabe [{task_id}] ist nicht mehr offen.")
    return open_tasks[task_id]


def task_logs(scenario: str, run_id: int, item_id: int, task_id: int, now: datetime | None = None) -> list[dict]:
    """Wunsch GET …/items/{item_id}/tasks/{task_id}/logs: Verlauf einer Entzugsaufgabe (task_logs) fuer alle, die den
    Lauf sehen, auch ohne Zugriff auf den Backlog. Form wie GET /sofa/tasks/{id}/logs."""
    now = now or berlin_now()
    run, _ = _locate(scenario, run_id, now)
    item = _find_item(run, item_id)
    # 9.0 B4: jede Aufgabe aus dem eingefrorenen Beleg (task, tasks[], granted_by, auch verschachtelt).
    task = _payload_tasks(item["payload"]).get(task_id)
    if task is None:
        raise MockError(404, "task_not_found", "Aufgabe gehört nicht zu dieser Position.")
    if not item["payload"].get("process") or task not in (item["payload"].get("tasks") or []):
        return []  # der Mock kennt Verlaeufe nur fuer Entzugsaufgaben der Prozesskontrolle
    return [entry for entry in process_mock.task_log(task, item["payload"]["process"], run["created_at"], PERSONS)
            if datetime.fromisoformat(entry["timestamp"]) <= now]


def _payload_tasks(value) -> dict:
    found = {}
    if isinstance(value, dict):
        for key, child in value.items():
            if key in ("task", "granted_by") and isinstance(child, dict) and isinstance(child.get("id"), int):
                found[child["id"]] = child
            elif key == "tasks" and isinstance(child, list):
                found.update({entry["id"]: entry for entry in child if isinstance(entry, dict) and "id" in entry})
            found.update(_payload_tasks(child))
    elif isinstance(value, list):
        for child in value:
            found.update(_payload_tasks(child))
    return found


def _reminder_block(run: dict, task: dict) -> str:
    due = f", fällig {datetime.fromisoformat(task['due']).strftime('%d.%m.%Y')}" if task.get("due") else ""
    display_id = f"KTR-{run['created_at'].year}-{run['run_id']:06d}"
    return f"Erinnerung aus Kontrolle {display_id}: bitte erledigen{due}."
