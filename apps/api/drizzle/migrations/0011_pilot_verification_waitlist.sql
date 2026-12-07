CREATE TABLE `rate_limits` (
	`key` text PRIMARY KEY NOT NULL,
	`window_start` integer NOT NULL,
	`count` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `rate_limits_expires_at_idx` ON `rate_limits` (`expires_at`);--> statement-breakpoint
CREATE TABLE `waitlist` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`is_business` integer NOT NULL,
	`business_name` text,
	`business_type` text,
	`city` text,
	`whatsapp` text,
	`source` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `waitlist_email_unique` ON `waitlist` (`email`);--> statement-breakpoint
CREATE INDEX `waitlist_created_at_idx` ON `waitlist` (`created_at`);--> statement-breakpoint
ALTER TABLE `businesses` ADD `verification` text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE `businesses` ADD `verification_note` text;--> statement-breakpoint
ALTER TABLE `businesses` ADD `verified_at` integer;--> statement-breakpoint
ALTER TABLE `businesses` ADD `verified_by` text;--> statement-breakpoint
CREATE INDEX `businesses_verification_created_at_idx` ON `businesses` (`verification`,`created_at`);--> statement-breakpoint
-- Pilot (owner 2026-12-07): every business that exists now (dev/demo data)
-- is approved, so it keeps showing on the map; production starts empty and
-- every new business waits for the admin page.
UPDATE `businesses`
SET `verification` = 'verified',
    `verified_at` = CAST(strftime('%s', 'now') AS INTEGER) * 1000,
    `verified_by` = 'migration-0011';