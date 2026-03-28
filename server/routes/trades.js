// routes/trades.js
const express = require('express');
const router = express.Router();
const pool = require('../db');

/* ================= 通用工具 ================= */
// 统一口径：只保留 6 位数字
function normalizeCode(code = '') {
  return String(code).trim().toLowerCase().replace(/^(sh|sz)/, '');
}
function isCode(v) {
  return /^(sh|sz)?\d{6}$/i.test(String(v || ''));
}
const num = (v, d = null) => (Number.isFinite(Number(v)) ? Number(v) : d);
function normalizeMonth(v = '') {
  const s = String(v || '').trim();
  const m = s.match(/^(\d{4}-\d{2})/);
  return m ? m[1] : '';
}

router.get('/dates', async (req, res) => {
  try {
    const month = normalizeMonth(req.query?.month);
    if (!month) return res.json({ success: true, trade_dates: [], buy_dates: [], sell_dates: [] });
    const [rows] = await pool.query(
      `SELECT DISTINCT DATE_FORMAT(trade_time, '%Y-%m-%d') AS trade_date, side
         FROM trades
        WHERE side IN ('B','S')
          AND DATE_FORMAT(trade_time, '%Y-%m') = ?
        ORDER BY trade_date ASC`,
      [month]
    );
    const buyDates = [];
    const sellDates = [];
    for (const row of rows || []) {
      if (!row?.trade_date) continue;
      if (row.side === 'B') buyDates.push(row.trade_date);
      if (row.side === 'S') sellDates.push(row.trade_date);
    }
    return res.json({
      success: true,
      trade_dates: buyDates,
      buy_dates: buyDates,
      sell_dates: sellDates
    });
  } catch (err) {
    console.error('[trades/dates] error:', err);
    return res.status(500).json({ success: false, trade_dates: [], buy_dates: [], sell_dates: [] });
  }
});

/* 确保 positions 存在并返回 id（stock_code 统一按 6 位数字存库） */
async function ensurePosition(conn, stock_code, stock_name) {
  const raw = normalizeCode(stock_code);
  const name = (stock_name || raw).trim();

  const [rows] = await conn.execute(
    'SELECT id FROM positions WHERE stock_code=? LIMIT 1',
    [raw]
  );
  if (rows.length) return rows[0].id;

  const [ret] = await conn.execute(
    // 注意：created_at 你表定义是 NOT NULL，updated_at 有默认；这里只写 created_at
    `INSERT INTO positions
     (stock_code, stock_name, position, cost_price, notes, base_shares, core_shares, created_at, updated_at)
   VALUES
     (?,?,?,?,?,?,?,NOW(),NOW())`,
  [raw, name, 0, 0.000, null, 0, 0]
  );
  return ret.insertId;
}
async function refreshPositionSummary(conn, stockCode, stockName){
  const [[a]] = await conn.query(
    `SELECT 
        COALESCE(SUM(qty_remaining),0) AS pos,
        COALESCE(SUM(qty_remaining * avg_cost),0) AS costAmt
     FROM position_lots
     WHERE stock_code=? AND qty_remaining>0`,
    [stockCode]
  );

  const pos = Number(a?.pos || 0);
  const costAmt = Number(a?.costAmt || 0);
  const avgCost = pos > 0 ? (costAmt / pos) : 0;

  // 先更新（同一事务连接，不会死锁等待）
  const [ret] = await conn.query(
    `UPDATE positions
        SET position=?,
            cost_price=?,
            updated_at=NOW()
      WHERE stock_code=?`,
    [pos, avgCost, stockCode]
  );

  // 如果没有行，再插入（同一个 conn）
  if(ret.affectedRows === 0){
    await conn.query(
      `INSERT INTO positions(stock_code,stock_name,position,cost_price,notes,base_shares,core_shares,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,NOW(),NOW())`,
      [stockCode, (stockName || stockCode), pos, avgCost, null, 0, 0]
    );
  }
}


/* 用 lots 重算 positions 的汇总（最稳妥） */
async function refreshPositionFromLots(conn, position_id) {
  const [rows] = await conn.execute(
    `SELECT 
       COALESCE(SUM(qty_remaining),0) AS total_qty,
       CASE WHEN COALESCE(SUM(qty_remaining),0) > 0
            THEN SUM(qty_remaining * avg_cost) / SUM(qty_remaining)
            ELSE 0 END AS wavg_cost
     FROM position_lots
     WHERE position_id=?`,
    [position_id]
  );
  const { total_qty, wavg_cost } = rows[0];
  await conn.execute(
    'UPDATE positions SET position=?, cost_price=?, updated_at=NOW() WHERE id=?',
    [total_qty, wavg_cost, position_id]
  );
}

/* ================== 交易：买入 ================== */
// POST /api/trades/buy
router.post('/buy', async (req, res) => {
  const { stock_code, stock_name, qty, price, trade_time, note } = req.body;
  if (!stock_code || !qty || !price) {
    return res.status(400).json({ success: false, msg: '缺少参数' });
  }
  if (!isCode(stock_code)) {
    return res.status(400).json({ success: false, msg: '股票代码不合法' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const raw = normalizeCode(stock_code);
    const q = Math.floor(num(qty, 0));
    const p = num(price, null);
    const tt = trade_time ? new Date(trade_time) : new Date();
    if (q <= 0 || !p) throw new Error('数量/价格不合法');

    const posId = await ensurePosition(conn, raw, stock_name);

    // 1) 记 trades(B)
    await conn.execute(
      `INSERT INTO trades(position_id, stock_code, stock_name, side, qty, price, trade_time, note, created_at)
       VALUES (?,?,?,?,?,?,?,?,NOW())`,
      [posId, raw, (stock_name || raw), 'B', q, p, tt, (note || null)]
    );

    // 2) 生成一条分笔（一买一 lot）
    await conn.execute(
      `INSERT INTO position_lots(position_id, stock_code, open_time, avg_cost, qty_opened, qty_remaining, max_price, last_update)
       VALUES (?,?,?,?,?,?,?, NOW())`,
      [posId, raw, tt, p, q, q, p]
    );


    // ✅ 追加：二次汇总（你要求的）
await refreshPositionSummary(conn, raw, stock_name);
// 4) ✅ 买入后：锚定总股数自动增加/自动补齐
await bumpCoreOnBuy(conn, posId, q);

    await conn.commit();
    res.json({ success: true });
  } catch (e) {
    await conn.rollback();
    console.error('POST /api/trades/buy error:', e);
    res.status(500).json({ success: false, msg: '买入失败' });
  } finally {
    conn.release();
  }
});

/* ================== 交易：卖出（FIFO扣批） ================== */
// POST /api/trades/sell
router.post('/sell', async (req, res) => {
  const { stock_code, stock_name, qty, price, trade_time, note } = req.body;
  if (!stock_code || !qty || !price) {
    return res.status(400).json({ success: false, msg: '缺少参数' });
  }
  if (!isCode(stock_code)) {
    return res.status(400).json({ success: false, msg: '股票代码不合法' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const raw = normalizeCode(stock_code);
    const q = Math.floor(num(qty, 0));
    const p = num(price, null);
    const tt = trade_time ? new Date(trade_time) : new Date();
    if (q <= 0 || !p) throw new Error('数量/价格不合法');

    const posId = await ensurePosition(conn, raw, stock_name);

    // 1) 记 trades(S)
    await conn.execute(
      `INSERT INTO trades(position_id, stock_code, stock_name, side, qty, price, trade_time, note, created_at)
       VALUES (?,?,?,?,?,?,?,?,NOW())`,
      [posId, raw, (stock_name || raw), 'S', q, p, tt, (note || null)]
    );

    // 2) FIFO 扣减分笔
    let left = q;
    while (left > 0) {
      const [lots] = await conn.execute(
        `SELECT lot_id, qty_remaining, avg_cost
           FROM position_lots
          WHERE position_id=? AND qty_remaining>0
          ORDER BY open_time, lot_id
          LIMIT 1 FOR UPDATE`,
        [posId]
      );
      if (!lots.length) throw new Error('卖出数量超过持仓');

      const lot = lots[0];
      const closeQty = Math.min(left, Number(lot.qty_remaining));
      const realized = (p - Number(lot.avg_cost)) * closeQty;

      await conn.execute(
        `INSERT INTO lot_closures(lot_id, close_time, close_qty, close_price, realized_pnl, created_at)
         VALUES (?,?,?,?,?,NOW())`,
        [lot.lot_id, tt, closeQty, p, realized]
      );
      await conn.execute(
        `UPDATE position_lots
            SET qty_remaining = qty_remaining - ?, last_update = NOW(),
                max_price = GREATEST(COALESCE(max_price, ?), ?)
          WHERE lot_id=?`,
        [closeQty, p, p, lot.lot_id]
      );

      left -= closeQty;
    }

    // 3) 重算 positions
    await refreshPositionFromLots(conn, posId);

    await conn.commit();
    res.json({ success: true });
  } catch (e) {
    await conn.rollback();
    console.error('POST /api/trades/sell error:', e);
    res.status(500).json({ success: false, msg: e.message || '卖出失败' });
  } finally {
    conn.release();
  }
});
// ✅ 买入后自动更新锚定：
// - 如果 core_shares > 0：core_shares += 本次买入数量
// - 如果 core_shares = 0：core_shares = 买入后持仓（让它从0变成有效锚）
async function bumpCoreOnBuy(conn, positionId, buyQty){
  // 锁住 positions 行，避免并发乱写
  const [[row]] = await conn.query(
    'SELECT id, position, core_shares FROM positions WHERE id=? FOR UPDATE',
    [positionId]
  );
  if(!row) return;

  const posAfter = Number(row.position || 0);
  const core = Number(row.core_shares || 0);

  const newCore = core > 0 ? (core + Number(buyQty || 0)) : posAfter;

  await conn.query(
    'UPDATE positions SET core_shares=?, updated_at=NOW() WHERE id=?',
    [newCore, positionId]
  );
}
/* ================== 删除交易（原逻辑保留） ================== */
// DELETE /api/trades/:id
router.delete('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [tRows] = await conn.execute('SELECT * FROM trades WHERE id=? FOR UPDATE', [id]);
    if (!tRows.length) { await conn.rollback(); return res.json({ success: true }); }
    const t = tRows[0];

    // 简化回滚逻辑（生产建议做 trade->closure 的映射记录）
    if (t.side === 'B') {
      await conn.execute(
        `DELETE FROM position_lots
          WHERE position_id=? AND stock_code=? AND open_time=? AND avg_cost=? AND qty_opened=? 
          LIMIT 1`,
        [t.position_id, t.stock_code, t.trade_time, t.price, t.qty]
      );
    } else {
      await conn.execute(
        `DELETE lc FROM lot_closures lc
          JOIN position_lots l ON l.lot_id = lc.lot_id
         WHERE l.position_id=? AND l.stock_code=? AND lc.close_time=? AND lc.close_price=? AND lc.close_qty<=?`,
        [t.position_id, t.stock_code, t.trade_time, t.price, t.qty]
      );
      // 严格回补 qty 的逻辑此处略（生产需精确映射）
    }

    await conn.execute('DELETE FROM trades WHERE id=?', [id]);
    await refreshPositionFromLots(conn, t.position_id);

    await conn.commit();
    res.json({ success: true });
  } catch (e) {
    await conn.rollback();
    console.error('DELETE /api/trades/:id error:', e);
    res.status(500).json({ success: false, msg: '删除失败' });
  } finally {
    conn.release();
  }
});

/* ================== 分笔：列表 & 定向卖出 ================== */
/**
 * GET /api/positions/:code/lots
 * 列出某只股票未平分笔（qty_remaining > 0）
 * ⚠️ 挂载时需 app.use('/api/positions', router)
 */
router.get('/positions/:code/lots', async (req, res) => {
  const param = String(req.params.code || '').trim();
  if (!isCode(param)) return res.status(400).json([]);
  const raw = normalizeCode(param);

  try {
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
    res.json(rows);
  } catch (err) {
    console.error('[GET /positions/:code/lots] error:', err);
    res.status(500).json([]);
  }
});

/**
 * POST /api/lots/:lotId/sell
 * 对指定分笔卖出：写 trades(S) + 写 lot_closures + 扣减 qty_remaining + 重算 positions
 * body: { price, qty, trade_time?, note? }
 * ⚠️ 挂载时需 app.use('/api/lots', router)
 */
router.post('/lots/:lotId/sell', async (req, res) => {
  const lotId = Number(req.params.lotId);
  const { price, qty, trade_time, note } = req.body || {};

  const q = Math.floor(num(qty, 0));
  const p = num(price, null);
  const tt = trade_time ? new Date(trade_time) : new Date();
  if (!lotId || q <= 0 || !p) {
    return res.status(400).json({ success: false, error: '参数不合法' });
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
    if (!lot) throw new Error('分笔不存在');
    if (Number(lot.qty_remaining) < q) throw new Error('卖出数量超过该分笔剩余');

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
    console.error('[POST /lots/:lotId/sell] error:', err);
    res.status(500).json({ success: false, error: String(err.message || err) });
  } finally {
    conn.release();
  }
});

module.exports = router;
