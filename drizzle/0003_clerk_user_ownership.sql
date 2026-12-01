-- Clerk ownership foundation.
-- Keep this nullable during rollout so existing tasks remain intact.
ALTER TABLE todos ADD COLUMN IF NOT EXISTS user_id text;

CREATE INDEX IF NOT EXISTS todos_user_id_id_idx
  ON todos (user_id, id);

-- Legacy rows intentionally remain NULL until the first authenticated account
-- is confirmed and the one-time ownership adoption is explicitly run.
