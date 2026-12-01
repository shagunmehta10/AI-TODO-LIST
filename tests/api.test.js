import test from "node:test";
import assert from "node:assert/strict";
import { createApiServer } from "../api/server.js";

function createRepository() {
  let nextId = 1;
  const tasks = [];
  return {
    async list(userId) { return tasks.filter((task) => task.userId === (userId ?? null)).map(({ userId: _userId, ...task }) => task); },
    async create(todo, userId) {
      const task = { id: nextId++, todo, completed: false, userId: userId ?? null };
      tasks.push(task);
      const { userId: _userId, ...publicTask } = task;
      return publicTask;
    },
    async updateCompletion(id, completed, userId) {
      const task = tasks.find((item) => item.id === id && item.userId === (userId ?? null));
      if (!task) return { message: "No task found with that ID." };
      task.completed = completed;
      const { userId: _userId, ...publicTask } = task;
      return publicTask;
    },
    async deleteById(id, userId) {
      const index = tasks.findIndex((task) => task.id === id && task.userId === (userId ?? null));
      if (index < 0) return { message: "No task found with that ID." };
      const { userId: _userId, ...publicTask } = tasks.splice(index, 1)[0];
      return publicTask;
    },
    async search(query, userId) {
      return tasks.filter((task) => task.userId === (userId ?? null) && task.todo.toLowerCase().includes(query.toLowerCase())).map(({ userId: _userId, ...task }) => task);
    },
  };
}

async function withServer(callback, options = {}) {
  const server = createApiServer({ repository: createRepository(), requireAuthentication: false, ...options });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await callback(baseUrl);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}


test("protected API routes require authentication by default", async () => {
  const server = createApiServer({
    repository: createRepository(),
    authenticate: async () => { throw Object.assign(new Error("Sign in to continue."), { statusCode: 401 }); },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    const protectedResponse = await fetch(`${baseUrl}/api/tasks`);
    assert.equal(protectedResponse.status, 401);
    assert.deepEqual(await protectedResponse.json(), { error: "Sign in to continue." });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});


test("authenticated users cannot read, update, or delete each other's tasks", async () => {
  const repository = createRepository();
  const server = createApiServer({
    repository,
    authenticate: async (request) => {
      const userId = request.headers["x-test-user"];
      if (!userId) throw Object.assign(new Error("Sign in to continue."), { statusCode: 401 });
      return { userId };
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const headersFor = (userId) => ({ "content-type": "application/json", "x-test-user": userId });
  try {
    const aliceCreate = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST", headers: headersFor("alice"), body: JSON.stringify({ todo: "Alice private task" }),
    });
    const aliceTask = (await aliceCreate.json()).task;
    const bobCreate = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST", headers: headersFor("bob"), body: JSON.stringify({ todo: "Bob private task" }),
    });
    const bobTask = (await bobCreate.json()).task;

    const aliceList = await fetch(`${baseUrl}/api/tasks`, { headers: headersFor("alice") });
    assert.deepEqual((await aliceList.json()).tasks.map((task) => task.todo), ["Alice private task"]);
    const bobList = await fetch(`${baseUrl}/api/tasks`, { headers: headersFor("bob") });
    assert.deepEqual((await bobList.json()).tasks.map((task) => task.todo), ["Bob private task"]);

    const crossUpdate = await fetch(`${baseUrl}/api/tasks/${aliceTask.id}`, {
      method: "PATCH", headers: headersFor("bob"), body: JSON.stringify({ completed: true }),
    });
    assert.equal(crossUpdate.status, 404);
    const crossDelete = await fetch(`${baseUrl}/api/tasks/${aliceTask.id}`, {
      method: "DELETE", headers: headersFor("bob"),
    });
    assert.equal(crossDelete.status, 404);

    const aliceAfter = await fetch(`${baseUrl}/api/tasks`, { headers: headersFor("alice") });
    assert.deepEqual((await aliceAfter.json()).tasks, [aliceTask]);
    const bobAfter = await fetch(`${baseUrl}/api/tasks`, { headers: headersFor("bob") });
    assert.deepEqual((await bobAfter.json()).tasks, [bobTask]);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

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
    assert.deepEqual(task, { id: 1, todo: "Practice DSA daily", completed: false });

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

test("task API updates completion and validates the request", async () => {
  await withServer(async (baseUrl) => {
    const created = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ todo: "Finish API tests" }),
    });
    const { task } = await created.json();
    const updated = await fetch(`${baseUrl}/api/tasks/${task.id}`, {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ completed: true }),
    });
    assert.equal(updated.status, 200);
    const updatedBody = await updated.json();
    assert.equal(updatedBody.task.completed, true);
    assert.equal(updatedBody.task.todo, task.todo);
    const list = await fetch(`${baseUrl}/api/tasks`);
    assert.equal((await list.json()).tasks[0].completed, true);
    const invalid = await fetch(`${baseUrl}/api/tasks/${task.id}`, {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ completed: "yes" }),
    });
    assert.equal(invalid.status, 400);
    const missing = await fetch(`${baseUrl}/api/tasks/999`, {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ completed: true }),
    });
    assert.equal(missing.status, 404);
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

test("AI planner returns a proposed plan without saving tasks", async () => {
  const proposed = {
    provider: "gemini",
    summary: "A focused three-step preparation plan.",
    tasks: [
      { title: "Review arrays and strings", day: 1, priority: "high", estimatedMinutes: 45, reason: "Build a strong DSA foundation." },
      { title: "Practice Node.js fundamentals", day: 2, priority: "medium", estimatedMinutes: 60, reason: "Refresh backend concepts." },
      { title: "Complete a mock interview", day: 3, priority: "low", estimatedMinutes: 45, reason: "Practice explaining solutions." },
    ],
  };
  const server = createApiServer({
    repository: createRepository(),
    requireAuthentication: false,
    planGenerator: async (input) => {
      assert.deepEqual(input, { goal: "Prepare for an interview", durationDays: 3, provider: "gemini" });
      return proposed;
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await fetch(`${baseUrl}/api/ai/plan`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ goal: "Prepare for an interview", durationDays: 3, provider: "gemini" }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).plan, proposed);
    const tasks = await fetch(`${baseUrl}/api/tasks`);
    assert.deepEqual((await tasks.json()).tasks, []);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("AI planner validates input and rejects unsupported providers", async () => {
  await withServer(async (baseUrl) => {
    const shortGoal = await fetch(`${baseUrl}/api/ai/plan`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ goal: "short", durationDays: 3, provider: "gemini" }),
    });
    assert.equal(shortGoal.status, 400);
    const unsupported = await fetch(`${baseUrl}/api/ai/plan`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ goal: "Prepare for an interview", durationDays: 3, provider: "unknown" }),
    });
    assert.equal(unsupported.status, 400);
  });
});

test("approving a plan saves tasks only after explicit approval", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/ai/plan/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tasks: [
        { title: "Review arrays", day: 1, priority: "high", estimatedMinutes: 45 },
        { title: "Practice Node.js", day: 2, priority: "medium", estimatedMinutes: 60 },
      ] }),
    });
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.equal(result.count, 2);
    assert.deepEqual(result.tasks, [
      { id: 1, todo: "[Day 1 · high · 45 min] Review arrays", completed: false },
      { id: 2, todo: "[Day 2 · medium · 60 min] Practice Node.js", completed: false },
    ]);
    const list = await fetch(`${baseUrl}/api/tasks`);
    assert.equal((await list.json()).tasks.length, 2);
  });
});

test("plan approval rejects invalid task details", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/ai/plan/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tasks: [{ title: "Do something", day: 0, priority: "urgent", estimatedMinutes: 10 }] }),
    });
    assert.equal(response.status, 400);
  });
});

test("AI planning endpoint forwards semantic retrieval to the LangGraph dependency", async () => {
  const expected = [{ id: 8, todo: "Practice system design", completed: false, similarity: 0.88 }];
  let receivedRetriever;
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/ai/plan`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ goal: "Prepare for a system design interview", durationDays: 5, provider: "gemini" }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).plan, { summary: "RAG plan", tasks: [] });
    assert.deepEqual(await receivedRetriever({ goal: "Prepare for a system design interview" }), expected);
  }, {
    retrieveRelevantTasks: async () => expected,
    planGenerator: async (_input, dependencies) => {
      receivedRetriever = dependencies.retrieveRelevantTasks;
      return { summary: "RAG plan", tasks: [] };
    },
  });
});


test("reminder dispatch requires the configured cron secret", async () => {
  const productivityRepository = {
    async retryStaleReminders() { throw new Error("must not run"); },
    async claimDueReminders() { throw new Error("must not run"); },
  };
  await withServer(async (baseUrl) => {
    const response = await fetch(baseUrl + "/api/internal/reminders/dispatch", { method: "POST" });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Unauthorized." });
  }, { productivityRepository, pushSender: async () => ({}), cronSecret: "test-secret" });
});

test("reminder dispatch marks a reminder sent only after successful push delivery", async () => {
  const finished = [];
  const productivityRepository = {
    async retryStaleReminders() {},
    async claimDueReminders() { return [{ id: 7, userId: "user-1", title: "Review tasks" }]; },
    async listPushSubscriptions() { return [
      { endpoint: "https://push.example/subscription-1" },
      { endpoint: "https://push.example/subscription-2" },
    ]; },
    async deletePushSubscription() {},
    async finishReminder(id, status) { finished.push({ id, status }); },
  };
  await withServer(async (baseUrl) => {
    const response = await fetch(baseUrl + "/api/internal/reminders/dispatch", {
      method: "POST",
      headers: { "x-reminder-cron-secret": "test-secret" },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { processed: 1, sent: 0, failed: 1 });
    assert.deepEqual(finished, [{ id: 7, status: "failed" }]);
  }, {
    productivityRepository,
    pushSender: async () => { throw new Error("push provider unavailable"); },
    cronSecret: "test-secret",
  });
});

test("notebook attachment validation rejects unsupported types", async () => {
  const productivityRepository = {
    async createNote() { throw new Error("must not create invalid attachment"); },
  };
  await withServer(async (baseUrl) => {
    const response = await fetch(baseUrl + "/api/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Test note",
        content: "Attachment validation",
        attachments: [{ fileName: "payload.exe", mimeType: "application/x-msdownload", dataBase64: "YQ==" }],
      }),
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /Invalid attachment/);
  }, { productivityRepository });
});


test("expense API validates input and isolates records by authenticated user", async () => {
  const records = [];
  let nextId = 1;
  const expensesRepository = {
    async list(userId, query = "") {
      return records.filter((item) => item.userId === userId && item.name.toLowerCase().includes(query.toLowerCase()))
        .map(({ userId: _userId, ...item }) => item);
    },
    async create(userId, item) {
      const created = { id: nextId++, ...item, userId };
      records.push(created);
      const { userId: _userId, ...safe } = created;
      return safe;
    },
    async update(userId, id, patch) {
      const item = records.find((x) => x.id === id && x.userId === userId);
      if (!item) return null;
      Object.assign(item, patch);
      const { userId: _userId, ...safe } = item;
      return safe;
    },
    async remove(userId, id) {
      const index = records.findIndex((x) => x.id === id && x.userId === userId);
      if (index < 0) return false;
      records.splice(index, 1);
      return true;
    },
  };
  await withServer(async (baseUrl) => {
    const headers = (userId) => ({ "content-type": "application/json", "x-test-user": userId });
    const payload = { name: "Groceries", amount: "125.50", category: "Food", expenseDate: "2026-12-01", notes: "Weekly shopping" };
    const createdResponse = await fetch(baseUrl + "/api/expenses", { method: "POST", headers: headers("alice"), body: JSON.stringify(payload) });
    assert.equal(createdResponse.status, 201);
    const created = (await createdResponse.json()).expense;
    assert.equal(created.name, "Groceries");
    assert.equal(created.amount, "125.50");
    const invalid = await fetch(baseUrl + "/api/expenses", { method: "POST", headers: headers("alice"), body: JSON.stringify({ ...payload, amount: "-10" }) });
    assert.equal(invalid.status, 400);
    const hidden = await fetch(baseUrl + "/api/expenses", { headers: headers("bob") });
    assert.deepEqual((await hidden.json()).expenses, []);
    const crossUpdate = await fetch(baseUrl + "/api/expenses/" + created.id, { method: "PATCH", headers: headers("bob"), body: JSON.stringify({ name: "Changed" }) });
    assert.equal(crossUpdate.status, 404);
    const update = await fetch(baseUrl + "/api/expenses/" + created.id, { method: "PATCH", headers: headers("alice"), body: JSON.stringify({ notes: "Updated" }) });
    assert.equal(update.status, 200);
    assert.equal((await update.json()).expense.notes, "Updated");
    const crossDelete = await fetch(baseUrl + "/api/expenses/" + created.id, { method: "DELETE", headers: headers("bob") });
    assert.equal(crossDelete.status, 404);
    const deleted = await fetch(baseUrl + "/api/expenses/" + created.id, { method: "DELETE", headers: headers("alice") });
    assert.equal(deleted.status, 200);
  }, { expensesRepository, requireAuthentication: true, authenticate: async (request) => ({ userId: request.headers["x-test-user"] }) });
});
