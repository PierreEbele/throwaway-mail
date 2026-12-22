-- Full-text index of mail (sender, subject, text). Trigram tokens find any part of a word of 3 characters or more,
-- without regard to case or accents. Kept in step with messages by the triggers below, so routes never touch it.
CREATE TABLE `message_search_ids` (
	`id` integer PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL UNIQUE
);
--> statement-breakpoint
CREATE VIRTUAL TABLE `message_search` USING fts5(`subject`, `sender`, `body`, tokenize='trigram remove_diacritics 1');
--> statement-breakpoint
INSERT INTO `message_search_ids` (`message_id`) SELECT `id` FROM `messages`;
--> statement-breakpoint
INSERT INTO `message_search` (`rowid`, `subject`, `sender`, `body`)
SELECT i.`id`, coalesce(m.`subject`, ''), coalesce(m.`from_name`, '') || ' ' || coalesce(m.`from_addr`, ''), substr(coalesce(m.`text`, ''), 1, 100000)
FROM `message_search_ids` i JOIN `messages` m ON m.`id` = i.`message_id`;
--> statement-breakpoint
CREATE TRIGGER `message_search_insert` AFTER INSERT ON `messages` BEGIN
	INSERT INTO `message_search_ids` (`message_id`) VALUES (new.`id`);
	INSERT INTO `message_search` (`rowid`, `subject`, `sender`, `body`)
	VALUES (
		(SELECT `id` FROM `message_search_ids` WHERE `message_id` = new.`id`),
		coalesce(new.`subject`, ''),
		coalesce(new.`from_name`, '') || ' ' || coalesce(new.`from_addr`, ''),
		substr(coalesce(new.`text`, ''), 1, 100000)
	);
END;
--> statement-breakpoint
CREATE TRIGGER `message_search_delete` AFTER DELETE ON `messages` BEGIN
	DELETE FROM `message_search` WHERE `rowid` = (SELECT `id` FROM `message_search_ids` WHERE `message_id` = old.`id`);
	DELETE FROM `message_search_ids` WHERE `message_id` = old.`id`;
END;
