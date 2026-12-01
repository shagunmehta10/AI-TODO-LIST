import "dotenv/config";
import { pool } from "./db/index.js";
import { taskRepository } from "./db/task-repository.js";
import { createExpenseRepository } from "./db/expense-repository.js";
import { createTaskRagRetriever } from "./ai/task-rag.js";
import { createNoteRagRetriever } from "./ai/note-rag.js";
import { createApiServer } from "./api/server.js";
import { createProductivityRepository } from "./lib/productivity-repository.js";
import { sendWebPush } from "./lib/web-push.js";

const port = Number(process.env.PORT ?? 3000);
const allowedOrigin = process.env.FRONTEND_ORIGIN ?? "http://localhost:4200";
const retrieveRelevantTasks = createTaskRagRetriever({ pool });
const retrieveRelevantNotes = createNoteRagRetriever({ pool });
const productivityRepository = createProductivityRepository(pool);
const expensesRepository = createExpenseRepository(pool);
const server = createApiServer({ repository: taskRepository, allowedOrigin, retrieveRelevantTasks, retrieveRelevantNotes, productivityRepository, expensesRepository, pushSender: sendWebPush, pool });

server.listen(port, "0.0.0.0", () => console.log(`TaskMind API listening on port ${port}`));

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received. Shutting down TaskMind API...`);
  server.close(async () => { await pool.end(); process.exit(0); });
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
