import test from "node:test";
import assert from "node:assert/strict";
import { createWorkspaceAssistant } from "../ai/workspace-assistant.js";

test("workspace assistant executes a validated expense tool for the authenticated user", async () => {
  const calls = [];
  let requestCount = 0;
  const assistant = createWorkspaceAssistant({
    geminiApiKey: "test-key",
    fetch: async (_url, options) => {
      requestCount += 1;
      const body = JSON.parse(options.body);
      if (requestCount === 1) {
        assert.match(body.systemInstruction.parts[0].text, /Never claim an action succeeded/);
        return {
          ok: true,
          json: async () => ({ candidates: [{ content: { role: "model", parts: [{
            functionCall: { name: "add_expense", args: {
              name: "Groceries", amount: 500, category: "Food", expenseDate: "2026-12-01",
            } },
          }] } }] }),
        };
      }
      return {
        ok: true,
        json: async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "Added ₹500 for Groceries." }] } }] }),
      };
    },
  });
  const result = await assistant({
    userId: "clerk-user-1",
    message: "Add ₹500 for groceries",
    taskService: {},
    expensesRepository: {
      async create(userId, expense) {
        calls.push({ userId, expense });
        return { id: 42, ...expense };
      },
    },
    productivityRepository: {},
  });
  assert.equal(result.reply, "Added ₹500 for Groceries.");
  assert.equal(result.actions.length, 1);
  assert.equal(result.actions[0].success, true);
  assert.deepEqual(calls, [{
    userId: "clerk-user-1",
    expense: { name: "Groceries", amount: "500", category: "Food", expenseDate: "2026-12-01", notes: null },
  }]);
});

test("workspace assistant does not report success when a repository rejects an action", async () => {
  let requestCount = 0;
  const assistant = createWorkspaceAssistant({
    geminiApiKey: "test-key",
    fetch: async () => {
      requestCount += 1;
      if (requestCount === 1) return {
        ok: true,
        json: async () => ({ candidates: [{ content: { role: "model", parts: [{
          functionCall: { name: "add_task", args: { todo: "Prepare for exam" } },
        }] } }] }),
      };
      return {
        ok: true,
        json: async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "I could not add the task." }] } }] }),
      };
    },
  });
  const result = await assistant({
    userId: "user-1",
    message: "Add a task",
    taskService: { async createTask() { throw new Error("Database unavailable"); } },
  });
  assert.equal(result.actions[0].success, false);
  assert.match(result.actions[0].error, /Database unavailable/);
  assert.match(result.reply, /couldn't complete all requested workspace changes/i);
  assert.match(result.reply, /Database unavailable/);
});

test("workspace assistant validates missing Gemini configuration", async () => {
  const assistant = createWorkspaceAssistant({ geminiApiKey: "" });
  await assert.rejects(
    assistant({ userId: "user-1", message: "hello", taskService: {} }),
    /Gemini is not configured/,
  );
});


test("explicit notebook URL requests save the exact link without depending on model tool selection", async () => {
  const saved = [];
  const assistant = createWorkspaceAssistant({ geminiApiKey: "test-key" });
  const url = "https://notebook.google.com/notebook/b464b8cb-fb39-411b-8e05-d964890696a2";
  const result = await assistant({
    userId: "clerk-user-1",
    message: "Add this in my notebook: " + url,
    productivityRepository: {
      async createNote(userId, note) {
        const record = { id: 7, userId, ...note };
        saved.push(record);
        return record;
      },
    },
  });
  assert.equal(saved.length, 1);
  assert.equal(saved[0].userId, "clerk-user-1");
  assert.equal(saved[0].title, "Google Notebook Link");
  assert.equal(saved[0].content, url);
  assert.equal(result.actions[0].tool, "add_note");
  assert.equal(result.actions[0].success, true);
  assert.match(result.reply, /Saved "Google Notebook Link"/);
});

test("assistant replaces model success text when any requested tool fails", async () => {
  let requestCount = 0;
  const assistant = createWorkspaceAssistant({
    geminiApiKey: "test-key",
    fetch: async () => {
      requestCount += 1;
      if (requestCount === 1) return {
        ok: true,
        json: async () => ({ candidates: [{ content: { role: "model", parts: [{
          functionCall: { name: "add_task", args: { todo: "Prepare for exam" } },
        }] } }] }),
      };
      return {
        ok: true,
        json: async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "Successfully added your task!" }] } }] }),
      };
    },
  });
  const result = await assistant({
    userId: "user-1",
    message: "Add a task",
    taskService: { async createTask() { throw new Error("Database unavailable"); } },
  });
  assert.match(result.reply, /couldn't complete all requested workspace changes/i);
  assert.doesNotMatch(result.reply, /Successfully added/i);
  assert.equal(result.actions[0].success, false);
});
