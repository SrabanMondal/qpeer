CREATE TABLE `rating_summary` (
	`business_id` text NOT NULL,
	`lane` text NOT NULL,
	`count` integer NOT NULL,
	`experience_sum` integer NOT NULL,
	`service_sum` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`business_id`, `lane`)
);
--> statement-breakpoint
CREATE TABLE `ratings` (
	`id` text PRIMARY KEY NOT NULL,
	`token_id` text NOT NULL,
	`queue_id` text NOT NULL,
	`business_id` text NOT NULL,
	`user_id` text NOT NULL,
	`lane` text NOT NULL,
	`experience` integer NOT NULL,
	`service` integer NOT NULL,
	`created_at` integer NOT NULL,
	`reply_text` text,
	`reply_at` integer,
	`reply_by` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ratings_token_id_uq` ON `ratings` (`token_id`);--> statement-breakpoint
CREATE INDEX `ratings_business_id_created_at_idx` ON `ratings` (`business_id`,`created_at`);