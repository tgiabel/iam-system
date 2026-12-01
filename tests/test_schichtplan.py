import asyncio
import os
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx

from app.api_client import APIClient, REPORTING_BASE_URL
from app.authz import AuthorizationContext
from app.routes import schichtplan as report

URL = "/api/reporting/schichtplan"


def authz(*permissions, user_id=42):
    return AuthorizationContext(
        user_id=user_id,
        pnr="00042",
        primary_role_name="Akademie",
        permissions=frozenset(permissions),
        accessible_backlogs=frozenset(),
        has_all_backlog_access=False,
        raw_user={"user_id": user_id},
    )


class ClientTests(unittest.TestCase):
    def test_client_uses_session_only_and_reporting_base(self):
        client = APIClient()
        calls = []

        async def request(*args, **kwargs):
            calls.append((args, kwargs))
            return "ok"

        client._request = request
        params = [("person", "pnr:00123"), ("person", "wfm:42")]
        self.assertEqual(asyncio.run(client.schichtplan_request(params=params)), "ok")
        self.assertEqual(calls[0][0], ("GET", REPORTING_BASE_URL, "/schichtplan"))
        self.assertEqual(calls[0][1]["params"], params)
        self.assertNotIn("headers", calls[0][1])


class ProxyTests(unittest.TestCase):
    def setUp(self):
        from fastapi.testclient import TestClient
        from app.main import app
        from app.authz import build_authorization_context

        self.context = authz(report.REPORT)
        app.dependency_overrides[build_authorization_context] = lambda: self.context
        self.addCleanup(app.dependency_overrides.clear)
        self.client = TestClient(app)
        self.calls = []
        self.backend_response = httpx.Response(200, json={"persons": []})

    def backend(self):
        async def request(**kwargs):
            self.calls.append(kwargs)
            response = self.backend_response
            if response.status_code >= 400:
                response.request = httpx.Request("GET", "http://sd-api/reporting/schichtplan")
                raise httpx.HTTPStatusError("Fehler", request=response.request, response=response)
            return response

        return patch.object(report.api_client, "schichtplan_request", request)

    def test_requires_report_permission_or_wildcard(self):
        with self.backend():
            for permissions in (("SOFA-RPRT-LL",), ("SOFA-FN-ALL",), ()):
                self.context = authz(*permissions)
                response = self.client.get(URL)
                self.assertEqual(response.status_code, 403, permissions)
                self.assertEqual(response.json()["detail"]["code"], "permission_denied")
            self.context = authz(report.REPORT)
            self.assertEqual(self.client.get(URL).status_code, 200)
            self.context = authz("SOFA-RPRT-ALL")
            self.assertEqual(self.client.get(URL).status_code, 200)
        self.assertEqual(len(self.calls), 2)

    def test_missing_identity_is_rejected_before_backend(self):
        self.context = authz(report.REPORT, user_id=None)
        with self.backend():
            self.assertEqual(self.client.get(URL).status_code, 401)
        self.assertEqual(self.calls, [])

    def test_only_repeated_person_filters_are_forwarded_unchanged(self):
        with self.backend():
            response = self.client.get(
                URL + "?person=pnr%3A00123&week_start=2026-12-07&person=wfm%3A42&person=pnr%3A123&debug=1",
                headers={"X-User-Id": "999"},
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.calls, [
            {"params": [("person", "pnr:00123"), ("person", "wfm:42"), ("person", "pnr:123")]}
        ])
        self.assertEqual(response.headers["cache-control"], "no-store")

    def test_without_filter_nothing_is_forwarded(self):
        with self.backend():
            self.client.get(URL)
        self.assertEqual(self.calls, [{"params": []}])

    def test_backend_errors_are_preserved_and_connection_failure_is_502(self):
        for status, code in ((503, "snapshot_unavailable"), (503, "service_unavailable"),
                             (403, "permission_denied"), (422, None)):
            self.backend_response = httpx.Response(status, json={"detail": {"code": code, "message": "x"}})
            with self.backend():
                response = self.client.get(URL)
            self.assertEqual(response.status_code, status)
            self.assertEqual(response.json()["detail"]["code"], code)
            self.assertEqual(response.headers["cache-control"], "no-store")

        async def broken(**kwargs):
            raise Exception("connection refused")

        with patch.object(report.api_client, "schichtplan_request", broken):
            response = self.client.get(URL)
        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.headers["cache-control"], "no-store")


class PageTests(unittest.TestCase):
    def setUp(self):
        from fastapi.testclient import TestClient
        from app.main import app
        from app.authz import build_authorization_context

        self.context = authz(report.REPORT)
        app.dependency_overrides[build_authorization_context] = lambda: self.context
        self.addCleanup(app.dependency_overrides.clear)
        self.client = TestClient(app)

    def test_page_loads_model_before_controller(self):
        response = self.client.get("/reports/schichtplan")
        self.assertEqual(response.status_code, 200)
        self.assertIn("/static/css/schichtplan.css", response.text)
        model = response.text.index("/static/js/reports/schichtplan_model.js")
        controller = response.text.index("/static/js/reports/schichtplan.js")
        self.assertLess(model, controller)
        for element in ('id="spSearch"', 'id="spPrev"', 'id="spNext"', 'id="spStand"', 'id="spState"',
                        'id="spHead"', 'id="spBody"', 'id="spUnpinAll"'):
            self.assertIn(element, response.text)
        for excluded in ("Export", "verfügbar", " frei"):
            self.assertNotIn(excluded, response.text)

    def test_page_and_card_follow_report_permission(self):
        self.assertIn('href="/reports/schichtplan"', self.client.get("/workspace").text)
        self.context = authz("SOFA-RPRT-ALL")
        self.assertEqual(self.client.get("/reports/schichtplan").status_code, 200)
        self.context = authz("SOFA-RPRT-LL")
        denied = self.client.get("/reports/schichtplan", follow_redirects=False)
        self.assertEqual(denied.status_code, 303)
        self.assertEqual(denied.headers["location"], "/workspace")
        self.assertNotIn('href="/reports/schichtplan"', self.client.get("/workspace").text)


class FrontendModelTests(unittest.TestCase):
    def test_model_checks_in_node(self):
        root = Path(__file__).resolve().parents[1]
        for zone in ("America/Los_Angeles", "Europe/Berlin", "Pacific/Kiritimati"):
            result = subprocess.run(
                [os.environ.get("SOFA_NODE_BINARY", "node"), "tests/schichtplan_model_checks.js"],
                cwd=str(root), env=dict(os.environ, TZ=zone), capture_output=True, text=True,
            )
            self.assertEqual(result.returncode, 0, zone + result.stdout + result.stderr)
            self.assertIn("schichtplan model checks ok", result.stdout)


if __name__ == "__main__":
    unittest.main()
