"""Indexes for recovery, outbox dispatch, archive pages and download evidence."""
from alembic import op

revision = '0016'
down_revision = '0015'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""
        CREATE INDEX ix_processing_runs_lease_sweep
        ON processing_runs (lease_expires_at, created_at, id)
        WHERE state = 'PROCESSING'
    """)
    op.execute("""
        CREATE INDEX ix_processing_runs_queued_dispatch
        ON processing_runs (next_attempt_at, created_at, id)
        WHERE state = 'QUEUED'
    """)
    op.execute("""
        CREATE INDEX ix_outbox_pending_publish
        ON outbox (next_attempt_at, created_at, id)
        WHERE published_at IS NULL
    """)
    op.execute("""
        CREATE INDEX ix_intakes_live_archive
        ON intakes (created_at DESC, id DESC)
        WHERE deleted_at IS NULL
    """)
    op.execute("""
        CREATE INDEX ix_intakes_deleted_archive
        ON intakes (created_at DESC, id DESC)
        WHERE deleted_at IS NOT NULL
    """)
    op.execute("""
        CREATE INDEX ix_audit_download_artifact
        ON audit_events ((details->>'artifact_id'), created_at DESC, id DESC)
        WHERE action = 'download.attempted'
    """)
    op.execute("""
        CREATE INDEX ix_audit_download_attempt
        ON audit_events ((details->>'attempt_id'))
        WHERE action = 'download.response_completed'
    """)


def downgrade():
    op.execute('DROP INDEX IF EXISTS ix_audit_download_attempt')
    op.execute('DROP INDEX IF EXISTS ix_audit_download_artifact')
    op.execute('DROP INDEX IF EXISTS ix_intakes_deleted_archive')
    op.execute('DROP INDEX IF EXISTS ix_intakes_live_archive')
    op.execute('DROP INDEX IF EXISTS ix_outbox_pending_publish')
    op.execute('DROP INDEX IF EXISTS ix_processing_runs_queued_dispatch')
    op.execute('DROP INDEX IF EXISTS ix_processing_runs_lease_sweep')
