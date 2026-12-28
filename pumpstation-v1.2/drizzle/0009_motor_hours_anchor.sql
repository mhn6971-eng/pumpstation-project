ALTER TABLE "motors" ADD COLUMN IF NOT EXISTS "hours_base" double precision NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "motors" ADD COLUMN IF NOT EXISTS "base_at" text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE "motors" ADD COLUMN IF NOT EXISTS "base_state" text NOT NULL DEFAULT 'off';
--> statement-breakpoint
UPDATE "motors" SET "hours_base" = "total_hours", "base_at" = "state_changed_at", "base_state" = "state";
