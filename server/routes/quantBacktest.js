// server/routes/quantBacktest.js
const router = require('express').Router()
const dayjs = require('dayjs')
const { Parser } = require('expr-eval')
const pool = require('../db')
const {
  loadDaily,
  priceAt,
  getNextTradingDate,
  intersectTradingDates
} = require('./priceLoader')

/* ---------- 工具：默认动量打分 ---------- */
function momentumScore(series, idx, lookbacks = [20,60,120], weights = [0.5,0.3,0.2]) {
  let score = 0, wsum = 0
  for (let i = 0; i < lookbacks.length; i++) {
    const lb = lookbacks[i], w = weights[i] || 0
    if (idx - lb < 0) return null
    const prev = series[idx - lb].close, now = series[idx].close
    if (prev <= 0 || now <= 0) return null
    score += w * ((now / prev) - 1); wsum += w
  }
  return wsum > 0 ? score / wsum : null
}

/* ---------- 工具：构造 rN / maN 特征 ---------- */
function buildFeatures(series, idx, needNs = [20,60,120]) {
  const f = {}
  for (const N of needNs) {
    const j = idx - N
    if (j >= 0) {
      const prev = series[j].close, now = series[idx].close
      f[`r${N}`] = prev > 0 ? (now / prev - 1) : null
      // maN
      let sum = 0, ok = true
      for (let k = idx - N + 1; k <= idx; k++) {
        if (k < 0 || series[k].close == null) { ok = false; break }
        sum += Number(series[k].close)
      }
      f[`ma${N}`] = ok ? (sum / N) : null
    } else {
      f[`r${N}`] = null
      f[`ma${N}`] = null
    }
  }
  return f
}

/* ---------- 工具：按自定义公式打分 ---------- */
function scoreByFormula(formulaStr, features) {
  const parser = new Parser({
    operators: {
      // 仅允许基础四则 + 幂 + 比较 + 三角/abs/log 等常用函数（默认集）
      // 不开放自定义函数、属性访问
      add: true, concatenate: false, conditional: true
    }
  })
  const expr = parser.parse(formulaStr)
  const val = expr.evaluate(features)
  return (Number.isFinite(val) ? Number(val) : null)
}

/* ---------- 指标 ---------- */
function metricsFromEquity(equity) {
  if (!equity.length) return { totalReturn:0, annualReturn:0, maxDrawdown:0, longestDrawdownDays:0 }
  const first = equity[0].equity, last = equity.at(-1).equity
  const totalReturn = last / first - 1
  const years = Math.max(1e-9, (dayjs(equity.at(-1).date) - dayjs(equity[0].date)) / (365*24*3600*1000))
  const annualReturn = Math.pow(1 + totalReturn, 1/years) - 1
  let peak = -Infinity, maxDD = 0, longestDD = 0, ddStart = null
  for (const p of equity) {
    if (p.equity > peak) { peak = p.equity; ddStart = p.date }
    const dd = (p.equity - peak) / peak
    if (dd < maxDD) maxDD = dd
    if (dd < 0) {
      const ddDays = dayjs(p.date).diff(dayjs(ddStart), 'day')
      if (ddDays > longestDD) longestDD = ddDays
    }
  }
  return { totalReturn, annualReturn, maxDrawdown: maxDD, longestDrawdownDays: longestDD }
}

/* ---------- 生成调仓日 ---------- */
function* rebalanceDates(allDates, cfg) {
  const freq = cfg?.freq || 'daily'
  if (freq === 'daily') { for (const d of allDates) yield d; return }
  if (freq === 'weekly') {
    const wd = cfg.weekDay || 5
    for (const d of allDates) if (dayjs(d).day() === wd) yield d
    return
  }
  if (freq === 'monthly') {
    const md = cfg.monthDay || 20
    for (const d of allDates) if (dayjs(d).date() === md) yield d
  }
}

/* ---------- 回测主体 ---------- */
async function runBacktest(params) {
  const {
    candidates, lookbacks, weights, absMomentumDays = 120, topK = 2,
    minHoldDays = 0, rebalance = { freq: 'daily' }, timeVersion = 'close',
    tMode = 'T', fallbackBond = null, start, end, costBps = 0, slipBps = 0,
    scoreFormula // ★ 自定义公式（可选）
  } = params

  if (!Array.isArray(candidates) || candidates.length === 0) {
    throw new Error('candidates is empty')
  }

  // 拉日线
  const seriesMap = {}
  for (const s of candidates) seriesMap[s] = await loadDaily(pool, s, start, end)
  if (fallbackBond && !seriesMap[fallbackBond]) seriesMap[fallbackBond] = await loadDaily(pool, fallbackBond, start, end)

  // 日期交集
  const allDates = await intersectTradingDates(pool, candidates, start, end)
  if (!allDates.length) return { equity: [], trades: [], metrics: metricsFromEquity([]) }

  let equity = [], trades = [], pos = [], unit = 1.0
  const slipCost = (costBps + slipBps) / 10000
  const canExit = (sym, date) => {
    const p = pos.find(x => x.symbol === sym); if (!p) return false
    return dayjs(date).diff(dayjs(p.entryDate), 'day') >= minHoldDays
  }
  const nextTradeDate = async (d) => getNextTradingDate(pool, candidates[0], d)
  const markToMarket = async (date) => {
    let sum = 0
    for (const p of pos) {
      const px = await priceAt(pool, p.symbol, date, timeVersion)
      const val = px ? (px / p.entryPrice) * p.weight : p.weight
      sum += val
    }
    equity.push({ date, equity: unit * sum })
  }

  // 预解析“需要的N”集合（比如 r20、ma60 -> 20、60）
  const needNs = new Set([20,60,120])
  if (scoreFormula) {
    const matched = String(scoreFormula).match(/\b(?:r|ma)(\d{1,3})\b/gi) || []
    for (const token of matched) {
      const N = Number(token.replace(/[^\d]/g, ''))
      if (N > 0 && N <= 400) needNs.add(N)
    }
  }

  for (const d of rebalanceDates(allDates, rebalance)) {
    const idx = seriesMap[candidates[0]].findIndex(r => r.date === d)
    if (idx < 0) continue

    // 打分：自定义公式优先；否则默认动量
    const scored = []
    for (const s of candidates) {
      const srs = seriesMap[s]
      let sc = null

      if (scoreFormula) {
        const f = buildFeatures(srs, idx, [...needNs])
        // 绝对动量过滤（如果配置 >0 则强制 r_abs > 0）
        let absOk = true
        if (absMomentumDays > 0) {
          const j = idx - absMomentumDays
          absOk = j >= 0 ? (srs[idx].close / srs[j].close - 1) > 0 : false
        }
        if (!absOk) continue

        sc = scoreByFormula(scoreFormula, f)
      } else {
        sc = momentumScore(srs, idx, lookbacks, weights)
        if (absMomentumDays > 0) {
          const j = idx - absMomentumDays
          const absOk = j >= 0 ? (srs[idx].close / srs[j].close - 1) > 0 : false
          if (!absOk) sc = null
        }
      }

      if (sc == null) continue
      scored.push({ symbol: s, score: sc })
    }

    scored.sort((a,b) => b.score - a.score)
    let picks = scored.slice(0, topK).map(x => x.symbol)
    if (picks.length === 0 && fallbackBond) picks = [fallbackBond]

    const target = picks.map(s => ({ symbol: s, weight: 1 / picks.length }))
    const targetSet = new Set(picks)
    const toSell = pos.filter(p => !targetSet.has(p.symbol) && canExit(p.symbol, d))
    const heldSet = new Set(pos.map(x => x.symbol))
    const toBuy = target.filter(t => !heldSet.has(t.symbol))

    if (tMode === 'T') {
      for (const s of toSell) {
        const price = await priceAt(pool, s.symbol, d, timeVersion); if (!price) continue
        unit *= (price / s.entryPrice) * (1 - slipCost)
        trades.push({ date: d, action: 'SELL', symbol: s.symbol, weight: 0, price })
      }
      pos = pos.filter(p => !toSell.some(s => s.symbol === p.symbol))
      for (const t of toBuy) {
        const price = await priceAt(pool, t.symbol, d, timeVersion); if (!price) continue
        pos.push({ symbol: t.symbol, weight: t.weight, entryDate: d, entryPrice: price })
        trades.push({ date: d, action: 'BUY', symbol: t.symbol, weight: t.weight, price })
      }
      await markToMarket(d)
    } else {
      const nd = await nextTradeDate(d); if (!nd) { await markToMarket(d); continue }
      for (const s of toSell) {
        const price = await priceAt(pool, s.symbol, nd, 'close'); if (!price) continue
        unit *= (price / s.entryPrice) * (1 - slipCost)
        trades.push({ date: nd, action: 'SELL', symbol: s.symbol, weight: 0, price })
      }
      pos = pos.filter(p => !toSell.some(s => s.symbol === p.symbol))
      for (const t of toBuy) {
        const price = await priceAt(pool, t.symbol, nd, 'close'); if (!price) continue
        pos.push({ symbol: t.symbol, weight: t.weight, entryDate: nd, entryPrice: price })
        trades.push({ date: nd, action: 'BUY', symbol: t.symbol, weight: t.weight, price })
      }
      await markToMarket(d)
    }
  }

  return { equity, trades, metrics: metricsFromEquity(equity) }
}

/* ---------- 路由：POST /api/backtest & /api/quant/backtest ---------- */
router.post('/backtest', async (req, res) => {
  try {
    const p = req.body || {}
    const params = {
      candidates: Array.isArray(p.candidates)
        ? p.candidates
        : String(p.candidates || '').split(',').map(s => s.trim()).filter(Boolean),
      topK: +p.topK || 2,
      lookbacks: (Array.isArray(p.lookbacks) ? p.lookbacks : String(p.lookbacks || '20,60,120').split(',')).map(x => +String(x).trim()),
      weights:   (Array.isArray(p.weights)   ? p.weights   : String(p.weights   || '0.5,0.3,0.2').split(',')).map(x => +String(x).trim()),
      absMomentumDays: +p.absMomentumDays || 120,
      minHoldDays: +p.minHoldDays || 0,
      rebalance: p.rebalance || { freq: 'daily', weekDay: 5, monthDay: 20 },
      timeVersion: p.timeVersion || 'close',
      tMode: p.tMode || 'T',
      fallbackBond: (p.fallbackBond || '').trim() || null,
      start: p.start || '2018-01-01',
      end:   p.end   || new Date().toISOString().slice(0,10),
      costBps: +p.costBps || 0,
      slipBps: +p.slipBps || 0,
      scoreFormula: p.scoreFormula && String(p.scoreFormula).trim() ? String(p.scoreFormula).trim() : null
    }
    const result = await runBacktest(params)
    res.json(result)
  } catch (e) {
    console.error('[POST /api/quant/backtest] error:', e)
    res.status(500).json({ error: 'Backtest failed', detail: e?.message })
  }
})

module.exports = router
