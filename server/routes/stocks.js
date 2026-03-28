// server/routes/stocks.js
const express = require('express');
const router  = express.Router();
const pool    = require('../db');
const { sectors } = require('../config');

// ============= 技术指标 =============
// ...（保持你的原实现不变）
function calcBB(closes, period = 20, k = 2) {
  const up = [], mid = [], low = [];
  for (let i = 0; i < closes.length; i++) {
    if (i < period - 1) { up.push(null); mid.push(null); low.push(null); continue; }
    const slice = closes.slice(i - period + 1, i + 1);
    const m = slice.reduce((a,b)=>a+b,0) / period;
    const variance = slice.reduce((a,b)=>a + Math.pow(b - m, 2), 0) / period;
    const sd = Math.sqrt(variance);
    mid.push(m);
    up.push(m + k * sd);
    low.push(m - k * sd);
  }
  return { upper: up, middle: mid, lower: low };
}
function calcRSI(closes, period = 14) {
  if (closes.length < period + 1) return null;
  let gain = 0, loss = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gain += diff;
    else loss -= diff;
  }
  const rs = loss === 0 ? Number.POSITIVE_INFINITY : gain / loss;
  return 100 - 100 / (1 + rs);
}
function pctB(close, upper, lower) {
  if (upper == null || lower == null || upper === lower) return null;
  return (close - lower) / (upper - lower);
}
function bandWidth(upper, lower, middle) {
  if (middle == null || middle === 0) return null;
  return (upper - lower) / middle;
}

// ============= 辅助函数 =============
// ...（保持你的原实现不变）
function sectorNamesFromConfig(cfg) {
  if (!Array.isArray(cfg)) return null; // 配置未知：返回 null，代表“跳过校验”
  try {
    return cfg.map(s => (typeof s === 'string' ? s : s?.name)).filter(Boolean);
  } catch {
    return null;
  }
}
function normalizeCode(code = '') { return String(code).replace(/^(sh|sz)/i, ''); }
function addPrefix(code = '') { return /^[6]/.test(code) ? `sh${code}` : `sz${code}`; }
function formatQuote(row) {
  return {
    record_date:    row.record_date,
    stock_code:     addPrefix(row.stock_code),
    stock_name:     row.stock_name,
    current_price:  +row.current_price,
    previous_close: +row.previous_close,
    open_price:     +row.open_price,
    volume:         +row.volume,
    high_price:     +row.high_price,
    low_price:      +row.low_price,
    turnover_rate:  +row.turnover_rate, 
  };
}
async function getLatestDate() {
  const [rows] = await pool.query(`SELECT MAX(record_date) AS latestDate FROM stock_quotes`);
  return rows?.[0]?.latestDate || null;
}
// ⬇︎ 修复：板块合法性校验更稳，配置缺失直接放行
const isValidSector = (name) => {
  const names = sectorNamesFromConfig(sectors);
  if (!names) return true;            // 配置缺失/未知 -> 放行
  return names.includes(name);
};
// ⬇︎ 新增：查“某板块自己的最新交易日”
async function getSectorLatestDate(sector) {
  const [[row]] = await pool.query(
    `SELECT MAX(record_date) AS d FROM stock_quotes WHERE sector = ?`,
    [sector]
  );
  return row?.d || null;
}

// ============= 固定路径优先 =============

/** GET /api/stocks/names */
router.get('/names', async (req, res) => {
  try {
    const { sector, hasPosition } = req.query;

    // ⬇︎ 修复：若带 sector，用该板块自己的最新日；否则用全表最新日
    let date = sector ? await getSectorLatestDate(sector) : await getLatestDate();
    if (!date) return res.json([]);

    let sql = `
      SELECT DISTINCT sq.stock_code, sq.stock_name
        FROM stock_quotes AS sq
        ${hasPosition === 'true'
          ? 'JOIN positions AS p ON p.stock_code = sq.stock_code AND p.position > 0'
          : ''}
       WHERE sq.record_date = ?
    `;
    const params = [ date ];

    if (sector) {
      sql += ` AND sq.sector = ?`;
      params.push(sector);
    }

    sql += ` ORDER BY sq.stock_name`;

    const [rows] = await pool.query(sql, params);
    const list = rows.map(r => ({
      stock_code: /^[6]/.test(r.stock_code) ? `sh${r.stock_code}` : `sz${r.stock_code}`,
      stock_name: r.stock_name
    }));

    res.json(list);
  } catch (err) {
    console.error('[stocks/names] DB error:', err);
    res.status(500).json({ error: 'Database error' });
  }
});

/** GET /api/stocks/details?sector=...  最近20天 */
router.get('/details', async (req, res) => {
  const { sector } = req.query;
  if (!sector) return res.status(400).json({ error: 'Missing sector param' });
  if (!isValidSector(sector)) return res.status(404).json({ error: 'Sector not found' });

  const sql = `
    SELECT
      DATE_FORMAT(record_date, '%Y-%m-%d') AS record_date,
      stock_code, stock_name,
      current_price, previous_close, open_price,
      volume, high_price, low_price, turnover_rate
    FROM stock_quotes
    WHERE sector = ?
      AND record_date BETWEEN DATE_SUB(CURDATE(), INTERVAL 19 DAY) AND CURDATE()
    ORDER BY record_date ASC
  `;
  try {
    const [rows] = await pool.query(sql, [ sector ]);
    res.json(rows.map(formatQuote));
  } catch (err) {
    console.error('[stocks/details] DB error:', err);
    res.status(500).json({ error: 'Database error' });
  }
});

/** GET /api/stocks  简略筛选入口 */
router.get('/', async (req, res) => {
  try {
    const latestDate = await getLatestDate();
    if (!latestDate) return res.json([]);

    // 按板块
    if (req.query.sector) {
      const sector = req.query.sector;
      if (!isValidSector(sector)) {
        return res.status(404).json({ error: 'Sector not found' });
      }

      // ⬇︎ 修复：优先用该板块自己的最新日；没有就退回全表最新日
      let date = await getSectorLatestDate(sector);
      if (!date) date = latestDate;

      const [rows] = await pool.query(
        `SELECT DISTINCT stock_code, stock_name
           FROM stock_quotes
          WHERE record_date = ? AND sector = ?
          ORDER BY stock_name`,
        [ date, sector ]
      );
      return res.json(rows.map(r => ({
        stock_code: addPrefix(r.stock_code),
        stock_name: r.stock_name
      })));
    }

    // 按名称模糊
    if (req.query.name) {
      const [rows] = await pool.query(`
        SELECT DISTINCT stock_code, stock_name
          FROM stock_quotes
         WHERE record_date = ? AND stock_name LIKE ?
        ORDER BY stock_name
      `, [ latestDate, `%${req.query.name}%` ]);
      return res.json(rows.map(r => ({
        stock_code: addPrefix(r.stock_code),
        stock_name: r.stock_name
      })));
    }

    return res.json([]);
  } catch (err) {
    console.error('[stocks/] DB error:', err);
    res.status(500).json({ error: 'Database error' });
  }
});

// ============= 参数化路径（放在后面） =============

/** ✅ 新增：GET /api/stocks/:code/lastPrice  返回 { code, price } */
router.get('/:code/lastPrice', async (req, res) => {
  const rawCode = req.params.code;
  if (!rawCode) return res.status(400).json({ code: null, price: 0 });
  const code = normalizeCode(rawCode);
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ code: null, price: 0 });

  try {
    // 取该 code 最新一条，优先 update_time，其次 record_date
    const [rows] = await pool.query(
      `SELECT current_price
         FROM stock_quotes
        WHERE stock_code = ?
        ORDER BY update_time DESC, record_date DESC
        LIMIT 1`,
      [code]
    );
    const price = rows?.[0]?.current_price != null ? Number(rows[0].current_price) : 0;
    return res.json({ code: addPrefix(code), price: Number.isFinite(price) ? price : 0 });
  } catch (e) {
    console.error('[stocks/lastPrice] DB error:', e);
    return res.status(500).json({ code: addPrefix(code), price: 0 });
  }
});

/** GET /api/stocks/:code/history15  最近60条 15分钟数据 */
router.get('/:code/history15', async (req, res) => {
  const rawCode = req.params.code;
  if (!rawCode) return res.status(400).json({ error: 'Missing stock code' });
  const code = normalizeCode(rawCode);

  try {
    const [infoRows] = await pool.query(`
      SELECT tabel_name
        FROM stock_quotes
       WHERE stock_code = ?
       LIMIT 1
    `, [code]);

    const tableName = infoRows?.[0]?.tabel_name; // 你库里就是 tabel_name，不改
    if (!tableName) return res.status(404).json({ error: 'Stock or tabel_name not found' });
    if (!/^[A-Za-z0-9_]+$/.test(tableName)) return res.status(400).json({ error: 'Bad table name' });

    const [rows] = await pool.query(`
      SELECT
        update_time,
        stock_code,
        stock_name,
        current_price,
        previous_close,
        open_price,
        volume,
        high_price,
        low_price,
        turnover_rate
      FROM \`${tableName}\`
      WHERE stock_code = ?
      ORDER BY update_time DESC
      LIMIT 600
    `, [code]);

    const result = rows.map(row => ({
      update_time: row.update_time,
      stock_code : addPrefix(row.stock_code),
      stock_name : row.stock_name,
      current_price :  +row.current_price,
      previous_close:  +row.previous_close,
      open_price    :  +row.open_price,
      volume        :  +row.volume,
      high_price    :  +row.high_price,
      low_price     :  +row.low_price,
      turnover_rate :  +row.turnover_rate,
    })).reverse();

    res.json(result);
  } catch (err) {
    console.error('[stocks/history15] DB error:', err);
    res.status(500).json({ error: 'Database error' });
  }
});

/** GET /api/stocks/:code/history  最近60天 */
router.get('/:code/history', async (req, res) => {
  const rawCode = req.params.code;
  if (!rawCode) return res.status(400).json({ error: 'Missing stock code' });
  const code = normalizeCode(rawCode);

  const sql = `
    SELECT
      DATE_FORMAT(record_date, '%Y-%m-%d') AS record_date,
      stock_code, stock_name,
      current_price, previous_close, open_price,
      volume, high_price, low_price,turnover_rate
    FROM stock_quotes
    WHERE stock_code = ?
      AND record_date BETWEEN DATE_SUB(CURDATE(), INTERVAL 59 DAY) AND CURDATE()
    ORDER BY record_date ASC
  `;
  try {
    const [rows] = await pool.query(sql, [ code ]);
    res.json(rows.map(formatQuote));
  } catch (err) {
    console.error('[stocks/history] DB error:', err);
    res.status(500).json({ error: 'Database error' });
  }
});

/** GET /api/stocks/:code/quote  最新一条（右侧 30s 刷新） */
router.get('/:code/quote', async (req, res) => {
  const code = normalizeCode(req.params.code);
  try {
    const [rows] = await pool.query(`
      SELECT DATE_FORMAT(record_date,'%Y-%m-%d') AS record_date,
             stock_code, stock_name,
             current_price, previous_close, open_price,
             volume, high_price, low_price,turnover_rate
             change_percent, change_amount,
             update_time
        FROM stock_quotes
       WHERE stock_code = ?
       ORDER BY update_time DESC
       LIMIT 1
    `, [code]);
    res.json(rows?.[0] || null);
  } catch (e) {
    console.error('[stocks/quote] DB error:', e);
    res.status(500).json({ error: 'Database error' });
  }
});

/** GET /api/stocks/:code/kline?days=60  蜡烛图序列 */
router.get('/:code/kline', async (req, res) => {
  const code = normalizeCode(req.params.code);
  const days = Math.max(parseInt(req.query.days || 60, 10), 20);
  try {
    const [rows] = await pool.query(`
      SELECT DATE_FORMAT(record_date,'%Y-%m-%d') AS d,
             open_price AS o, high_price AS h, low_price AS l,
             current_price AS c, volume AS v
        FROM stock_quotes
       WHERE stock_code = ?
         AND record_date BETWEEN DATE_SUB(CURDATE(), INTERVAL ? DAY) AND CURDATE()
       ORDER BY record_date ASC
    `,[code, days - 1]);
    res.json({ success: true, data: rows });
  } catch (e) {
    console.error('[stocks/kline] DB error:', e);
    res.status(500).json({ success: false, error: 'Database error' });
  }
});

/** GET /api/stocks/:code/indicators?days=60  指标/序列 */
router.get('/:code/indicators', async (req, res) => {
  const code = normalizeCode(req.params.code);
  const days = Math.max(parseInt(req.query.days || 60, 10), 20);
  try {
    const [rows] = await pool.query(`
      SELECT DATE_FORMAT(record_date,'%Y-%m-%d') AS d,
             current_price AS c
        FROM stock_quotes
       WHERE stock_code = ?
         AND record_date BETWEEN DATE_SUB(CURDATE(), INTERVAL ? DAY) AND CURDATE()
       ORDER BY record_date ASC
    `,[code, days - 1]);

    if (!rows.length) return res.json({ success: true, data: null });

    const dates  = rows.map(r => r.d);
    const closes = rows.map(r => +r.c);
    const { upper, middle, lower } = calcBB(closes, 20, 2);
    const rsi = calcRSI(closes, 14);
    const i   = closes.length - 1;

    const info = {
      upper     : upper[i],
      middle    : middle[i],
      lower     : lower[i],
      pctB      : pctB(closes[i], upper[i], lower[i]),
      bandWidth : bandWidth(upper[i], lower[i], middle[i]),
      rsi
    };

    res.json({
      success: true,
      data: {
        series: { dates, closes, upper, middle, lower },
        bb: info
      }
    });
  } catch (e) {
    console.error('[stocks/indicators] DB error:', e);
    res.status(500).json({ success: false, error: 'Database error' });
  }
});
// === 放在 server/routes/stocks.js 中（已有 router） ===

/** GET /api/etf/categories  —— ETF 分类（来自最新交易日） */
router.get('/etf/categories', async (req, res) => {
  try {
    const latestDate = await getLatestDate();
    if (!latestDate) return res.json([]);

    const [rows] = await pool.query(
      `SELECT DISTINCT sector
         FROM stock_quotes
        WHERE record_date = ?
          AND stock_code REGEXP '^(5|51|56|15|16|18|159)'
          AND sector IS NOT NULL AND sector <> ''
        ORDER BY sector`, [latestDate]
    );
    res.json(rows.map(r => r.sector));
  } catch (e) {
    console.error('[etf/categories] DB error:', e);
    res.status(500).json([]);
  }
});

/** GET /api/etf/list?sector=&q=  —— ETF 列表 */
router.get('/etf/list', async (req, res) => {
  try {
    const latestDate = await getLatestDate();
    if (!latestDate) return res.json([]);

    const { sector, q } = req.query;
    const where = [
      `record_date = ?`,
      `stock_code REGEXP '^(5|51|56|15|16|18|159)'`
    ];
    const params = [latestDate];

    if (sector) { where.push(`sector = ?`); params.push(sector); }
    if (q) {
      where.push(`(stock_code LIKE ? OR stock_name LIKE ?)`); 
      params.push(`%${q}%`, `%${q}%`);
    }

    const [rows] = await pool.query(
      `SELECT DISTINCT stock_code, stock_name, sector
         FROM stock_quotes
        WHERE ${where.join(' AND ')}
        ORDER BY stock_name`, params
    );

    res.json(rows.map(r => ({
      code: String(r.stock_code).padStart(6,'0'),
      name: r.stock_name,
      sector: r.sector || ''
    })));
  } catch (e) {
    console.error('[etf/list] DB error:', e);
    res.status(500).json([]);
  }
});

module.exports = router;
