CREATE TABLE `rate_limits` (
	`key` text PRIMARY KEY NOT NULL,
	`window_start` integer NOT NULL,
	`attempts` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `reservations` (
	`id` text PRIMARY KEY NOT NULL,
	`lot_code` text NOT NULL,
	`owner_id` text NOT NULL,
	`client_name` text NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`house_id` integer,
	`created_at` text NOT NULL,
	CONSTRAINT "valid_lot" CHECK("reservations"."lot_code" IN ('D.02','G22','J2','P31','T22','T23','X34')),
	CONSTRAINT "valid_house" CHECK("reservations"."house_id" IS NULL OR "reservations"."house_id" BETWEEN 1 AND 7),
	CONSTRAINT "valid_client_name" CHECK(length("reservations"."client_name") BETWEEN 2 AND 80)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_reservations_lot` ON `reservations` (`lot_code`);--> statement-breakpoint
CREATE INDEX `idx_reservations_owner` ON `reservations` (`owner_id`);