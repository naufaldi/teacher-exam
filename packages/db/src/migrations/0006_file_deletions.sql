CREATE TABLE `file_deletions` (
	`storage_key` text PRIMARY KEY NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(strftime('%s','now') as integer) * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `file_deletions_next_attempt_at_idx` ON `file_deletions` (`next_attempt_at`);