CREATE TABLE `crowd_counters` (
	`id` text PRIMARY KEY NOT NULL,
	`business_id` text NOT NULL,
	`label` text NOT NULL,
	`token_hash` text NOT NULL,
	`quiet_max` integer NOT NULL,
	`busy_max` integer NOT NULL,
	`created_at` integer NOT NULL,
	`revoked_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `crowd_counters_token_hash_uq` ON `crowd_counters` (`token_hash`);--> statement-breakpoint
CREATE INDEX `crowd_counters_business_idx` ON `crowd_counters` (`business_id`);--> statement-breakpoint
CREATE TABLE `crowd_readings` (
	`business_id` text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`level` text NOT NULL,
	`counter_id` text NOT NULL,
	`updated_at` integer NOT NULL
);
