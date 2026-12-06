"""Durable content-addressed artifact blobs in PostgreSQL."""
from alembic import op
import sqlalchemy as sa

revision = '0015'
down_revision = '0014'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        'storage_blobs',
        sa.Column('sha256', sa.String(64), primary_key=True),
        sa.Column('content', sa.LargeBinary(), nullable=False),
        sa.Column('size_bytes', sa.BigInteger(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.CheckConstraint("sha256 ~ '^[0-9a-f]{64}$'", name='sha256_format'),
        sa.CheckConstraint('size_bytes >= 0', name='size_nonnegative'),
        sa.CheckConstraint('octet_length(content) = size_bytes', name='content_size'),
    )


def downgrade():
    op.drop_table('storage_blobs')
