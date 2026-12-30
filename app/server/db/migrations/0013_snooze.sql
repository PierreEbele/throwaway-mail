ALTER TABLE `messages` ADD `snoozed_until` integer;--> statement-breakpoint
ALTER TABLE `messages` ADD `reminded_at` integer;--> statement-breakpoint
CREATE INDEX `messages_snoozed_idx` ON `messages` (`snoozed_until`);--> statement-breakpoint
-- Channels made before this event existed get it; webhooks keep the exact list their owner chose.
UPDATE `notify_targets` SET `events_json` = json_insert(`events_json`, '$[#]', 'message.reminder') WHERE `kind` != 'webhook';
