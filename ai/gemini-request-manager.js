import { createHash } from "node:crypto";

const DEFAULTS = { perUserHour: 10, perUserDay: 30, globalDay: 15, cacheTtlSeconds: 21600 };

function fingerprint(userId, url, body) {
  return createHash("sha256").update([userId, url, body].join("\n")).digest("hex");
}

function quotaError(message, retryAfterSeconds = 3600) {
  const error = new Error(message);
  error.statusCode = 429;
  error.retryAfterSeconds = retryAfterSeconds;
  return error;
}

function hasToolCalls(payload) {
  return (payload?.candidates ?? []).some((candidate) =>
    (candidate?.content?.parts ?? []).some((part) => part.functionCall));
}

/**
 * Wraps Gemini HTTP calls with persistent per-user/global quotas and a private,
 * user-scoped response cache. Tool-call responses are never cached because they
 * can trigger writes when replayed.
 */
export function createGeminiFetch({ pool, userId, fetchImpl = globalThis.fetch, limits = {} } = {}) {
  if (!pool || typeof pool.query !== "function") throw new Error("A PostgreSQL pool is required for Gemini quota protection.");
  if (typeof userId !== "string" || !userId.trim()) throw new Error("An authenticated user is required for Gemini quota protection.");
  const config = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS)) {
    const value = Number(limits[key] ?? process.env[`GEMINI_${key.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}`]);
    if (Number.isInteger(value) && value > 0) config[key] = value;
  }

  return async function quotaAwareFetch(url, options = {}) {
    const bodyText = typeof options.body === "string" ? options.body : "";
    const key = fingerprint(userId, String(url), bodyText);
    const cached = await pool.query(
      "SELECT response_json FROM ai_response_cache WHERE cache_key = $1 AND user_id = $2 AND expires_at > NOW()",
      [key, userId],
    );
    if (cached.rows?.[0]?.response_json) {
      return new Response(JSON.stringify(cached.rows[0].response_json), {
        status: 200, headers: { "content-type": "application/json", "x-taskmind-cache": "HIT" },
      });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext('taskmind-gemini-global'))");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`taskmind-gemini-user:${userId}`]);
      const counts = await client.query(
        `SELECT
          COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '1 hour')::int AS user_hour,
          COUNT(*) FILTER (WHERE created_at >= date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')::int AS user_day,
          (SELECT COUNT(*)::int FROM ai_usage WHERE created_at >= date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS global_day
         FROM ai_usage WHERE user_id = $1`,
        [userId],
      );
      const usage = counts.rows?.[0] ?? {};
      if (Number(usage.user_hour) >= config.perUserHour) throw quotaError("You've reached your hourly AI request limit. Please try again later.", 3600);
      if (Number(usage.user_day) >= config.perUserDay) throw quotaError("You've reached your daily AI request limit. Your regular TaskMind features are still available.", 86400);
      if (Number(usage.global_day) >= config.globalDay) throw quotaError("TaskMind has reached its shared daily AI budget. Please try again after the daily reset.", 86400);
      await client.query("INSERT INTO ai_usage (user_id) VALUES ($1)", [userId]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    let response;
    try {
      response = await fetchImpl(url, options);
    } catch (error) {
      throw Object.assign(new Error("The AI service could not be reached. Your workspace data is safe; please try again later."), { statusCode: 503, cause: error });
    }
    const payload = await response.clone().json().catch(() => null);
    if (response.status === 429) {
      return new Response(JSON.stringify({ error: { message: "Gemini is temporarily rate-limited. TaskMind has stopped automatic retries; your tasks, expenses, notes and reminders remain available." } }), {
        status: 429, headers: { "content-type": "application/json", "retry-after": response.headers.get("retry-after") ?? "3600" },
      });
    }
    if (response.ok && payload && !hasToolCalls(payload)) {
      await pool.query(
        `INSERT INTO ai_response_cache (cache_key, user_id, response_json, expires_at)
         VALUES ($1, $2, $3::jsonb, NOW() + ($4 * INTERVAL '1 second'))
         ON CONFLICT (cache_key) DO UPDATE
         SET response_json = EXCLUDED.response_json, expires_at = EXCLUDED.expires_at`,
        [key, userId, JSON.stringify(payload), config.cacheTtlSeconds],
      );
    }
    return response;
  };
}

export const GEMINI_QUOTA_DEFAULTS = Object.freeze({ ...DEFAULTS });
