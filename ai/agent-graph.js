import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { generatePlan } from "./plan-generator.js";
import { reviewPlan } from "./plan-reviewer.js";

const AgentState = Annotation.Root({
  goal: Annotation(),
  durationDays: Annotation(),
  provider: Annotation(),
  existingTasks: Annotation({ default: () => [] }),
  retrievedTasks: Annotation({ default: () => [] }),
  plan: Annotation(),
  review: Annotation(),
  iteration: Annotation({ default: () => 0 }),
  requestFetch: Annotation(),
});

export function createPlanAgentGraph({
  listExistingTasks = async () => [],
  retrieveRelevantTasks = async () => [],
  planner = generatePlan,
  reviewer = reviewPlan,
  maxIterations = 2,
  fetch,
} = {}) {
  const boundedMaxIterations = Number.isInteger(maxIterations)
    ? Math.max(1, Math.min(3, maxIterations))
    : 2;

  // Load the user's full task list for duplicate checks and semantically relevant history for grounding.
  const loadContext = async (state) => {
    const [existingTasks, retrievedTasks] = await Promise.all([
      listExistingTasks(),
      retrieveRelevantTasks({ goal: state.goal, provider: state.provider, limit: 5, fetch: state.requestFetch }),
    ]);
    return { existingTasks, retrievedTasks, iteration: 0 };
  };

  const plannerAgent = async (state) => {
    const plan = await planner(
      {
        goal: state.goal,
        durationDays: state.durationDays,
        provider: state.provider,
        reviewFeedback: state.review?.feedback ?? "",
        retrievedTasks: state.retrievedTasks,
      },
      { listExistingTasks: async () => state.existingTasks, fetch },
    );
    return { plan, iteration: (state.iteration ?? 0) + 1 };
  };

  const reviewerAgent = async (state) => {
    const review = await reviewer({
      plan: state.plan,
      goal: state.goal,
      durationDays: state.durationDays,
      existingTasks: state.existingTasks,
      retrievedTasks: state.retrievedTasks,
      provider: state.provider,
    }, { fetch });
    return { review };
  };

  const routeAfterReview = (state) => {
    if (state.review?.approved) return END;
    if ((state.iteration ?? 0) < boundedMaxIterations) return "planner_agent";
    return END;
  };

  return new StateGraph(AgentState)
    .addNode("load_context", loadContext)
    .addNode("planner_agent", plannerAgent)
    .addNode("reviewer_agent", reviewerAgent)
    .addEdge(START, "load_context")
    .addEdge("load_context", "planner_agent")
    .addEdge("planner_agent", "reviewer_agent")
    .addConditionalEdges("reviewer_agent", routeAfterReview, {
      planner_agent: "planner_agent",
      [END]: END,
    })
    .compile();
}

export async function generateAgentPlan(input, dependencies = {}) {
  const graph = createPlanAgentGraph({
    listExistingTasks: dependencies.listExistingTasks,
    retrieveRelevantTasks: dependencies.retrieveRelevantTasks,
    planner: dependencies.planner ?? generatePlan,
    reviewer: dependencies.reviewer ?? reviewPlan,
    maxIterations: dependencies.maxIterations ?? 2,
    fetch: dependencies.fetch,
  });

  const result = await graph.invoke({
    goal: input.goal,
    durationDays: input.durationDays,
    provider: input.provider ?? process.env.AI_PROVIDER ?? "gemini",
    requestFetch: dependencies.fetch,
  });

  if (!result.review?.approved) {
    const error = new Error(result.review?.feedback ||
      "The Reviewer Agent could not approve a reliable plan. Please try again.");
    error.statusCode = 422;
    error.review = result.review;
    throw error;
  }

  return {
    ...result.plan,
    review: result.review,
    agentWorkflow: {
      agents: ["context", "retrieval", "planner", "reviewer"],
      attempts: result.iteration ?? 0,
      retrievedContextCount: result.retrievedTasks?.length ?? 0,
      status: "approved_for_user_review",
    },
  };
}
