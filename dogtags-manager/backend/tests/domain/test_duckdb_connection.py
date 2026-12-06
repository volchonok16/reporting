"""DuckDB worker connection applies spill and ordering defaults."""
from app.domain.canonical import connection


def test_connection_disables_insertion_order_and_caps_temp(tmp_path, monkeypatch):
    spill = tmp_path / "spill"
    spill.mkdir()
    monkeypatch.setenv("SCRATCH_RESERVATION_BYTES", str(8 * 1024 * 1024))
    with connection(tmp_path / "work.duckdb", memory_limit="64MiB", threads=1, temp_directory=spill) as db:
        order = db.execute("SELECT current_setting('preserve_insertion_order')").fetchone()[0]
        assert order in (False, "false")
        temp = str(db.execute("SELECT current_setting('max_temp_directory_size')").fetchone()[0])
        assert "8" in temp and "MiB" in temp


def test_memory_only_connection_skips_temp_cap():
    with connection(memory_limit="32MiB", threads=1) as db:
        order = db.execute("SELECT current_setting('preserve_insertion_order')").fetchone()[0]
        assert order in (False, "false")
