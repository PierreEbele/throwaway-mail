CREATE TABLE `share_subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`share_id` text NOT NULL,
	`endpoint` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`mode` text DEFAULT 'all' NOT NULL,
	`address_ids_json` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`share_id`) REFERENCES `shares`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `share_subscriptions_endpoint_uq` ON `share_subscriptions` (`share_id`,`endpoint`);--> statement-breakpoint
ALTER TABLE `addresses` ADD `notify_json` text;--> statement-breakpoint
ALTER TABLE `categories` ADD `notify_json` text;--> statement-breakpoint
ALTER TABLE `notify_targets` ADD `title_template` text;--> statement-breakpoint
ALTER TABLE `notify_targets` ADD `body_template` text;--> statement-breakpoint
ALTER TABLE `notify_targets` ADD `options_json` text;--> statement-breakpoint
ALTER TABLE `notify_targets` ADD `scope_json` text;--> statement-breakpoint
ALTER TABLE `notify_targets` ADD `codes_only` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `notify_targets` ADD `group_seconds` integer DEFAULT 120 NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `quiet_hours_json` text;