"""BFF des Kontrollsystems: /api/controls/* -> SD-API /sofa/controls/* (Contract: SD-API-Plan Abschnitt 9.0).

Die SD-API prueft Sichtbarkeit und Rechte selbst (Pruefer, Vertretung, SOFA-PAGE-CTRL, SOFA-FN-CTRL-ADMIN); SOFA
verlangt nur die Anmeldung und reicht Status und Fehlerkoerper unveraendert durch. Nur ausdrueckliche Routen, damit
kein Pfad aus dem Browser andere SD-API-Routen erreicht.
Seiten, Sichtbarkeit und Schalter: app/controls_access.py.
"""
from __future__ import annotations

from urllib.parse import quote

import httpx
from fastapi import APIRouter, Body, Depends, File, Form, Request, UploadFile
from fastapi.responses import JSONResponse, Response

from app import controls_evidence
from app.api_client import CONTROLS_UPLOAD_TIMEOUT_SECONDS, api_client
from app.authz import AuthorizationContext, require_login
from app.routes.shared import _error_content_from_response, internal_error

router = APIRouter(prefix="/controls", include_in_schema=False)

NO_STORE = {"Cache-Control": "no-store"}
# Grenze der SD-API (Plan 10.1). Ein Byte mehr lesen, damit die SD-API die Grenze meldet, ohne alles zu laden.
UPLOAD_MAX_BYTES = 5 * 1024 * 1024


def _no_identity() -> JSONResponse:
    return JSONResponse({"detail": {"code": "no_identity", "message": "Keine aktive Identität."}}, status_code=401)


def _api_error(exc: httpx.HTTPStatusError) -> JSONResponse:
    return JSONResponse(_error_content_from_response(exc.response), status_code=exc.response.status_code,
                        headers=NO_STORE)


async def _forward(method: str, path: str, authz: AuthorizationContext, *, params=None, payload=None, status: int = 200):
    if not authz.user_id:
        return _no_identity()
    try:
        data = await api_client.controls_request(method, path, authz.user_id, params=params, payload=payload)
    except httpx.HTTPStatusError as exc:
        return _api_error(exc)
    except Exception as exc:
        return internal_error(exc)
    return JSONResponse(data, status_code=status, headers=NO_STORE)


def _query(request: Request, *keys: str) -> dict:
    return {key: request.query_params[key] for key in keys if request.query_params.get(key)}


# ---------- B1: Liste, Lauf, Positionen, manueller Ausloeser ----------

@router.get("/runs")
async def runs(request: Request, authz=Depends(require_login)):
    return await _forward("GET", "/runs", authz, params=_query(request, "from", "to"))


@router.get("/runs/{run_id}")
async def run_detail(run_id: int, authz=Depends(require_login)):
    return await _forward("GET", f"/runs/{run_id}", authz)


@router.get("/runs/{run_id}/items")
async def run_items(run_id: int, authz=Depends(require_login)):
    return await _forward("GET", f"/runs/{run_id}/items", authz)


@router.post("/runs")
async def trigger_run(payload: dict = Body(...), authz=Depends(require_login)):
    return await _forward("POST", "/runs", authz, payload=payload, status=201)


# ---------- B2: Matrix und Aenderungsprotokoll ----------

@router.get("/config")
async def config(authz=Depends(require_login)):
    return await _forward("GET", "/config", authz)


@router.put("/config")
async def config_update(payload: dict = Body(...), authz=Depends(require_login)):
    return await _forward("PUT", "/config", authz, payload=payload)


@router.get("/config/logs")
async def config_logs(request: Request, authz=Depends(require_login)):
    return await _forward("GET", "/config/logs", authz, params=_query(request, "subject_key", "offset", "limit"))


# ---------- B3: Benutzerliste der Systemkontrolle ----------

@router.post("/runs/{run_id}/upload")
async def upload_list(run_id: int, file: UploadFile = File(...), list_date: str = Form(""), replace: bool = Form(False),
                      authz=Depends(require_login)):
    if not authz.user_id:
        return _no_identity()
    content = await file.read(UPLOAD_MAX_BYTES + 1)
    try:
        data = await api_client.controls_upload(run_id, authz.user_id, filename=file.filename or "",
                                                content=content,
                                                content_type=file.content_type or "application/octet-stream",
                                                list_date=list_date, replace=replace)
    except httpx.HTTPStatusError as exc:
        return _api_error(exc)
    except Exception as exc:
        return internal_error(exc)
    return JSONResponse(data, headers=NO_STORE)


@router.get("/runs/{run_id}/upload")
async def download_list(run_id: int, authz=Depends(require_login)):
    """Original der Liste unveraendert, Dateiname aus der SD-API (ASCII-Ersatz plus filename*)."""
    if not authz.user_id:
        return _no_identity()
    try:
        response = await api_client.controls_download(f"/runs/{run_id}/upload", authz.user_id)
    except httpx.HTTPStatusError as exc:
        return _api_error(exc)
    except Exception as exc:
        return internal_error(exc)
    headers = {**NO_STORE, "X-Content-Type-Options": "nosniff"}
    if response.headers.get("content-disposition"):
        headers["Content-Disposition"] = response.headers["content-disposition"]
    return Response(response.content, media_type=response.headers.get("content-type", "application/octet-stream"),
                    headers=headers)


# ---------- B4: Bewerten, Auffaelligkeit, Abschluss, Nachweis, Aufgabenverlauf ----------

@router.put("/runs/{run_id}/items/{item_id}/decision")
async def decide(run_id: int, item_id: int, payload: dict = Body(...), authz=Depends(require_login)):
    return await _forward("PUT", f"/runs/{run_id}/items/{item_id}/decision", authz, payload=payload)


@router.delete("/runs/{run_id}/items/{item_id}/decision")
async def undecide(run_id: int, item_id: int, authz=Depends(require_login)):
    return await _forward("DELETE", f"/runs/{run_id}/items/{item_id}/decision", authz)


@router.post("/runs/{run_id}/decisions/bulk")
async def decide_bulk(run_id: int, payload: dict = Body(...), authz=Depends(require_login)):
    return await _forward("POST", f"/runs/{run_id}/decisions/bulk", authz, payload=payload)


@router.put("/runs/{run_id}/items/{item_id}/flag")
async def flag(run_id: int, item_id: int, payload: dict = Body(...), authz=Depends(require_login)):
    return await _forward("PUT", f"/runs/{run_id}/items/{item_id}/flag", authz, payload=payload)


@router.delete("/runs/{run_id}/items/{item_id}/flag")
async def unflag(run_id: int, item_id: int, authz=Depends(require_login)):
    return await _forward("DELETE", f"/runs/{run_id}/items/{item_id}/flag", authz)


@router.post("/runs/{run_id}/complete")
async def complete(run_id: int, payload: dict | None = Body(default=None), authz=Depends(require_login)):
    return await _forward("POST", f"/runs/{run_id}/complete", authz, payload=payload or {})


@router.get("/runs/{run_id}/evidence")
async def evidence(run_id: int, authz=Depends(require_login)):
    return await _forward("GET", f"/runs/{run_id}/evidence", authz)


@router.get("/runs/{run_id}/items/{item_id}/tasks/{task_id}/logs")
async def task_logs(run_id: int, item_id: int, task_id: int, authz=Depends(require_login)):
    return await _forward("GET", f"/runs/{run_id}/items/{item_id}/tasks/{task_id}/logs", authz)


@router.get("/runs/{run_id}/evidence.zip")
async def evidence_archive(run_id: int, authz=Depends(require_login)):
    """Archivierter Nachweis (Backend-Request 11): ZIP aus GET …/evidence und der Originalliste GET …/upload."""
    if not authz.user_id:
        return _no_identity()
    try:
        data = await api_client.controls_request("GET", f"/runs/{run_id}/evidence", authz.user_id,
                                                 timeout=CONTROLS_UPLOAD_TIMEOUT_SECONDS)
        run = data["run"]
        if run.get("status") != "COMPLETED":
            return JSONResponse({"detail": {"code": "run_not_completed",
                                            "message": "Die Kontrolle ist noch nicht abgeschlossen."}},
                                status_code=409, headers=NO_STORE)
        upload = None
        if run.get("upload"):
            original = await api_client.controls_download(f"/runs/{run_id}/upload", authz.user_id)
            upload = (run["upload"].get("filename") or "liste", original.content)
        filename, content = controls_evidence.build_archive(data, upload)
    except httpx.HTTPStatusError as exc:
        return _api_error(exc)
    except Exception as exc:
        return internal_error(exc)
    return Response(content, media_type="application/zip",
                    headers={**NO_STORE, "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"})


# ---------- B5: Mitwirkung und Erinnerung (Mails nur mit CONTROL_MAILS_ENABLED, sonst 503 mail_disabled) ----------

@router.post("/runs/{run_id}/assist")
async def assist(run_id: int, payload: dict = Body(...), authz=Depends(require_login)):
    return await _forward("POST", f"/runs/{run_id}/assist", authz, payload=payload)


@router.post("/runs/{run_id}/items/{item_id}/task-reminder")
async def task_reminder(run_id: int, item_id: int, payload: dict | None = Body(default=None), authz=Depends(require_login)):
    return await _forward("POST", f"/runs/{run_id}/items/{item_id}/task-reminder", authz, payload=payload or {})


# ---------- Archiv der alten IKS-Berichte (Plan 9.0, Nachtrag zu E1; Rechte prueft die SD-API: SOFA-PAGE-CTRL) ----------

ARCHIVE_EXPORTS = ("html", "csv", "json")
ARCHIVE_PAGE_MAX = 200


@router.get("/archive")
async def archive(offset: int = 0, limit: int = ARCHIVE_PAGE_MAX, authz=Depends(require_login)):
    if not authz.user_id:
        return _no_identity()
    try:
        data = await api_client.list_iks_reports(authz.user_id, offset=max(0, offset),
                                                 limit=min(max(1, limit), ARCHIVE_PAGE_MAX))
    except httpx.HTTPStatusError as exc:
        return _api_error(exc)
    except Exception as exc:
        return internal_error(exc)
    return JSONResponse(data, headers=NO_STORE)


@router.get("/archive/{report_id}/exports/{export_format}")
async def archive_export(report_id: str, export_format: str, authz=Depends(require_login)):
    if not authz.user_id:
        return _no_identity()
    export_format = export_format.lower()
    if export_format not in ARCHIVE_EXPORTS:
        return JSONResponse({"detail": {"code": "export_invalid", "message": "Unbekanntes Exportformat."}},
                            status_code=404, headers=NO_STORE)
    try:
        upstream = await api_client.download_iks_report_export(authz.user_id, report_id, export_format)
    except httpx.HTTPStatusError as exc:
        return _api_error(exc)
    except Exception as exc:
        return internal_error(exc)
    headers = {**NO_STORE, "X-Content-Type-Options": "nosniff"}
    if upstream.headers.get("content-disposition"):
        headers["Content-Disposition"] = upstream.headers["content-disposition"]
    return Response(upstream.content, media_type=upstream.headers.get("content-type", "application/octet-stream"),
                    headers=headers)
