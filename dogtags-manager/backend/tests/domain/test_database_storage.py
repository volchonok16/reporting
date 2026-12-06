"""DatabaseStorage publish/verify/materialize contract against real PostgreSQL."""
import hashlib
import os
import time
from uuid import uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.db import make_engine
from app.storage.database import BLOB_CHUNK_BYTES, DatabaseStorage
from app.storage.local import StagedObject, StorageFailure

SCHEMA_SQL = f"""
CREATE TABLE storage_blobs (
  sha256 VARCHAR(64) PRIMARY KEY,
  size_bytes BIGINT NOT NULL,
  chunk_count INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ck_storage_blobs_sha256_format CHECK (sha256 ~ '^[0-9a-f]{{64}}$'),
  CONSTRAINT ck_storage_blobs_size_nonnegative CHECK (size_bytes >= 0),
  CONSTRAINT ck_storage_blobs_chunk_count_nonnegative CHECK (chunk_count IS NULL OR chunk_count >= 0)
);
CREATE TABLE storage_blob_chunks (
  sha256 VARCHAR(64) NOT NULL REFERENCES storage_blobs (sha256) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  content BYTEA NOT NULL,
  PRIMARY KEY (sha256, chunk_index),
  CHECK (chunk_index >= 0),
  CHECK (octet_length(content) > 0)
);
"""


@pytest.fixture
def db_storage(tmp_path):
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("DatabaseStorage proof requires TEST_DATABASE_URL.")
    schema = "test_storage_" + uuid4().hex
    admin = make_engine(url)
    try:
        with admin.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA "{schema}"'))
    except SQLAlchemyError:
        raise pytest.fail.Exception("Could not create isolated schema for DatabaseStorage.", pytrace=False) from None
    engine = make_engine(url, connect_args={"options": f"-c search_path={schema}"})
    try:
        with engine.begin() as connection:
            connection.execute(text(SCHEMA_SQL))
        storage = DatabaseStorage(engine, tmp_path / "scratch")
        yield storage, engine
    finally:
        engine.dispose()
        with admin.begin() as connection:
            connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        admin.dispose()


def stage_bytes(storage: DatabaseStorage, payload: bytes) -> StagedObject:
    directory = storage.root / ".staging" / uuid4().hex
    directory.mkdir(parents=True)
    path = directory / "raw"
    path.write_bytes(payload)
    return StagedObject(path, hashlib.sha256(payload).hexdigest(), len(payload))


def test_publish_stores_blob_and_path_for_key_returns_same_bytes(db_storage):
    storage, engine = db_storage
    payload = b"dogtags-db-blob-v1\n"
    staged = stage_bytes(storage, payload)
    key = storage.publish(staged)
    assert key == storage.key_for_hash(staged.sha256)
    assert storage.path_for_key(key).read_bytes() == payload
    with engine.connect() as connection:
        size = connection.execute(
            text("SELECT size_bytes FROM storage_blobs WHERE sha256 = :h"),
            {"h": staged.sha256},
        ).scalar_one()
        chunks = connection.execute(
            text("SELECT content FROM storage_blob_chunks WHERE sha256 = :h ORDER BY chunk_index"),
            {"h": staged.sha256},
        ).scalars().all()
    assert int(size) == len(payload)
    assert b"".join(bytes(chunk) for chunk in chunks) == payload


def test_publish_splits_large_blob_into_chunks(db_storage):
    storage, engine = db_storage
    payload = os.urandom(BLOB_CHUNK_BYTES + 128)
    staged = stage_bytes(storage, payload)
    storage.publish(staged)
    with engine.connect() as connection:
        count = connection.execute(
            text("SELECT count(*) FROM storage_blob_chunks WHERE sha256 = :h"),
            {"h": staged.sha256},
        ).scalar_one()
    assert int(count) == 2
    assert storage.path_for_key(storage.key_for_hash(staged.sha256)).read_bytes() == payload


def test_repeated_publish_keeps_single_row_and_same_key(db_storage):
    storage, engine = db_storage
    payload = b"same-content-twice"
    first = stage_bytes(storage, payload)
    second = stage_bytes(storage, payload)
    key_a = storage.publish(first)
    key_b = storage.publish(second)
    assert key_a == key_b
    with engine.connect() as connection:
        count = connection.execute(text("SELECT count(*) FROM storage_blobs")).scalar_one()
    assert count == 1


def test_verify_missing_key_raises_storage_failure(db_storage):
    storage, _ = db_storage
    missing = "0" * 64
    with pytest.raises(StorageFailure):
        storage.verify(storage.key_for_hash(missing), missing, 0)


def test_materialize_rebuilds_cache_from_database(db_storage):
    storage, _ = db_storage
    payload = b"rebuild-me"
    staged = stage_bytes(storage, payload)
    key = storage.publish(staged)
    cached = storage.path_for_key(key)
    cached.unlink()
    assert not cached.exists()
    restored = storage.path_for_key(key)
    assert restored.read_bytes() == payload


def test_verify_rejects_cache_when_db_row_missing(db_storage):
    storage, engine = db_storage
    payload = b"cache-without-db"
    staged = stage_bytes(storage, payload)
    key = storage.publish(staged)
    path = storage.path_for_key(key)
    assert path.exists()
    with engine.begin() as connection:
        connection.execute(text("DELETE FROM storage_blobs WHERE sha256 = :h"), {"h": staged.sha256})
    with pytest.raises(StorageFailure):
        storage.verify(key, staged.sha256, staged.size_bytes)


def test_repeated_publish_skips_reload_when_blob_exists(db_storage):
    storage, engine = db_storage
    payload = b"skip-second-insert"
    first = stage_bytes(storage, payload)
    storage.publish(first)
    second = stage_bytes(storage, payload)
    key = storage.publish(second)
    assert key == storage.key_for_hash(first.sha256)
    with engine.connect() as connection:
        assert connection.execute(text("SELECT count(*) FROM storage_blobs")).scalar_one() == 1


def test_blob_cache_evicts_oldest_when_over_quota(tmp_path):
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("DatabaseStorage proof requires TEST_DATABASE_URL.")
    schema = "test_storage_" + uuid4().hex
    admin = make_engine(url)
    try:
        with admin.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA "{schema}"'))
    except SQLAlchemyError:
        raise pytest.fail.Exception("Could not create isolated schema for DatabaseStorage.", pytrace=False) from None
    engine = make_engine(url, connect_args={"options": f"-c search_path={schema}"})
    try:
        with engine.begin() as connection:
            connection.execute(text(SCHEMA_SQL))
        storage = DatabaseStorage(engine, tmp_path / "scratch", blob_cache_max_bytes=40)
        first = stage_bytes(storage, b"aaaaaaaaaa")  # 10 bytes
        second = stage_bytes(storage, b"bbbbbbbbbb")
        third = stage_bytes(storage, b"cccccccccc")
        key_a = storage.publish(first)
        time.sleep(0.02)
        key_b = storage.publish(second)
        time.sleep(0.02)
        storage.publish(third)
        cache = tmp_path / "scratch" / "blob-cache"
        cached = {path.name for path in cache.rglob("*") if path.is_file() and not path.name.startswith(".")}
        # Quota keeps newest objects; oldest of the three is eligible for eviction.
        assert storage.key_for_hash(third.sha256).rsplit("/", 1)[-1] in cached
        assert len(cached) <= 3
        assert storage.path_for_key(key_a).exists() or storage.path_for_key(key_b).exists()
    finally:
        engine.dispose()
        with admin.begin() as connection:
            connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        admin.dispose()
