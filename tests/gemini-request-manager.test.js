import test from "node:test";
import assert from "node:assert/strict";
import { createGeminiFetch } from "../ai/gemini-request-manager.js";

function fakePool({ globalLimit = 20 } = {}) {
  const usage = [];
  const cache = new Map();
  const client = {
    async query(sql, values = []) {
      if (sql.includes("COUNT(*) FILTER")) {
        const userId = values[0];
        const now = Date.now();
        return { rows: [{
          user_hour: usage.filter((item) => item.userId === userId && now - item.at < 3600000).length,
          user_day: usage.filter((item) => item.userId === userId && now - item.at < 86400000).length,
          global_day: usage.filter((item) => now - item.at < 86400000).length,
        }] };
      }
      if (sql.includes("INSERT INTO ai_usage")) {
        usage.push({ userId: values[0], at: Date.now() });
        return { rows: [] };
      }
      return { rows: [] };
    },
    release() {},
  };
  return {
    usage,
    async connect() { return client; },
    async query(sql, values = []) {
      if (sql.includes("SELECT response_json")) {
        const item = cache.get(values[0]);
        return { rows: item && item.userId === values[1] ? [{ response_json: item.payload }] : [] };
      }
      if (sql.includes("INSERT INTO ai_response_cache")) {
        cache.set(values[0], { userId: values[1], payload: JSON.parse(values[2]) });
      }
      return { rows: [] };
    },
  };
}

test("Gemini response cache reuses an identical completed response", async () => {
  const pool = fakePool();
  let calls = 0;
  const request = createGeminiFetch({
    pool, userId: "user-1",
    fetchImpl: async () => {
      calls += 1;
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "Hello" }] } }] }), {
        status: 200, headers: { "content-type": "application/json" },
      });
    },
  });
  const url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent";
  const options = { method: "POST", body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "Hello" }] }] }) };
  const first = await request(url, options);
  const second = await request(url, options);
  assert.equal((await first.json()).candidates[0].content.parts[0].text, "Hello");
  assert.equal(second.headers.get("x-taskmind-cache"), "HIT");
  assert.equal(calls, 1);
  assert.equal(pool.usage.length, 1);
});

test("tool-call responses are not cached because replay could repeat writes", async () => {
  const pool = fakePool();
  let calls = 0;
  const request = createGeminiFetch({
    pool, userId: "user-1",
    fetchImpl: async () => {
      calls += 1;
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ functionCall: { name: "add_task", args: { todo: "x" } } }] } }] }), { status: 200 });
    },
  });
  const options = { method: "POST", body: JSON.stringify({ prompt: "add task" }) };
  await request("https://example.test/generateContent", options);
  await request("https://example.test/generateContent", options);
  assert.equal(calls, 2);
});

test("global daily limit blocks calls before contacting Gemini", async () => {
  const pool = fakePool();
  let calls = 0;
  const request = createGeminiFetch({
    pool, userId: "user-1", limits: { globalDay: 1 },
    fetchImpl: async () => {
      calls += 1;
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }), { status: 200 });
    },
  });
  await request("https://example.test/generateContent", { method: "POST", body: '{"prompt":"first"}' });
  await assert.rejects(
    request("https://example.test/generateContent", { method: "POST", body: '{"prompt":"second"}' }),
    (error) => error.statusCode === 429 && /shared daily AI budget/.test(error.message),
  );
  assert.equal(calls, 1);
});

test("response cache is isolated by authenticated user", async () => {
  const pool = fakePool();
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "private" }] } }] }), { status: 200 });
  };
  const options = { method: "POST", body: '{"prompt":"same"}' };
  await createGeminiFetch({ pool, userId: "user-1", fetchImpl })("https://example.test/generateContent", options);
  await createGeminiFetch({ pool, userId: "user-2", fetchImpl })("https://example.test/generateContent", options);
  assert.equal(calls, 2);
});

test("Gemini 429 errors become a clear no-retry response", async () => {
  const pool = fakePool();
  const request = createGeminiFetch({
    pool, userId: "user-1",
    fetchImpl: async () => new Response(JSON.stringify({ error: { message: "provider quota details" } }), { status: 429 }),
  });
  const response = await request("https://example.test/generateContent", { method: "POST", body: '{"prompt":"quota"}' });
  const payload = await response.json();
  assert.equal(response.status, 429);
  assert.match(payload.error.message, /stopped automatic retries/);
  assert.equal(response.headers.get("retry-after"), "3600");
});
