import test from "node:test";
import assert from "node:assert/strict";
import { createWorkspaceAssistant } from "../ai/workspace-assistant.js";

test("workspace assistant invokes semantic notebook retrieval with the authenticated user", async () => {
  let requestCount = 0;
  let received;
  const assistant = createWorkspaceAssistant({
    geminiApiKey: "test-key",
    fetch: async () => {
      requestCount += 1;
      if (requestCount === 1) return {
        ok: true,
        json: async () => ({ candidates: [{ content: { role: "model", parts: [{
          functionCall: { name: "search_notes_semantic", args: { query: "ideas for backend projects", limit: 4 } },
        }] } }] }),
      };
      return {
        ok: true,
        json: async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "I found your backend project ideas note." }] } }] }),
      };
    },
  });
  const result = await assistant({
    userId: "clerk-user-42",
    message: "Find my notes about backend project ideas",
    taskService: {},
    retrieveRelevantNotes: async (input) => {
      received = input;
      return [{ id: 9, title: "Backend ideas", content: "Build an event-driven API.", similarity: 0.9 }];
    },
  });
  assert.deepEqual(received, { query: "ideas for backend projects", userId: "clerk-user-42", limit: 4 });
  assert.equal(result.actions[0].tool, "search_notes_semantic");
  assert.equal(result.actions[0].success, true);
  assert.match(result.reply, /backend project ideas/);
});
