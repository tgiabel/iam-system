"""Mock der IKS-Konfiguration (finales Konzept 3.7): Pruefer- und Vertretungsrolle, Turnus und Listenlieferant je
Rolle, System und Prozesskontrolle, globale Einstellungen, Aenderungsprotokoll.

Der Zustand lebt im Serverprozess (Neustart setzt zurueck). Er wirkt nicht auf die Laeufe der Uebersicht.
"""
from datetime import date, timedelta

from app import control_role_mock as role_mock
from app import control_system_mock as base

INTERVALS = ("MONTHLY", "QUARTERLY", "SEMIANNUAL", "ANNUAL", "NONE")
LIST_SOURCE_MAX = 255
ENTRIES_MAX = 500

# Ergaenzt base.HOLDERS fuer Rollen, die man in der Matrix zusaetzlich als Pruefer waehlen kann.
_EXTRA_HOLDERS = {13: (9004, 9005), 30: (9006, 9009), 31: (9011,), 8: (9007, 9008)}

# Schutzbedarf (protection_need.overall, M6) je System; 107 ohne Einstufung (null), 108 bewusst ohne Kontrolle.
_PROTECTION = {101: "CRITICAL", 102: "CRITICAL", 103: "ELEVATED", 104: "ELEVATED", 105: "LOW", 106: "ELEVATED",
               108: "LOW"}
_EXTRA_SYSTEMS = ((108, "Intranet", "INT-ACC", 35, "NONE"),)

_STATE: dict = {}


def _initial() -> dict:
    roles = {}
    for role_id, name, control_role, size in base.ROLES:
        interval = base.ROLE_INTERVAL if control_role else None
        # M1: direkte Zuweisungen ACTIVE/REQUESTED/REVOCATION_REQUESTED; feste Besetzungen wie in der Rollenkontrolle.
        direct = role_mock.DIRECT.get(role_id)
        roles[role_id] = {"id": role_id, "name": name, "type": role_mock.role_type(role_id),
                          "assignments": len(direct) if direct is not None else size,
                          "control_role_id": control_role, "control_interval": interval}
    roles[34]["control_interval"] = "NONE"  # Extern: bewusst ohne Kontrolle
    roles[32]["control_interval"] = "SEMIANNUAL"  # Homeoffice
    # Systeme: Verzeichnisdienst (kritisch) monatlich; wirkt wie alles hier nicht auf die Laeufe der Uebersicht.
    systems = {}
    for system_id, name, acc, control_role, interval in (*base.SYSTEMS, *_EXTRA_SYSTEMS):
        systems[system_id] = {"id": system_id, "name": name, "short_name": role_mock.SYSTEM_CODES.get(name, acc and acc.split("-")[0]),
                              "protection": _PROTECTION.get(system_id),
                              "account_resource": {"id": 5000 + system_id, "technical_identifier": acc} if acc else None,
                              "control_role_id": control_role, "control_interval": interval,
                              "control_list_source": base.LIST_SOURCES.get(system_id)}
    systems[101]["control_interval"] = "MONTHLY"
    today = base.berlin_now().date()
    return {"roles": roles, "systems": systems, "process": {"control_role_id": base.PROCESS_CONTROL_ROLE},
            "settings": {"completion_days": 30, "active_from": base._add_months(base._quarter_start(today), -6).isoformat()},
            "logs": []}


def _state() -> dict:
    if not _STATE:
        _STATE.update(_initial())
    return _STATE


def reset() -> None:
    _STATE.clear()


def _holders(role_id: int | None) -> list[dict]:
    """M3: effektive, aktive Inhaber, nach Name sortiert (wie reviewer_role.holders im Laufdetail)."""
    ids = base.HOLDERS.get(role_id) or _EXTRA_HOLDERS.get(role_id) or ()
    return base.sorted_people(base._person(user_id) for user_id in ids)


def _role_ref(role_id: int | None) -> dict | None:
    if not role_id:
        return None
    return {"id": role_id, "name": _state()["roles"][role_id]["name"], "holders": _holders(role_id)}


def _next_run(interval: str | None, today: date, active_from: str | None) -> str | None:
    """M2: naechste Periodengrenze wie `planned` (nach heute, nicht vor active_from); null ohne active_from."""
    if interval not in base._INTERVAL_MONTHS or not active_from:
        return None
    start = max(today + timedelta(days=1), date.fromisoformat(active_from))
    upcoming = base._boundaries(interval, start, base._add_months(start, 13))
    return upcoming[0].isoformat() if upcoming else None


def _row(entry: dict, today: date, kind: str) -> dict:
    """Zeile der Matrix: Pruefer- und Vertretungsrolle (Pruefer der Prueferrolle, 1.5), Luecken, naechster Lauf."""
    roles = _state()["roles"]
    control = entry["control_role_id"]
    interval = entry["control_interval"]
    deputy = roles[control]["control_role_id"] if control else None
    gaps = []
    if interval != "NONE":
        if not control:
            gaps.append("no_control_role")
        elif not _holders(control):
            gaps.append("control_role_without_holders")
        if not interval:
            gaps.append("no_interval")
        if kind == "system" and not entry.get("account_resource"):
            gaps.append("no_account_resource")
    row = {**entry, "subject_key": f"{kind}:{entry['id']}" if kind != "process" else "process",
           "control_role": _role_ref(control), "deputy_role": _role_ref(deputy), "gaps": gaps,
           # 9.0 B2: gesetzt, sobald ein Lauf entstuende, also auch bei control_role_without_holders.
           "next_run": None if set(gaps) - {"control_role_without_holders"} or interval == "NONE"
           else _next_run(interval, today, _state()["settings"]["active_from"])}
    row.pop("control_role_id")
    return row


def get_config(scenario: str) -> dict:
    """GET /sofa/controls/config (SOFA-PAGE-CTRL)."""
    persona = base.PERSONAS[scenario]
    if not persona["view_all"]:
        raise base.MockError(403, "forbidden", "Keine Berechtigung.")
    state = _state()
    today = base.berlin_now().date()
    process = {"id": None, "name": "Entzüge", "control_role_id": state["process"]["control_role_id"],
               "control_interval": "QUARTERLY"}
    return {
        "roles": sorted((_row(role, today, "role") for role in state["roles"].values()), key=lambda row: row["name"]),
        "systems": [_row(system, today, "system") for system in state["systems"].values()],
        "process": _row(process, today, "process"),
        "settings": dict(state["settings"]),
    }


def _validate(entry: dict, state: dict) -> tuple[dict | None, dict, list[dict]]:
    """Ein Eintrag von PUT /config: Ziel, Aenderungen, Fehler je Feld."""
    key = str(entry.get("subject_key") or "")
    kind, _, raw_id = key.partition(":")
    errors = []

    def error(field, code, message):
        errors.append({"subject_key": key, "field": field, "code": code, "message": message})

    if key == "settings":
        target, allowed = state["settings"], ("completion_days", "active_from")
    elif key == "process":
        target, allowed = state["process"], ("control_role_id",)
        if "control_interval" in entry:  # M5: Turnus der Prozesskontrolle ist fest ein Quartal
            error("control_interval", "field_not_allowed", "Turnus der Prozesskontrolle ist fest.")
    elif kind in ("role", "system") and raw_id.isdigit() and int(raw_id) in state[f"{kind}s"]:
        target = state[f"{kind}s"][int(raw_id)]
        allowed = ("control_role_id", "control_interval") + (("control_list_source",) if kind == "system" else ())
    else:
        error(None, "subject_not_found", "Unbekannter Gegenstand.")
        return None, {}, errors
    changes = {field: entry[field] for field in allowed if field in entry}
    if "control_role_id" in changes:
        value = changes["control_role_id"]
        if value is not None and (not str(value).isdigit() or int(value) not in state["roles"]):
            error("control_role_id", "role_not_found", "Prüferrolle unbekannt.")
        elif value is not None and key == f"role:{int(value)}":
            error("control_role_id", "self_reference", "Eine Rolle kann sich nicht selbst prüfen.")
        else:
            changes["control_role_id"] = int(value) if value is not None else None
    if "control_interval" in changes and changes["control_interval"] is not None and changes["control_interval"] not in INTERVALS:
        error("control_interval", "value_invalid", "Turnus unbekannt.")
    if "control_list_source" in changes:
        source = str(changes["control_list_source"] or "").strip() or None
        if source and len(source) > LIST_SOURCE_MAX:
            error("control_list_source", "value_invalid", f"Höchstens {LIST_SOURCE_MAX} Zeichen.")
        changes["control_list_source"] = source
    if "completion_days" in changes:
        days = changes["completion_days"]
        if not str(days).isdigit() or not 1 <= int(days) <= 365:
            error("completion_days", "value_invalid", "Frist 1 bis 365 Tage.")
        else:
            changes["completion_days"] = int(days)
    if "active_from" in changes and changes["active_from"] is not None:
        try:
            date.fromisoformat(str(changes["active_from"]))
        except ValueError:
            error("active_from", "value_invalid", "Datum ungültig.")
    return target, changes, errors


def put_config(scenario: str, body: dict) -> dict:
    """PUT /sofa/controls/config (SOFA-FN-CTRL-ADMIN): alles oder nichts, jede Aenderung ins Protokoll."""
    persona = base.PERSONAS[scenario]
    if not persona["admin"]:
        raise base.MockError(403, "forbidden", "Keine Berechtigung.")
    entries = (body or {}).get("entries") or []
    if not isinstance(entries, list) or not 1 <= len(entries) <= ENTRIES_MAX:
        raise base.MockError(422, "config_invalid", "Nichts gespeichert.", errors=[
            {"subject_key": None, "field": None, "code": "entries_invalid", "message": f"1 bis {ENTRIES_MAX} Einträge."}])
    state = _state()
    planned, errors, seen = [], [], set()
    for entry in entries:
        key = str((entry or {}).get("subject_key") or "") if isinstance(entry, dict) else ""
        if key in seen:
            errors.append({"subject_key": key, "field": None, "code": "duplicate_subject", "message": "Gegenstand mehrfach."})
            continue
        seen.add(key)
        target, changes, entry_errors = _validate(entry if isinstance(entry, dict) else {}, state)
        errors += entry_errors
        planned.append((str((entry or {}).get("subject_key")), target, changes))
    if errors:
        raise base.MockError(422, "config_invalid", "Nichts gespeichert.", errors=errors)
    at = base._stamp(base.berlin_now())
    by = base._person(persona["user_id"])
    for key, target, changes in planned:
        for field, value in changes.items():
            if target.get(field) != value:
                # 9.0 B2: Werte als Text; old_label/new_label nur bei control_role_id (M4), sonst null.
                role_field = field == "control_role_id"
                log = {"at": at, "by": by, "subject_key": key, "subject": _subject_name(key), "field": field,
                       "old_value": _text(target.get(field)), "new_value": _text(value),
                       "old_label": _role_name(target.get(field)) if role_field else None,
                       "new_label": _role_name(value) if role_field else None}
                state["logs"].append(log)
                target[field] = value
    return get_config(scenario)


def _text(value) -> str | None:
    return None if value is None else str(value)


def _role_name(role_id: int | None) -> str | None:
    role = _state()["roles"].get(role_id) if role_id else None
    return role["name"] if role else None


def _subject_name(key: str) -> str:
    state = _state()
    kind, _, raw_id = key.partition(":")
    if kind in ("role", "system"):
        return state[f"{kind}s"][int(raw_id)]["name"]
    return {"process": "Prozesskontrolle", "settings": "Einstellungen"}.get(key, key)


def get_logs(scenario: str, offset: int = 0, limit: int = 50) -> dict:
    """GET /sofa/controls/config/logs (SOFA-PAGE-CTRL), neueste zuerst; limit 1–200, Standard 50."""
    if not base.PERSONAS[scenario]["view_all"]:
        raise base.MockError(403, "forbidden", "Keine Berechtigung.")
    logs = list(reversed(_state()["logs"]))
    limit = max(1, min(200, limit))
    return {"total": len(logs), "items": logs[max(0, offset):max(0, offset) + limit]}
