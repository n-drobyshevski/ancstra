CREATE TABLE `media` (
	`id` text PRIMARY KEY NOT NULL,
	`file_name` text NOT NULL,
	`mime_type` text NOT NULL,
	`file_size` integer NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`caption` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `media_files` (
	`media_id` text PRIMARY KEY NOT NULL,
	`thumb` blob NOT NULL,
	`full` blob NOT NULL,
	FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `media_persons` (
	`media_id` text NOT NULL,
	`person_id` text NOT NULL,
	`is_portrait` integer DEFAULT false NOT NULL,
	PRIMARY KEY(`media_id`, `person_id`),
	FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `persons`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_media_persons_person` ON `media_persons` (`person_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_media_persons_portrait` ON `media_persons` (`person_id`) WHERE is_portrait = 1;