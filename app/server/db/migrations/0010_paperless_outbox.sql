CREATE TABLE `paperless_outbox` (
	`message_id` text PRIMARY KEY NOT NULL,
	`raw` blob NOT NULL,
	`done` integer DEFAULT 0 NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	`last_error` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `paperless_outbox_due_idx` ON `paperless_outbox` (`next_attempt_at`);--> statement-breakpoint
ALTER TABLE `messages` ADD `paperless` text;--> statement-breakpoint
ALTER TABLE `messages` ADD `paperless_error` text;