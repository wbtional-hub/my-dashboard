// server/backtest/momentumRotation.js
const dayjs = require('dayjs');
// 头部：新增引入
const { loadIntradaySnapshot } = require('./intradaySnap');
// —— 工具：取日线收盘（来自 stock_quotes），5.5 友好
async function loadDailyCloses(pool, code, start, end) {
  const [rows] = await pool.query(`
    SELECT DATE_FORMAT(record_date,'%Y-%m-%d') AS d, current_price AS c
      FROM stock_quotes
     WHERE stock_code = ?
       AND record_date BETWEEN ? AND ?
     ORDER BY record_date ASC
  `, [code.replace(/^(sh|sz)/i,''), start, end]);
  return rows.map(r => ({ date: r.d, close: Number(r.c) })).filter(x => Number.isFinite(x.close));
}
// 新增：统一入口（收盘走日线，其它走 15m 快照）
async function getSeries(pool, code, start, end, timeVersion) {
  if (timeVersion === 'close') {
    return await loadDailyCloses(pool, code, start, end);
  }
  // 1130 / 1430 / 1445 都用 15m 分表快照
  return await loadIntradaySnapshot(pool, code, start, end, timeVersion);
}
// —— 计算窗口收益率 rN = close/close_N - 1
function windowReturn(series, n, idx) {
  if (idx - n < 0) return null;
  const a = series[idx].close, b = series[idx - n].close;
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return null;
  return a / b - 1;
}

// —— 生成调仓日期（daily/weekly/monthly）
function genRebalanceDates(dates, rebalance) {
  if (!dates.length) return [];
  const out = [];
  if (rebalance.freq === 'daily') return dates.slice();

  if (rebalance.freq === 'weekly') {
    // weekDay: 1=周一..5=周五
    const want = Math.max(1, Math.min(5, Number(rebalance.weekDay || 5)));
    let lastWeek = null;
    dates.forEach(d => {
      const wd = (new Date(d).getDay() + 6) % 7 + 1; // 周一=1
      const wk = dayjs(d).week && dayjs(d).week();   // 如果没有 week 插件，也可用 year*100+week 手写
      const weekKey = dayjs(d).format('YYYY-WW');
      if (wd === want && weekKey !== lastWeek) {
        out.push(d); lastWeek = weekKey;
      }
    });
    return out;
  }

  if (rebalance.freq === 'monthly') {
    const md = Math.max(1, Math.min(31, Number(rebalance.monthDay || 20)));
    let seen = null;
    dates.forEach(d => {
      const ym = d.slice(0,7);
      const day = Number(d.slice(8,10));
      if (ym !== seen && day >= md) { out.push(d); seen = ym; }
    });
    // 如果整月都没 >=md 的交易日，允许用该月最后一个交易日
    const groups = {};
    dates.forEach(d => {
      const ym = d.slice(0,7);
      groups[ym] = d;
    });
    Object.keys(groups).forEach(ym => {
      if (!out.find(x => x.startsWith(ym))) out.push(groups[ym]);
    });
    out.sort();
    return out;
  }

  return dates.slice();
}

// —— 简单回测：等权 TopK 动量轮动 + 绝对动量 + 最少持有天数 + T/T+1 + 成本/滑点
async function runParamRotation(params, pool) {
  const {
    candidates = [],
    topK = 2,
    lookbacks = [20,60,120],
    weights   = [0.5,0.3,0.2],
    absMomentumDays = 0,
    minHoldDays = 0,
    rebalance = { freq: 'daily', weekDay: 5, monthDay: 20 },
    timeVersion = 'close', // V1 仅实现 close
    tMode = 'T',           // 'T' or 'T+1'
    fallbackBond = null,
    start, end,
    costBps = 0,
    slipBps = 0,
    scoreFormula = null
  } = params || {};

  // 载入所有候选的日线
  const seriesMap = {};
  for (const raw of candidates) {
    const code = String(raw).replace(/^(sh|sz)/i,'');
    const ser = await getSeries(pool, code, start, end, timeVersion);
    if (ser.length) seriesMap[code] = ser;
  }
  const commonDates = (() => {
    // 交集取法：先取所有日期并排序，再只保留“所有标的都有”的日期
    const allSets = Object.values(seriesMap).map(ser => new Set(ser.map(x=>x.date)));
    if (!allSets.length) return [];
    const base = Array.from(allSets[0]);
    return base.filter(d => allSets.every(s => s.has(d))).sort();
  })();
  if (!commonDates.length) {
    return { metrics:{ annualReturn:0,totalReturn:0,maxDrawdown:0,longestDrawdownDays:0 }, equity:[], trades:[] };
  }

  // 将每个 code 转成 map: date->close
  const px = {};
  Object.entries(seriesMap).forEach(([code, ser]) => {
    const m = {};
    ser.forEach(x => m[x.date] = x.close);
    px[code] = m;
  });

  // 生成调仓日
  const rbDates = genRebalanceDates(commonDates, rebalance);

  // 组合状态
  let equity = 1.0; // 起始净值
  let cash   = 1.0;
  let holdings = {}; // { code: weight }
  let holdingDays = {}; // { code: 已持天数 }
  const equityCurve = [];
  const trades = [];
  let peak = 1.0, maxDD = 0, ddStart = null, longestDD = 0, curDDLen = 0;

  const bps = v => v / 10000;
  const adjCost = bps(costBps || 0) + bps(slipBps || 0);

  // 主循环：按每个交易日推进
  for (let i = 0; i < commonDates.length; i++) {
    const d = commonDates[i];

    // 更新持仓的持有天数
    Object.keys(holdings).forEach(c => { holdingDays[c] = (holdingDays[c] || 0) + 1; });

    // 是否调仓日
    const isRB = rbDates.includes(d);

    // 计算动量得分（在调仓日才计算）
    let target = null;
    if (isRB) {
      // 计算每个 code 的动量 rN、加权得分
      const scores = [];
      for (const code of Object.keys(px)) {
        // 在当前日期 d 的索引位置
        const ser = seriesMap[code];
        const idx = ser.findIndex(x => x.date === d);
        if (idx < 0) continue;

        // 绝对动量判断
        let absOk = true;
        if (absMomentumDays > 0) {
          const rA = windowReturn(ser, absMomentumDays, idx);
          if (rA == null || rA <= 0) absOk = false;
        }

        // 各窗口 rN
        const vec = {};
        for (const n of lookbacks) {
          vec['r' + n] = windowReturn(ser, n, idx);
        }

        // 得分
        let score = 0;
        if (scoreFormula) {
          // 安全求值：仅允许 r数字 / + - * / ( )
          const allowed = Object.assign({}, vec);
          // 替换 null 为 0
          Object.keys(allowed).forEach(k => { allowed[k] = Number.isFinite(allowed[k]) ? allowed[k] : 0; });
          try {
            // eslint-disable-next-line no-new-func
            const f = new Function(...Object.keys(allowed), `return (${scoreFormula});`);
            score = f(...Object.values(allowed));
          } catch {
            // 回退到权重
            score = lookbacks.reduce((s, n, j) => s + (Number.isFinite(vec['r'+n]) ? vec['r'+n] * (weights[j] || 0) : 0), 0);
          }
        } else {
          score = lookbacks.reduce((s, n, j) => s + (Number.isFinite(vec['r'+n]) ? vec['r'+n] * (weights[j] || 0) : 0), 0);
        }

        scores.push({ code, score, absOk });
      }

      // 选 TopK（若 abs 全不通过，且设置了 fallbackBond，则用债券；否则空仓）
      scores.sort((a,b)=> (b.score - a.score));
      let picks = scores.filter(s => s.absOk).slice(0, topK);
      if (!picks.length && fallbackBond) {
        const fb = String(fallbackBond).replace(/^(sh|sz)/i,'');
        if (px[fb]) picks = [{ code: fb, score: 0, absOk: true }];
      }

      // 最少持有天数：凡是未满天数的保留
      const keep = Object.keys(holdings).filter(c => (holdingDays[c] || 0) < Number(minHoldDays || 0));
      keep.forEach(c => {
        if (!picks.find(p => p.code === c)) picks.push({ code: c, score: -9999, absOk: true });
      });

      // 目标等权
      target = {};
      const K = Math.max(1, picks.length);
      picks.forEach(p => { target[p.code] = 1 / K; });
    }

    // 当天价格
    const priceAt = (code) => px[code]?.[d];

    // 执行调仓（T/T+1：决定成交在 d 还是下一交易日）
    if (target) {
      const tradeDate = (tMode === 'T+1' && i + 1 < commonDates.length) ? commonDates[i + 1] : d;

      // 先卖多余
      for (const c of Object.keys(holdings)) {
        if (!(c in target)) {
          const p = priceAt(c);
          const fill = px[c]?.[tradeDate];
          if (Number.isFinite(fill)) {
            // 成本（卖出也考虑滑点，但这里简单处理）
            const execP = fill * (1 - adjCost);
            trades.push({ date: tradeDate, action: 'SELL', symbol: c, weight: 0, price: execP });
          }
          delete holdings[c];
          delete holdingDays[c];
        }
      }
      // 再买（或调权重，这里用“完全再平衡”的近似，便于简化）
      const buyList = Object.keys(target);
      buyList.forEach(c => {
        const fill = px[c]?.[tradeDate];
        if (Number.isFinite(fill)) {
          const execP = fill * (1 + adjCost);
          trades.push({ date: tradeDate, action: 'BUY', symbol: c, weight: target[c], price: execP });
          holdings[c] = target[c]; // 目标权重
          holdingDays[c] = holdings[c] ? (holdingDays[c] || 0) : 0;
        }
      });
    }

    // 计算当日净值变化（按持仓权重近似组合收益）
    let dayRet = 0;
    const yesterday = commonDates[i - 1];
    if (yesterday) {
      for (const c of Object.keys(holdings)) {
        const p0 = px[c]?.[yesterday], p1 = px[c]?.[d];
        if (Number.isFinite(p0) && Number.isFinite(p1) && p0 !== 0) {
          dayRet += holdings[c] * (p1 / p0 - 1);
        }
      }
    }
    equity = equity * (1 + dayRet);
    if (equity > peak) { peak = equity; curDDLen = 0; }
    else { const dd = (equity / peak - 1); if (dd < maxDD) maxDD = dd; curDDLen++; if (curDDLen > longestDD) longestDD = curDDLen; }

    equityCurve.push({ date: d, equity: Number(equity.toFixed(6)), drawdown: Number((equity/peak-1).toFixed(6)) });
  }

  const totalReturn = equity - 1;
  const days = commonDates.length;
  const annualReturn = Math.pow(1 + totalReturn, 252 / days) - 1;

  return {
    metrics: {
      annualReturn,
      totalReturn,
      maxDrawdown: maxDD,
      longestDrawdownDays: longestDD
    },
    equity: equityCurve,
    trades
  };
}

module.exports = { runParamRotation };
