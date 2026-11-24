import io
import json
import os
import subprocess
import unittest
import zipfile
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import control_items_mock as items_mock
from app import control_system_mock as mock
from app.authz import require_login
from app.main import app
from app.routes.controls_mock import router as controls_mock_router
from tests.session_helpers import sign_in

ROOT = Path(__file__).resolve().parents[1]
NOW = datetime(2026, 11, 18, 10, 30, tzinfo=mock.BERLIN)

# Kopf eines Laufs aus dem Contract (9.2, ohne last_activity) plus die Wunschfelder aus
# docs/backend-request-control-system.md.
CONTRACT_HEAD = {
    "run_id", "display_id", "control_type", "title", "subject", "reviewer_role", "my_capacity", "period",
    "status", "board_stage", "created_at", "due_at", "overdue", "progress",
}
WISH_HEAD = {"trigger_kind", "started_at", "contributors", "completed", "config_gap"}
PROGRESS = {"required", "decided", "findings_open", "self_blocked", "findings", "deviations", "alt_open"}


class ControlsModelTests(unittest.TestCase):
    def test_model_in_node(self):
        env = dict(os.environ, TZ="America/Los_Angeles")
        result = subprocess.run([os.environ.get("SOFA_NODE_BINARY", "node"), "tests/controls_model_checks.js"],
                                cwd=ROOT, env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


class ControlsMockTests(unittest.TestCase):
    def test_scenario_only_in_development(self):
        with patch.dict(os.environ, {"APP_ENV": "production"}):
            self.assertIsNone(mock.mock_scenario("admin"))
        with patch.dict(os.environ, {"APP_ENV": "development"}):
            self.assertIsNone(mock.mock_scenario(None))
            self.assertEqual(mock.mock_scenario("admin"), "admin")
            self.assertEqual(mock.mock_scenario("1"), "akademie")

    def test_deterministic_per_day(self):
        self.assertEqual(mock.list_runs("admin", NOW), mock.list_runs("admin", NOW))

    def test_heads_have_contract_shape(self):
        for scenario in mock.SCENARIOS:
            data = mock.list_runs(scenario, NOW)
            self.assertTrue(data["items"], scenario)
            for head in data["items"]:
                self.assertEqual(set(head), CONTRACT_HEAD | WISH_HEAD)
                self.assertEqual(set(head["progress"]), PROGRESS)
                self.assertIn(head["status"], {"AWAITING_UPLOAD", "OPEN", "COMPLETED"})
                self.assertEqual(head["board_stage"] == "done", head["status"] == "COMPLETED")
                self.assertLessEqual(head["progress"]["decided"], head["progress"]["required"])
                if head["status"] == "COMPLETED":
                    self.assertTrue(head["contributors"])
                    self.assertFalse(head["overdue"])
            for entry in data["planned"]:
                self.assertGreater(entry["planned_at"], NOW.date().isoformat())

    def test_visibility_follows_reviewer_role(self):
        academy = mock.list_runs("akademie", NOW)["items"]
        self.assertTrue(all(head["my_capacity"] == "REVIEWER" for head in academy))
        self.assertLess(len(academy), len(mock.list_runs("admin", NOW)["items"]))
        admin = mock.list_runs("admin", NOW)["items"]
        self.assertTrue(any(head["my_capacity"] is None for head in admin), "Einsicht ueber SOFA-PAGE-CTRL")

    def test_self_affected_training_goes_to_alt_reviewer(self):
        def current(scenario):
            return [h for h in mock.list_runs(scenario, NOW)["items"]
                    if h["subject"]["name"] == "Skill Beschwerde" and h["created_at"].startswith("2026-10")][0]
        academy, leadership = current("akademie"), current("fuehrung")
        self.assertEqual(academy["progress"]["self_blocked"], 1)
        self.assertEqual(academy["progress"]["alt_open"], 1)
        self.assertEqual(leadership["my_capacity"], "ALT_REVIEWER")
        self.assertEqual((leadership["progress"]["required"], leadership["progress"]["decided"]), (1, 0))
        detail = mock.run_detail("fuehrung", leadership["run_id"], NOW)
        self.assertEqual(detail["alt_reviewer_role"]["name"], "Führungskraft")
        self.assertEqual(detail["alt_reviewer_role"]["open"], 1)
        self.assertNotIn("Sabine Roth", [p["name"] for p in detail["alt_reviewer_role"]["holders"]], "gesperrte Pruefer")
        self.assertIn({"code": "alt_open", "count": 1}, detail["actions"]["complete_blockers"])

    def test_completed_run_is_sealed(self):
        head = next(h for h in mock.list_runs("admin", NOW)["items"] if h["status"] == "COMPLETED")
        detail = mock.run_detail("admin", head["run_id"], NOW)
        self.assertEqual(len(detail["integrity"]["seal_digest"]), 64)
        self.assertTrue(detail["integrity"]["verified"])
        self.assertFalse(detail["actions"]["can_decide"])

    def test_evidence_archive_only_when_completed(self):
        heads = [h for h in mock.list_runs("admin", NOW)["items"] if h["control_type"] == "SYSTEM"]
        done = next(h for h in heads if h["status"] == "COMPLETED")
        name, content = mock.evidence_archive("admin", done["run_id"], NOW)
        self.assertTrue(name.endswith("_nachweis.zip"))
        archive = zipfile.ZipFile(io.BytesIO(content))
        self.assertTrue({"nachweis.json", "positionen.csv", "siegel.txt"} <= set(archive.namelist()))
        self.assertTrue(any(entry.startswith("liste/") for entry in archive.namelist()))
        seal = mock.run_detail("admin", done["run_id"], NOW)["integrity"]["seal_digest"]
        self.assertIn(seal, archive.read("siegel.txt").decode())
        running = next(h for h in heads if h["status"] != "COMPLETED")
        with self.assertRaises(mock.MockError):
            mock.evidence_archive("admin", running["run_id"], NOW)

    def test_run_without_reviewers_shows_gap(self):
        heads = [h for h in mock.list_runs("admin", NOW)["items"] if h["reviewer_role"]["name"] == "Betriebsrat"]
        self.assertTrue(heads)
        self.assertTrue(all(h["config_gap"] == {"code": "control_role_without_holders"} for h in heads))
        self.assertTrue(all(h["status"] == "OPEN" and h["progress"]["decided"] == 0 for h in heads))

    def test_detail_hidden_from_other_personas(self):
        foreign = next(h for h in mock.list_runs("admin", NOW)["items"] if h["reviewer_role"]["name"] == "Teamleiter Nord")
        self.assertIsNone(mock.run_detail("akademie", foreign["run_id"], NOW))


def _system_run(scenario, name, status):
    return next(h for h in mock.list_runs(scenario, NOW)["items"]
                if h["subject"]["name"] == name and h["status"] == status and h["created_at"].startswith("2026-10"))


def _xlsx(rows):
    """Minimale XLSX-Datei mit Inline-Strings (erstes Blatt), wie sie Excel lesen und schreiben kann."""
    cells = "".join(
        f'<row r="{r}">' + "".join(f'<c r="{chr(65 + c)}{r}" t="inlineStr"><is><t>{v}</t></is></c>' for c, v in enumerate(row))
        + "</row>" for r, row in enumerate(rows, start=1))
    sheet = ('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
             f"<sheetData>{cells}</sheetData></worksheet>")
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("xl/worksheets/sheet1.xml", sheet)
    return buffer.getvalue()


class ControlItemsMockTests(unittest.TestCase):
    """Positionen der Systemkontrolle (6.3) und die Schreibaktionen des Kontrollfensters (9.4–9.6)."""

    def setUp(self):
        mock._STATE.clear()
        self.addCleanup(mock._STATE.clear)
        self.head = _system_run("admin", "Mail & Office", "OPEN")
        self.run_id = self.head["run_id"]

    def items(self):
        return mock.run_items("admin", self.run_id, NOW)["items"]

    def test_items_match_head_counts(self):
        items = self.items()
        required = [i for i in items if i["decision_required"]]
        self.assertEqual(len(required), self.head["progress"]["required"])
        self.assertEqual(sum(1 for i in required if i["decision"]), self.head["progress"]["decided"])
        self.assertEqual(sum(1 for i in items if i["finding_code"]), self.head["progress"]["findings"])
        codes = {i["finding_code"] for i in items}
        self.assertTrue({"NOT_IN_SOFA", "REVOKED_IN_SOFA", "REVOCATION_PENDING", "MISSING_IN_SYSTEM",
                         "REQUESTED_IN_SOFA", "UNCOVERED", None} <= codes, "alle Klassen im Szenario")
        self.assertTrue(any(i["payload"].get("name_match") == "DIFFERENT" for i in items), "Namenshinweise")
        self.assertTrue(any(i["self_affected"] for i in items), "eigenes Konto markiert (E3)")
        self.assertTrue(all(i["can_decide"] for i in items), "E3: nicht gesperrt")
        identifiers = [i["item_key"] for i in items]
        self.assertEqual(len(identifiers), len(set(identifiers)))

    def test_pending_revocation_required_only_after_due(self):
        pending = [i for i in self.items() if i["finding_code"] == "REVOCATION_PENDING"]
        self.assertEqual(sorted(i["decision_required"] for i in pending), [False, True])
        list_date = mock.run_detail("admin", self.run_id, NOW)["upload"]["list_date"]
        for item in pending:
            self.assertEqual(item["decision_required"], item["payload"]["sofa"]["revocation_due"] < list_date)

    def open_item(self, code):
        return next(i for i in self.items() if i["finding_code"] == code and not i["decision"])

    def test_decide_rules(self):
        item = self.open_item("REVOKED_IN_SOFA")
        decide = lambda body: mock.decide("admin", self.run_id, item["item_id"], body, NOW)  # noqa: E731
        cases = [
            ({"decision": "CONFIRMED"}, "comment_required"),
            ({"decision": "DEVIATION", "comment": "x"}, "remedy_required"),
            ({"decision": "DEVIATION", "comment": "x", "remedy_status": "INITIATED", "remedy_action": "GRANT_ROLE"},
             "remedy_action_invalid"),
        ]
        missing = self.open_item("MISSING_IN_SYSTEM")
        with self.assertRaises(mock.MockError) as error:
            mock.decide("admin", self.run_id, missing["item_id"], {"decision": "CONFIRMED", "comment": "passt"}, NOW)
        self.assertEqual(error.exception.code, "confirm_not_allowed", "schwerer Befund braucht eine Massnahme")
        clean = next(i for i in self.items() if not i["finding_code"])
        mock.flag("admin", self.run_id, clean["item_id"], {"note": "Austritt bekannt"}, NOW)
        manual = mock.decide("admin", self.run_id, clean["item_id"], {"decision": "DEVIATION", "comment": "Entzug beauftragt",
                             "remedy_status": "INITIATED", "remedy_action": "OTHER"}, NOW)
        self.assertEqual(manual["run"]["progress"]["deviations"], self.head["progress"]["deviations"] + 1, "manuelle Auffaelligkeit")
        for body, code in cases:
            with self.assertRaises(mock.MockError) as error:
                decide(body)
            self.assertEqual(error.exception.code, code)
        result = decide({"decision": "DEVIATION", "comment": "Löschung beauftragt", "remedy_status": "INITIATED",
                         "remedy_action": "OTHER", "remedy_ref": "INC-1"})
        saved = result["items"][0]["decision"]
        self.assertEqual((saved["remedy_action"], saved["remedy_ref"], saved["by"]["name"]), ("OTHER", "INC-1", "Kai Seidel"))
        self.assertEqual(result["run"]["progress"]["decided"], self.head["progress"]["decided"] + 2, "inkl. Auffaelligkeit")
        mock.undecide("admin", self.run_id, item["item_id"], NOW)
        self.assertEqual(mock.list_runs("admin", NOW)["items"][self.head_index()]["progress"]["decided"],
                         self.head["progress"]["decided"] + 1, "Auffaelligkeit bleibt bewertet")

    def head_index(self):
        return next(i for i, h in enumerate(mock.list_runs("admin", NOW)["items"]) if h["run_id"] == self.run_id)

    def test_match_links_both_positions(self):
        listed, missing = self.open_item("NOT_IN_SOFA"), self.open_item("MISSING_IN_SYSTEM")
        body = {"decision": "DEVIATION", "comment": "Namenswechsel", "remedy_status": "RESOLVED",
                "remedy_action": "IDENT_SOFA", "match_item_id": missing["item_id"]}
        result = mock.decide("admin", self.run_id, listed["item_id"], body, NOW)
        pair = {i["item_id"]: i["decision"]["match_item_id"] for i in result["items"]}
        self.assertEqual(pair, {listed["item_id"]: missing["item_id"], missing["item_id"]: listed["item_id"]})
        with self.assertRaises(mock.MockError) as error:
            mock.decide("admin", self.run_id, listed["item_id"], {**body, "remedy_action": "DELETE_IN_SYSTEM"}, NOW)
        self.assertEqual(error.exception.code, "remedy_action_invalid")
        revoked = self.open_item("REVOKED_IN_SOFA")
        with self.assertRaises(mock.MockError) as error:
            mock.decide("admin", self.run_id, revoked["item_id"], {**body, "match_item_id": missing["item_id"]}, NOW)
        self.assertEqual(error.exception.code, "match_invalid")
        mock.undecide("admin", self.run_id, missing["item_id"], NOW)
        self.assertFalse(any(i["decision"] for i in self.items() if i["item_id"] in pair), "Zuordnung aufgeloest")

    def test_complete_needs_all_required_and_seals(self):
        with self.assertRaises(mock.MockError) as error:
            mock.complete("admin", self.run_id, None, NOW)
        self.assertEqual(error.exception.code, "incomplete")
        for item in self.items():
            if item["decision_required"] and not item["decision"]:
                mock.decide("admin", self.run_id, item["item_id"], {"decision": "DEVIATION", "comment": "geklärt",
                            "remedy_status": "INITIATED", "remedy_action": "OTHER"}, NOW)
        detail = mock.complete("admin", self.run_id, "fertig", NOW)
        self.assertEqual(detail["status"], "COMPLETED")
        self.assertEqual(len(detail["integrity"]["seal_digest"]), 64)
        self.assertEqual(detail["completion_comment"], "fertig")
        with self.assertRaises(mock.MockError) as error:
            mock.undecide("admin", self.run_id, self.items()[0]["item_id"], NOW)
        self.assertEqual(error.exception.code, "run_completed")

    def test_only_reviewers_write(self):
        foreign = _system_run("admin", "Telefonie", "OPEN")
        self.assertIsNone(foreign["my_capacity"])
        item = mock.run_items("admin", foreign["run_id"], NOW)["items"][0]
        self.assertFalse(item["can_decide"])
        with self.assertRaises(mock.MockError) as error:
            mock.decide("admin", foreign["run_id"], item["item_id"], {"decision": "CONFIRMED", "comment": "x"}, NOW)
        self.assertEqual(error.exception.code, "not_reviewer")

    def test_assist_pool_is_reviewer_role(self):
        item = self.items()[0]
        with self.assertRaises(mock.MockError):
            mock.assist("admin", self.run_id, {"user_id": 9006, "item_id": item["item_id"]}, NOW)  # sich selbst
        result = mock.assist("admin", self.run_id, {"user_id": 9009, "item_id": item["item_id"], "message": "Kennst du das Konto?"}, NOW)
        self.assertEqual([entry["to"]["name"] for entry in result["items"][0]["assist"]], ["Tobias Wendt"])
        whole = mock.assist("admin", self.run_id, {"user_id": 9009}, NOW)
        self.assertEqual((whole["to"], whole["items"]), ("Tobias Wendt", []))

    def test_flag_makes_clean_position_required(self):
        clean = next(i for i in self.items() if not i["finding_code"] and not i["decision"])
        body = {"decision": "DEVIATION", "comment": "Konto gesperrt.", "remedy_action": "OTHER", "remedy_status": "RESOLVED"}
        with self.assertRaises(mock.MockError) as ctx:
            mock.decide("admin", self.run_id, clean["item_id"], body, NOW)
        self.assertEqual(ctx.exception.code, "flag_required")
        with self.assertRaises(mock.MockError):
            mock.flag("admin", self.run_id, clean["item_id"], {"note": " "}, NOW)
        flagged = mock.flag("admin", self.run_id, clean["item_id"], {"note": "Austritt bekannt, Konto aktiv."}, NOW)
        self.assertEqual((flagged["items"][0]["decision_required"], flagged["items"][0]["flag"]["note"]),
                         (True, "Austritt bekannt, Konto aktiv."))
        with self.assertRaises(mock.MockError) as ctx:
            mock.decide("admin", self.run_id, clean["item_id"], {**body, "remedy_action": "REVOKE_IN_SOFA"}, NOW)
        self.assertEqual(ctx.exception.code, "remedy_action_invalid")
        mock.decide("admin", self.run_id, clean["item_id"], body, NOW)
        released = mock.unflag("admin", self.run_id, clean["item_id"], NOW)["items"][0]
        self.assertEqual((released["flag"], released["decision"], released["decision_required"]), (None, None, False))


    def test_revocation_pending_remedies_have_fixed_status(self):
        item = next(i for i in self.items() if i["finding_code"] == "REVOCATION_PENDING" and i["decision_required"])
        body = {"decision": "DEVIATION", "comment": "Löschung laut IT-Betrieb erledigt.", "remedy_action": "DELETION_DONE"}
        with self.assertRaises(mock.MockError) as ctx:
            mock.decide("admin", self.run_id, item["item_id"], {**body, "remedy_status": "INITIATED"}, NOW)
        self.assertEqual(ctx.exception.code, "remedy_status_invalid")
        saved = mock.decide("admin", self.run_id, item["item_id"], {**body, "remedy_status": "RESOLVED"}, NOW)
        self.assertEqual(saved["items"][0]["decision"]["remedy_action"], "DELETION_DONE")

    def test_person_mail_only_to_active_others(self):
        items = self.items()
        active = next(i for i in items if (i["payload"].get("sofa") or {}).get("person", {}).get("is_active")
                      and not i["self_affected"])
        self.assertEqual(mock.person_mail("admin", self.run_id, active["item_id"], {}, NOW)["to"],
                         active["payload"]["sofa"]["person"]["name"])
        own = next(i for i in items if i["self_affected"])
        with self.assertRaises(mock.MockError) as ctx:
            mock.person_mail("admin", self.run_id, own["item_id"], {}, NOW)
        self.assertEqual(ctx.exception.code, "person_unavailable")

    def test_task_reminder_note_fits_task_log(self):
        item = next(i for i in self.items() if ((i["payload"].get("sofa") or {}).get("task") or {}).get("status") not in (None, "DONE"))
        result = mock.task_reminder("admin", self.run_id, item["item_id"], {"message": "Bitte bis Freitag."}, NOW)
        self.assertTrue(result["note"].startswith("Erinnerung aus Kontrolle ") and result["note"].endswith("Bitte bis Freitag."))
        with self.assertRaises(mock.MockError) as ctx:
            mock.task_reminder("admin", self.run_id, item["item_id"], {"message": "x" * 250}, NOW)
        self.assertEqual(ctx.exception.code, "too_long")

class ControlProcessMockTests(unittest.TestCase):
    """Prozesskontrolle (6.2): ein Entzugsprozess je Position, Vorpruefung, Katalog und gemeinsame Bewertung."""

    def setUp(self):
        mock._STATE.clear()
        self.addCleanup(mock._STATE.clear)
        self.head = _system_run("fuehrung", "Entzüge", "OPEN")
        self.run_id = self.head["run_id"]

    def items(self):
        return mock.run_items("fuehrung", self.run_id, NOW)["items"]

    def open_items(self, code):
        return [i for i in self.items() if i["finding_code"] == code and not i["decision"]]

    def test_positions_follow_findings(self):
        items = self.items()
        self.assertEqual(sum(1 for i in items if i["decision_required"]), self.head["progress"]["required"])
        self.assertTrue(all(i["decision_required"] == bool(i["finding_code"]) for i in items), "vorgeprueft = ohne Pflicht")
        self.assertEqual({i["finding_code"] for i in items}, {"LATE", "OPEN_OVERDUE", "CANCELLED", "DUE_UNKNOWN", None})
        for item in items:
            tasks = item["payload"]["tasks"]
            if item["finding_code"] == "LATE":
                self.assertTrue(any(t["late_days"] for t in tasks))
            if item["finding_code"] is None:
                self.assertFalse(any(t["late_days"] or t["overdue_days"] for t in tasks))
        superseded = next(i for i in items if (i["payload"]["process"]["cancellation"] or {}).get("kind") == "SUPERSEDED")
        self.assertIsNone(superseded["finding_code"], "abgeloest durch Offboarding: Verweis statt Befund")
        successor = superseded["payload"]["process"]["cancellation"]["superseded_by"]["id"]
        self.assertIn(f"process:{successor}", {i["item_key"] for i in items})
        self.assertTrue(any(i["payload"]["carried_over"] for i in items), "Uebertrag offener Entzuege")
        self.assertTrue(any(i["self_affected"] for i in items), "selbst ausgeloest markiert (E3)")
        evidence = mock.run_detail("fuehrung", self.run_id, NOW)["evidence"]
        self.assertEqual(evidence["processes"], len(items))
        self.assertEqual(evidence["tasks"], sum(len(i["payload"]["tasks"]) for i in items))

    def test_catalog_rules(self):
        decide = lambda item, body: mock.decide("fuehrung", self.run_id, item["item_id"], body, NOW)  # noqa: E731
        late, overdue = self.open_items("LATE")[0], self.open_items("OPEN_OVERDUE")[0]
        confirmed = decide(late, {"decision": "CONFIRMED", "comment": "Konto am Austrittstag gesperrt"})
        self.assertEqual(confirmed["items"][0]["decision"]["value"], "CONFIRMED")
        cases = [
            (overdue, {"decision": "CONFIRMED", "comment": "x"}, "confirm_not_allowed"),
            (overdue, {"decision": "DEVIATION", "comment": "x", "remedy_status": "INITIATED", "remedy_action": "DONE_SINCE"},
             "remedy_status_invalid"),
            (overdue, {"decision": "DEVIATION", "comment": "x", "remedy_status": "RESOLVED", "remedy_action": "LATE_NOTICE"},
             "remedy_action_invalid"),
        ]
        for item, body, code in cases:
            with self.assertRaises(mock.MockError) as error:
                decide(item, body)
            self.assertEqual(error.exception.code, code)
        saved = decide(overdue, {"decision": "DEVIATION", "comment": "Erinnert", "remedy_status": "INITIATED",
                                 "remedy_action": "STILL_OPEN"})
        self.assertEqual(saved["run"]["progress"]["decided"], self.head["progress"]["decided"] + 2)

    def test_bulk_decision_same_finding(self):
        late = self.open_items("LATE")
        body = {"decision": "DEVIATION", "comment": "Office-Team verspätet", "remedy_status": "RESOLVED",
                "remedy_action": "LATE_EXECUTION", "item_ids": [i["item_id"] for i in late]}
        result = mock.decide_bulk("fuehrung", self.run_id, body, NOW)
        self.assertTrue(all(entry["ok"] for entry in result["results"]))
        self.assertEqual(len(result["items"]), len(late))
        self.assertTrue(all(i["decision"]["by"]["name"] == "Petra Lindner" for i in result["items"]), "je Position mit Bearbeiter")
        mixed = {**body, "item_ids": [self.open_items("OPEN_OVERDUE")[0]["item_id"], self.open_items("DUE_UNKNOWN")[0]["item_id"]]}
        for payload, code in ((mixed, "mixed_findings"), ({**body, "item_ids": []}, "items_invalid"),
                              ({**body, "match_item_id": 1}, "match_invalid")):
            with self.assertRaises(mock.MockError) as error:
                mock.decide_bulk("fuehrung", self.run_id, payload, NOW)
            self.assertEqual(error.exception.code, code)
        clean = next(i for i in self.items() if not i["finding_code"])
        with self.assertRaises(mock.MockError) as error:
            mock.decide_bulk("fuehrung", self.run_id, {**body, "item_ids": [clean["item_id"]]}, NOW)
        self.assertEqual(error.exception.code, "mixed_findings", "vorgepruefte Positionen nicht gemeinsam bewerten")

    def test_complete_confirms_prechecked(self):
        for item in self.items():
            if item["decision_required"] and not item["decision"]:
                action = mock.REMEDY_ACTIONS[item["finding_code"]][0]
                mock.decide("fuehrung", self.run_id, item["item_id"], {
                    "decision": "DEVIATION", "comment": "geklärt", "remedy_action": action,
                    "remedy_status": mock.FIXED_STATUS.get(action, "RESOLVED")}, NOW)
        done = mock.complete("fuehrung", self.run_id, None, NOW)
        self.assertEqual(done["status"], "COMPLETED")
        _, content = mock.evidence_archive("fuehrung", self.run_id, NOW)
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            rows = archive.read("positionen.csv").decode("utf-8-sig").splitlines()
            self.assertNotIn("Liste", archive.read("siegel.txt").decode())
        clean = sum(1 for i in self.items() if not i["finding_code"])
        self.assertEqual(sum(1 for row in rows if ";PRECHECKED;" in row), clean)
        self.assertTrue(all("Petra Lindner" in row for row in rows if ";PRECHECKED;" in row))

    def test_contacts_reach_initiator_and_open_task(self):
        overdue = next(i for i in self.open_items("OPEN_OVERDUE")
                       if any(t["status"] == "OPEN" for t in i["payload"]["tasks"]))
        task = next(t for t in overdue["payload"]["tasks"] if t["status"] == "OPEN")
        reminder = mock.task_reminder("fuehrung", self.run_id, overdue["item_id"], {"task_id": task["id"]}, NOW)
        self.assertEqual((reminder["task_id"], reminder["target"]), (task["id"], "backlog"))
        mail = mock.person_mail("fuehrung", self.run_id, overdue["item_id"], {"target": "initiator"}, NOW)
        self.assertEqual(mail["to"], overdue["payload"]["process"]["initiator"]["name"])
        with self.assertRaises(mock.MockError) as error:
            mock.person_mail("fuehrung", self.run_id, overdue["item_id"], {}, NOW)
        self.assertEqual(error.exception.code, "person_unavailable", "ausgetretene Person nicht anschreiben")

    def test_task_logs_explain_lateness(self):
        late = self.open_items("LATE")[0]
        task = next(t for t in late["payload"]["tasks"] if t["late_days"])
        logs = mock.task_logs("fuehrung", self.run_id, late["item_id"], task["id"], NOW)
        self.assertEqual((logs[0]["action"], logs[-1]["action"]), ("CREATED", "COMPLETED"))
        self.assertEqual([entry["timestamp"] for entry in logs], sorted(entry["timestamp"] for entry in logs))
        self.assertEqual(set(logs[0]), {"log_id", "timestamp", "task_id", "action", "user_id", "user_name", "details", "comment"})
        self.assertEqual(mock.task_logs("admin", self.run_id, late["item_id"], task["id"], NOW), logs, "auch zur Einsicht")
        other = self.open_items("OPEN_OVERDUE")[0]
        with self.assertRaises(mock.MockError) as error:
            mock.task_logs("fuehrung", self.run_id, other["item_id"], task["id"], NOW)
        self.assertEqual(error.exception.code, "task_not_found")

    def test_insight_is_read_only(self):
        item = self.open_items("LATE")[0]
        self.assertIsNone(mock.run_detail("admin", self.run_id, NOW)["my_capacity"])
        with self.assertRaises(mock.MockError) as error:
            mock.decide_bulk("admin", self.run_id, {"decision": "CONFIRMED", "comment": "x", "item_ids": [item["item_id"]]}, NOW)
        self.assertEqual(error.exception.code, "not_reviewer")


class ControlRoleMockTests(unittest.TestCase):
    """Rollenkontrolle (6.1, Backend-Request 14): Inhalt, Zuweisungen, Prozesse als Beleg, Sperre und Vertretung (E2),
    Bestaetigen als Auswahl (O5)."""

    def setUp(self):
        mock._STATE.clear()
        self.addCleanup(mock._STATE.clear)
        self.skill = _system_run("akademie", "Skill Beschwerde", "OPEN")["run_id"]

    def items(self, scenario="akademie", run_id=None):
        return mock.run_items(scenario, run_id or self.skill, NOW)["items"]

    def body(self, action, status="INITIATED", comment="geklärt"):
        return {"decision": "DEVIATION", "remedy_action": action, "remedy_status": status, "comment": comment}

    def test_positions_and_head_counts(self):
        items = self.items()
        kinds = [i["item_kind"] for i in items]
        self.assertEqual(kinds.count("CONTENT"), 1)
        self.assertEqual({i["finding_code"] for i in items} - {None},
                         {"INACTIVE_PERSON", "TEMPORARY_EXPIRED", "REVOCATION_OVERDUE", "SELF_INITIATED", "PACKAGE_NOT_APPLIED"})
        keys = {i["item_key"] for i in items}
        for item in items:
            payload = item["payload"]
            if item["item_kind"] == "PROCESS":
                self.assertFalse(item["decision_required"], "Prozesse sind Beleg, keine Pflicht")
                self.assertIn(payload["assignment_key"], keys)
            if item["item_kind"] == "ASSIGNMENT" and payload["status"] == "REVOKED":
                self.assertEqual((payload["change"], item["decision_required"]), ("REMOVED", False))
            if item["item_kind"] == "ASSIGNMENT" and payload["status"] == "REVOCATION_REQUESTED":
                self.assertEqual(item["decision_required"], item["finding_code"] == "REVOCATION_OVERDUE")
        content = next(i for i in items if i["item_kind"] == "CONTENT")["payload"]
        self.assertEqual([c["action"] for c in content["changes"]], ["REMOVED", "ADDED"])
        detail = mock.run_detail("akademie", self.skill, NOW)
        self.assertEqual(detail["progress"]["required"], sum(1 for i in items if i["decision_required"]))
        self.assertEqual(detail["progress"]["decided"], sum(1 for i in items if i["decision_required"] and i["decision"]))
        self.assertEqual(detail["evidence"]["processes"], kinds.count("PROCESS"))
        self.assertEqual(detail["evidence"]["removed"], 2)

    def test_package_change_reaches_existing_holders(self):
        items = self.items()
        changes = next(i for i in items if i["item_kind"] == "CONTENT")["payload"]["changes"]
        added = next(c for c in changes if c["action"] == "ADDED")
        current = [i for i in items if i["item_kind"] == "ASSIGNMENT" and i["payload"]["status"] != "REVOKED"]
        states = {}
        for item in current:
            entry = next(e for e in item["payload"]["package_rollout"] if e["action"] == "ADDED")
            states.setdefault(entry["state"], []).append(item)
            later = item["payload"]["assigned_at"] > added["at"]
            self.assertEqual(entry["state"] == "WITH_ROLE", later, "nach der Aenderung zugewiesen: kommt mit der Zuweisung")
        summary = added["reevaluation"]
        self.assertEqual({k: summary[k] for k in ("done", "open", "skipped", "missing")},
                         {"done": len(states["DONE"]), "open": 1, "skipped": 1, "missing": 2})
        self.assertTrue(all(i["finding_code"] == "PACKAGE_NOT_APPLIED" for i in states["MISSING"]), "fehlt = Befund")
        self.assertIsNone(states["OPEN"][0]["finding_code"], "Nachzug laeuft = Hinweis")
        skipped = states["SKIPPED"][0]
        self.assertEqual(skipped["payload"]["package_rollout"][-1]["skip_reason"], "role_removal_planned")
        ids = [i["item_id"] for i in items if i["finding_code"] == "PACKAGE_NOT_APPLIED"]
        saved = mock.decide_bulk("akademie", self.skill, {**self.body("REEVALUATE"), "item_ids": ids}, NOW)
        self.assertTrue(all(entry["ok"] for entry in saved["results"]), "gemeinsam bewerten")
        with self.assertRaises(mock.MockError) as error:
            mock.decide("akademie", self.skill, ids[0], self.body("APPLIED_SINCE", "INITIATED"), NOW)
        self.assertEqual(error.exception.code, "remedy_status_invalid")

    def test_inheritance_and_primary_role(self):
        run_id = _system_run("fuehrung", "Verwaltungsleitung", "OPEN")["run_id"]
        content = next(i for i in self.items("fuehrung", run_id) if i["item_kind"] == "CONTENT")["payload"]
        self.assertEqual([p["name"] for p in content["role"]["parents"]], ["Führungskraft", "Backoffice", "Mitarbeiter"])
        inherited = {r["inherited_from"]["name"] for r in content["package"] if r["inherited_from"]}
        self.assertEqual(inherited, {"Führungskraft", "Backoffice", "Mitarbeiter"})
        self.assertTrue(any(c["role"]["name"] == "Backoffice" for c in content["changes"]), "Aenderung an der Elternrolle")
        own = next(i for i in self.items("akademie", run_id) if i["item_kind"] == "ASSIGNMENT")
        mock.flag("akademie", run_id, own["item_id"], {"note": "Wechsel in die Produktion"}, NOW)
        with self.assertRaises(mock.MockError) as error:
            mock.decide("akademie", run_id, own["item_id"], self.body("REVOKE_ROLE"), NOW)
        self.assertEqual(error.exception.code, "remedy_action_invalid", "Hauptrolle nicht einfach entziehen")
        saved = mock.decide("akademie", run_id, own["item_id"], self.body("ROLE_CHANGE"), NOW)
        self.assertEqual(saved["items"][0]["decision"]["remedy_action"], "ROLE_CHANGE")
        with self.assertRaises(mock.MockError) as error:
            mock.decide("fuehrung", run_id, own["item_id"], {"decision": "CONFIRMED"}, NOW)
        self.assertEqual(error.exception.code, "self_affected")

    def test_self_affected_goes_to_alt_reviewer(self):
        own = next(i for i in self.items() if i["alt_reviewer_role"])
        self.assertEqual((own["self_affected"], own["can_decide"]), (True, False))
        with self.assertRaises(mock.MockError) as error:
            mock.decide("akademie", self.skill, own["item_id"], {"decision": "CONFIRMED"}, NOW)
        self.assertEqual(error.exception.code, "self_affected")
        alt_items = self.items("fuehrung")
        self.assertEqual([i["item_id"] for i in alt_items if i["can_decide"]], [own["item_id"]], "Vertretung nur ihre Position")
        other = next(i for i in alt_items if i["decision_required"] and not i["alt_reviewer_role"])
        with self.assertRaises(mock.MockError) as error:
            mock.decide("fuehrung", self.skill, other["item_id"], {"decision": "CONFIRMED"}, NOW)
        self.assertEqual(error.exception.code, "not_reviewer")
        saved = mock.decide("fuehrung", self.skill, own["item_id"], {"decision": "CONFIRMED"}, NOW)
        self.assertEqual(saved["run"]["alt_reviewer_role"]["open"], 0)
        with self.assertRaises(mock.MockError) as error:
            mock.complete("fuehrung", self.skill, None, NOW)
        self.assertEqual(error.exception.code, "not_reviewer", "Vertretung schliesst nicht ab")
        academy = mock.run_detail("akademie", self.skill, NOW)["progress"]
        self.assertEqual((academy["self_blocked"], academy["alt_open"]), (0, 0))

    def test_mutual_homeoffice(self):
        run_id = _system_run("fuehrung", "Homeoffice", "OPEN")["run_id"]
        petra = next(i for i in self.items("fuehrung", run_id) if i["payload"].get("person", {}) and i["item_kind"] == "ASSIGNMENT"
                     and i["payload"]["person"]["id"] == 9003)
        self.assertEqual((petra["self_affected"], petra["can_decide"]), (True, False))
        martin_view = next(i for i in self.items("akademie", run_id) if i["item_id"] == petra["item_id"])
        self.assertTrue(martin_view["can_decide"], "Sabine entscheidet; Martin hat die Rolle vergeben")
        martin = next(i for i in self.items("fuehrung", run_id) if i["item_kind"] == "ASSIGNMENT"
                      and i["payload"]["person"]["id"] == 9002)
        self.assertEqual(martin["decision"]["by"]["name"], "Petra Lindner")

    def test_bulk_confirm_only_clean_own_positions(self):
        items = self.items()
        clean = [i["item_id"] for i in items if i["can_decide"] and not i["finding_code"] and not i["decision"]
                 and i["item_kind"] == "ASSIGNMENT"][:3]
        finding = next(i["item_id"] for i in items if i["finding_code"] and not i["decision"])
        own = next(i["item_id"] for i in items if i["alt_reviewer_role"])
        info = next(i["item_id"] for i in items if i["item_kind"] == "ASSIGNMENT" and not i["decision_required"])
        result = mock.bulk_confirm("akademie", self.skill, {"item_ids": clean + [finding, own, info]}, NOW)
        codes = {entry["item_id"]: entry.get("code") for entry in result["results"]}
        self.assertTrue(all(codes[item_id] is None for item_id in clean))
        self.assertEqual((codes[finding], codes[own], codes[info]), ("finding_present", "self_affected", "not_required"))
        self.assertTrue(all(i["decision"]["by"]["name"] == "Sabine Roth" and i["decision"]["value"] == "CONFIRMED"
                            for i in result["items"]), "je Position mit Bearbeiter")
        with self.assertRaises(mock.MockError) as error:
            mock.bulk_confirm("akademie", self.skill, {"item_ids": []}, NOW)
        self.assertEqual(error.exception.code, "items_invalid")
        process_run = _system_run("fuehrung", "Entzüge", "OPEN")["run_id"]
        with self.assertRaises(mock.MockError) as error:
            mock.bulk_confirm("fuehrung", process_run, {"item_ids": [1]}, NOW)
        self.assertEqual(error.exception.code, "not_role_control")

    def test_catalog_and_flags(self):
        items = self.items()
        by_code = {i["finding_code"]: i for i in items if i["finding_code"] and not i["decision"]}
        overdue = by_code["REVOCATION_OVERDUE"]
        self.assertEqual(overdue["payload"]["task"]["current"]["status"], "DONE", "Stand heute fuer den Vorschlag")
        with self.assertRaises(mock.MockError) as error:
            mock.decide("akademie", self.skill, overdue["item_id"], self.body("DONE_SINCE", "INITIATED"), NOW)
        self.assertEqual(error.exception.code, "remedy_status_invalid")
        with self.assertRaises(mock.MockError) as error:
            mock.decide("akademie", self.skill, by_code["TEMPORARY_EXPIRED"]["item_id"], {"decision": "CONFIRMED", "comment": "x"}, NOW)
        self.assertEqual(error.exception.code, "confirm_not_allowed")
        confirmed = mock.decide("akademie", self.skill, by_code["SELF_INITIATED"]["item_id"],
                                {"decision": "CONFIRMED", "comment": "Mit der Akademie abgestimmt"}, NOW)
        self.assertEqual(confirmed["items"][0]["decision"]["value"], "CONFIRMED")
        content = next(i for i in items if i["item_kind"] == "CONTENT")
        mock.flag("akademie", self.skill, content["item_id"], {"note": "Chat-Vorlagen gehoeren nicht hierher"}, NOW)
        with self.assertRaises(mock.MockError) as error:
            mock.decide("akademie", self.skill, content["item_id"], self.body("REVOKE_ROLE"), NOW)
        self.assertEqual(error.exception.code, "remedy_action_invalid")
        mock.decide("akademie", self.skill, content["item_id"], self.body("PACKAGE_CHANGE"), NOW)
        undone = mock.unflag("akademie", self.skill, content["item_id"], NOW)["items"][0]
        self.assertEqual((undone["decision"], undone["decision_required"]), (None, True), "Inhalt bleibt Pflicht")
        process = next(i for i in items if i["item_kind"] == "PROCESS")
        with self.assertRaises(mock.MockError) as error:
            mock.decide("akademie", self.skill, process["item_id"], {"decision": "CONFIRMED"}, NOW)
        self.assertEqual(error.exception.code, "not_required")

    def test_complete_after_all_and_archive(self):
        for item in self.items():
            if not item["decision_required"] or item["decision"] or not item["can_decide"]:
                continue
            if item["finding_code"] in (None, "SELF_INITIATED"):
                body = {"decision": "CONFIRMED", "comment": "ok"}
            else:
                action = mock.ROLE_REMEDY_ACTIONS[item["finding_code"]][0][0]
                body = self.body(action, mock.FIXED_STATUS.get(action, "INITIATED"))
            mock.decide("akademie", self.skill, item["item_id"], body, NOW)
        blockers = mock.run_detail("akademie", self.skill, NOW)["actions"]["complete_blockers"]
        self.assertEqual({b["code"] for b in blockers}, {"items_open", "alt_open"}, "die Vertretung fehlt noch")
        own = next(i for i in self.items("fuehrung") if i["can_decide"])
        mock.decide("fuehrung", self.skill, own["item_id"], {"decision": "CONFIRMED"}, NOW)
        done = mock.complete("akademie", self.skill, None, NOW)
        self.assertEqual(len(done["integrity"]["seal_digest"]), 64)
        _, content = mock.evidence_archive("akademie", self.skill, NOW)
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            header = archive.read("positionen.csv").decode("utf-8-sig").splitlines()[0]
        self.assertTrue(header.startswith("Position;Art;Person;PNR;Status;Änderung;Befund"))


class ControlUploadMockTests(unittest.TestCase):
    def setUp(self):
        mock._STATE.clear()
        self.addCleanup(mock._STATE.clear)
        self.head = _system_run("admin", "Verzeichnisdienst", "AWAITING_UPLOAD")
        self.run_id = self.head["run_id"]

    def test_parse_rules(self):
        rows, errors, warnings = items_mock.parse_upload("l.csv", "\ufeffKennung;Name;Abteilung\nA1;Anna Keller;X\n\n a1 ;Doppelt;Y\n;Leer;Z\n".encode())
        self.assertEqual([r["identifier"] for r in rows], ["A1"])
        self.assertEqual([(e["line"], e["message"][:14]) for e in errors], [(4, "Kennung doppel"), (5, "Kennung leer")])
        self.assertEqual([w["code"] for w in warnings], ["columns_ignored"])
        rows, errors, _ = items_mock.parse_upload("l.csv", b"Kennung,Vorname,Nachname\nb2,Ben,Ott\n")
        self.assertEqual((rows[0]["first_name"], rows[0]["last_name"], errors), ("Ben", "Ott", []))
        self.assertEqual(items_mock.parse_upload("l.csv", b"Name\nx\n")[1][0]["message"], "Spalte „Kennung“ fehlt")
        self.assertEqual(items_mock.parse_upload("l.xls", b"x")[1][0]["message"], "Nur CSV oder XLSX")
        rows, errors, _ = items_mock.parse_upload("l.xlsx", _xlsx([["Kennung", "Nachname", "Vorname"], ["c3", "Ott", "Cem"]]))
        self.assertEqual((rows[0]["identifier"], rows[0]["line"], errors), ("c3", 2, []))

    def upload(self, content, list_date="2026-11-17", replace=False):
        return mock.upload("admin", self.run_id, "liste.csv", content, list_date, replace, NOW)

    def test_upload_flow(self):
        sample = mock.sample_list("admin", self.run_id, "valid", NOW)[1]
        with self.assertRaises(mock.MockError) as error:
            self.upload(sample, "2026-11-19")
        self.assertEqual(error.exception.code, "list_date_invalid", "Stand in der Zukunft")
        with self.assertRaises(mock.MockError) as error:
            self.upload(mock.sample_list("admin", self.run_id, "invalid", NOW)[1])
        self.assertEqual(error.exception.code, "upload_invalid")
        self.assertTrue(all(entry["line"] for entry in error.exception.extra["errors"]))

        result = self.upload(sample)
        self.assertEqual(result["run"]["status"], "OPEN")
        self.assertGreater(result["run"]["progress"]["required"], 0)
        self.assertIn("NOT_IN_SOFA", result["findings"])
        item = next(i for i in mock.run_items("admin", self.run_id, NOW)["items"] if i["decision_required"])
        mock.decide("admin", self.run_id, item["item_id"], {"decision": "DEVIATION", "comment": "ok",
                    "remedy_status": "INITIATED", "remedy_action": "OTHER"}, NOW)

        with self.assertRaises(mock.MockError) as error:
            self.upload(sample)
        self.assertEqual((error.exception.code, error.exception.extra["count"]), ("decisions_exist", 1))
        replaced = self.upload(sample, replace=True)
        self.assertEqual(replaced["run"]["progress"]["decided"], 0)
        self.assertEqual(replaced["run"]["upload"]["replaced"][0]["discarded"], 1)
        ids = {i["item_id"] for i in mock.run_items("admin", self.run_id, NOW)["items"]}
        self.assertNotIn(item["item_id"], ids, "neue IDs nach dem Ersetzen")
        head = next(h for h in mock.list_runs("admin", NOW)["items"] if h["run_id"] == self.run_id)
        self.assertEqual(head["status"], "OPEN", "Uebersicht sieht den Upload")


class ControlsMockRouterTests(unittest.TestCase):
    def setUp(self):
        mock._EXTRA_RUNS.clear()
        mock._STATE.clear()
        self.addCleanup(mock._EXTRA_RUNS.clear)
        self.addCleanup(mock._STATE.clear)
        api = FastAPI()
        api.include_router(controls_mock_router, prefix="/api")
        api.dependency_overrides[require_login] = lambda: None
        self.client = TestClient(api)

    def test_list_and_detail(self):
        data = self.client.get("/api/controls-mock/runs", params={"scenario": "fuehrung"}).json()
        run_id = data["items"][0]["run_id"]
        detail = self.client.get(f"/api/controls-mock/runs/{run_id}", params={"scenario": "fuehrung"})
        self.assertEqual(detail.status_code, 200)
        self.assertIn("actions", detail.json())
        missing = self.client.get("/api/controls-mock/runs/1", params={"scenario": "fuehrung"})
        self.assertEqual(missing.status_code, 404)
        self.assertEqual(missing.json()["detail"]["code"], "run_not_found")

    def test_manual_trigger_needs_admin_persona(self):
        body = {"control_type": "ROLE", "subject_id": 14}
        denied = self.client.post("/api/controls-mock/runs", params={"scenario": "akademie"}, json=body)
        self.assertEqual(denied.status_code, 403)
        created = self.client.post("/api/controls-mock/runs", params={"scenario": "admin"}, json=body)
        self.assertEqual(created.status_code, 201)
        head = created.json()
        self.assertEqual(head["trigger_kind"], "MANUAL")
        self.assertEqual(head["board_stage"], "open")
        again = self.client.post("/api/controls-mock/runs", params={"scenario": "admin"}, json=body)
        self.assertEqual(again.json()["detail"]["code"], "run_exists")
        system = self.client.post("/api/controls-mock/runs", params={"scenario": "admin"},
                                  json={"control_type": "SYSTEM", "subject_id": 105}).json()
        self.assertEqual(system["status"], "AWAITING_UPLOAD")

    def test_window_routes(self):
        head = _system_run("admin", "Verzeichnisdienst", "AWAITING_UPLOAD")
        base = f"/api/controls-mock/runs/{head['run_id']}"
        params = {"scenario": "admin"}
        sample = self.client.get(f"{base}/sample", params={**params, "variant": "valid"})
        self.assertIn("attachment", sample.headers["content-disposition"])
        bad = self.client.post(f"{base}/upload", params=params, files={"file": ("l.csv", b"Name\nx\n")},
                               data={"list_date": "2026-11-01"})
        self.assertEqual((bad.status_code, bad.json()["detail"]["code"]), (422, "upload_invalid"))
        self.assertEqual(bad.json()["detail"]["errors"][0]["line"], 1)
        good = self.client.post(f"{base}/upload", params=params, files={"file": ("l.csv", sample.content)},
                                data={"list_date": "2026-11-01"})
        self.assertEqual(good.status_code, 200)
        items = self.client.get(f"{base}/items", params=params).json()["items"]
        item = next(i for i in items if i["decision_required"])
        saved = self.client.put(f"{base}/items/{item['item_id']}/decision", params=params,
                                json={"decision": "DEVIATION", "comment": "geklärt", "remedy_status": "INITIATED",
                                      "remedy_action": "OTHER"})
        self.assertEqual(saved.json()["items"][0]["decision"]["remedy_action"], "OTHER")
        self.assertEqual(self.client.delete(f"{base}/items/{item['item_id']}/decision", params=params).status_code, 200)
        blocked = self.client.post(f"{base}/complete", params=params, json={})
        self.assertEqual(blocked.json()["detail"]["blockers"][0]["code"], "items_open")
        self.assertEqual(self.client.get(f"{base}/upload", params=params).content, sample.content)

    def test_process_window_routes(self):
        head = _system_run("fuehrung", "Entzüge", "OPEN")
        base = f"/api/controls-mock/runs/{head['run_id']}"
        params = {"scenario": "fuehrung"}
        items = self.client.get(f"{base}/items", params=params).json()["items"]
        late = [i["item_id"] for i in items if i["finding_code"] == "LATE" and not i["decision"]]
        saved = self.client.post(f"{base}/decisions/bulk", params=params, json={
            "decision": "DEVIATION", "comment": "verspätet", "remedy_status": "RESOLVED", "remedy_action": "LATE_EXECUTION",
            "item_ids": late})
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(saved.json()["run"]["progress"]["decided"], head["progress"]["decided"] + len(late))


    def test_role_window_routes(self):
        head = _system_run("akademie", "Skill Beschwerde", "OPEN")
        base = f"/api/controls-mock/runs/{head['run_id']}"
        params = {"scenario": "akademie"}
        items = self.client.get(f"{base}/items", params=params).json()["items"]
        clean = [i["item_id"] for i in items if i["can_decide"] and not i["finding_code"] and not i["decision"]]
        saved = self.client.post(f"{base}/decisions/bulk-confirm", params=params, json={"item_ids": clean})
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(saved.json()["run"]["progress"]["decided"], head["progress"]["decided"] + len(clean))
        own = next(i for i in items if i["alt_reviewer_role"])
        denied = self.client.put(f"{base}/items/{own['item_id']}/decision", params=params, json={"decision": "CONFIRMED"})
        self.assertEqual((denied.status_code, denied.json()["detail"]["code"]), (403, "self_affected"))


class ControlsPageTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        sign_in(self, self.client)

    def test_page_only_as_mock_in_development(self):
        with patch.dict(os.environ, {"APP_ENV": "production"}):
            response = self.client.get("/controls", params={"mock": "admin"}, follow_redirects=False)
        self.assertEqual(response.status_code, 307)
        with patch.dict(os.environ, {"APP_ENV": "development"}):
            html = self.client.get("/controls", params={"mock": "admin"}).text
        page = json.loads(html.split('id="controls-page-data">', 1)[1].split("</script>", 1)[0])
        self.assertEqual(page["mock"], "admin")
        self.assertTrue(page["can_admin"])
        self.assertIn('data-nav-target="controls"', html)
        self.assertIn('href="/controls?mock=admin"', html)

    def test_control_window_only_as_mock(self):
        with patch.dict(os.environ, {"APP_ENV": "production"}):
            response = self.client.get("/controls/4116", params={"mock": "admin"}, follow_redirects=False)
        self.assertEqual(response.status_code, 307)
        with patch.dict(os.environ, {"APP_ENV": "development"}):
            html = self.client.get("/controls/4116", params={"mock": "admin"}).text
        page = json.loads(html.split('id="control-run-data">', 1)[1].split("</script>", 1)[0])
        self.assertEqual((page["run_id"], page["me"]["name"], page["can_edit_accounts"]), (4116, "Kai Seidel", True))

    def test_no_menu_entry_elsewhere(self):
        self.assertNotIn('data-nav-target="controls"', self.client.get("/").text)


if __name__ == "__main__":
    unittest.main()
