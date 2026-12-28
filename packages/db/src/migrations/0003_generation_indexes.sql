CREATE INDEX `document_chunks_doc_id_source_idx` ON `document_chunks` (`doc_id`,`source`);--> statement-breakpoint
CREATE INDEX `generation_jobs_status_created_at_idx` ON `generation_jobs` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `generation_jobs_exam_id_idx` ON `generation_jobs` (`exam_id`);--> statement-breakpoint
CREATE INDEX `questions_exam_id_number_idx` ON `questions` (`exam_id`,`number`);