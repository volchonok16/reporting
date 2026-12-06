"""Startup and periodic lease/outbox sweep; no checkpoint or object garbage collection."""
import logging
import time
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from app.db import make_engine, make_session_factory
from app.models import ProcessingRun
from app.processing.capacity import processing_slots
from app.processing.dispatcher import dispatch_batch
from app.processing.leases import (audit, clear_lease, database_now, failure, locked_run, reset_outbox)
from app.processing.tasks import make_celery
from app.settings import Settings


def sweep(sessions, settings, storage=None):
    from app.domain.intakes import recover_uploads
    from app.storage import build_storage
    if storage is None:
        with sessions() as db:
            storage = build_storage(settings, db.get_bind())
    recovered_uploads = recover_uploads(sessions, storage)
    with sessions() as db:
        now = database_now(db)
        # Only reclaim expired PROCESSING leases. Confirmed outbox rows stay published —
        # durable broker delivery must not be reset into duplicate RabbitMQ publishes.
        candidates = list(db.scalars(select(ProcessingRun.id).where(
            ProcessingRun.state == "PROCESSING", ProcessingRun.lease_expires_at <= now)
            .order_by(ProcessingRun.lease_expires_at.asc(), ProcessingRun.created_at,
                      ProcessingRun.id).limit(processing_slots())))
    recovered = recovered_uploads
    for run_id in candidates:
        with sessions() as db, db.begin():
            _, run = locked_run(db, run_id)
            now = database_now(db)
            if run.state != "PROCESSING" or not run.lease_expires_at or run.lease_expires_at > now:
                continue
            clear_lease(run)
            run.generation += 1
            run.error = failure("worker_lease_expired",
                                "Обработчик остановился. Попытка восстановлена после истечения lease.", True)
            run.progress = {"stage": "recovery", "percent": 0}
            if run.attempt >= settings.max_job_attempts:
                run.state = "FAILED"
                run.next_attempt_at = None
            else:
                run.state = "QUEUED"
                run.next_attempt_at = now + timedelta(seconds=settings.retry_backoff_seconds
                                                     * 2 ** (run.attempt - 1))
                reset_outbox(db, run, run.next_attempt_at)
            audit(db, run, "processing.recovered", {"retry_scheduled": run.state == "QUEUED"})
            recovered += 1
    return recovered


def main():
    settings = Settings.from_environment()
    engine = make_engine(settings.database_url)
    sessions, app = make_session_factory(engine), make_celery(settings)
    from app.storage import build_storage
    storage = build_storage(settings, engine)
    next_sweep = 0.0
    dispatch_interval = min(1.0, settings.recovery_interval_seconds)
    try:
        while True:
            try:
                now = time.monotonic()
                if now >= next_sweep:
                    sweep(sessions, settings, storage)
                    next_sweep = now + settings.recovery_interval_seconds
                dispatch_batch(sessions, settings, app)
            except SQLAlchemyError:
                logging.error("Processing dispatcher cannot reach PostgreSQL; retrying on the next sweep.")
            time.sleep(dispatch_interval)
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
