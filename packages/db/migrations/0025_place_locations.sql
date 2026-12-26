CREATE TABLE `place_locations` (
	`place_key` text PRIMARY KEY NOT NULL,
	`place_text` text NOT NULL,
	`latitude` real NOT NULL,
	`longitude` real NOT NULL,
	`source` text NOT NULL,
	`matched_name` text,
	`external_id` text,
	`created_by` text NOT NULL,
	`updated_at` text NOT NULL
);
