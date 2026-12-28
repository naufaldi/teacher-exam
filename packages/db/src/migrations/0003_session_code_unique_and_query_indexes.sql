CREATE UNIQUE INDEX `exam_sessions_session_code_unique` ON `exam_sessions` (`session_code`);--> statement-breakpoint
DROP INDEX `exam_sessions_session_code_idx`;--> statement-breakpoint
CREATE INDEX `admin_audit_log_actor_user_id_idx` ON `admin_audit_log` (`actor_user_id`);--> statement-breakpoint
CREATE INDEX `exams_user_id_created_at_idx` ON `exams` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `exams_is_public_banked_at_idx` ON `exams` (`is_public`,`banked_at`);--> statement-breakpoint
CREATE INDEX `exams_pdf_upload_id_idx` ON `exams` (`pdf_upload_id`);--> statement-breakpoint
CREATE INDEX `ingest_jobs_status_created_at_idx` ON `ingest_jobs` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `ingest_jobs_pdf_upload_id_idx` ON `ingest_jobs` (`pdf_upload_id`);--> statement-breakpoint
CREATE INDEX `pdf_uploads_user_id_idx` ON `pdf_uploads` (`user_id`);--> statement-breakpoint
CREATE INDEX `session_students_student_id_idx` ON `session_students` (`student_id`);