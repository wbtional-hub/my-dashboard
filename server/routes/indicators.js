// server/routes/indicators.js
const express = require('express');
const router  = express.Router();
const pool    = require('../db');
const { calcBB, calcRSI, pctB, bandWidth, normalizeCode } = require('./indicators.lib');

// 小工具：更安全的数字转换（保持语义：无法转为数值时返回 null）
const toNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

router.get('/:code', async (req, res) => {
  try {
    const param = String(req.params.code || '').trim();
    // 允许 sh|sz 前缀，可选；主体必须是 6 位数字
    if (!/^(sh|sz)?\d{6}$/i.test(param)) {
      return res.status(400).json({ success: false, error: 'invalid code' });
    }

    const code = normalizeCode(param); // 你的工具函数：去前缀 => 6位数字
    if (!/^\d{6}$/.test(code)) {
      return res.status(400).json({ success: false, error: 'invalid code' });
    }

    // ❗保持你的原有逻辑：按 record_date 升序，LIMIT 120
    const [rows] = await pool.query(`
      SELECT DATE_FORMAT(record_date,'%Y-%m-%d') AS record_date,
             open_price, high_price, low_price, current_price
        FROM stock_quotes
       WHERE stock_code = ?
       ORDER BY record_date ASC
       LIMIT 120
    `, [code]);

    if (!rows.length) {
      return res.json({ success: true, data: null });
    }

    const dates  = rows.map(r => r.record_date);
    const opens  = rows.map(r => toNum(r.open_price));
    const highs  = rows.map(r => toNum(r.high_price));
    const lows   = rows.map(r => toNum(r.low_price));
    const closes = rows.map(r => toNum(r.current_price));

    const { upper, middle, lower } = calcBB(closes, 20, 2); // 不改参数
    const rsi = calcRSI(closes, 14);
    const i   = closes.length - 1;

    const bb = {
      upper     : upper[i],
      middle    : middle[i],
      lower     : lower[i],
      pctB      : pctB(closes[i], upper[i], lower[i]),
      bandWidth : bandWidth(upper[i], lower[i], middle[i]),
      rsi
    };

    return res.json({
      success: true,
      data: {
        series: { dates, opens, highs, lows, closes, upper, middle, lower },
        bb
      }
    });
  } catch (err) {
    console.error('[indicators GET /:code] error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
});

module.exports = router;
