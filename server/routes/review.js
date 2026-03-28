const express = require('express');
const router = express.Router();
const pool = require('../db');
const { buildCurrentActionItems, buildActionListForDate } = require('../lib/actionBoard');

function normalizeCode(code = '') {
  return String(code).trim().toLowerCase().replace(/^(sh|sz)/, '');
}
function addPrefix(code = '') {
  return /^\d{6}$/.test(code) ? (code.startsWith('6') ? `sh${code}` : `sz${code}`) : code;
}
function num(v, def = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}
function numOrNull(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function parseJsonText(v, def = []) {
  if (!v) return def;
  try {
    const parsed = JSON.parse(v);
    return parsed ?? def;
  } catch {
    return def;
  }
}
function toJsonText(v, def = []) {
  const value = v == null ? def : v;
  try {
    return JSON.stringify(value);
  } catch {
    return JSON.stringify(def);
  }
}
function cleanText(v, def = '') {
  const s = String(v ?? '').trim();
  return s || def;
}
function normalizeReviewDate(v) {
  const s = String(v ?? '').trim();
  if (!s) return todayDate();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : todayDate();
}
function resolveUserId(req) {
  if (req.session?.studyUserId) return Number(req.session.studyUserId) || 0;
  if (req.session?.userId) return Number(req.session.userId) || 0;
  const qUid = req.body?.__uid ?? req.query?.__uid;
  const header = req.headers['x-user-id'];
  const pick = qUid ?? header;
  if (pick && /^\d+$/.test(String(pick))) return Number(pick);
  return 0;
}
function todayDate() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function buildEmptyReviewBundle(reviewDate) {
  return {
    id: null,
    user_id: 0,
    review_date: normalizeReviewDate(reviewDate),
    market_status: '',
    profit_effect: '',
    market_style: '',
    difficulty: '',
    main_sector: [],
    market_summary: '',
    insight: '',
    biggest_error: '',
    biggest_error_note: '',
    correct_action: '',
    plan_type: '',
    position_strategy: '',
    allow_new_position: false,
    focus_sector: [],
    focus_stocks: [],
    system_market_conclusion: '',
    system_behavior_conclusion: '',
    system_position_risk: '',
    system_next_day_advice: '',
    ai_prompt: '',
    ai_result: '',
    created_at: '',
    updated_at: ''
  };
}
function normalizeMonth(v) {
  const s = String(v ?? '').trim();
  const m = s.match(/^(\d{4}-\d{2})/);
  if (m) return m[1];
  return todayDate().slice(0, 7);
}
function formatPct(v, digits = 2) {
  const n = Number(v);
  return Number.isFinite(n) ? `${n.toFixed(digits)}%` : '-';
}
function normalizePercentInput(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  if (n < 0) return 0;
  if (n > 100) return 100;
  return Math.round(n * 100) / 100;
}

let ensureDailyReviewActionTablePromise = null;
async function ensureDailyReviewActionTable() {
  if (!ensureDailyReviewActionTablePromise) {
    ensureDailyReviewActionTablePromise = pool.query(
      `CREATE TABLE IF NOT EXISTS daily_review_action (
        id BIGINT NOT NULL AUTO_INCREMENT,
        review_id BIGINT DEFAULT NULL,
        review_date DATE NOT NULL,
        stock_code VARCHAR(16) DEFAULT NULL,
        stock_name VARCHAR(64) DEFAULT NULL,
        action_title VARCHAR(128) NOT NULL,
        action_condition TEXT,
        action_status VARCHAR(16) NOT NULL DEFAULT 'waiting',
        action_priority VARCHAR(16) NOT NULL DEFAULT 'low',
        source_type VARCHAR(32) DEFAULT 'lot',
        created_at DATETIME NOT NULL,
        updated_at DATETIME NOT NULL,
        PRIMARY KEY (id),
        KEY idx_review_date (review_date),
        KEY idx_review_id (review_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
    ).catch((err) => {
      ensureDailyReviewActionTablePromise = null;
      throw err;
    });
  }
  await ensureDailyReviewActionTablePromise;
}

async function loadRecentQuoteSeries(stockCode, limit = 7) {
  const code = normalizeCode(stockCode);
  if (!/^\d{6}$/.test(code)) return [];
  const [rows] = await pool.query(
    `SELECT DATE_FORMAT(record_date, '%Y-%m-%d') AS record_date,
            current_price
       FROM stock_quotes
      WHERE stock_code = ?
      ORDER BY record_date DESC
      LIMIT ?`,
    [code, Number(limit) || 7]
  );
  return (rows || [])
    .map(row => ({
      record_date: row.record_date,
      current_price: num(row.current_price, NaN)
    }))
    .filter(row => Number.isFinite(row.current_price))
    .reverse();
}

async function analyzePositionJudge(item) {
  const name = cleanText(item.stock_name || item.stock_code || '该标的');
  const trend = cleanText(item.trend);
  const actionAdvice = cleanText(item.action_advice);
  const buyReason = cleanText(item.buy_reason);
  const sellReason = cleanText(item.sell_reason);
  const series = await loadRecentQuoteSeries(item.stock_code, 7);

  if (!series.length) {
    return {
      weekly_drop_pct: null,
      bear_market_flag: false,
      system_advice: `${name}暂无近一周行情数据，先按原交易计划执行，并结合买卖理由手动复核。`
    };
  }

  const latest = series[series.length - 1]?.current_price;
  const weekHigh = series.reduce((max, row) => Math.max(max, num(row.current_price, 0)), 0);
  const weeklyDropPct = weekHigh > 0 && latest > 0
    ? ((weekHigh - latest) / weekHigh) * 100
    : null;
  const isBear = Number.isFinite(weeklyDropPct) && weeklyDropPct >= 20;

  if (isBear) {
    return {
      weekly_drop_pct: weeklyDropPct,
      bear_market_flag: true,
      system_advice: `${name}近一周自高点快速回撤 ${formatPct(weeklyDropPct)}，可判定进入熊市节奏。建议优先防守，暂停抄底预期，严格按减仓、止损或退出处理。`
    };
  }

  const advice = [];
  if (trend === '走弱' && Number.isFinite(weeklyDropPct) && weeklyDropPct > 0) {
    advice.push(`${name}近一周缓慢回落 ${formatPct(weeklyDropPct)}，暂不按“快速熊市”处理`);
  } else {
    advice.push(`${name}近一周波动 ${formatPct(weeklyDropPct)}，暂未触发快速跌入熊市条件`);
  }
  if (buyReason) {
    advice.push(`先复核买入理由“${buyReason}”是否仍成立`);
  } else {
    advice.push('先补齐原始买入理由，再判断是否继续持有');
  }
  if (sellReason) {
    advice.push(`若已触发卖出理由“${sellReason}”，应执行计划，不再犹豫`);
  } else if (actionAdvice) {
    advice.push(`当前可先按“${actionAdvice}”执行，并补充明确的卖出条件`);
  } else {
    advice.push('若买入逻辑被破坏，应主动降仓或离场');
  }

  return {
    weekly_drop_pct: weeklyDropPct,
    bear_market_flag: false,
    system_advice: advice.join('；')
  };
}

function buildMarketSummary(payload) {
  const parts = [];
  if (payload.market_status) parts.push(`市场状态偏${payload.market_status}`);
  if (payload.profit_effect) parts.push(`赚钱效应${payload.profit_effect}`);
  if (payload.market_style) parts.push(`当前更偏${payload.market_style}`);
  if (Array.isArray(payload.main_sector) && payload.main_sector.length) {
    parts.push(`主线方向聚焦${payload.main_sector.join('、')}`);
  }
  if (payload.difficulty) parts.push(`今日体感${payload.difficulty}`);
  return parts.join('，');
}

function buildAutoAnalysis(payload) {
  const marketConclusion = [];
  const behaviorConclusion = [];
  const positionRisk = [];
  const nextDayAdvice = [];

  const marketStatus = cleanText(payload.market_status);
  const profitEffect = cleanText(payload.profit_effect);
  const planType = cleanText(payload.plan_type);
  const allowNew = payload.allow_new_position === 1 || payload.allow_new_position === true ? '是' : '否';
  if ((marketStatus === '偏弱' || marketStatus === '弱') && profitEffect === '差') {
    marketConclusion.push('当前市场不适合进攻，应控制仓位');
  }
  if (!marketConclusion.length && marketStatus) {
    marketConclusion.push(`当前市场整体偏${marketStatus || '中性'}，复盘时以节奏判断为主`);
  }

  const errorCounter = new Map();
  for (const item of payload.operations || []) {
    const tags = Array.isArray(item.error_tags) ? item.error_tags : [];
    for (const tag of tags) {
      errorCounter.set(tag, (errorCounter.get(tag) || 0) + 1);
    }
  }
  if ((errorCounter.get('追高') || 0) >= 2) {
    behaviorConclusion.push('今日主要问题为追高');
  }
  if ((errorCounter.get('死扛') || 0) >= 1) {
    behaviorConclusion.push('存在风控不足问题');
  }
  if (!behaviorConclusion.length) {
    behaviorConclusion.push('今日行为整体可控，继续保持先计划后操作的节奏');
  }
  for (const item of payload.position_judges || []) {
    if (item.bear_market_flag) {
      positionRisk.push(`${item.stock_name || item.stock_code || '该持仓'}近一周快速跌超 20%，按熊市防守`);
      continue;
    }
    if (item.stage === '高位' && item.trend === '走弱') {
      positionRisk.push(`${item.stock_name || item.stock_code || '该持仓'}高位走弱，需防守`);
    }
    if (item.stage === '破位') {
      positionRisk.push(`${item.stock_name || item.stock_code || '该持仓'}进入风险区，应防守`);
    }
  }
  if (!positionRisk.length) {
    positionRisk.push('当前持仓未出现明显统一风险，继续按个股节奏管理');
  }

  if ((marketStatus === '偏弱' || marketStatus === '弱') && planType === '进攻') {
    nextDayAdvice.push('市场环境与明日计划存在冲突，建议降低进攻预期');
  }
  if ((marketStatus === '偏弱' || marketStatus === '弱') && allowNew === '是') {
    nextDayAdvice.push('若市场继续偏弱，应谨慎对待新开仓');
  }
  if (!nextDayAdvice.length) {
    nextDayAdvice.push('明日按计划执行，优先做确定性，不做情绪化交易');
  }

  const banText = '严禁下跌补仓保住本金';
  if (![...marketConclusion, ...behaviorConclusion, ...positionRisk, ...nextDayAdvice].some(t => t.includes(banText))) {
    nextDayAdvice.push(banText);
  }

  return {
    marketConclusion: marketConclusion.join('；'),
    behaviorConclusion: behaviorConclusion.join('；'),
    positionRisk: positionRisk.join('；'),
    nextDayAdvice: nextDayAdvice.join('；')
  };
}

function buildReviewSummaryText(payload) {
  const ops = (payload.operations || []).map((item, idx) => {
    const tags = (item.error_tags || []).join('、') || '无';
    return `${idx + 1}. ${item.stock_name || '-'} / ${item.action_type || '-'} / 原因:${item.reason || '-'} / 位置:${item.position_level || '-'} / 结果:${item.result_eval || '-'} / 错误标签:${tags}`;
  });
  const judges = (payload.position_judges || []).map((item, idx) => {
    return `${idx + 1}. ${item.stock_name || item.stock_code || '-'} / 买入理由:${item.buy_reason || '-'} / 卖出理由:${item.sell_reason || '-'} / 阶段:${item.stage || '-'} / 趋势:${item.trend || '-'} / 建议:${item.action_advice || '-'} / 周跌幅:${item.weekly_drop_pct != null ? formatPct(item.weekly_drop_pct) : '-'} / 熊市:${item.bear_market_flag ? '是' : '否'}`;
  });

  return [
    `日期：${payload.review_date || todayDate()}`,
    `市场判断：状态=${payload.market_status || '-'}；赚钱效应=${payload.profit_effect || '-'}；风格=${payload.market_style || '-'}；主线=${(payload.main_sector || []).join('、') || '-'}；难度=${payload.difficulty || '-'}`,
    `市场摘要：${payload.market_summary || '-'}`,
    '操作复盘：',
    ...(ops.length ? ops : ['无']),
    '持仓判断：',
    ...(judges.length ? judges : ['无']),
    `今日认知：最重要认知=${payload.insight || '-'}；最大错误=${payload.biggest_error || '-'}；做对一点=${payload.correct_action || '-'}`,
    `明日计划：预期=${payload.plan_type || '-'}；仓位策略=${payload.position_strategy || '-'}；允许新开仓=${payload.allow_new_position ? '是' : '否'}；重点方向=${(payload.focus_sector || []).join('、') || '-'}；重点股票=${(payload.focus_stocks || []).join('、') || '-'}`,
    `系统自动分析：市场结论=${payload.system_market_conclusion || '-'}；操作问题=${payload.system_behavior_conclusion || '-'}；持仓风险=${payload.system_position_risk || '-'}；明日建议=${payload.system_next_day_advice || '-'}`,
    '风险提醒：严禁下跌补仓保住本金'
  ].join('\n');
}

function buildAiPrompt(payload) {
  return [
    '请你扮演A股交易复盘教练，基于以下结构化复盘内容进行分析。',
    '要求：',
    '1. 先判断市场环境与交易计划是否匹配',
    '2. 再指出今天最需要修正的行为问题',
    '3. 再评估当前持仓风险',
    '4. 最后给出明日执行建议',
    '5. 禁止给出“下跌补仓保本”或“补仓摊低成本”类建议，必须强调“严禁下跌补仓保住本金”',
    '',
    buildReviewSummaryText(payload)
  ].join('\n');
}

async function loadReviewBundle(userId, reviewDate) {
  await ensureDailyReviewActionTable();
  const reviewSql = userId > 0
    ? `SELECT id, user_id,
              DATE_FORMAT(review_date, '%Y-%m-%d') AS review_date,
              market_status, profit_effect, market_style, difficulty,
              main_sector_json, market_summary, insight, biggest_error, biggest_error_note, correct_action,
              plan_type, position_strategy, allow_new_position, focus_sector_json, focus_stocks_json,
              system_market_conclusion, system_behavior_conclusion, system_position_risk, system_next_day_advice,
              ai_prompt, ai_result,
              DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s') AS created_at,
              DATE_FORMAT(updated_at,'%Y-%m-%d %H:%i:%s') AS updated_at
         FROM daily_review
        WHERE user_id = ? AND review_date = ?
        ORDER BY id DESC
        LIMIT 1`
    : `SELECT id, user_id,
              DATE_FORMAT(review_date, '%Y-%m-%d') AS review_date,
              market_status, profit_effect, market_style, difficulty,
              main_sector_json, market_summary, insight, biggest_error, biggest_error_note, correct_action,
              plan_type, position_strategy, allow_new_position, focus_sector_json, focus_stocks_json,
              system_market_conclusion, system_behavior_conclusion, system_position_risk, system_next_day_advice,
              ai_prompt, ai_result,
              DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s') AS created_at,
              DATE_FORMAT(updated_at,'%Y-%m-%d %H:%i:%s') AS updated_at
         FROM daily_review
        WHERE review_date = ?
        ORDER BY id DESC
        LIMIT 1`;
  const reviewParams = userId > 0 ? [userId, reviewDate] : [reviewDate];
  const [rows] = await pool.query(reviewSql, reviewParams);
  if (!rows.length) return null;

  const review = rows[0];
  const [ops] = await pool.query(
    `SELECT id, stock_name, action_type, reason, position_level, result_eval, error_tags_json,
            DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s') AS created_at
       FROM daily_review_operation
      WHERE review_id = ?
      ORDER BY id ASC`,
    [review.id]
  );
  const [judges] = await pool.query(
    `SELECT id, stock_name, stock_code, buy_reason, sell_reason, stage, trend, action_advice,
            weekly_drop_pct, bear_market_flag, system_advice,
            DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s') AS created_at
       FROM daily_review_position_judge
      WHERE review_id = ?
      ORDER BY id ASC`,
    [review.id]
  );
  const [actionsRows] = await pool.query(
    `SELECT id, stock_code, stock_name, action_title, action_condition, action_status, action_priority, source_type,
            DATE_FORMAT(review_date, '%Y-%m-%d') AS review_date,
            DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s') AS created_at
       FROM daily_review_action
      WHERE review_id = ?
      ORDER BY
        CASE action_priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END,
        id ASC`,
    [review.id]
  );

  const reviewData = {
    id: review.id,
    user_id: review.user_id,
    review_date: review.review_date,
    market_status: review.market_status,
    profit_effect: review.profit_effect,
    market_style: review.market_style,
    difficulty: review.difficulty,
    main_sector: parseJsonText(review.main_sector_json, []),
    market_summary: review.market_summary || '',
    insight: review.insight || '',
    biggest_error: review.biggest_error || '',
    biggest_error_note: review.biggest_error_note || '',
    correct_action: review.correct_action || '',
    plan_type: review.plan_type || '',
    position_strategy: review.position_strategy || '',
    allow_new_position: Number(review.allow_new_position) === 1,
    focus_sector: parseJsonText(review.focus_sector_json, []),
    focus_stocks: parseJsonText(review.focus_stocks_json, []),
    system_market_conclusion: review.system_market_conclusion || '',
    system_behavior_conclusion: review.system_behavior_conclusion || '',
    system_position_risk: review.system_position_risk || '',
    system_next_day_advice: review.system_next_day_advice || '',
    ai_prompt: review.ai_prompt || '',
    ai_result: review.ai_result || '',
    created_at: review.created_at,
    updated_at: review.updated_at
  };
  const operations = (ops || []).map(item => ({
      id: item.id,
      stock_name: item.stock_name || '',
      action_type: item.action_type || '',
      reason: item.reason || '',
      position_level: item.position_level || '',
      result_eval: item.result_eval || '',
      error_tags: parseJsonText(item.error_tags_json, []),
      created_at: item.created_at
    }));
  const positions = (judges || []).map(item => ({
      id: item.id,
      stock_name: item.stock_name || '',
      stock_code: addPrefix(item.stock_code || ''),
      buy_reason: item.buy_reason || '',
      sell_reason: item.sell_reason || '',
      stage: item.stage || '',
      trend: item.trend || '',
      action_advice: item.action_advice || '',
      weekly_drop_pct: numOrNull(item.weekly_drop_pct),
      bear_market_flag: Number(item.bear_market_flag) === 1,
      system_advice: item.system_advice || '',
      created_at: item.created_at
    }));
  const actions = (actionsRows || []).map(item => ({
    id: item.id,
    stock_code: addPrefix(item.stock_code || ''),
    stock_name: item.stock_name || '',
    action_title: item.action_title || '',
    action_condition: item.action_condition || '',
    action_status: item.action_status || 'waiting',
    action_priority: item.action_priority || 'low',
    source_type: item.source_type || 'lot',
    review_date: item.review_date,
    created_at: item.created_at
  }));

  return {
    review: reviewData,
    operations,
    positions,
    actions
  };
}

router.get('/positions-snapshot', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `
      SELECT
        p.stock_code,
        p.stock_name,
        p.position,
        p.cost_price,
        (
          SELECT sq.current_price
            FROM stock_quotes sq
           WHERE sq.stock_code = p.stock_code
           ORDER BY sq.update_time DESC, sq.record_date DESC
           LIMIT 1
        ) AS current_price,
        l.lot_id,
        l.position_id,
        DATE_FORMAT(l.open_time,'%Y-%m-%d %H:%i:%s') AS open_time,
        l.avg_cost,
        l.qty_opened,
        l.qty_remaining,
        l.max_price,
        DATE_FORMAT(l.last_update,'%Y-%m-%d %H:%i:%s') AS last_update
      FROM positions p
      LEFT JOIN position_lots l
        ON l.stock_code = p.stock_code
       AND l.qty_remaining > 0
      WHERE p.position > 0
      ORDER BY p.stock_code ASC, l.open_time ASC, l.lot_id ASC
      `
    );

    const map = new Map();
    for (const row of rows || []) {
      const raw = normalizeCode(row.stock_code);
      if (!map.has(raw)) {
        map.set(raw, {
          stock_code: addPrefix(raw),
          stock_name: row.stock_name || addPrefix(raw),
          position: num(row.position, 0),
          cost_price: num(row.cost_price, 0),
          current_price: num(row.current_price, 0),
          lots: []
        });
      }
      if (row.lot_id) {
        const currentPrice = num(row.current_price, 0);
        const avgCost = num(row.avg_cost, 0);
        const pnlPct = currentPrice > 0 && avgCost > 0 ? (currentPrice - avgCost) / avgCost : 0;
        map.get(raw).lots.push({
          lot_id: row.lot_id,
          position_id: row.position_id,
          open_time: row.open_time,
          avg_cost: avgCost,
          qty_opened: num(row.qty_opened, 0),
          qty_remaining: num(row.qty_remaining, 0),
          max_price: num(row.max_price, 0),
          last_update: row.last_update,
          current_price: currentPrice,
          pnl_pct: pnlPct
        });
      }
    }

    const data = Array.from(map.values())
      .map(item => ({
        ...item,
        lots: item.lots,
        total_lot_qty: item.lots.reduce((s, lot) => s + num(lot.qty_remaining, 0), 0)
      }))
      .filter(item => item.lots.length > 0)
      .map(item => ({
        ...item,
        position: item.total_lot_qty
      }));
    const latestDate = (rows || []).reduce((acc, row) => {
      const candidate = row?.last_update ? String(row.last_update).slice(0, 10) : '';
      return candidate > acc ? candidate : acc;
    }, '');
    const summary = {
      stock_count: data.length,
      lot_count: data.reduce((s, item) => s + item.lots.length, 0),
      total_qty_remaining: data.reduce((s, item) => s + item.lots.reduce((x, lot) => x + num(lot.qty_remaining, 0), 0), 0)
    };

    return res.json({
      success: true,
      latest_date: latestDate || null,
      reminder: '严禁下跌补仓保住本金',
      summary,
      data
    });
  } catch (err) {
    console.error('[review/positions-snapshot] error:', err);
    return res.status(500).json({ success: false, error: 'server error' });
  }
});

router.get('/dates', async (req, res) => {
  try {
    const month = normalizeMonth(req.query?.month);
    const [rows] = await pool.query(
      `SELECT DATE_FORMAT(review_date, '%Y-%m-%d') AS review_date
         FROM daily_review
        WHERE DATE_FORMAT(review_date, '%Y-%m') = ?
        ORDER BY review_date ASC`,
      [month]
    );
    return res.json({
      success: true,
      dates: (rows || []).map(row => row.review_date).filter(Boolean)
    });
  } catch (err) {
    console.error('[review/dates] error:', err);
    return res.status(500).json({ success: false, dates: [] });
  }
});

router.get('/daily', async (req, res) => {
  try {
    const userId = resolveUserId(req);
    const reviewDate = normalizeReviewDate(req.query?.date);
    const bundle = await loadReviewBundle(userId, reviewDate);
    const data = bundle || {
      review: buildEmptyReviewBundle(reviewDate),
      operations: [],
      positions: [],
      actions: await buildActionListForDate(await buildCurrentActionItems(), reviewDate, todayDate())
    };
    return res.json({ success: true, data });
  } catch (err) {
    console.error('[review/daily GET] error:', err);
    return res.status(500).json({ success: false, error: 'server error' });
  }
});

router.post('/daily', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await ensureDailyReviewActionTable();
    const userId = resolveUserId(req);
    const reviewDate = normalizeReviewDate(req.body?.review_date);
    const payload = {
      review_date: reviewDate,
      market_status: cleanText(req.body?.market_status),
      profit_effect: cleanText(req.body?.profit_effect),
      market_style: cleanText(req.body?.market_style),
      difficulty: cleanText(req.body?.difficulty),
      main_sector: Array.isArray(req.body?.main_sector) ? req.body.main_sector.filter(Boolean) : [],
      market_summary: cleanText(req.body?.market_summary),
      insight: cleanText(req.body?.insight),
      biggest_error: cleanText(req.body?.biggest_error),
      biggest_error_note: cleanText(req.body?.biggest_error_note),
      correct_action: cleanText(req.body?.correct_action),
      plan_type: cleanText(req.body?.plan_type),
      position_strategy: cleanText(req.body?.position_strategy),
      allow_new_position: !!req.body?.allow_new_position,
      focus_sector: Array.isArray(req.body?.focus_sector) ? req.body.focus_sector.filter(Boolean) : [],
      focus_stocks: Array.isArray(req.body?.focus_stocks) ? req.body.focus_stocks.filter(Boolean).slice(0, 3) : [],
      operations: Array.isArray(req.body?.operations) ? req.body.operations : [],
      position_judges: Array.isArray(req.body?.position_judges) ? req.body.position_judges : [],
      ai_result: cleanText(req.body?.ai_result)
    };

    if (!payload.market_summary) {
      payload.market_summary = buildMarketSummary(payload);
    }
    payload.position_judges = await Promise.all(payload.position_judges.map(async item => {
      const judge = {
        stock_name: cleanText(item.stock_name),
        stock_code: addPrefix(item.stock_code || ''),
        buy_reason: cleanText(item.buy_reason),
        sell_reason: cleanText(item.sell_reason),
        stage: cleanText(item.stage),
        trend: cleanText(item.trend),
        action_advice: cleanText(item.action_advice)
      };
      const analysis = await analyzePositionJudge(judge);
      return {
        ...judge,
        weekly_drop_pct: analysis.weekly_drop_pct,
        bear_market_flag: !!analysis.bear_market_flag,
        system_advice: analysis.system_advice
      };
    }));
    const auto = buildAutoAnalysis(payload);
    payload.system_market_conclusion = auto.marketConclusion;
    payload.system_behavior_conclusion = auto.behaviorConclusion;
    payload.system_position_risk = auto.positionRisk;
    payload.system_next_day_advice = auto.nextDayAdvice;
    payload.ai_prompt = buildAiPrompt(payload);

    await conn.beginTransaction();

    const [exists] = await conn.query(
      `SELECT id
         FROM daily_review
        WHERE user_id = ? AND review_date = ?
        LIMIT 1
        FOR UPDATE`,
      [userId, reviewDate]
    );

    let reviewId = exists?.[0]?.id;
    if (reviewId) {
      await conn.query(
        `UPDATE daily_review
            SET market_status = ?,
                profit_effect = ?,
                market_style = ?,
                difficulty = ?,
                main_sector_json = ?,
                market_summary = ?,
                insight = ?,
                biggest_error = ?,
                biggest_error_note = ?,
                correct_action = ?,
                plan_type = ?,
                position_strategy = ?,
                allow_new_position = ?,
                focus_sector_json = ?,
                focus_stocks_json = ?,
                system_market_conclusion = ?,
                system_behavior_conclusion = ?,
                system_position_risk = ?,
                system_next_day_advice = ?,
                ai_prompt = ?,
                ai_result = ?,
                updated_at = NOW()
          WHERE id = ?`,
        [
          payload.market_status,
          payload.profit_effect,
          payload.market_style,
          payload.difficulty,
          toJsonText(payload.main_sector),
          payload.market_summary,
          payload.insight,
          payload.biggest_error,
          payload.biggest_error_note,
          payload.correct_action,
          payload.plan_type,
          payload.position_strategy,
          payload.allow_new_position ? 1 : 0,
          toJsonText(payload.focus_sector),
          toJsonText(payload.focus_stocks),
          payload.system_market_conclusion,
          payload.system_behavior_conclusion,
          payload.system_position_risk,
          payload.system_next_day_advice,
          payload.ai_prompt,
          payload.ai_result,
          reviewId
        ]
      );
    } else {
      const [ins] = await conn.query(
        `INSERT INTO daily_review
          (user_id, review_date, market_status, profit_effect, market_style, difficulty,
           main_sector_json, market_summary, insight, biggest_error, biggest_error_note, correct_action,
           plan_type, position_strategy, allow_new_position, focus_sector_json, focus_stocks_json,
           system_market_conclusion, system_behavior_conclusion, system_position_risk, system_next_day_advice,
           ai_prompt, ai_result, created_at, updated_at)
         VALUES
          (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
        [
          userId,
          reviewDate,
          payload.market_status,
          payload.profit_effect,
          payload.market_style,
          payload.difficulty,
          toJsonText(payload.main_sector),
          payload.market_summary,
          payload.insight,
          payload.biggest_error,
          payload.biggest_error_note,
          payload.correct_action,
          payload.plan_type,
          payload.position_strategy,
          payload.allow_new_position ? 1 : 0,
          toJsonText(payload.focus_sector),
          toJsonText(payload.focus_stocks),
          payload.system_market_conclusion,
          payload.system_behavior_conclusion,
          payload.system_position_risk,
          payload.system_next_day_advice,
          payload.ai_prompt,
          payload.ai_result
        ]
      );
      reviewId = ins.insertId;
    }

    await conn.query(`DELETE FROM daily_review_operation WHERE review_id = ?`, [reviewId]);
    await conn.query(`DELETE FROM daily_review_position_judge WHERE review_id = ?`, [reviewId]);
    await conn.query(`DELETE FROM daily_review_action WHERE review_id = ?`, [reviewId]);

    for (const item of payload.operations) {
      const stockName = cleanText(item.stock_name);
      const actionType = cleanText(item.action_type);
      const reason = cleanText(item.reason);
      const positionLevel = cleanText(item.position_level);
      const resultEval = cleanText(item.result_eval);
      const errorTags = Array.isArray(item.error_tags) ? item.error_tags.filter(Boolean) : [];
      if (!stockName && !actionType && !reason && !positionLevel && !resultEval && !errorTags.length) continue;
      await conn.query(
        `INSERT INTO daily_review_operation
          (review_id, stock_name, action_type, reason, position_level, result_eval, error_tags_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NOW())`,
        [reviewId, stockName, actionType, reason, positionLevel, resultEval, toJsonText(errorTags)]
      );
    }

    for (const item of payload.position_judges) {
      const stockName = cleanText(item.stock_name);
      const stockCode = normalizeCode(item.stock_code);
      const buyReason = cleanText(item.buy_reason);
      const sellReason = cleanText(item.sell_reason);
      const stage = cleanText(item.stage);
      const trend = cleanText(item.trend);
      const actionAdvice = cleanText(item.action_advice);
      const weeklyDropPct = numOrNull(item.weekly_drop_pct);
      const bearMarketFlag = item.bear_market_flag ? 1 : 0;
      const systemAdvice = cleanText(item.system_advice);
      if (!stockName && !stockCode && !buyReason && !sellReason && !stage && !trend && !actionAdvice) continue;
      await conn.query(
        `INSERT INTO daily_review_position_judge
          (review_id, stock_name, stock_code, buy_reason, sell_reason, stage, trend, action_advice, weekly_drop_pct, bear_market_flag, system_advice, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
        [reviewId, stockName, stockCode, buyReason, sellReason, stage, trend, actionAdvice, weeklyDropPct, bearMarketFlag, systemAdvice]
      );
    }

    const actionSnapshot = buildActionListForDate(await buildCurrentActionItems(), reviewDate, todayDate());
    for (const item of actionSnapshot) {
      await conn.query(
        `INSERT INTO daily_review_action
          (review_id, review_date, stock_code, stock_name, action_title, action_condition, action_status, action_priority, source_type, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
        [
          reviewId,
          reviewDate,
          normalizeCode(item.stock_code || ''),
          cleanText(item.stock_name),
          cleanText(item.action_title),
          cleanText(item.action_condition),
          cleanText(item.action_status || 'waiting'),
          cleanText(item.action_priority || 'low'),
          cleanText(item.source_type || 'lot')
        ]
      );
    }

    await conn.commit();
    const data = await loadReviewBundle(userId, reviewDate) || {
      review: buildEmptyReviewBundle(reviewDate),
      operations: [],
      positions: [],
      actions: []
    };
    return res.json({
      success: true,
      message: '保存成功',
      reminder: '严禁下跌补仓保住本金',
      data
    });
  } catch (err) {
    await conn.rollback();
    console.error('[review/daily POST] error:', err);
    return res.status(500).json({ success: false, error: 'server error' });
  } finally {
    conn.release();
  }
});

module.exports = router;
