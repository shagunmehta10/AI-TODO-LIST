import "dotenv/config";
import { pool } from "../db/index.js";

const apply = process.argv.includes("--apply");
const ownerId = process.env.LEGACY_TASK_OWNER_ID?.trim();

if (!ownerId) {
  throw new Error("Set LEGACY_TASK_OWNER_ID to the confirmed Clerk user ID before running this command.");
}

const client = await pool.connect();
try {
  await client.query("BEGIN");
  await client.query("LOCK TABLE todos IN SHARE ROW EXCLUSIVE MODE");

  const countResult = await client.query(
    "SELECT COUNT(*)::int AS count FROM todos WHERE user_id IS NULL"
  );
  const pendingCount = countResult.rows[0].count;

  if (!apply) {
    await client.query("ROLLBACK");
    console.log("DRY RUN ONLY. No task ownership was changed.");
    console.log("Legacy tasks with no owner:", pendingCount);
    console.log("To apply after a verified database backup, rerun with --apply.");
  } else {
    const updated = await client.query(
      "UPDATE todos SET user_id = $1, updated_at = NOW() WHERE user_id IS NULL RETURNING id",
      [ownerId]
    );
    await client.query("COMMIT");
    console.log("Legacy ownership migration committed.");
    console.log("Tasks assigned:", updated.rowCount);
    console.log("Tasks already owned by another account were not changed.");
  }
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await pool.end();
}
