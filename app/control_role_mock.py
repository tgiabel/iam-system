"""Positionen der Rollenkontrolle fuer den Mock (SD-API-Plan 6.1, Aenderungen in Backend-Request 14).

Ein Lauf prueft eine Rolle R:
- genau eine Position CONTENT: effektives Paket zum Einfrierzeitpunkt samt Vererbung und die Paketaenderungen im
  Zeitraum, auch an Vorfahren;
- je direkter Zuweisung eine Position ASSIGNMENT: aktuelle (ACTIVE, REQUESTED, REVOCATION_REQUESTED) und, als Beleg
  ohne Pflicht, die im Zeitraum entzogenen (Wunsch);
- je Zuweisung der Stand jeder Paketaenderung im Zeitraum (`package_rollout`, Paket-Neubewertung): erledigt, laeuft,
  uebersprungen, fehlt oder mit der Zuweisung; fehlt etwas, ist das der Befund PACKAGE_NOT_APPLIED (Wunsch 14.7);
- je Prozess mit Wirkung auf R eine Position PROCESS. Prozesse sind Beleg an der Zuweisung, keine eigene Pflicht
  (Dialog 23.11.2026); der Befund SELF_INITIATED haengt an der Zuweisung, die der Prozess gesetzt hat.

Reine Funktionen ohne Zustand; Bewertungen, Sperre (E2) und Ersatzrolle setzt control_system_mock. Alle Daten sind
synthetisch.
"""
from __future__ import annotations

import random
from collections import Counter
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from app import control_items_mock as items_mock

BERLIN = ZoneInfo("Europe/Berlin")

ROLE_TYPES = {"TEMPLATE": "Vorlage", "PRIMARY": "Hauptrolle", "SKILL": "Skill", "TEAM": "Teamrolle",
              "FUNCTION": "Funktionsrolle", "TEMPORARY": "Temporäre Rolle"}
# Wie SofaContract.PROCESS_TYPE_LABELS (CHANGE heisst in SOFA Abteilungswechsel).
PROCESS_LABELS = {"SKILL_ASSIGNMENT": "Rollenzuweisung", "SKILL_REMOVAL": "Rollenentzug", "TEMPORARY_ROLE": "Temporäre Rolle",
                  "ONBOARDING": "Onboarding", "OFFBOARDING": "Offboarding", "CHANGE": "Abteilungswechsel",
                  "ROLLBACK": "Rücknahme"}

# Rollenbaum des Mocks (E1: Inhaber auch ueber Vererbung). Kind -> Elternrolle.
PARENTS = {2: 1, 3: 2, 4: 3, 5: 3, 6: 3, 7: 1, 8: 1, 9: 8, 10: 8, 13: 1, 30: 2, 31: 2, 35: 2, 36: 2, 37: 2}

SYSTEM_CODES = {"Verzeichnisdienst": "VZD", "Mail & Office": "MSO", "Telefonie": "TEL", "Planung": "PLN",
                "Wissensdatenbank": "WIKI", "Kundenportal": "KPT", "Abrechnung": "ABR", "SOFA": "SOFA"}

# Eigenes Paket je Rolle: Ressource, System, Typ (ACC Konto, PERM Recht, GROUP Gruppe, SKILL), Bereitstellung.
OWN_PACKAGE = {
    1: (("Konto", "Verzeichnisdienst", "ACC", "BOT"), ("Postfach", "Mail & Office", "ACC", "BOT"),
        ("Leser", "Wissensdatenbank", "PERM", "BOT")),
    2: (("Laufwerk Backoffice", "Verzeichnisdienst", "GROUP", "BOT"), ("Zugang", "Planung", "ACC", "MANUAL")),
    3: (("Berichte", "Planung", "PERM", "MANUAL"), ("Freigaben", "Kundenportal", "PERM", "MANUAL"),
        ("Kontrollen", "SOFA", "PERM", "BOT")),
    4: (("Leitstand", "Telefonie", "PERM", "MANUAL"), ("Schichtplanung", "Planung", "PERM", "MANUAL")),
    5: (("Schulungsplanung", "SOFA", "PERM", "BOT"), ("Redaktion", "Wissensdatenbank", "PERM", "MANUAL")),
    6: (("Zugang", "Abrechnung", "ACC", "MANUAL"), ("Personalordner", "Verzeichnisdienst", "GROUP", "BOT")),
    7: (("Agent", "Telefonie", "ACC", "MANUAL"), ("Agent", "Kundenportal", "ACC", "MANUAL")),
    8: (("Supervisor", "Telefonie", "PERM", "MANUAL"), ("Teamauswertung", "Planung", "PERM", "MANUAL")),
    13: (("Coaching", "Telefonie", "PERM", "MANUAL"), ("Schulungsplanung", "SOFA", "PERM", "BOT")),
    30: (("Administration", "Verzeichnisdienst", "GROUP", "BOT"), ("Benutzerverwaltung", "SOFA", "PERM", "BOT")),
    31: (("Personalordner", "Verzeichnisdienst", "GROUP", "BOT"), ("Personalakte", "Abrechnung", "PERM", "MANUAL")),
    32: (("VPN", "Verzeichnisdienst", "GROUP", "BOT"), ("Remote-Desktop", "Verzeichnisdienst", "PERM", "BOT")),
}

# Feste direkte Inhaber (passend zu HOLDERS in control_system_mock); Fuehrungskraft wird nur geerbt.
DIRECT = {3: (), 4: (9002,), 5: (9001,), 6: (9003,), 9: (9007,), 10: (9008,), 13: (9004, 9005), 35: (9006, 9009),
          36: (9010, 9011), 37: (9001, 9004)}
NAMED_PRIMARY = {9001: "Akademieleitung", 9002: "Produktionsleitung", 9003: "Verwaltungsleitung", 9004: "Coach",
                 9005: "Coach", 9006: "IT", 9007: "Teamleiter Nord", 9008: "Teamleiter Süd", 9009: "IT",
                 9010: "Agent", 9011: "Backoffice"}
COACHES, TEAM_LEADS, IT_STAFF = (9004, 9005), (9007, 9008), (9006, 9009)


def role_type(role_id: int) -> str:
    if role_id in (1, 2, 3):
        return "TEMPLATE"
    if role_id in (4, 5, 6, 7, 8, 9, 10, 13):
        return "PRIMARY"
    if 14 <= role_id < 30:
        return "SKILL"
    if role_id in (11, 12):
        return "TEAM"
    return "TEMPORARY" if role_id in (32, 34) else "FUNCTION"


def _at(day: date, hour: int, minute: int = 0) -> datetime:
    return datetime.combine(day, time(hour, minute), BERLIN)


def _stamp(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def _resource(entry: tuple) -> dict:
    name, system, kind, provisioning = entry
    slug = items_mock.fold(name).upper().replace(" ", "-")
    return {"id": 6000 + sum(map(ord, f"{system}:{name}")) % 3000, "name": name, "system": system, "type": kind,
            "provisioning": provisioning, "technical_identifier": f"{SYSTEM_CODES[system]}-{slug}"}


def own_package(role_id: int, name: str) -> tuple:
    if role_type(role_id) == "SKILL":
        skill = name.removeprefix("Skill ")
        return ((f"Skill {skill}", "Telefonie", "SKILL", "MANUAL"), (f"Vorlagen {skill}", "Kundenportal", "PERM", "MANUAL"),
                (f"Bereich {skill}", "Wissensdatenbank", "PERM", "BOT"))
    if role_type(role_id) == "TEAM":
        return ((f"Laufwerk {name}", "Verzeichnisdienst", "GROUP", "BOT"), (f"Gruppe {name}", "Telefonie", "GROUP", "MANUAL"))
    return OWN_PACKAGE.get(role_id, ((f"Bereich {name}", "Wissensdatenbank", "PERM", "BOT"),))


def ancestors(role_id: int) -> list[int]:
    chain, current = [], PARENTS.get(role_id)
    while current:
        chain.append(current)
        current = PARENTS.get(current)
    return chain


def _changes(role_id: int, name: str, period_from: datetime, frozen_at: datetime, current: bool) -> list[dict]:
    """Paketaenderungen einer Rolle im Zeitraum (role_resource_logs). Je Rolle und Zeitraum gleich, damit eine Aenderung
    an einer Elternrolle in allen Kindrollen dieselbe ist."""
    rng = random.Random(f"role-changes-{role_id}-{frozen_at.date().isoformat()}")
    span = max(2, (frozen_at - period_from).days - 2)
    day = lambda offset: period_from.date() + timedelta(days=offset)  # noqa: E731
    if current and role_id == 14:
        skill = name.removeprefix("Skill ")
        return [
            {"at": _stamp(_at(day(18), 10, 12)), "action": "REMOVED", "by": 9001,
             "resource": _resource((f"Altvorlagen {skill}", "Kundenportal", "PERM", "MANUAL"))},
            {"at": _stamp(_at(day(41), 14, 3)), "action": "ADDED", "by": 9001,
             "resource": _resource((f"Chat-Vorlagen {skill}", "Kundenportal", "PERM", "MANUAL"))},
        ]
    if current and role_id == 2:
        return [{"at": _stamp(_at(day(33), 9, 40)), "action": "ADDED", "by": 9006,
                 "resource": _resource(("Laufwerk Archiv", "Verzeichnisdienst", "GROUP", "BOT"))}]
    if role_id in (1, 3) or rng.random() > 0.3:
        return []
    action = rng.choice(("ADDED", "REMOVED"))
    entry = (f"Zusatz {name.split()[-1]}", "Wissensdatenbank", "PERM", "BOT")
    return [{"at": _stamp(_at(day(rng.randint(3, span)), 11)), "action": action, "by": rng.choice(IT_STAFF),
             "resource": _resource(entry)}]


def content_payload(role_id: int, name: str, role_names: dict, people: dict, period_from: datetime,
                    frozen_at: datetime, current: bool) -> dict:
    """CONTENT: Rollenkopf, effektives Paket (eigene und geerbte Ressourcen) und Paketaenderungen auch an Vorfahren."""
    chain = [role_id, *ancestors(role_id)]
    package, changes = [], []
    for owner in chain:
        owner_name = role_names[owner]
        own = [_resource(entry) for entry in own_package(owner, owner_name)]
        found = _changes(owner, owner_name, period_from, frozen_at, current)
        own += [change["resource"] for change in found if change["action"] == "ADDED"]
        inherited = None if owner == role_id else {"id": owner, "name": owner_name}
        package += [{**resource, "inherited_from": inherited} for resource in own]
        changes += [{"at": change["at"], "action": change["action"], "role": {"id": owner, "name": owner_name},
                     "resource": change["resource"], "by": {"id": change["by"], "name": people[change["by"]]["name"]}}
                    for change in found]
    kind = role_type(role_id)
    return {
        "role": {"id": role_id, "name": name, "type": kind, "type_label": ROLE_TYPES[kind],
                 "parents": [{"id": parent, "name": role_names[parent]} for parent in chain[1:]]},
        "package": package,
        "changes": sorted(changes, key=lambda change: change["at"]),
    }


# ---------- Personen und Zuweisungen ----------

def people_with_roles(named: dict[int, str]) -> dict[int, dict]:
    """Belegschaft aus control_items_mock plus Hauptrolle und Team (Spalte der Tabelle, Gruppierung beim Bestaetigen)."""
    people = items_mock.staff(named)
    rng = random.Random("role-people")
    for person_id, person in people.items():
        primary = NAMED_PRIMARY.get(person_id) or rng.choice(("Agent",) * 7 + ("Backoffice", "Backoffice", "Coach"))
        team = {"Teamleiter Nord": "Team Nord", "Teamleiter Süd": "Team Süd"}.get(primary)
        if primary == "Agent":
            team = "Team Nord" if person_id % 2 else "Team Süd"
        person.update(primary_role=primary, team=team)
    return people


def _person(person: dict, exit_date: date | None = None) -> dict:
    ref = {key: person[key] for key in ("id", "name", "first_name", "last_name", "pnr", "primary_role", "team")}
    ref.update(is_active=exit_date is None, exit_date=exit_date.isoformat() if exit_date else None)
    return ref


def _ref(people: dict, user_id: int) -> dict:
    return {"id": user_id, "name": people[user_id]["name"], "is_active": True}


def _candidates(role_id: int, people: dict, rng: random.Random) -> list[int]:
    kind = role_type(role_id)
    pool = [pid for pid in people if pid not in NAMED_PRIMARY]
    rng.shuffle(pool)
    if kind in ("SKILL", "TEMPORARY"):
        return [pid for pid in pool if people[pid]["primary_role"] in ("Agent", "Backoffice")]
    if kind == "TEAM":
        team = "Team Nord" if role_id == 11 else "Team Süd"
        return [pid for pid in pool if people[pid]["team"] == team]
    if role_id == 7:
        return [pid for pid in pool if people[pid]["primary_role"] == "Agent"]
    if role_id == 2:
        return [pid for pid in pool if people[pid]["primary_role"] == "Backoffice"]
    return pool


class _Case:
    """Sammelt Zuweisungen und Prozesse eines Laufs; IDs und Zeiten sind je Rolle und Stichtag stabil."""

    def __init__(self, role_id: int, name: str, people: dict, period_from: datetime, frozen_at: datetime):
        self.role_id, self.name, self.people = role_id, name, people
        self.start, self.freeze = period_from.date(), frozen_at.date()
        self.span = max(3, (self.freeze - self.start).days - 3)
        self.rng = random.Random(f"role-case-{role_id}-{self.freeze.isoformat()}")
        self.process_id = 3400 + (self.freeze.toordinal() % 89) * 50 + role_id * 7
        self.user_role_id = 30000 + role_id * 400 + self.freeze.toordinal() % 97
        self.task_id = 64000 + role_id * 90 + self.freeze.toordinal() % 83
        self.assignments: list[dict] = []
        self.processes: list[dict] = []

    def day(self, offset: int) -> date:
        return self.start + timedelta(days=max(1, min(self.span, offset)))

    def assign(self, person_id: int, *, status="ACTIVE", since: date | None = None, change=None, valid_until=None,
               exit_date=None, revoked_at=None, revocation_due=None, task=None, finding=None, hint=None) -> dict:
        self.user_role_id += self.rng.randint(1, 9)
        since = since or self.start - timedelta(days=self.rng.randint(40, 900))
        if role_type(self.role_id) == "TEMPORARY" and valid_until is None and status != "REVOKED":
            valid_until = self.freeze + timedelta(days=self.rng.randint(30, 180))
        entry = {
            "item_key": f"assignment:{self.user_role_id}", "item_kind": "ASSIGNMENT", "finding_code": finding,
            "payload": {
                "user_role_id": self.user_role_id, "person": _person(self.people[person_id], exit_date),
                "status": status, "assigned_at": _stamp(_at(since, 9, 15)),
                "valid_until": valid_until.isoformat() if valid_until else None,
                "revoked_at": _stamp(_at(revoked_at, 15, 20)) if revoked_at else None,
                "revocation_due": revocation_due.isoformat() if revocation_due else None,
                # Wunsch: Aenderung im Zeitraum (ADDED: erstmals zugewiesen, REMOVED: im Zeitraum entzogen).
                "change": change, "process": None, "task": task,
            },
            "_subject": person_id, "_affected": {person_id}, "_decided": hint,
        }
        self.assignments.append(entry)
        return entry

    def process(self, assignment: dict | None, kind: str, initiator: int, started: datetime, effects: list[tuple],
                status="COMPLETED", ended: datetime | None = None, event=None, cancellation=None, tasks=None) -> dict:
        self.process_id += self.rng.randint(3, 19)
        person = assignment["payload"]["person"] if assignment else None
        process = {"id": self.process_id, "type": kind, "label": PROCESS_LABELS[kind], "started_at": _stamp(started),
                   "initiator": _ref(self.people, initiator), "status": status, "ended_at": _stamp(ended),
                   "cancellation": cancellation}
        entry = {
            "item_key": f"process:{self.process_id}", "item_kind": "PROCESS", "finding_code": None,
            "payload": {
                "process": process, "person": person,
                # Wunsch: Verweis auf die Zuweisung, auf die der Prozess gewirkt hat (Karte zeigt auf die Zeile).
                "assignment_key": assignment["item_key"] if assignment else None,
                "effects": [{"at": _stamp(at), "from": old, "to": new} for at, old, new in effects],
                "event": event, "tasks": tasks or {"total": 2, "done": 2 if status != "RUNNING" else 1, "late": 0},
            },
            "_subject": person["id"] if person else None, "_affected": {person["id"]} if person else set(),
        }
        if assignment:
            assignment["payload"]["process"] = {"id": process["id"], "type": kind, "label": process["label"]}
            # E2: Person und Ausloeser der Prozesse im Zeitraum sind betroffen.
            assignment["_affected"] = assignment["_affected"] | {initiator}
        self.processes.append(entry)
        return entry

    def revocation_task(self, due: date, live: int | None = None, assignee: int | None = None) -> dict:
        self.task_id += self.rng.randint(1, 7)
        current = {"status": "OPEN", "completed_at": None, "completed_by": None}
        if live is not None:
            current = {"status": "DONE", "completed_at": _stamp(_at(self.freeze + timedelta(days=live), 11, 5)),
                       "completed_by": _ref(self.people, 9008)}
        return {"id": self.task_id, "label": "Rolle entziehen", "status": "IN_PROGRESS" if assignee else "OPEN",
                "backlog": {"identifier": "OFFICE", "name": items_mock.BACKLOGS["OFFICE"]},
                "assignee": _ref(self.people, assignee) if assignee else None, "due": due.isoformat(),
                "completed_at": None, "completed_by": None,
                # Wunsch wie Prozesskontrolle 13.1: Stand beim Abruf, eingefroren bleibt der Stand zum Stichtag.
                "current": current}

    # ---------- Bausteine ----------

    def granted(self, person_id: int, initiator: int, offset: int, kind="SKILL_ASSIGNMENT", training: bool = True,
                finding=None, hint=None, valid_until=None) -> dict:
        """Im Zeitraum vergeben: beantragt, nach der Schulung aktiv (Skill) bzw. sofort aktiv."""
        start = _at(self.day(offset), 9 + offset % 7, (offset * 13) % 60)
        active = self.day(offset + (6 if training else 0))
        row = self.assign(person_id, since=active, change="ADDED", finding=finding, hint=hint, valid_until=valid_until)
        effects = [(start, None, "REQUESTED"), (_at(active, 8), "REQUESTED", "ACTIVE")] if training \
            else [(start + timedelta(minutes=20), None, "ACTIVE")]
        event = {"kind": "TRAINING", "label": "Schulung", "at": active.isoformat()} if training else None
        self.process(row, kind, initiator, start, effects, ended=_at(active, 8, 30), event=event)
        return row

    def planned(self, person_id: int, initiator: int, offset: int, hint=None) -> dict:
        """Schulung geplant, Rolle beantragt; die Schulung liegt nach dem Stichtag."""
        start = _at(self.day(offset), 10, 5)
        row = self.assign(person_id, status="REQUESTED", since=start.date(), change="ADDED", hint=hint)
        training = self.freeze + timedelta(days=9)
        self.process(row, "SKILL_ASSIGNMENT", initiator, start, [(start, None, "REQUESTED")], status="RUNNING",
                     event={"kind": "TRAINING", "label": "Schulung", "at": training.isoformat()},
                     tasks={"total": 2, "done": 0, "late": 0})
        return row

    def removed(self, person_id: int, initiator: int, offset: int, kind="SKILL_REMOVAL") -> dict:
        end = self.day(offset)
        exit_date = end if kind == "OFFBOARDING" else None
        row = self.assign(person_id, status="REVOKED", change="REMOVED", revoked_at=end, exit_date=exit_date)
        start = _at(end - timedelta(days=5), 10, 40)
        self.process(row, kind, initiator, start, [(start, "ACTIVE", "REVOCATION_REQUESTED"),
                                                   (_at(end, 15, 20), "REVOCATION_REQUESTED", "REVOKED")],
                     ended=_at(end, 15, 20))
        return row

    def expired(self, person_id: int, offset: int) -> dict:
        """Temporaere Rolle zum Ablauf entzogen (Prozess der Vergabe endet mit dem Entzug)."""
        end = self.day(offset)
        row = self.assign(person_id, status="REVOKED", change="REMOVED", revoked_at=end, valid_until=end)
        start = _at(end - timedelta(days=self.rng.randint(60, 120)), 9, 30)
        self.process(row, "TEMPORARY_ROLE", 9002, start, [(_at(end, 6), "ACTIVE", "REVOKED")], ended=_at(end, 6))
        return row

    def revoking(self, person_id: int, initiator: int, offset: int, due: date, live: int | None = None,
                 assignee: int | None = None, finding=None, hint=None) -> dict:
        task = self.revocation_task(due, live, assignee)
        row = self.assign(person_id, status="REVOCATION_REQUESTED", revocation_due=due, task=task, finding=finding,
                          hint=hint)
        start = _at(self.day(offset), 11, 20)
        self.process(row, "SKILL_REMOVAL", initiator, start, [(start, "ACTIVE", "REVOCATION_REQUESTED")],
                     status="RUNNING", tasks={"total": 3, "done": 2, "late": 0})
        return row

    def rolled_back(self, person_id: int, initiator: int, offset: int) -> dict:
        """Abgebrochener Rollenentzug mit Ruecknahme: die Zuweisung bleibt aktiv."""
        row = self.assign(person_id)
        start = _at(self.day(offset), 13, 10)
        back = start + timedelta(days=1, hours=2)
        self.process(row, "SKILL_REMOVAL", 9006, start, [(start, "ACTIVE", "REVOCATION_REQUESTED")], status="CANCELLED",
                     ended=back, tasks={"total": 3, "done": 0, "late": 0},
                     cancellation={"kind": "MANUAL", "at": _stamp(back), "by": _ref(self.people, initiator),
                                   "reason": "Skill wird für die Beschwerdehotline weiter gebraucht."})
        self.process(row, "ROLLBACK", initiator, back, [(back + timedelta(minutes=2), "REVOCATION_REQUESTED", "ACTIVE")],
                     ended=back + timedelta(minutes=2), tasks={"total": 0, "done": 0, "late": 0})
        return row

    # ---------- Paket-Neubewertung ----------

    def rollout(self, changes: list[dict]) -> None:
        """Stand jeder Paketaenderung je Zuweisung (Wunsch 14.7). Wer die Rolle schon vor der Aenderung hatte, bekommt
        sie ueber die Neubewertung (assign bzw. revoke als Aufgabe); spaetere Zuweisungen bringen das neue Paket mit.
        `_rollout` am Eintrag ueberschreibt den Normalfall (erledigt) je Aktion."""
        for change in changes:
            at = datetime.fromisoformat(change["at"])
            counts = Counter()
            for entry in self.assignments:
                payload = entry["payload"]
                if payload["status"] == "REVOKED":
                    continue
                state, reason = (entry.get("_rollout") or {}).get(change["action"], ("DONE", None))
                if datetime.fromisoformat(payload["assigned_at"]) > at:
                    state, reason = "WITH_ROLE", None
                counts[state] += 1
                payload.setdefault("package_rollout", []).append({
                    "resource": change["resource"], "action": change["action"], "changed_at": change["at"],
                    "role": change["role"], "state": state, "skip_reason": reason,
                    "task": None if reason else self.rollout_task(change, at, state),
                })
                if state == "MISSING" and entry["finding_code"] is None:
                    entry["finding_code"] = "PACKAGE_NOT_APPLIED"
            # Wunsch: Bilanz der Neubewertung an der Aenderung (Leiste Rolleninhalt).
            change["reevaluation"] = {"at": _stamp(at + timedelta(hours=20)), "by": change["by"],
                                      **{key.lower(): counts[key] for key in ("DONE", "OPEN", "SKIPPED", "MISSING", "WITH_ROLE")}}
        for entry in self.assignments:
            entry["payload"].setdefault("package_rollout", [])

    def rollout_task(self, change: dict, at: datetime, state: str) -> dict | None:
        """Aufgabe der Neubewertung; fehlt etwas ohne Grund, wurde sie storniert."""
        if state in ("WITH_ROLE", "SKIPPED"):
            return None
        self.task_id += self.rng.randint(1, 5)
        label = "Ressource vergeben" if change["action"] == "ADDED" else "Ressource entziehen"
        status = {"DONE": "DONE", "OPEN": "OPEN", "MISSING": "CANCELLED"}[state]
        done = _at((at + timedelta(days=self.rng.randint(1, 3))).date(), 10 + self.rng.randint(0, 5)) if status == "DONE" else None
        return {"id": self.task_id, "label": label, "status": status,
                "backlog": {"identifier": "OFFICE", "name": items_mock.BACKLOGS["OFFICE"]}, "assignee": None,
                "completed_at": _stamp(done), "current": {"status": "OPEN"} if status == "OPEN" else None}

    def items(self) -> list[dict]:
        order = {"ACTIVE": 0, "REQUESTED": 0, "REVOCATION_REQUESTED": 1, "REVOKED": 2}
        self.assignments.sort(key=lambda entry: (order[entry["payload"]["status"]], entry["payload"]["person"]["last_name"]))
        for entry in self.assignments:
            payload = entry["payload"]
            # Pflicht: aktuelle Zuweisungen; ein laufender Entzug erst nach dem Stichtag (REVOCATION_OVERDUE).
            entry["decision_required"] = payload["status"] in ("ACTIVE", "REQUESTED") or entry["finding_code"] is not None
        for entry in self.processes:
            entry["decision_required"] = False
        return self.assignments + self.processes


# ---------- Drehbuecher ----------

def _skill_script(case: _Case, persons: list[int]) -> None:
    """Skill Beschwerde im aktuellen Quartal (Persona akademie): alle Befundklassen, Prozesse aller Arten, die selbst
    geplante Schulung der Akademieleitung (wartet auf die Vertretung)."""
    take = iter(persons)
    freeze = case.freeze
    old = [case.assign(next(take), hint="confirm" if index % 2 == 0 else None) for index in range(24)]
    # Paket-Neubewertung (Chat-Vorlagen hinzu, Altvorlagen entfernt): Nachzug laeuft, einmal bei der Neubewertung
    # uebersprungen und nie nachgeholt, einmal Aufgabe storniert, einmal Altvorlage nicht entzogen.
    old[3]["_rollout"] = {"ADDED": ("OPEN", None)}
    old[7]["_rollout"] = {"ADDED": ("MISSING", "in_process")}
    old[11]["_rollout"] = {"ADDED": ("MISSING", None)}
    old[5]["_rollout"] = {"REMOVED": ("MISSING", None)}
    case.granted(next(take), 9004, 9)
    case.granted(next(take), 9004, 23)
    case.granted(next(take), 9007, 47, hint="confirm")
    case.planned(next(take), 9005, 70)
    own = case.planned(next(take), 9001, 64)  # selbst geplant: E2, entscheidet die Vertretung
    own["_assist"] = 9003
    case.removed(next(take), 9007, 30)
    case.removed(next(take), 9006, 52, kind="OFFBOARDING")
    case.revoking(next(take), 9008, 78, due=freeze + timedelta(days=6))
    overdue = case.revoking(next(take), 9007, 60, due=freeze - timedelta(days=9), live=2, finding="REVOCATION_OVERDUE")
    overdue["_rollout"] = {"ADDED": ("SKIPPED", "role_removal_planned")}
    exit_day = freeze - timedelta(days=24)
    case.assign(next(take), exit_date=exit_day, finding="INACTIVE_PERSON",
                hint=("REVOKE_ROLE", "INITIATED", "Austritt Ende September, Skill beim Offboarding übersehen. "
                      "Rollenentzug beauftragt.", "#3988"))
    case.assign(next(take), valid_until=freeze - timedelta(days=20), finding="TEMPORARY_EXPIRED",
                since=freeze - timedelta(days=150))
    case.granted(9007, 9007, 36, training=False, finding="SELF_INITIATED")  # Teamleitung vergibt sich selbst
    case.rolled_back(next(take), 9007, 55)


def _homeoffice_script(case: _Case, persons: list[int]) -> None:
    """Homeoffice (temporaer, Persona fuehrung): Fuehrungskraefte halten die Rolle selbst und bestaetigen sich
    gegenseitig (E1 + E2); dazu abgelaufen, neu und zum Ablauf entzogen."""
    freeze = case.freeze
    case.assign(9002, valid_until=freeze + timedelta(days=60), hint=("confirm", 9003))
    case.granted(9003, 9002, 25, kind="TEMPORARY_ROLE", training=False, valid_until=freeze + timedelta(days=90))
    case.assign(persons[0], valid_until=freeze + timedelta(days=45))
    case.assign(persons[1], valid_until=freeze - timedelta(days=12), since=freeze - timedelta(days=140),
                finding="TEMPORARY_EXPIRED")
    case.granted(persons[2], 9002, 58, kind="TEMPORARY_ROLE", training=False, valid_until=freeze + timedelta(days=120))
    case.expired(persons[3], 40)


def _generic(case: _Case, persons: list[int], size: int) -> None:
    """Uebrige Rollen: ueberwiegend unauffaellig, einzelne Zugaenge, Entzuege und Befunde (wie B7 im Plan)."""
    rng, kind = case.rng, role_type(case.role_id)
    fixed = DIRECT.get(case.role_id)
    if fixed is not None:
        for person_id in fixed:
            case.assign(person_id, since=case.start - timedelta(days=400))
        return
    take = iter(persons)
    size = min(size, len(persons) - 6)
    added = round(size * rng.uniform(0.04, 0.12))
    assign_kind = "ONBOARDING" if kind == "PRIMARY" else "TEMPORARY_ROLE" if kind == "TEMPORARY" else "SKILL_ASSIGNMENT"
    initiators = COACHES if kind == "SKILL" else TEAM_LEADS + IT_STAFF
    findings = [code for code in ("INACTIVE_PERSON", "TEMPORARY_EXPIRED", "SELF_INITIATED")
                if size > 5 and rng.random() < 0.35]
    for _ in range(size - added - len(findings)):
        case.assign(next(take))
    for _ in range(added):
        case.granted(next(take), rng.choice(initiators), rng.randint(5, case.span), kind=assign_kind,
                     training=kind == "SKILL")
    for code in findings:
        if code == "INACTIVE_PERSON":
            case.assign(next(take), exit_date=case.freeze - timedelta(days=rng.randint(10, 40)), finding=code)
        elif code == "TEMPORARY_EXPIRED":
            case.assign(next(take), valid_until=case.freeze - timedelta(days=rng.randint(5, 30)), finding=code)
        else:
            initiator = next(take)
            case.granted(initiator, initiator, rng.randint(5, case.span), kind=assign_kind, training=False, finding=code)
    for _ in range(round(size * rng.uniform(0.0, 0.08))):
        case.removed(next(take), rng.choice(TEAM_LEADS + IT_STAFF), rng.randint(5, case.span),
                     kind="OFFBOARDING" if rng.random() < 0.4 else "SKILL_REMOVAL")
    if rng.random() < 0.3:
        case.revoking(next(take), rng.choice(TEAM_LEADS), case.span - 3, due=case.freeze + timedelta(days=5))


def build_case(role_id: int, name: str, size: int, role_names: dict, named: dict[int, str], period_from: datetime,
               frozen_at: datetime, current: bool) -> list[dict]:
    """Positionen eines Laufs: CONTENT, ASSIGNMENT, PROCESS. `current`: Drehbuch des aktuellen Quartals."""
    people = people_with_roles(named)
    case = _Case(role_id, name, people, period_from, frozen_at)
    persons = _candidates(role_id, people, case.rng)
    if current and role_id == 14:
        _skill_script(case, persons)
    elif current and role_id == 32:
        _homeoffice_script(case, persons)
    else:
        _generic(case, persons, size)
    if role_id == 28 and current:
        case.planned(persons[-1], 9001, 50, hint=("confirm", 9003))  # selbst geplant, Vertretung hat entschieden
    payload = content_payload(role_id, name, role_names, people, period_from, frozen_at, current)
    case.rollout(payload["changes"])
    content = {
        "item_key": "content", "item_kind": "CONTENT", "finding_code": None, "decision_required": True,
        "payload": payload, "_subject": None, "_affected": set(),
        "_decided": "confirm" if current and role_id == 32 else None,
    }
    return [content, *case.items()]
