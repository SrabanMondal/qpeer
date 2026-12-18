CREATE TABLE `crowd_hourly` (
	`business_id` text NOT NULL,
	`hour_start` integer NOT NULL,
	`samples` integer DEFAULT 0 NOT NULL,
	`sum_count` integer DEFAULT 0 NOT NULL,
	`peak_count` integer DEFAULT 0 NOT NULL,
	`sum_wait_min` real DEFAULT 0 NOT NULL,
	`peak_wait_min` real DEFAULT 0 NOT NULL,
	`open_samples` integer DEFAULT 0 NOT NULL,
	`open_sum_count` integer DEFAULT 0 NOT NULL,
	`open_sum_waiting` integer DEFAULT 0 NOT NULL,
	`last_sample_at` integer NOT NULL,
	PRIMARY KEY(`business_id`, `hour_start`)
);
--> statement-breakpoint
ALTER TABLE `analytics_hourly` ADD `open_ms` integer;