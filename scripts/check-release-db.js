import "dotenv/config";
import { pool } from "../db/index.js";

try {
  const tables = await pool.query(
    `SELECT table_name
       FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = ANY($1::text[])
      ORDER BY table_name`,
    [["todos", "task_embeddings", "note_embeddings", "reminders", "notes", "note_attachments", "push_subscriptions"]]
  );
  const columns = await pool.query(
    `SELECT table_name, column_name, data_type, is_nullable
       FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'todos'
        AND column_name IN ('id', 'todo', 'completed', 'user_id', 'updated_at')
      ORDER BY ordinal_position`
  );
  const extensions = await pool.query(
    `SELECT extname FROM pg_extension WHERE extname = 'vector'`
  );
  const migrationTable = await pool.query(
    "SELECT to_regclass('drizzle.__drizzle_migrations') AS migration_table"
  );

  const report = {
    mode: "read-only",
    tables: tables.rows.map((row) => row.table_name),
    todosColumns: columns.rows,
    pgvectorEnabled: extensions.rowCount > 0,
    drizzleMigrationTable: migrationTable.rows[0].migration_table,
  };

  if (report.tables.includes("todos")) {
    const counts = await pool.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE user_id IS NULL)::int AS unowned
         FROM todos`
    ).catch(async (error) => {
      if (error.code !== "42703") throw error;
      const legacy = await pool.query("SELECT COUNT(*)::int AS total FROM todos");
      return { rows: [{ total: legacy.rows[0].total, unowned: null }] };
    });
    report.todoCounts = counts.rows[0];
  }

  console.log(JSON.stringify(report, null, 2));
  console.log("No schema or data changes were made.");
} finally {
  await pool.end();
}
