"""Hardware-BFF: feste Inventarrouten, verifizierte Sitzung und zentrale CSRF-Prüfung."""
import re

import httpx
from fastapi import APIRouter, Body, Depends, HTTPException, Request
from fastapi.responses import JSONResponse, Response

from app.api_client import api_client
from app.authz import require_permission
from app.routes.shared import (
    _build_template_context, _error_content_from_response, internal_error, templates,
)

router = APIRouter(include_in_schema=False)
read_access = require_permission("SOFA-PAGE-HW")
edit_access = require_permission("SOFA-FN-HW-EDIT")
NO_STORE = {"Cache-Control": "no-store"}
FILTERS = {
    "categories": set(),
    "models": {"category_code", "is_active", "q", "limit", "offset"},
    "assets": {"category_code", "status", "holder_type", "mobile_role", "q", "limit", "offset"},
    "assets/overview": set(),
    "stock/balances": {"category_code", "model_id", "limit", "offset"},
    "stock/overview": set(),
    "stock/movements": {"category_code", "model_id", "holder_type", "movement_type", "limit", "offset"},
}
WRITE_PATHS = {
    "POST": r"(?:models|assets|stock/(?:movements|corrections)|assets/[1-9][0-9]*/(?:identifier|move|deactivate|reactivate|archive))",
    "PATCH": r"(?:models|assets)/[1-9][0-9]*",
}


async def forward(method, path, *, params=None, payload=None):
    try:
        response = await api_client.hardware_request(method, path, params=params, payload=payload)
    except httpx.HTTPStatusError as exc:
        return JSONResponse(_error_content_from_response(exc.response), status_code=exc.response.status_code,
                            headers=NO_STORE)
    except Exception as exc:
        failure = internal_error(exc)
        if method != "GET":
            return JSONResponse({"detail": {
                "code": "hardware_write_uncertain",
                "message": "Das Ergebnis konnte nicht bestätigt werden. Bestand und Verlauf vor einer weiteren Änderung prüfen.",
            }}, status_code=502, headers=NO_STORE)
        failure.headers.update(NO_STORE)
        return failure
    # Unveränderte JSON-Zahlen: Mengen und Journalrevisionen können unsigned BIGINT sein.
    return Response(content=response.content, status_code=response.status_code,
                    media_type="application/json", headers=NO_STORE)


@router.get("/hardware")
async def page(request: Request, authz=Depends(read_access)):
    return templates.TemplateResponse("admin/hardware.html", _build_template_context(
        request, user=authz.raw_user, authz=authz,
        hardware_can_edit=authz.has_permission("SOFA-FN-HW-EDIT")), headers=NO_STORE)


@router.get("/api/hardware/{path:path}")
async def read(path: str, request: Request, authz=Depends(read_access)):
    allowed = FILTERS.get(path)
    if allowed is None:
        if re.fullmatch(r"(?:assets|models)/[1-9][0-9]*/events", path):
            allowed = {"limit", "offset"}
        elif re.fullmatch(r"assets/[1-9][0-9]*", path):
            allowed = set()
        else:
            raise HTTPException(404, "Unbekannter Inventarabruf.")
    params = [(key, value) for key, value in request.query_params.multi_items() if key in allowed]
    return await forward("GET", path, params=params)


@router.api_route("/api/hardware/{path:path}", methods=["POST", "PATCH"], dependencies=[Depends(read_access)])
async def write(path: str, request: Request, payload: dict = Body(...), authz=Depends(edit_access)):
    if not re.fullmatch(WRITE_PATHS[request.method], path):
        raise HTTPException(404, "Unbekannte Inventaraktion.")
    # Fachvalidierung inklusive unbekannter Felder bleibt bei der SD-API.
    return await forward(request.method, path, payload=payload)
