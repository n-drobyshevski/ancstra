CREATE TABLE `mcp_idempotency` (
	`user_id` text NOT NULL,
	`tool` text NOT NULL,
	`key` text NOT NULL,
	`request_hash` text NOT NULL,
	`response_json` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `tool`, `key`)
);
