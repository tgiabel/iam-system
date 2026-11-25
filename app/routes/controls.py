"""BFF des Kontrollsystems: /api/controls/* -> SD-API /sofa/controls/* (Contract: SD-API-Plan Abschnitt 9.0).

Die SD-API prueft Sichtbarkeit und Rechte selbst (Pruefer, Vertretung, SOFA-PAGE-CTRL, SOFA-FN-CTRL-ADMIN); SOFA
verlangt nur die Anmeldung und reicht Status und Fehlerkoerper unveraendert durch. Nur ausdrueckliche Routen, damit
kein Pfad aus dem Browser andere SD-API-Routen erreicht.
Seiten, Sichtbarkeit und Schalter: app/controls_access.py.
"""
from __future__ import annotations

import httpx
from fastapi import APIRouter, Body, Depends, File, Form, Request, UploadFile
from fastapi.responses import JSONResponse, Response

from app.api_client import api_client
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
