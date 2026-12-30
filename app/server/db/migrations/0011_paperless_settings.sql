CREATE TABLE `paperless_accounts` (
	`user_id` text PRIMARY KEY NOT NULL,
	`token_enc` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `paperless_addresses` (
	`address_id` text PRIMARY KEY NOT NULL,
	`tags_json` text NOT NULL,
	`content` text NOT NULL,
	FOREIGN KEY (`address_id`) REFERENCES `addresses`(`id`) ON UPDATE no action ON DELETE cascade
);
