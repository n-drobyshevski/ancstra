CREATE TABLE `research_link_pins` (
	`user_id` text NOT NULL,
	`link_key` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `link_key`)
);
--> statement-breakpoint
CREATE TABLE `research_links` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`url_template` text NOT NULL,
	`region` text DEFAULT 'web' NOT NULL,
	`category` text DEFAULT 'web' NOT NULL,
	`notes` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
