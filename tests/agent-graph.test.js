import test from "node:test";
import assert from "node:assert/strict";
import { createPlanAgentGraph, generateAgentPlan } from "../ai/agent-graph.js";

function samplePlan(title = "Practice array problems") {
  return {
    provider: "gemini",
    summary: "A focused interview preparation plan.",
    tasks: [
      { title, day: 1, priority: "high", estimatedMinutes: 45, reason: "Build fundamentals." },
      { title: "Review Node.js event loop", day: 2, priority: "medium", estimatedMinutes: 40, reason: "Refresh backend concepts." },
      { title: "Complete a mock interview", day: 3, priority: "medium", estimatedMinutes: 60, reason: "Practice communication." },
    ],
  };
}

test("LangGraph runs context, planner, and reviewer nodes in order", async () => {
  const events = [];
  const graph = createPlanAgentGraph({
    listExistingTasks: async () => {
      events.push("context");
      return [{ id: 1, todo: "Prepare system design notes" }];
    },
    planner: async (input, dependencies) => {
      events.push("planner");
      assert.equal(input.goal, "Prepare for an interview");
      assert.equal((await dependencies.listExistingTasks()).length, 1);
      return samplePlan();
    },
    reviewer: async ({ plan }) => {
      events.push("reviewer");
      assert.equal(plan.tasks.length, 3);
      return { approved: true, feedback: "Good plan.", issues: [] };
    },
  });

  const result = await graph.invoke({
    goal: "Prepare for an interview",
    durationDays: 3,
    provider: "gemini",
    maxIterations: 2,
  });

  assert.deepEqual(events, ["context", "planner", "reviewer"]);
  assert.equal(result.review.approved, true);
  assert.equal(result.iteration, 1);
});

test("Reviewer rejection routes back to Planner for one revision", async () => {
  let plannerCalls = 0;
  let reviewerCalls = 0;
  const graph = createPlanAgentGraph({
    listExistingTasks: async () => [],
    planner: async ({ reviewFeedback }) => {
      plannerCalls += 1;
      if (plannerCalls === 2) assert.match(reviewFeedback, /Add a concrete practice task/);
      return samplePlan(plannerCalls === 1 ? "Study harder" : "Practice array problems");
    },
    reviewer: async () => {
      reviewerCalls += 1;
      return reviewerCalls === 1
        ? { approved: false, feedback: "Add a concrete practice task.", issues: ["Too vague."] }
        : { approved: true, feedback: "Revised plan is actionable.", issues: [] };
    },
  });

  const result = await graph.invoke({
    goal: "Prepare for an interview",
    durationDays: 3,
    provider: "gemini",
    maxIterations: 2,
  });

  assert.equal(plannerCalls, 2);
  assert.equal(reviewerCalls, 2);
  assert.equal(result.review.approved, true);
  assert.equal(result.iteration, 2);
});

test("workflow returns an explicit failure after the retry limit", async () => {
  await assert.rejects(
    generateAgentPlan(
      { goal: "Prepare for an interview", durationDays: 3, provider: "gemini" },
      {
        listExistingTasks: async () => [],
        planner: async () => samplePlan(),
        reviewer: async () => ({ approved: false, feedback: "The plan is too generic.", issues: ["Generic tasks."] }),
        maxIterations: 2,
      },
    ),
    (error) => error.statusCode === 422 && /too generic/i.test(error.message),
  );
});

test("approved agent plan includes workflow metadata for the UI", async () => {
  const result = await generateAgentPlan(
    { goal: "Prepare for an interview", durationDays: 3, provider: "gemini" },
    {
      listExistingTasks: async () => [],
      planner: async () => samplePlan(),
      reviewer: async () => ({ approved: true, feedback: "Reviewed and approved.", issues: [] }),
    },
  );

  assert.equal(result.agentWorkflow.status, "approved_for_user_review");
  assert.deepEqual(result.agentWorkflow.agents, ["context", "retrieval", "planner", "reviewer"]);
  assert.equal(result.agentWorkflow.attempts, 1);
  assert.equal(result.review.approved, true);
});

test("RAG retrieval context is loaded and passed to Planner and Reviewer", async () => {
  const history = [{ id: 7, todo: "Complete two mock interviews", completed: true, similarity: 0.91 }];
  let plannerContext;
  let reviewerContext;
  const graph = createPlanAgentGraph({
    listExistingTasks: async () => [],
    retrieveRelevantTasks: async ({ goal, limit }) => {
      assert.equal(goal, "Prepare for an interview");
      assert.equal(limit, 5);
      return history;
    },
    planner: async (input) => { plannerContext = input.retrievedTasks; return samplePlan(); },
    reviewer: async (input) => { reviewerContext = input.retrievedTasks; return { approved: true, feedback: "Grounded plan.", issues: [] }; },
  });
  const result = await graph.invoke({ goal: "Prepare for an interview", durationDays: 3, provider: "gemini" });
  assert.deepEqual(plannerContext, history);
  assert.deepEqual(reviewerContext, history);
  assert.deepEqual(result.retrievedTasks, history);
});
