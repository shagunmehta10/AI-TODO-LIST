import test from "node:test";
import assert from "node:assert/strict";
import { generatePlan } from "../ai/plan-generator.js";

function createFakeGemini(responses) {
  const requests = [];
  const fetch = async (url, options) => {
    requests.push({ url, options, body: JSON.parse(options.body) });
    const next = responses.shift();
    if (!next) throw new Error("Unexpected Gemini request.");
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          candidates: [{
            content: {
              role: "model",
              parts: (next.calls ?? []).map((call) => ({ functionCall: call })),
            },
          }],
        };
      },
    };
  };
  return { fetch, requests };
}

const proposedPlan = {
  summary: "A focused interview preparation plan.",
  tasks: [
    { title: "Solve array and string problems", day: 1, priority: "high", estimatedMinutes: 45, reason: "Build core problem-solving fluency." },
    { title: "Review Node.js event loop concepts", day: 2, priority: "medium", estimatedMinutes: 40, reason: "Strengthen backend fundamentals." },
    { title: "Practice a system design walkthrough", day: 3, priority: "low", estimatedMinutes: 60, reason: "Improve structured technical communication." },
  ],
};

test("Gemini uses native REST function calling to read tasks and submit a proposal", async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "test-key";
  const fake = createFakeGemini([
    { calls: [{ name: "list_existing_tasks", args: { limit: 50 } }] },
    { calls: [{ name: "submit_plan", args: proposedPlan }] },
    { calls: [] },
  ]);
  const existingTasks = [{ id: 1, todo: "[Day 1 · high · 30 min] Review database indexes" }];

  try {
    const result = await generatePlan(
      { goal: "Prepare for a software engineering interview", durationDays: 3, provider: "gemini" },
      {
        fetch: fake.fetch,
        listExistingTasks: async () => existingTasks,
      },
    );

    assert.deepEqual(result, { provider: "gemini", ...proposedPlan });
    assert.match(fake.requests[0].url, /models\/gemini-2\.5-flash:generateContent$/);
    assert.equal(fake.requests[0].options.headers["x-goog-api-key"], "test-key");
    assert.deepEqual(
      fake.requests[0].body.tools[0].functionDeclarations.map((tool) => tool.name),
      ["list_existing_tasks", "submit_plan"],
    );
    assert.equal(fake.requests.length, 3);
    assert.deepEqual(fake.requests[1].body.contents.at(-1).parts[0].functionResponse, {
      name: "list_existing_tasks",
      response: {
        tasks: [{ todo: existingTasks[0].todo }],
        truncated: false,
      },
    });
    assert.deepEqual(fake.requests[2].body.contents.at(-1).parts[0].functionResponse, {
      name: "submit_plan",
      response: { accepted: true, taskCount: 3, saved: false },
    });
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});

test("Gemini tool validation rejects tasks that already exist", async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "test-key";
  const duplicatePlan = {
    ...proposedPlan,
    tasks: proposedPlan.tasks.map((task, index) => index === 0
      ? { ...task, title: "Review database indexes" }
      : task),
  };
  const fake = createFakeGemini([
    { calls: [{ name: "list_existing_tasks", args: { limit: 50 } }] },
    { calls: [{ name: "submit_plan", args: duplicatePlan }] },
    { calls: [] },
  ]);

  try {
    await assert.rejects(
      generatePlan(
        { goal: "Prepare for a software engineering interview", durationDays: 3, provider: "gemini" },
        {
          fetch: fake.fetch,
          listExistingTasks: async () => [{ id: 1, todo: "[Day 1 · high · 30 min] Review database indexes" }],
        },
      ),
      /did not submit a valid plan proposal/,
    );
    assert.match(fake.requests[2].body.contents.at(-1).parts[0].functionResponse.response.error, /already exists/);
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});

test("Gemini planner fails safely when the model does not call the proposal tool", async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "test-key";
  const fake = createFakeGemini([{ calls: [] }]);

  try {
    await assert.rejects(
      generatePlan(
        { goal: "Prepare for a software engineering interview", durationDays: 3, provider: "gemini" },
        { fetch: fake.fetch },
      ),
      /did not submit a valid plan proposal/,
    );
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});

test("Gemini planner reports API errors without exposing the API key", async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "private-test-key";

  try {
    await assert.rejects(
      generatePlan(
        { goal: "Prepare for a software engineering interview", durationDays: 3, provider: "gemini" },
        {
          fetch: async () => ({
            ok: false,
            status: 429,
            async json() { return { error: { message: "Rate limit exceeded." } }; },
          }),
        },
      ),
      (error) => error.statusCode === 429 && error.message === "Rate limit exceeded." &&
        !error.message.includes("private-test-key"),
    );
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});
