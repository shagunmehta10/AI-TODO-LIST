import { createServer } from "node:http";
import { URL } from "node:url";
import { createTaskService } from "../lib/task-service.js";
import { ValidationError } from "../lib/task-validation.js";
import { generateAgentPlan } from "../ai/agent-graph.js";
import { authenticateRequest } from "./clerk-auth.js";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const MAX_BODY_BYTES = 1024 * 1024;

function sendJson(response, statusCode, payload, extraHeaders = {}) {
  response.writeHead(statusCode, { ...JSON_HEADERS, ...extraHeaders });
  response.end(JSON.stringify(payload));
}

async function readJsonBody(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body, "utf8") > MAX_BODY_BYTES) {
      const error = new Error("Request body is too large.");
      error.statusCode = 413;
      throw error;
    }
  }
  if (!body) return {};
  try {
    const parsed = JSON.parse(body);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch {
    const error = new Error("Request body must contain valid JSON.");
    error.statusCode = 400;
    throw error;
  }
}

function validatePlanRequest(body) {
  const goal = typeof body.goal === "string" ? body.goal.trim() : "";
  const durationDays = Number(body.durationDays);
  const provider = body.provider ?? process.env.AI_PROVIDER ?? "gemini";
  if (goal.length < 8 || goal.length > 1000) {
    throw new ValidationError("Please describe your goal using 8 to 1,000 characters.");
  }
  if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 30) {
    throw new ValidationError("Choose a timeline between 1 and 30 days.");
  }
  if (!["gemini", "openai"].includes(provider)) {
    throw new ValidationError("Choose Gemini or OpenAI as the AI provider.");
  }
  return { goal, durationDays, provider };
}

function validateApprovalTasks(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 12) {
    throw new ValidationError("Approve between 1 and 12 tasks.");
  }
  return value.map((task) => {
    const title = typeof task?.title === "string" ? task.title.trim() : "";
    const day = Number(task?.day);
    const estimatedMinutes = Number(task?.estimatedMinutes);
    const priority = String(task?.priority ?? "").toLowerCase();
    if (!title || title.length > 160 || !Number.isInteger(day) || day < 1 || day > 30 ||
        !["high", "medium", "low"].includes(priority) ||
        !Number.isInteger(estimatedMinutes) || estimatedMinutes < 15 || estimatedMinutes > 180) {
      throw new ValidationError("One or more approved tasks have invalid details.");
    }
    return { title, day, priority, estimatedMinutes };
  });
}

export function createApiServer({
  repository,
  service,
  allowedOrigin = "",
  planGenerator = generateAgentPlan,
  retrieveRelevantTasks = async () => [],
  authenticate = authenticateRequest,
  requireAuthentication = Boolean(process.env.CLERK_SECRET_KEY),
} = {}) {
  const taskService = service ?? createTaskService(repository);
  if (!taskService) throw new Error("A task service or repository is required.");

  return createServer(async (request, response) => {
    const origin = request.headers.origin;
    const corsHeaders = {};
    if (origin) {
      if (!allowedOrigin || origin !== allowedOrigin) {
        sendJson(response, 403, { error: "Origin is not allowed." });
        return;
      }
      corsHeaders["access-control-allow-origin"] = allowedOrigin;
      corsHeaders["vary"] = "Origin";
      corsHeaders["access-control-allow-methods"] = "GET, POST, PATCH, DELETE, OPTIONS";
      corsHeaders["access-control-allow-headers"] = "Content-Type, Authorization";
    }
    if (request.method === "OPTIONS") {
      response.writeHead(204, corsHeaders);
      response.end();
      return;
    }

    const url = new URL(request.url ?? "/", "http://localhost");
    const path = url.pathname;
    try {
      if (request.method === "GET" && path === "/api/health") {
        sendJson(response, 200, { status: "ok", service: "taskmind-api" }, corsHeaders);
        return;
      }

      // Health remains public. Every other API route gets a verified identity
      // when Clerk enforcement is enabled; local tests can run without Clerk.
      let user = { userId: null };
      if (requireAuthentication) {
        try {
          user = await authenticate(request);
          if (!user?.userId) {
            sendJson(response, 401, { error: "Sign in to continue." }, corsHeaders);
            return;
          }
        } catch (error) {
          sendJson(response, error.statusCode ?? 401, { error: error.message || "Sign in to continue." }, corsHeaders);
          return;
        }
      }

      if (request.method === "GET" && path === "/api/tasks") {
        sendJson(response, 200, { tasks: await taskService.listTasks(user.userId) }, corsHeaders);
        return;
      }
      if (request.method === "GET" && path === "/api/tasks/search") {
        sendJson(response, 200, { tasks: await taskService.searchTasks(url.searchParams.get("q"), user.userId) }, corsHeaders);
        return;
      }
      if (request.method === "POST" && path === "/api/tasks") {
        const task = await taskService.createTask((await readJsonBody(request)).todo, user.userId);
        sendJson(response, 201, { task }, corsHeaders);
        return;
      }
      if (request.method === "POST" && path === "/api/ai/plan") {
        const input = validatePlanRequest(await readJsonBody(request));
        const plan = await planGenerator(input, {
          listExistingTasks: () => taskService.listTasks(user.userId),
          retrieveRelevantTasks: (requestOptions = {}) =>
            retrieveRelevantTasks({ ...requestOptions, userId: user.userId }),
        });
        sendJson(response, 200, { plan }, corsHeaders);
        return;
      }
      if (request.method === "POST" && path === "/api/ai/plan/approve") {
        const tasks = validateApprovalTasks((await readJsonBody(request)).tasks);
        const created = [];
        for (const task of tasks) {
          const todo = `[Day ${task.day} · ${task.priority} · ${task.estimatedMinutes} min] ${task.title}`;
          created.push(await taskService.createTask(todo, user.userId));
        }
        sendJson(response, 201, { tasks: created, count: created.length }, corsHeaders);
        return;
      }
      const completionMatch = path.match(/^\/api\/tasks\/(\d+)$/);
      if (request.method === "PATCH" && completionMatch) {
        const body = await readJsonBody(request);
        const task = await taskService.setTaskCompletion(completionMatch[1], body.completed, user.userId);
        if (task?.message) {
          sendJson(response, 404, { error: task.message }, corsHeaders);
          return;
        }
        sendJson(response, 200, { task }, corsHeaders);
        return;
      }
      const deleteMatch = path.match(/^\/api\/tasks\/(\d+)$/);
      if (request.method === "DELETE" && deleteMatch) {
        const result = await taskService.deleteTask(deleteMatch[1], user.userId);
        if (result?.message) {
          sendJson(response, 404, { error: result.message }, corsHeaders);
          return;
        }
        sendJson(response, 200, { task: result }, corsHeaders);
        return;
      }
      sendJson(response, 404, { error: "Route not found." }, corsHeaders);
    } catch (error) {
      const statusCode = error.statusCode ?? (error instanceof ValidationError ? 400 : 500);
      sendJson(response, statusCode, { error: error.message || "Request failed." }, corsHeaders);
    }
  });
}
