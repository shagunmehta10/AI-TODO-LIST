# TaskMind AI

TaskMind AI is an AI-assisted productivity and task-management application. The development branch contains a Node.js API, PostgreSQL persistence through Drizzle ORM, reusable task services, a Gemini-powered AI planner with native function calling, and an Angular 22 client.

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
   - `FRONTEND_ORIGIN`: exact browser origin allowed by API CORS, for example `http://localhost:4200`
   - `PORT`: API port (defaults to 3000)

3. Apply the database migration:

   ```bash
   pnpm db:migrate
   ```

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
| PATCH | `/api/tasks/:id` | Update task completion with JSON `{"completed":true}` |\n| DELETE | `/api/tasks/:id` | Delete a task |
| POST | `/api/ai/plan` | Generate a structured plan proposal (does not save tasks) |
| POST | `/api/ai/plan/approve` | Validate and save explicitly approved plan tasks |

Successful task creation returns HTTP 201. Invalid input returns HTTP 400, missing tasks return HTTP 404, and unexpected server failures return HTTP 500.

## Task completion\n\nTasks include a persisted `completed` boolean. The `PATCH /api/tasks/:id` endpoint accepts `{ "completed": true }` or `false`, validates the value, and updates `updated_at`. The Angular task list exposes an accessible completion toggle and derives remaining, completed, and completion-percentage summaries from the loaded task data. Existing rows are migrated with `completed = false`.\n\n## Gemini function-calling workflow

The Gemini planner uses native function declarations and a multi-turn tool loop:

1. Gemini calls `list_existing_tasks`; the backend executes this read-only tool against the task service.
2. Gemini uses the returned context to avoid exact duplicate task titles.
3. Gemini calls `submit_plan`; the backend validates the summary, task count, day range, priority, estimates, reasons, and duplicate titles.
4. The validated proposal is returned to Angular but remains in memory only for that request.
5. Tasks are persisted only when the user explicitly invokes `POST /api/ai/plan/approve`.

Tool execution is allow-listed in backend code. The model cannot execute arbitrary code or write directly to the database. The OpenAI provider continues to use its structured JSON response path; Gemini currently uses native function calling.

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

The browser dashboard supports listing, creating, searching, completing, and deleting tasks. Completion state is stored in PostgreSQL and reflected in live workspace summaries. The AI planning assistant generates a structured proposal using Gemini or OpenAI; it never writes generated tasks automatically. The user reviews the proposal and explicitly approves it before tasks are persisted. The assistant generates a structured proposal using Gemini or OpenAI; it never writes generated tasks automatically. The user reviews the proposal and explicitly approves it before tasks are persisted.
