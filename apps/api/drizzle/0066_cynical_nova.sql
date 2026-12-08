ALTER TABLE "llm_calls" ADD COLUMN "context_length" integer;--> statement-breakpoint
ALTER TABLE "llm_models" ADD COLUMN "context_length" integer;