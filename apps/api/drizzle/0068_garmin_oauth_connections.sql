CREATE TABLE "garmin_oauth_states" (
	"state_hash" text PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"code_verifier_encrypted" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "garmin_push_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer,
	"summary_type" text NOT NULL,
	"garmin_user_id" text NOT NULL,
	"summary_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	CONSTRAINT "garmin_push_events_attempts_check" CHECK ("garmin_push_events"."attempts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "garmin_daily_sync" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "garmin_daily_sync" CASCADE;--> statement-breakpoint
ALTER TABLE "garmin_connections" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "garmin_connections" CASCADE;--> statement-breakpoint
CREATE TABLE "garmin_connections" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"garmin_user_id" text NOT NULL,
	"access_token_encrypted" text NOT NULL,
	"refresh_token_encrypted" text NOT NULL,
	"access_token_expires_at" timestamp with time zone NOT NULL,
	"refresh_token_expires_at" timestamp with time zone,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "garmin_oauth_states" ADD CONSTRAINT "garmin_oauth_states_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garmin_connections" ADD CONSTRAINT "garmin_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garmin_push_events" ADD CONSTRAINT "garmin_push_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "garmin_push_events_garmin_user_type_summary_idx" ON "garmin_push_events" USING btree ("garmin_user_id","summary_type","summary_id");--> statement-breakpoint
CREATE INDEX "garmin_push_events_processed_at_id_idx" ON "garmin_push_events" USING btree ("processed_at","id");--> statement-breakpoint
CREATE INDEX "garmin_push_events_user_id_idx" ON "garmin_push_events" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "garmin_oauth_states_user_id_idx" ON "garmin_oauth_states" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "garmin_connections_user_id_idx" ON "garmin_connections" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "garmin_connections_garmin_user_id_idx" ON "garmin_connections" USING btree ("garmin_user_id");