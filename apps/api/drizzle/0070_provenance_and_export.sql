CREATE TABLE "llm_cost_daily" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"day" text NOT NULL,
	"model" text NOT NULL,
	"kind" text NOT NULL,
	"cost_usd" double precision DEFAULT 0 NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "llm_cost_daily_day_check" CHECK (length("llm_cost_daily"."day") = 10),
	CONSTRAINT "llm_cost_daily_calls_check" CHECK ("llm_cost_daily"."calls" >= 0),
	CONSTRAINT "llm_cost_daily_kind_check" CHECK ("llm_cost_daily"."kind" in ('coach_plan', 'season_plan', 'initial_block', 'plan_update', 'daily_update', 'target_day_update', 'weekly_update', 'season_refresh', 'block_update', 'activity_analysis', 'program_analysis', 'athlete_metrics', 'athlete_events', 'athlete_reading', 'coach_reply', 'coaching_question', 'period_review', 'manual_tss', 'food_analysis', 'other'))
);
--> statement-breakpoint
ALTER TABLE "activities" DROP CONSTRAINT "activities_source_check";--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "device_model" text;--> statement-breakpoint
ALTER TABLE "activity_analyses" ADD COLUMN "sources" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "coach_plans" ADD COLUMN "sources" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "coach_questions" ADD COLUMN "sources" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "coach_replies" ADD COLUMN "sources" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "manual_activities" ADD COLUMN "source" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "period_reviews" ADD COLUMN "sources" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "llm_cost_daily" ADD CONSTRAINT "llm_cost_daily_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "llm_cost_daily_user_day_model_kind_idx" ON "llm_cost_daily" USING btree ("user_id","day","model","kind");--> statement-breakpoint
CREATE INDEX "llm_cost_daily_user_day_idx" ON "llm_cost_daily" USING btree ("user_id","day");--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_source_check" CHECK ("activities"."source" in ('garmin', 'upload', 'manual'));