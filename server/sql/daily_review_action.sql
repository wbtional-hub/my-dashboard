CREATE TABLE IF NOT EXISTS `daily_review_action` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `review_id` BIGINT DEFAULT NULL,
  `review_date` DATE NOT NULL,
  `stock_code` VARCHAR(16) DEFAULT NULL,
  `stock_name` VARCHAR(64) DEFAULT NULL,
  `action_title` VARCHAR(128) NOT NULL,
  `action_condition` TEXT,
  `action_status` VARCHAR(16) NOT NULL DEFAULT 'waiting',
  `action_priority` VARCHAR(16) NOT NULL DEFAULT 'low',
  `source_type` VARCHAR(32) DEFAULT 'lot',
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_daily_review_action_review_date` (`review_date`),
  KEY `idx_daily_review_action_review_id` (`review_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
