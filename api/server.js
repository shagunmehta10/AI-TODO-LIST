import { createServer } from "node:http";
import { URL } from "node:url";
import { createTaskService } from "../lib/task-service.js";
import { ValidationError } from "../lib/task-validation.js";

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
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("JSON body must be an object.");
    }
    return parsed;
  } catch {
    const error = new Error("Request body must contain valid JSON.");
    error.statusCode = 400;
    throw error;
  }
}

export function createApiServer({ repository, service, allowedOrigin = "" } = {}) {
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
      corsHeaders["access-control-allow-methods"] = "GET, POST, DELETE, OPTIONS";
      corsHeaders["access-control-allow-headers"] = "Content-Type";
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

      if (request.method === "GET" && path === "/api/tasks") {
        sendJson(response, 200, { tasks: await taskService.listTasks() }, corsHeaders);
        return;
      }

      if (request.method === "GET" && path === "/api/tasks/search") {
        const search = url.searchParams.get("q");
        sendJson(response, 200, { tasks: await taskService.searchTasks(search) }, corsHeaders);
        return;
      }

      if (request.method === "POST" && path === "/api/tasks") {
        const body = await readJsonBody(request);
        const task = await taskService.createTask(body.todo);
        sendJson(response, 201, { task }, corsHeaders);
        return;
      }

      const deleteMatch = path.match(/^\/api\/tasks\/(\d+)$/);
      if (request.method === "DELETE" && deleteMatch) {
        const result = await taskService.deleteTask(deleteMatch[1]);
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
