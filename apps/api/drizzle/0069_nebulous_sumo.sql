ALTER TABLE "activity_deletions" DROP CONSTRAINT "activity_deletions_source_check";--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "source" text DEFAULT 'garmin' NOT NULL;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_source_check" CHECK ("activities"."source" in ('garmin', 'upload'));--> statement-breakpoint
ALTER TABLE "activity_deletions" ADD CONSTRAINT "activity_deletions_source_check" CHECK ("activity_deletions"."source" in ('garmin', 'manual', 'upload'));