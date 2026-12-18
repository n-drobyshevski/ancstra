CREATE TABLE `thread_candidates` (
	`id` text PRIMARY KEY NOT NULL,
	`thread_id` text NOT NULL,
	`factsheet_id` text NOT NULL,
	`role` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`reason` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`thread_id`) REFERENCES `research_threads`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`factsheet_id`) REFERENCES `factsheets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_thread_candidates_thread` ON `thread_candidates` (`thread_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_thread_candidates` ON `thread_candidates` (`thread_id`,`factsheet_id`,`role`);--> statement-breakpoint
ALTER TABLE `research_facts` ADD `quote` text;--> statement-breakpoint
ALTER TABLE `research_items` ADD `source_kind` text;--> statement-breakpoint
ALTER TABLE `research_items` ADD `derived_from_item_id` text;