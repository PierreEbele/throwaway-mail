ALTER TABLE `agenda_items` ADD `reminded_at` integer;--> statement-breakpoint
ALTER TABLE `users` ADD `deadline_reminder_days` integer DEFAULT 3 NOT NULL;--> statement-breakpoint
-- Channels made before this event existed get it; webhooks keep the exact list their owner chose.
UPDATE `notify_targets` SET `events_json` = json_insert(`events_json`, '$[#]', 'deadline.soon') WHERE `kind` != 'webhook';
