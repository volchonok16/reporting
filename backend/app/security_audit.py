"""Журнал событий безопасности и блокировка входа (УЗ-4 II.6 и V.13–V.14).

Три неверных пароля блокируют логин на пять минут. Это строже порога «не больше 10»
и дольше минимума «не меньше 2 минут». Записи только добавляются.
"""

from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import SecurityEvent

LOCK_AFTER_FAILURES = 3
LOCK_FOR = timedelta(minutes=5)
LOCK_MESSAGE = "Учётная запись заблокирована на 5 минут после трёх неверных паролей."


def client_ip(request: Request) -> str:
    forwarded = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    if forwarded:
        return forwarded[:64]
    if request.client and request.client.host:
        return request.client.host[:64]
    return "unknown"


def _login_key(login: str) -> str:
    return (login or "").strip().casefold()[:255]


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def append_event(
    db: Session,
    *,
    event_type: str,
    outcome: str,
    login: str | None,
    org_user_id: int | None = None,
    client_ip: str | None = None,
    detail: str | None = None,
    commit: bool = False,
) -> None:
    db.add(SecurityEvent(
        event_type=event_type,
        outcome=outcome,
        login=_login_key(login or "") or None,
        org_user_id=org_user_id,
        client_ip=(client_ip or "")[:64] or None,
        detail=(detail or "")[:500] or None,
    ))
    if commit:
        db.commit()


def _latest(db: Session, login: str, event_type: str) -> datetime | None:
    created = db.scalar(
        select(SecurityEvent.created_at)
        .where(SecurityEvent.login == login, SecurityEvent.event_type == event_type)
        .order_by(SecurityEvent.id.desc())
        .limit(1)
    )
    return _as_utc(created) if created is not None else None


def ensure_login_allowed(db: Session, login: str) -> None:
    locked_at = _latest(db, _login_key(login), "login_locked")
    if locked_at is not None and locked_at + LOCK_FOR > _now():
        raise HTTPException(status_code=429, detail=LOCK_MESSAGE)


def record_login_failure(
    db: Session,
    *,
    login: str,
    org_user_id: int | None,
    client_ip: str,
) -> None:
    key = _login_key(login)
    append_event(
        db, event_type="login_failed", outcome="failure", login=key,
        org_user_id=org_user_id, client_ip=client_ip, detail="Неверный пароль", commit=True,
    )
    floor_candidates = [stamp for stamp in (
        _latest(db, key, "login_success"),
        _latest(db, key, "login_locked"),
    ) if stamp is not None]
    floor = max(floor_candidates) if floor_candidates else datetime.min.replace(tzinfo=timezone.utc)
    failures = db.scalar(
        select(func.count())
        .select_from(SecurityEvent)
        .where(
            SecurityEvent.login == key,
            SecurityEvent.event_type == "login_failed",
            SecurityEvent.created_at > floor,
        )
    ) or 0
    if int(failures) >= LOCK_AFTER_FAILURES:
        append_event(
            db, event_type="login_locked", outcome="locked", login=key,
            org_user_id=org_user_id, client_ip=client_ip,
            detail="Блокировка на 5 минут после трёх неверных паролей", commit=True,
        )
        raise HTTPException(status_code=429, detail=LOCK_MESSAGE)


def record_login_success(
    db: Session,
    *,
    login: str,
    org_user_id: int | None,
    client_ip: str,
) -> None:
    append_event(
        db, event_type="login_success", outcome="success", login=login,
        org_user_id=org_user_id, client_ip=client_ip, detail="Вход выполнен", commit=True,
    )


def record_logout(
    db: Session,
    *,
    login: str | None,
    org_user_id: int | None,
    client_ip: str,
) -> None:
    if not (login or "").strip():
        return
    append_event(
        db, event_type="logout", outcome="success", login=login,
        org_user_id=org_user_id, client_ip=client_ip, detail="Выход из системы", commit=True,
    )


def record_password_changed(
    db: Session,
    *,
    login: str | None,
    org_user_id: int | None,
    detail: str,
) -> None:
    append_event(
        db, event_type="password_changed", outcome="success", login=login,
        org_user_id=org_user_id, detail=detail, commit=False,
    )
