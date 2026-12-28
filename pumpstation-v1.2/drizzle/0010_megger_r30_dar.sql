ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_u30" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_v30" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_w30" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_u30" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_v30" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_w30" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_u30_unit" text NOT NULL DEFAULT 'MΩ';
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_u60_unit" text NOT NULL DEFAULT 'MΩ';
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_v30_unit" text NOT NULL DEFAULT 'MΩ';
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_v60_unit" text NOT NULL DEFAULT 'MΩ';
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_w30_unit" text NOT NULL DEFAULT 'MΩ';
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_w60_unit" text NOT NULL DEFAULT 'MΩ';
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_u30_unit" text NOT NULL DEFAULT 'MΩ';
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_u60_unit" text NOT NULL DEFAULT 'MΩ';
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_v30_unit" text NOT NULL DEFAULT 'MΩ';
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_v60_unit" text NOT NULL DEFAULT 'MΩ';
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_w30_unit" text NOT NULL DEFAULT 'MΩ';
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_w60_unit" text NOT NULL DEFAULT 'MΩ';
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_u_dar" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_v_dar" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_w_dar" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_u_dar" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_v_dar" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_w_dar" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_u_cap_nf" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_v_cap_nf" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "stator_w_cap_nf" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_u_cap_nf" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_v_cap_nf" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "rotor_w_cap_nf" double precision;
--> statement-breakpoint
ALTER TABLE "megger_tests" ADD COLUMN IF NOT EXISTS "humidity" double precision;
--> statement-breakpoint
UPDATE "megger_tests" SET "stator_u60_unit" = "unit", "stator_v60_unit" = "unit", "stator_w60_unit" = "unit", "rotor_u60_unit" = "unit", "rotor_v60_unit" = "unit", "rotor_w60_unit" = "unit";
