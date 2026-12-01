CREATE TABLE "todos" (
	"id" serial PRIMARY KEY NOT NULL,
	"todo" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
