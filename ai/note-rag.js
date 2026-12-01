import { createHash } from "node:crypto";
import { contentHash, embeddingIdentity, toVectorLiteral, createEmbeddings } from "./task-rag.js";

const MAX_NOTES_TO_INDEX = 100;

function noteText(note) {
  return [note.title, note.content].filter(Boolean).join("\n\n").slice(0, 12000);
}

/**
 * Semantic retrieval for the signed-in user's notebook.
 * Embeddings are cached in note_embeddings and refreshed only when note text changes.
 */
export function createNoteRagRetriever({ pool, ...dependencies } = {}) {
  if (!pool || typeof pool.query !== "function") {
    throw new Error("A PostgreSQL pool is required for notebook RAG.");
  }

  return async function retrieveRelevantNotes({ query, provider = process.env.AI_PROVIDER ?? "gemini", limit = 5, userId, fetch: requestFetch } = {}) {
    if (typeof userId !== "string" || !userId.trim()) {
      throw new Error("An authenticated user is required for notebook retrieval.");
    }
    const searchText = String(query ?? "").trim();
    if (searchText.length < 3) return [];
    const boundedLimit = Math.max(1, Math.min(8, Number.isInteger(limit) ? limit : 5));
    const notesResult = await pool.query(
      `SELECT id, title, content FROM notes
       WHERE user_id = $1
       ORDER BY updated_at DESC, id DESC LIMIT $2`,
      [userId, MAX_NOTES_TO_INDEX],
    );
    const notes = notesResult.rows ?? [];
    const embeddingDependencies = requestFetch ? { ...dependencies, fetch: requestFetch } : dependencies;
    if (!notes.length) return [];

    const identity = embeddingIdentity(provider, dependencies);
    const indexedResult = await pool.query(
      "SELECT note_id, content_hash FROM note_embeddings WHERE user_id = $1 AND note_id = ANY($2::int[])",
      [userId, notes.map((note) => note.id)],
    );
    const indexed = new Map((indexedResult.rows ?? []).map((row) => [row.note_id, row.content_hash]));
    const noteHash = (note) => contentHash(`${identity}\\0${noteText(note)}`);
    const missing = notes.filter((note) => indexed.get(note.id) !== noteHash(note));
    if (missing.length) {
      const vectors = await createEmbeddings(missing.map(noteText), provider, embeddingDependencies);
      if (vectors.length !== missing.length) throw new Error("The embedding provider returned an incomplete note batch.");
      for (let i = 0; i < missing.length; i += 1) {
        const note = missing[i];
        await pool.query(
          `INSERT INTO note_embeddings (note_id, user_id, content_hash, embedding, updated_at)
           VALUES ($1, $2, $3, $4::vector, NOW())
           ON CONFLICT (note_id) DO UPDATE
           SET user_id = EXCLUDED.user_id, content_hash = EXCLUDED.content_hash,
               embedding = EXCLUDED.embedding, updated_at = NOW()`,
          [note.id, userId, noteHash(note), toVectorLiteral(vectors[i])],
        );
      }
    }

    const [queryEmbedding] = await createEmbeddings([searchText], provider, embeddingDependencies, "RETRIEVAL_QUERY");
    const result = await pool.query(
      `SELECT n.id, n.title, LEFT(n.content, 5000) AS content,
              1 - (e.embedding <=> $1::vector) AS similarity
       FROM note_embeddings e
       JOIN notes n ON n.id = e.note_id AND n.user_id = e.user_id
       WHERE e.user_id = $3
         AND 1 - (e.embedding <=> $1::vector) >= 0.35
       ORDER BY e.embedding <=> $1::vector
       LIMIT $2`,
      [toVectorLiteral(queryEmbedding), boundedLimit, userId],
    );
    return (result.rows ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      content: row.content,
      similarity: Number(row.similarity),
    }));
  };
}
