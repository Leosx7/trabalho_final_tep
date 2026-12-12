CREATE TABLE `engineering_projects` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`title` text NOT NULL,
	`briefing` text DEFAULT '' NOT NULL,
	`due_date` text,
	`status` text DEFAULT 'solicitado' NOT NULL,
	`project_type` text DEFAULT 'Arquitetônico' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`responsible` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `workspace_clients`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_projects_responsible` ON `engineering_projects` (`responsible`,`client_id`);--> statement-breakpoint
CREATE TABLE `faturas` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`description` text NOT NULL,
	`valor` integer NOT NULL,
	`vencimento` text NOT NULL,
	`status` text DEFAULT 'rascunho' NOT NULL,
	`link_boleto` text,
	`codigo_pix` text,
	`gateway_id` text,
	`gateway_state` text,
	`payment_url` text,
	`lock_until` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`created_by` text NOT NULL,
	`paid_at` text,
	FOREIGN KEY (`client_id`) REFERENCES `workspace_clients`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "valid_invoice_value" CHECK("faturas"."valor">0)
);
--> statement-breakpoint
CREATE INDEX `idx_faturas_due` ON `faturas` (`status`,`vencimento`);--> statement-breakpoint
CREATE INDEX `idx_faturas_client` ON `faturas` (`client_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_faturas_gateway` ON `faturas` (`gateway_id`);--> statement-breakpoint
CREATE TABLE `notification_outbox` (
	`id` text PRIMARY KEY NOT NULL,
	`event_key` text NOT NULL,
	`channel` text NOT NULL,
	`client_id` text,
	`project_id` text,
	`invoice_id` text,
	`recipient_user` text,
	`destination` text NOT NULL,
	`message` text NOT NULL,
	`status` text DEFAULT 'pendente' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt` integer DEFAULT 0 NOT NULL,
	`lease_token` text,
	`expires_on` text,
	`last_error` text,
	`created_at` text NOT NULL,
	`sent_at` text,
	FOREIGN KEY (`client_id`) REFERENCES `workspace_clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `engineering_projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`invoice_id`) REFERENCES `faturas`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_notification_event` ON `notification_outbox` (`event_key`,`channel`,`destination`);--> statement-breakpoint
CREATE INDEX `idx_notification_pending` ON `notification_outbox` (`status`,`next_attempt`);--> statement-breakpoint
CREATE TABLE `team_profiles` (
	`username` text PRIMARY KEY NOT NULL,
	`role` text DEFAULT 'equipe' NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`phone` text DEFAULT '' NOT NULL
);
--> statement-breakpoint
ALTER TABLE `workspace_clients` ADD `email` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `workspace_clients` ADD `phone` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `workspace_clients` ADD `gateway_customer_id` text;--> statement-breakpoint
ALTER TABLE `workspace_clients` ADD `designer_username` text;--> statement-breakpoint
ALTER TABLE `workspace_files` ADD `project_id` text REFERENCES engineering_projects(id);