"""Hardware-BFF: echte Sitzungs-/CSRF-Schicht, Berechtigungen und unveränderter API-Vertrag."""
import asyncio
import os
import subprocess
import sys
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from app.api_client import APIClient, INVENTORY_BASE_URL, api_client
from app.authz import build_authorization_context_from_user
from app.main import app
from app.session import SESSION_COOKIE
from session_helpers import CSRF, TOKEN, me_payload, quiet_server_log, sign_in, status_error


class HardwareClientTest(unittest.TestCase):
    def test_inventory_path_and_payload_use_existing_session_client(self):
        client = APIClient()
        calls = []

        async def request(*args, **kwargs):
            calls.append((args, kwargs))
            return "ok"

        client._request = request
        payload = {"expected_revision":18446744073709551615, "reason":"Synthetische Prüfung"}
        self.assertEqual(asyncio.run(client.hardware_request("POST", "stock/movements", payload=payload)),"ok")
        self.assertEqual(calls, [(("POST",INVENTORY_BASE_URL,"/hardware/stock/movements"), {"params":None,"payload":payload})])


class HardwareRouteTest(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app, base_url="https://testserver")
        self.me = sign_in(self, self.client, "SOFA-PAGE-HW", "SOFA-FN-HW-EDIT")
        quiet_server_log(self)
        self.calls = []
        self.response = httpx.Response(200, json={"items":[],"total":0})

        async def backend(method, path, **kwargs):
            # Die Identität/CSRF stammen aus der verifizierten Anfrage, nie aus Browser-Headern.
            headers = APIClient._session_headers(method, None)
            self.assertEqual(headers["X-SOFA-Session"], TOKEN)
            self.assertNotIn("X-User-Id", headers)
            if method != "GET":
                self.assertEqual(headers["X-CSRF-Token"], CSRF)
            self.calls.append((method,path,kwargs))
            return self.response

        patcher = patch.object(api_client,"hardware_request",backend)
        patcher.start()
        self.addCleanup(patcher.stop)

    def set_permissions(self,*permissions):
        self.me.return_value = me_payload(*permissions)

    def test_login_and_inventory_read_permission_are_required(self):
        for permissions in ((), ("SOFA-PAGE-COMPUTER",), ("SOFA-FN-ALL",)):
            self.set_permissions(*permissions)
            self.assertEqual(self.client.get("/api/hardware/assets").status_code,403)
        self.assertEqual(self.calls,[])
        self.client.cookies.clear()
        self.assertEqual(self.client.get("/api/hardware/assets").status_code,401)
        self.assertEqual(self.calls,[])

    def test_page_and_admin_navigation_for_hardware_only_user(self):
        self.set_permissions("SOFA-PAGE-HW")
        page = self.client.get("/hardware")
        self.assertEqual(page.status_code,200)
        self.assertIn('data-can-edit="false"',page.text)
        self.assertIn('href="/hardware"',page.text)
        self.assertNotIn('hardware_preview',page.text)
        self.assertNotIn('/hardware/mock',page.text)
        self.assertEqual(page.headers["cache-control"],"no-store")
        self.assertTrue(build_authorization_context_from_user({}, {"accessible_pages":[{"identifier":"SOFA-PAGE-HW"}]}).has_admin_access())

    def test_both_page_and_edit_permissions_needed_for_every_write_method(self):
        for method,path in (("POST","models"),("PATCH","assets/1"),("POST","stock/corrections")):
            for permissions in (("SOFA-PAGE-HW",),("SOFA-FN-HW-EDIT",),("SOFA-FN-ALL",)):
                self.set_permissions(*permissions)
                self.assertEqual(self.client.request(method,"/api/hardware/"+path,json={}).status_code,403)
        self.assertEqual(self.calls,[])
        self.set_permissions("SOFA-PAGE-ALL","SOFA-FN-ALL")
        self.assertEqual(self.client.post("/api/hardware/models",json={}).status_code,200)

    def test_csrf_and_foreign_origin_reject_before_inventory_call(self):
        self.client.headers.pop("X-CSRF-Token")
        self.assertEqual(self.client.post("/api/hardware/models",json={}).status_code,403)
        self.client.headers["X-CSRF-Token"] = CSRF
        self.assertEqual(self.client.post("/api/hardware/models",json={},headers={"Origin":"https://elsewhere.test"}).status_code,403)
        self.assertEqual(self.calls,[])

    def test_reads_filter_queries_and_do_not_forward_actor_headers(self):
        response = self.client.get("/api/hardware/assets?category_code=PC&limit=200&offset=0&actor_id=99&holder_type=LAGER",
                                   headers={"X-User-Id":"99"})
        self.assertEqual(response.status_code,200)
        self.assertEqual(self.calls,[("GET","assets",{"params":[("category_code","PC"),("limit","200"),("offset","0"),("holder_type","LAGER")],"payload":None})])

    def test_all_contract_routes_and_original_statuses(self):
        for path in ("categories","models","assets","assets/overview","assets/1","assets/1/events","models/1/events","stock/balances","stock/overview","stock/movements"):
            self.assertEqual(self.client.get("/api/hardware/"+path).status_code,200,path)
        self.response = httpx.Response(201,json={"model_id":1})
        for method,path in (("POST","models"),("POST","assets"),("PATCH","models/1"),("PATCH","assets/1"),
                            *(("POST","assets/1/"+action) for action in ("identifier","move","deactivate","reactivate","archive")),
                            ("POST","stock/movements"),("POST","stock/corrections")):
            response = self.client.request(method,"/api/hardware/"+path,json={"expected_revision":1,"reason":"Test"})
            self.assertEqual(response.status_code,201,(method,path))
            self.assertEqual(response.headers["cache-control"],"no-store")

    def test_unknown_actions_and_deletes_never_reach_backend(self):
        for method,path in (("GET","arbitrary"),("GET","assets/0"),("GET","assets/1/archive"),("POST","categories"),("POST","assets/1/delete"),("PATCH","stock/movements/1")):
            self.assertEqual(self.client.request(method,"/api/hardware/"+path,json={}).status_code,404)
        for method in ("PUT","DELETE"):
            self.assertEqual(self.client.request(method,"/api/hardware/assets/1",json={}).status_code,405)
        self.assertEqual(self.calls,[])

    def test_write_payload_preserves_nulls_types_bigints_and_unknown_fields(self):
        payload = {"category_code":"TOKEN","model_id":1,"expected_revision":18446744073709551615,
                   "from_holder_type":None,"to_holder_type":"LAGER","quantity":18446744073709551615,
                   "acknowledged_warnings":["bound-key"],"reason":"Synthetisch","unknown":"reject in API"}
        self.response = httpx.Response(201,content=b'{"revision":18446744073709551615}')
        response = self.client.post("/api/hardware/stock/movements",json=payload)
        self.assertEqual(self.calls[-1],("POST","stock/movements",{"params":None,"payload":payload}))
        self.assertEqual(response.content,b'{"revision":18446744073709551615}')

    def test_api_errors_preserve_revision_warnings_and_field_context(self):
        for status,detail in ((409,{"code":"revision_conflict","message":"Stand veraltet"}),
                              (409,{"code":"confirmation_required","context":{"warnings":[{"confirmation_key":"bound-key","available":2,"requested":4}]}}),
                              (422,{"code":"invalid_hardware_data","context":{"fields":["model_id"]}}),
                              (422,[{"loc":["body","quantity"],"msg":"invalid integer"}]),
                              (403,{"code":"permission_denied"})):
            async def backend(*args,**kwargs):
                raise status_error(status,json={"detail":detail})
            with patch.object(api_client,"hardware_request",backend):
                response = self.client.post("/api/hardware/stock/movements",json={})
            self.assertEqual(response.status_code,status)
            self.assertEqual(response.json(),{"detail":detail})
            self.assertEqual(response.headers["cache-control"],"no-store")

    def test_uncertain_write_is_not_reported_as_safe_to_retry(self):
        async def offline(*args,**kwargs):
            raise RuntimeError("private://internal")
        with patch.object(api_client,"hardware_request",offline):
            response = self.client.post("/api/hardware/stock/movements",json={})
            read = self.client.get("/api/hardware/assets")
        self.assertEqual(response.status_code,502)
        self.assertEqual(response.json()["detail"]["code"],"hardware_write_uncertain")
        self.assertNotIn("private",response.text)
        self.assertNotIn("private",read.text)
        self.assertEqual(response.headers["cache-control"],"no-store")

    def test_feature_routes_are_registered_in_production(self):
        env = {**os.environ,"APP_ENV":"production"}
        result = subprocess.run([sys.executable,"-c","from app.main import app; assert any(r.path == '/hardware' for r in app.routes); assert not any('hardware-preview' in r.path or 'hardware/mock' in r.path for r in app.routes)"],env=env,capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr)


if __name__ == "__main__":
    unittest.main()
