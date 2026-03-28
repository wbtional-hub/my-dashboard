// server/routes/priceLoader.js
const dayjs = require('dayjs')

/**
 * 从 stock_quotes 取日线收盘价
 * 约定字段：
 *   - stock_quotes(stock_code, record_date, current_price, ...)
 *   - 以 current_price 作为当日收盘
 */
async function loadDaily(pool, symbol, start, end) {
  const sql = `
    SELECT DATE_FORMAT(record_date, '%Y-%m-%d') AS date,
           CAST(current_price AS DECIMAL(16,6)) AS close
    FROM stock_quotes
    WHERE stock_code = ?
      AND record_date BETWEEN ? AND ?
    ORDER BY record_date ASC
  `
  const [rows] = await pool.query(sql, [symbol, start, end])
  return rows.filter(r => r.close != null && r.close > 0)
}

/**
 * 从 15m 表 stock_quotes_15m 聚合出时间版本价
 * 约定字段：
 *   - stock_quotes_15m(stock_code, update_time DATETIME, current_price DECIMAL)
 *   - 取该交易日内 <= 指定时刻 的最后一条记录
 */
async function loadSnapshotPrice(pool, symbol, date, timeVersion) {
  const cutoff =
    timeVersion === '1130' ? '11:30:00' :
    timeVersion === '1430' ? '14:30:00' :
    timeVersion === '1450' ? '14:50:00' :
    '15:00:00'  // 收盘兜底（很少用到）

  const sql = `
    SELECT CAST(current_price AS DECIMAL(16,6)) AS p
    FROM stock_quotes_15m
    WHERE stock_code = ?
      AND DATE(update_time) = ?
      AND TIME(update_time) <= ?
    ORDER BY update_time DESC
    LIMIT 1
  `
  const [rows] = await pool.query(sql, [symbol, date, cutoff])
  return rows.length ? rows[0].p : null
}

/** timeVersion='close' 用日线，否则用 15m 聚合价 */
async function priceAt(pool, symbol, date, timeVersion) {
  if (timeVersion === 'close') {
    const sql = `
      SELECT CAST(current_price AS DECIMAL(16,6)) AS p
      FROM stock_quotes
      WHERE stock_code = ? AND record_date = ?
      LIMIT 1
    `
    const [rows] = await pool.query(sql, [symbol, date])
    return rows.length ? rows[0].p : null
  }
  return loadSnapshotPrice(pool, symbol, date, timeVersion)
}

/** 下一交易日（用 stock_quotes 推断） */
async function getNextTradingDate(pool, symbol, date) {
  const sql = `
    SELECT DATE_FORMAT(record_date, '%Y-%m-%d') AS d
    FROM stock_quotes
    WHERE stock_code = ? AND record_date > ?
    ORDER BY record_date ASC
    LIMIT 1
  `
  const [rows] = await pool.query(sql, [symbol, date])
  return rows.length ? rows[0].d : null
}

/** 交集交易日：保证候选标的都存在该日收盘价 */
async function intersectTradingDates(pool, symbols, start, end) {
  const sql = `
    SELECT DATE_FORMAT(record_date, '%Y-%m-%d') AS d
    FROM stock_quotes
    WHERE stock_code = ? AND record_date BETWEEN ? AND ?
    ORDER BY record_date ASC
  `
  const [baseRows] = await pool.query(sql, [symbols[0], start, end])
  const baseSet = new Set(baseRows.map(r => r.d))
  for (let i = 1; i < symbols.length; i++) {
    const [rows] = await pool.query(sql, [symbols[i], start, end])
    const s = new Set(rows.map(r => r.d))
    for (const d of Array.from(baseSet)) if (!s.has(d)) baseSet.delete(d)
  }
  return Array.from(baseSet).sort()
}

module.exports = {
  loadDaily,
  priceAt,
  getNextTradingDate,
  intersectTradingDates
}
