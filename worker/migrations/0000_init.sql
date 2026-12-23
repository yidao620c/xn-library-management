CREATE TABLE `acquisition_requests` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`title` text(200) NOT NULL,
	`author` text(100) DEFAULT '' NOT NULL,
	`isbn` text(20) DEFAULT '' NOT NULL,
	`publisher` text(100) DEFAULT '' NOT NULL,
	`reason` text NOT NULL,
	`status` text(20) DEFAULT 'pending' NOT NULL,
	`admin_note` text DEFAULT '' NOT NULL,
	`book_id` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`handled_at` text,
	`handled_by` integer
);
--> statement-breakpoint
CREATE INDEX `acquisition_requests_user_id_idx` ON `acquisition_requests` (`user_id`);--> statement-breakpoint
CREATE INDEX `acquisition_requests_title_idx` ON `acquisition_requests` (`title`);--> statement-breakpoint
CREATE INDEX `acquisition_requests_status_idx` ON `acquisition_requests` (`status`);--> statement-breakpoint
CREATE TABLE `books` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`title` text(200) NOT NULL,
	`author` text(100) DEFAULT '' NOT NULL,
	`isbn` text(20) NOT NULL,
	`publisher` text(100) DEFAULT '' NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`category_id` integer,
	`cover` text(255),
	`location` text(100) DEFAULT '主馆' NOT NULL,
	`call_number` text(50) DEFAULT '' NOT NULL,
	`tags` text(255) DEFAULT '' NOT NULL,
	`total_copies` integer DEFAULT 1 NOT NULL,
	`available_copies` integer DEFAULT 1 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `books_title_idx` ON `books` (`title`);--> statement-breakpoint
CREATE UNIQUE INDEX `books_isbn_idx` ON `books` (`isbn`);--> statement-breakpoint
CREATE INDEX `books_category_id_idx` ON `books` (`category_id`);--> statement-breakpoint
CREATE TABLE `borrows` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`book_id` integer NOT NULL,
	`status` text(20) DEFAULT 'borrowed' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`due_date` text NOT NULL,
	`returned_at` text,
	`reminded_at` text,
	`renew_count` integer DEFAULT 0 NOT NULL,
	`fine_cents` integer DEFAULT 0 NOT NULL,
	`fine_settled_at` text
);
--> statement-breakpoint
CREATE INDEX `borrows_user_id_idx` ON `borrows` (`user_id`);--> statement-breakpoint
CREATE INDEX `borrows_book_id_idx` ON `borrows` (`book_id`);--> statement-breakpoint
CREATE INDEX `borrows_status_idx` ON `borrows` (`status`);--> statement-breakpoint
CREATE TABLE `categories` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text(50) NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `message_reads` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`message_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `message_reads_message_id_idx` ON `message_reads` (`message_id`);--> statement-breakpoint
CREATE INDEX `message_reads_user_id_idx` ON `message_reads` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_message_user` ON `message_reads` (`message_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`title` text(200) NOT NULL,
	`content` text NOT NULL,
	`target_user_id` integer,
	`created_by` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `reservations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`book_id` integer NOT NULL,
	`status` text(20) DEFAULT 'waiting' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`ready_at` text,
	`expires_at` text,
	`finished_at` text
);
--> statement-breakpoint
CREATE INDEX `reservations_user_id_idx` ON `reservations` (`user_id`);--> statement-breakpoint
CREATE INDEX `reservations_book_id_idx` ON `reservations` (`book_id`);--> statement-breakpoint
CREATE INDEX `reservations_status_idx` ON `reservations` (`status`);--> statement-breakpoint
CREATE TABLE `reviews` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`book_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`rating` integer DEFAULT 0 NOT NULL,
	`content` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `reviews_book_id_idx` ON `reviews` (`book_id`);--> statement-breakpoint
CREATE INDEX `reviews_user_id_idx` ON `reviews` (`user_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text(50) NOT NULL,
	`password_hash` text(128) NOT NULL,
	`nickname` text(50) DEFAULT '' NOT NULL,
	`email` text(120) DEFAULT '' NOT NULL,
	`phone` text(20) DEFAULT '' NOT NULL,
	`avatar` text(255),
	`role` text(10) DEFAULT 'user' NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_idx` ON `users` (`username`);