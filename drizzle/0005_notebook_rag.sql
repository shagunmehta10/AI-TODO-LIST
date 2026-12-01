CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS note_embeddings (
  note_id integer PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  content_hash text NOT NULL,
  embedding vector(768) NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS note_embeddings_user_idx
  ON note_embeddings (user_id);

CREATE INDEX IF NOT EXISTS note_embeddings_cosine_idx
  ON note_embeddings USING hnsw (embedding vector_cosine_ops);
