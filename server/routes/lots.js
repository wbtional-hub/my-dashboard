// server/routes/lots.js
const express = require('express');
const router  = express.Router();
const pool    = require('../db');

const num = (v, d = null) => (Number.isFinite(Number(v)) ? Number(v) : d);

/* 用 lots 重算 positions 的汇总（最稳妥） */
async function refreshPositionFromLots(conn, position_id) {
  const [[agg]] = await conn.query(
    `SELECT 
        COALESCE(SUM(qty_remaining),0) AS pos_sum,
        COALESCE(SUM(avg_cost * qty_remaining),0) AS cost_sum
       FROM position_lots
      WHERE position_id = ?`,
    [position_id]
  );
  const newPos  = Number(agg.pos_sum || 0);
  const newCost = newPos > 0 ? Number(agg.cost_sum) / newPos : 0;

  await conn.query(
    `UPDATE positions
        SET position = ?, cost_price = ?, updated_at = NOW()
      WHERE id = ?`,
    [newPos, newCost, position_id]
  );
}

/**
 * POST /api/lots/:lotId/sell
 * body: { price, qty, trade_time?, note? }
 * 事务内：锁 lot -> trades(S) -> lot_closures -> 扣减 qty_remaining -> 刷新 max_price/positions
 */
router.post('/:lotId/sell', async (req, res) => {
  const lotId = Number(req.params.lotId);
  const { price, qty, trade_time, note } = req.body || {};

  const q  = Math.floor(num(qty, 0));
  const p  = num(price, null);
  const tt = trade_time ? new Date(trade_time) : new Date();

  if (!lotId || q <= 0 || !p) {
    return res.status(400).json({ success: false, error: 'invalid params' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // 1) 锁定分笔，取 positions 信息
    const [[lot]] = await conn.query(
      `SELECT l.*, pos.stock_name
         FROM position_lots l
         JOIN positions pos ON pos.id = l.position_id
        WHERE l.lot_id = ? FOR UPDATE`,
      [lotId]
    );
    if (!lot) throw new Error('lot not found');
    if (Number(lot.qty_remaining) < q) throw new Error('insufficient lot quantity');

    const raw = lot.stock_code;
    const posId = lot.position_id;

    // 2) 记 trades(S)
    await conn.query(
      `INSERT INTO trades(position_id, stock_code, stock_name, side, qty, price, trade_time, note, created_at)
       VALUES (?, ?, ?, 'S', ?, ?, ?, ?, NOW())`,
      [posId, raw, lot.stock_name, q, p, tt, (note || null)]
    );

    // 3) 记 lot_closures & 扣减该分笔
    const realized = (p - Number(lot.avg_cost)) * q;
    await conn.query(
      `INSERT INTO lot_closures(lot_id, close_time, close_qty, close_price, realized_pnl, created_at)
       VALUES (?,?,?,?,?,NOW())`,
      [lotId, tt, q, p, realized]
    );
    await conn.query(
      `UPDATE position_lots
          SET qty_remaining = qty_remaining - ?, 
              max_price = GREATEST(COALESCE(max_price, ?), ?),
              last_update = NOW()
        WHERE lot_id = ?`,
      [q, p, p, lotId]
    );

    // 4) 重算 positions
    await refreshPositionFromLots(conn, posId);

    await conn.commit();
    res.json({ success: true, data: { lot_id: lotId } });
  } catch (err) {
    await conn.rollback();
    console.error('[POST /api/lots/:lotId/sell] error:', err);
    res.status(500).json({ success: false, error: String(err.message || err) });
  } finally {
    conn.release();
  }
});

module.exports = router;
