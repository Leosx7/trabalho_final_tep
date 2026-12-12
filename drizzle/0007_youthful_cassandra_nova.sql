CREATE TABLE `process_accounts` (
	`client_id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`password_hash` text NOT NULL,
	`initial_completed` integer DEFAULT 0 NOT NULL,
	`disabled` integer DEFAULT 0 NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `workspace_clients`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_process_account_username` ON `process_accounts` (`username`);--> statement-breakpoint
CREATE TABLE `process_stages` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`position` integer NOT NULL,
	`archived` integer DEFAULT 0 NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_process_stage_order` ON `process_stages` (`archived`,`position`);--> statement-breakpoint
CREATE TABLE `process_states` (
	`client_id` text NOT NULL,
	`stage_id` text NOT NULL,
	`status` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`last_update_id` text NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `workspace_clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`stage_id`) REFERENCES `process_stages`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_process_state` ON `process_states` (`client_id`,`stage_id`);--> statement-breakpoint
CREATE TABLE `process_updates` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`stage_id` text,
	`stage_title` text,
	`status` text,
	`message` text NOT NULL,
	`created_at` text NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `workspace_clients`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_process_updates_client` ON `process_updates` (`client_id`,`created_at`);--> statement-breakpoint
CREATE TRIGGER audit_process_stage_edit AFTER UPDATE ON process_stages BEGIN
 INSERT INTO activity_logs (id,username,action,module,description,created_at) VALUES (lower(hex(randomblob(16))),NEW.updated_by,'Edição','Processos','Etapa atualizada: ' || NEW.title || CASE WHEN NEW.archived=1 THEN ' (arquivada)' ELSE '' END,NEW.updated_at);
END;
--> statement-breakpoint
CREATE TRIGGER audit_process_account_insert AFTER INSERT ON process_accounts BEGIN
 INSERT INTO activity_logs (id,username,action,module,description,created_at) VALUES (lower(hex(randomblob(16))),NEW.updated_by,'Edição','Processos','Acesso do cliente criado: ' || NEW.client_id,NEW.updated_at);
END;
--> statement-breakpoint
CREATE TRIGGER audit_process_account_edit AFTER UPDATE ON process_accounts BEGIN
 INSERT INTO activity_logs (id,username,action,module,description,created_at) VALUES (lower(hex(randomblob(16))),NEW.updated_by,'Edição','Processos','Acesso do cliente atualizado: ' || NEW.client_id,NEW.updated_at);
END;
--> statement-breakpoint
CREATE TRIGGER audit_process_publication AFTER INSERT ON process_updates BEGIN
 INSERT INTO activity_logs (id,username,action,module,description,created_at) VALUES (lower(hex(randomblob(16))),NEW.created_by,'Edição','Processos','Atualização publicada para o cliente: ' || NEW.client_id,NEW.created_at);
END;
