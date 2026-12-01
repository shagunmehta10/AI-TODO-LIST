import test from "node:test";
import assert from "node:assert/strict";
import { createApiServer } from "../api/server.js";

async function withServer(callback, options = {}) {
  const server = createApiServer({
    service: {
      async listTasks() { return []; },
      async searchTasks() { return []; },
      async createTask() { return {}; },
      async setTaskCompletion() { return {}; },
      async deleteTask() { return {}; },
    },
    authenticate: async (request) => {
      if (!request.headers["x-test-user"]) throw Object.assign(new Error("Sign in to continue."), { statusCode: 401 });
      return { userId: request.headers["x-test-user"] };
    },
    ...options,
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = "http://127.0.0.1:" + server.address().port;
  try { await callback(baseUrl); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

test("workspace assistant API requires Clerk identity and forwards the authenticated user", async () => {
  let received;
  const noteRetriever = async ({ query, userId }) => [{ id: 4, title: "Notebook idea", query, userId }];
  await withServer(async (baseUrl) => {
    const unauthorized = await fetch(baseUrl + "/api/ai/assistant", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "List my tasks" }),
    });
    assert.equal(unauthorized.status, 401);
    const response = await fetch(baseUrl + "/api/ai/assistant", {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-abc" },
      body: JSON.stringify({ message: "List my tasks", history: [{ role: "user", text: "Earlier context" }] }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { reply: "Your tasks are empty.", actions: [] });
  }, {
    retrieveRelevantNotes: noteRetriever,
    workspaceAssistant: async (input) => {
      received = input;
      return { reply: "Your tasks are empty.", actions: [] };
    },
  });
  assert.equal(received.userId, "user-abc");
  assert.equal(received.message, "List my tasks");
  assert.deepEqual(received.history, [{ role: "user", text: "Earlier context" }]);
  assert.equal(received.retrieveRelevantNotes, noteRetriever);
});
