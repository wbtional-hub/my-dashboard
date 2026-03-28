-- MySQL 5.5.7 compatible
-- 注意：
-- 1. 不使用 DATETIME DEFAULT CURRENT_TIMESTAMP
-- 2. created_at / updated_at 由后端写 NOW()

CREATE TABLE IF NOT EXISTS `daily_review` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT NOT NULL DEFAULT 0,
  `review_date` DATE NOT NULL,
  `market_status` VARCHAR(20) DEFAULT NULL,
  `profit_effect` VARCHAR(20) DEFAULT NULL,
  `market_style` VARCHAR(20) DEFAULT NULL,
  `difficulty` VARCHAR(20) DEFAULT NULL,
  `main_sector_json` TEXT COMMENT '主线方向，多选 JSON',
  `market_summary` VARCHAR(255) DEFAULT NULL,
  `insight` VARCHAR(255) DEFAULT NULL,
  `biggest_error` VARCHAR(100) DEFAULT NULL,
  `biggest_error_note` VARCHAR(255) DEFAULT NULL,
  `correct_action` VARCHAR(100) DEFAULT NULL,
  `plan_type` VARCHAR(20) DEFAULT NULL,
  `position_strategy` VARCHAR(20) DEFAULT NULL,
  `allow_new_position` TINYINT(1) NOT NULL DEFAULT 0,
  `focus_sector_json` TEXT COMMENT '明日重点方向，多选 JSON',
  `focus_stocks_json` TEXT COMMENT '明日重点股票 JSON',
  `system_market_conclusion` TEXT,
  `system_behavior_conclusion` TEXT,
  `system_position_risk` TEXT,
  `system_next_day_advice` TEXT,
  `ai_prompt` LONGTEXT,
  `ai_result` LONGTEXT,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_review_date` (`user_id`, `review_date`),
  KEY `idx_review_date` (`review_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `daily_review_operation` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `review_id` BIGINT NOT NULL,
  `stock_name` VARCHAR(100) DEFAULT NULL,
  `action_type` VARCHAR(20) DEFAULT NULL,
  `reason` VARCHAR(20) DEFAULT NULL,
  `position_level` VARCHAR(20) DEFAULT NULL,
  `result_eval` VARCHAR(20) DEFAULT NULL,
  `error_tags_json` TEXT COMMENT '错误标签 JSON',
  `created_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_review_id` (`review_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `daily_review_position_judge` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `review_id` BIGINT NOT NULL,
  `stock_name` VARCHAR(100) DEFAULT NULL,
  `stock_code` VARCHAR(20) DEFAULT NULL,
  `buy_reason` VARCHAR(255) DEFAULT NULL,
  `sell_reason` VARCHAR(255) DEFAULT NULL,
  `stage` VARCHAR(20) DEFAULT NULL,
  `trend` VARCHAR(20) DEFAULT NULL,
  `action_advice` VARCHAR(20) DEFAULT NULL,
  `weekly_drop_pct` DECIMAL(8,4) DEFAULT NULL COMMENT '近一周从高点回撤百分比',
  `bear_market_flag` TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否进入熊市',
  `system_advice` TEXT COMMENT '系统分析建议',
  `created_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_review_id` (`review_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
