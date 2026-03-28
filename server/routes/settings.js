// server/routes/settings.js
const express = require('express');
const router  = express.Router();
const pool    = require('../db');

// 小工具：安全取字符串并去空白
const s = v => (typeof v === 'string' ? v.trim() : '');

/**
 * POST /create-table
 * （实际访问路径取决于挂载点：若在 app.use('/api/settings', router) 下，则是 /api/settings/create-table）
 *
 * body: {
 *   tableName: string,  // 仅字母数字下划线，长度 <= 64（MySQL 表名限制）
 *   comment:   string,  // 表注释，必填
 *   remark:    string   // 备注（本接口逻辑里不使用，保持你的原有行为）
 * }
 */
router.post('/create-table', async (req, res) => {
  const tableName = s(req.body?.tableName);
  const comment   = s(req.body?.comment);

  // 1) 校验（不改你原有逻辑，仅做更严格的输入保护）
  if (!/^[A-Za-z0-9_]+$/.test(tableName) || tableName.length > 64) {
    return res.status(400).json({ error: 'Invalid tableName' });
  }
  if (!comment) {
    return res.status(400).json({ error: 'Invalid comment' });
  }

  // 2) 建表 DDL（保持你的字段与注释完全一致）
  const createSQL = `
CREATE TABLE IF NOT EXISTS \`${tableName}\` (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '自增主键ID',
  record_date DATE NOT NULL COMMENT '记录日期，如2025-07-17',
  market_id TINYINT NOT NULL COMMENT '市场标识：1=中国大陆，100=香港，200=美股',
  stock_name VARCHAR(50) NOT NULL COMMENT '股票名称',
  stock_code VARCHAR(20) NOT NULL COMMENT '股票代码',
  current_price DECIMAL(12,4) COMMENT '当前价格',
  previous_close DECIMAL(12,4) COMMENT '昨收价',
  open_price DECIMAL(12,4) COMMENT '今开价',
  volume BIGINT COMMENT '成交量（手）',
  external_volume BIGINT COMMENT '外盘（手）',
  internal_volume BIGINT COMMENT '内盘（手）',
  bid1_price DECIMAL(12,4) COMMENT '买一价',
  bid1_volume BIGINT COMMENT '买一量（手）',
  bid2_price DECIMAL(12,4) COMMENT '买二价',
  bid2_volume BIGINT COMMENT '买二量（手）',
  bid3_price DECIMAL(12,4) COMMENT '买三价',
  bid3_volume BIGINT COMMENT '买三量（手）',
  bid4_price DECIMAL(12,4) COMMENT '买四价',
  bid4_volume BIGINT COMMENT '买四量（手）',
  bid5_price DECIMAL(12,4) COMMENT '买五价',
  bid5_volume BIGINT COMMENT '买五量（手）',
  ask1_price DECIMAL(12,4) COMMENT '卖一价',
  ask1_volume BIGINT COMMENT '卖一量（手）',
  ask2_price DECIMAL(12,4) COMMENT '卖二价',
  ask2_volume BIGINT COMMENT '卖二量（手）',
  ask3_price DECIMAL(12,4) COMMENT '卖三价',
  ask3_volume BIGINT COMMENT '卖三量（手）',
  ask4_price DECIMAL(12,4) COMMENT '卖四价',
  ask4_volume BIGINT COMMENT '卖四量（手）',
  ask5_price DECIMAL(12,4) COMMENT '卖五价',
  ask5_volume BIGINT COMMENT '卖五量（手）',
  trades TEXT COMMENT '逐笔成交记录，格式：时间/价格/数量/买卖方向，用"|"分隔',
  update_time_str VARCHAR(14) COMMENT '数据更新时间，格式YYYYMMDDhhmmss',
  change_amount DECIMAL(12,4) COMMENT '涨跌额',
  change_percent DECIMAL(8,4) COMMENT '涨跌幅(%)',
  day_high DECIMAL(12,4) COMMENT '日内最高价',
  day_low DECIMAL(12,4) COMMENT '日内最低价',
  last_trade_summary VARCHAR(100) COMMENT '最新成交摘要，格式“价/量/额”',
  total_volume BIGINT COMMENT '累计成交量（手）',
  total_value DECIMAL(20,2) COMMENT '累计成交额（万元）',
  turnover_rate DECIMAL(8,4) COMMENT '换手率(%)',
  pe_ratio DECIMAL(12,4) COMMENT '市盈率(PE)',
  reserved_field_40 VARCHAR(10) COMMENT '保留字段，无内容',
  high_price DECIMAL(12,4) COMMENT '最高价',
  low_price DECIMAL(12,4) COMMENT '最低价',
  amplitude DECIMAL(8,4) COMMENT '振幅(%)',
  market_cap_free DECIMAL(20,4) COMMENT '流通市值(亿元)',
  market_cap_total DECIMAL(20,4) COMMENT '总市值(亿元)',
  pb_ratio DECIMAL(12,4) COMMENT '市净率(PB)',
  upper_limit_price DECIMAL(12,4) COMMENT '涨停价',
  lower_limit_price DECIMAL(12,4) COMMENT '跌停价',
  sector VARCHAR(50) NOT NULL COMMENT '股票板块，如：金融、消费、科技',
  update_time TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP 
    ON UPDATE CURRENT_TIMESTAMP COMMENT '行情写入时间',
  PRIMARY KEY (id),
  INDEX idx_stock_quotes_id (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT=?;
`;
  try {
    await pool.query(createSQL, [comment]);
  } catch (err) {
    console.error('[settings POST /create-table] DDL error:', err);
    return res.status(500).json({ error: 'Failed to create table' });
  }

  // 3) 更新 application_settings.remark（保持你的原有写法与常量）
  try {
    await pool.query(`
      UPDATE application_settings
         SET remark = ?
       WHERE setting_value = ?
    `, ['数据表已创建', tableName]);
  } catch (err) {
    console.error('[settings POST /create-table] update remark failed:', err);
    // 不影响建表成功的返回
  }

  return res.json({ message: `表 ${tableName} 创建完成，并已更新备注` });
});

// —— 内部函数：读取 emotion_type（保持原行为，未对外暴露）——
async function fetchEmotionType() {
  const [[row]] = await pool.query(
    `SELECT setting_value 
       FROM application_settings 
      WHERE setting_name = 'emotion_type'
      LIMIT 1`
  );
  return row ? row.setting_value : 'neutral';
}

/**
 * GET / （列出所有配置项）
 */
router.get('/', async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT
        setting_name,
        setting_name_comment,
        setting_value,
        setting_value_comment,
        remark,
        updated_at
      FROM application_settings
      ORDER BY setting_name
    `);
  res.json(rows);
  } catch (err) {
    console.error('[settings GET /] DB error:', err);
    res.status(500).json({ error: 'Database error' });
  }
});

/**
 * GET /:name （返回单个配置项）
 */
router.get('/:name', async (req, res) => {
  const name = s(req.params.name);
  try {
    const [[row]] = await pool.query(`
      SELECT
        setting_name,
        setting_name_comment,
        setting_value,
        setting_value_comment,
        remark,
        updated_at
      FROM application_settings
      WHERE setting_name = ?
      LIMIT 1
    `, [name]);
    if (!row) return res.status(404).json({ error: 'Not found' });
    res.json(row);
  } catch (err) {
    console.error('[settings GET /:name] DB error:', err);
    res.status(500).json({ error: 'Database error' });
  }
});

/**
 * POST /:name （插入或更新）
 * body: { setting_value, setting_name_comment?, setting_value_comment?, remark? }
 */
router.post('/:name', async (req, res) => {
  const name = s(req.params.name);
  const setting_value         = s(req.body?.setting_value);
  const setting_name_comment  = s(req.body?.setting_name_comment) || null;
  const setting_value_comment = s(req.body?.setting_value_comment) || null;
  const remark                = s(req.body?.remark) || null;

  if (!setting_value) {
    return res.status(400).json({ error: 'Invalid setting_value' });
  }

  try {
    await pool.query(`
      INSERT INTO application_settings
        (setting_name, setting_value, setting_name_comment, setting_value_comment, remark)
      VALUES (?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        setting_value         = VALUES(setting_value),
        setting_name_comment  = VALUES(setting_name_comment),
        setting_value_comment = VALUES(setting_value_comment),
        remark                = VALUES(remark)
    `, [name, setting_value, setting_name_comment, setting_value_comment, remark]);

    const [[row]] = await pool.query(`
      SELECT
        setting_name,
        setting_name_comment,
        setting_value,
        setting_value_comment,
        remark,
        updated_at
      FROM application_settings
      WHERE setting_name = ?
      LIMIT 1
    `, [name]);

    res.json(row);
  } catch (err) {
    console.error('[settings POST /:name] DB error:', err);
    res.status(500).json({ error: 'Database error' });
  }
});

module.exports = router;
