// server/routes/quotes.js
const express = require('express');
const router  = express.Router();
const pool    = require('../db');

/**
 * 去掉前端传来的 sh/sz 前缀，仅保留6位数字
 * 说明：不要改字段名和查询逻辑，保证与现有前端兼容
 */
function stripPrefix(code = '') {
  return String(code).trim().replace(/^(sh|sz)/i, '');
}

// GET /api/quotes?code=sh600760
router.get('/', async (req, res) => {
  let { code } = req.query;
  if (!code) {
    return res.status(400).json({ error: 'Missing code' });
  }

  // 允许 sh|sz 可选前缀 + 6位数字
  if (!/^(sh|sz)?\d{6}$/i.test(String(code).trim())) {
    return res.status(400).json({ error: 'Invalid code format' });
  }

  // 去前缀后仅保留 6 位数字
  code = stripPrefix(code);
  if (!/^\d{6}$/.test(code)) {
    return res.status(400).json({ error: 'Invalid code' });
  }

  try {
    const [rows] = await pool.query(
      `
        SELECT
          update_time_str AS time,
          current_price   AS price
        FROM stock_quotes
        WHERE stock_code = ?
        ORDER BY update_time_str ASC
      `,
      [code]
    );

    // 不改变返回结构与类型（可能是字符串），保持与你前端一致
    res.json(Array.isArray(rows) ? rows : []);
  } catch (err) {
    console.error('[quotes GET /] DB 查询失败：', err);
    res.status(500).json({ error: 'Database error' });
  }
});

module.exports = router;
