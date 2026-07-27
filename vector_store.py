"""
vector_store.py — PDF ingestion and pgvector similarity search.

Cost optimisations:
  - text-embedding-3-small (1536 dims, 6.5x cheaper than large)
  - Batch embeddings (1 API call per PDF, not 1 per chunk)
  - Duplicate detection (skip already-indexed PDFs)
  - IVFFlat index for fast similarity search
"""

import os
import json
import tempfile
import requests
from psycopg2.extras import RealDictCursor
from pypdf import PdfReader
from dotenv import load_dotenv
from openrouter import get_embedding, get_embeddings_batch

load_dotenv()

DATABASE_URL     = os.getenv("DATABASE_URL")
COLLECTION_NAME  = "mockmaster_knowledge"
EMBEDDING_DIM    = 1536   # text-embedding-3-small (was 3072 for large)
CHUNK_SIZE       = 800
CHUNK_OVERLAP    = 100


# ── DB helpers ─────────────────────────────────────────────────────────────────

def _get_conn():
    from database import engine
    return engine.raw_connection()



def _ensure_table(conn):
    """Create vector extension + document table + IVFFlat index if they don't exist."""
    with conn.cursor() as cur:
        cur.execute("CREATE EXTENSION IF NOT EXISTS vector")
        cur.execute(f"""
            CREATE TABLE IF NOT EXISTS {COLLECTION_NAME} (
                id        SERIAL PRIMARY KEY,
                content   TEXT    NOT NULL,
                metadata  JSONB   DEFAULT '{{}}',
                embedding vector({EMBEDDING_DIM})
            )
        """)
        # IVFFlat index — dramatically faster similarity search at scale
        cur.execute(f"""
            DO $$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_indexes
                    WHERE indexname = '{COLLECTION_NAME}_embedding_idx'
                ) THEN
                    CREATE INDEX {COLLECTION_NAME}_embedding_idx
                    ON {COLLECTION_NAME}
                    USING ivfflat (embedding vector_cosine_ops)
                    WITH (lists = 100);
                END IF;
            END $$;
        """)
    conn.commit()


# ── Text processing ────────────────────────────────────────────────────────────

def _split_text(text: str) -> list[str]:
    """Simple overlap-aware chunker."""
    if len(text) <= CHUNK_SIZE:
        return [text.strip()] if text.strip() else []

    chunks = []
    start  = 0
    while start < len(text):
        end = start + CHUNK_SIZE
        if end < len(text):
            for sep in ["\n\n", "\n", ". ", " "]:
                idx = text.rfind(sep, start, end)
                if idx > start:
                    end = idx + len(sep)
                    break
        chunk = text[start:end].strip()
        if chunk:
            chunks.append(chunk)
        start = end - CHUNK_OVERLAP
    return chunks


def _pdf_to_pages(path: str) -> list[dict]:
    """Extract text page-by-page using pypdf."""
    reader = PdfReader(path)
    pages  = []
    for i, page in enumerate(reader.pages):
        text = page.extract_text() or ""
        if text.strip():
            pages.append({"content": text, "page": i + 1})
    return pages


def _is_already_indexed(conn, metadata: dict) -> bool:
    """Check if this exact file (by public_id or subject+topic combo) is already indexed."""
    with conn.cursor() as cur:
        if metadata.get("public_id"):
            cur.execute(
                f"SELECT 1 FROM {COLLECTION_NAME} WHERE metadata->>'public_id' = %s LIMIT 1",
                (metadata["public_id"],)
            )
        else:
            cur.execute(
                f"""SELECT 1 FROM {COLLECTION_NAME}
                    WHERE metadata->>'subject' = %s AND metadata->>'topic' = %s LIMIT 1""",
                (metadata.get("subject", ""), metadata.get("topic", ""))
            )
        return cur.fetchone() is not None


# ── Public API ─────────────────────────────────────────────────────────────────

def build_vector_db(pdf_path_or_url: str, metadata: dict):
    """
    Download (if URL), parse PDF, chunk text, embed in batch, and store in PostgreSQL.
    Skips if file is already indexed (duplicate detection).
    """
    temp_path = None
    try:
        if pdf_path_or_url.startswith("http"):
            resp = requests.get(pdf_path_or_url, timeout=30)
            resp.raise_for_status()
            with tempfile.NamedTemporaryFile(delete=False, suffix=".pdf") as tmp:
                tmp.write(resp.content)
                temp_path = tmp.name
            target = temp_path
        else:
            target = pdf_path_or_url

        conn = _get_conn()
        _ensure_table(conn)

        # ── Duplicate detection: skip if already embedded ─────────────────────
        if _is_already_indexed(conn, metadata):
            print(f"[VectorStore] Already indexed, skipping: {metadata}")
            conn.close()
            return

        pages = _pdf_to_pages(target)
        if not pages:
            print("[VectorStore] No text extracted from PDF.")
            conn.close()
            return

        # Build all chunks with full metadata
        chunk_texts = []
        chunk_metas = []
        for page in pages:
            for chunk in _split_text(page["content"]):
                chunk_texts.append(chunk)
                chunk_metas.append({**metadata, "page": page["page"]})

        # ── Batch embed: single API call instead of N calls ───────────────────
        embeddings = get_embeddings_batch(chunk_texts)

        with conn.cursor() as cur:
            for text, meta, emb in zip(chunk_texts, chunk_metas, embeddings):
                cur.execute(
                    f"""INSERT INTO {COLLECTION_NAME} (content, metadata, embedding)
                        VALUES (%s, %s, %s::vector)""",
                    (text, json.dumps(meta), str(emb)),
                )
        conn.commit()
        conn.close()
        print(f"[VectorStore] Stored {len(chunk_texts)} chunks for {metadata}.")

    except Exception as e:
        print(f"[VectorStore] build_vector_db error: {e}")
        raise
    finally:
        if temp_path and os.path.exists(temp_path):
            os.remove(temp_path)


def rebuild_vector_db(materials_data: list):
    """Wipe entire collection and rebuild from a list of material dicts."""
    if not materials_data:
        return

    conn = _get_conn()
    _ensure_table(conn)
    with conn.cursor() as cur:
        cur.execute(f"DELETE FROM {COLLECTION_NAME}")
    conn.commit()
    conn.close()

    for item in materials_data:
        try:
            build_vector_db(item["path"], item["metadata"])
        except Exception as e:
            print(f"[VectorStore] rebuild error for {item.get('path')}: {e}")


def similarity_search(query: str, k: int = 2, filter_metadata: dict = None) -> list[str]:
    """
    Return the k most relevant text chunks for a query.
    Default k=2 (was 5) to reduce context tokens injected into prompts.
    """
    try:
        embedding     = get_embedding(query)
        embedding_str = str(embedding)

        conn = _get_conn()
        _ensure_table(conn)

        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            if filter_metadata:
                cur.execute(
                    f"""SELECT content FROM {COLLECTION_NAME}
                        WHERE metadata @> %s::jsonb
                        ORDER BY embedding <=> %s::vector
                        LIMIT %s""",
                    (json.dumps(filter_metadata), embedding_str, k),
                )
            else:
                cur.execute(
                    f"""SELECT content FROM {COLLECTION_NAME}
                        ORDER BY embedding <=> %s::vector
                        LIMIT %s""",
                    (embedding_str, k),
                )
            rows = cur.fetchall()
        conn.close()
        return [row["content"] for row in rows]

    except Exception as e:
        print(f"[VectorStore] similarity_search error: {e}")
        return []


def has_documents(filter_metadata: dict = None) -> bool:
    """Return True if the vector store contains at least one document chunk matching the filter."""
    try:
        conn = _get_conn()
        _ensure_table(conn)
        with conn.cursor() as cur:
            if filter_metadata:
                cur.execute(
                    f"SELECT 1 FROM {COLLECTION_NAME} WHERE metadata @> %s::jsonb LIMIT 1",
                    (json.dumps(filter_metadata),)
                )
            else:
                cur.execute(f"SELECT 1 FROM {COLLECTION_NAME} LIMIT 1")
            exists = cur.fetchone() is not None
        conn.close()
        return exists
    except Exception:
        return False


def delete_document_vectors(public_id: str) -> int:
    """
    Delete all vector chunks belonging to a specific document (matched by public_id).

    Call this whenever a StudyMaterial is deleted to prevent RAG pollution from
    stale/outdated embeddings accumulating in the vector store.

    Returns the number of deleted rows.
    """
    if not public_id:
        return 0
    try:
        conn = _get_conn()
        _ensure_table(conn)
        with conn.cursor() as cur:
            cur.execute(
                f"DELETE FROM {COLLECTION_NAME} WHERE metadata->>'public_id' = %s",
                (public_id,)
            )
            deleted = cur.rowcount
        conn.commit()
        conn.close()
        print(f"[VectorStore] Purged {deleted} chunks for public_id={public_id!r}")
        return deleted
    except Exception as e:
        print(f"[VectorStore] delete_document_vectors error: {e}")
        return 0
