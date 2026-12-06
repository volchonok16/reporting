"""Track chunk_count on storage_blobs so completeness checks avoid TOAST scans."""
from alembic import op
import sqlalchemy as sa

revision = '0018'
down_revision = '0017'
branch_labels = None
depends_on = None

CHUNK_BYTES = 1024 * 1024


def upgrade():
    op.add_column('storage_blobs', sa.Column('chunk_count', sa.Integer(), nullable=True))
    op.execute(f"""
        UPDATE storage_blobs b
        SET chunk_count = CASE
            WHEN b.size_bytes = 0 THEN 0
            ELSE ((b.size_bytes + {CHUNK_BYTES} - 1) / {CHUNK_BYTES})
        END
        WHERE EXISTS (SELECT 1 FROM storage_blob_chunks c WHERE c.sha256 = b.sha256)
           OR b.size_bytes = 0
    """)
    # Incomplete rows (meta without matching chunks) stay NULL until repaired by publish.
    op.execute(f"""
        UPDATE storage_blobs b
        SET chunk_count = NULL
        WHERE b.size_bytes > 0
          AND coalesce((SELECT count(*) FROM storage_blob_chunks c WHERE c.sha256 = b.sha256), 0)
              <> ((b.size_bytes + {CHUNK_BYTES} - 1) / {CHUNK_BYTES})
    """)
    op.create_check_constraint('chunk_count_nonnegative', 'storage_blobs', 'chunk_count IS NULL OR chunk_count >= 0')


def downgrade():
    op.drop_constraint('chunk_count_nonnegative', 'storage_blobs', type_='check')
    op.drop_column('storage_blobs', 'chunk_count')
