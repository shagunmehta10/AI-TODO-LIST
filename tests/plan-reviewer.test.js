import test from "node:test";
import assert from "node:assert/strict";
import { reviewPlan } from "../ai/plan-reviewer.js";

const plan = {
  summary: "Interview preparation",
  tasks: [
    { title: "Practice arrays", day: 1, priority: "high", estimatedMinutes: 45, reason: "Build fundamentals." },
    { title: "Review Node.js", day: 2, priority: "medium", estimatedMinutes: 40, reason: "Refresh backend." },
    { title: "Complete mock interview", day: 3, priority: "medium", estimatedMinutes: 60, reason: "Practice communication." },
  ],
};

test("review agent applies deterministic duplicate checks even when model approves", async () => {
  const result = await reviewPlan({
    plan, goal: "Prepare for an interview", durationDays: 3,
    existingTasks: [{ todo: "Practice arrays" }], provider: "gemini",
  }, {
    reviewModel: async () => JSON.stringify({
      approved: true, feedback: "Looks good.", issues: [],
    }),
  });

  assert.equal(result.approved, false);
  assert.match(result.issues.join(" "), /already exists/i);
});

test("review agent rejects invalid day boundaries", async () => {
  const invalidPlan = { ...plan, tasks: plan.tasks.map((task, index) => index === 0 ? { ...task, day: 8 } : task) };
  const result = await reviewPlan({
    plan: invalidPlan, goal: "Prepare for an interview", durationDays: 3,
    existingTasks: [], provider: "gemini",
  }, {
    reviewModel: async () => ({ approved: true, feedback: "Looks good.", issues: [] }),
  });

  assert.equal(result.approved, false);
  assert.match(result.issues.join(" "), /outside the requested timeline/i);
});

test("review agent validates reviewer output shape", async () => {
  await assert.rejects(
    reviewPlan({
      plan, goal: "Prepare for an interview", durationDays: 3,
      existingTasks: [], provider: "gemini",
    }, { reviewModel: async () => ({ approved: "yes", feedback: "", issues: [] }) }),
    /invalid review/i,
  );
});
