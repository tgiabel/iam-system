"""Archivierter Nachweis einer abgeschlossenen Kontrolle als ZIP (Backend-Request 11, finales Konzept 8.3).

Quelle ist die versiegelte Gesamtfassung `GET /sofa/controls/runs/{id}/evidence` (`{run, items, seal, integrity}`,
SD-API-Plan 9.0 B4) und bei der Systemkontrolle die Originalliste `GET …/upload`. Der BFF (app/routes/controls.py)
und der Mock bauen das ZIP mit derselben Funktion. Live-Felder stehen nicht darin (P6), das ZIP ist damit jederzeit
gleich.
"""
from __future__ import annotations

import csv
import io
import json
import zipfile

# Spalten nach der Positionsbeschreibung; in der Prozesskontrolle ist die Wahl die Einordnung des Befunds (U25).
_TAIL = ["Befund", "Auffälligkeit", "Bewertung", "{remedy}", "Stand", "Beleg", "Zuordnung", "Kommentar", "Bewertet von", "Bewertet am"]


def _name(value) -> str:
    if isinstance(value, dict):
        return value.get("name") or ""
    return value or ""


def _head_columns(control_type: str) -> list[str]:
    if control_type == "PROCESS":
        return ["Position", "Prozess", "Art", "Person", "PNR", "Frist", "Entzüge", "Verspätet", "Offen"]
    if control_type == "ROLE":
        return ["Position", "Art", "Person", "PNR", "Status", "Änderung"]
    return ["Position", "Art", "Zeile", "Kennung Liste", "Kennung SOFA", "Person"]


def _head_values(control_type: str, item: dict) -> list:
    payload = item.get("payload") or {}
    if control_type == "PROCESS":
        process, tasks = payload.get("process") or {}, payload.get("tasks") or []
        person = payload.get("person") or {}
        return [item["item_key"], process.get("id", ""), process.get("label", ""), person.get("name", ""),
                person.get("pnr", ""), process.get("due") or "", len(tasks),
                sum(1 for task in tasks if task.get("late_days")),
                sum(1 for task in tasks if task.get("status") in ("OPEN", "IN_PROGRESS", "BLOCKED"))]
    if control_type == "ROLE":
        person = payload.get("person") or {}
        name = person.get("name") or (payload.get("role") or {}).get("name", "")
        status = payload.get("status") or (payload.get("process") or {}).get("label", "")
        return [item["item_key"], item.get("item_kind", ""), name, person.get("pnr", ""), status, payload.get("change") or ""]
    listed, sofa = payload.get("list") or {}, payload.get("sofa") or {}
    person = sofa.get("person") or payload.get("person") or {}
    return [item["item_key"], item.get("item_kind", ""), listed.get("line", ""), listed.get("identifier") or "",
            sofa.get("identifier") or "", person.get("name", "")]


def positions_csv(evidence: dict) -> str:
    run = evidence["run"]
    control_type = run["control_type"]
    completed = run.get("completed") or {}
    table = io.StringIO()
    writer = csv.writer(table, delimiter=";")
    remedy = "Einordnung" if control_type == "PROCESS" else "Maßnahme"
    writer.writerow([*_head_columns(control_type), *[col.replace("{remedy}", remedy) for col in _TAIL]])
    for item in evidence["items"]:
        decision = item.get("decision") or {}
        value, by, at = decision.get("value", ""), _name(decision.get("by")), decision.get("at", "")
        if not decision and item.get("confirmed_by_completion"):
            # P8: vorgepruefte Positionen der Prozesskontrolle gelten mit dem Abschluss als bestaetigt.
            value, by, at = "CONFIRMED_BY_COMPLETION", _name(completed.get("by")), completed.get("at", "")
        writer.writerow([*_head_values(control_type, item), item.get("finding_code") or "",
                         (item.get("flag") or {}).get("note", ""), value, decision.get("remedy_action") or "",
                         decision.get("remedy_status") or "", decision.get("remedy_ref") or "",
                         item.get("match_item_key") or "", decision.get("comment") or "", by, at])
    return "﻿" + table.getvalue()


def seal_text(evidence: dict) -> str:
    run, integrity = evidence["run"], evidence.get("integrity") or {}
    completed, upload = run.get("completed") or {}, run.get("upload") or {}
    verified = {True: "bestätigt", False: "weicht ab"}.get(integrity.get("verified"), "nicht geprüft")
    lines = [
        f"Kontrolle: {run['display_id']} · {run['subject']['name']}",
        f"Abgeschlossen: {completed.get('at', '')} von {_name(completed.get('by'))}",
        f"Siegel (SHA-256): {integrity.get('seal_digest') or ''}",
        f"Belege (SHA-256): {integrity.get('evidence_digest') or ''}",
        f"Nachgerechnet beim Export: {verified}",
    ]
    if upload:
        lines.append(f"Liste {upload.get('filename')} (SHA-256): {upload.get('sha256')}")
    return "\n".join(lines) + "\n"


def build_archive(evidence: dict, upload: tuple[str, bytes] | None = None) -> tuple[str, bytes]:
    """ZIP mit nachweis.json (Gesamtfassung samt Siegel), positionen.csv, siegel.txt und der Originalliste."""
    run = evidence["run"]
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("nachweis.json", json.dumps(evidence, ensure_ascii=False, indent=2))
        archive.writestr("positionen.csv", positions_csv(evidence))
        archive.writestr("siegel.txt", seal_text(evidence))
        if upload:
            filename, content = upload
            archive.writestr(f"liste/{filename.replace('/', '_')}", content)
    return f"{run['display_id']}_nachweis.zip", buffer.getvalue()
