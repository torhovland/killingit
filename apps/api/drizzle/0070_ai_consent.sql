ALTER TABLE "users" ADD COLUMN "ai_consent_version" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "ai_consent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "ai_consent_withdrawn_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_ai_consent_check" CHECK (("users"."ai_consent_version" is null and "users"."ai_consent_at" is null) or ("users"."ai_consent_version" is not null and "users"."ai_consent_at" is not null));