CREATE TABLE "athlete_reading_state" (
	"user_id" integer PRIMARY KEY NOT NULL,
	"watermark" timestamp with time zone,
	"last_full_read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "athlete_events" ADD COLUMN "reading_source" text;--> statement-breakpoint
ALTER TABLE "athlete_metrics" ADD COLUMN "reading_source" text;--> statement-breakpoint
ALTER TABLE "athlete_thresholds" ADD COLUMN "reading_source" text;--> statement-breakpoint
ALTER TABLE "athlete_reading_state" ADD CONSTRAINT "athlete_reading_state_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;