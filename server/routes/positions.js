// server/routes/positions.js
const express = require('express');
const router  = express.Router();
const pool    = require('../db');
const { getLotAdviceLite } = require('../lib/lotAdviceCompat');

/** 工具函数：统一口径为 6 位数字 */
function normalizeCode(code = '') {
  return String(code).trim().toLowerCase().replace(/^(sh|sz)/, '');
}
function addPrefix(code = '') {
  return /^\d{6}$/.test(code) ? (code.startsWith('6') ? `sh${code}` : `sz${code}`) : code;
}
function num(v, def = null) {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}
function isCode(v) {
  return /^(sh|sz)?\d{6}$/i.test(String(v || ''));
}

/**
 * GET /api/positions/lots
 * 聚合当前全部未平分笔，按股票分组返回
 */
router.get('/lots', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT
          p.stock_code,
          p.stock_name,
          (
            SELECT sq.current_price
              FROM stock_quotes sq
             WHERE sq.stock_code = p.stock_code
             ORDER BY sq.update_time DESC, sq.record_date DESC
             LIMIT 1
          ) AS current_price,
          l.lot_id,
          DATE_FORMAT(l.open_time,'%Y-%m-%d %H:%i:%s') AS open_time,
          l.avg_cost,
          l.qty_opened,
          l.qty_remaining,
          l.max_price
       FROM positions p
       JOIN position_lots l
         ON l.stock_code = p.stock_code
        AND l.qty_remaining > 0
      WHERE p.position > 0
      ORDER BY p.stock_code ASC, l.open_time ASC, l.lot_id ASC`
    );

    const map = new Map();
    for (const row of rows || []) {
      const raw = normalizeCode(row.stock_code);
      if (!map.has(raw)) {
        map.set(raw, {
          stock_code: addPrefix(raw),
          stock_name: row.stock_name || addPrefix(raw),
          current_price: num(row.current_price, 0),
          total_shares: 0,
          lots: []
        });
      }
      const currentPrice = num(row.current_price, 0);
      const avgCost = num(row.avg_cost, 0);
      const shares = num(row.qty_remaining, 0);
      const profitRate = avgCost > 0 && currentPrice > 0 ? ((currentPrice - avgCost) / avgCost) * 100 : 0;
      const advice = getLotAdviceLite({
        avg_cost: avgCost,
        qty_opened: num(row.qty_opened, shares),
        qty_remaining: shares,
        max_price: num(row.max_price, 0)
      }, currentPrice);

      map.get(raw).total_shares += shares;
      map.get(raw).lots.push({
        lot_id: row.lot_id,
        open_time: row.open_time,
        cost_price: avgCost,
        shares,
        current_price: currentPrice,
        profit_rate: profitRate,
        suggestion: advice.tag,
        reason: advice.message,
        avg_cost: avgCost,
        qty_opened: num(row.qty_opened, shares),
        qty_remaining: shares,
        max_price: num(row.max_price, 0)
      });
    }

    return res.json(Array.from(map.values()));
  } catch (err) {
    console.error('[positions GET /lots] DB error:', err);
    return res.status(500).json([]);
  }
});

/**
 * GET /api/positions/:code
 * 读取单只股票在 positions 表中的汇总信息
 */
router.get('/:code', async (req, res) => {
  try {
    const param = String(req.params.code || '').trim();
    if (!isCode(param)) {
      return res.status(400).json({ success: false, error: 'invalid code' });
    }
    const raw = normalizeCode(param); // 6 位
    const sql = `
      SELECT stock_code, stock_name, position, cost_price, notes,
      base_shares, core_shares,
             DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s') AS created_at,
             DATE_FORMAT(updated_at,'%Y-%m-%d %H:%i:%s') AS updated_at
        FROM positions
       WHERE stock_code = ?
       LIMIT 1
    `;
    const [rows] = await pool.query(sql, [raw]);
    if (!rows.length) return res.json({ success: true, data: null });

    const r = rows[0];
    return res.json({
      success: true,
      data: {
        stock_code: addPrefix(r.stock_code),
        stock_name: r.stock_name,
        position:   num(r.position, 0),
        cost_price: num(r.cost_price, null),
        notes:      r.notes,
        base_shares: num(r.base_shares, 0),
        core_shares: num(r.core_shares, 0),
        created_at: r.created_at,
        updated_at: r.updated_at
      }
    });
  } catch (err) {
    console.error('[positions GET /:code] DB error:', err);
    return res.status(500).json({ success: false, error: 'Database error' });
  }
});

/**
 * POST /api/positions/:code
 * 新增或更新 positions 汇总
 */
router.post('/:code', async (req, res) => {
  try {
    const param = String(req.params.code || '').trim();
    if (!isCode(param)) return res.status(400).json({ success: false, error: 'invalid code' });
    const raw = normalizeCode(param);

    const { stock_name, position, cost_price, notes, base_shares, core_shares } = req.body || {};
if (typeof stock_name !== 'string' || !stock_name.trim()) {
  return res.status(400).json({ success: false, error: 'stock_name required' });
}

const notesVal = (typeof notes === 'string') ? notes.trim() : null;

const pos  = num(position, 0);
const cost = num(cost_price, null);

// 这里用 0 兜底，避免落库成 null
let base = num(base_shares, 0);
let core = num(core_shares, 0);

const sql = `
  INSERT INTO positions
    (stock_code, stock_name, position, cost_price, notes, base_shares, core_shares, created_at, updated_at)
  VALUES
    (?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
  ON DUPLICATE KEY UPDATE
    stock_name  = VALUES(stock_name),
    position    = VALUES(position),
    cost_price  = VALUES(cost_price),
    notes       = VALUES(notes),
    base_shares = VALUES(base_shares),
    core_shares = VALUES(core_shares),
    updated_at  = NOW()
`;
await pool.query(sql, [raw, stock_name.trim(), pos, cost, notesVal, base, core]);
return res.json({ success: true });

  } catch (err) {
    console.error('[positions POST /:code] DB error:', err);
    return res.status(500).json({ success: false, error: 'Database error' });
  }
});

/**
 * GET /api/positions/:code/trades
 * 交易列表（纯数组）
 */
router.get('/:code/trades', async (req, res) => {
  try {
    const param = String(req.params.code || '').trim();
    if (!isCode(param)) return res.status(400).json([]);
    const raw = normalizeCode(param);

    const [rows] = await pool.query(
      `SELECT id, side, qty, price,
              DATE_FORMAT(trade_time,'%Y-%m-%d %H:%i:%s') AS trade_time,
              note
         FROM trades
        WHERE stock_code = ?
        ORDER BY trade_time DESC, id DESC`,
      [raw]
    );
    return res.json(rows);
  } catch (err) {
    console.error('[positions GET /:code/trades] DB error:', err);
    return res.status(500).json([]);
  }
});

/**
 * GET /api/positions/:code/lots
 * 返回未平的分笔（qty_remaining > 0）
 */
router.get('/:code/lots', async (req,res)=>{
  try{
    const param = String(req.params.code||'').trim();
    if(!isCode(param)) return res.status(400).json([]);
    const raw = normalizeCode(param);

    const [rows] = await pool.query(
      `SELECT lot_id, position_id, stock_code, 
              DATE_FORMAT(open_time,'%Y-%m-%d %H:%i:%s') AS open_time,
              avg_cost, qty_opened, qty_remaining, max_price,
              DATE_FORMAT(last_update,'%Y-%m-%d %H:%i:%s') AS last_update
         FROM position_lots
        WHERE stock_code = ? AND qty_remaining > 0
        ORDER BY open_time ASC, lot_id ASC`,
      [raw]
    );

    for(const r of rows) r.stock_code = addPrefix(r.stock_code);
    res.json(rows);
  }catch(err){
    console.error('[lots GET] error:', err);
    res.status(500).json([]);
  }
});

module.exports = router;
