ALTER TABLE "users" ADD COLUMN "terms_version" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "terms_accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_terms_check" CHECK (("users"."terms_version" is null and "users"."terms_accepted_at" is null) or ("users"."terms_version" is not null and "users"."terms_accepted_at" is not null));