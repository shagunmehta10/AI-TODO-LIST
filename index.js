import "dotenv/config";
import readlineSync from "readline-sync";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { ilike, eq } from "drizzle-orm";
import { db, pool } from "./db/index.js";
import { todosTable } from "./db/schema.js";

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  throw new Error("GEMINI_API_KEY is missing. Add it to your local .env file.");
}

const genAI = new GoogleGenerativeAI(apiKey);
const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });

const tools = {
  async getAllTodos() {
    return db.select().from(todosTable).orderBy(todosTable.id);
  },
  async createTodo({ todo }) {
    if (typeof todo !== "string" || !todo.trim()) {
      throw new Error("A non-empty todo string is required.");
    }
    const [created] = await db
      .insert(todosTable)
      .values({ todo: todo.trim() })
      .returning({ id: todosTable.id, todo: todosTable.todo });
    return created;
  },
  async deleteTodoById({ id }) {
    const numericId = Number(id);
    if (!Number.isInteger(numericId) || numericId < 1) {
      throw new Error("A valid positive todo ID is required.");
    }
    const [deleted] = await db
      .delete(todosTable)
      .where(eq(todosTable.id, numericId))
      .returning({ id: todosTable.id, todo: todosTable.todo });
    return deleted ?? { message: "No task found with that ID." };
  },
  async searchTodo({ search }) {
    if (typeof search !== "string" || !search.trim()) {
      throw new Error("A non-empty search query is required.");
    }
    return db
      .select()
      .from(todosTable)
      .where(ilike(todosTable.todo, `%${search.trim()}%`));
  },
};

const systemPrompt = `
You are TaskMind, a careful task-management assistant.
You may respond with exactly one JSON object per turn.

To call a tool, use:
{"type":"tool_call","tool":"toolName","arguments":{}}

Available tools:
- getAllTodos: arguments {}
- createTodo: arguments {"todo":"task description"}
- deleteTodoById: arguments {"id":1}
- searchTodo: arguments {"search":"words"}

To reply to the user, use:
{"type":"final","message":"Your response"}

Only call a tool when needed. Never invent task IDs or claim an action succeeded before receiving its tool result. If a deletion is requested, ask the user to confirm before calling deleteTodoById. Keep replies concise and friendly.
`;

function parseModelResponse(text) {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const parsed = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("The AI returned an invalid response.");
  }
  return parsed;
}

const history = [];

console.log("TaskMind AI — type /exit to quit.");

try {
  while (true) {
    const query = readlineSync.question("\nYou: ").trim();
    if (!query) continue;
    if (query.toLowerCase() === "/exit") break;

    history.push({ role: "user", parts: [{ text: query }] });

    for (let step = 0; step < 5; step += 1) {
      const result = await model.generateContent({
        contents: [
          { role: "user", parts: [{ text: systemPrompt }] },
          ...history,
        ],
      });

      let response;
      try {
        response = parseModelResponse(result.response.text());
      } catch {
        console.log("TaskMind: I couldn't safely interpret that response. Please try again.");
        break;
      }

      if (response.type === "final" && typeof response.message === "string") {
        console.log(`TaskMind: ${response.message}`);
        history.push({ role: "model", parts: [{ text: JSON.stringify(response) }] });
        break;
      }

      if (response.type !== "tool_call" || typeof response.tool !== "string") {
        console.log("TaskMind: I received an unsupported instruction and did not change your tasks.");
        break;
      }

      const tool = tools[response.tool];
      if (!tool || !response.arguments || typeof response.arguments !== "object") {
        console.log("TaskMind: I received an invalid tool request and did not change your tasks.");
        break;
      }

      if (response.tool === "deleteTodoById") {
        const confirmed = readlineSync.keyInYNStrict("Delete this task? ");
        if (!confirmed) {
          history.push({ role: "user", parts: [{ text: "The user cancelled the deletion. Do not delete anything; explain that no changes were made." }] });
          continue;
        }
      }

      try {
        const observation = await tool(response.arguments);
        history.push({
          role: "user",
          parts: [{ text: `Tool result for ${response.tool}: ${JSON.stringify(observation)}. Use this result to answer the user. Do not repeat the tool call unless another action is necessary.` }],
        });
      } catch (error) {
        console.error(`TaskMind tool error: ${error.message}`);
        history.push({
          role: "user",
          parts: [{ text: `The tool failed: ${error.message}. Explain the failure without claiming success.` }],
        });
      }
    }
  }
} finally {
  await pool.end();
}
