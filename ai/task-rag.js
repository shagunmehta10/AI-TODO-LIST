import { createHash } from "node:crypto";

const VECTOR_DIMENSIONS = 768;
const MAX_TASKS_TO_INDEX = 100;

export function contentHash(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

export function embeddingIdentity(provider, dependencies) {
  if (provider === "gemini") return `gemini:${dependencies.geminiEmbeddingModel ?? process.env.GEMINI_EMBEDDING_MODEL ?? "gemini-embedding-001"}`;
  if (provider === "openai") return `openai:${dependencies.openaiEmbeddingModel ?? process.env.OPENAI_EMBEDDING_MODEL ?? "text-embedding-3-small"}`;
  throw new Error("Unsupported embedding provider. Choose Gemini or OpenAI.");
}

export function toVectorLiteral(values) {
  if (!Array.isArray(values) || values.length !== VECTOR_DIMENSIONS ||
      values.some((value) => !Number.isFinite(value))) {
    throw new Error("The embedding provider returned an invalid vector.");
  }
  return `[${values.join(",")}]`;
}

export async function createEmbeddings(texts, provider, dependencies, taskType = "RETRIEVAL_DOCUMENT") {
  if (provider === "gemini") {
    const apiKey = dependencies.geminiApiKey ?? process.env.GEMINI_API_KEY;
    if (!apiKey) {
      const error = new Error("GEMINI_API_KEY is required for task-history retrieval.");
      error.statusCode = 503;
      throw error;
    }
    const model = dependencies.geminiEmbeddingModel ?? process.env.GEMINI_EMBEDDING_MODEL ?? "gemini-embedding-001";
    const fetchImpl = dependencies.fetch ?? globalThis.fetch;
    const response = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:batchEmbedContents`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          requests: texts.map((text) => ({
            model: `models/${model}`,
            content: { parts: [{ text }] },
            outputDimensionality: VECTOR_DIMENSIONS,
            embedContentConfig: {
              outputDimensionality: VECTOR_DIMENSIONS,
              taskType,
            },
          })),
        }),
      },
    );
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.error?.message || "Gemini could not create a task-history embedding.");
      error.statusCode = response.status === 429 ? 429 : response.status >= 500 ? 502 : 400;
      throw error;
    }
    return (payload.embeddings ?? []).map((embedding) => embedding.values);
  }

  if (provider === "openai") {
    const apiKey = dependencies.openaiApiKey ?? process.env.OPENAI_API_KEY;
    if (!apiKey) {
      const error = new Error("OPENAI_API_KEY is required for task-history retrieval.");
      error.statusCode = 503;
      throw error;
    }
    const createClient = dependencies.createOpenAIClient ?? (async () => {
      const { default: OpenAI } = await import("openai");
      return new OpenAI({ apiKey });
    });
    const client = await createClient();
    const result = await client.embeddings.create({
      model: dependencies.openaiEmbeddingModel ?? process.env.OPENAI_EMBEDDING_MODEL ?? "text-embedding-3-small",
      input: texts,
      dimensions: VECTOR_DIMENSIONS,
    });
    return result.data.sort((a, b) => a.index - b.index).map((item) => item.embedding);
  }

  throw new Error("Unsupported embedding provider. Choose Gemini or OpenAI.");
}

/**
 * Creates a PostgreSQL/pgvector retriever over the user's existing task history.
 * Changed task text is re-embedded; unchanged tasks reuse their stored vectors.
 */
export function createTaskRagRetriever({ pool, ...dependencies } = {}) {
  if (!pool || typeof pool.query !== "function") {
    throw new Error("A PostgreSQL pool is required for task-history RAG.");
  }

  return async function retrieveRelevantTasks({ goal, provider = process.env.AI_PROVIDER ?? "gemini", limit = 5, userId = null, fetch: requestFetch } = {}) {
    const query = String(goal ?? "").trim();
    if (query.length < 3) return [];
    const boundedLimit = Math.max(1, Math.min(8, Number.isInteger(limit) ? limit : 5));
    const tasksResult = await pool.query(
      `SELECT id, todo, completed FROM todos
       WHERE (($2::text IS NULL AND user_id IS NULL) OR user_id = $2)
       ORDER BY updated_at DESC, id DESC LIMIT $1`,
      [MAX_TASKS_TO_INDEX, userId],
    );
    const tasks = tasksResult.rows ?? [];
    const embeddingDependencies = requestFetch ? { ...dependencies, fetch: requestFetch } : dependencies;
    if (tasks.length === 0) return [];

    const embeddingsResult = await pool.query(
      "SELECT task_id, content_hash FROM task_embeddings WHERE task_id = ANY($1::int[])",
      [tasks.map((task) => task.id)],
    );
    const indexed = new Map((embeddingsResult.rows ?? []).map((row) => [row.task_id, row.content_hash]));
    const identity = embeddingIdentity(provider, dependencies);
    const hashTask = (task) => contentHash(`${identity}\\0${task.todo}`);

    const missingTasks = tasks.filter((task) => indexed.get(task.id) !== hashTask(task));
    if (missingTasks.length) {
      const vectors = await createEmbeddings(missingTasks.map((task) => task.todo), provider, embeddingDependencies);
      if (vectors.length !== missingTasks.length) throw new Error("The embedding provider returned an incomplete batch.");
      for (let index = 0; index < missingTasks.length; index += 1) {
        const task = missingTasks[index];
        await pool.query(
          `INSERT INTO task_embeddings (task_id, content_hash, embedding, updated_at)
           VALUES ($1, $2, $3::vector, NOW())
           ON CONFLICT (task_id) DO UPDATE
           SET content_hash = EXCLUDED.content_hash,
               embedding = EXCLUDED.embedding,
               updated_at = NOW()`,
          [task.id, hashTask(task), toVectorLiteral(vectors[index])],
        );
      }
    }

    const [queryEmbedding] = await createEmbeddings([query], provider, embeddingDependencies, "RETRIEVAL_QUERY");
    const queryVector = toVectorLiteral(queryEmbedding);
    const result = await pool.query(
      `SELECT t.id, t.todo, t.completed,
              1 - (e.embedding <=> $1::vector) AS similarity
       FROM task_embeddings e
       JOIN todos t ON t.id = e.task_id
       WHERE 1 - (e.embedding <=> $1::vector) >= 0.35
         AND (($3::text IS NULL AND t.user_id IS NULL) OR t.user_id = $3)
       ORDER BY e.embedding <=> $1::vector
       LIMIT $2`,
      [queryVector, boundedLimit, userId],
    );

    return (result.rows ?? []).map((row) => ({
      id: row.id,
      todo: row.todo,
      completed: row.completed,
      similarity: Number(row.similarity),
    }));
  };
}
