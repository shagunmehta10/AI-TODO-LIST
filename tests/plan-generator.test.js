import test from "node:test";
import assert from "node:assert/strict";
import { generatePlan } from "../ai/plan-generator.js";

function createFakeGemini(responses) {
  const sentMessages = [];
  let modelOptions;
  const chat = {
    async sendMessage(message) {
      sentMessages.push(message);
      const next = responses.shift();
      if (!next) throw new Error("Unexpected Gemini chat turn.");
      return { response: { functionCalls: () => next.calls ?? [] } };
    },
  };
  const client = {
    getGenerativeModel(options) {
      modelOptions = options;
      return { startChat: () => chat };
    },
  };
  return { client, sentMessages, get modelOptions() { return modelOptions; } };
}

const proposedPlan = {
  summary: "A focused interview preparation plan.",
  tasks: [
    { title: "Solve array and string problems", day: 1, priority: "high", estimatedMinutes: 45, reason: "Build core problem-solving fluency." },
    { title: "Review Node.js event loop concepts", day: 2, priority: "medium", estimatedMinutes: 40, reason: "Strengthen backend fundamentals." },
    { title: "Practice a system design walkthrough", day: 3, priority: "low", estimatedMinutes: 60, reason: "Improve structured technical communication." },
  ],
};

test("Gemini uses native tools to read tasks and submit a validated proposal", async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "test-key";
  const fake = createFakeGemini([
    { calls: [{ name: "list_existing_tasks", args: {} }] },
    { calls: [{ name: "submit_plan", args: proposedPlan }] },
    { calls: [] },
  ]);
  const existingTasks = [{ id: 1, todo: "[Day 1 · high · 30 min] Review database indexes" }];

  try {
    const result = await generatePlan(
      { goal: "Prepare for a software engineering interview", durationDays: 3, provider: "gemini" },
      {
        aiClientFactory: () => fake.client,
        listExistingTasks: async () => existingTasks,
      },
    );

    assert.deepEqual(result, { provider: "gemini", ...proposedPlan });
    assert.deepEqual(
      fake.modelOptions.tools[0].functionDeclarations.map((tool) => tool.name),
      ["list_existing_tasks", "submit_plan"],
    );
    assert.equal(fake.sentMessages.length, 3);
    assert.equal(fake.sentMessages[0].includes("Prepare for a software engineering interview"), true);
    assert.deepEqual(fake.sentMessages[1][0].functionResponse, {
      name: "list_existing_tasks",
      response: { tasks: [{ todo: existingTasks[0].todo }], truncated: false },
    });
    assert.deepEqual(fake.sentMessages[2][0].functionResponse, {
      name: "submit_plan",
      response: { accepted: true, taskCount: 3, saved: false },
    });
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});

test("Gemini tool validation rejects duplicate tasks already in the user's list", async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "test-key";
  const duplicatePlan = {
    ...proposedPlan,
    tasks: proposedPlan.tasks.map((task, index) => index === 0
      ? { ...task, title: "Review database indexes" }
      : task),
  };
  const fake = createFakeGemini([
    { calls: [{ name: "list_existing_tasks", args: {} }] },
    { calls: [{ name: "submit_plan", args: duplicatePlan }] },
    { calls: [] },
  ]);

  try {
    await assert.rejects(
      generatePlan(
        { goal: "Prepare for a software engineering interview", durationDays: 3, provider: "gemini" },
        {
          aiClientFactory: () => fake.client,
          listExistingTasks: async () => [{ id: 1, todo: "[Day 1 · high · 30 min] Review database indexes" }],
        },
      ),
      /did not submit a valid plan proposal/,
    );
    assert.match(fake.sentMessages[2][0].functionResponse.response.error, /already exists/);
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
        { aiClientFactory: () => fake.client },
      ),
      /did not submit a valid plan proposal/,
    );
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});
