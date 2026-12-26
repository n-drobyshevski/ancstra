CREATE TABLE `map_areas` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`color` text NOT NULL,
	`corners` text NOT NULL,
	`place_key` text,
	`created_by` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_map_areas_place` ON `map_areas` (`place_key`);