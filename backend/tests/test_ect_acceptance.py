from types import SimpleNamespace

from app.ect_acceptance import (
    ECT_ACCEPTANCE_VALUES,
    MANUAL_KEY,
    TFS_KEY,
    apply_tfs_ect_acceptance,
    ect_acceptance_diverged,
    ect_acceptance_from_task,
    ect_acceptance_manual_from_task,
    ect_acceptance_tfs_from_task,
    normalize_ect_acceptance,
)


def _task(**extra) -> SimpleNamespace:
    return SimpleNamespace(extra_json=dict(extra))


def test_normalize_known_values_and_ignores_legacy_bool() -> None:
    assert normalize_ect_acceptance("  Не требуется ") == "не требуется"
    assert normalize_ect_acceptance("С приемкой ЕЦТ") == "С приемкой ЕЦТ"
    assert normalize_ect_acceptance("Анализ") == "Анализ"
    assert normalize_ect_acceptance(True) is None
    assert normalize_ect_acceptance(False) is None
    assert set(ECT_ACCEPTANCE_VALUES) == {"С приемкой ЕЦТ", "не требуется", "Анализ"}


def test_effective_value_keeps_manual_when_tfs_differs() -> None:
    task = _task(**{TFS_KEY: "не требуется", MANUAL_KEY: "С приемкой ЕЦТ"})
    assert ect_acceptance_tfs_from_task(task) == "не требуется"  # type: ignore[arg-type]
    assert ect_acceptance_manual_from_task(task) is True  # type: ignore[arg-type]
    assert ect_acceptance_from_task(task) == "С приемкой ЕЦТ"  # type: ignore[arg-type]
    assert ect_acceptance_diverged(task) is True  # type: ignore[arg-type]


def test_same_manual_value_is_not_diverged() -> None:
    task = _task(**{TFS_KEY: "Анализ", MANUAL_KEY: "анализ"})
    assert ect_acceptance_from_task(task) == "Анализ"  # type: ignore[arg-type]
    assert ect_acceptance_diverged(task) is False  # type: ignore[arg-type]


def test_falls_back_to_tfs_and_drops_legacy_bool() -> None:
    task = _task(**{TFS_KEY: "не требуется", MANUAL_KEY: True})
    assert ect_acceptance_manual_from_task(task) is False  # type: ignore[arg-type]
    assert ect_acceptance_from_task(task) == "не требуется"  # type: ignore[arg-type]


def test_apply_tfs_keeps_manual_and_clears_empty() -> None:
    extra = {TFS_KEY: "Анализ", MANUAL_KEY: "С приемкой ЕЦТ"}
    apply_tfs_ect_acceptance(extra, None)
    assert TFS_KEY not in extra
    assert extra[MANUAL_KEY] == "С приемкой ЕЦТ"
    apply_tfs_ect_acceptance(extra, "не требуется")
    assert extra[TFS_KEY] == "не требуется"
