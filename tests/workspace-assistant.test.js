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
  assert.equal(result.reply, "I could not add the task.");
});

test("workspace assistant validates missing Gemini configuration", async () => {
  const assistant = createWorkspaceAssistant({ geminiApiKey: "" });
  await assert.rejects(
    assistant({ userId: "user-1", message: "hello", taskService: {} }),
    /Gemini is not configured/,
  );
});
