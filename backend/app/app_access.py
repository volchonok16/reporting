from __future__ import annotations

from fastapi import Depends, Header, HTTPException, Request
from sqlalchemy.orm import Session

from app.auth_sessions import get_session_with_meta
from app.db import get_db

FULL_APP_ROLE = "full"
ROADMAP_APP_ROLE = "roadmap"
ROADMAP_DIGITAL_BOARD_CODE = "digital_streams_b2b"

# Эндпоинты, доступные при must_change_password (смена пароля / статус / выход).
_PASSWORD_CHANGE_ALLOW_SUFFIXES = (
    "/api/auth/status",
    "/api/auth/logout",
    "/api/auth/defaults",
    "/api/profile",
    "/api/org/profile",
)


def normalize_app_role(value: str | None) -> str:
    if value == ROADMAP_APP_ROLE:
        return ROADMAP_APP_ROLE
    return FULL_APP_ROLE


def is_roadmap_role(role: str | None) -> bool:
    return normalize_app_role(role) == ROADMAP_APP_ROLE


def is_voice_only(meta: dict | None) -> bool:
    """Пользователь с галочкой Voice сервисы — только вкладка Voice."""
    if not meta:
        return False
    value = meta.get("voice_only")
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "yes"}
    return bool(value)


def sync_board_denied_reason(role: str | None, board_code: str | None) -> str | None:
    if not is_roadmap_role(role):
        return None
    if board_code != ROADMAP_DIGITAL_BOARD_CODE:
        return "Доступна только синхронизация доски Digital Streams B2b"
    return None


def can_manage_org(meta: dict) -> bool:
    """PAT, legacy app_user (full) без org_user, org admin / superadmin."""
    auth_mode = meta.get("auth_mode")
    app_role = meta.get("app_role") or FULL_APP_ROLE
    org_user_role = meta.get("org_user_role")
    return (
        auth_mode == "pat"
        or (auth_mode == "app_user" and app_role == FULL_APP_ROLE and org_user_role is None)
        or org_user_role in {"admin", "superadmin"}
    )


def is_superadmin_user(meta: dict | None) -> bool:
    """Суперадминистратор: org_user.role = 1000 (только через БД)."""
    if not meta:
        return False
    return meta.get("org_user_role") == "superadmin"


def is_admin_user(meta: dict) -> bool:
    """Администратор приложения: PAT, org admin или superadmin."""
    return (
        meta.get("auth_mode") == "pat"
        or meta.get("org_user_role") in {"admin", "superadmin"}
    )


def ensure_page_access(db: Session, meta: dict, page_key: str) -> None:
    """Проверка доступа к вкладке.

    - Voice-only: только Voice (суперадмин — исключение, все разделы).
    - Планирование: только при явном гранте в `org_user_page_access` (или админ/PAT).
    - «Другие пользователи» или пользователи с явным списком вкладок (не только planning):
      только разрешённые вкладки.
    """
    if is_superadmin_user(meta):
        return
    if is_voice_only(meta):
        if page_key == "voice":
            return
        raise HTTPException(status_code=403, detail="Доступен только раздел Voice.")
    org_user_id = meta.get("org_user_id")
    if not org_user_id:
        return

    from app.app_page_service import get_user_allowed_page_keys, is_other_user_employee
    from app.org_service import get_employee_for_org_user

    if page_key == "planning":
        if can_manage_org(meta):
            return
        allowed = get_user_allowed_page_keys(db, int(org_user_id))
        if "planning" not in allowed:
            raise HTTPException(status_code=403, detail="Нет доступа к разделу Планирование.")
        return

    employee = get_employee_for_org_user(db, int(org_user_id))
    allowed = get_user_allowed_page_keys(db, int(org_user_id))
    restricted = is_other_user_employee(employee) or any(key != "planning" for key in allowed)
    if not restricted:
        return

    if page_key not in allowed:
        raise HTTPException(status_code=403, detail="Нет доступа к этому разделу.")


def has_planning_access(db: Session, meta: dict) -> bool:
    """UI-флаг: админ/PAT или явный доступ к вкладке planning."""
    if is_voice_only(meta):
        return False
    if can_manage_org(meta):
        return True
    org_user_id = meta.get("org_user_id")
    if not org_user_id:
        return False
    from app.app_page_service import get_user_allowed_page_keys

    return "planning" in get_user_allowed_page_keys(db, int(org_user_id))


def can_export_zni(db: Session, meta: dict) -> bool:
    """Excel-выгрузка ЗНИ: админ/PAT или org_user.can_export_zni."""
    if is_voice_only(meta) and not is_superadmin_user(meta):
        return False
    if can_manage_org(meta):
        return True
    org_user_id = meta.get("org_user_id")
    if not org_user_id:
        return False
    from app.org_models import OrgUser

    user = db.get(OrgUser, int(org_user_id))
    return bool(user is not None and getattr(user, "can_export_zni", False))


def ensure_password_change_allowed(meta: dict, request: Request | None = None) -> None:
    """Блокирует API, пока не сменён временный пароль (кроме allowlist)."""
    if not meta.get("must_change_password"):
        return
    path = (request.url.path if request is not None else "").rstrip("/") or "/"
    if path in {s.rstrip("/") for s in _PASSWORD_CHANGE_ALLOW_SUFFIXES}:
        return
    if path.endswith("/password") or path.endswith("/change-password"):
        return
    raise HTTPException(
        status_code=403,
        detail="Необходимо сменить временный пароль перед продолжением работы.",
        headers={"X-Must-Change-Password": "1"},
    )


def require_app_page(page_key: str):
    """Сессия + не roadmap + page ACL + must_change_password."""

    def _dependency(
        request: Request,
        x_session_id: str | None = Header(default=None, alias="X-Session-Id"),
        db: Session = Depends(get_db),
    ) -> dict:
        auth, meta = get_session_with_meta(x_session_id)
        if auth is None:
            raise HTTPException(status_code=401, detail="Сессия отсутствует. Войдите в систему.")
        if is_roadmap_role(meta.get("app_role")):
            raise HTTPException(status_code=403, detail="Недостаточно прав.")
        ensure_password_change_allowed(meta, request)
        ensure_page_access(db, meta, page_key)
        return meta

    return _dependency
