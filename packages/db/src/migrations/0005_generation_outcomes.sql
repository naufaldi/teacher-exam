CREATE TABLE `generation_outcomes` (
	`id` text PRIMARY KEY NOT NULL,
	`mode` text NOT NULL,
	`status` text NOT NULL,
	`failure_stage` text,
	`source_mode` text,
	`subject` text,
	`grade` integer,
	`exam_type` text,
	`review_mode` text,
	`questions_target` integer NOT NULL,
	`questions_count` integer,
	`retry_count` integer DEFAULT 0 NOT NULL,
	`duration_ms` integer,
	`queue_wait_ms` integer,
	`started_at` integer,
	`finished_at` integer,
	`created_at` integer DEFAULT (cast(strftime('%s','now') as integer) * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `generation_outcomes_created_at_idx` ON `generation_outcomes` (`created_at`);