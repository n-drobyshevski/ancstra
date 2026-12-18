CREATE TABLE `change_batch_items` (
	`batch_id` text NOT NULL,
	`table_name` text NOT NULL,
	`row_id` text NOT NULL,
	`action` text NOT NULL,
	`before_json` text,
	PRIMARY KEY(`batch_id`, `table_name`, `row_id`),
	FOREIGN KEY (`batch_id`) REFERENCES `change_batches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_change_items_row` ON `change_batch_items` (`table_name`,`row_id`);--> statement-breakpoint
CREATE TABLE `change_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`created_by` text NOT NULL,
	`token_id` text,
	`created_at` text NOT NULL,
	`undone_at` text,
	`summary` text DEFAULT '' NOT NULL,
	`undoes_batch_id` text
);
