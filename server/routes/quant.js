// server/routes/quant.js
const express = require('express');
const router  = express.Router();
const pool    = require('../db');

// 小工具
function jstr(obj) { try { return JSON.stringify(obj || null); } catch { return 'null'; } }
function parseNum(x, d=0) { const n = Number(x); return Number.isFinite(n) ? n : d; }

// ========= 策略列表 =========
// GET /api/quant/strategies  -> [{id,name,time_version,created_at}, ...]
router.get('/strategies', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, name, time_version, created_at
         FROM quant_strategy
        ORDER BY id DESC
        LIMIT 200`
    );
    res.json(rows);
  } catch (e) {
    console.error('[quant/strategies:list]', e);
    res.status(500).json([]);
  }
});

// ========= 策略详情 =========
// GET /api/quant/strategies/:id
router.get('/strategies/:id', async (req, res) => {
  const id = parseNum(req.params.id);
  if (!id) return res.status(400).json({ error: 'bad id' });
  try {
    const [[s]] = await pool.query(`SELECT * FROM quant_strategy WHERE id=?`, [id]);
    const [conds] = await pool.query(`SELECT * FROM quant_strategy_condition WHERE strategy_id=? ORDER BY side, ord, id`, [id]);
    res.json({ strategy: s || null, conditions: conds || [] });
  } catch (e) {
    console.error('[quant/strategies:detail]', e);
    res.status(500).json({ error: 'db error' });
  }
});

// ========= 新增策略 =========
// POST /api/quant/strategies { name, params: {...} }
router.post('/strategies', async (req, res) => {
  const { name, params } = req.body || {};
  if (!name || !params) return res.status(400).json({ error: 'missing name/params' });

  // 解构右侧表单传来的参数（与你的 UI 一一对应）
  const p = params || {};
  const now = new Date();
  const created_at = new Date(now.getTime() - now.getTimezoneOffset()*60000)  // to local datetime string
    .toISOString().slice(0,19).replace('T',' ');

  // 动量参数（每类可单独一套）
  const momentumParams = {
    m1: { n: parseNum(p?.momentum?.m1?.n, 20) },
    m2: { n: parseNum(p?.momentum?.m2?.n, 20) },
    m3: { n: parseNum(p?.momentum?.m3?.n, 20), m: parseNum(p?.momentum?.m3?.m, 3) },
    m4: { n: parseNum(p?.momentum?.m4?.n, 3),  m: parseNum(p?.momentum?.m4?.m, 20) },
    m5: { n: parseNum(p?.momentum?.m5?.n, 3),  A: parseNum(p?.momentum?.m5?.A, 20), m: parseNum(p?.momentum?.m5?.m, 3) }
  };

  const sql = `
    INSERT INTO quant_strategy
      (name, direction, rebalance_freq, week_day, month_day, t_mode, 
       min_hold_days, min_hold_unit,
       timing_enabled, timing_index, timing_compare, timing_ma_days, timing_all,
       rank_hold_from, rank_hold_to, rank_force_exit, rank_top_k, momentum_type, momentum_params,
       trade_mode, cost_bps, slip_bps,
       time_version, fallback_bond, candidates_json, exclude_json,
       created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `;
  const args = [
    String(name).slice(0,100),
    p.direction || 'long',
    p.rebalance?.freq || 'daily',
    p.rebalance?.weekDay || null,
    p.rebalance?.monthDay || null,
    p.tMode || 'T',
    parseNum(p.minHold?.days ?? p.minHoldDays, 1),
    p.minHold?.unit || p.minHoldUnit || 'natural',
    p.timing?.enabled ? 1 : 0,
    p.timing?.index || null,
    (p.timing?.compare === '<') ? '<' : '>',
    parseNum(p.timing?.maDays ?? 200, 200),
    (p.timing?.allParticipate ?? p.timingAll ?? true) ? 1 : 0,
    parseNum(p.ranking?.rangeFrom ?? p.rank?.from ?? 1, 1),
    parseNum(p.ranking?.rangeTo   ?? p.rank?.to   ?? 1, 1),
    p.ranking?.forceExitIfRankOut ? 1 : 0,
    parseNum(p.ranking?.topK ?? 1, 1),
    parseNum(p.ranking?.momentumType ?? p.momentumType ?? 1, 1),
    jstr(momentumParams),
    p.tradeMode || 'split',
    parseNum(p.costBps, 0),
    parseNum(p.slipBps, 0),
    p.timeVersion || 'close',
    p.fallbackBond || null,
    jstr(Array.isArray(p.candidates) ? p.candidates : []),
    jstr(Array.isArray(p.timing?.exclude) ? p.timing.exclude : []),
    created_at
  ];

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [ret] = await conn.query(sql, args);
    const strategyId = ret.insertId;

    // 条件：开仓 + 平仓
    const openConds = Array.isArray(p.openConds) ? p.openConds : (p.openConditions || []);
    const closeConds= Array.isArray(p.closeConds)? p.closeConds: (p.closeConditions||[]);

    const insertCond = async (side, arr) => {
      for (let i=0;i<arr.length;i++){
        const c = arr[i];
        await conn.query(
          `INSERT INTO quant_strategy_condition
             (strategy_id, side, type_key, params_json, ord, created_at)
           VALUES (?,?,?,?,?,?)`,
          [strategyId, side, c.key, jstr(c.params), i, created_at]
        );
      }
    };
    await insertCond('open',  openConds);
    await insertCond('close', closeConds);

    await conn.commit();
    res.json({ success: true, id: strategyId });
  } catch (e) {
    await conn.rollback();
    console.error('[quant/strategies:create]', e);
    res.status(500).json({ success: false, error: 'db error' });
  } finally {
    conn.release();
  }
});

// ========= 预览（占位版）=========
// POST /api/quant/preview { ...payload from UI... }
router.post('/preview', async (req, res) => {
  try {
    // 这里先返回一个壳结构，便于前端打通流程。
    // 将来你需要时，我再把回测逻辑接上（基于 15 分钟数据 + timeVersion）。
    const today = new Date();
    const mkDate = (d) => (new Date(today.getTime() - d*86400000)).toISOString().slice(0,10);
    const equity = Array.from({length: 30}, (_,i)=> ({
      date: mkDate(30 - i),
      equity: 1 + i*0.002  // 纯示例线
    }));
    const panel = {
      stats: {
        recent1m: 0.03, recentQ: 0.06, recentH: 0.10, recent1y: 0.12,
        total: 0.25, annual: 0.18, maxDD: -0.08, curDD: -0.02
      },
      yearly: [
        { year: 2025, count: 6, winRate: '66%', return: 0.12, avgHoldDays: 15 },
        { year: 2024, count: 12, winRate: '58%', return: 0.21, avgHoldDays: 12 },
      ],
      last10Trades: [
        { date: mkDate(3),  symbol: '510300', action:'BUY',  price: 4.51, pnl: 0.012 },
        { date: mkDate(10), symbol: '510500', action:'SELL', price: 7.12, pnl: -0.004 },
      ],
      last10Equity: equity.slice(-10)
    };
    res.json({ equity, panel });
  } catch (e) {
    console.error('[quant/preview]', e);
    res.status(500).json({ error: 'db error' });
  }
});

module.exports = router;
