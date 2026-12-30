CREATE TABLE `breaches` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`address_id` text NOT NULL,
	`name` text NOT NULL,
	`title` text NOT NULL,
	`breach_date` text NOT NULL,
	`data_json` text NOT NULL,
	`confirmed` integer NOT NULL,
	`found_at` integer NOT NULL,
	`dismissed_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`address_id`) REFERENCES `addresses`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `breaches_uq` ON `breaches` (`address_id`,`name`);--> statement-breakpoint
CREATE INDEX `breaches_user_idx` ON `breaches` (`user_id`);--> statement-breakpoint
-- Channels made before this event existed get it; webhooks keep the exact list their owner chose.
UPDATE `notify_targets` SET `events_json` = json_insert(`events_json`, '$[#]', 'breach.found') WHERE `kind` != 'webhook';
