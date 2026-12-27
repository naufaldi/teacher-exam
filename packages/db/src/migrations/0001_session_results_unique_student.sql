DROP INDEX `session_results_session_student_id_idx`;--> statement-breakpoint
CREATE UNIQUE INDEX `session_results_session_student_id_unique` ON `session_results` (`session_student_id`);