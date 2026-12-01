import "dotenv/config";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { pool } from "../db/index.js";

try {
  const migrationPath = new URL("../drizzle/0004_reminders_notebook_push.sql", import.meta.url);
  const sql = await readFile(fileURLToPath(migrationPath), "utf8");
  await pool.query(sql);
  console.log("Notebook and reminder database tables are ready.");
} finally {
  await pool.end();
}
