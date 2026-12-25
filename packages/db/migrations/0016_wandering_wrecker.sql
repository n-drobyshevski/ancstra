DROP INDEX `search_attempts_person_idx`;--> statement-breakpoint
DROP INDEX `search_attempts_thread_idx`;--> statement-breakpoint
DROP INDEX `search_attempts_research_item_idx`;--> statement-breakpoint
CREATE INDEX `idx_search_attempts_person` ON `search_attempts` (`person_id`,`searched_at`);--> statement-breakpoint
CREATE INDEX `idx_search_attempts_thread` ON `search_attempts` (`thread_id`);--> statement-breakpoint
CREATE INDEX `idx_search_attempts_research_item` ON `search_attempts` (`research_item_id`);