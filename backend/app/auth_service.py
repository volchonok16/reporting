import httpx
from fastapi import HTTPException

from app.app_access import FULL_APP_ROLE, ROADMAP_APP_ROLE
from app.app_users import verify_app_user
from app.auth_sessions import create_session
from app.config import settings
from app.db import SessionLocal
from app.http_auth import auth_attempts
from app.org_models import ORG_USER_ROLE_ADMIN, ORG_USER_ROLE_SUPERADMIN
from app.org_service import find_org_user_by_email, verify_org_user_password
from app.security_audit import ensure_login_allowed, record_login_failure, record_login_success
from app.schemas import AuthLoginOut
from app.tfs_auth import TfsAuth, build_tfs_auth
from app.tfs_client import TfsClient


async def probe_tfs(client: TfsClient) -> tuple[bool, int | None]:
    """Быстрая проверка PAT: один лёгкий запрос вместо цепочки из connectionData/projects/WIQL."""
    response = await client.client.get(
        "/_apis/projects",
        params={"$top": "1", "api-version": "5.1"},
    )
    status = response.status_code
    if status == 200:
        return True, status
    if status in {401, 403}:
        return False, status

    fallback = await client.client.get(
        "/_apis/connectionData",
        params={"connectOptions": "includeServices", "lastChangeId": "-1", "api-version": "5.0"},
    )
    status = fallback.status_code
    if status == 200:
        return True, status
    if status in {401, 403}:
        return False, status
    return False, status


async def resolve_working_auth(auth: TfsAuth) -> TfsAuth:
    attempts = auth_attempts(auth)
    if not attempts:
        raise HTTPException(status_code=400, detail="Укажите PAT-токен TFS.")

    errors: list[str] = []
    for attempt in attempts:
        client = TfsClient(attempt.auth, timeout=settings.tfs_auth_probe_timeout_seconds)
        try:
            ok, status = await probe_tfs(client)
            if ok:
                return attempt.auth
            errors.append(f"{attempt.label}: HTTP {status or '?'}")
        except httpx.HTTPError as exc:
            errors.append(f"{attempt.label}: {exc}")
        finally:
            await client.close()

    raise HTTPException(
        status_code=401,
        detail=(
            f"TFS не принял токен ({'; '.join(errors[:4])}). "
            "Создайте PAT: TFS → Personal access tokens → Work Items (Read)."
        ),
    )


async def login_with_pat(auth: TfsAuth) -> AuthLoginOut:
    from app.db import SessionLocal
    from app.maintenance import raise_if_login_blocked

    db = SessionLocal()
    try:
        # PAT считается админским входом (can_manage_org).
        raise_if_login_blocked(db, meta_for_user={"auth_mode": "pat"})
    finally:
        db.close()

    resolved = await resolve_working_auth(auth)
    session_id = create_session(resolved, auth_mode="pat")
    return AuthLoginOut(sessionId=session_id, authMode="pat")


async def login_with_app_user(
    *,
    username: str,
    password: str,
    client_ip: str = "unknown",
    base_url: str | None = None,
    project: str | None = None,
    project_id: str | None = None,
) -> AuthLoginOut:
    login = username.strip()
    if not login or not password:
        raise HTTPException(status_code=400, detail="Укажите логин и пароль.")

    org_user_id: int | None = None
    org_user_role: str | None = None
    voice_only = False
    voice_admin = False
    must_change_password = False
    app_role = FULL_APP_ROLE
    app_login = login

    db = SessionLocal()
    try:
        ensure_login_allowed(db, login)
        org_user = find_org_user_by_email(db, login)
        if org_user is not None:
            if not verify_org_user_password(org_user, password):
                record_login_failure(db, login=login, org_user_id=org_user.id, client_ip=client_ip)
                raise HTTPException(status_code=401, detail="Неверный логин или пароль.")
            from app.org_models import ORG_USER_STATUS_ACTIVE

            if int(org_user.status) != ORG_USER_STATUS_ACTIVE:
                raise HTTPException(status_code=401, detail="Учётная запись отключена.")
            org_user_id = org_user.id
            if org_user.role == ORG_USER_ROLE_SUPERADMIN:
                org_user_role = "superadmin"
            elif org_user.role == ORG_USER_ROLE_ADMIN:
                org_user_role = "admin"
            else:
                org_user_role = "user"
            voice_only = bool(getattr(org_user, "voice_only", False))
            voice_admin = bool(getattr(org_user, "voice_admin", False))
            must_change_password = bool(getattr(org_user, "must_change_password", False))
            app_login = org_user.email
            app_role = FULL_APP_ROLE
        else:
            roadmap_users = settings.app_auth_roadmap_users_map
            users = settings.app_auth_users_map
            if verify_app_user(roadmap_users, login, password):
                app_role = ROADMAP_APP_ROLE
            elif verify_app_user(users, login, password):
                app_role = FULL_APP_ROLE
            else:
                record_login_failure(db, login=login, org_user_id=None, client_ip=client_ip)
                raise HTTPException(status_code=401, detail="Неверный логин или пароль.")
        from app.maintenance import raise_if_login_blocked

        raise_if_login_blocked(
            db,
            meta_for_user={
                "auth_mode": "app_user",
                "app_role": app_role,
                "org_user_role": org_user_role,
            },
        )
        record_login_success(db, login=app_login, org_user_id=org_user_id, client_ip=client_ip)
    finally:
        db.close()

    sync_pat = settings.tfs_sync_pat.strip()
    if not sync_pat:
        raise HTTPException(status_code=500, detail="TFS_SYNC_PAT не настроен на сервере.")

    auth = build_tfs_auth(
        base_url=base_url,
        project=project,
        project_id=project_id,
        pat=sync_pat,
    )
    session_id = create_session(
        auth,
        auth_mode="app_user",
        app_login=app_login,
        app_role=app_role,
        org_user_id=org_user_id,
        org_user_role=org_user_role,
        voice_only=voice_only,
        voice_admin=voice_admin,
        must_change_password=must_change_password,
    )
    return AuthLoginOut(
        sessionId=session_id,
        authMode="app_user",
        username=app_login,
        appRole=app_role,
    )
