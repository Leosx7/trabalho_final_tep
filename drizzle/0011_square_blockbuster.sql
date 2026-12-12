CREATE TABLE `process_action_responses` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`action_version` integer NOT NULL,
	`name` text NOT NULL,
	`content_type` text NOT NULL,
	`status` text NOT NULL,
	`review_note` text DEFAULT '' NOT NULL,
	`submitted_at` text NOT NULL,
	`reviewed_at` text,
	`reviewed_by` text,
	FOREIGN KEY (`client_id`) REFERENCES `workspace_clients`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "valid_process_action_response_status" CHECK("process_action_responses"."status" IN ('em_analise','aceito','corrigir'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_process_action_response_version` ON `process_action_responses` (`client_id`,`action_version`);--> statement-breakpoint
ALTER TABLE `workspace_clients` ADD `process_client_action_attachment` integer DEFAULT 0 NOT NULL;