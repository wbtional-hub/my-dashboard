CREATE TABLE IF NOT EXISTS `account_profile` (
  `id` BIGINT NOT NULL DEFAULT 1,
  `total_capital` DECIMAL(14,2) DEFAULT NULL COMMENT '总资金',
  `cash_amount` DECIMAL(14,2) DEFAULT NULL COMMENT '现金',
  `financing_amount` DECIMAL(14,2) DEFAULT NULL COMMENT '融资资金',
  `suggested_position` DECIMAL(6,2) DEFAULT NULL COMMENT '建议仓位(%)',
  `actual_position` DECIMAL(6,2) DEFAULT NULL COMMENT '实际仓位(%)',
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
