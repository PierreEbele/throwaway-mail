CREATE TABLE `share_visits` (
	`id` text PRIMARY KEY NOT NULL,
	`share_id` text NOT NULL,
	`at` integer NOT NULL,
	`outcome` text NOT NULL,
	`ip` text,
	`user_agent` text,
	FOREIGN KEY (`share_id`) REFERENCES `shares`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `share_visits_share_at_idx` ON `share_visits` (`share_id`,`at`);--> statement-breakpoint
ALTER TABLE `shares` ADD `codes_only` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `shares` ADD `single_use_since` integer;--> statement-breakpoint
ALTER TABLE `shares` ADD `used_at` integer;