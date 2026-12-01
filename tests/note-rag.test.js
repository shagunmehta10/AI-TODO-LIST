import test from "node:test";
import assert from "node:assert/strict";
import { createNoteRagRetriever } from "../ai/note-rag.js";

test("notebook RAG indexes changed notes and retrieves semantically for only the signed-in user", async () => {
  const calls = [];
  const pool = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql.includes("SELECT id, title, content FROM notes")) {
        return { rows: [{ id: 12, title: "Interview preparation", content: "Review system design and distributed databases." }] };
      }
      if (sql.startsWith("SELECT note_id")) return { rows: [] };
      if (sql.startsWith("INSERT INTO note_embeddings")) return { rows: [] };
      if (sql.includes("ORDER BY e.embedding")) {
        return { rows: [{ id: 12, title: "Interview preparation", content: "Review system design and distributed databases.", similarity: "0.91" }] };
      }
      throw new Error("Unexpected SQL: " + sql);
    },
  };
  const retriever = createNoteRagRetriever({
    pool,
    geminiApiKey: "test-key",
    fetch: async (_url, options) => {
      const body = JSON.parse(options.body);
      return {
        ok: true,
        async json() {
          return { embeddings: body.requests.map((request) => ({
            values: Array.from({ length: 768 }, () => request.content.parts[0].text.length / 100),
          })) };
        },
      };
    },
  });
  const results = await retriever({ query: "How should I prepare for a technical interview?", provider: "gemini", userId: "user_123" });
  assert.equal(results.length, 1);
  assert.equal(results[0].id, 12);
  assert.equal(results[0].similarity, 0.91);
  assert.equal(calls.filter((call) => call.sql.startsWith("INSERT INTO note_embeddings")).length, 1);
  assert.deepEqual(calls[0].params, ["user_123", 100]);
  assert.match(calls.at(-1).sql, /e\.user_id = \$3/);
  assert.equal(calls.at(-1).params[2], "user_123");
});

test("notebook RAG requires an authenticated user and skips short queries", async () => {
  const retriever = createNoteRagRetriever({ pool: { async query() { throw new Error("must not query"); } } });
  await assert.rejects(retriever({ query: "notes", userId: null }), /authenticated user/);
  assert.deepEqual(await retriever({ query: "hi", userId: "user_123" }), []);
});
