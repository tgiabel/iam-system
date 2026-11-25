"""Mock-BFF fuer das Kontrollsystem. Wird nur in der Entwicklungsinstanz eingebunden (app/main.py).

Die Pfade entsprechen den kuenftigen BFF-Routen unter /api/controls (Proxy auf /sofa/controls);
die Seite tauscht nur das Praefix.
"""
from urllib.parse import quote

from fastapi import APIRouter, Body, Depends, File, Form, Query, UploadFile  # type: ignore
from fastapi.responses import JSONResponse, Response  # type: ignore

from app import control_config_mock as config_mock
from app import control_system_mock as mock
from app.authz import require_login

router = APIRouter(prefix="/controls-mock", include_in_schema=False)

NO_STORE = {"Cache-Control": "no-store"}


def _error(status: int, code: str, message: str, **extra) -> JSONResponse:
    return JSONResponse({"detail": {"code": code, "message": message, **extra}}, status_code=status, headers=NO_STORE)


def _call(action, *args, status: int = 200):
    try:
        return JSONResponse(action(*args), status_code=status, headers=NO_STORE)
    except mock.MockError as error:
        return _error(error.status, error.code, error.message, **error.extra)


def _file(action, *args) -> Response:
    try:
        filename, content = action(*args)
    except mock.MockError as error:
        return _error(error.status, error.code, error.message)
    disposition = f"attachment; filename*=UTF-8''{quote(filename)}"
    media = "text/csv" if filename.endswith(".csv") else "application/zip" if filename.endswith(".zip") else "application/octet-stream"
    return Response(content, media_type=media,
                    headers={**NO_STORE, "Content-Disposition": disposition})


def _scenario(value: str) -> str:
    return value if value in mock.PERSONAS else "akademie"


@router.get("/config")
def config(scenario: str = Query("admin"), authz=Depends(require_login)):
    return _call(config_mock.get_config, _scenario(scenario))


@router.put("/config")
def config_update(payload: dict = Body(...), scenario: str = Query("admin"), authz=Depends(require_login)):
    return _call(config_mock.put_config, _scenario(scenario), payload)


@router.get("/config/logs")
def config_logs(scenario: str = Query("admin"), offset: int = Query(0), limit: int = Query(50),
                authz=Depends(require_login)):
    return _call(config_mock.get_logs, _scenario(scenario), offset, limit)


@router.get("/runs")
def runs(scenario: str = Query("akademie"), authz=Depends(require_login)):
    return JSONResponse(mock.list_runs(_scenario(scenario)), headers=NO_STORE)


@router.get("/runs/{run_id}")
def run(run_id: int, scenario: str = Query("akademie"), authz=Depends(require_login)):
    detail = mock.run_detail(_scenario(scenario), run_id)
    if detail is None:
        return _error(404, "run_not_found", "Kontrolle nicht gefunden.")
    return JSONResponse(detail, headers=NO_STORE)


@router.post("/runs")
def trigger(payload: dict = Body(...), scenario: str = Query("akademie"), authz=Depends(require_login)):
    try:
        head = mock.trigger_run(_scenario(scenario), payload.get("control_type"), payload.get("subject_id"))
    except PermissionError:
        return _error(403, "forbidden", "Keine Berechtigung.")
    except LookupError:
        return _error(404, "subject_not_found", "Kontrollgegenstand nicht gefunden.")
    except FileExistsError:
        return _error(409, "run_exists", "Die Kontrolle wurde gerade erzeugt.")
    return JSONResponse(head, status_code=201, headers=NO_STORE)


@router.get("/runs/{run_id}/items")
def items(run_id: int, scenario: str = Query("akademie"), authz=Depends(require_login)):
    return _call(mock.run_items, _scenario(scenario), run_id)


@router.put("/runs/{run_id}/items/{item_id}/decision")
def decide(run_id: int, item_id: int, payload: dict = Body(...), scenario: str = Query("akademie"),
           authz=Depends(require_login)):
    return _call(mock.decide, _scenario(scenario), run_id, item_id, payload)


@router.delete("/runs/{run_id}/items/{item_id}/decision")
def undecide(run_id: int, item_id: int, scenario: str = Query("akademie"), authz=Depends(require_login)):
    return _call(mock.undecide, _scenario(scenario), run_id, item_id)


@router.post("/runs/{run_id}/decisions/bulk")
def decide_bulk(run_id: int, payload: dict = Body(...), scenario: str = Query("akademie"), authz=Depends(require_login)):
    return _call(mock.decide_bulk, _scenario(scenario), run_id, payload)


@router.post("/runs/{run_id}/assist")
def assist(run_id: int, payload: dict = Body(...), scenario: str = Query("akademie"), authz=Depends(require_login)):
    return _call(mock.assist, _scenario(scenario), run_id, payload)


@router.put("/runs/{run_id}/items/{item_id}/flag")
def flag(run_id: int, item_id: int, payload: dict = Body(...), scenario: str = Query("akademie"),
         authz=Depends(require_login)):
    return _call(mock.flag, _scenario(scenario), run_id, item_id, payload)


@router.delete("/runs/{run_id}/items/{item_id}/flag")
def unflag(run_id: int, item_id: int, scenario: str = Query("akademie"), authz=Depends(require_login)):
    return _call(mock.unflag, _scenario(scenario), run_id, item_id)


@router.get("/runs/{run_id}/items/{item_id}/tasks/{task_id}/logs")
def task_logs(run_id: int, item_id: int, task_id: int, scenario: str = Query("akademie"), authz=Depends(require_login)):
    return _call(mock.task_logs, _scenario(scenario), run_id, item_id, task_id)


@router.post("/runs/{run_id}/items/{item_id}/task-reminder")
def task_reminder(run_id: int, item_id: int, payload: dict = Body(default={}), scenario: str = Query("akademie"),
                  authz=Depends(require_login)):
    return _call(mock.task_reminder, _scenario(scenario), run_id, item_id, payload)


@router.post("/runs/{run_id}/upload")
async def upload(run_id: int, file: UploadFile = File(...), list_date: str = Form(""), replace: bool = Form(False),
                 scenario: str = Query("akademie"), authz=Depends(require_login)):
    content = await file.read(mock.items_mock.MAX_BYTES + 1)
    return _call(mock.upload, _scenario(scenario), run_id, file.filename or "", content, list_date, replace)


@router.get("/runs/{run_id}/upload")
def upload_original(run_id: int, scenario: str = Query("akademie"), authz=Depends(require_login)):
    return _file(mock.upload_original, _scenario(scenario), run_id)


@router.get("/runs/{run_id}/evidence")
def evidence(run_id: int, scenario: str = Query("akademie"), authz=Depends(require_login)):
    return _call(mock.evidence, _scenario(scenario), run_id)


@router.get("/runs/{run_id}/evidence.zip")
def evidence_archive(run_id: int, scenario: str = Query("akademie"), authz=Depends(require_login)):
    return _file(mock.evidence_archive, _scenario(scenario), run_id)


@router.post("/runs/{run_id}/complete")
def complete(run_id: int, payload: dict = Body(default={}), scenario: str = Query("akademie"),
             authz=Depends(require_login)):
    return _call(mock.complete, _scenario(scenario), run_id, (payload or {}).get("comment"))


@router.get("/runs/{run_id}/sample")
def sample(run_id: int, variant: str = Query("valid"), scenario: str = Query("akademie"), authz=Depends(require_login)):
    """Nur Mock: Beispielliste zum Ausprobieren des Uploads."""
    return _file(mock.sample_list, _scenario(scenario), run_id, variant)
