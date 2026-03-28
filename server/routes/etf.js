// server/routes/etf.js
const express = require('express');
const router = express.Router();
const pool = require('../db');

// 去前缀并保留 6 位数字
function normalize(code = '') {
  return String(code).replace(/^(sh|sz)/i, '').replace(/\D/g, '').slice(-6);
}

// 类别列表
router.get('/categories', async (req, res) => {
  try {
    // 你可以改成自己的 ETF 分类来源；这里简单用 stock_quotes.sector 去重
    const [[{ d } = {}]] = await pool.query(`SELECT MAX(record_date) AS d FROM stock_quotes`);
    if (!d) return res.json([]);
    const [rows] = await pool.query(
      `SELECT DISTINCT sector FROM stock_quotes WHERE record_date = ? AND sector IS NOT NULL AND sector <> '' ORDER BY sector`,
      [d]
    );
    res.json(rows.map(r => r.sector));
  } catch (e) {
    console.error('[etf] categories error:', e);
    res.status(500).json({ error: 'DB error' });
  }
});

// ETF 列表（仅展示 code 像 5/15/16/18/56/159 开头的）
router.get('/list', async (req, res) => {
  try {
    const { sector = '', q = '' } = req.query;
    const [[{ d } = {}]] = await pool.query(`SELECT MAX(record_date) AS d FROM stock_quotes`);
    if (!d) return res.json([]);
    const args = [d];
    let where = `WHERE record_date = ? AND stock_code REGEXP '^(5|15|16|18|56|159)'`;
    if (sector) { where += ` AND sector = ?`; args.push(sector); }
    if (q) { where += ` AND (stock_name LIKE ? OR stock_code LIKE ?)`; args.push(`%${q}%`, `%${q}%`); }
    const [rows] = await pool.query(
      `SELECT stock_code, stock_name, sector
         FROM stock_quotes
         ${where}
       GROUP BY stock_code, stock_name, sector
       ORDER BY stock_name`,
      args
    );
    res.json(rows.map(r => ({ code: normalize(r.stock_code), name: r.stock_name, sector: r.sector })));
  } catch (e) {
    console.error('[etf] list error:', e);
    res.status(500).json({ error: 'DB error' });
  }
});

// 批量简要：?codes=511260,510300
router.get('/brief', async (req, res) => {
  try {
    const raw = String(req.query.codes || '').split(',').map(s => normalize(s)).filter(Boolean);
    const codes = Array.from(new Set(raw));
    if (!codes.length) return res.json([]);
    const placeholders = codes.map(() => '?').join(',');
    const [[{ d } = {}]] = await pool.query(`SELECT MAX(record_date) AS d FROM stock_quotes`);
    if (!d) return res.json([]);

    const [rows] = await pool.query(
      `SELECT stock_code, stock_name, sector
         FROM stock_quotes
        WHERE record_date = ? AND stock_code IN (${placeholders})`,
      [d, ...codes]
    );
    const map = new Map(rows.map(r => [normalize(r.stock_code), { code: normalize(r.stock_code), name: r.stock_name, sector: r.sector }]));
    const out = codes.map(c => map.get(c) || { code: c, name: c, sector: '' });
    res.json(out);
  } catch (e) {
    console.error('[etf] brief error:', e);
    res.status(500).json({ error: 'DB error' });
  }
});

module.exports = router;
