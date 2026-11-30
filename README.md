# TaskMind AI

TaskMind AI is an AI-assisted productivity and task-management application. The current development branch contains a Node.js API, PostgreSQL persistence through Drizzle ORM, reusable task services, and a CLI Gemini prototype. The Angular 22 client is being built in `frontend/`. It provides a responsive task dashboard connected to the REST API. Agent workflows and AI chat are the next milestones.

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
| DELETE | `/api/tasks/:id` | Delete a task |
| POST | `/api/ai/plan` | Generate a structured plan for review (does not save tasks) |
| POST | `/api/ai/plan/approve` | Validate and save explicitly approved plan tasks |

Successful task creation returns HTTP 201. Invalid input returns HTTP 400, missing tasks return HTTP 404, and unexpected server failures return HTTP 500.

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

The browser dashboard supports listing, creating, searching, and deleting tasks, plus an AI planning assistant. The assistant generates a structured proposal using Gemini or OpenAI; it never writes generated tasks automatically. The user reviews the proposal and explicitly approves it before tasks are persisted.
