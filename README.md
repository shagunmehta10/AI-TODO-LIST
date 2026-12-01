# TaskMind AI

TaskMind AI is an AI productivity workspace built with an Angular 22 client, Node.js API, PostgreSQL, Drizzle ORM, and a multi-provider agent architecture. The AI planning workflow is orchestrated with LangGraph.js and separates planning from independent review.

## Requirements

- Node.js 20 or newer
- pnpm
- PostgreSQL database (Neon works)

## Local setup

1. Install dependencies:

   ```bash
   pnpm install
   ```

2. Copy `.env.example` to `.env` and configure:

   - `DATABASE_URL`: PostgreSQL pooled connection string for runtime queries
   - `DIRECT_URL`: direct PostgreSQL connection string for Drizzle migrations
   - `GEMINI_API_KEY`: required for Gemini-powered AI planning
   - `OPENAI_API_KEY`: optional key for the OpenAI provider
   - `AI_PROVIDER`: default provider (`gemini` or `openai`)
   - `GEMINI_MODEL`: optional Gemini model override (defaults to `gemini-2.5-flash`)
   - `OPENAI_MODEL`: optional OpenAI model override (defaults to `gpt-4o-mini`)
   - `GEMINI_EMBEDDING_MODEL`: optional Gemini embedding model (defaults to `gemini-embedding-001`)
   - `OPENAI_EMBEDDING_MODEL`: optional OpenAI embedding model (defaults to `text-embedding-3-small`)
   - `LANGSMITH_TRACING`: set to `true` to enable LangSmith traces for LangChain/LangGraph runs
   - `LANGSMITH_API_KEY`: optional LangSmith key when tracing is enabled
   - `FRONTEND_ORIGIN`: comma-separated exact browser origins allowed by API CORS; configure the preview Vercel origin on the preview Render service and the production Vercel domain on the production Render service
   - `PORT`: API port (defaults to 3000)
   - `CLERK_SECRET_KEY`: backend-only Clerk Secret Key; never expose it to the frontend
   - `CLERK_AUTHORIZED_PARTIES`: comma-separated exact frontend origins accepted by Clerk token verification
   - `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`: Web Push credentials
   - `REMINDER_CRON_SECRET`: shared secret used only by the scheduled reminder dispatcher
   - `TASKMIND_API_URL`: API origin used by the reminder dispatcher and Angular frontend build; set to the preview API for Vercel Preview builds and the production API for Vercel Production builds

3. Apply the database migration:

   ```bash
   pnpm db:migrate
   pnpm db:migrate:rag
   ```

   The RAG migration enables the PostgreSQL `vector` extension and creates a `task_embeddings` table with a cosine-similarity HNSW index. Your PostgreSQL provider must support pgvector.

4. Start the HTTP API:

   ```bash
   pnpm start
   ```

   The API listens on `http://localhost:3000` by default.

## API endpoints

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/health` | API liveness |
| GET | `/api/tasks` | List tasks |
| GET | `/api/tasks/search?q=term` | Search tasks |
| POST | `/api/tasks` | Create a task with JSON `{"todo":"..." }` |
| PATCH | `/api/tasks/:id` | Update task completion with JSON `{"completed":true}` |
| DELETE | `/api/tasks/:id` | Delete a task |
| POST | `/api/ai/plan` | Run the LangGraph Planner → Reviewer workflow and return an approved proposal (does not save tasks) |
| POST | `/api/ai/plan/approve` | Validate and save explicitly approved plan tasks |

Successful task creation returns HTTP 201. Invalid input returns HTTP 400, missing tasks return HTTP 404, and unexpected server failures return HTTP 500.

## Task completion

Tasks include a persisted `completed` boolean. The `PATCH /api/tasks/:id` endpoint accepts `{ "completed": true }` or `false`, validates the value, and updates `updated_at`. The Angular task list exposes an accessible completion toggle and derives remaining, completed, and completion-percentage summaries from the loaded task data. Existing rows are migrated with `completed = false`.

## LangGraph multi-agent workflow

The AI planning endpoint runs a stateful LangGraph graph with explicit agent responsibilities:

1. **Context node** loads existing tasks through the task service and calls the RAG retriever. It is read-only.
2. **RAG retrieval** embeds the current goal, indexes changed task text, and retrieves up to five semantically similar task memories from PostgreSQL/pgvector. Embeddings are stored by task ID and content hash; deleted tasks are removed by the foreign key cascade.
3. **Planner Agent** generates a structured plan using the selected Gemini or OpenAI provider. The existing Gemini native function-calling integration remains available inside this agent.
4. **Reviewer Agent** independently checks relevance, sequencing, duplicate titles, task count, and day boundaries. It uses the selected provider and deterministic backend checks.
5. If review rejects the draft, LangGraph routes back to the Planner with reviewer feedback. The graph allows a bounded number of attempts to prevent endless loops.
6. The API returns only a reviewer-approved proposal. If the retry limit is reached without approval, the endpoint returns an explicit failure.
7. **Human approval remains outside the graph:** the graph cannot write tasks. Only the separate approval endpoint persists tasks after the user chooses to approve them.

The graph is dependency-injected so its node ordering, review decisions, retry routing, and failure paths can be tested without live model calls or paid API credits.

```mermaid
flowchart TD
  A([Start]) --> B[Load task context]
  B --> R[Embed goal and retrieve relevant task history with pgvector]
  R --> C[Planner Agent]
  C --> D[Reviewer Agent]
  D -->|Approved| E[Return proposal for user review]
  D -->|Needs revision and attempts remain| C
  D -->|Retry limit reached| F[Return review failure]
```


### Existing Gemini tool-calling boundary

The Gemini planner exposes only two allow-listed tools:

- `list_existing_tasks`: read-only access to existing task context.
- `submit_plan`: validates a proposal in memory; it does not persist tasks.

The backend validates every proposal and rejects duplicate task titles. The model cannot execute arbitrary code or write directly to PostgreSQL. The OpenAI provider currently uses structured JSON output rather than native OpenAI tool calling.

## CLI prototype

The Gemini-powered command-line prototype remains available separately:

```bash
pnpm start:cli
```

It requires `GEMINI_API_KEY`.

## Tests

Run the automated unit and HTTP API tests without calling Gemini or connecting to Neon:

```bash
pnpm test
```

Run the optional Gemini connectivity smoke test:

```bash
pnpm test:gemini
```

Never commit `.env`, API keys, or database credentials.

## Angular frontend

The Angular application is in the `frontend/` directory and uses its own dependency manifest so the backend dependencies remain isolated.

1. In one terminal, start the API from the repository root:

   ```bash
   pnpm install
   pnpm start
   ```

2. In another terminal, start the Angular client:

   ```bash
   cd frontend
   pnpm install
   pnpm start
   ```

3. Open `http://localhost:4200`. The Angular dev-server proxy forwards `/api` requests to `http://localhost:3000`.

Build the frontend for production from `frontend/`:

```bash
pnpm build
```

The browser dashboard supports listing, creating, searching, completing, and deleting tasks. Completion state is stored in PostgreSQL and reflected in live workspace summaries. The AI planning assistant generates a structured proposal using Gemini or OpenAI; it never writes generated tasks automatically. The user reviews the proposal and explicitly approves it before tasks are persisted.
