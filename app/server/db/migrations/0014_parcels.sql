CREATE TABLE `parcels` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`address_id` text NOT NULL,
	`message_id` text,
	`carrier` text NOT NULL,
	`number` text NOT NULL,
	`first_at` integer NOT NULL,
	`last_at` integer NOT NULL,
	`delivered_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`address_id`) REFERENCES `addresses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `parcels_user_number_uq` ON `parcels` (`user_id`,`number`);--> statement-breakpoint
CREATE INDEX `parcels_message_idx` ON `parcels` (`message_id`);