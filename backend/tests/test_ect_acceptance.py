from types import SimpleNamespace

from app.ect_acceptance import (
    MANUAL_KEY,
    TFS_KEY,
    apply_tfs_ect_acceptance,
    compute_ect_acceptance,
    ect_acceptance_from_task,
    ect_acceptance_manual_from_task,
    ect_acceptance_tfs_from_task,
)


def test_compute_ect_acceptance() -> None:
    flags = compute_ect_acceptance(
        [100, 200],
        acceptance_zni_ids={100},
    )
    assert flags == {100: True, 200: False}


def _task(**extra) -> SimpleNamespace:
    return SimpleNamespace(extra_json=dict(extra))


def test_effective_value_prefers_manual() -> None:
    task = _task(**{TFS_KEY: False, MANUAL_KEY: True})
    assert ect_acceptance_tfs_from_task(task) is False  # type: ignore[arg-type]
    assert ect_acceptance_manual_from_task(task) is True  # type: ignore[arg-type]
    assert ect_acceptance_from_task(task) is True  # type: ignore[arg-type]


def test_effective_value_falls_back_to_tfs() -> None:
    task = _task(**{TFS_KEY: True})
    assert ect_acceptance_manual_from_task(task) is False  # type: ignore[arg-type]
    assert ect_acceptance_from_task(task) is True  # type: ignore[arg-type]


def test_apply_tfs_keeps_manual() -> None:
    extra = {TFS_KEY: False, MANUAL_KEY: True}
    apply_tfs_ect_acceptance(extra, True)
    assert extra[TFS_KEY] is True
    assert extra[MANUAL_KEY] is True
