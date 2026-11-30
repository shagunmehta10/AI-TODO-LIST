const PLAN_INSTRUCTIONS = `You are TaskMind, a practical productivity planning assistant.
Turn the user's goal into a realistic, encouraging action plan.
Return only valid JSON with this shape:
{"summary":"short helpful overview","tasks":[{"title":"clear action, starts with a verb","day":1,"priority":"high|medium|low","estimatedMinutes":30,"reason":"why this step matters"}]}
Create 3 to 12 distinct, actionable tasks. Spread them across the requested number of days.
Use day numbers from 1 through durationDays. Keep estimates between 15 and 180 minutes.
Do not promise outcomes, invent user circumstances, or add unrelated tasks.
Make the first task an easy, concrete next step. Avoid vague titles.
`;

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

function parseJson(text) {
  const cleaned = text.trim().replace(/^\`\`\`(?:json)?\s*/i, "").replace(/\s*\`\`\`$/, "");
  return JSON.parse(cleaned);
}

export async function generatePlan({ goal, durationDays, provider = process.env.AI_PROVIDER ?? "gemini" }) {
  const prompt = `${PLAN_INSTRUCTIONS}\nUser goal: ${goal}\nAvailable preparation time: ${durationDays} days.\nCreate a plan now.`;
  let raw;

  if (provider === "gemini") {
    if (!process.env.GEMINI_API_KEY) {
      const error = new Error("Gemini is not configured yet. Add GEMINI_API_KEY to your local .env file.");
      error.statusCode = 503;
      throw error;
    }
    const { GoogleGenerativeAI } = await import("@google/generative-ai");
    const client = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    const model = client.getGenerativeModel({
      model: process.env.GEMINI_MODEL ?? "gemini-2.5-flash",
      generationConfig: { responseMimeType: "application/json", temperature: 0.3 },
    });
    const result = await model.generateContent(prompt);
    raw = result.response.text();
  } else if (provider === "openai") {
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
        { role: "user", content: `Goal: ${goal}\nAvailable preparation time: ${durationDays} days. Create the plan.` },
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
