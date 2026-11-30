const PLAN_INSTRUCTIONS = `You are TaskMind, a practical productivity planning assistant.
Turn the user's goal into a realistic, encouraging action plan.
Return only valid JSON with this shape:
{"summary":"short helpful overview","tasks":[{"title":"clear action, starts with a verb","day":1,"priority":"high|medium|low","estimatedMinutes":30,"reason":"why this step matters"}]}
Create 3 to 12 distinct, actionable tasks. Spread them across the requested number of days.
Use day numbers from 1 through durationDays. Keep estimates between 15 and 180 minutes.
Do not promise outcomes, invent user circumstances, or add unrelated tasks.
Make the first task an easy, concrete next step. Avoid vague titles.
`;

const GEMINI_AGENT_INSTRUCTIONS = `You are TaskMind, a practical productivity planning assistant.
You must use the available tools to create a plan proposal.
First call list_existing_tasks so you can avoid suggesting tasks the user already has.
Then call submit_plan exactly once with a concise summary and 3 to 12 distinct actionable tasks.
Spread tasks across the requested duration. Use day numbers from 1 through durationDays.
Each task needs a clear verb-led title, priority high/medium/low, estimate 15-180 minutes, and a short reason.
Do not invent user circumstances, promise outcomes, or add unrelated tasks.
The submit_plan tool only creates an in-memory proposal. It never saves tasks.
After the tool confirms the proposal, give a short friendly confirmation.
`;

const PLAN_TASK_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING", description: "A clear, verb-led action title." },
    day: { type: "INTEGER", description: "Day number within the requested plan duration." },
    priority: { type: "STRING", enum: ["high", "medium", "low"] },
    estimatedMinutes: { type: "INTEGER", description: "Estimated effort in minutes, from 15 to 180." },
    reason: { type: "STRING", description: "A concise explanation of why this task matters." },
  },
  required: ["title", "day", "priority", "estimatedMinutes", "reason"],
};

const GEMINI_TOOL_DECLARATIONS = [
  {
    name: "list_existing_tasks",
    description: "Read the user's current tasks so the proposed plan can avoid duplicates. This tool is read-only.",
    parameters: {
      type: "OBJECT",
      properties: {
        limit: { type: "INTEGER", description: "Maximum number of existing tasks to inspect, up to 50." },
      },
      required: ["limit"],
    },
  },
  {
    name: "submit_plan",
    description: "Submit a complete plan proposal for validation. This does not save tasks to the database.",
    parameters: {
      type: "OBJECT",
      properties: {
        summary: { type: "STRING", description: "A short overview of the proposed plan." },
        tasks: {
          type: "ARRAY",
          items: PLAN_TASK_SCHEMA,
        },
      },
      required: ["summary", "tasks"],
    },
  },
];

function validatePlan(plan, durationDays) {
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.tasks)) {
    throw new Error("The AI returned an invalid plan. Please try again.");
  }
  const summary = typeof plan.summary === "string" ? plan.summary.trim().slice(0, 500) : "";
  if (!summary || plan.tasks.length < 3 || plan.tasks.length > 12) {
    throw new Error("The AI plan must include a summary and between 3 and 12 tasks. Please try again.");
  }

  const seen = new Set();
  const tasks = plan.tasks.map((task) => {
    const title = typeof task?.title === "string" ? task.title.trim().slice(0, 160) : "";
    const day = Number(task?.day);
    const estimatedMinutes = Number(task?.estimatedMinutes);
    const priority = String(task?.priority ?? "").toLowerCase();
    const reason = typeof task?.reason === "string" ? task.reason.trim().slice(0, 240) : "";
    if (!title || !Number.isInteger(day) || day < 1 || day > durationDays ||
        !["high", "medium", "low"].includes(priority) ||
        !Number.isInteger(estimatedMinutes) || estimatedMinutes < 15 || estimatedMinutes > 180 || !reason) {
      throw new Error("The AI returned a task with invalid details. Please generate the plan again.");
    }
    const key = title.toLowerCase();
    if (seen.has(key)) throw new Error("The AI returned duplicate tasks. Please generate the plan again.");
    seen.add(key);
    return { title, day, priority, estimatedMinutes, reason };
  });
  return { summary, tasks };
}

function normalizeTaskTitle(value) {
  return String(value ?? "")
    .replace(/^\[Day \d+ · (?:high|medium|low) · \d+ min\]\s*/i, "")
    .trim()
    .toLowerCase();
}

async function executeGeminiTool(name, args, context) {
  if (name === "list_existing_tasks") {
    context.existingTasks = await context.listExistingTasks();
    const requestedLimit = Number(args.limit);
    const limit = Number.isInteger(requestedLimit) ? Math.min(50, Math.max(1, requestedLimit)) : 50;
    return {
      tasks: context.existingTasks.slice(0, limit).map((task) => ({
        todo: String(task.todo ?? "").slice(0, 200),
      })),
      truncated: context.existingTasks.length > limit,
    };
  }

  if (name === "submit_plan") {
    if (!context.existingTasks) {
      throw new Error("Call list_existing_tasks before submitting the plan.");
    }
    if (context.proposedPlan) {
      throw new Error("A plan has already been submitted for this request.");
    }
    const plan = validatePlan(args, context.durationDays);
    const existingTitles = new Set(context.existingTasks.map((task) => normalizeTaskTitle(task.todo)));
    const duplicate = plan.tasks.find((task) => existingTitles.has(normalizeTaskTitle(task.title)));
    if (duplicate) {
      throw new Error(`The task "${duplicate.title}" already exists. Replace it with a different action.`);
    }
    context.proposedPlan = plan;
    return { accepted: true, taskCount: plan.tasks.length, saved: false };
  }

  throw new Error("Unknown TaskMind tool.");
}

async function generateGeminiPlan({ goal, durationDays, reviewFeedback = "" }, dependencies = {}) {
  if (!process.env.GEMINI_API_KEY) {
    const error = new Error("Gemini is not configured yet. Add GEMINI_API_KEY to your local .env file.");
    error.statusCode = 503;
    throw error;
  }

  const model = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";
  const fetchImpl = dependencies.fetch ?? globalThis.fetch;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const context = {
    durationDays,
    listExistingTasks: dependencies.listExistingTasks ?? (async () => []),
    existingTasks: null,
    proposedPlan: null,
  };
  const contents = [{
    role: "user",
    parts: [{ text: `User goal: ${goal}\nAvailable preparation time: ${durationDays} days. Build a practical plan proposal.\nReviewer feedback to address: ${reviewFeedback || "None; this is the first draft."}` }],
  }];

  for (let turn = 0; turn < 6; turn += 1) {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": process.env.GEMINI_API_KEY,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: GEMINI_AGENT_INSTRUCTIONS }] },
        contents,
        tools: [{ functionDeclarations: GEMINI_TOOL_DECLARATIONS }],
        generationConfig: { temperature: 0.2 },
      }),
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.error?.message || "Gemini request failed. Please try again.");
      error.statusCode = response.status === 429 ? 429 : response.status >= 500 ? 502 : 400;
      throw error;
    }

    const candidate = payload.candidates?.[0];
    const modelContent = candidate?.content;
    const calls = (modelContent?.parts ?? [])
      .filter((part) => part.functionCall)
      .map((part) => part.functionCall);

    if (calls.length === 0) break;

    // Preserve the model's function-call turn before replying with tool results.
    contents.push(modelContent);

    // Run the read-only context tool before plan submission, even if Gemini returns both together.
    calls.sort((left, right) => {
      if (left.name === "list_existing_tasks") return -1;
      if (right.name === "list_existing_tasks") return 1;
      return 0;
    });

    const functionResponses = [];
    for (const call of calls) {
      let toolResult;
      try {
        toolResult = await executeGeminiTool(call.name, call.args ?? {}, context);
      } catch (error) {
        toolResult = { error: error.message || "Tool execution failed." };
      }
      functionResponses.push({
        functionResponse: {
          name: call.name,
          response: toolResult,
        },
      });
    }
    contents.push({ role: "user", parts: functionResponses });
  }

  if (!context.proposedPlan) {
    throw new Error("Gemini did not submit a valid plan proposal. Please try again.");
  }
  return { provider: "gemini", ...context.proposedPlan };
}

function parseJson(text) {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(cleaned);
}

export async function generatePlan(
  { goal, durationDays, provider = process.env.AI_PROVIDER ?? "gemini", reviewFeedback = "" },
  dependencies = {},
) {
  if (provider === "gemini") {
    return generateGeminiPlan({ goal, durationDays, reviewFeedback }, dependencies);
  }

  const prompt = `${PLAN_INSTRUCTIONS}\nUser goal: ${goal}\nAvailable preparation time: ${durationDays} days.\nReviewer feedback to address: ${reviewFeedback || "None; this is the first draft."}\nCreate a plan now.`;
  let raw;

  if (provider === "openai") {
    if (!process.env.OPENAI_API_KEY) {
      const error = new Error("OpenAI is not configured yet. Add OPENAI_API_KEY to your local .env file.");
      error.statusCode = 503;
      throw error;
    }
    const { default: OpenAI } = await import("openai");
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const result = await client.chat.completions.create({
      model: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
      temperature: 0.3,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: PLAN_INSTRUCTIONS },
        { role: "user", content: `Goal: ${goal}\nAvailable preparation time: ${durationDays} days. Create the plan.\nReviewer feedback to address: ${reviewFeedback || "None; this is the first draft."}` },
      ],
    });
    raw = result.choices[0]?.message?.content ?? "";
  } else {
    throw new Error("Unsupported AI provider. Choose Gemini or OpenAI.");
  }

  try {
    return { provider, ...validatePlan(parseJson(raw), durationDays) };
  } catch (error) {
    if (error.statusCode) throw error;
    throw new Error("The AI response could not be validated. Please try again.");
  }
}
