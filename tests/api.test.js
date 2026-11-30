import test from "node:test";
import assert from "node:assert/strict";
import { createApiServer } from "../api/server.js";

function createRepository() {
  let nextId = 1;
  const tasks = [];
  return {
    async list() { return [...tasks]; },
    async create(todo) {
      const task = { id: nextId++, todo };
      tasks.push(task);
      return task;
    },
    async deleteById(id) {
      const index = tasks.findIndex((task) => task.id === id);
      if (index < 0) return { message: "No task found with that ID." };
      return tasks.splice(index, 1)[0];
    },
    async search(query) {
      return tasks.filter((task) => task.todo.toLowerCase().includes(query.toLowerCase()));
    },
  };
}

async function withServer(callback, options = {}) {
  const server = createApiServer({ repository: createRepository(), ...options });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await callback(baseUrl);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test("health endpoint reports API status", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "ok", service: "taskmind-api" });
  });
});

test("task API supports create, list, search and delete", async () => {
  await withServer(async (baseUrl) => {
    const createdResponse = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ todo: "Practice DSA daily" }),
    });
    assert.equal(createdResponse.status, 201);
    const { task } = await createdResponse.json();
    assert.deepEqual(task, { id: 1, todo: "Practice DSA daily" });

    const listResponse = await fetch(`${baseUrl}/api/tasks`);
    assert.deepEqual((await listResponse.json()).tasks, [task]);

    const searchResponse = await fetch(`${baseUrl}/api/tasks/search?q=dsa`);
    assert.deepEqual((await searchResponse.json()).tasks, [task]);

    const deleteResponse = await fetch(`${baseUrl}/api/tasks/1`, { method: "DELETE" });
    assert.deepEqual((await deleteResponse.json()).task, task);

    const emptyResponse = await fetch(`${baseUrl}/api/tasks`);
    assert.deepEqual((await emptyResponse.json()).tasks, []);
  });
});

test("task API rejects invalid task input", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ todo: "  " }),
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /non-empty todo/);
  });
});

test("task API rejects malformed JSON", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{invalid",
    });
    assert.equal(response.status, 400);
  });
});

test("task API enforces configured browser origin", async () => {
  await withServer(async (baseUrl) => {
    const denied = await fetch(`${baseUrl}/api/tasks`, {
      headers: { origin: "https://untrusted.example" },
    });
    assert.equal(denied.status, 403);

    const allowed = await fetch(`${baseUrl}/api/tasks`, {
      headers: { origin: "https://taskmind.example" },
    });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers.get("access-control-allow-origin"), "https://taskmind.example");
  }, { allowedOrigin: "https://taskmind.example" });
});

test("task API returns not found for a missing task", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/tasks/999`, { method: "DELETE" });
    assert.equal(response.status, 404);
    assert.match((await response.json()).error, /No task found/);
  });
});

test("task API rejects invalid search input", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/tasks/search?q=%20`);
    assert.equal(response.status, 400);
  });
});
