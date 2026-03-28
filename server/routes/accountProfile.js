const express = require('express');
const router = express.Router();
const pool = require('../db');
let ensureTablePromise = null;

function num(v, def = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}
function numOrNull(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function normalizePercent(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  if (n < 0) return 0;
  if (n > 100) return 100;
  return Math.round(n * 100) / 100;
}

async function ensureAccountProfileTable() {
  if (!ensureTablePromise) {
    ensureTablePromise = pool.query(
      `CREATE TABLE IF NOT EXISTS account_profile (
        id BIGINT NOT NULL DEFAULT 1,
        total_capital DECIMAL(14,2) DEFAULT NULL COMMENT '总资金',
        cash_amount DECIMAL(14,2) DEFAULT NULL COMMENT '现金',
        financing_amount DECIMAL(14,2) DEFAULT NULL COMMENT '融资资金',
        suggested_position DECIMAL(6,2) DEFAULT NULL COMMENT '建议仓位(%)',
        actual_position DECIMAL(6,2) DEFAULT NULL COMMENT '实际仓位(%)',
        created_at DATETIME NOT NULL,
        updated_at DATETIME NOT NULL,
        PRIMARY KEY (id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
    ).catch(err => {
      ensureTablePromise = null;
      throw err;
    });
  }
  await ensureTablePromise;
}

async function loadCurrentMarketValue() {
  const [rows] = await pool.query(
    `
    SELECT
      p.position,
      (
        SELECT sq.current_price
          FROM stock_quotes sq
         WHERE sq.stock_code = p.stock_code
         ORDER BY sq.update_time DESC, sq.record_date DESC
         LIMIT 1
      ) AS current_price
    FROM positions p
    WHERE p.position > 0
    `
  );
  return (rows || []).reduce((sum, row) => {
    return sum + num(row.position, 0) * num(row.current_price, 0);
  }, 0);
}

async function loadPositionConsistency() {
  const [[summaryRow] = []] = await pool.query(
    `SELECT COALESCE(SUM(position), 0) AS summary_position
       FROM positions
      WHERE position > 0`
  );
  const [[lotsRow] = []] = await pool.query(
    `SELECT COALESCE(SUM(qty_remaining), 0) AS lots_remaining
       FROM position_lots
      WHERE qty_remaining > 0`
  );
  const summaryPosition = num(summaryRow?.summary_position, 0);
  const lotsRemaining = num(lotsRow?.lots_remaining, 0);
  return {
    summary_position: summaryPosition,
    lots_remaining: lotsRemaining,
    has_position_mismatch: Math.abs(summaryPosition - lotsRemaining) > 0.0001
  };
}

async function loadAccountProfile() {
  await ensureAccountProfileTable();
  const [[row] = []] = await pool.query(
    `SELECT id, total_capital, cash_amount, financing_amount, suggested_position, actual_position,
            DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s') AS created_at,
            DATE_FORMAT(updated_at,'%Y-%m-%d %H:%i:%s') AS updated_at
       FROM account_profile
      WHERE id = 1
      LIMIT 1`
  );
  const marketValue = await loadCurrentMarketValue();
  const consistency = await loadPositionConsistency();
  const cashAmount = numOrNull(row?.cash_amount);
  const financingAmount = numOrNull(row?.financing_amount);
  const totalCapital = num(marketValue, 0) - num(financingAmount, 0) + num(cashAmount, 0);
  return {
    id: 1,
    total_capital: totalCapital,
    cash_amount: cashAmount,
    financing_amount: financingAmount,
    market_value: marketValue,
    suggested_position: numOrNull(row?.suggested_position),
    actual_position: numOrNull(row?.actual_position),
    summary_position: consistency.summary_position,
    lots_remaining: consistency.lots_remaining,
    has_position_mismatch: consistency.has_position_mismatch,
    created_at: row?.created_at || '',
    updated_at: row?.updated_at || ''
  };
}

router.get('/', async (_req, res) => {
  try {
    const data = await loadAccountProfile();
    return res.json({ success: true, data });
  } catch (err) {
    console.error('[account-profile GET] error:', err);
    return res.status(500).json({ success: false, error: 'server error' });
  }
});

router.post('/', async (req, res) => {
  try {
    await ensureAccountProfileTable();
    const cashAmount = numOrNull(req.body?.cash_amount);
    const financingAmount = numOrNull(req.body?.financing_amount);
    const suggestedPosition = normalizePercent(req.body?.suggested_position);
    const actualPosition = normalizePercent(req.body?.actual_position);

    await pool.query(
      `INSERT INTO account_profile
        (id, cash_amount, financing_amount, suggested_position, actual_position, created_at, updated_at)
       VALUES
        (1, ?, ?, ?, ?, NOW(), NOW())
       ON DUPLICATE KEY UPDATE
        cash_amount = VALUES(cash_amount),
        financing_amount = VALUES(financing_amount),
        suggested_position = VALUES(suggested_position),
        actual_position = VALUES(actual_position),
        updated_at = NOW()`,
      [cashAmount, financingAmount, suggestedPosition, actualPosition]
    );

    const data = await loadAccountProfile();
    return res.json({ success: true, message: '账户概览已保存', data });
  } catch (err) {
    console.error('[account-profile POST] error:', err);
    return res.status(500).json({ success: false, error: 'server error' });
  }
});

module.exports = router;
