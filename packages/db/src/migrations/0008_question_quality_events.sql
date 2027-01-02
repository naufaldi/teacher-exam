CREATE TABLE `question_quality_events` (
	`id` text PRIMARY KEY NOT NULL,
	`question_id` text NOT NULL,
	`kind` text NOT NULL,
	`model` text NOT NULL,
	`prompt_version` text NOT NULL,
	`subject` text,
	`grade` integer NOT NULL,
	`exam_type` text NOT NULL,
	`source_mode` text NOT NULL,
	`review_mode` text NOT NULL,
	`changed_fields` text,
	`change_size` integer,
	`key_changed` integer DEFAULT false NOT NULL,
	`findings` text,
	`direction` text,
	`created_at` integer DEFAULT (cast(strftime('%s','now') as integer) * 1000) NOT NULL,
	FOREIGN KEY (`question_id`) REFERENCES `questions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `question_quality_events_question_id_idx` ON `question_quality_events` (`question_id`);--> statement-breakpoint
CREATE INDEX `question_quality_events_created_at_idx` ON `question_quality_events` (`created_at`);