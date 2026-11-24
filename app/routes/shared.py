from __future__ import annotations

import logging
import os
import secrets
import time

import httpx  # type: ignore
from fastapi import HTTPException, Request  # type: ignore
from fastapi.responses import JSONResponse  # type: ignore
from fastapi.templating import Jinja2Templates  # type: ignore

from app.controls_access import controls_nav
from app.api_client import api_client
from app.session import public_session_info, request_session
from app.authz import (
    AuthorizationContext,
    build_authorization_context_from_user,
    get_authz_payload_for_template,
)


base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
static_path = os.path.join(base_dir, "static")
templates = Jinja2Templates(directory=os.path.join(base_dir, "templates"))
app_env = os.getenv("APP_ENV", "production")
templates.env.globals["static_v"] = (
    os.getenv("RELEASE_SHA") if app_env == "production" else str(int(time.time()))
)
templates.env.globals["app_env"] = app_env


def _first_defined_value(record: dict, keys: list[str], fallback=None):
    for key in keys:
        value = record.get(key)
        if value not in (None, ""):
            return value
    return fallback


def _normalize_text(value) -> str:
    return str(value or "").strip().lower()


logger = logging.getLogger("uvicorn.error")

INTERNAL_ERROR = "Bei der Verarbeitung ist ein Fehler aufgetreten. Bitte versuche es erneut."
BACKEND_UNREACHABLE = "Der Dienst ist gerade nicht erreichbar. Bitte versuche es später erneut."


def internal_error(exc: BaseException) -> JSONResponse:
    """500 ohne Exception-Text: Ausnahmen enthalten Backend-URLs, Hostnamen und Interna.
    Die Details stehen mit derselben Fehler-ID im Serverlog."""
    error_id = secrets.token_hex(4)
    cause = exc if isinstance(exc, httpx.HTTPError) else exc.__cause__
    message = BACKEND_UNREACHABLE if isinstance(cause, httpx.RequestError) else INTERNAL_ERROR
    logger.error("API-Fehler %s: %r", error_id, exc, exc_info=exc)
    return JSONResponse(content={"error": f"{message} (Fehler-ID {error_id})", "error_id": error_id}, status_code=500)


def _error_content_from_response(response: httpx.Response) -> dict:
    """Fehlerkoerper der SD-API weiterreichen (strukturiert, ohne Interna). Kein JSON (z. B.
    Proxy-Fehlerseite): nur ein neutraler Text, nie der rohe Antworttext."""
    try:
        payload = response.json()
        if isinstance(payload, dict):
            return payload
        return {"detail": payload}
    except Exception:
        return {"detail": "Die Anfrage ist fehlgeschlagen."}


def _coerce_int(value):
    try:
        return int(str(value).strip())
    except (TypeError, ValueError, AttributeError):
        return None


def _coerce_bool(value, default: bool = False) -> bool:
    if isinstance(value, bool):
        return value
    normalized = _normalize_text(value)
    if normalized in {"1", "true", "yes", "y", "on"}:
        return True
    if normalized in {"0", "false", "no", "n", "off"}:
        return False
    return default


def _normalize_session_role(role: dict | None, *, default_type: str | None = None) -> dict | None:
    if not isinstance(role, dict):
        return None

    role_id = _coerce_int(role.get("role_id", role.get("id")))
    if role_id is None:
        return None

    assignment_status = str(role.get("assignment_status") or role.get("status") or "").strip().upper()
    is_assignment_active = assignment_status in {"", "ACTIVE"}

    return {
        "role_id": role_id,
        "name": str(role.get("name") or role.get("role_name") or "").strip(),
        "role_type": str(role.get("role_type") or role.get("type") or default_type or "").strip().upper(),
        "assignment_status": assignment_status,
        "process_id": _coerce_int(role.get("process_id")),
        "is_active": bool(role.get("is_active", role.get("active", True))) and is_assignment_active,
    }


def _normalize_session_user(user_data: dict | None) -> dict:
    payload = dict(user_data or {})
    primary_role = _normalize_session_role(payload.get("primary_role"), default_type="PRIMARY")

    secondary_roles = []
    for role in payload.get("secondary_roles") or []:
        normalized_role = _normalize_session_role(role, default_type="SECONDARY")
        if normalized_role and normalized_role["is_active"]:
            secondary_roles.append(normalized_role)

    payload["user_id"] = _coerce_int(payload.get("user_id"))
    payload["pnr"] = str(payload.get("pnr") or "").strip()
    payload["first_name"] = str(payload.get("first_name") or "").strip()
    payload["last_name"] = str(payload.get("last_name") or "").strip()
    payload["racf"] = str(payload.get("racf") or "").strip()
    payload["is_active"] = bool(payload.get("is_active", True))
    payload["primary_role"] = primary_role if primary_role and primary_role["is_active"] else None
    payload["secondary_roles"] = secondary_roles
    return payload


def _extract_event_records(payload) -> list[dict]:
    if isinstance(payload, list):
        return [item for item in payload if isinstance(item, dict)]

    if isinstance(payload, dict):
        for key in ("events", "items", "results", "data"):
            value = payload.get(key)
            if isinstance(value, list):
                return [item for item in value if isinstance(item, dict)]

    return []


def _normalize_event_record(event: dict) -> dict:
    scheduled_at = _first_defined_value(event, ["scheduled_at", "scheduled_for", "planned_at"], None)
    executed_at = _first_defined_value(event, ["executed_at", "processed_at", "last_processed_at"], None)
    display_at = scheduled_at or executed_at

    return {
        "title": str(_first_defined_value(event, ["title", "event_title", "name"], "") or "").strip(),
        "description": str(_first_defined_value(event, ["description", "detail", "message"], "") or "").strip(),
        "event_type": str(_first_defined_value(event, ["event_type", "type"], "") or "").strip().upper(),
        "event_status": str(_first_defined_value(event, ["event_status", "status"], "") or "").strip().upper(),
        "blocks_process_completion": _coerce_bool(event.get("blocks_process_completion")),
        "scheduled_at": scheduled_at,
        "executed_at": executed_at,
        "display_at": display_at,
        "user_id": _coerce_int(_first_defined_value(event, ["user_id", "target_user_id"])),
        "process_id": _coerce_int(event.get("process_id")),
        "role_id": _coerce_int(event.get("role_id")),
        # Optionale Zusatzfelder der SD-API (Anfrage: docs/backend-request-event-summary.md).
        "role_name": str(event.get("role_name") or "").strip() or None,
        "process_type": str(event.get("process_type") or "").strip().upper() or None,
        "user_name": str(event.get("user_name") or "").strip() or None,
    }


def _normalize_events_payload(payload) -> list[dict]:
    return [_normalize_event_record(event) for event in _extract_event_records(payload)]


def _get_task_backlog_identifier(task: dict) -> str | None:
    value = _first_defined_value(task, ["backlog_identifier"])
    if value is None:
        return None
    normalized = str(value).strip()
    return normalized if normalized else None


def _task_backlog_is_visible_to_user(task: dict, authz: AuthorizationContext) -> bool:
    if authz.has_all_backlog_access:
        return True
    identifier = _get_task_backlog_identifier(task)
    if identifier is None:
        return authz.has_permission("SOFA-PAGE-TODO")
    return identifier in authz.accessible_backlogs


def _build_template_context(
    request: Request,
    user: dict | None = None,
    authz: AuthorizationContext | None = None,
    **extra,
) -> dict:
    resolved_authz = authz or (
        build_authorization_context_from_user(user, user.get("sofa_permissions")) if user else None
    )
    state = request_session(request)
    context = {
        "request": request,
        "user": user,
        "authz": get_authz_payload_for_template(resolved_authz),
        # Fuer <meta name="csrf-token"> und das Logout-Formular; JS sendet es als X-CSRF-Token.
        "csrf_token": state.csrf_token if state is not None else "",
        # Fuer Aktivitaetsmeldung, Ablaufhinweise und Wiederanmeldung im Tab (static/js/session.js).
        "session_client": {
            "user_id": user.get("user_id"),
            "pnr": user.get("pnr") or "",
            "info": public_session_info(state.info),
        } if state is not None and user else None,
    }
    # Admin › Kontrollsystem (echte Seite); die Mock-Seiten setzen controls_nav selbst.
    context["controls_nav"] = controls_nav(resolved_authz)
    context.update(extra)
    return context


def _task_is_visible_to_user(task: dict, authz: AuthorizationContext) -> bool:
    if not _task_backlog_is_visible_to_user(task, authz):
        return False

    return True


def _filter_tasks_for_scope(tasks: list[dict], authz: AuthorizationContext) -> list[dict]:
    return [task for task in tasks if _task_is_visible_to_user(task, authz)]


async def _get_relevant_task_or_raise(task_id: int, authz: AuthorizationContext) -> dict:
    tasks = await api_client.list_tasks()
    for task in tasks:
        if str(task.get("task_id")) != str(task_id):
            continue
        if _task_is_visible_to_user(task, authz):
            return task

    raise HTTPException(
        status_code=403,
        detail={"code": "task_scope_denied", "message": "Kein Zugriff auf diesen Task oder dessen Backlog."},
    )
