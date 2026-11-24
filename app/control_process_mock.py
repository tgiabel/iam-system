"""Positionen der Prozesskontrolle fuer den Mock: ein Entzugsprozess je Position (SD-API-Plan 6.2).

Reine Funktionen ohne Zustand. Ein Lauf prueft alle Prozesse mit Entzugsaufgaben, deren Frist im Pruefzeitraum
liegt, plus offene Entzuege mit frueherer Frist (Uebertrag). Den Befund leitet der Mock so ab, wie ihn die SD-API
liefern soll; die Felder ueber dem Plan (Backlog, Bearbeiter, Weg, aktueller Stand) sind Wuensche aus
docs/backend-request-control-system.md. Den Zustand (Bewertungen, Abschluss) haelt control_system_mock.
Alle Daten sind synthetisch.
"""
from __future__ import annotations

import json
import random
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from app import control_items_mock as items_mock

BERLIN = ZoneInfo("Europe/Berlin")

PROCESS_LABELS = {
    "OFFBOARDING": "Offboarding", "SKILL_REMOVAL": "Rollenentzug", "CHANGE": "Abteilungswechsel",
    "TEMPORARY_ROLE": "Temporäre Rolle", "ROLLBACK": "Rücknahme",
}
# Was die Frist ist: Meilenstein des Prozesses (Wunsch due_label).
DUE_LABELS = {
    "OFFBOARDING": "Austritt", "SKILL_REMOVAL": "Entzug", "CHANGE": "Wechsel", "TEMPORARY_ROLE": "Ablauf",
    "ROLLBACK": "Rücknahme",
}

# Ressourcen mit Entzugsaufgabe: Name, System, Backlog, Weg (BOT oder manuell).
_OFFBOARDING = (
    ("Konto", "Verzeichnisdienst", "IT", "BOT"), ("Postfach", "Mail & Office", "IT", "BOT"),
    ("Agent", "Telefonie", "OFFICE", "MANUAL"), ("Zugang", "Planung", "OFFICE", "MANUAL"),
    ("Leser", "Wissensdatenbank", "IT", "BOT"), ("Agent", "Kundenportal", "OFFICE", "MANUAL"),
    ("Skill Rückruf", "Telefonie", "OFFICE", "MANUAL"), ("Vorlagen Rückruf", "Kundenportal", "OFFICE", "MANUAL"),
    ("Laufwerk Team", "Verzeichnisdienst", "IT", "BOT"),
)
_SKILLS = ("Beschwerde", "Reklamation", "Kündigung", "Rückruf", "Vertragswechsel", "Rechnung", "Chat", "Englisch")
_CHANGES = (("Team Nord", "Team Süd"), ("Agent", "Backoffice"), ("Team Süd", "Team Nord"))
_TEMPORARY = ("Homeoffice", "Extern")

# Wer im Mock was ausloest und umsetzt (B8: IT loest fast alle Offboardings und Rollenentzuege aus).
IT_STAFF = (9006, 9009)
OFFICE_STAFF = (9007, 9008)
TEAM_LEADS = (9007, 9008)
_BACKLOGS = items_mock.BACKLOGS

# Drehbuch des aktuellen Laufs. at: Frist als Tag im Pruefzeitraum (negativ: vor dem Zeitraum, Uebertrag),
# lead: Tage zwischen Anlage und Frist (negativ: nach der Frist angelegt), late/open: je Aufgabenindex,
# live: Tage nach dem Einfrieren, an denen eine offene Aufgabe inzwischen erledigt wurde, decided: Bewertung.
SCRIPT = (
    {"type": "OFFBOARDING", "at": 12, "n": 7},
    {"type": "OFFBOARDING", "at": 20, "n": 8, "late": {2: 1, 5: 3}},
    {"type": "OFFBOARDING", "at": 26, "n": 6, "lead": -4, "late": "all", "decided": "notice"},
    {"type": "SKILL_REMOVAL", "at": 30, "n": 2, "late": {0: 5}, "decided": "execution"},
    {"type": "OFFBOARDING", "at": 33, "n": 7, "late": {3: 9}, "manual": {0: True}},
    {"type": "SKILL_REMOVAL", "at": 35, "n": 2, "initiator": 9003},
    {"type": "OFFBOARDING", "at": 40, "n": 6, "lead": -2, "late": "all"},
    {"type": "OFFBOARDING", "at": 45, "n": 8, "late": {5: 2, 6: 2, 7: 2}},
    {"type": "SKILL_REMOVAL", "at": 48, "n": 2, "cancel": "MANUAL", "decided": "confirm"},
    {"type": "SKILL_REMOVAL", "at": 52, "n": 3, "cancel": "SUPERSEDED", "superseded_by": 10},
    {"type": "OFFBOARDING", "at": 55, "n": 7, "person_of": 9},
    {"type": "CHANGE", "at": 60, "n": 3, "due_unknown": True},
    {"type": "SKILL_REMOVAL", "at": 62, "n": 1, "initiator": 9003, "late": {0: 2}},
    {"type": "TEMPORARY_ROLE", "at": 70, "n": 1, "open": {0: "IN_PROGRESS"}, "live": {0: 3}},
    {"type": "OFFBOARDING", "at": 80, "n": 6, "open": {3: "OPEN"}},
    {"type": "OFFBOARDING", "at": -8, "n": 5, "open": {4: "OPEN"}},
    *({"type": "OFFBOARDING", "at": at, "n": n} for at, n in ((4, 6), (9, 8), (16, 5), (23, 7), (38, 6), (50, 9),
                                                             (58, 7), (66, 6), (74, 8), (85, 5))),
    *({"type": "SKILL_REMOVAL", "at": at, "n": n} for at, n in ((7, 2), (18, 3), (43, 1), (57, 2), (77, 2), (88, 3))),
    {"type": "CHANGE", "at": 28, "n": 3}, {"type": "CHANGE", "at": 72, "n": 2},
    {"type": "TEMPORARY_ROLE", "at": 15, "n": 1}, {"type": "TEMPORARY_ROLE", "at": 64, "n": 1},
    {"type": "ROLLBACK", "at": 47, "n": 1},
)


def _past_script(rng: random.Random) -> list[dict]:
    """Abgeschlossene Vorquartale: dasselbe Drehbuch verschoben, ohne Uebertrag und ohne offene Entzuege."""
    script = []
    for spec in SCRIPT:
        if spec["at"] < 0:
            continue
        spec = {key: value for key, value in spec.items() if key not in ("open", "live", "decided")}
        spec["at"] = max(1, min(88, spec["at"] + rng.randint(-6, 6)))
        if "late" in spec and rng.random() < 0.3:
            del spec["late"]
        script.append(spec)
    return script


def _stamp(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def _at(day: date, hour: int, minute: int = 0) -> datetime:
    return datetime.combine(day, time(hour, minute), BERLIN)


def _ref(people: dict, user_id: int | None) -> dict | None:
    if user_id is None:
        return None
    person = people[user_id]
    return {"id": user_id, "name": person["name"], "is_active": person["is_active"]}


def _resources(spec: dict, rng: random.Random) -> tuple[list[tuple], dict | None, dict | None]:
    """Ressourcen mit Entzugsaufgabe, dazu Rolle bzw. Wechsel des Prozesses."""
    kind, count = spec["type"], spec["n"]
    if kind == "OFFBOARDING":
        return list(_OFFBOARDING[:count]), None, None
    if kind in ("SKILL_REMOVAL", "ROLLBACK"):
        skill = rng.choice(_SKILLS)
        options = [(f"Skill {skill}", "Telefonie", "OFFICE", "MANUAL"), (f"Vorlagen {skill}", "Kundenportal", "OFFICE", "MANUAL"),
                   (f"Bereich {skill}", "Wissensdatenbank", "IT", "BOT")]
        return options[:count], {"name": f"Skill {skill}"}, None
    if kind == "TEMPORARY_ROLE":
        role = rng.choice(_TEMPORARY)
        return [("VPN", "Verzeichnisdienst", "IT", "BOT")][:count], {"name": role}, None
    old, new = rng.choice(_CHANGES)
    options = [(f"Laufwerk {old}", "Verzeichnisdienst", "IT", "BOT"), (f"Gruppe {old}", "Telefonie", "OFFICE", "MANUAL"),
               (f"Schichtplan {old}", "Planung", "OFFICE", "MANUAL")]
    return options[:count], {"name": old}, {"from": old, "to": new}


def _initiator(spec: dict, rng: random.Random) -> int:
    if spec.get("initiator"):
        return spec["initiator"]
    if spec["type"] in ("OFFBOARDING", "ROLLBACK"):
        return rng.choice(IT_STAFF)
    if spec["type"] == "SKILL_REMOVAL":
        return rng.choice(IT_STAFF) if rng.random() < 0.7 else rng.choice(TEAM_LEADS)
    return 9002  # Abteilungswechsel und temporaere Rolle: Produktionsleitung


def _lead(spec: dict, rng: random.Random) -> int:
    if "lead" in spec:
        return spec["lead"]
    return {"OFFBOARDING": rng.randint(6, 24), "TEMPORARY_ROLE": rng.randint(20, 60)}.get(spec["type"], rng.randint(1, 6))


def _finding(process: dict, tasks: list[dict]) -> str | None:
    """Befund nach 6.2; Abbruch vor Frist vor Offen vor Verspaetung. Abgeloest (SUPERSEDED) ist unauffaellig."""
    cancellation = process["cancellation"]
    if cancellation and cancellation["kind"] == "MANUAL":
        return "CANCELLED"
    if cancellation:
        return None
    if any(task["due"] is None for task in tasks):
        return "DUE_UNKNOWN"
    if any(task["overdue_days"] for task in tasks):
        return "OPEN_OVERDUE"
    if any(task["late_days"] for task in tasks):
        return "LATE"
    return None


def build_case(period_from: datetime, frozen_at: datetime, named: dict[int, str], current: bool) -> list[dict]:
    """Positionen eines Laufs. `current`: Drehbuch des aktuellen Quartals, sonst ein abgeschlossenes Vorquartal."""
    rng = random.Random(f"process-case-{frozen_at.date().isoformat()}")
    people = items_mock.staff(named)
    pool = [pid for pid in people if pid not in named]
    rng.shuffle(pool)
    script = list(SCRIPT) if current else _past_script(rng)
    start, freeze = period_from.date(), frozen_at.date()
    span = max(1, (freeze - start).days - 2)
    process_id = 3000 + (freeze.toordinal() % 97) * 40
    task_id = 60000 + (freeze.toordinal() % 89) * 300
    positions, by_index = [], {}

    for index, spec in enumerate(script):
        process_id += rng.randint(3, 17)
        kind = spec["type"]
        due_day = start + timedelta(days=round(spec["at"] * span / 91))
        lead = _lead(spec, rng)
        started = _at(due_day - timedelta(days=lead), 9 + index % 6, (index * 7) % 60)
        person_id = by_index[spec["person_of"]]["person"]["id"] if "person_of" in spec else pool[index]
        person = dict(people[person_id])
        if kind == "OFFBOARDING":
            person.update(is_active=False, exit_date=due_day.isoformat())
        initiator = _initiator(spec, rng)
        resources, role, change = _resources(spec, rng)
        late, opened = spec.get("late") or {}, spec.get("open") or {}
        cancel = spec.get("cancel")

        tasks = []
        for position, (name, system, backlog, handling) in enumerate(resources):
            task_id += rng.randint(1, 9)
            due = None if spec.get("due_unknown") else due_day
            status, done_at, done_by, manual = "COMPLETED", None, None, False
            delay = (lead * -1 + (position % 2)) if late == "all" else late.get(position, 0)
            if cancel:
                status = "CANCELLED"
            elif position in opened:
                status = opened[position]
            else:
                day = due_day + timedelta(days=delay) if delay else max(started.date(), due_day - timedelta(days=rng.randint(0, 2)))
                manual = handling == "BOT" and bool((spec.get("manual") or {}).get(position))
                by_bot = handling == "BOT" and not delay and not manual
                done_at = _at(day, 6 if by_bot else 10 + position % 6, (position * 11) % 60)
                done_at = max(done_at, started + timedelta(minutes=40 + position * 9))  # nie vor der Anlage
                if handling == "MANUAL" or manual:
                    done_by = rng.choice(OFFICE_STAFF if backlog == "OFFICE" else IT_STAFF)
            assignee = rng.choice(OFFICE_STAFF if backlog == "OFFICE" else IT_STAFF) if status == "IN_PROGRESS" else None
            current_state = None
            if status in ("OPEN", "IN_PROGRESS"):
                live = (spec.get("live") or {}).get(position)
                current_state = ({"status": "COMPLETED", "completed_at": _stamp(_at(freeze + timedelta(days=live), 11)),
                                  "completed_by": _ref(people, assignee or OFFICE_STAFF[0])}
                                 if live else {"status": status, "completed_at": None, "completed_by": None})
            tasks.append({
                "id": task_id, "label": "Ressource entziehen",
                "resource": {"id": 5000 + position * 10 + len(name), "name": name, "system": system},
                "due": due.isoformat() if due else None, "due_source": "MILESTONE" if due else None,
                "status": status, "completed_at": _stamp(done_at), "completed_by": _ref(people, done_by),
                "late_days": (done_at.date() - due).days if done_at and due and done_at.date() > due else (0 if due else None),
                "overdue_days": (freeze - due).days if status in ("OPEN", "IN_PROGRESS") and due and freeze > due else 0,
                # Wunsch: Backlog, Bearbeiter, Weg und manueller Abschluss eines BOT-Entzugs.
                "backlog": {"identifier": backlog, "name": _BACKLOGS[backlog]}, "assignee": _ref(people, assignee),
                "handling": handling, "manual_completion": manual,
                "manual_note": "Bot-Lauf fehlgeschlagen, Konto manuell deaktiviert." if manual else None,
                # Wunsch: aktueller Stand offener Aufgaben beim Abruf (eingefroren ist der Stand zum Stichtag).
                "current": current_state,
            })

        cancellation = None
        if cancel == "MANUAL":
            cancellation = {"kind": "MANUAL", "at": _stamp(started + timedelta(days=1, hours=3)), "by": _ref(people, initiator),
                            "reason": "Rolle wird für die Urlaubsvertretung weiter benötigt.", "superseded_by": None}
        open_tasks = any(task["status"] in ("OPEN", "IN_PROGRESS") for task in tasks)
        ended = max((datetime.fromisoformat(task["completed_at"]) for task in tasks if task["completed_at"]), default=None)
        if open_tasks:
            ended = None
        elif cancellation:
            ended = datetime.fromisoformat(cancellation["at"])
        process = {
            "id": process_id, "type": kind, "label": PROCESS_LABELS[kind], "started_at": _stamp(started),
            "initiator": _ref(people, initiator),
            "status": "CANCELLED" if cancel else "RUNNING" if open_tasks else "COMPLETED",
            "ended_at": _stamp(ended),
            "due": None if spec.get("due_unknown") else due_day.isoformat(), "due_label": DUE_LABELS[kind],
            "role": role, "change": change, "cancellation": cancellation,
        }
        position = {"spec": spec, "process": process, "person": items_mock._person_ref(person), "tasks": tasks,
                    "carried": due_day < start}
        by_index[index] = position
        positions.append(position)

    # Abgeloest: der Rollenentzug endet mit dem Offboarding derselben Person (Verweis statt Befund).
    for index, position in by_index.items():
        target = position["spec"].get("superseded_by")
        if target is None or target not in by_index:
            continue
        successor = by_index[target]["process"]
        process = position["process"]
        process["cancellation"] = {"kind": "SUPERSEDED", "at": successor["started_at"], "by": successor["initiator"],
                                   "reason": None, "superseded_by": {"id": successor["id"], "type": successor["type"],
                                                                     "label": successor["label"]}}
        process["ended_at"] = successor["started_at"]

    items = []
    for position in positions:
        process, tasks = position["process"], position["tasks"]
        code = _finding(process, tasks)
        items.append({
            "item_key": f"process:{process['id']}", "item_kind": "REVOCATION", "finding_code": code,
            "decision_required": code is not None,
            "payload": {"process": process, "person": position["person"], "tasks": tasks,
                        "carried_over": position["carried"]},  # Wunsch: Uebertrag aus einem frueheren Zeitraum
            "_subject": None,
            "_affected": {position["person"]["id"], process["initiator"]["id"]},  # E3: Person oder Ausloeser
            "_decided": position["spec"].get("decided"),
        })
    return items


# ---------- Verlauf einer Entzugsaufgabe (task_logs, Form wie GET /sofa/tasks/{id}/logs) ----------

_PROVIDER_MAIL = "zugaenge@dienstleister.example"


def task_log(task: dict, process: dict, frozen_at: datetime, named: dict[int, str]) -> list[dict]:
    """Synthetischer Verlauf passend zum Stand der Aufgabe: Anlage, Uebernahme, Mail, Bot, Notizen, Abschluss.
    Verspaetungen bekommen eine erkennbare Ursache (spaet uebernommen, Bot-Fehler, Dienstleister, spaet angelegt)."""
    rng = random.Random(f"task-log-{task['id']}")
    entries: list[dict] = []

    def add(at: datetime, action: str, user_id: int | None = None, comment: str | None = None, details=None):
        entries.append({"timestamp": at.isoformat(), "task_id": task["id"], "action": action, "user_id": user_id,
                        "user_name": named.get(user_id) if user_id else None,
                        "details": json.dumps(details, ensure_ascii=False) if details is not None else None,
                        "comment": comment})

    created = datetime.fromisoformat(process["started_at"]) + timedelta(minutes=3)
    add(created, "CREATED")
    due = date.fromisoformat(task["due"]) if task["due"] else None
    done = datetime.fromisoformat(task["completed_at"]) if task["completed_at"] else None
    worker = (task["completed_by"] or task["assignee"] or {}).get("id") or rng.choice(
        OFFICE_STAFF if task["backlog"]["identifier"] == "OFFICE" else IT_STAFF)
    current = task.get("current") or {}

    if task["status"] == "CANCELLED":
        cancellation = process["cancellation"] or {}
        by = cancellation.get("superseded_by")
        note = f"Abgelöst durch {by['label']} #{by['id']}." if by else "Prozess abgebrochen."
        cancelled = datetime.fromisoformat(cancellation.get("at") or process["started_at"])
        add(max(cancelled, created + timedelta(minutes=1)), "CANCELED", None, note)
    elif task["handling"] == "BOT":
        failed = task["manual_completion"] or bool(task["late_days"]) or task["status"] != "COMPLETED"
        # Der Bot laeuft zur Frist bzw. kurz vor dem (fristgerechten) Abschluss, nie vor der Anlage.
        planned = done - timedelta(minutes=10) if done and not failed else _at(due, 6) if due else created
        if done and failed:
            planned = min(planned, _at(done.date(), 6))
        start = max(created + timedelta(minutes=5), planned)
        add(start, "BOT_DISPATCHED", None, "Integration gestartet")
        if not failed:
            add(start + timedelta(minutes=4), "BOT_RESPONSE", None, None, {"status": "SUCCESS"})
        else:
            add(start + timedelta(minutes=6), "BOT_RESPONSE", None, "Konto im Zielsystem gesperrt, Löschung abgelehnt.",
                {"status": "ERROR"})
            pickup = (done - timedelta(hours=2)) if done else start + timedelta(days=rng.randint(2, 6), hours=3)
            pickup = max(start + timedelta(minutes=8), pickup)
            add(min(pickup, done - timedelta(minutes=5)) if done else pickup, "ASSIGNED", worker)
            if task["status"] != "COMPLETED":
                add(max(start + timedelta(hours=1), pickup + timedelta(hours=1)), "COMMENTED", worker,
                    "Wartet auf Freigabe durch den IT-Betrieb.")
        if done:
            add(done, "COMPLETED", worker if failed else None, task["manual_note"] or ("Manuell entfernt." if failed else None))
    else:
        late = task["late_days"] or 0
        retro = due and created.date() > due
        if done and late and not retro and task["id"] % 2 == 0:
            # Rechtzeitig per Mail beauftragt, der Dienstleister hat spaet geloescht.
            assigned = max(created + timedelta(hours=1), _at(due - timedelta(days=1), 9, 10))
            add(assigned, "ASSIGNED", worker)
            add(assigned + timedelta(minutes=12), "MAIL_SENT", worker, "Mailbeauftragung versendet",
                {"recipient": _PROVIDER_MAIL, "subject": f"Zugang entziehen: {task['resource']['system']} · {task['resource']['name']}",
                 "body": "Bitte den Zugang zum Austrittstag entfernen und kurz bestätigen."})
            add(done - timedelta(minutes=20), "COMMENTED", worker, "Dienstleister hat die Löschung erst heute bestätigt.")
        elif done:
            # Spaet uebernommen bzw. sofort nach der (spaeten) Anlage erledigt.
            pickup = done - timedelta(hours=1, minutes=rng.randint(5, 50))
            if late and not retro:
                add(max(created + timedelta(hours=2), _at(due - timedelta(days=2), 9)), "ASSIGNED", worker)
                add(max(created + timedelta(hours=3), _at(due - timedelta(days=1), 16)), "RELEASED", worker,
                    "Urlaub, zurück in den Backlog.")
            add(min(max(created + timedelta(minutes=20), pickup), done - timedelta(minutes=5)), "ASSIGNED", worker)
        elif task["status"] == "IN_PROGRESS":
            add(_at(due + timedelta(days=rng.randint(1, 4)), 10), "ASSIGNED", worker)
            add(_at(due + timedelta(days=rng.randint(5, 8)), 14), "COMMENTED", worker, "Rückfrage beim Fachbereich offen.")
        else:
            add(_at(due - timedelta(days=1), 11), "ASSIGNED", worker)
            add(_at(due - timedelta(days=1), 15), "RELEASED", worker, "Zuständigkeit unklar, zurück in den Backlog.")
        if done:
            add(done, "COMPLETED", worker)
    if task["status"] in ("OPEN", "IN_PROGRESS") and current.get("status") == "COMPLETED":
        add(datetime.fromisoformat(current["completed_at"]), "COMPLETED", (current.get("completed_by") or {}).get("id"))

    entries.sort(key=lambda entry: entry["timestamp"])
    for index, entry in enumerate(entries, start=1):
        entry["log_id"] = task["id"] * 100 + index
    return entries
