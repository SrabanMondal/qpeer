ALTER TABLE `crowd_counters` ADD `group_size` real DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `crowd_counters` ADD `service_points` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `crowd_readings` ADD `crowd_wait_min` real DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Readings are live data (a counter posts every few seconds); old rows have no crowd wait yet.
DELETE FROM `crowd_readings`;--> statement-breakpoint
ALTER TABLE `crowd_counters` DROP COLUMN `quiet_max`;--> statement-breakpoint
ALTER TABLE `crowd_counters` DROP COLUMN `busy_max`;--> statement-breakpoint
ALTER TABLE `crowd_readings` DROP COLUMN `level`;
