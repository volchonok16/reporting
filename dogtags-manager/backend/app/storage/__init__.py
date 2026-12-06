from app.storage.local import LocalStorage, StagedObject, StorageFailure


def build_storage(settings, engine=None):
    backend = getattr(settings, "storage_backend", "postgres")
    if backend == "local":
        return LocalStorage(settings.storage_root)
    if backend == "postgres":
        if engine is None:
            raise ValueError("PostgreSQL artifact storage requires a database engine.")
        from app.storage.database import DatabaseStorage
        return DatabaseStorage(
            engine,
            settings.scratch_root,
            blob_cache_max_bytes=getattr(settings, "blob_cache_max_bytes", 1024 * 1024 * 1024),
        )
    raise ValueError(f"Unknown STORAGE_BACKEND: {backend}")


__all__ = ["LocalStorage", "StagedObject", "StorageFailure", "build_storage"]
