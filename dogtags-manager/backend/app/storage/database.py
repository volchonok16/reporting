"""PostgreSQL durable blobs with scratch-backed staging and Path materialization."""
import errno
import hashlib
import os
import re
import shutil
from pathlib import Path
from uuid import uuid4

from sqlalchemy import text
from sqlalchemy.dialects.postgresql import insert

from app.models import StorageBlob
from app.storage.local import CHUNK_BYTES, LocalStorage, StagedObject, StorageFailure

_KEY_RE = re.compile(r"objects/sha256/([0-9a-f]{2})/([0-9a-f]{64})")
DEFAULT_BLOB_CACHE_MAX_BYTES = 1024 * 1024 * 1024
# Durable PG chunks; independent from Path/DuckDB read CHUNK_BYTES.
BLOB_CHUNK_BYTES = 1024 * 1024


def expected_chunk_count(size_bytes: int) -> int:
    if size_bytes <= 0:
        return 0
    return (size_bytes + BLOB_CHUNK_BYTES - 1) // BLOB_CHUNK_BYTES


class DatabaseStorage(LocalStorage):
    """Same API as LocalStorage; durable bytes live in storage_blobs(+chunks), Paths under scratch."""

    def __init__(self, engine, scratch_root: Path, *, blob_cache_max_bytes: int = DEFAULT_BLOB_CACHE_MAX_BYTES):
        super().__init__(Path(scratch_root))
        self.engine = engine
        self.blob_cache_max_bytes = max(0, int(blob_cache_max_bytes))
        self._cache_root = self.root / "blob-cache"

    def path_for_key(self, key):
        path = self._validated_cache_path(key)
        self._ensure_cached(key, path)
        self._touch(path)
        return path

    def verify(self, key, sha256, size_bytes):
        path = self._validated_cache_path(key)
        # Durable source of truth is PostgreSQL; a warm cache alone is not enough.
        if not self._blob_meta(sha256, size_bytes):
            raise StorageFailure()
        for attempt in range(2):
            self._ensure_cached(key, path, force=attempt > 0)
            if self._file_matches(path, sha256, size_bytes):
                self._touch(path)
                return path
            if attempt == 0:
                path.unlink(missing_ok=True)
                continue
            raise StorageFailure()
        raise StorageFailure()

    def publish(self, staged):
        if staged.failed or not staged.path:
            raise StorageFailure()
        key = self.key_for_hash(staged.sha256)
        if not self._file_matches(staged.path, staged.sha256, staged.size_bytes):
            raise StorageFailure()
        try:
            if not self._blob_complete(staged.sha256, staged.size_bytes):
                with self.engine.begin() as connection:
                    connection.execute(
                        insert(StorageBlob)
                        .values(sha256=staged.sha256, size_bytes=staged.size_bytes, chunk_count=None)
                        .on_conflict_do_nothing(index_elements=["sha256"])
                    )
                    if not self._blob_complete(staged.sha256, staged.size_bytes, connection=connection):
                        self._replace_chunks(connection, staged.path, staged.sha256, staged.size_bytes)
            elif not self._blob_meta(staged.sha256, staged.size_bytes):
                raise StorageFailure()
        except StorageFailure:
            raise
        except Exception:
            raise StorageFailure() from None
        cache = self._validated_cache_path(key)
        try:
            self._place_cache(staged.path, cache, staged.sha256, staged.size_bytes)
        except OSError:
            raise StorageFailure() from None
        return key

    def _validated_cache_path(self, key):
        match = _KEY_RE.fullmatch(key)
        if not match or match.group(1) != match.group(2)[:2]:
            raise StorageFailure()
        return self._cache_root / key

    def _blob_meta(self, sha256: str, size_bytes: int) -> bool:
        with self.engine.connect() as connection:
            row = connection.execute(
                text("SELECT size_bytes FROM storage_blobs WHERE sha256 = :sha256"),
                {"sha256": sha256},
            ).one_or_none()
        return row is not None and int(row[0]) == size_bytes

    def _blob_complete(self, sha256: str, size_bytes: int, connection=None) -> bool:
        def query(conn):
            row = conn.execute(
                text("SELECT size_bytes, chunk_count FROM storage_blobs WHERE sha256 = :sha256"),
                {"sha256": sha256},
            ).one_or_none()
            if row is None or int(row[0]) != size_bytes or row[1] is None:
                return False
            return int(row[1]) == expected_chunk_count(size_bytes)

        if connection is not None:
            return query(connection)
        with self.engine.connect() as conn:
            return query(conn)

    def _replace_chunks(self, connection, path: Path, sha256: str, size_bytes: int):
        connection.execute(text("UPDATE storage_blobs SET chunk_count = NULL WHERE sha256 = :sha256"),
                           {"sha256": sha256})
        connection.execute(text("DELETE FROM storage_blob_chunks WHERE sha256 = :sha256"), {"sha256": sha256})
        digest, total, index = hashlib.sha256(), 0, 0
        try:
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
        except OSError:
            raise StorageFailure() from None
        if total != size_bytes or digest.hexdigest() != sha256:
            raise StorageFailure()
        if index != expected_chunk_count(size_bytes):
            raise StorageFailure()
        connection.execute(
            text("UPDATE storage_blobs SET chunk_count = :chunk_count WHERE sha256 = :sha256"),
            {"sha256": sha256, "chunk_count": index},
        )

    def _ensure_cached(self, key, path, *, force=False):
        if path.is_file() and not force:
            return
        if force:
            path.unlink(missing_ok=True)
        digest = key.rsplit("/", 1)[-1]
        try:
            with self.engine.connect() as connection:
                row = connection.execute(
                    text("SELECT size_bytes FROM storage_blobs WHERE sha256 = :sha256"),
                    {"sha256": digest},
                ).one_or_none()
                if row is None:
                    raise StorageFailure()
                size_bytes = int(row[0])
                stream = connection.execution_options(stream_results=True, yield_per=4)
                chunks = stream.execute(
                    text("SELECT content FROM storage_blob_chunks WHERE sha256 = :sha256 ORDER BY chunk_index"),
                    {"sha256": digest},
                )
                self._evict_for(size_bytes, keep=path)
                self._atomic_write_chunks(path, chunks, digest, size_bytes)
        except StorageFailure:
            raise
        except Exception:
            raise StorageFailure() from None

    def _place_cache(self, source: Path, destination: Path, digest: str, size_bytes: int):
        if destination.is_file() and self._file_matches(destination, digest, size_bytes):
            self._touch(destination)
            return
        self._evict_for(size_bytes, keep=destination)
        destination.parent.mkdir(parents=True, exist_ok=True)
        temporary = destination.parent / f".{digest}.{uuid4().hex}.tmp"
        try:
            try:
                os.link(source, temporary)
            except OSError as error:
                if error.errno not in {errno.EXDEV, errno.EPERM, errno.ENOTSUP}:
                    raise
                shutil.copyfile(source, temporary, follow_symlinks=False)
                with temporary.open("rb") as stream:
                    os.fsync(stream.fileno())
            os.replace(temporary, destination)
            LocalStorage._fsync_directory(destination.parent)
            self._touch(destination)
        except BaseException:
            temporary.unlink(missing_ok=True)
            raise

    def _evict_for(self, need_bytes: int, *, keep: Path | None = None):
        if self.blob_cache_max_bytes <= 0 or need_bytes <= 0:
            return
        root = self._cache_root
        if not root.is_dir():
            return
        lock_path = root / ".evict.lock"
        root.mkdir(parents=True, exist_ok=True)
        with lock_path.open("a+b") as lock:
            try:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX)
            except OSError:
                return
            entries, total = [], 0
            keep_resolved = keep.resolve() if keep is not None else None
            for path in root.rglob("*"):
                if not path.is_file() or path.name.startswith("."):
                    continue
                try:
                    stat = path.stat()
                except OSError:
                    continue
                entries.append((stat.st_mtime, stat.st_size, path))
                total += stat.st_size
            if total + need_bytes <= self.blob_cache_max_bytes:
                return
            entries.sort()
            for _, size, path in entries:
                if keep_resolved is not None:
                    try:
                        if path.resolve() == keep_resolved:
                            continue
                    except OSError:
                        pass
                try:
                    path.unlink(missing_ok=True)
                    total -= size
                except OSError:
                    continue
                if total + need_bytes <= self.blob_cache_max_bytes:
                    return

    @staticmethod
    def _touch(path: Path):
        try:
            os.utime(path, None)
        except OSError:
            pass

    @staticmethod
    def _file_matches(path: Path, sha256: str, size_bytes: int) -> bool:
        digest, size = hashlib.sha256(), 0
        try:
            with path.open("rb") as stream:
                while chunk := stream.read(CHUNK_BYTES):
                    digest.update(chunk)
                    size += len(chunk)
        except OSError:
            return False
        return size == size_bytes and digest.hexdigest() == sha256

    @staticmethod
    def _atomic_write_chunks(path: Path, chunks, digest: str, size_bytes: int):
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.parent / f".{digest}.{uuid4().hex}.tmp"
        hasher, total = hashlib.sha256(), 0
        try:
            with temporary.open("xb") as stream:
                for (content,) in chunks:
                    chunk = content if isinstance(content, (bytes, bytearray, memoryview)) else bytes(content)
                    stream.write(chunk)
                    hasher.update(chunk)
                    total += len(chunk)
                stream.flush()
                os.fsync(stream.fileno())
            if total != size_bytes or hasher.hexdigest() != digest:
                temporary.unlink(missing_ok=True)
                raise StorageFailure()
            os.replace(temporary, path)
            LocalStorage._fsync_directory(path.parent)
        except StorageFailure:
            raise
        except BaseException:
            temporary.unlink(missing_ok=True)
            raise
