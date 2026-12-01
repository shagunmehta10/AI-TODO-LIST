import test from "node:test";
import assert from "node:assert/strict";
import { createTaskRagRetriever } from "../ai/task-rag.js";

test("task RAG embeds unindexed tasks and semantically retrieves relevant history", async () => {
  const calls = [];
  const pool = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql.startsWith("SELECT id, todo")) return { rows: [{ id: 4, todo: "Complete mock interview practice", completed: true }] };
      if (sql.startsWith("SELECT task_id")) return { rows: [] };
      if (sql.startsWith("INSERT INTO task_embeddings")) return { rows: [] };
      if (sql.includes("ORDER BY e.embedding")) return { rows: [{ id: 4, todo: "Complete mock interview practice", completed: true, similarity: "0.93" }] };
      throw new Error("Unexpected SQL query");
    },
  };
  const retriever = createTaskRagRetriever({
    pool, geminiApiKey: "test-key",
    fetch: async (_url, options) => {
      const body = JSON.parse(options.body);
      return { ok: true, async json() { return { embeddings: body.requests.map((request) => ({ values: Array.from({ length: 768 }, () => request.content.parts[0].text.length / 100) })) }; } };
    },
  });
  const results = await retriever({ goal: "Prepare for a software engineering interview", provider: "gemini", userId: "user_123" });
  assert.equal(results.length, 1);
  assert.equal(results[0].id, 4);
  assert.equal(results[0].similarity, 0.93);
  assert.equal(calls.filter((call) => call.sql.startsWith("INSERT INTO task_embeddings")).length, 1);
  assert.match(calls.at(-1).sql, /embedding <=>/);
  assert.match(calls[0].sql, /user_id = \$2/);
  assert.deepEqual(calls[0].params, [100, "user_123"]);
  assert.match(calls.at(-1).sql, /t\.user_id = \$3/);
  assert.equal(calls.at(-1).params[2], "user_123");
});

test("task RAG returns empty results without embedding calls when no tasks exist", async () => {
  const retriever = createTaskRagRetriever({ pool: { async query() { return { rows: [] }; } } });
  assert.deepEqual(await retriever({ goal: "Plan my study week", provider: "gemini" }), []);
});
