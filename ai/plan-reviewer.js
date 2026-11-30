function normalizeTitle(value) {
  return String(value ?? "")
    .replace(/^\[Day \d+ · (?:high|medium|low) · \d+ min\]\s*/i, "")
    .trim()
    .toLowerCase();
}

function parseReview(raw) {
  const cleaned = (typeof raw === "string" ? raw : JSON.stringify(raw ?? {})).trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  const parsed = JSON.parse(cleaned);
  if (typeof parsed.approved !== "boolean" ||
      typeof parsed.feedback !== "string" ||
      !Array.isArray(parsed.issues) ||
      !parsed.issues.every((issue) => typeof issue === "string")) {
    throw new Error("The reviewer returned an invalid review.");
  }
  return {
    approved: parsed.approved,
    feedback: parsed.feedback.trim().slice(0, 1000),
    issues: parsed.issues.slice(0, 10).map((issue) => issue.slice(0, 300)),
  };
}

function applyDeterministicChecks(review, { plan, durationDays, existingTasks }) {
  const issues = [...review.issues];
  const titles = new Set((existingTasks ?? []).map((task) => normalizeTitle(task.todo)));
  const seen = new Set();

  if (!plan || !Array.isArray(plan.tasks) || plan.tasks.length < 3 || plan.tasks.length > 12) {
    issues.push("The plan must contain between 3 and 12 tasks.");
  } else {
    for (const task of plan.tasks) {
      const title = normalizeTitle(task.title);
      if (!title || seen.has(title)) issues.push("The plan contains duplicate or empty task titles.");
      if (titles.has(title)) issues.push(`The task "${task.title}" already exists.`);
      if (!Number.isInteger(task.day) || task.day < 1 || task.day > durationDays) {
        issues.push(`The task "${task.title}" has a day outside the requested timeline.`);
      }
      seen.add(title);
    }
  }

  const uniqueIssues = [...new Set(issues)];
  return {
    approved: review.approved && uniqueIssues.length === 0,
    feedback: uniqueIssues.length ? uniqueIssues.join(" ") : review.feedback,
    issues: uniqueIssues,
  };
}

export async function reviewPlan(input, dependencies = {}) {
  const { plan, goal, durationDays, existingTasks = [], provider = "gemini" } = input;
  const prompt = [
    "You are the independent Reviewer Agent in TaskMind.",
    "Review the proposed plan for relevance to the user's goal, realistic sequencing, useful actionable tasks, balanced workload, and clarity.",
    "Do not create or modify tasks. Do not assume facts about the user.",
    "Return JSON only: {\"approved\":boolean,\"feedback\":string,\"issues\":string[]}.",
    "Reject weak, repetitive, vague, unsafe, or unrealistic plans. If acceptable, use approved=true and issues=[].",
    `Goal: ${goal}`,
    `Timeline: ${durationDays} days`,
    `Existing tasks: ${JSON.stringify(existingTasks.map((task) => String(task.todo ?? "").slice(0, 160)))}`,
    `Proposed plan: ${JSON.stringify(plan)}`,
  ].join("\n");

  let raw;
  if (dependencies.reviewModel) {
    raw = await dependencies.reviewModel({ provider, prompt, plan, goal, durationDays, existingTasks });
  } else if (provider === "gemini") {
    if (!process.env.GEMINI_API_KEY) {
      const error = new Error("Gemini is not configured. Add GEMINI_API_KEY to your local .env file.");
      error.statusCode = 503;
      throw error;
    }
    const model = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";
    const fetchImpl = dependencies.fetch ?? globalThis.fetch;
    const response = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0, responseMimeType: "application/json" },
        }),
      },
    );
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.error?.message || "The Reviewer Agent request failed.");
      error.statusCode = response.status === 429 ? 429 : response.status >= 500 ? 502 : 400;
      throw error;
    }
    raw = payload.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
  } else if (provider === "openai") {
    if (!process.env.OPENAI_API_KEY) {
      const error = new Error("OpenAI is not configured. Add OPENAI_API_KEY to your local .env file.");
      error.statusCode = 503;
      throw error;
    }
    const { default: OpenAI } = await import("openai");
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const result = await client.chat.completions.create({
      model: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [{ role: "user", content: prompt }],
    });
    raw = result.choices[0]?.message?.content ?? "";
  } else {
    throw new Error("Unsupported AI provider for plan review.");
  }

  return applyDeterministicChecks(parseReview(raw), { plan, durationDays, existingTasks });
}
