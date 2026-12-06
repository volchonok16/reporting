"""Deterministic whole-file review order, computed on disk by the worker."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from app.domain.canonical import connection, parquet_page

QUERY = """SELECT r.* EXCLUDE(page_index),
    row_number() OVER (ORDER BY coalesce(i.has_error,false) DESC,(i.issues IS NOT NULL) DESC,r.ordinal) AS page_index,
    coalesce(i.issues,[]) AS issues FROM review_records r LEFT JOIN
    (SELECT record_id,bool_or(scope<>'warning') AS has_error,
     list(DISTINCT struct_pack(field:=field,scope:=scope,code:=code,message:=message)) AS issues
     FROM review_issues GROUP BY record_id) i USING(record_id)"""


def sorted_records(records_path, issues_path, *, memory_limit='1GiB', threads=1):
    with TemporaryDirectory(prefix='dogtags-review-sort-') as spill, connection(
            memory_limit=memory_limit, threads=threads, temp_directory=spill) as db:
        db.read_parquet(str(records_path)).create_view('review_records')
        db.read_parquet(str(issues_path)).create_view('review_issues')
        reader = db.execute(QUERY + ' ORDER BY page_index').to_arrow_reader(1000)
        for batch in reader:
            yield from batch.to_pylist()


def _legacy_sorted_cache(records_path: Path) -> Path:
    return Path(str(records_path) + '.errors_first.parquet')


def _ensure_legacy_sorted_cache(records_path, issues_path, *, memory_limit, threads):
    """Materialize once next to the blob-cache records file; reuse across page requests."""
    cache = _legacy_sorted_cache(Path(records_path))
    lock = Path(str(cache) + '.lock')
    if cache.is_file() and cache.stat().st_mtime >= Path(records_path).stat().st_mtime:
        return cache
    lock.parent.mkdir(parents=True, exist_ok=True)
    with lock.open('a+b') as handle:
        try:
            import fcntl
            fcntl.flock(handle, fcntl.LOCK_EX)
        except OSError:
            pass
        if cache.is_file() and cache.stat().st_mtime >= Path(records_path).stat().st_mtime:
            return cache
        temporary = Path(str(cache) + f'.{os.getpid()}.tmp')
        try:
            with TemporaryDirectory(prefix='dogtags-review-sort-') as spill, connection(
                    memory_limit=memory_limit, threads=threads, temp_directory=spill) as db:
                db.read_parquet(str(records_path)).create_view('review_records')
                db.read_parquet(str(issues_path)).create_view('review_issues')
                db.execute(f"COPY ({QUERY} ORDER BY page_index) TO '{temporary.as_posix()}' (FORMAT PARQUET)")
            os.replace(temporary, cache)
        finally:
            temporary.unlink(missing_ok=True)
    return cache


def sorted_page(records_path, issues_path, *, after, limit, record_fields, memory_limit, threads):
    # Compatibility for immutable datasets published before the sorted index.
    # Sort once into a sibling parquet, then page without re-sorting.
    cache = _ensure_legacy_sorted_cache(records_path, issues_path, memory_limit=memory_limit, threads=threads)
    return parquet_page(cache, 'records', memory_limit=memory_limit, threads=threads,
                        after=after, limit=limit, record_fields=record_fields)
