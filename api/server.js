import { createServer } from "node:http";
import { URL } from "node:url";
import { createTaskService } from "../lib/task-service.js";
import { ValidationError } from "../lib/task-validation.js";
import { generateAgentPlan } from "../ai/agent-graph.js";
import { authenticateRequest } from "./clerk-auth.js";
import { createWorkspaceAssistant } from "../ai/workspace-assistant.js";
import { createGeminiFetch } from "../ai/gemini-request-manager.js";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const MAX_BODY_BYTES = 36 * 1024 * 1024;

function sendJson(response, statusCode, payload, extraHeaders = {}) {
  response.writeHead(statusCode, { ...JSON_HEADERS, ...extraHeaders });
  response.end(JSON.stringify(payload));
}

async function readJsonBody(request) {
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.length;
    if (totalBytes > MAX_BODY_BYTES) {
      const error = new Error("Request body is too large.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(buffer);
  }
  if (!totalBytes) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks, totalBytes).toString("utf8"));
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

function validateExpense(body, partial = false) {
  const result = {};
  if (!partial || body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 120) throw new ValidationError("Expense name must be 1 to 120 characters.");
    result.name = body.name.trim();
  }
  if (!partial || body.amount !== undefined) {
    const amount = typeof body.amount === "number" || typeof body.amount === "string" ? String(body.amount).trim() : "";
    if (!/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) throw new ValidationError("Enter an amount greater than zero with up to two decimal places.");
    result.amount = amount;
  }
  if (!partial || body.category !== undefined) {
    if (typeof body.category !== "string" || !body.category.trim() || body.category.trim().length > 60) throw new ValidationError("Expense category must be 1 to 60 characters.");
    result.category = body.category.trim();
  }
  if (!partial || body.expenseDate !== undefined) {
    if (typeof body.expenseDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.expenseDate) || Number.isNaN(Date.parse(body.expenseDate + "T00:00:00Z"))) throw new ValidationError("Choose a valid expense date.");
    result.expenseDate = body.expenseDate;
  }
  if (body.notes !== undefined) {
    if (typeof body.notes !== "string" || body.notes.length > 2000) throw new ValidationError("Notes must be 2,000 characters or fewer.");
    result.notes = body.notes.trim() || null;
  } else if (!partial) result.notes = null;
  return result;
}

function validateAttachments(value) {
  if (!Array.isArray(value) || value.length > 5) throw new ValidationError("Notes allow at most five attachments.");
  return value.map((item) => {
    if (typeof item?.fileName !== "string" || !item.fileName.trim() || item.fileName.length > 255 ||
        typeof item.mimeType !== "string" ||
        !/^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/plain|audio\/(webm|ogg|mpeg|mp4|wav|x-wav))$/.test(item.mimeType) ||
        typeof item.dataBase64 !== "string" ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(item.dataBase64)) {
      throw new ValidationError("Invalid attachment. Use PNG, JPEG, GIF, WebP, PDF, text or supported audio files.");
    }
    const bytes = Buffer.from(item.dataBase64, "base64");
    if (!bytes.length || bytes.length > 5 * 1024 * 1024) throw new ValidationError("Each attachment must be 1 byte to 5 MB.");
    return { ...item, fileName: item.fileName.trim() };
  });
}

export function createApiServer({
  repository,
  service,
  allowedOrigin = "",
  planGenerator = generateAgentPlan,
  workspaceAssistant = createWorkspaceAssistant(),
  retrieveRelevantTasks = async () => [],
  retrieveRelevantNotes = async () => [],
  pool,
  productivityRepository,
  expensesRepository,
  pushSender,
  cronSecret = process.env.REMINDER_CRON_SECRET,
  vapidPublicKey = process.env.VAPID_PUBLIC_KEY,
  authenticate = authenticateRequest,
  requireAuthentication = true,
} = {}) {
  const taskService = service ?? createTaskService(repository);
  if (!taskService) throw new Error("A task service or repository is required.");

  return createServer(async (request, response) => {
    const origin = request.headers.origin;
    const corsHeaders = {};
    const allowedOrigins = (Array.isArray(allowedOrigin) ? allowedOrigin : [allowedOrigin])
      .flatMap((value) => String(value ?? "").split(","))
      .map((value) => value.trim())
      .filter(Boolean);
    if (origin) {
      if (!allowedOrigins.includes(origin)) {
        sendJson(response, 403, { error: "Origin is not allowed." });
        return;
      }
      corsHeaders["access-control-allow-origin"] = origin;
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

      if (request.method === "POST" && path === "/api/internal/reminders/dispatch") {
        if (!cronSecret || request.headers["x-reminder-cron-secret"] !== cronSecret) {
          sendJson(response, 401, { error: "Unauthorized." }); return;
        }
        if (!productivityRepository || !pushSender) {
          sendJson(response, 503, { error: "Reminder delivery is not configured." }); return;
        }
        await productivityRepository.retryStaleReminders();
        const due = await productivityRepository.claimDueReminders(100);
        let sent = 0;
        let failed = 0;
        for (const reminder of due) {
          try {
            const subscriptions = await productivityRepository.listPushSubscriptions(reminder.userId);
            let delivered = 0;
            for (const subscription of subscriptions) {
              try {
                const result = await pushSender(subscription, {
                  title: "TaskMind reminder",
                  body: reminder.title,
                  url: "/",
                });
                if (result?.expired) {
                  await productivityRepository.deletePushSubscription(reminder.userId, subscription.endpoint);
                } else {
                  delivered += 1;
                }
              } catch {
                // Count a reminder once, even when multiple subscriptions fail.
              }
            }
            const reminderSent = delivered > 0;
            await productivityRepository.finishReminder(reminder.id, reminderSent ? "sent" : "failed");
            if (reminderSent) sent += 1;
            else failed += 1;
          } catch {
            await productivityRepository.finishReminder(reminder.id, "failed");
            failed += 1;
          }
        }
        sendJson(response, 200, { processed: due.length, sent, failed }); return;
      }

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


      if (request.method === "POST" && path === "/api/ai/assistant") {
        const body = await readJsonBody(request);
        const history = Array.isArray(body.history) ? body.history.slice(-8) : [];
        const geminiFetch = pool && user.userId ? createGeminiFetch({ pool, userId: user.userId }) : undefined;
        const result = await workspaceAssistant({
          userId: user.userId,
          message: body.message,
          history,
          taskService,
          expensesRepository,
          productivityRepository,
          retrieveRelevantTasks,
          retrieveRelevantNotes,
          geminiFetch,
        });
        sendJson(response, 200, result, corsHeaders); return;
      }

      if (request.method === "GET" && path === "/api/expenses") {
        if (!expensesRepository) throw Object.assign(new Error("Expenses are not configured."), { statusCode: 503 });
        const query = (url.searchParams.get("q") ?? "").trim().slice(0, 100);
        sendJson(response, 200, { expenses: await expensesRepository.list(user.userId, query) }, corsHeaders); return;
      }
      if (request.method === "POST" && path === "/api/expenses") {
        if (!expensesRepository) throw Object.assign(new Error("Expenses are not configured."), { statusCode: 503 });
        const expense = await expensesRepository.create(user.userId, validateExpense(await readJsonBody(request)));
        sendJson(response, 201, { expense }, corsHeaders); return;
      }
      const expenseMatch = path.match(/^\/api\/expenses\/(\d+)$/);
      if (expenseMatch && request.method === "PATCH") {
        if (!expensesRepository) throw Object.assign(new Error("Expenses are not configured."), { statusCode: 503 });
        const id = Number(expenseMatch[1]);
        if (!Number.isSafeInteger(id) || id < 1) throw new ValidationError("Invalid expense ID.");
        const expense = await expensesRepository.update(user.userId, id, validateExpense(await readJsonBody(request), true));
        if (!expense) { sendJson(response, 404, { error: "Expense not found." }, corsHeaders); return; }
        sendJson(response, 200, { expense }, corsHeaders); return;
      }
      if (expenseMatch && request.method === "DELETE") {
        if (!expensesRepository) throw Object.assign(new Error("Expenses are not configured."), { statusCode: 503 });
        const id = Number(expenseMatch[1]);
        if (!Number.isSafeInteger(id) || id < 1) throw new ValidationError("Invalid expense ID.");
        const deleted = await expensesRepository.remove(user.userId, id);
        sendJson(response, deleted ? 200 : 404, { deleted: Boolean(deleted) }, corsHeaders); return;
      }

      if (request.method === "GET" && path === "/api/reminders") {
        if (!productivityRepository) throw Object.assign(new Error("Reminders are not configured."), { statusCode: 503 });
        sendJson(response, 200, { reminders: await productivityRepository.listReminders(user.userId) }, corsHeaders); return;
      }
      if (request.method === "POST" && path === "/api/reminders") {
        if (!productivityRepository) throw Object.assign(new Error("Reminders are not configured."), { statusCode: 503 });
        const body = await readJsonBody(request);
        const title = typeof body.title === "string" ? body.title.trim() : "";
        const dueAt = new Date(body.dueAt);
        if (!title || title.length > 200 || !Number.isFinite(dueAt.getTime()) || dueAt <= new Date()) throw new ValidationError("Enter a reminder title and a future date and time.");
        const timezone = typeof body.timezone === "string" ? body.timezone.slice(0, 80) : "UTC";
        const reminder = await productivityRepository.createReminder(user.userId, { title, dueAt: dueAt.toISOString(), timezone });
        sendJson(response, 201, { reminder }, corsHeaders); return;
      }
      const reminderMatch = path.match(/^\/api\/reminders\/(\d+)$/);
      if (reminderMatch && request.method === "PATCH") {
        if (!productivityRepository) throw Object.assign(new Error("Reminders are not configured."), { statusCode: 503 });
        const body = await readJsonBody(request), patch = {};
        if (body.title !== undefined) {
          if (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 200) throw new ValidationError("Reminder title must be 1 to 200 characters.");
          patch.title = body.title.trim();
        }
        if (body.dueAt !== undefined) {
          const date = new Date(body.dueAt);
          if (!Number.isFinite(date.getTime()) || date <= new Date()) throw new ValidationError("Reminder time must be in the future.");
          patch.dueAt = date.toISOString();
        }
        if (body.timezone !== undefined) patch.timezone = String(body.timezone).slice(0, 80);
        if (body.status !== undefined) {
          if (!["pending", "cancelled"].includes(body.status)) throw new ValidationError("Invalid reminder status.");
          patch.status = body.status;
        }
        const reminder = await productivityRepository.updateReminder(user.userId, reminderMatch[1], patch);
        if (!reminder) { sendJson(response, 404, { error: "Reminder not found or cannot be changed." }, corsHeaders); return; }
        sendJson(response, 200, { reminder }, corsHeaders); return;
      }
      if (reminderMatch && request.method === "DELETE") {
        if (!productivityRepository) throw Object.assign(new Error("Reminders are not configured."), { statusCode: 503 });
        const deleted = await productivityRepository.deleteReminder(user.userId, reminderMatch[1]);
        sendJson(response, deleted ? 200 : 404, { deleted }, corsHeaders); return;
      }
      if (request.method === "GET" && path === "/api/notes") {
        if (!productivityRepository) throw Object.assign(new Error("Notebook is not configured."), { statusCode: 503 });
        const query = (url.searchParams.get("q") ?? "").slice(0, 100);
        sendJson(response, 200, { notes: await productivityRepository.listNotes(user.userId, query) }, corsHeaders); return;
      }
      if (request.method === "POST" && path === "/api/notes") {
        if (!productivityRepository) throw Object.assign(new Error("Notebook is not configured."), { statusCode: 503 });
        const body = await readJsonBody(request);
        const title = typeof body.title === "string" ? body.title.trim() : "Untitled note";
        const content = typeof body.content === "string" ? body.content : "";
        const attachments = validateAttachments(body.attachments ?? []);
        if (!title || title.length > 200 || content.length > 100000) throw new ValidationError("Notes allow a title and up to 100,000 characters.");
        const note = await productivityRepository.createNote(user.userId, { title, content, attachments });
        sendJson(response, 201, { note }, corsHeaders); return;
      }
      const attachmentDeleteMatch = path.match(/^\/api\/notes\/(\d+)\/attachments\/(\d+)$/);
      if (attachmentDeleteMatch && request.method === "DELETE") {
        if (!productivityRepository) throw Object.assign(new Error("Notebook is not configured."), { statusCode: 503 });
        const deleted = await productivityRepository.deleteAttachment(user.userId, attachmentDeleteMatch[1], attachmentDeleteMatch[2]);
        sendJson(response, deleted ? 200 : 404, { deleted }, corsHeaders); return;
      }
      const attachmentMatch = path.match(/^\/api\/notes\/(\d+)\/attachments\/(\d+)$/);
      if (attachmentMatch && request.method === "GET") {
        if (!productivityRepository) throw Object.assign(new Error("Notebook is not configured."), { statusCode: 503 });
        const file = await productivityRepository.getAttachment(user.userId, attachmentMatch[1], attachmentMatch[2]);
        if (!file) { sendJson(response, 404, { error: "Attachment not found." }, corsHeaders); return; }
        const disposition = file.mimeType === "application/pdf" ? "inline" : "attachment";
        response.writeHead(200, { "content-type": file.mimeType, "content-disposition": disposition + "; filename*=UTF-8''" + encodeURIComponent(file.fileName), "x-content-type-options": "nosniff", ...corsHeaders });
        response.end(file.data); return;
      }
      const noteMatch = path.match(/^\/api\/notes\/(\d+)$/);
      if (noteMatch && request.method === "PATCH") {
        if (!productivityRepository) throw Object.assign(new Error("Notebook is not configured."), { statusCode: 503 });
        const body = await readJsonBody(request), patch = {};
        if (body.title !== undefined) {
          if (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 200) throw new ValidationError("Note title must be 1 to 200 characters.");
          patch.title = body.title.trim();
        }
        if (body.content !== undefined) {
          if (typeof body.content !== "string" || body.content.length > 100000) throw new ValidationError("Note content is too long.");
          patch.content = body.content;
        }
        if (body.attachments !== undefined) patch.attachments = validateAttachments(body.attachments);
        const note = await productivityRepository.updateNote(user.userId, noteMatch[1], patch);
        if (!note) { sendJson(response, 404, { error: "Note not found." }, corsHeaders); return; }
        sendJson(response, 200, { note }, corsHeaders); return;
      }
      if (noteMatch && request.method === "DELETE") {
        if (!productivityRepository) throw Object.assign(new Error("Notebook is not configured."), { statusCode: 503 });
        const deleted = await productivityRepository.deleteNote(user.userId, noteMatch[1]);
        sendJson(response, deleted ? 200 : 404, { deleted }, corsHeaders); return;
      }
      if (request.method === "GET" && path === "/api/push/public-key") {
        if (!vapidPublicKey) { sendJson(response, 503, { error: "Push notifications are not configured." }, corsHeaders); return; }
        sendJson(response, 200, { publicKey: vapidPublicKey }, corsHeaders); return;
      }
      if (request.method === "POST" && path === "/api/push/subscribe") {
        if (!productivityRepository) throw Object.assign(new Error("Push notifications are not configured."), { statusCode: 503 });
        const sub = await readJsonBody(request);
        if (typeof sub.endpoint !== "string" || !sub.endpoint.startsWith("https://") || typeof sub.keys?.p256dh !== "string" || typeof sub.keys?.auth !== "string") throw new ValidationError("Invalid push subscription.");
        await productivityRepository.savePushSubscription(user.userId, sub);
        sendJson(response, 201, { subscribed: true }, corsHeaders); return;
      }
      if (request.method === "DELETE" && path === "/api/push/subscribe") {
        if (!productivityRepository) throw Object.assign(new Error("Push notifications are not configured."), { statusCode: 503 });
        const body = await readJsonBody(request);
        if (typeof body.endpoint !== "string") throw new ValidationError("A subscription endpoint is required.");
        await productivityRepository.deletePushSubscription(user.userId, body.endpoint);
        sendJson(response, 200, { subscribed: false }, corsHeaders); return;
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
        const geminiFetch = pool && user.userId ? createGeminiFetch({ pool, userId: user.userId }) : undefined;
        const plan = await planGenerator(input, {
          listExistingTasks: () => taskService.listTasks(user.userId),
          retrieveRelevantTasks: (requestOptions = {}) =>
            retrieveRelevantTasks({ ...requestOptions, userId: user.userId }),
          fetch: geminiFetch,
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
