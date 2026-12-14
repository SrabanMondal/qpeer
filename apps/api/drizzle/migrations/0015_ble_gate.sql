CREATE TABLE `ble_bindings` (
	`beacon_id` text PRIMARY KEY NOT NULL,
	`token_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ble_bindings_token_idx` ON `ble_bindings` (`token_id`);--> statement-breakpoint
CREATE TABLE `ble_receivers` (
	`id` text PRIMARY KEY NOT NULL,
	`business_id` text NOT NULL,
	`queue_id` text NOT NULL,
	`label` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`revoked_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ble_receivers_token_hash_uq` ON `ble_receivers` (`token_hash`);--> statement-breakpoint
CREATE INDEX `ble_receivers_business_idx` ON `ble_receivers` (`business_id`);--> statement-breakpoint
ALTER TABLE `analytics_hourly` ADD `ble_arrived` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `analytics_hourly` ADD `ble_left` integer DEFAULT 0 NOT NULL;