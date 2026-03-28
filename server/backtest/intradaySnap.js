// server/backtest/intradaySnap.js
async function loadIntradaySnapshot(pool, code, start, end, hhmm) {
  // 1) 拿分表名（stock_quotes 里有 tabel_name 字段）
  const [[info]] = await pool.query(
    `SELECT tabel_name FROM stock_quotes WHERE stock_code=? LIMIT 1`,
    [String(code).replace(/^(sh|sz)/i, '')]
  );
  const tbl = info && info.tabel_name;
  if (!tbl || !/^[A-Za-z0-9_]+$/.test(tbl)) return [];

  // 2) 固定切点映射（按你真实有的数据）
  const cutoff = {
    '1130': '11:30:00',
    '1430': '14:30:00',
    '1445': '14:45:00',
    'close': '23:59:59'   // 当天最后一根
  }[hhmm] || '23:59:59';

  // 3) 取“当天 ≤ cutoff 的最后一根”
  const [rows] = await pool.query(`
    SELECT
      DATE(update_time) AS d,
      SUBSTRING_INDEX(MAX(CONCAT(update_time, '|', current_price)), '|', -1) AS c
    FROM \`${tbl}\`
    WHERE stock_code = ?
      AND DATE(update_time) BETWEEN ? AND ?
      AND TIME(update_time) <= ?
    GROUP BY DATE(update_time)
    ORDER BY d ASC
  `, [String(code).replace(/^(sh|sz)/i, ''), start, end, cutoff]);

  return rows
    .map(r => ({ date: r.d, close: Number(r.c) }))
    .filter(x => Number.isFinite(x.close));
}
module.exports = { loadIntradaySnapshot };
