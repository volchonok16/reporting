"""Idempotent one-shot import of LocalStorage objects into storage_blobs(+chunks)."""
from __future__ import annotations

import argparse
import hashlib
import logging
import re
import sys
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.dialects.postgresql import insert

from app.db import make_engine
from app.models import StorageBlob
from app.settings import Settings
from app.storage.database import BLOB_CHUNK_BYTES, expected_chunk_count

logger = logging.getLogger("migrate_objects_to_db")
_OBJECT_RE = re.compile(r"^objects/sha256/([0-9a-f]{2})/([0-9a-f]{64})$")
HASH_CHUNK = 64 * 1024


def iter_object_files(root: Path):
    base = root / "objects" / "sha256"
    if not base.is_dir():
        return
    for path in sorted(base.rglob("*")):
        if not path.is_file():
            continue
        try:
            relative = path.relative_to(root).as_posix()
        except ValueError:
            continue
        match = _OBJECT_RE.fullmatch(relative)
        if not match or match.group(1) != match.group(2)[:2]:
            logger.warning("skip_invalid_key path=%s", relative)
            continue
        yield path, match.group(2)


def hash_file(path: Path):
    digest, size = hashlib.sha256(), 0
    with path.open("rb") as stream:
        while chunk := stream.read(HASH_CHUNK):
            digest.update(chunk)
            size += len(chunk)
    return digest.hexdigest(), size


def blob_complete(connection, sha256: str, size_bytes: int) -> bool:
    row = connection.execute(
        text("SELECT size_bytes, chunk_count FROM storage_blobs WHERE sha256 = :sha256"),
        {"sha256": sha256},
    ).one_or_none()
    if row is None or int(row[0]) != size_bytes or row[1] is None:
        return False
    return int(row[1]) == expected_chunk_count(size_bytes)


def write_chunks(connection, path: Path, sha256: str, size_bytes: int):
    connection.execute(text("UPDATE storage_blobs SET chunk_count = NULL WHERE sha256 = :sha256"),
                       {"sha256": sha256})
    connection.execute(text("DELETE FROM storage_blob_chunks WHERE sha256 = :sha256"), {"sha256": sha256})
    digest, total, index = hashlib.sha256(), 0, 0
    with path.open("rb") as stream:
        while chunk := stream.read(BLOB_CHUNK_BYTES):
            digest.update(chunk)
            connection.execute(
                text("INSERT INTO storage_blob_chunks (sha256, chunk_index, content) "
                     "VALUES (:sha256, :chunk_index, :content)"),
                {"sha256": sha256, "chunk_index": index, "content": chunk},
            )
            index += 1
            total += len(chunk)
    if total != size_bytes or digest.hexdigest() != sha256 or index != expected_chunk_count(size_bytes):
        raise RuntimeError(f"chunk write mismatch sha256={sha256}")
    connection.execute(
        text("UPDATE storage_blobs SET chunk_count = :chunk_count WHERE sha256 = :sha256"),
        {"sha256": sha256, "chunk_count": index},
    )


def import_objects(engine, root: Path):
    imported = skipped = mismatched = 0
    for path, expected in iter_object_files(root):
        actual, size = hash_file(path)
        if actual != expected:
            mismatched += 1
            logger.error("mismatch path=%s expected=%s actual=%s", path, expected, actual)
            continue
        with engine.begin() as connection:
            if blob_complete(connection, actual, size):
                skipped += 1
                logger.info("skipped_existing sha256=%s", actual)
                continue
            connection.execute(
                insert(StorageBlob)
                .values(sha256=actual, size_bytes=size, chunk_count=None)
                .on_conflict_do_nothing(index_elements=["sha256"])
            )
            if not blob_complete(connection, actual, size):
                write_chunks(connection, path, actual, size)
            imported += 1
            logger.info("imported sha256=%s size=%s", actual, size)
    return imported, skipped, mismatched


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--storage-root", type=Path, default=None,
                        help="LocalStorage root (default STORAGE_ROOT / settings)")
    parser.add_argument("--dry-run", action="store_true",
                        help="Count files without writing to PostgreSQL")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    settings = Settings.from_environment()
    root = args.storage_root or settings.storage_root
    if args.dry_run:
        count = sum(1 for _ in iter_object_files(root))
        print(f"dry_run files={count} root={root}")
        return 0
    engine = make_engine(settings.database_url)
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1 FROM storage_blobs LIMIT 0"))
            connection.execute(text("SELECT 1 FROM storage_blob_chunks LIMIT 0"))
        imported, skipped, mismatched = import_objects(engine, root)
    finally:
        engine.dispose()
    print(f"done imported={imported} skipped={skipped} mismatched={mismatched} root={root}")
    return 1 if mismatched else 0


if __name__ == "__main__":
    sys.exit(main())
