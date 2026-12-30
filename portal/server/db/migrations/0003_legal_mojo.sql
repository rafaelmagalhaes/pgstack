CREATE TABLE `portal_backups` (
	`id` text PRIMARY KEY NOT NULL,
	`file` text NOT NULL,
	`error` text,
	`offsite` integer NOT NULL,
	`created_at` integer NOT NULL
);
