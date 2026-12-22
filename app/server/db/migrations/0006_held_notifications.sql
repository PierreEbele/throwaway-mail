CREATE TABLE `held_notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`target_id` text NOT NULL,
	`type` text NOT NULL,
	`site` text,
	`at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_id`) REFERENCES `notify_targets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `held_notifications_user_idx` ON `held_notifications` (`user_id`);--> statement-breakpoint
CREATE INDEX `held_notifications_target_idx` ON `held_notifications` (`target_id`);