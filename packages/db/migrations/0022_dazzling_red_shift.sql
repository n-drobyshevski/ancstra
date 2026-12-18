CREATE TABLE `tree_group_members` (
	`group_id` text NOT NULL,
	`person_id` text NOT NULL,
	`mode` text DEFAULT 'include' NOT NULL,
	PRIMARY KEY(`group_id`, `person_id`),
	FOREIGN KEY (`group_id`) REFERENCES `tree_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `persons`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_tree_group_members_person` ON `tree_group_members` (`person_id`);--> statement-breakpoint
CREATE TABLE `tree_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`color` text DEFAULT 'sky' NOT NULL,
	`kind` text DEFAULT 'manual' NOT NULL,
	`place_query` text,
	`visible` integer DEFAULT true NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
