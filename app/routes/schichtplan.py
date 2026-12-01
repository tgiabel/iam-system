"""SOFA-Proxy des Schichtplans (SD-API docs/schichtplan-contract.md): nur lesen, Person aus der Sitzung.

Weitergereicht werden allein die wiederholbaren `person`-Filter, unverändert und in ihrer Reihenfolge.
Status und Body der SD-API gehen unverändert zurück, damit die Seite deren Fehlercodes unterscheiden kann.
"""
import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response

from app.api_client import api_client
from app.authz import AuthorizationContext, require_login

router = APIRouter(prefix="/reporting/schichtplan")
REPORT = "SOFA-RPRT-SCHICHTPLAN"
NO_STORE = {"Cache-Control": "no-store"}


def authorize(authz: AuthorizationContext) -> None:
    if not authz.has_permission(REPORT):
        raise HTTPException(status_code=403, headers=NO_STORE,
                            detail={"code": "permission_denied", "message": f"Berechtigung {REPORT} erforderlich."})
    if not authz.user_id:
        raise HTTPException(status_code=401, headers=NO_STORE, detail="Keine aktive Identität.")


@router.get("")
async def schichtplan(request: Request, authz=Depends(require_login)):
    authorize(authz)
    params = [(key, value) for key, value in request.query_params.multi_items() if key == "person"]
    try:
        response = await api_client.schichtplan_request(params=params)
    except httpx.HTTPStatusError as exc:
        response = exc.response
    except Exception:
        raise HTTPException(status_code=502, headers=NO_STORE,
                            detail="Schichtplan konnte nicht geladen werden.") from None
    return Response(content=response.content, status_code=response.status_code,
                    media_type=response.headers.get("content-type", "application/json"), headers=NO_STORE)
