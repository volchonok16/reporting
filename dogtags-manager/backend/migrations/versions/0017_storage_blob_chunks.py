"""Split storage_blobs.content into chunk rows to bound peak memory."""
from alembic import op

revision = '0017'
down_revision = '0016'
branch_labels = None
depends_on = None

# 1 MiB chunks keep row count modest while avoiding whole-blob RAM copies.
CHUNK_BYTES = 1024 * 1024


def upgrade():
    op.execute("""
        CREATE TABLE storage_blob_chunks (
            sha256 VARCHAR(64) NOT NULL,
            chunk_index INTEGER NOT NULL,
            content BYTEA NOT NULL,
            CONSTRAINT pk_storage_blob_chunks PRIMARY KEY (sha256, chunk_index),
            CONSTRAINT fk_storage_blob_chunks_sha256_storage_blobs
                FOREIGN KEY (sha256) REFERENCES storage_blobs (sha256) ON DELETE CASCADE,
            CONSTRAINT ck_storage_blob_chunks_chunk_index CHECK (chunk_index >= 0),
            CONSTRAINT ck_storage_blob_chunks_content_nonempty CHECK (octet_length(content) > 0)
        )
    """)
    # Online copy: substring is 1-based; empty blobs stay metadata-only.
    op.execute(f"""
        INSERT INTO storage_blob_chunks (sha256, chunk_index, content)
        SELECT b.sha256,
               gs.chunk_index,
               substring(b.content FROM (gs.chunk_index * {CHUNK_BYTES} + 1) FOR {CHUNK_BYTES})
        FROM storage_blobs b
        CROSS JOIN LATERAL generate_series(
            0,
            GREATEST(0, (octet_length(b.content) - 1) / {CHUNK_BYTES})
        ) AS gs(chunk_index)
        WHERE b.size_bytes > 0
    """)
    op.execute("""
        DO $$
        DECLARE
            bad INTEGER;
        BEGIN
            SELECT count(*) INTO bad
            FROM storage_blobs b
            WHERE b.size_bytes <> coalesce((
                SELECT sum(octet_length(c.content))
                FROM storage_blob_chunks c
                WHERE c.sha256 = b.sha256
            ), 0);
            IF bad > 0 THEN
                RAISE EXCEPTION 'storage_blob_chunks migration checksum failed for % blobs', bad;
            END IF;
        END $$
    """)
    op.execute('ALTER TABLE storage_blobs DROP CONSTRAINT IF EXISTS ck_storage_blobs_content_size')
    op.execute('ALTER TABLE storage_blobs DROP CONSTRAINT IF EXISTS content_size')
    op.drop_column('storage_blobs', 'content')


def downgrade():
    op.execute('ALTER TABLE storage_blobs ADD COLUMN content BYTEA')
    op.execute("""
        UPDATE storage_blobs b
        SET content = coalesce((
            SELECT decode(string_agg(encode(c.content, 'hex'), '' ORDER BY c.chunk_index), 'hex')
            FROM storage_blob_chunks c
            WHERE c.sha256 = b.sha256
        ), ''::bytea)
    """)
    op.execute('ALTER TABLE storage_blobs ALTER COLUMN content SET NOT NULL')
    op.execute("""
        ALTER TABLE storage_blobs
        ADD CONSTRAINT content_size CHECK (octet_length(content) = size_bytes)
    """)
    op.execute('DROP TABLE storage_blob_chunks')
