// server/routes/backtest.js
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { randomUUID } = require('crypto');

// 只保留需要的导入，避免重复声明
const {
  computeSignals, SMAarr, diffCumVol, blendMA320,
  advancedAnalyze, buildPerFactorAdvice, mergeParams
} = require('../lib/signals');

const { loadDefaultParamsByScope } = require('../lib/params');


// ====== 去重：同一会话、相同参数不重复启动 ======
const sessionJobs = new Map(); // Map<sessionId, Map<dedupKey, jobId>>
function getSessionId(req){ return req.sessionID || req.ip || 'anon' }
function makeDedupKey(body){
  const { sector='', hasPosition=false, qty=100, fee_bps=0, tax_bps=0, slip_bps=0, rule={} } = body||{}
  return JSON.stringify({
    sector, hasPosition, qty,
    fee_bps, tax_bps, slip_bps,
    rule: { up: +rule.upThrPct||0, dn: +rule.dnThrPct||0, v: !!rule.useVolume, s: !!rule.useSlope }
  })
}

// ====== 自测接口 ======
router.get('/ping', (_req,res)=> res.json({ ok:true, t: Date.now() }))

// ====== 数据访问 ======
async function getPoolLatestDate(){ return pool.query('SELECT MAX(record_date) AS d FROM stock_quotes') }
async function getTableNameFor(code){
  const [[row]] = await pool.query(`SELECT tabel_name FROM stock_quotes WHERE stock_code=? LIMIT 1`, [code])
  return row?.tabel_name || null
}
async function load15mRows(table, code, limit=2000){
  const [rows] = await pool.query(`
    SELECT update_time, current_price, volume
      FROM \`${table}\`
     WHERE stock_code=?
     ORDER BY update_time ASC
     LIMIT ?`, [code, limit])
  return rows
}

// —— 取某板块（sectorName）成分 —— //
async function getSectorConstituents(sectorName){
  const [[drow]] = await getPoolLatestDate()
  const d = drow?.d
  if (!d) return []
  const [rows] = await pool.query(
    `SELECT DISTINCT stock_code, stock_name
       FROM stock_quotes
      WHERE record_date=? AND sector=?`,
    [d, sectorName]
  )
  return rows.map(r=>({ code:String(r.stock_code).padStart(6,'0'), name:r.stock_name }))
}

// —— 计算“板块等权买入并持有”涨幅（从各成分股首尾价等权平均） —— //
async function computeSectorBuyHoldReturn(sectorName, limitPerCode=2000){
  const list = await getSectorConstituents(sectorName)
  if (!list.length) return { ret:null, n:0 }
  let sumRet = 0, cnt = 0
  for (const it of list){
    const table = await getTableNameFor(it.code)
    if (!table) continue
    const rows = await load15mRows(table, it.code, limitPerCode)
    if (!rows.length) continue
    const closes = rows.map(r=>+r.current_price).filter(Number.isFinite)
    if (closes.length < 2) continue
    const start = closes[0], last = closes[closes.length-1]
    if (!(start>0) || !(last>0)) continue
    sumRet += (last/start - 1)
    cnt++
  }
  return { ret: cnt? (sumRet/cnt) : null, n: cnt }
}

// —— 计算“指数自身”的买入并持有涨幅（399905/399852 用它） —— //
async function computeIndexBuyHoldReturn(indexCode, limitPerCode = 2000) {
  // indexCode 传 6 位数字：'399905' / '399852'
  const table = await getTableNameFor(indexCode);
  if (!table) return { ret: null, n: 0 };

  const rows = await load15mRows(table, indexCode, limitPerCode);
  if (!rows || !rows.length) return { ret: null, n: 0 };

  const closes = rows.map(r => Number(r.current_price)).filter(Number.isFinite);
  if (closes.length < 2) return { ret: null, n: 0 };

  const start = closes[0], last = closes[closes.length - 1];
  if (!(start > 0) || !(last > 0)) return { ret: null, n: 0 };

  return { ret: (last / start - 1), n: closes.length };
}
// —— 识别指数/ETF：用于过滤不去跟指数比 —— //
function isIndexCode(code, name=''){
  const c = String(code||'').replace(/^(sh|sz)/i,'');
  return /^000|^399/.test(c) || /指数|中证|沪深|上证|深证/.test(String(name||''));
}
function isETFCode(code, name='', sector=''){
  const c = String(code||'').replace(/^(sh|sz)/i,'');
  return /^(5|51|56|15|16|18|159)/.test(c) || /ETF/i.test(String(name||'')) || /ETF/i.test(String(sector||''));
}

// ====== 撮合 & 指标（带可选的末尾强平） ======
function simulateTrades({
  code, name, sector,
  dates, closes, ma320, reals,
  rule, lotQty,
  fee_bps = 0, tax_bps = 0, slip_bps = 0,
  forceCloseAtEnd = false,
}){
  const sig = computeSignals(
    { dates, closes, ma320, reals },
    { ...rule, returnLimit: 99999 }
  );
  const points = Array.isArray(sig?.points) ? sig.points : [];

  // 费用/滑点
  const feeRate  = (fee_bps || 0) / 10000;
  const taxRate  = (tax_bps || 0) / 10000; // 仅卖出征税
  const slipBuy  = p => p * (1 + (slip_bps || 0) / 10000);
  const slipSell = p => p * (1 - (slip_bps || 0) / 10000);

  let pos = 0;
  const legs  = [];
  const pairs = [];

  for (const pt of points){
    const i  = pt.i;
    const t  = dates[i];
    const px = +closes[i];
    if (!Number.isFinite(px)) continue;

    if (pt.type === 'buy' && pos === 0){
      const fill = slipBuy(px);
      legs.push({ side:'BUY', time:t, price:fill, qty:lotQty, bias:pt.bias });
      pos = lotQty;
      continue;
    }

    if (pt.type === 'sell' && pos > 0){
      const fill = slipSell(px);

      const buy = [...legs].reverse().find(x => x.side==='BUY' && !x._paired);
      if (buy){
        buy._paired = true;
        const qty = Math.min(pos, buy.qty);

        const notionalBuy  = buy.price * qty;
        const notionalSell = fill * qty;
        const commBuy  = notionalBuy  * feeRate;
        const commSell = notionalSell * feeRate;
        const taxSell  = notionalSell * taxRate;

        const pnlAmt = (notionalSell - notionalBuy) - (commBuy + commSell + taxSell);
        const pnlPct = pnlAmt / notionalBuy;

        // 这笔“持有%”（开到平的裸涨跌，不含费）
        const bhHoldPct = (fill / buy.price) - 1;
        const beatHold  = pnlPct > bhHoldPct;

        pairs.push({
          code, name, sector,
          open_time:  buy.time,  open_price:  +buy.price.toFixed(3),
          close_time: t,         close_price: +fill.toFixed(3),
          qty,
          pnl_pct: +pnlPct.toFixed(6),
          pnl_amt: +pnlAmt.toFixed(2),
          bh_hold_pct: +bhHoldPct.toFixed(6),
          beat_hold: beatHold,
          note: `bias=${(+pt.bias).toFixed(2)}%`
        });
      }

      legs.push({ side:'SELL', time:t, price:fill, qty:pos });
      pos = 0;
    }
  }

  if (forceCloseAtEnd && pos > 0){
    const i = closes.length - 1, t = dates[i], px = +closes[i];
    if (Number.isFinite(px)){
      const fill = slipSell(px);
      const buy = [...legs].reverse().find(x => x.side==='BUY' && !x._paired);
      if (buy){
        buy._paired = true;
        const qty = Math.min(pos, buy.qty);

        const notionalBuy  = buy.price * qty;
        const notionalSell = fill * qty;
        const pnlAmt = (notionalSell - notionalBuy)
                     - (notionalBuy*feeRate + notionalSell*feeRate + notionalSell*taxRate);
        const pnlPct = pnlAmt / notionalBuy;

        const bhHoldPct = (fill / buy.price) - 1;
        const beatHold  = pnlPct > bhHoldPct;

        pairs.push({
          code, name, sector,
          open_time: buy.time,  open_price:+buy.price.toFixed(3),
          close_time:t,         close_price:+fill.toFixed(3),
          qty,
          pnl_pct:+pnlPct.toFixed(6),
          pnl_amt:+pnlAmt.toFixed(2),
          bh_hold_pct:+bhHoldPct.toFixed(6),
          beat_hold: beatHold,
          note:'尾盘强平'
        });
      }
      legs.push({ side:'SELL', time:t, price:fill, qty:pos });
      pos = 0;
    }
  }

  let equity=1, win=0, lose=0, sumWin=0, sumLose=0, maxDD=0;
  for (const k of pairs){
    const rr = k.pnl_pct;
    equity *= (1 + rr);
    const peak = Math.max(1, equity);
    maxDD = Math.max(maxDD, (peak - equity)/peak);
    if (rr > 0){ win++;  sumWin  += rr; }
    else       { lose++; sumLose += -rr; }
  }
  const tradesCnt   = pairs.length;
  const winRate     = tradesCnt ? win / tradesCnt : 0;
  const pf          = (sumWin>0 && sumLose>0) ? (sumWin/sumLose) : (sumLose===0 ? Infinity : 0);
  const avgRR       = (lose>0) ? (sumWin/win) / (sumLose/lose) : (win>0?Infinity:0);
  const totalReturn = equity - 1;

  return { legs, pairs, metrics:{ totalReturn, winRate, pf, avgRR, maxDD, tradesCnt } };
}

// ========== 任务容器 ==========
const jobs = new Map()

// ====== 启动回测 ======
router.post('/start', async (req,res)=>{
  const sessionId = getSessionId(req)
  const dedupKey = makeDedupKey(req.body)
  if (!sessionJobs.has(sessionId)) sessionJobs.set(sessionId, new Map())
  const map = sessionJobs.get(sessionId)

  const oldId = map.get(dedupKey)
  const old = oldId && jobs.get(oldId)
  if (old && old.status !== 'done' && old.status !== 'stopped'){
    return res.json({ jobId: oldId, reused: true })
  }

  const jobId = randomUUID()
  map.set(dedupKey, jobId)

  const {
    sector='',
    hasPosition=false,
    qty=100,
    fee_bps=2.0, tax_bps=10.0, slip_bps=2.0,
    rule={},                // 前端可传自定义；否则走默认
    scope='GLOBAL'          // 新增：所属
  } = req.body || {};

  const mergedRule = await (async () => {
    // 若前端没传关键字段，或你希望“每次回测都从默认起步”，则合并默认
    const hasAny = rule && Object.keys(rule).length > 0;
    if (hasAny) {
      const base = await loadDefaultParamsByScope(scope, pool);
      return mergeParams(base, rule);
    }
    return await loadDefaultParamsByScope(scope, pool);
  })();

  const benchmarkMode = (req.body?.benchmark_mode || 'auto'); // 'auto' | 'csi1000' | 'csi500' | 'off'
  const P = {
    lotQty: Math.max(1, +qty||100),
    fee_bps: Math.max(0, +fee_bps||0),
    tax_bps: Math.max(0, +tax_bps||0),
    slip_bps: Math.max(0, +slip_bps||0),
    rule: {
      ...mergedRule,
      ...(rule && Object.prototype.hasOwnProperty.call(rule, 'upThrPct') ? { upThrPct: +rule.upThrPct } : {}),
      ...(rule && Object.prototype.hasOwnProperty.call(rule, 'dnThrPct') ? { dnThrPct: +rule.dnThrPct } : {}),
      ...(rule && Object.prototype.hasOwnProperty.call(rule, 'useVolume') ? { useVolume: !!rule.useVolume } : {}),
      ...(rule && Object.prototype.hasOwnProperty.call(rule, 'useSlope') ? { useSlope: !!rule.useSlope } : {}),
      onePerCycle: true,
      filterTime: false,
      returnLimit: 99999,
      enforceAlternation: true,
    }
  }

  const job = {
    status: 'running',
    startedAt: Date.now(),
    stopped: false,
    progress: { done:0, total:0, elapsedMs:0 },
    summary: { total_return:0, win_rate:0, profit_factor:0, avg_rr:0, max_dd:0, trades:0 },

    sectors: new Map(),
    trades: [],
    pairs: [],
    byCode: new Map(),

    // —— 指数对比 & 汇总 —— //
    benchmarks: null,              // { csi1000, csi500, meta }
    benchmarkMode,                 // ✅ 保存当前模式
    comparisons: {
      per_code: [],                // [{ code,name,..., bh_return,strategy_return, bench, beat_* }]
      per_sector: []               // [{ sector, n, bh_eq_return, strategy_avg_return }]
    },

    // ✅ 亏损分析聚合（来自 signals.lossAnalysis 的轻量聚合）
    loss: null,

    // 思考卡片
    analysisNotes: [],

    csvLines: ['code,name,sector,open_time,open_price,close_time,close_price,qty,pnl_pct,pnl_amt,note']
  }

  jobs.set(jobId, job)
  res.json({ jobId, reused:false })

  ;(async ()=>{
    try{
      const [[drow]] = await getPoolLatestDate()
      if (!drow?.d){
        job.progress.total = 0
        job.status = 'done'
        console.warn('[backtest] empty: no record_date in stock_quotes')
        return
      }

      // 取池子
      let sql = `SELECT DISTINCT stock_code, stock_name, sector FROM stock_quotes WHERE record_date=?`
      const ps = [drow.d]
      if (sector){ sql += ' AND sector=?'; ps.push(sector) }
      if (hasPosition){ sql += ' AND stock_code IN (SELECT stock_code FROM positions WHERE position>0)' }
      sql += ' ORDER BY stock_name'
      const [poolRows] = await pool.query(sql, ps)

      // 勾了“只看持仓”但为空 -> 回退到全量
      let poolList = poolRows
      if (poolRows.length === 0 && hasPosition){
        console.warn('[backtest] positions empty, fallback to ALL stocks on date=', drow.d)
        const [allRows] = await pool.query(
          `SELECT DISTINCT stock_code, stock_name, sector FROM stock_quotes WHERE record_date=? ORDER BY stock_name`,
          [drow.d]
        )
        poolList = allRows
      }

      job.progress.total = poolList.length
      if (poolList.length === 0){
        job.status = 'done'
        job.note = 'EMPTY_POOL'
        return
      }

      // 板块对比用的暂存：sector -> { n, sumBh, sumStrat }
      const sectorAgg = new Map()

      for (const itemRaw of poolList){
        if (job.stopped) break

        const item = { code: String(itemRaw.stock_code).padStart(6,'0'), name: itemRaw.stock_name, sector: itemRaw.sector || '' }
        const table = await getTableNameFor(item.code)
        if (!table){ job.progress.done++; continue }

        const rows = await load15mRows(table, item.code)
        if (!rows.length){ job.progress.done++; continue }

        const dates  = rows.map(r=>r.update_time)
        const closes = rows.map(r=> +r.current_price)
        const reals  = diffCumVol(rows.map(r=> +r.volume))
        const ma320Raw = SMAarr(closes, 320);
        const ma320    = blendMA320(closes, ma320Raw);  // ✅ 融合后的基准线

        // —— 个股“自纳入以来”的买入并持有收益 —— //
        const firstIdx = closes.findIndex(Number.isFinite)
        const lastIdx  = (()=>{ for(let i=closes.length-1;i>=0;i--) if (Number.isFinite(closes[i])) return i; return -1 })()
        let bhReturn = null, startPrice=null, lastPrice=null, startTime=null, lastTime=null
        if (firstIdx>=0 && lastIdx>firstIdx){
          startPrice = +closes[firstIdx]
          lastPrice  = +closes[lastIdx]
          startTime  = dates[firstIdx]
          lastTime   = dates[lastIdx]
          if (startPrice>0 && lastPrice>0) bhReturn = (lastPrice/startPrice - 1)
        }

        const codeWithPrefix = item.code.startsWith('6') ? `sh${item.code}` : `sz${item.code}`

        // —— 策略回测（单标的内复利） —— //
        const r = simulateTrades({
          code: codeWithPrefix,
          name: item.name, sector: item.sector,
          dates, closes, ma320, reals,
          rule: P.rule, lotQty: P.lotQty,
          fee_bps: P.fee_bps, tax_bps: P.tax_bps, slip_bps: P.slip_bps
        })

        // ✅ 亏损分析（只做聚合展示，不影响撮合）
        try {
          const ana = computeSignals({ dates, closes, ma320, reals }, { ...P.rule, analyzeLoss: true, returnLimit: 0 });
          if (ana?.lossAnalysis) {
            if (!job.loss) job.loss = { totalTrades:0, lossTrades:0, byCategory:{}, suggestions:[] }
            const L = ana.lossAnalysis;
            if (L?.byCategory) {
              for (const [k,v] of Object.entries(L.byCategory)) {
                job.loss.byCategory[k] = (job.loss.byCategory[k] || 0) + v;
              }
            }
            if (Number.isFinite(+L.totalTrades))  job.loss.totalTrades += +L.totalTrades;
            if (Number.isFinite(+L.lossTrades))   job.loss.lossTrades  += +L.lossTrades;
            if (Array.isArray(L.suggestions)) {
              for (const s of L.suggestions) if (s && !job.loss.suggestions.includes(s)) job.loss.suggestions.push(s);
            }
          }
        } catch {}

        // —— 记录“成对成交” & CSV —— //
        for (const k of r.pairs){
          job.pairs.push(k)
          job.csvLines.push([
            k.code,
            JSON.stringify(k.name || ''),
            JSON.stringify(k.sector || ''),
            k.open_time, k.open_price,
            k.close_time, k.close_price,
            k.qty, k.pnl_pct, k.pnl_amt,
            JSON.stringify(k.note || '')
          ].join(','))
        }

        // —— byCode：加入持有/指数比较 —— //
        const _isIndex = isIndexCode(item.code, item.name);
        const _isEtf   = isETFCode(item.code, item.name, item.sector);

        const entry = {
          code: codeWithPrefix, name: item.name, sector: item.sector,
          is_index: _isIndex, is_etf: _isEtf,
          trades: r.metrics.tradesCnt,
          strat_return: r.metrics.totalReturn,
          bh_return: (bhReturn ?? null),
          start_time: startTime, start_price: startPrice,
          last_time:  lastTime,  last_price:  lastPrice,
          beat_bh: (Number.isFinite(bhReturn) ? (r.metrics.totalReturn > bhReturn) : null),
          bench: null,
          beat_bench: null
        }
        job.byCode.set(codeWithPrefix, entry)

        // —— 板块聚合（金额口径 PF + 对比用原始聚合） —— //
        if (!job.sectors.has(item.sector)) {
          job.sectors.set(item.sector, {
            name: item.sector || '(未分组)',
            ret: 0, trades: 0, wins: 0, lose: 0, max_dd: 0,
            pf: 0,
            sumProfitAbs: 0,
            sumLossAbs:   0
          })
        }
        const s = job.sectors.get(item.sector)
        s.ret    += r.metrics.totalReturn
        s.trades += r.metrics.tradesCnt
        s.max_dd  = Math.max(s.max_dd, r.metrics.maxDD)
        const winsHere = r.pairs.filter(k => k.pnl_amt > 0).length
        s.wins += winsHere
        s.lose += (r.metrics.tradesCnt - winsHere)
        const profitAbs = r.pairs.reduce((a,k) => k.pnl_amt > 0 ? a + k.pnl_amt : a, 0)
        const lossAbs   = r.pairs.reduce((a,k) => k.pnl_amt < 0 ? a - k.pnl_amt : a, 0)
        s.sumProfitAbs += profitAbs
        s.sumLossAbs   += lossAbs
        s.pf            = s.sumLossAbs > 0 ? (s.sumProfitAbs / s.sumLossAbs)
                                           : (s.sumProfitAbs > 0 ? Infinity : 0)

        // —— 板块对比等权 —— //
        if (!sectorAgg.has(item.sector)) sectorAgg.set(item.sector, { n:0, sumBh:0, sumStrat:0 })
        const ag = sectorAgg.get(item.sector)
        if (Number.isFinite(bhReturn)) { ag.sumBh += bhReturn; }
        ag.sumStrat += r.metrics.totalReturn
        ag.n += 1

        job.progress.done++
        job.progress.elapsedMs = Date.now() - job.startedAt
      }

      // —— 全局 summary —— //
      const all  = Array.from(job.sectors.values())
      const nTrd = all.reduce((a,b)=>a+b.trades,0)
      const sumProfitAbs = all.reduce((a,b)=> a + (b.sumProfitAbs || 0), 0)
      const sumLossAbs   = all.reduce((a,b)=> a + (b.sumLossAbs   || 0), 0)
      const wAll = all.reduce((a,b)=>a+b.wins,0)
      const ret  = all.reduce((a,b)=>a+b.ret,0)
      const mdd  = all.reduce((m,b)=>Math.max(m,b.max_dd),0)
      job.summary = {
        total_return:  ret,
        win_rate:      nTrd ? (wAll/nTrd) : 0,
        profit_factor: sumLossAbs > 0 ? (sumProfitAbs / sumLossAbs)
                                      : (sumProfitAbs > 0 ? Infinity : 0),
        avg_rr:        sumLossAbs > 0 ? (sumProfitAbs / sumLossAbs)
                                      : (sumProfitAbs > 0 ? Infinity : 0),
        max_dd:        mdd,
        trades:        nTrd
      }

      // ==== 构建逐因子建议 & 保存使用参数 ====
      let factorAdvice = [];
      try {
        const pseudoTrades = job.pairs.map(p => ({
          buyIndex: 0, sellIndex: 1,
          buyPrice: 100, sellPrice: 100 * (1 + (p.pnl_pct || 0)),
          profit: ((p.pnl_pct || 0) * 100).toFixed(2)
        }));
        const closesForPseudo = [100, 100 * (1 + (job.summary.total_return || 0))];

        const advWhole = advancedAnalyze({
          trades: pseudoTrades,
          highs: closesForPseudo, lows: closesForPseudo, closes: closesForPseudo,
          dates: [0,1],
          base: closesForPseudo, bias: [0,0],
          P: P.rule
        });

        if (advWhole?.paramDeltas) {
          factorAdvice = buildPerFactorAdvice(advWhole.paramDeltas, P.rule);
        }
      } catch(e) {
        console.warn('[backtest] factorAdvice build failed:', e.message);
      }
      job.factorAdvice = factorAdvice;
      job.usedParams   = P.rule;

      // ✅ 生成 analysisNotes（前端“思考卡片”）
      const notes = [];
      if (job.loss?.suggestions?.length) {
        for (const s of job.loss.suggestions) notes.push(`亏损启发：${s}`);
      }
      for (const a of factorAdvice) {
        const title = a.label || a.key;
        const why   = a.reason ? `（原因：${a.reason}）` : '';
        notes.push(`因子建议：${title} 调整为 ${a.change}${why}`);
      }
      job.analysisNotes = notes;

      // —— 板块对比产出 —— //
      job.comparisons.per_sector = Array.from(sectorAgg.entries()).map(([sec, v]) => ({
        sector: sec || '(未分组)',
        n: v.n,
        bh_eq_return: v.n ? (v.sumBh / v.n) : null,
        strategy_avg_return: v.n ? (v.sumStrat / v.n) : null
      }))

      // —— 指数基准（中证500 / 中证1000） —— //
      const [ret500, ret1000] = await Promise.all([
        computeIndexBuyHoldReturn('399905', 2000), // 中证500
        computeIndexBuyHoldReturn('399852', 2000)  // 中证1000
      ]);

      job.benchmarks = {
        csi500:  ret500.ret,
        csi1000: ret1000.ret,
        meta: {
          csi500:  { label: '中证500(sz399905)',  code: 'sz399905', source: 'index-self', n: ret500.n  },
          csi1000: { label: '中证1000(sz399852)', code: 'sz399852', source: 'index-self', n: ret1000.n }
        }
      };

      // —— 逐标的补充指数归属/对比（按 benchmarkMode） —— //
      for (const g of job.byCode.values()){
        // 指数/ETF 自身：不做指数对比
        if (isIndexCode(g.code, g.name) || isETFCode(g.code, g.name, g.sector)) {
          g.bench = null; g.beat_bench = null;
          job.comparisons.per_code.push({
            code:g.code,name:g.name,sector:g.sector,
            is_index:g.is_index,is_etf:g.is_etf,
            start_time:g.start_time,start_price:g.start_price,
            last_time:g.last_time,last_price:g.last_price,
            bh_return:g.bh_return,strategy_return:g.strat_return,
            beat_bh:g.beat_bh, bench:null, beat_bench:null
          })
          continue;
        }

        let benchKey = null;
        switch (job.benchmarkMode) {
          case 'off': benchKey = null; break;
          case 'csi1000': benchKey = 'csi1000'; break;
          case 'csi500':  benchKey = 'csi500';  break;
          case 'auto':
          default:
            if (/中证1000/.test(g.sector)) benchKey = 'csi1000';
            else if (/中证500/.test(g.sector)) benchKey = 'csi500';
            else benchKey = null;
        }
        const benchRet = benchKey ? job.benchmarks?.[benchKey] : null;
        g.bench = benchKey ? { name: benchKey==='csi1000'?'中证1000':'中证500', ret: benchRet } : null;
        g.beat_bench = (Number.isFinite(benchRet) ? (g.strat_return > benchRet) : null);

        job.comparisons.per_code.push({
          code: g.code, name: g.name, sector: g.sector,
          is_index:g.is_index,is_etf:g.is_etf,
          start_time: g.start_time, start_price: g.start_price,
          last_time:  g.last_time,  last_price:  g.last_price,
          bh_return: g.bh_return,
          strategy_return: g.strat_return,
          beat_bh: g.beat_bh,
          bench: g.bench,
          beat_bench: g.beat_bench
        })
      }

      job.status = 'done'
      job.progress.elapsedMs = Date.now() - job.startedAt
    }catch(err){
      console.error('[backtest job]', err)
      const jobX = jobs.get(jobId)
      if (jobX){ jobX.status = 'error' }
    }
  })()
})

// ====== SSE 推送 ======
router.get('/stream', (req,res)=>{
  const { jobId } = req.query
  const job = jobs.get(jobId)
  if (!job) return res.status(404).end()

  res.setHeader('Content-Type','text/event-stream; charset=utf-8')
  res.setHeader('Cache-Control','no-store, no-cache, must-revalidate, proxy-revalidate')
  res.setHeader('Connection','keep-alive')
  res.setHeader('X-Accel-Buffering','no')
  res.flushHeaders()
  res.write(': connected\n\n')

  let sent = 0
  let sentPair = 0
  let sentBench = false
  let sentComparisons = false
  let sentByCode = false
  let sentNotes = false

  const tick = setInterval(()=>{
    const again = jobs.get(jobId)
    if (!again){ clearInterval(tick); try{res.end()}catch{}; return }

    res.write(`event:progress\ndata:${JSON.stringify(again.progress)}\n\n`)
    res.write(`event:summary\ndata:${JSON.stringify(again.summary)}\n\n`)

    for (const s of again.sectors.values()){
      res.write(`event:sector\ndata:${JSON.stringify({
        name:s.name, ret:s.ret,
        win_rate: s.trades? (s.wins/s.trades):0,
        pf:s.pf, trades:s.trades, max_dd:s.max_dd
      })}\n\n`)
    }

    while (sent < again.trades.length){
      res.write(`event:trade\ndata:${JSON.stringify(again.trades[sent++])}\n\n`)
    }
    while (sentPair < again.pairs.length){
      res.write(`event:pair\ndata:${JSON.stringify(again.pairs[sentPair++])}\n\n`)
    }

    if (!sentBench && again.benchmarks){
      res.write(`event:benchmarks\ndata:${JSON.stringify(again.benchmarks)}\n\n`)
      sentBench = true
    }
    if (!sentComparisons && again.comparisons && (again.comparisons.per_code.length || again.comparisons.per_sector.length)){
      res.write(`event:comparisons\ndata:${JSON.stringify(again.comparisons)}\n\n`)
      sentComparisons = true
    }
    if (!sentByCode && again.byCode && again.byCode.size){
      res.write(`event:by_code\ndata:${JSON.stringify(Array.from(again.byCode.values()))}\n\n`)
      sentByCode = true
    }

    // loss / factorAdvice / usedParams
    if (again.loss) {
      res.write(`event:loss\ndata:${JSON.stringify(again.loss)}\n\n`)
    }
    if (again.factorAdvice) {
      res.write(`event:factorAdvice\ndata:${JSON.stringify(again.factorAdvice)}\n\n`)
    }
    if (again.usedParams) {
      res.write(`event:usedParams\ndata:${JSON.stringify(again.usedParams)}\n\n`)
    }

    // analysisNotes：只发一次
    if (!sentNotes && Array.isArray(again.analysisNotes)) {
      res.write(`event:analysisNotes\ndata:${JSON.stringify(again.analysisNotes)}\n\n`)
      sentNotes = true
    }

    res.write(': keepalive\n\n')

    const finished =
      again.status === 'done' ||
      again.status === 'stopped' ||
      again.progress.total === 0 ||
      (again.progress.total > 0 && again.progress.done >= again.progress.total)

    if (finished){
      if (again.benchmarks)   res.write(`event:benchmarks\ndata:${JSON.stringify(again.benchmarks)}\n\n`)
      if (again.comparisons)  res.write(`event:comparisons\ndata:${JSON.stringify(again.comparisons)}\n\n`)
      if (again.byCode && again.byCode.size)
        res.write(`event:by_code\ndata:${JSON.stringify(Array.from(again.byCode.values()))}\n\n`)
      if (again.loss)
        res.write(`event:loss\ndata:${JSON.stringify(again.loss)}\n\n`)
      if (Array.isArray(again.analysisNotes))
        res.write(`event:analysisNotes\ndata:${JSON.stringify(again.analysisNotes)}\n\n`)
      res.write('event:done\ndata:ok\n\n')
      clearInterval(tick)
      setTimeout(()=>{ try{res.end()}catch{} }, 200)
    }
  }, 1000)

  req.on('close', ()=> clearInterval(tick))
})

// ====== 轮询（前端降级用） ======
router.get('/poll', (req,res)=>{
  const { jobId } = req.query
  const j = jobs.get(jobId)
  if (!j) return res.status(404).json({ error: 'job not found' })
  res.setHeader('Cache-Control','no-store')
  res.json({
    progress: j.progress,
    factorAdvice: j.factorAdvice || [],
    usedParams:   j.usedParams   || null,
    analysisNotes: j.analysisNotes || [],
    summary: j.summary,
    sectors: Array.from(j.sectors.values()).map(s=>({
      name:s.name, ret:s.ret, win_rate: s.trades? (s.wins/s.trades):0, pf:s.pf, trades:s.trades, max_dd:s.max_dd
    })),
    trades: j.trades.slice(-10),
    pairs:   j.pairs.slice(-200),
    by_code: Array.from(j.byCode.values()),

    // 指数/对比
    benchmarks: j.benchmarks,
    comparisons: j.comparisons,

    // 分析
    loss: j.loss || null,

    done: (j.status==='done' || (j.progress.total>0 && j.progress.done>=j.progress.total))
  })
})

// ====== 停止 & 导出 ======
router.post('/stop', (req,res)=>{
  const j = jobs.get(req.body?.jobId)
  if (j) { j.stopped = true; j.status = 'stopped' }
  res.json({ ok:true })
})

router.get('/csv', (req,res)=>{
  const j = jobs.get(req.query.jobId)
  if (!j) return res.status(404).end()
  res.setHeader('Content-Type','text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="backtest_${req.query.jobId}.csv"`)
  res.send(j.csvLines.join('\n'))
})

module.exports = router
