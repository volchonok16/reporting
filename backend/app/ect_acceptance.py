"""Поле TFS «Приемка ЕЦТ» (`Tele2.ECTaccept`) на запросе на изменение и других элементах.

Не связано с элементом «Бронь ресурсов». Синхронизация пишет `extra_json.ect_acceptance`.
Ручная правка — `ect_acceptance_manual`; пока ключ есть, в UI показывается он.
Ячейка подсвечивается, только если ручное значение не совпадает с TFS.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Task

MANUAL_KEY = "ect_acceptance_manual"
TFS_KEY = "ect_acceptance"
ECT_ACCEPTANCE_VALUES: tuple[str, ...] = (
    "С приемкой ЕЦТ",
    "не требуется",
    "Анализ",
)
_CANONICAL = {value.casefold(): value for value in ECT_ACCEPTANCE_VALUES}


def normalize_ect_acceptance(value: Any) -> str | None:
    """Каноническое значение поля. Булевы остатки старой связи игнорируются."""
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not text:
        return None
    return _CANONICAL.get(text.casefold())


def _extra(task: Task) -> dict[str, Any]:
    return task.extra_json if isinstance(task.extra_json, dict) else {}


def ect_acceptance_tfs_from_task(task: Task) -> str | None:
    return normalize_ect_acceptance(_extra(task).get(TFS_KEY))


def ect_acceptance_manual_value(task: Task) -> str | None:
    extra = _extra(task)
    if MANUAL_KEY not in extra:
        return None
    return normalize_ect_acceptance(extra.get(MANUAL_KEY))


def ect_acceptance_manual_from_task(task: Task) -> bool:
    """True, если ручное значение задано и это строка поля, а не старый bool."""
    return ect_acceptance_manual_value(task) in ECT_ACCEPTANCE_VALUES


def ect_acceptance_from_task(task: Task) -> str | None:
    """Эффективное значение для UI/API: manual, иначе TFS."""
    if ect_acceptance_manual_from_task(task):
        return ect_acceptance_manual_value(task)
    tfs_value = ect_acceptance_tfs_from_task(task)
    if tfs_value in ECT_ACCEPTANCE_VALUES:
        return tfs_value
    return None


def ect_acceptance_diverged(task: Task) -> bool:
    if not ect_acceptance_manual_from_task(task):
        return False
    manual = ect_acceptance_manual_value(task) or ""
    tfs_value = ect_acceptance_tfs_from_task(task) or ""
    return manual.casefold() != tfs_value.casefold()


def apply_tfs_ect_acceptance(extra: dict[str, Any], value: Any) -> None:
    """Пишет значение из синка, не трогая ручной override."""
    normalized = normalize_ect_acceptance(value)
    if normalized in ECT_ACCEPTANCE_VALUES:
        extra[TFS_KEY] = normalized
    else:
        extra.pop(TFS_KEY, None)


def update_ect_acceptance(
    db: Session,
    *,
    external_id: str,
    ect_acceptance: str | None,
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
        normalized = normalize_ect_acceptance(ect_acceptance)
        if normalized not in ECT_ACCEPTANCE_VALUES:
            raise ValueError("Недопустимое значение «Приемка ЕЦТ»")
        extra[MANUAL_KEY] = normalized
    task.extra_json = extra
    db.commit()
    db.refresh(task)
    return task
