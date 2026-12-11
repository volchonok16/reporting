"""Признак «Приемка ЕЦТ»: Related-связь ЗНИ с элементом типа «Приемка ЕЦТ».

TFS пишет `extra_json.ect_acceptance`. Ручная правка — `ect_acceptance_manual`
(bool); пока ключ есть, в UI показывается он и ячейка подсвечивается.
Синхронизация обновляет только `ect_acceptance`, manual не трогает.
"""

from __future__ import annotations

from typing import Any, Iterable

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Task

MANUAL_KEY = "ect_acceptance_manual"
TFS_KEY = "ect_acceptance"


def compute_ect_acceptance(
    zni_ids: Iterable[int],
    *,
    acceptance_zni_ids: set[int],
) -> dict[int, bool]:
    """ДА, если у ЗНИ есть Related на элемент типа «Приемка ЕЦТ»."""
    return {zni_id: zni_id in acceptance_zni_ids for zni_id in zni_ids}


def _extra(task: Task) -> dict[str, Any]:
    return task.extra_json if isinstance(task.extra_json, dict) else {}


def ect_acceptance_tfs_from_task(task: Task) -> bool:
    return _extra(task).get(TFS_KEY) is True


def ect_acceptance_manual_from_task(task: Task) -> bool:
    """True, если значение задано вручную (ключ override присутствует)."""
    return MANUAL_KEY in _extra(task)


def ect_acceptance_from_task(task: Task) -> bool:
    """Эффективное значение для UI/API: manual, иначе TFS."""
    extra = _extra(task)
    if MANUAL_KEY in extra:
        return extra.get(MANUAL_KEY) is True
    return extra.get(TFS_KEY) is True


def apply_tfs_ect_acceptance(extra: dict[str, Any], value: bool) -> None:
    """Пишет значение из синка, не трогая ручной override."""
    extra[TFS_KEY] = value


def update_ect_acceptance(
    db: Session,
    *,
    external_id: str,
    ect_acceptance: bool | None,
    clear_manual: bool = False,
) -> Task:
    """Сохраняет ручное значение или сбрасывает override к TFS."""
    task = db.scalar(
        select(Task).where(
            Task.task_type == "change_request",
            Task.external_id == external_id,
        )
    )
    if task is None:
        raise ValueError("ЗНИ не найден")

    extra = dict(_extra(task))
    if clear_manual or ect_acceptance is None:
        extra.pop(MANUAL_KEY, None)
    else:
        extra[MANUAL_KEY] = bool(ect_acceptance)
    task.extra_json = extra
    db.commit()
    db.refresh(task)
    return task
