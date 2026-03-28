// server/routes/strategies.js
const express = require('express');
const router = express.Router();
const pool = require('../db');

// --- utils ---
const J = {
  parse(s, dflt = null) { try { return s ? JSON.parse(s) : dflt; } catch { return dflt; } },
  str(v) { return JSON.stringify(v ?? null); }
};
const b2i = (b) => (b ? 1 : 0);

// 组装前端需要的 params 结构（把一行 DB 记录还原成表单）
function rowToParams(r) {
  // 兼容：如果 momentum_params 是 {m1..m5} 整套，就取当前 type 对应的那个；否则就当成已是活动动量参数
  let mp = J.parse(r.momentum_params, {}) || {};
  if (mp.m1 || mp.m2 || mp.m3 || mp.m4 || mp.m5) {
    const key = 'm' + String(r.momentum_type || 1);
    mp = mp[key] || {};
  }

  // 择时排除优先用 timing_exclude_json，没有就 fallback exclude_json
  const exclude = J.parse(r.timing_exclude_json, J.parse(r.exclude_json, [])) || [];

  return {
    timeVersion: r.time_version || 'close',
    direction  : r.direction || 'long',
    tMode      : r.t_mode || 'T',
    rebalance  : {
      freq    : r.rebalance_freq || 'daily',
      weekDay : r.week_day ?? 5,
      monthDay: r.month_day ?? 20,
    },
    minHold: { days: Number(r.min_hold_days || 1), unit: r.min_hold_unit || 'natural' },
    fallbackBond: r.fallback_bond || null,

    candidates: J.parse(r.candidates_json, []) || [],

    timing: {
      enabled       : !!r.timing_enabled,
      index         : r.timing_index || '000300',
      compare       : r.timing_compare || '>',
      maDays        : Number(r.timing_ma_days || 200),
      allParticipate: !!r.timing_all,
      exclude       : exclude,
    },

    ranking: {
      rangeFrom: Number(r.rank_hold_from || 1),
      rangeTo  : Number(r.rank_hold_to   || 1),
      forceExitIfRankOut: !!r.rank_force_exit,
      topK     : Number(r.rank_top_k || 1),
      momentumType  : String(r.momentum_type || 1),
      momentumParams: mp,
    },

    tradeMode: r.trade_mode || 'split',
    openConds : J.parse(r.open_conds_json, []) || [],
    closeConds: J.parse(r.close_conds_json, []) || [],

    costBps: Number(r.cost_bps || 0),
    slipBps: Number(r.slip_bps || 0),
  };
}

// 把前端的 params 映射到 DB 列（INSERT/UPDATE 使用）
function paramsToCols(name, p) {
  const freq = p?.rebalance?.freq || 'daily';
  const weekDay  = freq === 'weekly'  ? (p?.rebalance?.weekDay ?? null)  : null;
  const monthDay = freq === 'monthly' ? (p?.rebalance?.monthDay ?? null) : null;

  const mType = parseInt(p?.ranking?.momentumType, 10) || 1;
  const mParams = p?.ranking?.momentumParams || {};

  const allP = !!p?.timing?.allParticipate;
  const excl = allP ? [] : (p?.timing?.exclude || []);

  return {
    name,
    direction       : p?.direction || 'long',
    rebalance_freq  : freq,
    week_day        : weekDay,
    month_day       : monthDay,
    t_mode          : p?.tMode || 'T',
    min_hold_days   : Number(p?.minHold?.days || 1),
    min_hold_unit   : p?.minHold?.unit || 'natural',
    timing_enabled  : b2i(!!p?.timing?.enabled),
    timing_index    : p?.timing?.index || '000300',
    timing_compare  : p?.timing?.compare || '>',
    timing_ma_days  : Number(p?.timing?.maDays || 200),
    timing_all      : b2i(allP),
    rank_hold_from  : Number(p?.ranking?.rangeFrom || 1),
    rank_hold_to    : Number(p?.ranking?.rangeTo   || 1),
    rank_force_exit : b2i(!!p?.ranking?.forceExitIfRankOut),
    rank_top_k      : Number(p?.ranking?.topK || 1),
    momentum_type   : mType,
    momentum_params : J.str(mParams),
    trade_mode      : p?.tradeMode || 'split',
    cost_bps        : Number(p?.costBps || 0),
    slip_bps        : Number(p?.slipBps || 0),
    time_version    : p?.timeVersion || 'close',
    fallback_bond   : p?.fallbackBond || null,
    candidates_json : J.str(p?.candidates || []),
    timing_exclude_json: J.str(excl),
    open_conds_json : J.str(p?.openConds || []),
    close_conds_json: J.str(p?.closeConds || []),
  };
}

// ========== 列表 ==========
router.get('/', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, name, time_version, created_at, updated_at
         FROM quant_strategy
        ORDER BY id DESC`
    );
    res.json(rows.map(r => ({
      id: r.id,
      name: r.name,
      time_version: r.time_version || 'close',
      created_at: r.created_at,
      updated_at: r.updated_at,
    })));
  } catch (e) {
    console.error('[strategies] list error:', e);
    res.status(500).json({ error: 'DB error' });
  }
});

// ========== 详情 ==========
router.get('/:id', async (req, res) => {
  const id = +req.params.id;
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Bad id' });
  try {
    const [rows] = await pool.query(`SELECT * FROM quant_strategy WHERE id=? LIMIT 1`, [id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    const r = rows[0];
    res.json({
      id: r.id,
      name: r.name,
      params: rowToParams(r),
      created_at: r.created_at,
      updated_at: r.updated_at,
    });
  } catch (e) {
    console.error('[strategies] detail error:', e);
    res.status(500).json({ error: 'DB error' });
  }
});

// ========== 新建 ==========
router.post('/', async (req, res) => {
  const { name, params } = req.body || {};
  if (!name || !params) return res.status(400).json({ error: 'Missing name/params' });
  try {
    const c = paramsToCols(name, params);

    const sql = `
      INSERT INTO quant_strategy
      (name, direction, rebalance_freq, week_day, month_day, t_mode,
       min_hold_days, min_hold_unit,
       timing_enabled, timing_index, timing_compare, timing_ma_days, timing_all,
       rank_hold_from, rank_hold_to, rank_force_exit, rank_top_k,
       momentum_type, momentum_params,
       trade_mode, cost_bps, slip_bps,
       time_version, fallback_bond,
       candidates_json, timing_exclude_json, open_conds_json, close_conds_json,
       created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, NOW())
    `;
    const paramsArr = [
      c.name, c.direction, c.rebalance_freq, c.week_day, c.month_day, c.t_mode,
      c.min_hold_days, c.min_hold_unit,
      c.timing_enabled, c.timing_index, c.timing_compare, c.timing_ma_days, c.timing_all,
      c.rank_hold_from, c.rank_hold_to, c.rank_force_exit, c.rank_top_k,
      c.momentum_type, c.momentum_params,
      c.trade_mode, c.cost_bps, c.slip_bps,
      c.time_version, c.fallback_bond,
      c.candidates_json, c.timing_exclude_json, c.open_conds_json, c.close_conds_json,
    ];

    const [ret] = await pool.query(sql, paramsArr);
    res.json({ success: true, id: ret.insertId });
  } catch (e) {
    console.error('[strategies] create error:', e);
    res.status(500).json({ error: 'DB error' });
  }
});

module.exports = router;
