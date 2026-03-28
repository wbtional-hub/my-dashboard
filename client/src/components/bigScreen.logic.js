import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import axios from 'axios'

export function useBigScreen() {
  // ========= 状态 =========
  const newSectors = ref([])
  const selectedNewSector = ref('')
  const onlyMyPosition = ref(false)
  const filter = ref('')
  const stocks = ref([])
  const selectedStockCodes = ref([])

  const collapsed = ref(false)
  const isMobile = ref(false)
  const mobileSidebarOpen = ref(false)

  const listRef = ref(null)
  const sidebarRef = ref(null)

  const chartOptions = ref({})
  const biasValues = ref({})
  const signalAdvice = ref({})

  // 小组件图表 & 文案
  const widgetOptions = ref({}) // { [code]: { trendGauge, rsiGauge, volSpark, rrBullet } }
  const widgetNotes   = ref({}) // { [code]: { trend, rsi, vol, rr, summary, regime, regimeType, execution } }

  // ========= 计算属性 =========
  const filteredStocks = computed(() => {
    let list = stocks.value || []
    if (filter.value) {
      const f = String(filter.value).toLowerCase()
      list = list.filter(s =>
        String(s.stock_name || '').toLowerCase().includes(f) ||
        String(s.stock_code || '').toLowerCase().includes(f)
      )
    }
    return list
  })

  const getStockName = (code) => {
    const s = (stocks.value || []).find(x => x.stock_code === code)
    return s ? s.stock_name : code
  }

  // ========= 常用工具函数 =========
  function makeExecutionAdvice({ atrRatio, rsi, regime }){
    const parts = []
    parts.push('下单时间做±30–90秒随机延迟，避免整点/半点统一进场')
    if (Number.isFinite(atrRatio) && atrRatio >= 1.5) parts.push('波动放大→降仓位至常规50%并收紧止损')
    if (Number.isFinite(atrRatio) && atrRatio <= 0.8) parts.push('波动收敛→区间思路分批执行')
    if (Number.isFinite(rsi) && rsi >= 70) parts.push('RSI过热→先减仓/等回踩二次确认')
    if (Number.isFinite(rsi) && rsi <= 30) parts.push('RSI偏冷→谨慎左侧，等止跌')
    if (regime === 'TrendUp') parts.push('回踩到均线/前高转支撑再加；不在长阳后追价')
    if (regime === 'Range')   parts.push('靠近区间边缘再动手；假突破先不追')
    parts.push('拆单：3–5笔按成交量分位执行，止损放在非整数位')
    return parts.join('；') + '。'
  }

  const fmtNum = (v, d=2) => (v == null || !isFinite(v) ? '--' : Number(v).toFixed(d))
  const pct    = (x, d=2) => `${(+x).toFixed(d)}%`
  const safeNum = v => v != null && isFinite(v)

  // KAMA/EMA 都保留函数（将来备用），当前页面不绘制
  function calcKAMA(closes, erLen=10, fast=2, slow=30){
    const n = closes.length
    if (!n) return []
    const out = new Array(n).fill(null)
    let prev = closes[0]
    out[0] = prev
    for (let i=1;i<n;i++){
      const start = Math.max(0, i-erLen)
      const change = Math.abs(closes[i] - closes[start])
      let vol = 0
      for (let k=start+1; k<=i; k++) vol += Math.abs(closes[k] - closes[k-1])
      const ER = vol === 0 ? 0 : change / vol
      const fastSC = 2/(fast+1), slowSC = 2/(slow+1)
      const SC = Math.pow(ER*(fastSC - slowSC) + slowSC, 2)
      prev = prev + SC*(closes[i] - prev)
      out[i] = prev
    }
    return out
  }

  function calcADX(highs, lows, closes, n=14){
    const len = closes.length
    const out = new Array(len).fill(null)
    if (len <= n) return out
    const plusDM = new Array(len).fill(0)
    const minusDM= new Array(len).fill(0)
    const tr    = new Array(len).fill(0)

    for (let i=1;i<len;i++){
      const upMove   = highs[i]-highs[i-1]
      const downMove = lows[i-1]-lows[i]
      plusDM[i]  = (upMove>downMove && upMove>0) ? upMove : 0
      minusDM[i] = (downMove>upMove && downMove>0) ? downMove : 0
      const pc = closes[i-1]
      tr[i] = Math.max(highs[i]-lows[i], Math.abs(highs[i]-pc), Math.abs(lows[i]-pc))
    }

    // Wilder 平滑
    let tr14=0, pDM14=0, mDM14=0
    for (let i=1;i<=n;i++){ tr14+=tr[i]; pDM14+=plusDM[i]; mDM14+=minusDM[i] }
    let pDI = (pDM14/tr14)*100
    let mDI = (mDM14/tr14)*100
    let dx  = Math.abs(pDI - mDI) / (pDI + mDI) * 100
    let adx = dx
    out[n] = adx
    for (let i=n+1;i<len;i++){
      tr14 = tr14 - tr[i-n] + tr[i]
      pDM14 = pDM14 - plusDM[i-n] + plusDM[i]
      mDM14 = mDM14 - minusDM[i-n] + minusDM[i]
      pDI = (pDM14/tr14)*100
      mDI = (mDM14/tr14)*100
      dx  = Math.abs(pDI - mDI) / (pDI + mDI) * 100
      adx = (adx*(n-1) + dx)/n
      out[i] = adx
    }
    return out
  }

  function calcHurst(closes, N=120){
    if (closes.length < N+2) return null
    const slice = closes.slice(-N)
    const rets = []
    for (let i=1;i<slice.length;i++){
      const r = Math.log(slice[i]/slice[i-1])
      rets.push(r)
    }
    const mean = rets.reduce((a,b)=>a+b,0)/rets.length
    let cum=0, cumArr=[0]
    for (let i=0;i<rets.length;i++){
      cum += (rets[i]-mean)
      cumArr.push(cum)
    }
    const R = Math.max(...cumArr) - Math.min(...cumArr)
    const S = Math.sqrt(rets.reduce((s,r)=>s+Math.pow(r-mean,2),0)/rets.length)
    if (S===0 || !isFinite(R) || !isFinite(S)) return null
    const H = Math.log(R/S)/Math.log(N)
    return H
  }

  // --- 执行参数 ---
  const EXEC_CFG = {
    biasBuy:  1.5,
    biasSell: -0.5,
    confirmBars: 2,
    jitterPct: 0.2,
    atrSL: 1.8,
    atrTP: 2.2,
  }
  const randJitter = () => (Math.random()*2 - 1) * EXEC_CFG.jitterPct

  function calcMA(data, n){
    const out=[]
    for(let i=0;i<data.length;i++){
      if(i<n-1) out.push(null)
      else{
        const slice=data.slice(i-n+1,i+1)
        out.push(slice.reduce((a,b)=>a+b,0)/n)
      }
    }
    return out
  }

  function calcEMA(data, n = 60){
    const out = new Array(data.length).fill(null)
    if (!data.length) return out
    const alpha = 2 / (n + 1)
    let prev = data[0]
    out[0] = prev
    for (let i = 1; i < data.length; i++){
      prev = alpha * data[i] + (1 - alpha) * prev
      out[i] = prev
    }
    return out
  }

  function calcRSI(closes, n = 14) {
    const rsis = new Array(closes.length).fill(null)
    if (closes.length <= n) return rsis
    let gain = 0, loss = 0
    for (let i = 1; i <= n; i++) {
      const ch = closes[i] - closes[i - 1]
      if (ch >= 0) gain += ch; else loss -= ch
    }
    let avgG = gain / n, avgL = loss / n
    rsis[n] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL)
    for (let i = n + 1; i < closes.length; i++) {
      const ch = closes[i] - closes[i - 1]
      const g = ch > 0 ? ch : 0
      const l = ch < 0 ? -ch : 0
      avgG = (avgG * (n - 1) + g) / n
      avgL = (avgL * (n - 1) + l) / n
      rsis[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL)
    }
    return rsis
  }

  function calcATR(highs, lows, closes, n = 14) {
    const tr = []
    for (let i = 0; i < closes.length; i++) {
      const pc = i > 0 ? closes[i - 1] : closes[i]
      tr.push(Math.max(highs[i] - lows[i], Math.abs(highs[i] - pc), Math.abs(lows[i] - pc)))
    }
    const atr = new Array(tr.length).fill(null)
    if (tr.length < n) return atr
    let sum = 0
    for (let i = 0; i < n; i++) sum += tr[i]
    atr[n - 1] = sum / n
    for (let i = n; i < tr.length; i++) {
      atr[i] = (atr[i - 1] * (n - 1) + tr[i]) / n
    }
    return atr
  }

  function linRegSlopeR2(vals, lookback = 60){
    const n = vals.length
    if (n < lookback) return { slope: null, r2: null }
    const y = vals.slice(n - lookback).map(v => Math.log(v))
    const x = Array.from({length: lookback}, (_,i)=>i)
    const mean = a => a.reduce((p,c)=>p+c,0)/a.length
    const mx = mean(x), my = mean(y)
    let num=0, den=0, sst=0
    for (let i=0;i<lookback;i++){
      const dx = x[i]-mx, dy=y[i]-my
      num += dx*dy; den += dx*dx; sst += dy*dy
    }
    const slope = den ? (num/den) : 0
    const b = my - slope*mx
    let ssr=0
    for (let i=0;i<lookback;i++){
      const yhat = slope*x[i]+b
      ssr += (yhat - my)*(yhat - my)
    }
    const r2 = sst ? (ssr/sst) : 0
    const slopePctPer10 = (Math.exp(slope*10)-1)*100
    return { slope: slopePctPer10, r2 }
  }

  function acf1(returns){
    const n = returns.length
    if (n < 3) return null
    const mean = returns.reduce((a,b)=>a+b,0)/n
    let num=0, den=0
    for (let i=1;i<n;i++) num += (returns[i]-mean)*(returns[i-1]-mean)
    for (let i=0;i<n;i++) den += (returns[i]-mean)*(returns[i]-mean)
    return den ? (num/den) : null
  }

  function slopePct(arr, lookback = 10) {
    const a = arr?.at(-1), b = arr?.at(-1 - lookback)
    return (a != null && isFinite(a) && b != null && isFinite(b) && b !== 0)
      ? ((a - b) / b) * 100
      : null
  }

  // 粗略识别 ETF（当前没用到，保留）
  function isETF(code=''){
    const c = String(code).replace(/^(sh|sz)/i,'')
    return /^(5|51|56|15|16|18|159)/.test(c)
  }

  // ========= 信号生成 =========
  const calcBIAS = (closes, ma) =>
    closes.map((c, i) =>
      ma[i] == null || !isFinite(ma[i]) || ma[i] === 0 ? null : ((c - ma[i]) / ma[i]) * 100
    )

  function generateSignals(dates, closes, ma, highs, lows){
    const signals = []
    const bias1 = calcBIAS(closes, ma)
    const atrArr = calcATR(highs, lows, closes, 14)

    const need = EXEC_CFG.confirmBars
    for (let i=0; i<bias1.length; i++){
      const b = bias1[i]
      if (!isFinite(b)) continue
      if (i < need - 1) continue // 边界保护

      const buyThr  = EXEC_CFG.biasBuy  + randJitter()
      const sellThr = EXEC_CFG.biasSell + randJitter()

      const okBuy = b > buyThr  && [...Array(need)].every((_,k)=> bias1[i-k] > buyThr)
      const okSel = b < sellThr && [...Array(need)].every((_,k)=> bias1[i-k] < sellThr)

      if (okBuy || okSel){
        const atr = atrArr[i]
        const px  = closes[i]
        let takeProfit = null, stopLoss = null, tpNote = ''
        if (isFinite(atr) && isFinite(px) && atr>0){
          const risk = EXEC_CFG.atrSL * atr
          const reward = EXEC_CFG.atrTP * atr
          if (okBuy){
            stopLoss = px - risk
            takeProfit = px + reward
          } else {
            stopLoss = px + risk
            takeProfit = px - reward
          }
          tpNote = `（ATR止损≈${fmtNum(risk,2)}，目标≈${fmtNum(reward,2)}）`
        }
        signals.push({
          coord:[dates[i], okBuy ? lows[i]*0.98 : highs[i]*1.02],
          text: okBuy ? '买入' : '卖出',
          color: okBuy ? '#d62828' : '#1b9e3c',
          type: okBuy ? 'buy' : 'sell',
          takeProfit, stopLoss, note: tpNote
        })
      }
    }
    return { signals, bias1 }
  }

  // ========= 上下文（联动 & Regime） =========
  function buildIndicatorContext({ dates, closes, highs, lows, ma320, signals }) {
    const last = closes.at(-1)
    const maLast = ma320.at(-1)
    const trendPct = (isFinite(last) && isFinite(maLast)) ? ((last - maLast) / maLast) * 100 : null
    const maSlope10 = slopePct(ma320, 10)
    const aboveMA = (isFinite(last) && isFinite(maLast)) ? last >= maLast : false

    const rsiArr = calcRSI(closes, 14)
    const rsi = rsiArr.at(-1)

    const atrArr = calcATR(highs, lows, closes, 14)
    const atrPctSeries = atrArr.map((a, i) => (isFinite(a) && isFinite(closes[i])) ? (a / closes[i]) * 100 : null)
    const atrLast = atrPctSeries.at(-1)
    const atrBase = (() => {
      const hist = atrPctSeries.slice(-31, -1).filter(v => v != null && isFinite(v))
      return hist.length ? hist.reduce((x,y)=>x+y,0) / hist.length : atrLast
    })()
    const atrRatio = (isFinite(atrBase) && atrBase !== 0) ? (atrLast / atrBase) : 1
    const atrDelta = (isFinite(atrBase) && atrBase !== 0) ? ((atrLast - atrBase) / atrBase) * 100 : 0
    const atrSlope5 = slopePct(atrPctSeries, 5)

    const lastSig = signals.at(-1) || null
    let rr = null
    if (lastSig && lastSig.type === 'buy' && isFinite(last) && isFinite(lastSig.stopLoss) && isFinite(lastSig.takeProfit)) {
      const risk = Math.abs(last - lastSig.stopLoss)
      const reward = Math.abs(lastSig.takeProfit - last)
      rr = risk > 0 ? reward / risk : null
    } else if (isFinite(last)) {
      const sl = last * 0.97, tp = last * 1.03
      rr = (tp - last) / (last - sl)
    }

    return { dates, closes, highs, lows, ma320, signals,
      last, maLast, trendPct, maSlope10, aboveMA,
      rsi, rsiArr, atrPctSeries, atrLast, atrBase, atrRatio, atrDelta, atrSlope5,
      rr, lastSig
    }
  }

  // Regime 也用 MA320（不使用 EMA）
  function buildRegimeContext({ dates, closes, highs, lows, code }) {
    const maBase = calcMA(closes, 320)
    const maLast = maBase.at(-1)
    const last   = closes.at(-1)
    const trendPct = (isFinite(last) && isFinite(maLast)) ? ((last - maLast)/maLast)*100 : null

    const rets = []
    for (let i=1;i<closes.length;i++){
      const r = (closes[i] && closes[i-1]) ? Math.log(closes[i]/closes[i-1]) : 0
      rets.push(r)
    }
    const { slope: slopePct10, r2 } = linRegSlopeR2(closes.filter(isFinite), 60)
    const ac = acf1(rets)

    const atrArr = calcATR(highs, lows, closes, 14)
    const atrPctSeries = atrArr.map((a,i)=> (isFinite(a)&&isFinite(closes[i])) ? (a/closes[i])*100 : null)
    const atrLast = atrPctSeries.at(-1)
    const base = (() => {
      const h = atrPctSeries.slice(-31, -1).filter(v=>v!=null&&isFinite(v))
      return h.length ? h.reduce((x,y)=>x+y,0)/h.length : atrLast
    })()
    const atrRatio = (isFinite(base)&&base!==0) ? (atrLast/base) : 1

    let regime = 'Neutral'
    if (isFinite(slopePct10) && isFinite(r2) && isFinite(ac)) {
      if (slopePct10 >= 0.8 && r2 >= 0.30 && ac >= 0.15) regime = 'TrendUp'
      else if (slopePct10 <= -0.8 && r2 >= 0.30 && ac >= 0.15) regime = 'TrendDown'
      else if (ac <= -0.15 && atrRatio <= 1.5) regime = 'MeanRevert'
      else if (r2 < 0.20 && atrRatio >= 1.5) regime = 'ChoppyHV'
      else if (r2 < 0.25 && Math.abs(trendPct ?? 0) <= 0.5 && atrRatio <= 1.1) regime = 'Range'
    }

    return {
      code, dates, closes, highs, lows,
      maBase, maLast,
      trendPct, slopePct10, r2, ac,
      atrPctSeries, atrLast, atrRatio,
      regime
    }
  }

  // ========= 文案（联动版） =========
  function makeTrendNote(ctx) {
    const { trendPct, maSlope10, rsi, atrRatio } = ctx
    if (!isFinite(trendPct)) return 'MA320 样本不足，暂不评估趋势力度。'
    const p = trendPct, s = (isFinite(maSlope10) ? maSlope10 : null)
    const slope =
      s == null ? '' :
      s >= 0.6  ? '（均线上行）' :
      s <= -0.6 ? '（均线下行）' : '（均线走平）'

    const band =
      p >= 3   ? `远离MA≈${p.toFixed(2)}%，强势拉伸` :
      p >= 1.5 ? `高于MA≈${p.toFixed(2)}%，偏强` :
      p >= 0.5 ? `略高于MA≈${p.toFixed(2)}%` :
      p > -0.5 ? `接近MA≈${p.toFixed(2)}%，震荡` :
      p > -1.5 ? `略低于MA≈${Math.abs(p).toFixed(2)}%` :
      p > -3   ? `低于MA≈${Math.abs(p).toFixed(2)}%，偏弱` :
                 `远离MA≈${Math.abs(p).toFixed(2)}%，加速下行`

    let adv
    if (p >= 3) {
      adv = (isFinite(atrRatio) && atrRatio >= 1.5) ? '分批止盈，等待回踩或横盘再接。' : '轻仓跟随，回踩均线低吸更优。'
      if (isFinite(rsi) && rsi >= 70) adv = '过热迹象，先兑现部分筹码，等回踩。'
    } else if (p >= 1.5) {
      adv = (s != null && s >= 0) ? '回踩均线附近低吸更优。' : '反抽为主，谨防冲高回落。'
    } else if (p >= 0.5) {
      adv = '偏多但强度一般，轻仓跟随。'
    } else if (p > -0.5) {
      adv = (isFinite(atrRatio) && atrRatio <= 0.8) ? '区间思路，高抛低吸为主；突破再跟随。' : '震荡未定，等待方向。'
    } else if (p > -1.5) {
      adv = '偏空但强度一般，反弹减仓。'
    } else if (p > -3) {
      adv = (s != null && s <= 0) ? '顺势反弹高抛，谨慎左侧。' : '观察是否转弱，控制仓位。'
    } else {
      adv = (isFinite(atrRatio) && atrRatio >= 1.5) ? '跌势加速，严控仓位，等待企稳/缩量或底背离。' : '谨慎抄底，等信号确认。'
    }
    return `${band}${slope}。${adv}`
  }

  function makeRSINote(ctx) {
    const { rsi, aboveMA, atrRatio, trendPct } = ctx
    if (!isFinite(rsi)) return 'RSI 数据不足，暂不评估强弱。'
    const r = rsi, bias = aboveMA ? '多头' : '空头'
    if (r >= 80) return `RSI ${r.toFixed(1)}：极度超买。以${bias}趋势看，首选止盈或等待回踩，不宜追价。`
    if (r >= 70) return (isFinite(atrRatio) && atrRatio >= 1.5)
      ? `RSI ${r.toFixed(1)}：偏强/超买且波动放大，优先兑现收益。`
      : `RSI ${r.toFixed(1)}：偏强/超买，分批兑现，关注顶背离。`
    if (r >= 60) {
      if (aboveMA && isFinite(trendPct) && trendPct >= 0.5) return `RSI ${r.toFixed(1)}：强势区。回落到 55–60 可顺势低吸。`
      return `RSI ${r.toFixed(1)}：强势区。保持跟随，回踩再加。`
    }
    if (r >= 50) return `RSI ${r.toFixed(1)}：略强。观察能否重返 60 上方确认延续。`
    if (r >  40) return `RSI ${r.toFixed(1)}：中性偏弱。若价在均线下方，反弹到 50–55 以减仓为主。`
    if (r >  30) return `RSI ${r.toFixed(1)}：明显偏弱。以防守为先，等待 RSI 重新站回 40–50。`
    if (r >  20) return `RSI ${r.toFixed(1)}：超卖区。仅做反弹博弈，小仓且严止损。`
    return        `RSI ${r.toFixed(1)}：极度超卖。谨防情绪性杀跌，等底背离或放量企稳再考虑。`
  }

  function makeVolNote(ctx) {
    const { atrLast, atrBase, atrRatio, atrDelta, atrSlope5 } = ctx
    if (!isFinite(atrLast)) return '波动率数据不足。'
    let state =
      atrRatio >= 2.0 ? `ATR% 极度放大（较常态↑${atrDelta.toFixed(0)}%）` :
      atrRatio >= 1.5 ? `ATR% 显著放大（↑${atrDelta.toFixed(0)}%）` :
      atrRatio >= 1.2 ? `ATR% 温和放大（↑${atrDelta.toFixed(0)}%）` :
      atrRatio >  0.8 ? `ATR% 接近常态（±${Math.abs(atrDelta).toFixed(0)}%）` :
      atrRatio >  0.6 ? `ATR% 收敛（↓${Math.abs(atrDelta).toFixed(0)}%）` :
                        `ATR% 极度收敛（↓${Math.abs(atrDelta).toFixed(0)}%）`
    let adv
    if (atrRatio >= 2.0)      adv = '降仓位、扩大止损或观望；避免在剧烈波动中追价。'
    else if (atrRatio >= 1.5) adv = '适当降仓，优先顺势突破/回踩机会。'
    else if (atrRatio >= 1.2) adv = '机会与风险并存；按计划轻仓参与。'
    else if (atrRatio >  0.8) adv = '环境稳定，按策略执行。'
    else if (atrRatio >  0.6) adv = '偏窄震荡，优先高抛低吸；突破需确认。'
    else                      adv = '极窄波动，警惕假突破；等待放量或波动恢复。'
    if (isFinite(atrSlope5) && atrSlope5 >= 25 && atrRatio >= 1.2) {
      adv = adv.replace('；', '；短线波动急增，止损更紧；')
    }
    return `${state}。${adv}`
  }

  function makeRRNote(ctx) {
    const { rr, aboveMA, atrRatio } = ctx
    if (!isFinite(rr)) return '暂无有效买点/止损，R:R 暂不可评估。'
    const r = rr, trend = aboveMA ? '（顺势）' : '（逆势/待确认）'
    const state =
      r >= 3.0 ? `R:R≈${r.toFixed(2)} 极优` :
      r >= 2.0 ? `R:R≈${r.toFixed(2)} 较高` :
      r >= 1.5 ? `R:R≈${r.toFixed(2)} 尚可` :
      r >= 1.2 ? `R:R≈${r.toFixed(2)} 一般` :
      r >= 0.8 ? `R:R≈${r.toFixed(2)} 中性` :
                 `R:R≈${r.toFixed(2)} 偏低`
    let adv
    if (r >= 3.0)      adv = '小仓分批更优，严格执行止损止盈。'
    else if (r >= 2.0) adv = '可试仓；靠近支撑/阻力入场更划算。'
    else if (r >= 1.5) adv = '控制仓位；等待回踩/确认后再加。'
    else if (r >= 1.2) adv = '性价比一般；更适合短线快进快出。'
    else if (r >= 0.8) adv = '不具优势；观望或等更优价差。'
    else               adv = '性价比偏低；避免追价，耐心等待。'
    if (isFinite(atrRatio) && atrRatio >= 1.5) adv += '（波动放大，建议降仓位）'
    return `${state}${trend}。${adv}`
  }

  function makeRegimeAdvice(ctx){
    const { regime, trendPct, slopePct10, r2, ac, atrRatio } = ctx
    const atrFlag = isFinite(atrRatio) && atrRatio >= 1.5 ? '（波动放大，降仓位/紧止损）' : ''
    const t = (v)=> (v==null||!isFinite(v)) ? '—' : v.toFixed(2)
    switch (regime){
      case 'TrendUp':
        return `【顺势偏多】均线斜率↑(${t(slopePct10)}%/10根,R²=${t(r2)}), 偏离${t(trendPct)}%。回踩均线/支撑再接，收盘确认，不追高${atrFlag}`
      case 'TrendDown':
        return `【顺势偏空】均线斜率↓(${t(slopePct10)}%/10根,R²=${t(r2)}), 偏离${t(trendPct)}%。反弹至压力高抛，防守为主${atrFlag}`
      case 'MeanRevert':
        return `【均值回归】ACF1=${t(ac)} 为负，趋势性弱。靠近均值做修复，目标勿贪，严格时间止盈止损${atrFlag}`
      case 'Range':
        return `【区间震荡】R²低且偏离小。上沿减、下沿接，等缩量收敛后放量突破再切换策略${atrFlag}`
      case 'ChoppyHV':
        return `【噪声高】趋势信号失真（R²低）且波动放大(ATR%)。少动/小仓，等波动回落或趋势显著再参与${atrFlag}`
      default:
        return `【中性】信号未定。耐心等待结构明朗；若参与，务必小仓并以ATR止损为主${atrFlag}`
    }
  }

  function makeSummaryNote(ctx) {
    const { trendPct, maSlope10, aboveMA, rsi, atrRatio, rr } = ctx
    let dir =
      (isFinite(trendPct) && trendPct >= 0.5 && isFinite(maSlope10) && maSlope10 >= 0.6) ? '顺势偏多' :
      (isFinite(trendPct) && trendPct <= -0.5 && isFinite(maSlope10) && maSlope10 <= -0.6) ? '顺势偏空' :
      '震荡观望'
    let action = ''
    if (dir === '顺势偏多') {
      action = (isFinite(rsi) && rsi >= 70) ? '优先等回踩，不追高；' : '回踩均线附近分批低吸；'
    } else if (dir === '顺势偏空') {
      action = (isFinite(rsi) && rsi <= 30) ? '谨慎左侧，等止跌信号；' : '反弹到压力位高抛为主；'
    } else {
      action = (isFinite(atrRatio) && atrRatio <= 0.8) ? '偏区间思路，高抛低吸；' : '方向待定，耐心等待；'
    }
    if (isFinite(rr)) {
      if (rr >= 2) action += 'R:R较高，可轻仓试错。'
      else if (rr < 1) action += 'R:R偏低，耐心等位。'
    }
    if (isFinite(atrRatio) && atrRatio >= 1.5) action += '波动放大，降低仓位并收紧止损。'
    return `${dir}。${action}`
  }

  // ========= 小组件 Option =========
  function buildSemiGauge(value, { min, max, title = '', unit = '%' }) {
    const isNA = value == null || !isFinite(value)
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
    const v = isNA ? 0 : clamp(value, min, max)
    return {
      series: [{
        type: 'gauge',
        startAngle: 180, endAngle: 0, min, max,
        axisLine: { lineStyle: { width: 8, color: [[0.33,'#d84a41'],[0.66,'#f6c343'],[1,'#2ca02c']] } },
        axisTick: { show: false }, splitLine: { show: false }, axisLabel: { show: false },
        pointer: { show: !isNA, length: '55%' },
        anchor:  { show: !isNA, size: 4 },
        detail: { valueAnimation: true, formatter: isNA ? '—' : (val) => `${val.toFixed(1)}${unit}`, offsetCenter: [0, '30%'], fontSize: 14 },
        title:  { show: true, offsetCenter: [0, '55%'], fontSize: 11 },
        data: [{ value: v, name: title }]
      }]
    }
  }

  function buildSparkline(dates, values) {
    return {
      grid: { top: 10, bottom: 6, left: 6, right: 6 },
      xAxis: { type: 'category', data: dates, axisLine: { show: false }, axisTick: { show: false }, axisLabel: { show: false } },
      yAxis: { type: 'value', axisLine: { show: false }, axisTick: { show: false }, axisLabel: { show: false }, splitLine: { show: false } },
      series: [{ type: 'line', data: values, smooth: true, symbol: 'none', areaStyle: {}, lineStyle: { width: 1.2 } }]
    }
  }

  function buildRRBullet(rr) {
    const val = Number.isFinite(rr) ? Math.max(0, Math.min(3, rr)) : 0
    return {
      grid: { top: 18, bottom: 8, left: 10, right: 10 },
      xAxis: { type: 'value', min: 0, max: 3, axisLabel: { show: false }, axisTick: { show: false }, splitLine: { show: false } },
      yAxis: { type: 'category', data: [''], axisLabel: { show: false }, axisTick: { show: false }, axisLine: { show: false } },
      series: [
        { type: 'bar', data: [3], barWidth: 14, itemStyle: { color: '#eee' }, silent: true, z: 0 },
        {
          type: 'bar',
          data: [val],
          barWidth: 10,
          itemStyle: { color: val >= 2 ? '#2ca02c' : (val >= 1 ? '#f6c343' : '#d84a41') },
          z: 2,
          markLine: { symbol: 'none', label: { show: true, formatter: '{c}x', fontSize: 10 }, data: [{ xAxis: 1 }, { xAxis: 2 }] }
        }
      ]
    }
  }

  // ========= 数据加载 =========
  async function loadSectors(){
    try{
      const { data } = await axios.get('/api/sectors')
      newSectors.value = (Array.isArray(data)?data:[])
        .map(s => typeof s==='string' ? {name:s} : (s && s.name ? {name:s.name} : null))
        .filter(Boolean)
    }catch(e){
      console.error('加载板块失败:', e); newSectors.value=[]
    }
  }

  async function loadStockList(){
    const params = {}
    if (selectedNewSector.value) params.sector = selectedNewSector.value
    if (onlyMyPosition.value)    params.hasPosition = 'true'
    try{
      const { data } = await axios.get('/api/stocks/names', { params })
      stocks.value = data
    }catch(e){
      console.error('加载股票列表失败:', e)
    }
  }

  // ========= 核心：加载图表 + 生成联动文案 =========
  async function loadStockChart(code){
    try{
      
      const { data: rows } = await axios.get(`/api/stocks/${code}/history15`, { params: { _t: Date.now() } })
      if (!rows?.length) {
        chartOptions.value[code] = { title: { text: `${code} — 无数据` }, series: [] }
        signalAdvice.value[code] = '— 无数据'
        widgetOptions.value[code] = { trendGauge:{series:[]}, rsiGauge:{series:[]}, volSpark:{series:[]}, rrBullet:{series:[]} }
        widgetNotes.value[code]   = { trend:'暂无数据', rsi:'暂无数据', vol:'暂无数据', rr:'暂无数据', summary:'暂无数据', regime:'暂无数据', regimeType:'—' }
        return
      }
      console.log(code, 'history15 length =', rows.length)
      const dates  = rows.map(r => r.update_time)
      const closes = rows.map(r => +r.current_price)
      const highs  = rows.map(r => +r.high_price)
      const lows   = rows.map(r => +r.low_price)

      // 主趋势线（用于主图 & 指标上下文）
      const ma320  = calcMA(closes, 320)

      // 先算 last，供 y 轴 fallback
      const last   = closes.at(-1)
      const maLast = ma320.at(-1)
      const trendPct = (Number.isFinite(last) && Number.isFinite(maLast)) ? ((last - maLast) / maLast) * 100 : null

      // 信号（基于 MA320）
      const { signals, bias1 } = generateSignals(dates, closes, ma320, highs, lows)
      biasValues.value[code] = {
        bias1: fmtNum(bias1.at(-1)),
        bias2: fmtNum(bias1.at(-1)),
        bias3: fmtNum(bias1.at(-1))
      }
      signalAdvice.value[code] = signals.length
        ? (signals.at(-1).type === 'buy'
            ? `买入 → 止盈: ${fmtNum(signals.at(-1).takeProfit)}，止损: ${fmtNum(signals.at(-1).stopLoss)}`
            : '卖出')
        : '--'

      // 轴范围（只参考 价格&MA320）
      const lowVals  = lows.filter(Number.isFinite)
      const highVals = highs.filter(Number.isFinite)
      const maVals   = ma320.filter(Number.isFinite)
      const yMinBase = Math.min(...(lowVals.length ? lowVals : [Infinity]), ...(maVals.length ? maVals : [Infinity]))
      const yMaxBase = Math.max(...(highVals.length ? highVals : [-Infinity]), ...(maVals.length ? maVals : [-Infinity]))
      const yMin     = Number.isFinite(yMinBase) ? yMinBase * 0.98 : (Number.isFinite(last) ? last * 0.98 : 0)
      const yMax     = Number.isFinite(yMaxBase) ? yMaxBase * 1.02 : (Number.isFinite(last) ? last * 1.02 : 1)

      const legendTop = isMobile.value ? 36 : 38
      const gridTop   = legendTop + (isMobile.value ? 24 : 26)
      const nameGap   = isMobile.value ? 10 : 12

      const rsiArr  = calcRSI(closes, 14)
      const rsiLast = rsiArr.at(-1)
      const atrArr = calcATR(highs, lows, closes, 14)
      const atrPctSeries = atrArr.map((a, i) => (Number.isFinite(a) && Number.isFinite(closes[i])) ? (a / closes[i]) * 100 : null)
      const sparkDates = dates.slice(-30)
      const sparkVals  = atrPctSeries.slice(-30).map(v => Number.isFinite(v) ? +v.toFixed(2) : 0)

      // R:R
      const lastSig = signals.at(-1)
      let rr = null
      if (lastSig && lastSig.type === 'buy' && Number.isFinite(lastSig.stopLoss) && Number.isFinite(lastSig.takeProfit) && Number.isFinite(last)) {
        const risk = Math.abs(last - lastSig.stopLoss)
        const reward = Math.abs(lastSig.takeProfit - last)
        rr = risk > 0 ? reward / risk : null
      } else if (Number.isFinite(last)) {
        const sl = last * 0.97, tp = last * 1.03
        rr = (tp - last) / (last - sl)
      }

      // 主图（收盘价 + MA320 + 信号；MA320 黄色虚线并在图例展示）
      chartOptions.value[code] = {
        title: { text: `${code} — MA320 趋势信号图 (15分钟)`, left: 'center', top: 6, textStyle: { fontSize: 14 } },
        tooltip: { trigger: 'axis' },
        legend: { data: ['收盘价','MA(320)','信号'], top: legendTop, left:'center', itemWidth:8, itemHeight:8, textStyle:{ fontSize:12 } },
        grid: { top: gridTop, left: 60, right: 16, bottom: 56 },
        xAxis: {
          type:'category', data:dates,
          axisLabel:{
            rotate:45,
            formatter:(v)=>{
              const iso = typeof v === 'string' && v.indexOf(' ') > 0 ? v.replace(' ', 'T') : v
              const d = new Date(iso)
              const hh = String(d.getHours()).padStart(2,'0')
              const mm = String(d.getMinutes()).padStart(2,'0')
              return `${hh}:${mm}`
            }
          }
        },
        yAxis:{ type:'value', name:'价格(元)', nameGap, min:yMin, max:yMax },
        series:[
          { name:'收盘价', type:'line', data:closes, smooth:true, symbol:'circle', symbolSize:4, lineStyle:{ width:1.5 }, z:2 },
          {
            name:'MA(320)', type:'line', data:ma320, smooth:true, symbol:'none',
            lineStyle:{ width:2, color:'#f4b000', type:'dashed' }, connectNulls:true, z:1
          },
          {
            name:'信号', type:'scatter',
            data:signals.map(sig=>[sig.coord[0], sig.coord[1], sig.text, sig.color]),
            symbol:'triangle', symbolSize:12,
            itemStyle:{ color:(p)=>p.data[3] },
            label:{ show:true, position:(p)=>p.data[2].includes('买入')?'top':'bottom', fontSize:12, fontWeight:'bold', formatter:(p)=>p.data[2] },
            z:10
          }
        ]
      }

      // —— 构建上下文 —— //
      const ctxI = buildIndicatorContext({ dates, closes, highs, lows, ma320, signals })
      const ctxR = buildRegimeContext   ({ dates, closes, highs, lows, code })

      // 拥挤/一致化提示
      const adxArr = calcADX(highs, lows, closes, 14)
      const adxLast = adxArr.at(-1)
      const hurst   = calcHurst(closes, 120)
      let crowdingNote = ''
      if (Number.isFinite(adxLast) && adxLast >= 25 && Number.isFinite(ctxI.rsi) && ctxI.rsi >= 70) {
        crowdingNote += `；拥挤警报(ADX=${adxLast.toFixed(1)}, RSI=${ctxI.rsi.toFixed(1)})`
      }
      if (Number.isFinite(hurst)) {
        if (hurst >= 0.60) crowdingNote += `；Hurst=${hurst.toFixed(2)}→偏趋势，追高需二次确认`
        else if (hurst <= 0.45) crowdingNote += `；Hurst=${hurst.toFixed(2)}→偏回归，突破需量能背书`
      }

      // 文案
      widgetNotes.value[code] = {
        trend:   makeTrendNote(ctxI),
        rsi:     makeRSINote(ctxI),
        vol:     makeVolNote(ctxI),
        rr:      makeRRNote(ctxI),
        summary: makeSummaryNote(ctxI),
        regime:  makeRegimeAdvice(ctxR),
        regimeType: ctxR.regime
      }
      if (crowdingNote) {
        widgetNotes.value[code].summary += crowdingNote
        widgetNotes.value[code].regime  += crowdingNote
      }
      widgetNotes.value[code].execution = makeExecutionAdvice({
        atrRatio: ctxI.atrRatio,
        rsi: ctxI.rsi,
        regime: ctxR.regime
      })

      // 小组件
      widgetOptions.value[code] = {
        trendGauge: buildSemiGauge(trendPct, { min: -5, max: 5, title: '与MA偏离', unit: '%' }),
        rsiGauge:   buildSemiGauge(Number.isFinite(rsiLast) ? rsiLast : null, { min: 0, max: 100, title: 'RSI', unit: '' }),
        volSpark:   buildSparkline(sparkDates, sparkVals),
        rrBullet:   buildRRBullet(rr)
      }

    }catch(e){
      console.error(`加载 ${code} 图表失败`, e)
      signalAdvice.value[code] = '— 数据源不可用'
      widgetOptions.value[code] = { trendGauge:{series:[]}, rsiGauge:{series:[]}, volSpark:{series:[]}, rrBullet:{series:[]} }
      widgetNotes.value[code]   = { trend:'数据暂不可用', rsi:'数据暂不可用', vol:'数据暂不可用', rr:'数据暂不可用', summary:'数据暂不可用', regime:'数据暂不可用', regimeType:'—' }
      chartOptions.value[code]  = { title: { text: `${code} — 数据加载失败` }, series: [] }
    }
  }

  // ========= 交互 =========
  function toggleStockSelection(stock){
    const code = stock.stock_code
    if (selectedStockCodes.value.includes(code)) {
      selectedStockCodes.value = selectedStockCodes.value.filter(c => c !== code)
      delete chartOptions.value[code]; delete biasValues.value[code]; delete signalAdvice.value[code]
    } else {
      selectedStockCodes.value.push(code)
      loadStockChart(code)
      if (isMobile.value) mobileSidebarOpen.value = false
    }
  }

  function onFilterChanged(){ loadStockList() }

  let mq
  const onMediaChange = () => {
    isMobile.value = mq.matches
    if (!isMobile.value) mobileSidebarOpen.value = false
  }

  // ========= 生命周期 =========
  onMounted(async ()=> {
    mq = window.matchMedia('(max-width: 992px)')
    onMediaChange()
    mq.addEventListener?.('change', onMediaChange)
    window.addEventListener('orientationchange', onMediaChange)

    await loadSectors()
    await loadStockList()
  })
  onUnmounted(() => {
    mq?.removeEventListener?.('change', onMediaChange)
    window.removeEventListener('orientationchange', onMediaChange)
  })

  watch(() => [selectedNewSector.value, onlyMyPosition.value], loadStockList)
  watch(filter, ()=>{/* 已在 onFilterChanged 触发 */})

  // ========= 暴露 =========
  return {
    // state
    newSectors, selectedNewSector, onlyMyPosition, filter, stocks,
    selectedStockCodes, collapsed, isMobile, mobileSidebarOpen,
    listRef, sidebarRef, chartOptions, biasValues, signalAdvice,
    // methods
    filteredStocks, getStockName, toggleStockSelection, onFilterChanged,
    widgetOptions, widgetNotes
  }
}
