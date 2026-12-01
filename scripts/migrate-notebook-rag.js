import "dotenv/config";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { pool } from "../db/index.js";

try {
  const migrationPath = new URL("../drizzle/0005_notebook_rag.sql", import.meta.url);
  await pool.query(await readFile(fileURLToPath(migrationPath), "utf8"));
  console.log("Notebook RAG migration applied successfully.");
} finally {
  await pool.end();
}
