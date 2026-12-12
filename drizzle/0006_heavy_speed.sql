CREATE TABLE `activity_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`action` text NOT NULL,
	`module` text NOT NULL,
	`description` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_activity_date` ON `activity_logs` (`created_at`,`id`);--> statement-breakpoint
CREATE TABLE `app_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lots` (
	`code` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`size_m2_cents` integer,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text NOT NULL,
	CONSTRAINT "valid_lot_size" CHECK("lots"."size_m2_cents" IS NULL OR "lots"."size_m2_cents" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_lots_name` ON `lots` (lower("name"));--> statement-breakpoint
CREATE INDEX `idx_lots_size` ON `lots` (`size_m2_cents`,`code`);--> statement-breakpoint
CREATE TABLE `password_reset_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`status` text DEFAULT 'pendente' NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_reset_requests_status` ON `password_reset_requests` (`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `password_resets` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	`claim_id` text,
	`issued_by` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_password_resets_user` ON `password_resets` (`username`,`expires_at`);--> statement-breakpoint
CREATE TABLE `team_credentials` (
	`username` text PRIMARY KEY NOT NULL,
	`password_hash` text,
	`initial_completed` integer DEFAULT 0 NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	`updated_at` text,
	`updated_by` text
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_reservations` (
	`id` text PRIMARY KEY NOT NULL,
	`lot_code` text NOT NULL,
	`owner_id` text NOT NULL,
	`client_name` text NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`house_id` integer,
	`desired_changes` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT "valid_lot" CHECK(length("__new_reservations"."lot_code") BETWEEN 1 AND 80),
	CONSTRAINT "valid_house" CHECK("__new_reservations"."house_id" IS NULL OR "__new_reservations"."house_id" BETWEEN 1 AND 7),
	CONSTRAINT "valid_client_name" CHECK(length("__new_reservations"."client_name") BETWEEN 2 AND 80)
);
--> statement-breakpoint
INSERT INTO `__new_reservations`("id", "lot_code", "owner_id", "client_name", "phone", "house_id", "desired_changes", "created_at") SELECT "id", "lot_code", "owner_id", "client_name", "phone", "house_id", "desired_changes", "created_at" FROM `reservations`;--> statement-breakpoint
DROP TABLE `reservations`;--> statement-breakpoint
ALTER TABLE `__new_reservations` RENAME TO `reservations`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_reservations_lot` ON `reservations` (`lot_code`);--> statement-breakpoint
CREATE INDEX `idx_reservations_owner` ON `reservations` (`owner_id`);--> statement-breakpoint
ALTER TABLE `workspace_requirements` ADD `updated_by` text;--> statement-breakpoint
CREATE TRIGGER valid_reservation_lot_insert BEFORE INSERT ON reservations WHEN NOT EXISTS(SELECT 1 FROM lots WHERE code=NEW.lot_code) BEGIN SELECT RAISE(ABORT,'Lote inexistente'); END;
--> statement-breakpoint
CREATE TRIGGER valid_reservation_lot_update BEFORE UPDATE OF lot_code ON reservations WHEN NOT EXISTS(SELECT 1 FROM lots WHERE code=NEW.lot_code) BEGIN SELECT RAISE(ABORT,'Lote inexistente'); END;
--> statement-breakpoint
CREATE TRIGGER prevent_reserved_lot_delete BEFORE DELETE ON lots WHEN EXISTS(SELECT 1 FROM reservations WHERE lot_code=OLD.code) BEGIN SELECT RAISE(ABORT,'Lote reservado'); END;
--> statement-breakpoint
CREATE TRIGGER audit_lot_edit AFTER UPDATE ON lots BEGIN INSERT INTO activity_logs VALUES(lower(hex(randomblob(16))),NEW.updated_by,'Edição','Lotes','Lote: '||OLD.name||' → '||NEW.name||'; tamanho: '||coalesce(OLD.size_m2_cents/100.0,'a informar')||' → '||coalesce(NEW.size_m2_cents/100.0,'a informar')||' m²',NEW.updated_at); END;
--> statement-breakpoint
CREATE TRIGGER audit_file_edit AFTER UPDATE ON workspace_files WHEN NEW.updated_at IS NOT OLD.updated_at BEGIN INSERT INTO activity_logs VALUES(lower(hex(randomblob(16))),coalesce(NEW.updated_by,'sistema'),'Edição',CASE NEW.section WHEN 'clientes' THEN 'Clientes / Documentos' WHEN 'projetos' THEN 'Projetos' ELSE 'Documentos' END,'Documento corrigido: '||NEW.title,NEW.updated_at); END;
--> statement-breakpoint
CREATE TRIGGER audit_file_delete AFTER UPDATE ON workspace_files WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL BEGIN INSERT INTO activity_logs VALUES(lower(hex(randomblob(16))),coalesce(NEW.deleted_by,'sistema'),'Exclusão','Documentos','Documento excluído: '||NEW.title,NEW.deleted_at); END;
--> statement-breakpoint
CREATE TRIGGER audit_client_delete AFTER UPDATE ON workspace_clients WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL BEGIN INSERT INTO activity_logs VALUES(lower(hex(randomblob(16))),coalesce(NEW.deleted_by,'sistema'),'Exclusão','Clientes','Cliente excluído: '||NEW.name,NEW.deleted_at); END;
--> statement-breakpoint
CREATE TRIGGER audit_required_document AFTER UPDATE ON workspace_requirements BEGIN INSERT INTO activity_logs VALUES(lower(hex(randomblob(16))),coalesce(NEW.updated_by,'sistema'),'Edição','Documentos necessários','Situação atualizada: '||NEW.title,strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
--> statement-breakpoint
CREATE TRIGGER audit_installment_event AFTER INSERT ON workspace_payment_events BEGIN INSERT INTO activity_logs VALUES(lower(hex(randomblob(16))),NEW.actor,'Edição','Parcelas',CASE NEW.action WHEN 'baixa' THEN 'Baixa registrada' ELSE 'Estorno registrado' END,NEW.created_at); END;
--> statement-breakpoint
CREATE TRIGGER audit_password_change AFTER UPDATE OF password_hash ON team_credentials WHEN NEW.password_hash IS NOT OLD.password_hash BEGIN INSERT INTO activity_logs VALUES(lower(hex(randomblob(16))),coalesce(NEW.updated_by,NEW.username),'Edição','Acessos','Senha definida ou redefinida para '||NEW.username,NEW.updated_at); END;
--> statement-breakpoint
CREATE TRIGGER audit_reset_issue AFTER INSERT ON password_resets BEGIN INSERT INTO activity_logs VALUES(lower(hex(randomblob(16))),NEW.issued_by,'Edição','Acessos','Código temporário de recuperação gerado para '||NEW.username,NEW.created_at); END;
