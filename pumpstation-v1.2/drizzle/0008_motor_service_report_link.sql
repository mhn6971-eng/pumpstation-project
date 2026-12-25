ALTER TABLE "motor_services" ADD COLUMN IF NOT EXISTS "report_id" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE "motor_services" AS service SET "report_id" = report.id FROM "reports" AS report WHERE service."report_id" = 0 AND report."kind" = 'motor_service' AND report."payload"->>'serviceId' = service."id"::text;
--> statement-breakpoint
UPDATE "motor_services" AS service SET "report_id" = report.id FROM "reports" AS report WHERE service."report_id" = 0 AND report."kind" = 'motor_overhaul' AND report."payload"->>'overhaulId' = service."id"::text;
