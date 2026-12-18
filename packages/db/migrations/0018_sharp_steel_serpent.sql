ALTER TABLE `research_items` ADD `excerpt_hash` text;--> statement-breakpoint
ALTER TABLE `research_items` ADD `locator` text;--> statement-breakpoint
CREATE INDEX `idx_research_items_url` ON `research_items` (`url`);