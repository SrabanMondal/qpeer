CREATE TABLE `business_changes` (
	`id` text PRIMARY KEY NOT NULL,
	`business_id` text NOT NULL,
	`field` text NOT NULL,
	`old_value` text,
	`new_value` text,
	`changed_at` integer NOT NULL,
	`changed_by` text NOT NULL,
	`reviewed_at` integer,
	`reviewed_by` text
);
--> statement-breakpoint
CREATE INDEX `business_changes_business_reviewed_idx` ON `business_changes` (`business_id`,`reviewed_at`);--> statement-breakpoint
CREATE INDEX `business_changes_reviewed_changed_idx` ON `business_changes` (`reviewed_at`,`changed_at`);