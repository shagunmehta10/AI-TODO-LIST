import "dotenv/config";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { pool } from "../db/index.js";

try {
  const migrationPath = new URL("../drizzle/0002_task_history_rag.sql", import.meta.url);
  await pool.query(await readFile(fileURLToPath(migrationPath), "utf8"));
  console.log("Task-history RAG migration applied successfully.");
} finally {
  await pool.end();
}
