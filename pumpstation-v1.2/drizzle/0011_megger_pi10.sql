ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_u10" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_v10" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_w10" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_u10" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_v10" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_w10" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_u10_unit" text NOT NULL DEFAULT 'MΩ';
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_v10_unit" text NOT NULL DEFAULT 'MΩ';
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_w10_unit" text NOT NULL DEFAULT 'MΩ';
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_u10_unit" text NOT NULL DEFAULT 'MΩ';
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_v10_unit" text NOT NULL DEFAULT 'MΩ';
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_w10_unit" text NOT NULL DEFAULT 'MΩ';
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "pi_rotor_v" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "pi_rotor_w" double precision;
