CREATE TABLE `agenda_items` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`address_id` text NOT NULL,
	`message_id` text,
	`kind` text NOT NULL,
	`uid` text NOT NULL,
	`sender` text,
	`title` text NOT NULL,
	`location` text,
	`starts_at` integer NOT NULL,
	`ends_at` integer,
	`day` text,
	`tz` text,
	`rrule` text,
	`sequence` integer DEFAULT 0 NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`address_id`) REFERENCES `addresses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agenda_items_uq` ON `agenda_items` (`address_id`,`kind`,`uid`);--> statement-breakpoint
CREATE INDEX `agenda_items_user_idx` ON `agenda_items` (`user_id`,`starts_at`);--> statement-breakpoint
CREATE INDEX `agenda_items_message_idx` ON `agenda_items` (`message_id`);--> statement-breakpoint
ALTER TABLE `users` ADD `calendar_token` text;--> statement-breakpoint
CREATE UNIQUE INDEX `users_calendar_token_unique` ON `users` (`calendar_token`);