# Clerk authentication rollout

TaskMind AI uses an Angular frontend and a Node.js HTTP API. Do not use
`@clerk/nextjs` or the Vite-specific environment variable pattern.

## Security and data preservation

- The API must verify every protected request's Clerk session token.
- Never trust a user ID supplied in a request body or query string.
- Scope task reads, writes, updates, deletes, and AI context retrieval to the
  verified Clerk `sub` claim.
- `drizzle/0003_clerk_user_ownership.sql` adds a nullable ownership column
  without deleting or rewriting existing tasks.
- Existing NULL-owner tasks must only be adopted by the user's first verified
  Clerk account after confirming the account identity. Do not make the API
  automatically assign legacy tasks to whichever account happens to sign in.
- Keep the Clerk Secret Key only in the backend secret store (Render).
- The Publishable Key may be exposed to the browser and belongs in the
  frontend's Vercel environment variables.

## Required backend environment

- `CLERK_SECRET_KEY`: Clerk development Secret Key, stored only in Render.
- `CLERK_AUTHORIZED_PARTIES`: comma-separated exact frontend origins, for
  example the local Angular origin and the TaskMind Vercel preview origin.

## Rollout sequence

1. Configure the development instance and add the keys to preview environments.
2. Integrate ClerkJS in Angular and send session tokens as Bearer tokens.
3. Enforce token verification and owner-scoped repository operations on every
   protected API route.
4. Confirm the Clerk user ID that should receive the legacy tasks.
5. Run a reviewed, one-time legacy ownership migration.
6. Test with two separate Clerk users to verify isolation.
7. Only then consider production configuration and deployment.

Do not deploy the schema migration or enable authentication on production until
the preview flow and legacy task ownership have been verified.
