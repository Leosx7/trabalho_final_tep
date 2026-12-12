ALTER TABLE `engineering_projects` ADD `module` text DEFAULT 'projetos' NOT NULL CHECK (`module` IN ('projetos','engenharia'));--> statement-breakpoint
ALTER TABLE `engineering_projects` ADD `request_kind` text DEFAULT 'project' NOT NULL CHECK (`request_kind` IN ('project','engineering','measurement'));--> statement-breakpoint
ALTER TABLE `workspace_clients` ADD `terrain_description` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `workspace_clients` ADD `construction_progress` integer CHECK (`construction_progress` IS NULL OR (typeof(`construction_progress`)='integer' AND `construction_progress` BETWEEN 0 AND 100));--> statement-breakpoint
ALTER TABLE `workspace_clients` ADD `property_version` integer DEFAULT 1 NOT NULL CHECK (`property_version` > 0);