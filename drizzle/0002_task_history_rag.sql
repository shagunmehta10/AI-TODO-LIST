CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS task_embeddings (
  task_id integer PRIMARY KEY REFERENCES todos(id) ON DELETE CASCADE,
  content_hash text NOT NULL,
  embedding vector(768) NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS task_embeddings_cosine_idx
  ON task_embeddings USING hnsw (embedding vector_cosine_ops);
