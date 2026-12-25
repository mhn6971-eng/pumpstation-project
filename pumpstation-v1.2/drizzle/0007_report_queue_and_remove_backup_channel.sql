ALTER TABLE "send_queue" ADD COLUMN IF NOT EXISTS "next_attempt_at" text NOT NULL DEFAULT '';
--> statement-breakpoint
UPDATE "channels" SET "token" = '', "chat_id" = '', "enabled" = false WHERE "key" = 'backup';
--> statement-breakpoint
UPDATE "send_queue" SET "status" = 'canceled', "last_error" = 'کانال جداگانهٔ بک‌آپ حذف شد', "next_attempt_at" = '' WHERE "channel_key" = 'backup' AND "status" = 'pending';
