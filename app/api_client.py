from __future__ import annotations

import os
from typing import Any
from urllib.parse import quote

import httpx  # type: ignore

from app.session import current_session, service_key


BASE_URL = os.getenv("SD_API_BASE_URL", "http://dev-api:8080").rstrip("/")
ACCESS_BASE_URL = f"{BASE_URL}/access"
SOFA_BASE_URL = f"{BASE_URL}/sofa"
TICKETING_BASE_URL = f"{BASE_URL}/ticketing"
MESSAGING_BASE_URL = f"{BASE_URL}/messaging"
DATAPROCESSING_BASE_URL = f"{BASE_URL}/dataprocessing"
Q_MANAGER_BASE_URL = f"{BASE_URL}/q-manager"
REPORTING_BASE_URL = f"{BASE_URL}/reporting"
INVENTORY_BASE_URL = f"{BASE_URL}/inventory"
TIME_CORRECTIONS_BASE_URL = f"{BASE_URL}/time-corrections"
STOERUNG_BASE_URL = BASE_URL

# Ausnahme vom Standard-Timeout: Ein IKS-Bericht ist ein stichtagsbezogener
# Bestandsnachweis ueber die gesamte Organisation (Person x Rolle, Person x System)
# und wird serverseitig zu einem vollstaendigen Bericht gerendert. Das dauert
# regelmaessig laenger als die 10 Sekunden, die fuer die uebrigen Backendaufrufe genuegen.
IKS_REPORT_TIMEOUT_SECONDS = 120

# Gleiche Ausnahme fuer die LogonLog-Zeitraumauswertung und den Zeitraumexport:
# Die Erkennung laeuft serverseitig ungefiltert ueber bis zu mehrere Monate Logs.
LOGON_LOG_RANGE_TIMEOUT_SECONDS = 120
# Upload der Benutzerliste (bis 5 MB, 20 000 Zeilen): Parsen und Einfrieren laufen in der SD-API in einem Aufruf.
CONTROLS_UPLOAD_TIMEOUT_SECONDS = 60


class APIClient:
    def __init__(self, timeout: int = 10):
        self.timeout = timeout

    async def hardware_request(self, method: str, path: str, *, params=None, payload=None) -> httpx.Response:
        return await self._request(method, INVENTORY_BASE_URL, f"/hardware/{path}", params=params, payload=payload)

    async def _request(
        self,
        method: str,
        base_url: str,
        path: str,
        *,
        params: dict | None = None,
        payload: dict | None = None,
        data: dict | None = None,
        files: dict | None = None,
        headers: dict | None = None,
        timeout: float | None = None,
    ) -> httpx.Response:
        try:
            async with httpx.AsyncClient(base_url=base_url, timeout=timeout or self.timeout) as client:
                response = await client.request(
                    method,
                    path,
                    params=params,
                    json=payload,
                    data=data,
                    files=files,
                    headers=self._session_headers(method, headers),
                )
                response.raise_for_status()
                return response
        except httpx.RequestError as exc:
            raise Exception(f"Request Error: {str(exc)}") from exc

    @staticmethod
    def _session_headers(method: str, headers: dict | None) -> dict:
        """Dienstnachweis an jedem Aufruf; Sitzung und (bei nicht-GET) ihr CSRF-Token, sofern vorhanden.

        Das CSRF-Token stammt aus `/users/me` dieser Sitzung, nie aus dem Browser:
        den Browser-Kopf prueft die Session-Middleware vorher selbst.
        """
        key = service_key()
        merged = {"X-SOFA-Service-Key": key} if key else {}
        state = current_session.get()
        if state is not None:
            merged["X-SOFA-Session"] = state.token
            if method.upper() not in ("GET", "HEAD", "OPTIONS") and state.csrf_token:
                merged["X-CSRF-Token"] = state.csrf_token
        merged.update(headers or {})
        return merged

    async def _request_json(
        self,
        method: str,
        base_url: str,
        path: str,
        *,
        params: dict | None = None,
        payload: dict | None = None,
        data: dict | None = None,
        files: dict | None = None,
        headers: dict | None = None,
        timeout: float | None = None,
    ) -> Any:
        response = await self._request(
            method,
            base_url,
            path,
            params=params,
            payload=payload,
            data=data,
            files=files,
            headers=headers,
            timeout=timeout,
        )
        if not response.content:
            return {}
        return response.json()

    async def _get(self, base_url: str, path: str, *, params: dict | None = None, headers: dict | None = None, timeout: float | None = None) -> Any:
        return await self._request_json("GET", base_url, path, params=params, headers=headers, timeout=timeout)

    async def _post(self, base_url: str, path: str, *, params: dict | None = None, payload: dict | None = None, headers: dict | None = None, timeout: float | None = None) -> Any:
        return await self._request_json("POST", base_url, path, params=params, payload=payload, headers=headers, timeout=timeout)

    async def _post_form(
        self,
        base_url: str,
        path: str,
        *,
        data: dict | None = None,
        files: dict | None = None,
        headers: dict | None = None,
    ) -> Any:
        return await self._request_json("POST", base_url, path, data=data, files=files, headers=headers)

    async def _put(self, base_url: str, path: str, *, params: dict | None = None, payload: dict | None = None, headers: dict | None = None) -> Any:
        return await self._request_json("PUT", base_url, path, params=params, payload=payload, headers=headers)

    async def _patch(self, base_url: str, path: str, *, params: dict | None = None, payload: dict | None = None, headers: dict | None = None) -> Any:
        return await self._request_json("PATCH", base_url, path, params=params, payload=payload, headers=headers)

    async def _delete(self, base_url: str, path: str, *, params: dict | None = None, payload: dict | None = None) -> Any:
        return await self._request_json("DELETE", base_url, path, params=params, payload=payload)

    async def logon_log_request(
        self,
        method: str,
        path: str,
        actor_id: int,
        *,
        params: list[tuple[str, str]] | None = None,
        payload: dict | None = None,
        timeout: float | None = None,
    ) -> httpx.Response:
        return await self._request(
            method,
            REPORTING_BASE_URL,
            "/logon-log" + path,
            params=params,
            payload=payload,
            headers={"X-User-Id": str(actor_id)},
            timeout=timeout,
        )

    # Presence-Report: Rechte prueft die SD-API ein zweites Mal, Mitarbeiter nur als Pseudonym.
    async def presence_report_request(
        self,
        path: str,
        actor_id: int,
        *,
        params: list[tuple[str, str]] | None = None,
    ) -> httpx.Response:
        return await self._request(
            "GET",
            REPORTING_BASE_URL,
            "/presence" + path,
            params=params,
            headers={"X-User-Id": str(actor_id)},
        )

    # Genesys-Reports: SD-API nimmt die Person aus der Sitzung (kein Report-Token mehr).
    async def agent_stats_request(self, *, params: list[tuple[str, str]] | None = None) -> httpx.Response:
        return await self._request("GET", REPORTING_BASE_URL, "/agent-stats", params=params, timeout=30)

    async def service_level_request(self, params: list[tuple[str, str]] | None = None) -> httpx.Response:
        return await self._request("GET", REPORTING_BASE_URL, "/service-level", params=params, timeout=30)

    async def genesys_live_request(self) -> httpx.Response:
        return await self._request("GET", REPORTING_BASE_URL, "/genesys-live", timeout=12)

    # Tokenlöschungs-Report: gleiche Reportberechtigung, keine personenbezogenen Funktionen.
    async def token_deletions_report_request(
        self,
        path: str,
        actor_id: int,
        *,
        params: list[tuple[str, str]] | None = None,
    ) -> httpx.Response:
        return await self._request(
            "GET",
            REPORTING_BASE_URL,
            "/token-deletions" + path,
            params=params,
            headers={"X-User-Id": str(actor_id)},
        )

    # Schichtplan: Person allein aus der Sitzung; SD-API prueft SOFA-RPRT-SCHICHTPLAN selbst.
    async def schichtplan_request(self, *, params: list[tuple[str, str]] | None = None) -> httpx.Response:
        return await self._request("GET", REPORTING_BASE_URL, "/schichtplan", params=params, timeout=30)

    # Zeitkorrektur: Die SD-API kennt den Bearbeiter nur aus X-User-Id und prueft
    # SOFA-TOOL-ZK ein zweites Mal. Fehlerantworten reicht der Proxy unveraendert durch.
    async def time_corrections_request(
        self,
        method: str,
        path: str,
        actor_id: int,
        *,
        params: list[tuple[str, str]] | None = None,
        payload: dict | None = None,
    ) -> httpx.Response:
        return await self._request(
            method,
            TIME_CORRECTIONS_BASE_URL,
            path,
            params=params,
            payload=payload,
            headers={"X-User-Id": str(actor_id)},
        )

    # Access
    async def login_user(
        self, pnr: str, password: str, *, client_ip: str | None = None, previous_token: str | None = None,
    ) -> dict:
        """Neue Sitzung; eine mitgeschickte alte wird von SD-API widerrufen (REPLACED)."""
        headers = {}
        if client_ip:
            headers["X-SOFA-Client-IP"] = client_ip
        if previous_token:
            headers["X-SOFA-Session"] = previous_token
        return await self._post(ACCESS_BASE_URL, "/users/login", payload={"pnr": pnr, "password": password},
                                headers=headers)

    async def session_me(self, token: str) -> dict:
        """Sitzung pruefen (verlaengert nicht): Benutzer, `session`, `permissions`."""
        return await self._request_json("GET", ACCESS_BASE_URL, "/users/me",
                                        headers={"X-SOFA-Session": token})

    async def session_activity(self) -> dict:
        """Bedienaktivitaet melden; SD-API drosselt selbst auf einmal je 60 s."""
        return await self._post(ACCESS_BASE_URL, "/users/me/activity")

    async def session_logout(self) -> None:
        """Sitzung dieses Requests widerrufen (Token und CSRF-Token wie bei jedem Aufruf)."""
        await self._request("POST", ACCESS_BASE_URL, "/users/logout")

    async def get_release_notes(self) -> dict:
        """Release Notes der laufenden SD-API (docs/release-notes.md)."""
        return await self._get(BASE_URL, "/meta/releases")

    # Kontrollsystem (/sofa/controls): Die SD-API prueft Pruefer- und Vertretungsrolle sowie SOFA-PAGE-CTRL und
    # SOFA-FN-CTRL-ADMIN selbst und kennt den Akteur nur aus X-User-Id (Plan 9.0).
    async def controls_request(self, method: str, path: str, user_id: int, *, params=None, payload: dict | None = None,
                               timeout: float | None = None) -> Any:
        return await self._request_json(method, SOFA_BASE_URL, f"/controls{path}", params=params, payload=payload,
                                        headers={"X-User-Id": str(user_id)}, timeout=timeout)

    async def controls_upload(self, run_id: int, user_id: int, *, filename: str, content: bytes, content_type: str,
                              list_date: str, replace: bool) -> Any:
        """Benutzerliste der Systemkontrolle als multipart weiterreichen (SD-API-Plan 9.0 B3)."""
        return await self._request_json(
            "POST", SOFA_BASE_URL, f"/controls/runs/{run_id}/upload",
            data={"list_date": list_date, "replace": "true" if replace else "false"},
            files={"file": (filename, content, content_type)},
            headers={"X-User-Id": str(user_id)}, timeout=CONTROLS_UPLOAD_TIMEOUT_SECONDS,
        )

    async def controls_download(self, path: str, user_id: int) -> httpx.Response:
        """Datei aus dem Kontrollsystem unveraendert holen (Original der Liste)."""
        return await self._request("GET", SOFA_BASE_URL, f"/controls{path}", headers={"X-User-Id": str(user_id)},
                                   timeout=CONTROLS_UPLOAD_TIMEOUT_SECONDS)

    async def get_sofa_me(self, user_id: int) -> dict:
        return await self._get(SOFA_BASE_URL, "/me", headers={"X-User-Id": str(user_id)})

    async def list_users(self, is_active: bool | None = None) -> list[dict]:
        params = {"is_active": is_active} if is_active is not None else None
        return await self._get(ACCESS_BASE_URL, "/users/", params=params)

    async def get_user_details(self, user_id: int) -> dict:
        return await self._get(ACCESS_BASE_URL, f"/users/{user_id}/details")

    async def get_user_account_history(self, user_id: int) -> list[dict]:
        return await self._get(ACCESS_BASE_URL, f"/users/{user_id}/account-history")

    async def get_user_role_history(self, user_id: int, *, limit: int = 50, offset: int = 0) -> dict:
        return await self._get(
            ACCESS_BASE_URL,
            f"/users/{user_id}/role-history",
            params={"limit": limit, "offset": offset},
        )

    async def get_user_account_logs(self, user_id: int, *, limit: int = 50, offset: int = 0) -> dict:
        return await self._get(
            ACCESS_BASE_URL,
            f"/users/{user_id}/account-logs",
            params={"limit": limit, "offset": offset},
        )

    # SD-API prueft SOFA-FN-EDITACC ein zweites Mal und kennt den Bearbeiter nur aus X-User-Id.
    async def set_user_account_identifier(self, user_id: int, resource_id: int, payload: dict, actor_user_id: int) -> dict:
        return await self._post(
            ACCESS_BASE_URL,
            f"/users/{user_id}/resources/{resource_id}/account-identifier",
            payload=payload,
            headers={"X-User-Id": str(actor_user_id)},
        )

    async def get_user_resource_history(self, user_id: int, *, limit: int = 50, offset: int = 0) -> dict:
        return await self._get(
            ACCESS_BASE_URL,
            f"/users/{user_id}/resource-history",
            params={"limit": limit, "offset": offset},
        )

    # Inventory / computer administration
    #
    # SD-API prueft die SOFA-Berechtigungen erneut und verlangt dafuer die
    # serverseitig bestimmte Benutzer-ID im Kopf X-User-Id. Der Browser
    # uebermittelt sie nie selbst; sie stammt immer aus current_user.
    @staticmethod
    def _inventory_headers(user_id: int) -> dict:
        return {"X-User-Id": str(user_id)}

    async def get_computer_overview(self, user_id: int) -> dict:
        return await self._get(
            INVENTORY_BASE_URL,
            "/computers/overview",
            headers=self._inventory_headers(user_id),
        )

    async def get_computer_detail(self, computer_id: str, user_id: int) -> dict:
        return await self._get(
            INVENTORY_BASE_URL,
            f"/computers/{quote(str(computer_id), safe='')}",
            headers=self._inventory_headers(user_id),
        )

    async def update_computer_comment(self, computer_id: str, payload: dict, user_id: int) -> dict:
        return await self._patch(
            INVENTORY_BASE_URL,
            f"/computers/{quote(str(computer_id), safe='')}/comment",
            payload=payload,
            headers=self._inventory_headers(user_id),
        )

    async def create_computer_power_action(self, computer_id: str, payload: dict) -> dict:
        return await self._post(
            INVENTORY_BASE_URL,
            f"/computers/{quote(str(computer_id), safe='')}/power-actions",
            payload=payload,
        )

    async def create_computer_software_action(self, payload: dict) -> dict:
        return await self._post(
            INVENTORY_BASE_URL,
            "/computers/software-actions",
            payload=payload,
        )

    async def get_computer_jobs(self, computer_id: str, user_id: int, *, limit: int = 50) -> dict:
        return await self._get(
            INVENTORY_BASE_URL,
            f"/computers/{quote(str(computer_id), safe='')}/jobs",
            params={"limit": limit},
            headers=self._inventory_headers(user_id),
        )

    async def get_computer_job_batch(self, batch_id: str) -> dict:
        return await self._get(
            INVENTORY_BASE_URL,
            f"/computer-job-batches/{quote(str(batch_id), safe='')}",
        )

    async def get_role_resources(self, role_id: int) -> list[dict]:
        return await self._get(ACCESS_BASE_URL, f"/roles/{role_id}/resources")

    async def get_system_overview(self, params: dict | None = None) -> list[dict]:
        # task_backlogs/task_unbacklogged grenzen die Aufgabenzahlen auf das ein, was der Betrachter sieht.
        return await self._get(ACCESS_BASE_URL, "/systems/", params=params)

    async def get_system_map(self) -> dict:
        return await self._get(ACCESS_BASE_URL, "/systems/map")

    async def create_system(self, payload: dict) -> dict:
        return await self._post(ACCESS_BASE_URL, "/systems/", payload=payload)

    async def get_system_detail(self, system_id: int) -> dict:
        return await self._get(ACCESS_BASE_URL, f"/systems/{system_id}")

    async def update_system(self, system_id: int, payload: dict) -> dict:
        return await self._post(ACCESS_BASE_URL, f"/systems/{system_id}", payload=payload)

    async def get_system_resource_types(self, system_id: int) -> list[dict]:
        return await self._get(ACCESS_BASE_URL, f"/systems/{system_id}/resource-types")

    async def create_system_resource_type(self, system_id: int, payload: dict) -> dict:
        return await self._post(ACCESS_BASE_URL, f"/systems/{system_id}/resource-types", payload=payload)

    async def delete_system_resource_type(self, system_id: int, type_id: int) -> Any:
        return await self._delete(ACCESS_BASE_URL, f"/systems/{system_id}/resource-types/{type_id}")

    async def get_resource_roles(self, resource_id: int) -> list[dict]:
        return await self._get(ACCESS_BASE_URL, f"/resources/{resource_id}/roles")

    async def list_resources(self, params: dict | None = None) -> list[dict]:
        return await self._get(ACCESS_BASE_URL, "/resources/", params=params)

    async def update_resource(self, resource_id, payload) -> dict:
        return await self._post(ACCESS_BASE_URL, f"/resources/{resource_id}", payload=payload)

    async def create_resource(self, payload) -> dict:
        return await self._post(ACCESS_BASE_URL, "/resources/", payload=payload)

    async def get_role_overview(self) -> dict:
        return await self._get(ACCESS_BASE_URL, "/roles/")

    async def create_role(self, payload: dict) -> dict:
        return await self._post(ACCESS_BASE_URL, "/roles/", payload=payload)

    async def get_role_map(self) -> dict:
        return await self._get(ACCESS_BASE_URL, "/roles/map")

    async def get_resource_guide_placeholders(self) -> list[dict]:
        return await self._get(ACCESS_BASE_URL, "/resources/guide-placeholders")

    async def get_mail_template(self, payload) -> dict:
        return await self._post(ACCESS_BASE_URL, "/resources/mail_template", payload=payload)

    async def get_role_detail(self, role_id: int) -> dict:
        return await self._get(ACCESS_BASE_URL, f"/roles/{role_id}")

    async def update_role(self, role_id: int, payload: dict) -> dict:
        return await self._post(ACCESS_BASE_URL, f"/roles/{role_id}", payload=payload)

    async def reevaluate_role_resources(self, role_id: int, payload: dict) -> dict:
        return await self._post(ACCESS_BASE_URL, f"/roles/{role_id}/resources/reevaluate", payload=payload)

    async def add_resources_to_role(self, payload: dict):
        return await self._post(ACCESS_BASE_URL, f"/roles/{payload['role_id']}/resources/add", payload=payload)

    async def remove_resources_from_role(self, payload: dict):
        return await self._post(ACCESS_BASE_URL, f"/roles/{payload['role_id']}/resources/remove", payload=payload)

    async def set_role_resource_requirement(self, role_id: int, payload: dict) -> list[dict]:
        return await self._post(ACCESS_BASE_URL, f"/roles/{role_id}/resources/requirement", payload=payload)

    # SOFA
    async def get_events(self, from_date: str | None = None, to_date: str | None = None) -> list[dict]:
        params = {key: value for key, value in (("from_date", from_date), ("to_date", to_date)) if value}
        return await self._get(SOFA_BASE_URL, "/events", params=params or None)

    async def get_backlogs(self) -> list[dict]:
        return await self._get(SOFA_BASE_URL, "/backlogs/")

    # SD-API prueft SOFA-FN-ACC selbst und kennt den Bearbeiter nur aus X-User-Id.
    async def setup_user_sofa_access(self, user_id: int, payload: dict, actor_user_id: int) -> dict:
        return await self._post(
            SOFA_BASE_URL,
            f"/users/{user_id}/sofa-access/setup",
            payload=payload,
            headers={"X-User-Id": str(actor_user_id)},
        )

    async def reset_user_sofa_password(self, user_id: int, payload: dict, actor_user_id: int) -> dict:
        return await self._post(
            SOFA_BASE_URL,
            f"/users/{user_id}/sofa-access/reset-password",
            payload=payload,
            headers={"X-User-Id": str(actor_user_id)},
        )

    async def change_own_sofa_password(self, user_id: int, current_password: str, new_password: str) -> dict:
        return await self._post(
            SOFA_BASE_URL,
            f"/users/{user_id}/sofa-access/change-password",
            payload={
                "current_password": current_password,
                "new_password": new_password,
                "initiator_user_id": user_id,
            },
        )

    async def revoke_user_sofa_access(self, user_id: int, payload: dict, actor_user_id: int) -> dict:
        return await self._post(
            SOFA_BASE_URL,
            f"/users/{user_id}/sofa-access/revoke",
            payload=payload,
            headers={"X-User-Id": str(actor_user_id)},
        )

    async def cancel_process(self, process_id: int, payload: dict) -> dict:
        return await self._post(SOFA_BASE_URL, f"/processes/{process_id}/cancel", payload=payload)

    async def preview_process_reschedule(self, process_id: int, payload: dict, user_id: int) -> dict:
        return await self._post(
            SOFA_BASE_URL,
            f"/processes/{process_id}/reschedule/preview",
            payload=payload,
            headers={"X-User-Id": str(user_id)},
        )

    async def reschedule_process(self, process_id: int, payload: dict, user_id: int) -> dict:
        return await self._patch(
            SOFA_BASE_URL,
            f"/processes/{process_id}/reschedule",
            payload=payload,
            headers={"X-User-Id": str(user_id)},
        )

    async def list_tasks(
        self,
        status: str | None = None,
        type: str | None = None,
        handling_type: str | None = None,
        assigned_to_user_id: int | None = None,
        process_id: int | None = None,
    ) -> list[dict]:
        params = {}
        if status:
            params["status"] = status
        if type:
            params["type"] = type
        if handling_type:
            params["handling_type"] = handling_type
        if assigned_to_user_id is not None:
            params["assigned_to_user_id"] = assigned_to_user_id
        if process_id is not None:
            params["process_id"] = process_id

        return await self._get(SOFA_BASE_URL, "/tasks/view", params=params or None)

    async def assign_task(self, task_id: int, user_id: int) -> dict:
        return await self._patch(SOFA_BASE_URL, f"/tasks/{task_id}/assign", params={"user_id": user_id})

    async def unassign_task(self, task_id: int, user_id: int, comment: str | None = None) -> dict:
        params = {"user_id": user_id}
        if comment:
            params["comment"] = comment
        return await self._delete(SOFA_BASE_URL, f"/tasks/{task_id}/assign", params=params)

    async def add_task_comment(self, task_id: int, user_id: int, comment: str) -> dict:
        return await self._post(
            SOFA_BASE_URL,
            f"/tasks/{task_id}/comments",
            payload={"user_id": user_id, "comment": comment},
            headers={"X-User-Id": str(user_id)},
        )

    async def bulk_assign_tasks(self, task_ids: list[int], user_id: int) -> dict:
        return await self._post(
            SOFA_BASE_URL,
            "/tasks/bulk-assign",
            payload={"task_ids": task_ids, "user_id": user_id},
            headers={"X-User-Id": str(user_id)},
        )

    async def bulk_release_tasks(self, task_ids: list[int], user_id: int) -> dict:
        return await self._post(
            SOFA_BASE_URL,
            "/tasks/bulk-release",
            payload={"task_ids": task_ids, "user_id": user_id},
            headers={"X-User-Id": str(user_id)},
        )

    async def complete_task(
        self,
        task_id: int,
        user_id: int,
        account_identifier: str | None = None,
        comment: str | None = None,
        reactivate_user_account_history_id: int | None = None,
    ) -> dict:
        payload = {}
        if account_identifier:
            payload["account_identifier"] = account_identifier
        if comment:
            payload["comment"] = comment
        if reactivate_user_account_history_id is not None:
            payload["reactivate_user_account_history_id"] = reactivate_user_account_history_id

        return await self._post(
            SOFA_BASE_URL,
            f"/tasks/{task_id}/complete",
            payload=payload,
            headers={"Content-Type": "application/json"},
        )

    async def trigger_onboarding(self, payload: dict) -> dict:
        return await self._post(SOFA_BASE_URL, "/processes/onboarding", payload=payload)

    # Wiedereintritt: Der Bearbeiter kommt fuer SD-API ausschliesslich aus X-User-Id.
    async def preview_rehire(self, payload: dict, user_id: int) -> dict:
        return await self._post(
            SOFA_BASE_URL,
            "/processes/rehire/preview",
            payload=payload,
            headers={"X-User-Id": str(user_id)},
        )

    async def start_rehire(self, payload: dict, user_id: int) -> dict:
        return await self._post(
            SOFA_BASE_URL,
            "/processes/rehire",
            payload=payload,
            headers={"X-User-Id": str(user_id)},
        )

    async def trigger_ext_onboarding(self, payload: dict) -> dict:
        return await self._post(SOFA_BASE_URL, "/processes/onboarding-ext", payload=payload)

    async def get_task_overview(self, user_id: int, completed_since: str | None = None) -> dict:
        params = {"user_id": user_id}
        if completed_since:
            params["completed_since"] = completed_since
        return await self._get(SOFA_BASE_URL, "/tasks/overview", params=params)

    async def trigger_skill_assignment(self, payload) -> dict:
        return await self._post(SOFA_BASE_URL, "/processes/skill_assignment", payload=payload)

    async def trigger_primary_role_change(self, payload) -> dict:
        return await self._post(SOFA_BASE_URL, "/processes/change", payload=payload)

    async def trigger_skill_removal(self, payload) -> dict:
        return await self._post(SOFA_BASE_URL, "/processes/skill_removal", payload=payload)

    async def trigger_temporary_role(self, payload) -> dict:
        return await self._post(SOFA_BASE_URL, "/processes/tmp_role", payload=payload)

    async def trigger_offboarding(self, payload) -> dict:
        return await self._post(SOFA_BASE_URL, "/processes/offboarding", payload=payload)

    async def trigger_training_schedule(self, payload) -> dict:
        return await self._post(SOFA_BASE_URL, "/processes/training_schedule", payload=payload)

    # IKS reports
    @staticmethod
    def _iks_headers(user_id: int) -> dict[str, str]:
        return {"X-User-Id": str(user_id)}

    async def get_iks_catalog(self, user_id: int) -> dict:
        return await self._get(
            SOFA_BASE_URL,
            "/iks/catalog",
            headers=self._iks_headers(user_id),
        )

    async def create_iks_report(self, user_id: int, payload: dict) -> dict:
        return await self._post(
            SOFA_BASE_URL,
            "/iks/reports",
            payload=payload,
            headers=self._iks_headers(user_id),
            timeout=IKS_REPORT_TIMEOUT_SECONDS,
        )

    async def list_iks_reports(self, user_id: int, *, offset: int = 0, limit: int = 200) -> dict:
        """Archiv der alten IKS-Berichte (SD-API-Plan 9.0, Nachtrag zu E1): neueste zuerst, SOFA-PAGE-CTRL."""
        return await self._get(SOFA_BASE_URL, "/iks/reports", params={"offset": offset, "limit": limit},
                               headers=self._iks_headers(user_id))

    async def download_iks_report_export(self, user_id: int, report_id: str, export_format: str) -> httpx.Response:
        encoded_report_id = quote(str(report_id), safe="")
        return await self._request(
            "GET",
            SOFA_BASE_URL,
            f"/iks/reports/{encoded_report_id}/exports/{export_format}",
            headers=self._iks_headers(user_id),
            timeout=IKS_REPORT_TIMEOUT_SECONDS,
        )

    # Anleitung mit eingesetzten Werten; die SD-API prüft Zuständigkeit (403) und Status (409) über X-User-Id.
    async def get_task_guide(self, task_id: int, user_id: int) -> dict:
        return await self._get(SOFA_BASE_URL, f"/tasks/{task_id}/guide", headers={"X-User-Id": str(user_id)})

    async def get_task_logs(self, task_id):
        return await self._get(SOFA_BASE_URL, f"/tasks/{task_id}/logs")

    async def send_task_mail(self, task_id, payload: dict, user_id: int):
        return await self._post(
            SOFA_BASE_URL,
            f"/tasks/{task_id}/send_mail",
            payload=payload,
            headers={"X-User-Id": str(user_id)},
        )

    async def dispatch_bot(self, task_id):
        return await self._post(SOFA_BASE_URL, f"/tasks/{task_id}/dispatch_bot", payload={"task_id": task_id})

    # Dataprocessing
    async def list_word_templates(self) -> list[dict]:
        return await self._get(DATAPROCESSING_BASE_URL, "/word-templates/")

    async def get_word_template(self, template_id: str) -> dict:
        return await self._get(DATAPROCESSING_BASE_URL, f"/word-templates/{template_id}")

    async def list_word_documents(self, *, template_id: str | None = None, user_id: str | None = None) -> list[dict]:
        params = {
            key: value
            for key, value in {
                "template_id": template_id,
                "user_id": user_id,
            }.items()
            if value not in (None, "")
        }
        return await self._get(DATAPROCESSING_BASE_URL, "/word-documents/", params=params or None)

    async def create_word_template(
        self,
        *,
        name: str,
        description: str,
        schema_json: str,
        template_filename: str,
        template_content: bytes,
        template_content_type: str | None = None,
    ) -> dict:
        files = {
            "template_file": (
                template_filename,
                template_content,
                template_content_type or "application/vnd.openxmlformats-officedocument.wordprocessingml.template",
            )
        }
        data = {
            "name": name,
            "description": description,
            "schema_json": schema_json,
        }
        return await self._post_form(DATAPROCESSING_BASE_URL, "/word-templates/", data=data, files=files)

    async def update_word_template(self, template_id: str, payload: dict) -> dict:
        return await self._put(DATAPROCESSING_BASE_URL, f"/word-templates/{template_id}", payload=payload)

    async def render_word_template(self, template_id: str, payload: dict) -> dict:
        return await self._post(DATAPROCESSING_BASE_URL, f"/word-templates/{template_id}/render", payload=payload)

    async def prefill_word_template(self, template_id: str, payload: dict) -> dict:
        return await self._post(DATAPROCESSING_BASE_URL, f"/word-templates/{template_id}/prefill", payload=payload)

    async def render_download_word_template(self, template_id: str, payload: dict) -> httpx.Response:
        return await self._request("POST", DATAPROCESSING_BASE_URL, f"/word-templates/{template_id}/render-download", payload=payload)

    async def download_word_document(self, document_id: str) -> httpx.Response:
        return await self._request("GET", DATAPROCESSING_BASE_URL, f"/word-documents/{document_id}/download")

    async def delete_word_document(self, document_id: str) -> dict:
        return await self._delete(DATAPROCESSING_BASE_URL, f"/word-documents/{document_id}")

    # Dataprocessing - unified doc templates (word + pdf)
    async def list_doc_templates(self, doc_type: str | None = None) -> list[dict]:
        params = {"doc_type": doc_type} if doc_type else None
        return await self._get(DATAPROCESSING_BASE_URL, "/doc-templates/", params=params)

    async def get_doc_template(self, template_id: str, doc_type: str) -> dict:
        return await self._get(DATAPROCESSING_BASE_URL, f"/doc-templates/{template_id}", params={"doc_type": doc_type})

    async def list_doc_documents(
        self,
        *,
        doc_type: str | None = None,
        template_id: str | None = None,
        user_id: str | None = None,
    ) -> list[dict]:
        params = {
            key: value
            for key, value in {
                "doc_type": doc_type,
                "template_id": template_id,
                "user_id": user_id,
            }.items()
            if value not in (None, "")
        }
        return await self._get(DATAPROCESSING_BASE_URL, "/doc-documents/", params=params or None)

    async def create_doc_template(
        self,
        *,
        name: str,
        description: str,
        schema_json: str,
        doc_type: str,
        template_filename: str,
        template_content: bytes,
        template_content_type: str | None = None,
    ) -> dict:
        files = {
            "template_file": (
                template_filename,
                template_content,
                template_content_type or "application/octet-stream",
            )
        }
        data = {
            "name": name,
            "description": description,
            "schema_json": schema_json,
            "doc_type": doc_type,
        }
        return await self._post_form(DATAPROCESSING_BASE_URL, "/doc-templates/", data=data, files=files)

    async def update_doc_template(self, template_id: str, doc_type: str, payload: dict) -> dict:
        return await self._put(DATAPROCESSING_BASE_URL, f"/doc-templates/{template_id}", params={"doc_type": doc_type}, payload=payload)

    async def render_doc_template(self, template_id: str, doc_type: str, payload: dict) -> dict:
        return await self._post(DATAPROCESSING_BASE_URL, f"/doc-templates/{template_id}/render", params={"doc_type": doc_type}, payload=payload)

    async def prefill_doc_template(self, template_id: str, doc_type: str, payload: dict) -> dict:
        return await self._post(DATAPROCESSING_BASE_URL, f"/doc-templates/{template_id}/prefill", params={"doc_type": doc_type}, payload=payload)

    async def render_download_doc_template(self, template_id: str, doc_type: str, payload: dict) -> httpx.Response:
        return await self._request(
            "POST",
            DATAPROCESSING_BASE_URL,
            f"/doc-templates/{template_id}/render-download",
            params={"doc_type": doc_type},
            payload=payload,
        )

    async def download_doc_document(self, document_id: str, doc_type: str) -> httpx.Response:
        return await self._request(
            "GET",
            DATAPROCESSING_BASE_URL,
            f"/doc-documents/{document_id}/download",
            params={"doc_type": doc_type},
        )

    async def delete_doc_document(self, document_id: str, doc_type: str) -> dict:
        return await self._delete(DATAPROCESSING_BASE_URL, f"/doc-documents/{document_id}", params={"doc_type": doc_type})

    # Q-Manager
    async def list_qmanager_queues(self) -> dict:
        return await self._get(Q_MANAGER_BASE_URL, "/queues/all")

    async def list_qmanager_queues_overview(self) -> dict:
        return await self._get(Q_MANAGER_BASE_URL, "/queues/overview")

    async def list_qmanager_queue_members(self, queue_id: str) -> dict:
        return await self._get(Q_MANAGER_BASE_URL, f"/queues/{queue_id}/members")

    async def patch_qmanager_queue_members(self, queue_id: str, payload: dict) -> dict:
        return await self._patch(Q_MANAGER_BASE_URL, f"/queues/{queue_id}/members", payload=payload)

    async def list_qmanager_user_queues(self, user_id: str) -> dict:
        return await self._get(Q_MANAGER_BASE_URL, f"/users/{user_id}/queues")

    async def update_qmanager_user_queues(self, user_id: str, payload: dict) -> dict:
        return await self._patch(Q_MANAGER_BASE_URL, f"/users/{user_id}/queues", payload=payload)

    # Reporting
    async def get_ivr_call_details(self, day: str) -> dict:
        return await self._get(
            REPORTING_BASE_URL,
            "/ivr/call-details",
            params={"day": day},
        )

    async def get_ivr_call_summary(self, month: str) -> dict:
        # Ein Monat ohne SD-API-Cache braucht rund 5 s; Reserve für Last.
        return await self._get(REPORTING_BASE_URL, "/ivr/call-summary", params={"month": month}, timeout=30)

    # Störungsprotokoll
    def _stoerung_headers(self, authz: Any) -> dict:
        return {
            "X-User-Id": str(authz.user_id or ""),
            "X-User-Pnr": str(authz.pnr or ""),
            "X-User-Role": str(authz.primary_role_name or ""),
        }

    async def list_incidents(self, authz: Any, status_filter: str | None = None) -> list[dict]:
        params = {"status_filter": status_filter} if status_filter else None
        return await self._get(STOERUNG_BASE_URL, "/incidents", params=params, headers=self._stoerung_headers(authz))

    async def list_active_incidents(self, authz: Any) -> list[dict]:
        return await self._get(STOERUNG_BASE_URL, "/incidents/active", headers=self._stoerung_headers(authz))

    async def get_incident(self, authz: Any, incident_id: str) -> dict:
        return await self._get(STOERUNG_BASE_URL, f"/incidents/{incident_id}", headers=self._stoerung_headers(authz))

    async def create_incident(self, authz: Any, payload: dict) -> dict:
        return await self._post(STOERUNG_BASE_URL, "/incidents", payload=payload, headers=self._stoerung_headers(authz))

    async def update_incident_status(self, authz: Any, incident_id: str, status: str) -> dict:
        return await self._patch(STOERUNG_BASE_URL, f"/incidents/{incident_id}/status", payload={"status": status}, headers=self._stoerung_headers(authz))

    async def append_incident_entry(self, authz: Any, incident_id: str, content: str) -> dict:
        return await self._post(STOERUNG_BASE_URL, f"/incidents/{incident_id}/entries", payload={"content": content}, headers=self._stoerung_headers(authz))

    async def close_incident(self, authz: Any, incident_id: str, payload: dict) -> dict:
        return await self._post(STOERUNG_BASE_URL, f"/incidents/{incident_id}/close", payload=payload, headers=self._stoerung_headers(authz))

    async def update_incident_contributors(self, authz: Any, incident_id: str, payload: dict) -> dict:
        return await self._patch(STOERUNG_BASE_URL, f"/incidents/{incident_id}/contributors", payload=payload, headers=self._stoerung_headers(authz))


api_client = APIClient()
