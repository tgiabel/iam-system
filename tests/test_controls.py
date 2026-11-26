import io
import json
import os
import subprocess
import unittest
import zipfile
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import control_config_mock as config_mock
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
    "status", "created_at", "due_at", "overdue", "progress",
}
WISH_HEAD = {"trigger_kind", "started_at", "contributors", "completed", "config_gap", "escalated_at"}
PROGRESS = {"required", "decided", "findings_open", "self_blocked", "findings", "deviations", "no_decider"}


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
                self.assertLessEqual(head["progress"]["decided"], head["progress"]["required"])
                if head["status"] == "COMPLETED":
                    self.assertTrue(head["contributors"])
                    self.assertFalse(head["overdue"])
            for entry in data["planned"]:
                self.assertGreater(entry["planned_at"], NOW.date().isoformat())

    def test_visibility_follows_reviewer_and_deputy_role(self):
        academy = mock.list_runs("akademie", NOW)["items"]
        self.assertEqual({head["my_capacity"] for head in academy}, {"REVIEWER", "DEPUTY"},
                         "Pruefer der eigenen Laeufe, Vertretung ueber Fuehrungskraft (3.6)")
        self.assertLess(len(academy), len(mock.list_runs("admin", NOW)["items"]))
        admin = mock.list_runs("admin", NOW)["items"]
        self.assertTrue(any(head["my_capacity"] is None for head in admin), "Einsicht ueber SOFA-PAGE-CTRL")

    def test_self_affected_training_goes_to_deputy(self):
        def current(scenario):
            return [h for h in mock.list_runs(scenario, NOW)["items"]
                    if h["subject"]["name"] == "Skill Beschwerde" and h["created_at"].startswith("2026-10")][0]
        academy, leadership = current("akademie"), current("fuehrung")
        self.assertEqual((academy["progress"]["self_blocked"], academy["progress"]["no_decider"]), (1, 0))
        self.assertEqual(leadership["my_capacity"], "DEPUTY")
        self.assertEqual(leadership["progress"]["required"], academy["progress"]["required"], "Vertretung sieht den ganzen Lauf")
        detail = mock.run_detail("fuehrung", leadership["run_id"], NOW)
        self.assertEqual(detail["deputy_role"]["name"], "Führungskraft")
        self.assertNotIn("alt_reviewer_role", detail)
        self.assertEqual({b["code"] for b in detail["actions"]["complete_blockers"]}, {"items_open"})

    def test_escalation_and_menu_count(self):
        overdue = next(h for h in mock.list_runs("fuehrung", NOW)["items"] if h["overdue"] and h["my_capacity"] == "DEPUTY")
        self.assertTrue(overdue["escalated_at"] > overdue["due_at"])
        fresh = next(h for h in mock.list_runs("fuehrung", NOW)["items"] if not h["overdue"])
        self.assertIsNone(fresh["escalated_at"])
        heads = mock.list_runs("fuehrung", NOW)["items"]
        deputy_open = [h for h in heads if h["my_capacity"] == "DEPUTY" and h["status"] != "COMPLETED"]
        self.assertTrue(any(not h["overdue"] for h in deputy_open))
        reviewer = [h for h in heads if h["my_capacity"] == "REVIEWER" and h["status"] != "COMPLETED"
                    and (h["status"] == "AWAITING_UPLOAD" or h["progress"]["required"] - h["progress"]["decided"]
                         - h["progress"]["self_blocked"] - h["progress"]["no_decider"] > 0)]
        self.assertEqual(mock.action_count("fuehrung", NOW), len(reviewer) + sum(1 for h in deputy_open if h["overdue"]),
                         "Vertretung zaehlt nur Ueberfaelliges (1.7)")

    def test_completed_run_is_sealed(self):
        head = next(h for h in mock.list_runs("admin", NOW)["items"] if h["status"] == "COMPLETED")
        detail = mock.run_detail("admin", head["run_id"], NOW)
        self.assertEqual(len(detail["integrity"]["seal_digest"]), 64)
        self.assertIsNone(detail["integrity"]["verified"], "9.0 B4: nachgerechnet nur in /evidence")
        evidence = mock.evidence("admin", head["run_id"], NOW)
        self.assertTrue(evidence["integrity"]["verified"])
        self.assertEqual(evidence["seal"]["run_id"], head["run_id"])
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
        catalog = mock.run_detail("admin", self.run_id, NOW)["catalog"]
        decidable = [i for i in items if i["decision_required"] or i["finding_code"] in catalog]
        self.assertTrue(all(i["can_decide"] for i in decidable), "E3: nicht gesperrt")
        self.assertFalse(any(i["can_decide"] for i in items if i not in decidable),
                         "9.0 B4: unauffaellig erst nach einer Auffaelligkeit")
        identifiers = [i["item_key"] for i in items]
        self.assertEqual(len(identifiers), len(set(identifiers)))

    def test_pending_revocation_required_only_after_due(self):
        pending = [i for i in self.items() if i["finding_code"] == "REVOCATION_PENDING"]
        self.assertEqual(sorted(i["decision_required"] for i in pending), [False, True])
        frozen_day = mock.run_detail("admin", self.run_id, NOW)["upload"]["uploaded_at"][:10]
        for item in pending:
            self.assertEqual(item["decision_required"], item["payload"]["sofa"]["revocation_due"] < frozen_day,
                             "Stichtag gegen den Upload (9.0 B3)")

    def test_b3_payload_shapes(self):
        """9.0 B3: Konten ohne Kennung, archivierte Kennung ohne Aufgabe, Listenseite mit null-Namen, Beleg."""
        items = self.items()
        unset = {i["finding_code"]: i for i in items if i["item_key"].startswith("account-unset:")}
        self.assertEqual(set(unset), {"MISSING_IN_SYSTEM", "REQUESTED_IN_SOFA"})
        self.assertEqual((unset["MISSING_IN_SYSTEM"]["decision_required"], unset["REQUESTED_IN_SOFA"]["decision_required"]),
                         (True, False))
        self.assertTrue(all(i["payload"]["sofa"]["identifier"] is None and i["payload"]["list"] is None for i in unset.values()))
        archived = next(i for i in items if (i["payload"].get("sofa") or {}).get("archived"))
        self.assertEqual(archived["finding_code"], "REVOKED_IN_SOFA")
        self.assertEqual((archived["payload"]["sofa"]["task"], archived["payload"]["sofa"]["granted_by"]), (None, None))
        self.assertFalse(any(key.startswith("_") for i in items if i["item_kind"] == "ACCOUNT" and i["payload"]["sofa"]
                             for key in i["payload"]["sofa"]), "keine internen Felder")
        scanner = next(i for i in items if (i["payload"].get("list") or {}).get("identifier") == "svc-scanner")
        self.assertIsNone(scanner["payload"]["list"]["first_name"], "fehlender Name ist null")

        detail = mock.run_detail("admin", self.run_id, NOW)
        upload, evidence = detail["upload"], detail["evidence"]
        self.assertEqual(set(upload["uploaded_by"]), {"id", "name"})
        listed = [i for i in items if i["item_kind"] == "ACCOUNT" and i["payload"]["list"]]
        self.assertEqual(upload["rows"], len(listed))
        self.assertEqual(upload["matched"], upload["rows"] - sum(1 for i in listed if i["finding_code"] == "NOT_IN_SOFA"))
        self.assertEqual((evidence["rows"], evidence["matched"], evidence["list_date"]),
                         (upload["rows"], upload["matched"], upload["list_date"]))
        self.assertEqual(evidence["findings"], detail["counts_by_finding"])
        self.assertIn("UNCOVERED", evidence["findings"], "findings zaehlt alle Codes")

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
        pair = {i["item_id"]: i["match_item_id"] for i in result["items"]}
        self.assertTrue(all("match_item_id" not in i["decision"] for i in result["items"]), "9.0: an der Position")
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
        self.assertEqual(ctx.exception.code, "flag_required", "unauffaellig: erst eine Auffaelligkeit (9.0 B4)")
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

    def test_b4_decision_rules(self):
        """9.0 B4: Regelauswahl, CONFIRMED ohne Massnahme, Pflichtfelder mit field, fester Stand, decision_not_found."""
        def code(item, body):
            with self.assertRaises(mock.MockError) as ctx:
                mock.decide("admin", self.run_id, item["item_id"], body, NOW)
            return ctx.exception.code, ctx.exception.extra.get("field")

        revoked = self.open_item("REVOKED_IN_SOFA")
        confirm = {"decision": "CONFIRMED", "comment": "Im System gesperrt."}
        self.assertEqual(code(revoked, {**confirm, "remedy_action": "DELETE_IN_SYSTEM"}), ("remedy_action_invalid", "remedy_action"))
        self.assertEqual(code(revoked, {**confirm, "remedy_status": "RESOLVED"}), ("remedy_status_invalid", "remedy_status"))
        self.assertEqual(code(revoked, {"decision": "DEVIATION", "comment": "x", "remedy_status": "RESOLVED"}),
                         ("remedy_required", "remedy_action"))
        self.assertEqual(code(revoked, {"decision": "DEVIATION", "comment": "x", "remedy_action": "DELETE_IN_SYSTEM"}),
                         ("remedy_required", "remedy_status"))
        self.assertEqual(code(revoked, {"decision": "DEVIATION", "comment": "x", "remedy_action": "IDENT_SOFA",
                                        "remedy_status": "RESOLVED"}), ("remedy_action_invalid", "remedy_action"))
        self.assertEqual(code(revoked, {**confirm, "comment": "x" * 1001}), ("too_long", "comment"))
        with self.assertRaises(mock.MockError) as ctx:
            mock.undecide("admin", self.run_id, revoked["item_id"], NOW)
        self.assertEqual(ctx.exception.code, "decision_not_found")

        early = next(i for i in self.items() if i["finding_code"] == "REVOCATION_PENDING" and not i["decision_required"])
        self.assertTrue(early["can_decide"], "Befund mit Katalog vor dem Stichtag darf bewertet werden")
        saved = mock.decide("admin", self.run_id, early["item_id"], {"decision": "DEVIATION", "comment": "Löschung erledigt.",
                                                                     "remedy_action": "DELETION_DONE"}, NOW)
        self.assertEqual(saved["items"][0]["decision"]["remedy_status"], "RESOLVED", "fester Stand wird gesetzt")
        requested = next(i for i in self.items() if i["finding_code"] == "REQUESTED_IN_SOFA")
        self.assertFalse(requested["can_decide"])
        self.assertEqual(code(requested, confirm)[0], "not_required")

    def test_b4_bulk_reports_unknown_ids(self):
        revoked = [i for i in self.items() if i["finding_code"] == "REVOKED_IN_SOFA" and not i["decision"]]
        body = {"decision": "CONFIRMED", "comment": "Im System gesperrt.", "item_ids": [revoked[0]["item_id"], 999999]}
        result = mock.decide_bulk("admin", self.run_id, body, NOW)
        self.assertEqual([(r["item_id"], r["ok"], r["code"]) for r in result["results"]],
                         [(revoked[0]["item_id"], True, None), (999999, False, "item_not_found")])

    def test_mail_errors(self):
        self.assertFalse(hasattr(mock, "person_mail"), "Person anschreiben entfaellt in v1 (K4)")
        with patch.object(mock, "NO_MAILBOX", {9009}), self.assertRaises(mock.MockError) as ctx:
            mock.assist("admin", self.run_id, {"user_id": 9009}, NOW)
        self.assertEqual((ctx.exception.status, ctx.exception.code), (422, "recipient_no_mailbox"))
        with patch.object(mock, "MAILS_ENABLED", False), self.assertRaises(mock.MockError) as ctx:
            mock.assist("admin", self.run_id, {"user_id": 9009}, NOW)
        self.assertEqual((ctx.exception.status, ctx.exception.code), (503, "mail_disabled"))
        deputy = mock.assist("admin", self.run_id, {"user_id": 9003}, NOW)
        self.assertEqual(deputy["to"], "Petra Lindner", "Vertretung gehoert zum Kreis (3.6)")

    def test_task_reminder_note_fits_task_log(self):
        item = next(i for i in self.items() if ((i["payload"].get("sofa") or {}).get("task") or {}).get("status") not in (None, "COMPLETED"))
        result = mock.task_reminder("admin", self.run_id, item["item_id"], {"message": "Bitte bis Freitag."}, NOW)
        self.assertTrue(result["note"].startswith("Erinnerung aus Kontrolle ") and result["note"].endswith("Bitte bis Freitag."))
        with self.assertRaises(mock.MockError) as ctx:
            mock.task_reminder("admin", self.run_id, item["item_id"], {"message": "x" * 250}, NOW)
        self.assertEqual(ctx.exception.code, "too_long")
        self.assertEqual(ctx.exception.extra["limit"], 255 - len(result["note"]) + len("Bitte bis Freitag."),
                         "limit = Zeichen fuer den eigenen Text (P5)")
        self.assertEqual(ctx.exception.extra["field"], "message")
        self.assertTrue(result["recipients"] and all(set(r) == {"id", "name"} for r in result["recipients"]))

    def test_b5_contact_rules(self):
        """9.0 B5: Pruefreihenfolge der Mitwirkung, Aufgabenwahl der Erinnerung, mail_disabled nach der Pruefung."""
        def code(action, *args):
            with self.assertRaises(mock.MockError) as ctx:
                action("admin", self.run_id, *args, NOW)
            return ctx.exception.code

        other = next(user for user in mock._deciders(mock._locate("admin", self.run_id, NOW)[0]) if user != 9006)
        self.assertEqual(code(mock.assist, {"user_id": 9006, "item_id": 999999, "message": "x"}), "item_not_found",
                         "item_not_found vor recipient_invalid")
        self.assertEqual(code(mock.assist, {"user_id": 9006, "message": "x" * 1001}), "too_long")
        self.assertEqual(code(mock.assist, {"user_id": 9006}), "recipient_invalid", "nicht an sich selbst")
        with patch.object(mock, "MAILS_ENABLED", False):
            self.assertEqual(code(mock.assist, {"user_id": 9006}), "recipient_invalid", "Pruefung vor mail_disabled")
            self.assertEqual(code(mock.assist, {"user_id": other}), "mail_disabled")
        whole = mock.assist("admin", self.run_id, {"user_id": other}, NOW)
        self.assertEqual((whole["items"], whole["to"]), ([], mock.PERSONS[other]), "ohne item_id keine Position")

        item = next(i for i in self.items() if ((i["payload"].get("sofa") or {}).get("task") or {}).get("status") in ("OPEN", "IN_PROGRESS"))
        task_id = item["payload"]["sofa"]["task"]["id"]
        self.assertEqual(code(mock.task_reminder, item["item_id"], {"task_id": 1}), "task_not_found")
        done = next(i for i in self.items() if ((i["payload"].get("sofa") or {}).get("granted_by") or {}).get("status") == "COMPLETED")
        self.assertEqual(code(mock.task_reminder, done["item_id"], {"task_id": done["payload"]["sofa"]["granted_by"]["id"]}),
                         "task_not_open")
        self.assertEqual(mock.task_reminder("admin", self.run_id, item["item_id"], {"task_id": task_id}, NOW)["task_id"], task_id)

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
            mock.decide_bulk("fuehrung", self.run_id, {**body, "item_ids": [clean["item_id"], late[0]["item_id"]]}, NOW)
        self.assertEqual(error.exception.code, "mixed_findings", "kein Befund zaehlt als eigener Wert (K6)")
        alone = mock.decide_bulk("fuehrung", self.run_id, {**body, "item_ids": [clean["item_id"]]}, NOW)
        self.assertEqual(alone["results"][0]["code"], "flag_required", "vorgepruefte Positionen sind keine Pflicht")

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
        self.assertEqual(sum(1 for row in rows if ";CONFIRMED_BY_COMPLETION;" in row), clean)
        self.assertTrue(all("Petra Lindner" in row for row in rows if ";CONFIRMED_BY_COMPLETION;" in row))
        self.assertIn("Einordnung", rows[0], "Prozesskontrolle: Einordnung statt Massnahme")
        evidence = mock.evidence("fuehrung", self.run_id, NOW)
        self.assertEqual(sum(1 for i in evidence["items"] if i["confirmed_by_completion"]), clean)
        self.assertEqual(sum(1 for i in evidence["seal"]["items"] if i["confirmed_by_completion"]), clean)

    def test_reminder_reaches_open_task(self):
        overdue = next(i for i in self.open_items("OPEN_OVERDUE")
                       if any(t["status"] == "OPEN" for t in i["payload"]["tasks"]))
        task = next(t for t in overdue["payload"]["tasks"] if t["status"] == "OPEN")
        reminder = mock.task_reminder("fuehrung", self.run_id, overdue["item_id"], {"task_id": task["id"]}, NOW)
        self.assertEqual((reminder["task_id"], reminder["target"]), (task["id"], "backlog"))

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
        result = mock.decide_bulk("admin", self.run_id, {"decision": "CONFIRMED", "comment": "x", "item_ids": [item["item_id"]]}, NOW)
        self.assertEqual(result["results"][0]["code"], "not_reviewer", "9.0 B4: je Position im Ergebnis")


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
        self.assertEqual([c["action"] for c in content["changes"]], ["REMOVED", "ADDED", "REQUIREMENT_CHANGED"])
        changed = content["changes"][2]
        self.assertEqual((changed["old_requirement"], changed["requirement"]), ("REQUIRED", "DEFERRED"), "9.0")
        self.assertNotIn("requirement", changed["resource"], "wie die echte Antwort")
        self.assertTrue({r["type"] for r in content["package"]} <= {"ACC", "GRP", "LIC", "MISC", "QUEUE"})
        self.assertEqual(content["role"]["type"], "SKILL")
        self.assertTrue({r["provisioning"] for r in content["package"]} <= {"BOT", "INTERNAL", "EXTERNAL", "EVENT"})
        self.assertTrue(all(d["resource"]["id"] != changed["resource"]["id"] for d in content["drift_summary"]),
                        "Bereitstellung geaendert ist keine Drift")
        detail = mock.run_detail("akademie", self.skill, NOW)
        self.assertEqual(detail["progress"]["required"], sum(1 for i in items if i["decision_required"]))
        self.assertEqual(detail["progress"]["decided"], sum(1 for i in items if i["decision_required"] and i["decision"]))
        self.assertEqual(detail["evidence"]["processes"], kinds.count("PROCESS"))
        self.assertEqual(detail["evidence"]["removed"], 2)

    def test_package_drift_at_freeze(self):
        items = self.items()
        content = next(i for i in items if i["item_kind"] == "CONTENT")["payload"]
        drift = {i["payload"]["person"]["name"]: i for i in items if i["item_kind"] == "ASSIGNMENT" and i["payload"]["package_drift"]}
        states = sorted((e["action"], e["state"]) for i in drift.values() for e in i["payload"]["package_drift"])
        self.assertEqual(states, [("GRANT", "MISSING"), ("GRANT", "MISSING"), ("GRANT", "SKIPPED"), ("REVOKE", "MISSING")])
        for item in drift.values():
            entry = item["payload"]["package_drift"][0]
            if entry["state"] == "MISSING":
                self.assertEqual((item["finding_code"], entry["task"]), ("PACKAGE_NOT_APPLIED", None), "fehlt = Befund")
            else:
                self.assertEqual((item["finding_code"], entry["skip_reason"]), (None, "in_process"), "uebersprungen = Hinweis")
                self.assertEqual(entry["task"]["status"], "IN_PROGRESS")
        overdue = next(i for i in items if i["finding_code"] == "REVOCATION_OVERDUE")
        self.assertEqual(overdue["payload"]["package_drift"], [], "ganz uebersprungene Personen ohne Drift (K1)")
        self.assertEqual(sorted((line["action"], line["missing"], line["skipped"]) for line in content["drift_summary"]),
                         [("GRANT", 2, 1), ("REVOKE", 1, 0)])
        self.assertTrue(all("reevaluation" not in change for change in content["changes"]))
        ids = [i["item_id"] for i in items if i["finding_code"] == "PACKAGE_NOT_APPLIED"]
        saved = mock.decide_bulk("akademie", self.skill, {**self.body("REEVALUATE"), "item_ids": ids}, NOW)
        self.assertTrue(all(entry["ok"] for entry in saved["results"]), "gemeinsam bewerten")
        with self.assertRaises(mock.MockError) as error:
            mock.decide("akademie", self.skill, ids[0], self.body("APPLIED_SINCE", "INITIATED"), NOW)
        self.assertEqual(error.exception.code, "remedy_status_invalid")

    def test_catalog_comes_with_the_run(self):
        catalog = mock.run_detail("akademie", self.skill, NOW)["catalog"]
        self.assertEqual(catalog["REVOCATION_OVERDUE"]["actions"][0], {"code": "DONE_SINCE", "status": "RESOLVED"})
        self.assertEqual(catalog["REVOCATION_OVERDUE"]["actions"][-1], {"code": "OTHER", "status": None})
        self.assertTrue(catalog["SELF_INITIATED"]["confirm"])
        self.assertEqual([a["code"] for a in catalog["FLAG_CONTENT"]["actions"]], ["PACKAGE_CHANGE", "OTHER"])
        primary = _system_run("fuehrung", "Verwaltungsleitung", "OPEN")["run_id"]
        self.assertEqual([a["code"] for a in mock.run_detail("fuehrung", primary, NOW)["catalog"]["FLAG"]["actions"]],
                         ["ROLE_CHANGE", "OFFBOARDING", "OTHER"], "Hauptrollen-Regel schon aufgeloest")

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

    def test_self_affected_goes_to_deputy(self):
        own = next(i for i in self.items() if i["self_affected"] and i["decision_required"])
        self.assertFalse(own["can_decide"])
        with self.assertRaises(mock.MockError) as error:
            mock.decide("akademie", self.skill, own["item_id"], {"decision": "CONFIRMED"}, NOW)
        self.assertEqual(error.exception.code, "self_affected")
        deputy_items = self.items("fuehrung")
        decidable = [i for i in deputy_items if i["decision_required"] and not i["self_affected"]]
        self.assertTrue(all(i["can_decide"] for i in decidable), "Vertretung mit allen Rechten (3.6)")
        saved = mock.decide("fuehrung", self.skill, own["item_id"], {"decision": "CONFIRMED"}, NOW)
        self.assertEqual(saved["items"][0]["decision"]["by"]["name"], "Petra Lindner")
        academy = mock.run_detail("akademie", self.skill, NOW)["progress"]
        self.assertEqual((academy["self_blocked"], academy["no_decider"]), (0, 0))

    def test_no_decider_without_cascade(self):
        holders = {**mock.HOLDERS, 3: ()}  # Vertretung ohne Inhaber: niemand entscheidet die eigene Schulung
        with patch.object(mock, "HOLDERS", holders):
            detail = mock.run_detail("akademie", self.skill, NOW)
        self.assertEqual(detail["progress"]["no_decider"], 1)
        self.assertIn({"code": "no_decider", "count": 1}, detail["actions"]["complete_blockers"])
        self.assertEqual(detail["config_gap"], {"code": "no_decider"})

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

    def test_confirm_selection_via_bulk(self):
        items = self.items()
        clean = [i["item_id"] for i in items if i["can_decide"] and not i["finding_code"] and not i["decision"]
                 and i["item_kind"] == "ASSIGNMENT"][:3]
        finding = next(i["item_id"] for i in items if i["finding_code"] and not i["decision"])
        own = next(i["item_id"] for i in items if i["self_affected"] and i["decision_required"])
        info = next(i["item_id"] for i in items if i["item_kind"] == "ASSIGNMENT" and not i["decision_required"] and not i["finding_code"])
        result = mock.decide_bulk("akademie", self.skill, {"decision": "CONFIRMED", "item_ids": clean + [own, info]}, NOW)
        codes = {entry["item_id"]: entry.get("code") for entry in result["results"]}
        self.assertTrue(all(codes[item_id] is None for item_id in clean))
        self.assertEqual((codes[own], codes[info]), ("self_affected", "not_required"))
        self.assertTrue(all(i["decision"]["by"]["name"] == "Sabine Roth" and i["decision"]["value"] == "CONFIRMED"
                            for i in result["items"]), "je Position mit Bearbeiter")
        with self.assertRaises(mock.MockError) as error:
            mock.decide_bulk("akademie", self.skill, {"decision": "CONFIRMED", "item_ids": clean[:1] + [finding]}, NOW)
        self.assertEqual(error.exception.code, "mixed_findings", "kein Befund und Befund nicht gemischt (K6)")
        flagged = next(i["item_id"] for i in self.items() if i["can_decide"] and not i["finding_code"] and not i["decision"]
                       and i["item_kind"] == "ASSIGNMENT")
        mock.flag("akademie", self.skill, flagged, {"note": "Wechsel geplant"}, NOW)
        result = mock.decide_bulk("akademie", self.skill, {"decision": "CONFIRMED", "item_ids": [flagged]}, NOW)
        self.assertEqual(result["results"][0]["code"], "confirm_not_allowed")

    def test_catalog_and_flags(self):
        items = self.items()
        by_code = {i["finding_code"]: i for i in items if i["finding_code"] and not i["decision"]}
        overdue = by_code["REVOCATION_OVERDUE"]
        self.assertEqual(overdue["payload"]["task"]["current"]["status"], "COMPLETED", "Stand heute fuer den Vorschlag")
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
        self.assertEqual(blockers, [{"code": "items_open", "count": 1}], "die eigene Schulung fehlt noch")
        own = next(i for i in self.items("fuehrung") if i["can_decide"] and not i["decision"])
        mock.decide("fuehrung", self.skill, own["item_id"], {"decision": "CONFIRMED"}, NOW)
        done = mock.complete("fuehrung", self.skill, None, NOW)
        self.assertEqual(done["completed"]["by"]["name"], "Petra Lindner", "Vertretung darf abschliessen (3.6)")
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
        rows, _, _ = items_mock.parse_upload("l.csv", "Kennung;Name\nk1;Keller Anna\n".encode())
        self.assertEqual((rows[0]["first_name"], rows[0]["last_name"], rows[0]["name"]), (None, None, "Keller Anna"))
        self.assertEqual(items_mock.name_match(rows[0], {"first_name": "Anna", "last_name": "Keller", "name": "Anna Keller"}),
                         "EQUAL", "Spalte Name: Wortmengen")
        self.assertEqual(items_mock.parse_upload("l.csv", "Kennung;Name\n\n".encode())[1], [{"line": None, "message": "Die Datei ist leer."}])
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
        self.assertEqual(set(replaced["run"]["upload"]["replaced"][0]["by"]), {"id", "name"})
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
        self.assertEqual((head["status"], head["started_at"]), ("OPEN", None))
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

    def test_upload_replace_is_a_form_field(self):
        """9.0 B3: `replace` kommt als Formularfeld, nicht als Query."""
        head = _system_run("admin", "Verzeichnisdienst", "AWAITING_UPLOAD")
        base = f"/api/controls-mock/runs/{head['run_id']}"
        params = {"scenario": "admin"}
        sample = self.client.get(f"{base}/sample", params={**params, "variant": "valid"}).content
        post = lambda **data: self.client.post(f"{base}/upload", params=params, files={"file": ("l.csv", sample)},  # noqa: E731
                                              data={"list_date": "2026-11-01", **data})
        self.assertEqual(post().status_code, 200)
        item = next(i for i in self.client.get(f"{base}/items", params=params).json()["items"] if i["decision_required"])
        self.client.put(f"{base}/items/{item['item_id']}/decision", params=params,
                        json={"decision": "DEVIATION", "comment": "x", "remedy_status": "INITIATED", "remedy_action": "OTHER"})
        self.assertEqual(post().json()["detail"]["code"], "decisions_exist")
        self.assertEqual(post(replace="true").status_code, 200)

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


    def test_config_routes(self):
        config_mock.reset()
        self.addCleanup(config_mock.reset)
        self.assertEqual(self.client.get("/api/controls-mock/config", params={"scenario": "fuehrung"}).status_code, 403)
        bad = self.client.put("/api/controls-mock/config", params={"scenario": "admin"},
                              json={"entries": [{"subject_key": "role:14", "control_interval": "WEEKLY"}]})
        self.assertEqual((bad.status_code, bad.json()["detail"]["errors"][0]["field"]), (422, "control_interval"))
        monthly = self.client.put("/api/controls-mock/config", params={"scenario": "admin"},
                                  json={"entries": [{"subject_key": "system:101", "control_interval": "MONTHLY"}]}).json()
        system = next(row for row in monthly["systems"] if row["id"] == 101)
        self.assertEqual((system["control_interval"], system["next_run"][8:]), ("MONTHLY", "01"), "Monat ist ein Turnus")
        saved = self.client.put("/api/controls-mock/config", params={"scenario": "admin"},
                                json={"entries": [{"subject_key": "role:14", "control_interval": "NONE"}]})
        self.assertEqual(saved.status_code, 200)
        logs = self.client.get("/api/controls-mock/config/logs", params={"scenario": "admin"}).json()
        self.assertEqual(logs["items"][0]["new_value"], "NONE")

    def test_role_window_routes(self):
        head = _system_run("akademie", "Skill Beschwerde", "OPEN")
        base = f"/api/controls-mock/runs/{head['run_id']}"
        params = {"scenario": "akademie"}
        items = self.client.get(f"{base}/items", params=params).json()["items"]
        clean = [i["item_id"] for i in items if i["can_decide"] and not i["finding_code"] and not i["decision"]]
        saved = self.client.post(f"{base}/decisions/bulk", params=params, json={"item_ids": clean, "decision": "CONFIRMED"})
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(saved.json()["run"]["progress"]["decided"], head["progress"]["decided"] + len(clean))
        self.assertEqual(self.client.post(f"{base}/decisions/bulk-confirm", params=params, json={}).status_code, 404)
        self.assertEqual(set(self.client.get(f"{base}/items", params=params).json()), {"items"}, "K7")
        own = next(i for i in items if i["self_affected"] and i["decision_required"])
        denied = self.client.put(f"{base}/items/{own['item_id']}/decision", params=params, json={"decision": "CONFIRMED"})
        self.assertEqual((denied.status_code, denied.json()["detail"]["code"]), (403, "self_affected"))


class ControlConfigMockTests(unittest.TestCase):
    def setUp(self):
        config_mock.reset()
        self.addCleanup(config_mock.reset)

    def row(self, data, key):
        rows = data["roles"] + data["systems"] + [data["process"]]
        return next(row for row in rows if row["subject_key"] == key)

    def test_only_with_overview_right(self):
        with self.assertRaises(mock.MockError) as denied:
            config_mock.get_config("akademie")
        self.assertEqual(denied.exception.status, 403)
        self.assertIn("roles", config_mock.get_config("admin"))

    def test_rows_show_deputy_gaps_and_inactive(self):
        data = config_mock.get_config("admin")
        skill = self.row(data, "role:14")
        # Vertretung = Prüferrolle der Prüferrolle (finales Konzept 1.5): Akademieleitung → Führungskraft.
        self.assertEqual((skill["control_role"]["name"], skill["deputy_role"]["name"]), ("Akademieleitung", "Führungskraft"))
        self.assertEqual((skill["type"], skill["gaps"]), ("SKILL", []))
        self.assertTrue(skill["next_run"])
        self.assertEqual(self.row(data, "role:1")["gaps"], ["control_role_without_holders"])  # Betriebsrat ohne Inhaber
        self.assertEqual(self.row(data, "role:33")["gaps"], ["no_control_role", "no_interval"])
        extern = self.row(data, "role:34")
        self.assertEqual((extern["control_interval"], extern["gaps"], extern["next_run"]), ("NONE", [], None))
        self.assertEqual(self.row(data, "system:106")["gaps"], ["no_account_resource"])
        self.assertEqual(self.row(data, "system:101")["protection"], "CRITICAL")
        self.assertEqual(data["process"]["control_interval"], "QUARTERLY")

    def test_put_all_or_nothing_with_log(self):
        with self.assertRaises(mock.MockError) as denied:
            config_mock.put_config("akademie", {"entries": [{"subject_key": "role:14", "control_interval": "ANNUAL"}]})
        self.assertEqual(denied.exception.status, 403)
        with self.assertRaises(mock.MockError) as invalid:
            config_mock.put_config("admin", {"entries": [
                {"subject_key": "role:14", "control_interval": "ANNUAL"},
                {"subject_key": "role:13", "control_role_id": 13},
                {"subject_key": "system:999", "control_interval": "NONE"},
            ]})
        self.assertEqual(invalid.exception.code, "config_invalid")
        self.assertEqual([error["code"] for error in invalid.exception.extra["errors"]],
                         ["self_reference", "subject_not_found"])
        self.assertEqual(self.row(config_mock.get_config("admin"), "role:14")["control_interval"], "QUARTERLY")
        data = config_mock.put_config("admin", {"entries": [
            {"subject_key": "role:33", "control_role_id": 3, "control_interval": "SEMIANNUAL"},
            {"subject_key": "system:107", "control_role_id": 35, "control_interval": "QUARTERLY", "control_list_source": " IT "},
            {"subject_key": "settings", "completion_days": 21},
        ]})
        council = self.row(data, "role:33")
        self.assertEqual((council["control_role"]["name"], council["deputy_role"]["name"], council["gaps"]),
                         ("Führungskraft", "Betriebsrat", []))
        self.assertEqual(self.row(data, "system:107")["control_list_source"], "IT")
        self.assertEqual(data["settings"]["completion_days"], 21)
        logs = config_mock.get_logs("admin")["items"]
        self.assertEqual(len(logs), 6)
        self.assertEqual((logs[0]["subject"], logs[0]["field"], logs[0]["new_value"]), ("Einstellungen", "completion_days", "21"))
        self.assertEqual((logs[0]["old_label"], logs[0]["new_label"]), (None, None), "Labels nur bei control_role_id")
        council_role = next(log for log in logs if log["subject_key"] == "role:33" and log["field"] == "control_role_id")
        self.assertEqual((council_role["old_label"], council_role["new_label"]), (None, "Führungskraft"), "M4")

    def test_matrix_fields_after_review(self):
        """Praezisierungen M1, M3, M6 aus SD-API-Plan 0.5."""
        data = config_mock.get_config("admin")
        lead = self.row(data, "role:3")
        self.assertEqual(lead["assignments"], 0, "M1: Fuehrungskraft nur geerbt, keine direkten Zuweisungen")
        self.assertEqual([person["name"] for person in self.row(data, "role:14")["deputy_role"]["holders"]],
                         ["Martin Krause", "Petra Lindner", "Sabine Roth"], "M3: nach Name")
        self.assertIsNone(self.row(data, "system:107")["protection"], "M6: ohne Einstufung")

    def test_next_run_like_planned(self):
        """M2: naechste Periodengrenze nach heute, nicht vor active_from; null ohne active_from."""
        today = mock.berlin_now().date()
        current = self.row(config_mock.get_config("admin"), "role:14")["next_run"]
        self.assertEqual(current, mock._add_months(mock._quarter_start(today), 3).isoformat())
        later = mock._add_months(mock._quarter_start(today), 9).isoformat()
        data = config_mock.put_config("admin", {"entries": [{"subject_key": "settings", "active_from": later}]})
        self.assertEqual(self.row(data, "role:14")["next_run"], later)
        self.assertEqual(self.row(data, "process")["next_run"], later)
        data = config_mock.put_config("admin", {"entries": [{"subject_key": "settings", "active_from": None}]})
        self.assertEqual({row["next_run"] for row in data["roles"] + data["systems"] + [data["process"]]}, {None})

    def test_b2_contract_details(self):
        """SD-API 9.0 B2: next_run auch ohne Inhaber, null setzt zurueck, Dubletten, Codes, Protokoll-limit."""
        data = config_mock.get_config("admin")
        council = self.row(data, "role:1")  # Pruefer Betriebsrat ohne Inhaber
        self.assertEqual(council["gaps"], ["control_role_without_holders"])
        self.assertTrue(council["next_run"], "der Lauf entsteht trotzdem")
        self.assertEqual([r["name"] for r in data["roles"]], sorted(r["name"] for r in data["roles"]))
        with self.assertRaises(mock.MockError) as invalid:
            config_mock.put_config("admin", {"entries": [{"subject_key": "role:14", "control_interval": "WEEKLY"},
                                                         {"subject_key": "role:14", "control_role_id": 3}]})
        self.assertEqual([e["code"] for e in invalid.exception.extra["errors"]], ["value_invalid", "duplicate_subject"])
        with self.assertRaises(mock.MockError) as empty:
            config_mock.put_config("admin", {"entries": []})
        self.assertEqual((empty.exception.code, empty.exception.extra["errors"][0]["code"]), ("config_invalid", "entries_invalid"))
        reset = config_mock.put_config("admin", {"entries": [{"subject_key": "role:14", "control_interval": None}]})
        self.assertEqual(self.row(reset, "role:14")["gaps"], ["no_interval"])
        self.assertEqual(config_mock.get_logs("admin", limit=1)["total"], 1)

    def test_process_interval_not_allowed(self):
        """M5: Turnus der Prozesskontrolle ist fest, PUT mit control_interval wird abgelehnt."""
        with self.assertRaises(mock.MockError) as invalid:
            config_mock.put_config("admin", {"entries": [{"subject_key": "process", "control_role_id": 3,
                                                          "control_interval": "ANNUAL"}]})
        self.assertEqual(invalid.exception.code, "config_invalid")
        self.assertEqual([(e["field"], e["code"]) for e in invalid.exception.extra["errors"]],
                         [("control_interval", "field_not_allowed")])
        self.assertEqual(self.row(config_mock.get_config("admin"), "process")["control_role"]["id"],
                         mock.PROCESS_CONTROL_ROLE, "alles oder nichts")


class ControlsPageTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        sign_in(self, self.client)

    def test_page_only_as_mock_in_development(self):
        with patch.dict(os.environ, {"APP_ENV": "production"}):
            response = self.client.get("/iks", params={"mock": "admin"}, follow_redirects=False)
        self.assertEqual((response.status_code, response.headers["location"]), (307, "/reports/iks"),
                         "ohne Mock bleibt /iks beim IKS-Werkzeug, bis es abgeloest ist")
        with patch.dict(os.environ, {"APP_ENV": "development"}):
            html = self.client.get("/iks", params={"mock": "admin"}).text
        page = json.loads(html.split('id="controls-page-data">', 1)[1].split("</script>", 1)[0])
        self.assertEqual(page["mock"], "admin")
        self.assertTrue(page["can_admin"])
        self.assertNotIn('data-nav-target="controls"', html, "kein eigener Punkt in der Hauptleiste")
        admin = html.split('id="admin-subnav"', 1)[1].split("</div>", 1)[0]
        self.assertIn('href="/iks?mock=admin" role="menuitem" class="subnav-item" data-nav-target="iks"', admin,
                      "erreichbar unter Admin > Kontrollsystem")

    def test_reviewer_without_admin_pages_sees_admin_menu(self):
        """Pruefer ohne Admin-Seiten erreichen die Kontrollen ueber Admin > Kontrollsystem, mit Zaehler."""
        client = TestClient(app)
        sign_in(self, client)
        with patch.dict(os.environ, {"APP_ENV": "development"}):
            html = client.get("/iks", params={"mock": "akademie"}).text
        self.assertIn('id="nav-admin"', html)
        count = mock.action_count("akademie")
        self.assertGreater(count, 0)
        self.assertIn(f'<span class="nav-badge" data-controls-count-badge data-mock>{count}</span>', html)

    def test_control_window_only_as_mock(self):
        with patch.dict(os.environ, {"APP_ENV": "production"}):
            response = self.client.get("/iks/4116", params={"mock": "admin"}, follow_redirects=False)
        self.assertEqual(response.status_code, 307)
        with patch.dict(os.environ, {"APP_ENV": "development"}):
            html = self.client.get("/iks/4116", params={"mock": "admin"}).text
        page = json.loads(html.split('id="control-run-data">', 1)[1].split("</script>", 1)[0])
        self.assertEqual((page["run_id"], page["me"]["name"], page["can_edit_accounts"]), (4116, "Kai Seidel", True))

    def test_control_window_builds_deep_links(self):
        """8.8: Schnellzugriff und Aufgaben-Link ueber SofaContract, das Fenster laedt es vor dem Geruest."""
        with patch.dict(os.environ, {"APP_ENV": "development"}):
            html = self.client.get("/iks/4116", params={"mock": "admin"}).text
        self.assertLess(html.index("/static/js/sofa_contract.js"), html.index("/static/js/control_run.js"))
        script = (Path(__file__).parents[1] / "app/static/js/control_run.js").read_text(encoding="utf-8")
        self.assertIn("Contract.userLink(", script)
        self.assertIn("Contract.taskLink(", script)

    def test_config_page_only_with_overview_right(self):
        with patch.dict(os.environ, {"APP_ENV": "production"}):
            response = self.client.get("/iks/config", params={"mock": "admin"}, follow_redirects=False)
        self.assertEqual(response.status_code, 307)
        with patch.dict(os.environ, {"APP_ENV": "development"}):
            denied = self.client.get("/iks/config", params={"mock": "akademie"}, follow_redirects=False)
            html = self.client.get("/iks/config", params={"mock": "admin"}).text
        self.assertEqual(denied.headers["location"], "/iks?mock=akademie")
        self.assertIn('id="control-config-data"', html)

    def test_no_menu_entry_elsewhere(self):
        html = self.client.get("/").text
        self.assertNotIn('data-nav-target="controls"', html)
        self.assertNotIn("data-controls-count-badge", html)



class ControlsLiveTests(unittest.TestCase):
    """Echte SD-API (Plan 9.0): BFF /api/controls und die Seiten ohne ?mock=, solange controls_live() gilt."""

    def setUp(self):
        self.client = TestClient(app)
        self.env = patch.dict(os.environ, {"APP_ENV": "development"})
        self.env.start()
        self.addCleanup(self.env.stop)

    def sign_in(self, *permissions, reviewer=False):
        me = sign_in(self, self.client, *permissions, user_id=9606)
        me.return_value["permissions"]["control_reviewer"] = reviewer
        return me

    def page_data(self, html, element_id):
        return json.loads(html.split(f'id="{element_id}">', 1)[1].split("</script>", 1)[0])

    def test_overview_for_reviewers_and_overview_right_only(self):
        self.sign_in()
        self.assertEqual(self.client.get("/iks", follow_redirects=False).headers["location"], "/reports/iks")
        self.assertNotIn('data-nav-target="iks"', self.client.get("/").text)
        self.sign_in(reviewer=True)
        html = self.client.get("/iks").text
        self.assertEqual(self.page_data(html, "controls-page-data"),
                         {"mock": None, "can_view_all": False, "can_admin": False})
        admin = html.split('id="admin-subnav"', 1)[1].split("</div>", 1)[0]
        self.assertIn('href="/iks" role="menuitem" class="subnav-item" data-nav-target="iks"', admin)
        self.sign_in("SOFA-PAGE-CTRL", "SOFA-FN-CTRL-ADMIN")
        page = self.page_data(self.client.get("/iks").text, "controls-page-data")
        self.assertEqual((page["can_view_all"], page["can_admin"]), (True, True))
        with patch.dict(os.environ, {"APP_ENV": "production"}):
            self.assertEqual(self.client.get("/iks", follow_redirects=False).headers["location"], "/reports/iks")
            self.assertNotIn('href="/iks" role="menuitem"', self.client.get("/").text)

    def test_counters_come_from_the_poll(self):
        """Sitzungs-Contract 4.2: Zaehler nur aus /sofa/me im Poll; das Badge steht versteckt bereit."""
        self.sign_in(reviewer=True)
        html = self.client.get("/").text
        self.assertIn('<span class="nav-badge" data-controls-count-badge hidden>0</span>', html)

        async def sofa_me(user_id):
            return {"task_count": 3, "control_count": 2}

        with patch("app.routes.session_api.api_client.get_sofa_me", sofa_me):
            data = self.client.get("/api/session/authz").json()
        self.assertEqual((data["authz"]["task_count"], data["authz"]["control_count"], data["refreshed"]), (3, 2, True))

    def test_matrix_only_with_overview_right(self):
        self.sign_in(reviewer=True)
        self.assertEqual(self.client.get("/iks/config", follow_redirects=False).headers["location"], "/iks")
        self.sign_in("SOFA-PAGE-CTRL")
        page = self.page_data(self.client.get("/iks/config").text, "control-config-data")
        self.assertEqual((page["mock"], page["can_view_all"], page["can_admin"]), (None, True, False))

    def test_bff_forwards_the_matrix_routes(self):
        self.sign_in("SOFA-PAGE-CTRL", "SOFA-FN-CTRL-ADMIN")
        calls = []

        async def request(method, path, user_id, *, params=None, payload=None):
            calls.append((method, path, params, payload))
            return {"items": [], "total": 0} if path.endswith("logs") else {"roles": []}

        with patch("app.routes.controls.api_client.controls_request", request):
            self.client.get("/api/controls/config")
            self.client.put("/api/controls/config", json={"entries": [{"subject_key": "process", "control_role_id": 3}]})
            self.client.get("/api/controls/config/logs", params={"limit": "200", "evil": "1"})
        self.assertEqual(calls, [("GET", "/config", None, None),
                                 ("PUT", "/config", None, {"entries": [{"subject_key": "process", "control_role_id": 3}]}),
                                 ("GET", "/config/logs", {"limit": "200"}, None)])

    def test_control_window_takes_the_type_from_the_run(self):
        self.sign_in(reviewer=True)
        calls = []

        async def request(method, path, user_id, **kwargs):
            calls.append((method, path, user_id))
            return {"run_id": 12, "control_type": "PROCESS"}

        with patch("app.routes.pages.api_client.controls_request", request):
            html = self.client.get("/iks/12").text
        page = self.page_data(html, "control-run-data")
        self.assertEqual((page["run_id"], page["control_type"], page["mock"], page["me"]["id"]), (12, "PROCESS", None, 9606))
        self.assertEqual(calls, [("GET", "/runs/12", 9606)])

    def test_bff_forwards_with_the_session_user_and_passes_errors_through(self):
        self.sign_in(reviewer=True)
        calls = []

        async def request(method, path, user_id, *, params=None, payload=None):
            calls.append((method, path, user_id, params, payload))
            if method == "POST":
                response = httpx.Response(422, json={"detail": {"code": "config_incomplete", "message": "x"}},
                                          request=httpx.Request("POST", "http://api/sofa/controls/runs"))
                raise httpx.HTTPStatusError("422", request=response.request, response=response)
            return {"items": [], "planned": []}

        with patch("app.routes.controls.api_client.controls_request", request):
            listed = self.client.get("/api/controls/runs", params={"from": "2026-01-01", "x": "1"})
            failed = self.client.post("/api/controls/runs", json={"control_type": "ROLE", "subject_id": 3})
        self.assertEqual((listed.status_code, listed.json()), (200, {"items": [], "planned": []}))
        self.assertEqual((failed.status_code, failed.json()["detail"]["code"]), (422, "config_incomplete"))
        self.assertEqual(calls[0], ("GET", "/runs", 9606, {"from": "2026-01-01"}, None), "nur from/to, Akteur aus der Sitzung")
        self.assertEqual(calls[1][4], {"control_type": "ROLE", "subject_id": 3})

    def test_bff_forwards_the_upload_as_multipart(self):
        self.sign_in(reviewer=True)
        calls = []

        async def upload(run_id, user_id, **kwargs):
            calls.append((run_id, user_id, kwargs))
            if kwargs["replace"]:
                return {"rows": 1, "matched": 1, "findings": {}, "warnings": [], "run": {"run_id": run_id}}
            response = httpx.Response(409, json={"detail": {"code": "decisions_exist", "message": "x", "count": 2}},
                                      request=httpx.Request("POST", "http://api/sofa/controls/runs/7/upload"))
            raise httpx.HTTPStatusError("409", request=response.request, response=response)

        with patch("app.routes.controls.api_client.controls_upload", upload):
            refused = self.client.post("/api/controls/runs/7/upload", files={"file": ("Liste ä.csv", b"Kennung\nk1\n", "text/csv")},
                                       data={"list_date": "2026-11-20"})
            done = self.client.post("/api/controls/runs/7/upload", files={"file": ("l.csv", b"Kennung\nk1\n", "text/csv")},
                                    data={"list_date": "2026-11-20", "replace": "true"})
        self.assertEqual((refused.status_code, refused.json()["detail"]["count"]), (409, 2), "Fehler unveraendert")
        self.assertEqual((done.status_code, done.json()["run"]), (200, {"run_id": 7}))
        self.assertEqual(calls[0][:2], (7, 9606))
        self.assertEqual(calls[0][2], {"filename": "Liste ä.csv", "content": b"Kennung\nk1\n", "content_type": "text/csv",
                                       "list_date": "2026-11-20", "replace": False})
        self.assertTrue(calls[1][2]["replace"])

    def test_bff_passes_the_original_list_through(self):
        self.sign_in("SOFA-PAGE-CTRL")
        disposition = "attachment; filename=\"Liste_.csv\"; filename*=UTF-8''Liste%20%C3%A4.csv"

        async def download(path, user_id):
            if path == "/runs/8/upload":
                response = httpx.Response(404, json={"detail": {"code": "upload_not_found", "message": "x"}},
                                          request=httpx.Request("GET", "http://api/sofa/controls" + path))
                raise httpx.HTTPStatusError("404", request=response.request, response=response)
            return httpx.Response(200, content=b"Kennung\nk1\n", headers={"content-type": "text/csv; charset=utf-8",
                                                                          "content-disposition": disposition})

        with patch("app.routes.controls.api_client.controls_download", download):
            got = self.client.get("/api/controls/runs/7/upload")
            missing = self.client.get("/api/controls/runs/8/upload")
        self.assertEqual((got.status_code, got.content, got.headers["content-disposition"]), (200, b"Kennung\nk1\n", disposition))
        self.assertTrue(got.headers["content-type"].startswith("text/csv"))
        self.assertEqual((missing.status_code, missing.json()["detail"]["code"]), (404, "upload_not_found"))

    def test_api_client_sends_replace_as_form_field(self):
        from app.api_client import api_client
        seen = {}

        async def request(method, base_url, path, **kwargs):
            seen.update(method=method, path=path, **kwargs)
            return {}

        with patch.object(api_client, "_request_json", request):
            import asyncio
            asyncio.run(api_client.controls_upload(7, 9606, filename="l.csv", content=b"x", content_type="text/csv",
                                                   list_date="2026-11-20", replace=True))
        self.assertEqual((seen["method"], seen["path"]), ("POST", "/controls/runs/7/upload"))
        self.assertEqual(seen["data"], {"list_date": "2026-11-20", "replace": "true"})
        self.assertEqual(seen["files"], {"file": ("l.csv", b"x", "text/csv")})
        self.assertEqual(seen["headers"], {"X-User-Id": "9606"})

    def test_bff_forwards_the_b4_routes(self):
        self.sign_in(reviewer=True)
        calls = []

        async def request(method, path, user_id, *, params=None, payload=None, timeout=None):
            calls.append((method, path, payload))
            return {"items": [], "run": {}}

        with patch("app.routes.controls.api_client.controls_request", request):
            self.client.put("/api/controls/runs/5/items/9/decision", json={"decision": "CONFIRMED"})
            self.client.delete("/api/controls/runs/5/items/9/decision")
            self.client.post("/api/controls/runs/5/decisions/bulk", json={"item_ids": [9]})
            self.client.put("/api/controls/runs/5/items/9/flag", json={"note": "x"})
            self.client.delete("/api/controls/runs/5/items/9/flag")
            self.client.post("/api/controls/runs/5/complete")
            self.client.get("/api/controls/runs/5/evidence")
            self.client.get("/api/controls/runs/5/items/9/tasks/77/logs")
        self.assertEqual(calls, [
            ("PUT", "/runs/5/items/9/decision", {"decision": "CONFIRMED"}), ("DELETE", "/runs/5/items/9/decision", None),
            ("POST", "/runs/5/decisions/bulk", {"item_ids": [9]}), ("PUT", "/runs/5/items/9/flag", {"note": "x"}),
            ("DELETE", "/runs/5/items/9/flag", None), ("POST", "/runs/5/complete", {}), ("GET", "/runs/5/evidence", None),
            ("GET", "/runs/5/items/9/tasks/77/logs", None)])

    def test_bff_builds_the_evidence_archive(self):
        self.sign_in("SOFA-PAGE-CTRL")
        mock._STATE.clear()
        self.addCleanup(mock._STATE.clear)
        heads = [h for h in mock.list_runs("admin", NOW)["items"] if h["control_type"] == "SYSTEM"]
        done = next(h for h in heads if h["status"] == "COMPLETED")
        running = next(h for h in heads if h["status"] == "OPEN")
        evidence = {run_id: mock.evidence("admin", run_id, NOW) for run_id in (done["run_id"], running["run_id"])}
        downloads = []

        async def request(method, path, user_id, **kwargs):
            return evidence[int(path.split("/")[2])]

        async def download(path, user_id):
            downloads.append(path)
            return httpx.Response(200, content=b"Kennung\nk1\n")

        with patch("app.routes.controls.api_client.controls_request", request), \
                patch("app.routes.controls.api_client.controls_download", download):
            refused = self.client.get(f"/api/controls/runs/{running['run_id']}/evidence.zip")
            got = self.client.get(f"/api/controls/runs/{done['run_id']}/evidence.zip")
        self.assertEqual((refused.status_code, refused.json()["detail"]["code"]), (409, "run_not_completed"))
        self.assertEqual(got.status_code, 200)
        self.assertIn("_nachweis.zip", got.headers["content-disposition"])
        self.assertEqual(downloads, [f"/runs/{done['run_id']}/upload"])
        with zipfile.ZipFile(io.BytesIO(got.content)) as archive:
            names = set(archive.namelist())
            self.assertTrue({"nachweis.json", "positionen.csv", "siegel.txt"} <= names)
            self.assertEqual(archive.read(next(n for n in names if n.startswith("liste/"))), b"Kennung\nk1\n")
            header = archive.read("positionen.csv").decode("utf-8-sig").splitlines()[0]
            self.assertIn("Stand", header)
            self.assertIn("bestätigt", archive.read("siegel.txt").decode())

    def test_archive_page_needs_the_overview_right_and_live(self):
        self.sign_in(reviewer=True)
        self.assertEqual(self.client.get("/iks/archiv", follow_redirects=False).headers["location"], "/iks")
        self.sign_in("SOFA-PAGE-CTRL")
        self.assertIn('id="control-archive-page"', self.client.get("/iks/archiv").text)
        with patch.dict(os.environ, {"APP_ENV": "production"}):
            self.assertEqual(self.client.get("/iks/archiv", follow_redirects=False).headers["location"], "/")
        self.assertIn('id="ctl-archive"', self.client.get("/iks").text)

    def test_bff_forwards_the_archive(self):
        self.sign_in("SOFA-PAGE-CTRL")
        calls = []

        async def listing(user_id, *, offset=0, limit=200):
            calls.append((user_id, offset, limit))
            return {"total": 1, "items": [{"report_id": "r1", "report_type": "process"}]}

        async def export(user_id, report_id, export_format):
            calls.append((user_id, report_id, export_format))
            if report_id == "gone":
                response = httpx.Response(404, json={"detail": "Bericht nicht gefunden."},
                                          request=httpx.Request("GET", "http://api/sofa/iks/reports/gone"))
                raise httpx.HTTPStatusError("404", request=response.request, response=response)
            return httpx.Response(200, content=b"<html></html>", headers={
                "content-type": "text/html; charset=utf-8", "content-disposition": 'inline; filename="r1.html"'})

        with patch("app.routes.controls.api_client.list_iks_reports", listing), \
                patch("app.routes.controls.api_client.download_iks_report_export", export):
            listed = self.client.get("/api/controls/archive", params={"offset": "-3", "limit": "999"})
            html = self.client.get("/api/controls/archive/r1/exports/HTML")
            missing = self.client.get("/api/controls/archive/gone/exports/csv")
            bad = self.client.get("/api/controls/archive/r1/exports/pdf")
        self.assertEqual(listed.json()["total"], 1)
        self.assertEqual(calls[0], (9606, 0, 200), "offset und limit begrenzt")
        self.assertEqual((html.status_code, html.content, html.headers["content-disposition"]),
                         (200, b"<html></html>", 'inline; filename="r1.html"'))
        self.assertEqual(calls[1], (9606, "r1", "html"))
        self.assertEqual(missing.status_code, 404)
        self.assertEqual(bad.status_code, 404)
        self.assertEqual(len(calls), 3, "unbekanntes Format geht nicht an die SD-API")

    def test_detail_pages_show_control_facts_only_when_live(self):
        self.sign_in("SOFA-PAGE-SYS", "SOFA-PAGE-ROLE")
        for url, marker in (("/systems/5", 'id="system-page"'), ("/roles/7", 'id="role-page"')):
            tag = self.client.get(url).text.split(marker, 1)[1].split(">", 1)[0]
            self.assertIn('data-controls-live="1"', tag, url)
            with patch.dict(os.environ, {"APP_ENV": "production"}):
                tag = self.client.get(url).text.split(marker, 1)[1].split(">", 1)[0]
            self.assertIn('data-controls-live=""', tag, url)

    def test_bff_forwards_the_b5_routes(self):
        self.sign_in(reviewer=True)
        calls = []

        async def request(method, path, user_id, *, params=None, payload=None, timeout=None):
            calls.append((method, path, payload))
            response = httpx.Response(503, json={"detail": {"code": "mail_disabled", "message": "x"}},
                                      request=httpx.Request(method, "http://api/sofa/controls" + path))
            raise httpx.HTTPStatusError("503", request=response.request, response=response)

        with patch("app.routes.controls.api_client.controls_request", request):
            assist = self.client.post("/api/controls/runs/5/assist", json={"user_id": 9602, "item_id": None, "message": ""})
            reminder = self.client.post("/api/controls/runs/5/items/9/task-reminder")
        self.assertEqual((assist.status_code, assist.json()["detail"]["code"]), (503, "mail_disabled"))
        self.assertEqual(reminder.status_code, 503)
        self.assertEqual(calls, [("POST", "/runs/5/assist", {"user_id": 9602, "item_id": None, "message": ""}),
                                 ("POST", "/runs/5/items/9/task-reminder", {})])


if __name__ == "__main__":
    unittest.main()
