"""Wer das Kontrollsystem sieht und wo es schon gegen die echte SD-API laeuft (SD-API-Plan 9.0, U1)."""
from __future__ import annotations

import os

from app.authz import AuthorizationContext

PAGE = "SOFA-PAGE-CTRL"
ADMIN = "SOFA-FN-CTRL-ADMIN"


def controls_live() -> bool:
    """Bis die SD-API das Kontrollsystem in Prod liefert: nur die Entwicklungsinstanz (sd-api-dev) oder CONTROLS_LIVE=1.
    Sonst bleibt /iks beim IKS-Werkzeug (/reports/iks)."""
    return os.getenv("CONTROLS_LIVE") == "1" or os.getenv("APP_ENV", "production") == "development"


def can_see_controls(authz: AuthorizationContext | None) -> bool:
    """Admin › Kontrollsystem: Inhaber einer Pruef- oder Vertretungsrolle und SOFA-PAGE-CTRL."""
    return bool(authz and (authz.control_reviewer or authz.has_permission(PAGE)))


def controls_nav(authz: AuthorizationContext | None) -> dict | None:
    """Menueeintrag der echten Seite. Den Zaehler (control_count, SD-API B4) setzt der Poll im Browser nach."""
    if not (controls_live() and can_see_controls(authz)):
        return None
    return {"href": "/iks", "count": authz.control_count, "live": True}


def page_context(authz: AuthorizationContext) -> dict:
    # has_config: die Matrix (/iks/config) kommt mit SD-API B2; bis dahin kein Knopf „Konfiguration“.
    return {"mock": None, "can_view_all": authz.has_permission(PAGE), "can_admin": authz.has_permission(ADMIN),
            "has_config": False}


def run_page_context(authz: AuthorizationContext) -> dict:
    user = authz.raw_user or {}
    name = " ".join(part for part in (user.get("first_name"), user.get("last_name")) if part)
    return {**page_context(authz), "me": {"id": authz.user_id, "name": name},
            "can_edit_accounts": authz.has_permission("SOFA-FN-EDITACC"),
            "backlogs": sorted(b for b in authz.accessible_backlogs if b != "SOFA-BKLG-ALL"),
            "all_backlogs": authz.has_all_backlog_access}
