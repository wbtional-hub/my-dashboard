// client/src/composables/positionCockpit.strategy.js

function num(v, d=0){ return Number.isFinite(Number(v)) ? Number(v) : d }

function mean(arr){
  const a = (arr||[]).filter(Number.isFinite)
  if(!a.length) return null
  return a.reduce((s,x)=>s+x,0) / a.length
}
function lastN(arr, n){
  const a = (arr||[]).filter(Number.isFinite)
  if(a.length < n) return []
  return a.slice(-n)
}
function pctRank(arr, v){
  const a = (arr||[]).filter(Number.isFinite)
  if(!a.length || !Number.isFinite(v)) return null
  let cnt = 0
  for(const x of a) if(x <= v) cnt++
  return cnt / a.length
}

/**
 * 量能评分：0~100
 * 目标：筛掉无量/弱量；放量+增量 才给“机会”
 */
function volumePack(vols=[], t15Vols=[]){
  const v = (vols||[]).map(Number).filter(x=>Number.isFinite(x) && x>0)
  const v15 = (t15Vols||[]).map(Number).filter(x=>Number.isFinite(x) && x>0)

  // 没量：直接 NO_DATA
  if(v.length < 20) {
    return {
      status: 'NO_DATA', // NO_DATA | FAIL | PASS
      score: 0,
      tag: '无量/数据不足',
      v5: null, v10: null, v20: null, v60: null,
      ratio5_20: null,
      pr60: null,
      intradayBoost: null,
    }
  }

  const v5  = mean(lastN(v, 5))
  const v10 = mean(lastN(v, 10))
  const v20 = mean(lastN(v, 20))
  const v60 = mean(lastN(v, 60))
  const vNow = v[v.length-1]

  const ratio5_20 = (v5 && v20) ? (v5 / v20) : null       // 近期是否增量
  const ratio20_60 = (v20 && v60) ? (v20 / v60) : null    // 中期是否抬高
  const pr60 = pctRank(lastN(v, 60), vNow)                // 当前量在60日里排位(0~1)

  // 盘中 15m 量能放大（可选，有就用）
  let intradayBoost = null
  if(v15.length >= 80){
    const a = mean(v15.slice(-40))      // 最近40根15m
    const b = mean(v15.slice(-80,-40))  // 前40根15m
    if(a && b) intradayBoost = a / b
  }

  // === 评分（你后面可随手调阈值）===
  let score = 0
  // 1) 增量（最重要）
  if(ratio5_20 != null){
    if(ratio5_20 >= 1.35) score += 45
    else if(ratio5_20 >= 1.20) score += 35
    else if(ratio5_20 >= 1.08) score += 22
    else if(ratio5_20 >= 0.95) score += 10
    else score += 0
  }
  // 2) 量级（排位）
  if(pr60 != null){
    if(pr60 >= 0.85) score += 30
    else if(pr60 >= 0.70) score += 22
    else if(pr60 >= 0.55) score += 14
    else score += 5
  }
  // 3) 中期抬量（防止昙花一现）
  if(ratio20_60 != null){
    if(ratio20_60 >= 1.15) score += 15
    else if(ratio20_60 >= 1.05) score += 10
    else if(ratio20_60 >= 0.95) score += 6
    else score += 2
  }
  // 4) 盘中放大加分（可选）
  if(intradayBoost != null){
    if(intradayBoost >= 1.25) score += 10
    else if(intradayBoost >= 1.12) score += 6
    else score += 2
  }

  // === 门槛：没量/弱量直接 FAIL ===
  // “只有成交量大的，才有机会”：要求【增量】+【排位】至少命中其一
  const incOK = (ratio5_20 != null && ratio5_20 >= 1.12)
  const bigOK = (pr60 != null && pr60 >= 0.70)
  const pass = (score >= 55) && (incOK || bigOK)

  const tag = pass
    ? (incOK && bigOK ? '放量+增量（强）' : incOK ? '增量（可做）' : '放量（可看）')
    : (score >= 35 ? '量能一般（不玩）' : '弱量/无量（不玩）')

  return {
    status: pass ? 'PASS' : 'FAIL',
    score,
    tag,
    v5, v10, v20, v60,
    ratio5_20,
    pr60,
    intradayBoost,
  }
}

function sma(arr, n){
  const out = new Array(arr.length).fill(null)
  let sum = 0
  for(let i=0;i<arr.length;i++){
    const v = num(arr[i], NaN)
    if(!Number.isFinite(v)){ out[i]=null; continue }
    sum += v
    if(i>=n) sum -= num(arr[i-n], 0)
    if(i>=n-1) out[i] = sum / n
  }
  return out
}
function lastValid(arr){
  for(let i=arr.length-1;i>=0;i--){
    const v = arr[i]
    if(Number.isFinite(v)) return v
  }
  return null
}
function minN(arr, n){
  const slice = (arr||[]).slice(-n).filter(Number.isFinite)
  if(!slice.length) return null
  return Math.min(...slice)
}
function maxN(arr, n){
  const slice = (arr||[]).slice(-n).filter(Number.isFinite)
  if(!slice.length) return null
  return Math.max(...slice)
}
function trendTag(cp, maFast, maSlow){
  if(!maFast || !maSlow) return '震荡'
  if(cp>maFast && maFast>maSlow) return '上行'
  if(cp<maFast && maFast<maSlow) return '下行'
  return '震荡'
}
function clamp(x, a, b){ return Math.max(a, Math.min(b, x)) }

function stdev(arr){
  const xs = (arr||[]).filter(Number.isFinite)
  if(xs.length < 5) return null
  const m = xs.reduce((s,v)=>s+v,0)/xs.length
  const v = xs.reduce((s,x)=>s+(x-m)*(x-m),0)/xs.length
  return Math.sqrt(v)
}
function rsi14(closes){
  const xs = (closes||[]).filter(Number.isFinite)
  if(xs.length < 15) return null
  let gain=0, loss=0
  for(let i=xs.length-14;i<xs.length;i++){
    const ch = xs[i] - xs[i-1]
    if(ch>=0) gain += ch
    else loss += -ch
  }
  if(gain+loss === 0) return 50
  const rs = loss === 0 ? 100 : gain / loss
  return 100 - (100 / (1 + rs))
}
function retN(closes, n=10){
  const xs = (closes||[]).filter(Number.isFinite)
  if(xs.length < n+1) return null
  const a = xs.at(-1), b = xs.at(-1-n)
  if(!b) return null
  return (a/b - 1)
}

// 把“换手预警对象”归一成 HIGH/MID/LOW
function turnoverLevel(turnoverAlert){
  if(!turnoverAlert) return null
  if(typeof turnoverAlert === 'string'){
    const s = turnoverAlert.toUpperCase()
    if(s.includes('高') || s.includes('HIGH') || s.includes('红')) return 'HIGH'
    if(s.includes('中') || s.includes('MID') || s.includes('黄')) return 'MID'
    return 'LOW'
  }
  const L = String(turnoverAlert.level || turnoverAlert.tone || turnoverAlert.tag || '').toUpperCase()
  if(L.includes('HIGH') || L.includes('NEG') || L==='RED') return 'HIGH'
  if(L.includes('MID')  || L.includes('WARN')|| L==='YELLOW') return 'MID'
  return 'LOW'
}

function roundLot(qty){
  const n = Math.floor(Number(qty) || 0)
  return Math.floor(n / 100) * 100
}

// ✅ 账户风控：做T缩手/停手
function tCoefByAccountRisk(accountRisk){
  const r = String(accountRisk || 'GREEN').toUpperCase()
  if(r === 'GREEN') return 1.0
  if(r === 'YELLOW') return 0.5
  return 0.0 // RED/STOP
}
function tCoefByTurnoverRisk(turnoverRisk){
  const r = String(turnoverRisk || 'NORMAL').toUpperCase()
  if(r === 'HIGH') return 0.5   // ✅日换手HIGH：股数减半
  return 1.0
}

// ✅ 双仓默认（仅当没落库时兜底）
function dualWarehousePct(riskStyle){
  if(riskStyle === 'FAST') return { basePct: 0.55, floatPct: 0.45 }
  return { basePct: 0.70, floatPct: 0.30 }
}

// ✅ 本次做T动多少“浮动仓”（按持仓集中度 weight 分段）——只用于“股数”计划
function rollFloatByWeight(weight, riskStyle, mode){
  const w = Number(weight)
  const style = (riskStyle === 'FAST') ? 'FAST' : 'SAFE'
  let roll = 0

  // 仓位越重 -> 动得越少
  if(style === 'SAFE'){
    if(w >= 0.30) roll = (mode==='SHORT'?0.20:0.15)
    else if(w >= 0.15) roll = (mode==='SHORT'?0.30:0.22)
    else if(w >= 0.05) roll = (mode==='SHORT'?0.40:0.30)
    else roll = (mode==='SHORT'?0.55:0.40)
  }else{
    if(w >= 0.30) roll = (mode==='SHORT'?0.30:0.22)
    else if(w >= 0.15) roll = (mode==='SHORT'?0.45:0.35)
    else if(w >= 0.05) roll = (mode==='SHORT'?0.60:0.45)
    else roll = (mode==='SHORT'?0.75:0.55)
  }
  return clamp(roll, 0.15, 0.85)
}
function fmt2(x){
  const n = Number(x)
  return Number.isFinite(n) ? n.toFixed(2) : '--'
}

// target 相对 current：需要上涨/下跌多少才能到 target
// 卖出目标：现价>=卖出价 -> “已高于卖出价”；否则 -> “还需上涨”
function gapToSell(current, sellPrice){
  const cur = Number(current)
  const tar = Number(sellPrice)
  if(!Number.isFinite(cur) || cur<=0 || !Number.isFinite(tar) || tar<=0) return ''
  const diff = tar - cur
  const pct  = diff / cur * 100
  if(Math.abs(diff) < 1e-9) return `｜现价 ${fmt2(cur)}｜= 卖出价（0.00%）`
  if(diff > 0) return `｜现价 ${fmt2(cur)}｜距卖出价还需上涨 +${fmt2(diff)}（+${pct.toFixed(2)}%）`
  return `｜现价 ${fmt2(cur)}｜已高于卖出价 +${fmt2(-diff)}（+${Math.abs(pct).toFixed(2)}%）`
}

// 买入目标：现价<=买入价 -> “已低于买入价”；否则 -> “还需下跌”
function gapToBuy(current, buyPrice){
  const cur = Number(current)
  const tar = Number(buyPrice)
  if(!Number.isFinite(cur) || cur<=0 || !Number.isFinite(tar) || tar<=0) return ''
  const diff = tar - cur
  const pct  = diff / cur * 100
  if(Math.abs(diff) < 1e-9) return `｜现价 ${fmt2(cur)}｜= 买入价（0.00%）`
  if(diff < 0) return `｜现价 ${fmt2(cur)}｜距买入价还需下跌 ${fmt2(-diff)}（-${Math.abs(pct).toFixed(2)}%）`
  return `｜现价 ${fmt2(cur)}｜已低于买入价 ${fmt2(diff)}（-${Math.abs(pct).toFixed(2)}%）`
}


/**
 * ✅ 股数版做T计划
 * - coreShares：锚定总股数（你原来“1000股”） -> 必须落库才能一直知道
 * - baseShares：底仓股数（例如 400）
 * - positionShares：当前实时持仓股数（可能已卖成 700）
 */
function buildTPlanShares({
  positionShares,
  baseShares,
  coreShares,
  rollFloat,
  rangeLow,
  rangeHigh,
  accountRisk,
  turnoverRisk
}){

  const pos  = Math.max(0, Number(positionShares)||0)
  const base = Math.max(0, Number(baseShares)||0)
  const core = Math.max(0, Number(coreShares)||0)

  // 没有锚点，就不给出“股数版可执行”
  if(core <= 0 || core < base) return {
    enabled:false,
    reason:'未设置 core_shares/base_shares（请在弹窗里保存一次：底仓/锚定总股数）',
    baseShares: base,
    coreShares: core,
    tFloatShares: 0,
    sellQty: 0,
    buyQty: 0,
    rangeLow, rangeHigh
  }

 // ✅ 系数：账户风控 + 日线换手风控
const coef  = tCoefByAccountRisk(accountRisk)
const tCoef = tCoefByTurnoverRisk(turnoverRisk)

// 账户 STOP/RED：直接停手（只允许减仓风控）
if(coef <= 0){
  const tFloat = Math.max(0, core - base)
  return {
    enabled:false,
    reason:`账户风控 ${accountRisk}：停止做T（只允许减仓风控）`,
    baseShares: base,
    coreShares: core,
    tFloatShares: tFloat,
    sellQty: 0,
    buyQty: 0,
    rangeLow, rangeHigh
  }
}

const tFloat = Math.max(0, core - base)

// ✅ 本次动作股数：动“浮动仓”的 rollFloat（再乘账户缩手系数 + 日线换手系数）
const thisMove = Math.max(0, tFloat * rollFloat * coef * tCoef)


  // ✅ 当前可卖：pos - base（不能卖到底仓）
  const sellable = Math.max(0, pos - base)

  // ✅ 当前需要回补：core - pos（回补到锚定总股数）
  const needBuy = Math.max(0, core - pos)

  // ✅ 本次动作股数：动“浮动仓”的 rollFloat（再乘账户缩手系数）


  // ✅ 卖：最多卖 sellable；买：最多买 needBuy
  const sellQty = Math.min(roundLot(thisMove), sellable)
  const buyQty  = Math.min(roundLot(thisMove), needBuy)

  return {
    enabled:true,
    reason: coef===1 ? '股数版做T（正常）' : '账户YELLOW：股数做T自动缩手',
    baseShares: base,
    coreShares: core,
    tFloatShares: tFloat,
    sellQty,
    buyQty,
    rangeLow, rangeHigh
  }
}

/**
 * buildDecisionPack
 */
export function buildDecisionPack({
  mode,
  riskStyle='SAFE',
  closes,
  vols,

  // ✅ 15m 序列（优先用它定义做T区间）
  t15Closes = [],
  t15Vols = [],

  heat,
  currentPrice,
  position,
  cost,
  weight = 0,
  turnoverAlert = null,
turnoverRisk = 'NORMAL',
  // ✅ 双仓锚点（来自 positions 表）
  baseShares = 0,
  coreShares = 0,

  // ✅ 账户风控（来自 overlay）
  accountRisk = 'GREEN'
}){

  const cp = num(currentPrice, 0)
  const pos = num(position, 0)
  const c0 = num(cost, 0)
  const pnlPct = c0 ? (cp - c0)/c0 : 0
  const pnlPos = pnlPct >= 0

  // === 均线体系 ===
  const ma10  = lastValid(sma(closes, 10))
  const ma20  = lastValid(sma(closes, 20))
  const ma60  = lastValid(sma(closes, 60))
  const ma120 = lastValid(sma(closes, 120))

  const protect = mode === 'SHORT'
    ? (ma20 || ma10 || ma60 || cp)
    : (ma60 || ma20 || ma120 || cp)

  const supportD = minN(closes, mode === 'SHORT' ? 20 : 60) || protect
  const resistD  = maxN(closes, mode === 'SHORT' ? 20 : 60) || cp

  const distProtectPct = protect ? (cp - protect)/protect : 0

  const trend = mode === 'SHORT'
    ? trendTag(cp, ma10, ma20)
    : trendTag(cp, ma20, ma60)

  // === 热度/情绪（展示层）===
  const heatVal = num(heat?.heat, 0)
  const volCoef = num(heat?.volCoef, 0)
  const mood =
    heatVal >= 2 ? '情绪 偏多' :
    heatVal <= -2 ? '情绪 偏空' :
    heatVal >= 0.8 ? '情绪 微多' :
    heatVal <= -0.8 ? '情绪 微空' :
    '情绪 中性'

  // === 1) 风控优先：跌破保护线 ===
  const buffer = mode === 'SHORT' ? 0.006 : 0.012
  const brokeProtect = protect ? (cp < protect * (1 - buffer)) : false

  // === 2) 做T基础门槛 ===
  const nearCost = c0 ? Math.abs((cp-c0)/c0) <= 0.12 : false
  const mildDrawdown = pnlPct <= 0 && pnlPct >= -0.25
  const isRange = trend === '震荡'
  const canTBase = pos>0 && !brokeProtect && (isRange || (trend==='下行' && !brokeProtect)) && (nearCost || mildDrawdown)

  // === 3) 场景识别（给你卡片提示用）===
  const lb1 = mode==='SHORT' ? 20 : 40
  const lb2 = mode==='SHORT' ? 60 : 100
  const volNow = stdev((closes||[]).slice(-lb1))
  const volBase = stdev((closes||[]).slice(-lb2, -lb1))
  const volExpand = (volNow != null && volBase != null) ? (volNow > volBase * 1.35) : false

  const keyCritical = protect ? (Math.abs(distProtectPct) <= (mode==='SHORT'?0.008:0.015)) : false
  const trendUncertain =
    (trend === '震荡') ||
    (ma10 && ma20 && Math.abs(ma10-ma20)/ma20 < 0.006) ||
    (ma20 && ma60 && Math.abs(ma20-ma60)/ma60 < 0.008)

  const rsiVal = rsi14(closes)
  const r10 = retN(closes, mode==='SHORT' ? 10 : 20)

  const extremeOB = (rsiVal != null && rsiVal >= 78) || (r10 != null && r10 >= (mode==='SHORT'?0.12:0.18))
  const extremeOS = (rsiVal != null && rsiVal <= 22) || (r10 != null && r10 <= (mode==='SHORT'?-0.12:-0.18))

  const tLv = turnoverLevel(turnoverAlert)
  const turnHigh = (tLv === 'HIGH')
  const turnLow  = (tLv === 'LOW' && turnoverAlert)

  const w = Number.isFinite(weight) ? weight : 0
  const heavy = w >= (riskStyle==='FAST' ? 0.18 : 0.15)
  const light = w > 0 && w <= (riskStyle==='FAST' ? 0.05 : 0.03)
  const deepUnderwaterWeak = (pnlPct <= -0.30 && trend === '下行')

    // === 0) 量能门槛：无量/弱量 -> 不玩 ===
  const vpack = volumePack(vols, t15Vols)
  const volPass = (vpack.status === 'PASS')

  // 给 UI 的量能标签
  const volChip = {
    text: `量能 ${vpack.tag} ${Number.isFinite(vpack.score) ? vpack.score.toFixed(0) : ''}`,
    tone: volPass ? 'pos' : (vpack.status === 'NO_DATA' ? 'neg' : 'warn')
  }

  // === 4) 做T区间：优先 15分钟区间（最近一段），否则日线区间 ===
  const t15 = (t15Closes||[]).filter(Number.isFinite)
  const look = mode==='SHORT' ? 64 : 96   // 约 1~1.5 天（15m）
  const t15Slice = t15.length >= 20 ? t15.slice(-look) : []
  const tLow15  = t15Slice.length ? Math.min(...t15Slice) : null
  const tHigh15 = t15Slice.length ? Math.max(...t15Slice) : null

  const rangeLow  = (tLow15  != null) ? tLow15  : supportD
  const rangeHigh = (tHigh15 != null) ? tHigh15 : resistD

  // 空间不足：区间太窄不值得T
  const spacePct = (rangeHigh && rangeLow && cp>0) ? ((rangeHigh - rangeLow)/cp) : null
  const spaceInsufficient = (spacePct != null) ? (spacePct <= (mode==='SHORT'?0.030:0.045)) : false

  let scene = '趋势不确定'
  if(keyCritical) scene = '关键位临界'
  else if(extremeOB) scene = '极端超买'
  else if(extremeOS) scene = '极端超卖'
  else if(turnHigh) scene = '换手异常过高'
  else if(turnLow) scene = '换手异常过低'
  else if(volExpand) scene = '波动异常放大'
  else if(heavy) scene = '仓位过重'
  else if(light) scene = '仓位过轻'
  else if(deepUnderwaterWeak) scene = '深套弱势'
  else if(spaceInsufficient) scene = '空间不足不划算'
  else if(trendUncertain) scene = '趋势不确定'

  // ✅ 没量/弱量：禁止做T（你说“没成交量就不玩”）
  const canTDetail = canTBase && !spaceInsufficient && volPass

  // === 5) 动作分类（不破坏你原逻辑）===
  let actionGroup = 'none'
  let actionTitle = '其他'
  let actionReason = ''

  if(pos <= 0 && !volPass){
    actionGroup = 'none'
    actionTitle = '跳过：量能不够（不玩）'
    actionReason = '无量/弱量：不参与、不研究'
  } else if(pos <= 0){
    actionGroup = 'none'
    actionTitle = mode==='SHORT' ? '不持仓（短线）' : '不持仓（长线）'
    actionReason = volPass ? '量能合格，可进入候选池' : '当前无持仓'
  } else if(brokeProtect){
    actionGroup = 'need'
    actionTitle = '减仓/退出（防套）'
    actionReason = '跌破保护线'
  }else{
    if(trend === '上行'){
      actionGroup = 'hold'
      actionTitle = '持有（不下车）'
      actionReason = mode==='SHORT' ? '短线结构仍强' : '趋势向上，顺势持有'
    }else{
      actionGroup = 'watch'
      actionTitle = '观察（等确认）'
      actionReason = isRange ? '结构不差但不够强' : '趋势转弱，先观察'
    }
  }

  // === 6) 生成 tPlan（股数+价格，可直接照做）===
  let tPlan = null
  if(canTDetail){
    // ✅ 挂单价：用区间边缘 + 微小偏移（避免卡在同一价位）
    const lo = rangeLow  * (mode==='SHORT'?0.998:0.996)
    const hi = rangeHigh * (mode==='SHORT'?1.002:1.004)

    // ✅ 若没落库：用默认双仓比例先“自动建议”（但会提示你保存一次）
    let baseS = Math.max(0, Number(baseShares)||0)
    let coreS = Math.max(0, Number(coreShares)||0)
    const hasAnchor = coreS > 0 && coreS >= baseS

    if(!hasAnchor){
      // core 默认取“当前持仓”（临时锚点）
      coreS = pos
      const { basePct } = dualWarehousePct(riskStyle==='FAST'?'FAST':'SAFE')
      baseS = roundLot(pos * basePct)
      // 避免 base 超过 pos
      baseS = Math.min(baseS, pos)
    }

    // ✅ 本次动浮动仓比例（按 weight + 风格 + 模式）
    const rollFloat = rollFloatByWeight(w, riskStyle==='FAST'?'FAST':'SAFE', mode)

    const sharesPlan = buildTPlanShares({
  positionShares: pos,
  baseShares: baseS,
  coreShares: coreS,
  rollFloat,
  rangeLow: lo,
  rangeHigh: hi,
  accountRisk,
  turnoverRisk
})


    const steps = []
    const warn = []

    if(pnlPos){
steps.push(`卖出：靠近上沿 ${hi.toFixed(2)}，卖 ${sharesPlan.sellQty} 股（不动底仓）${gapToSell(cp, hi)}`)
steps.push(`回补：回到下沿 ${lo.toFixed(2)}，买 ${sharesPlan.buyQty} 股（补回到锚定股数）${gapToBuy(cp, lo)}`)
steps.push(`若继续上冲：只在上沿附近继续“分批卖”，别追高回补`)

}else{
  steps.push(`回补：靠近下沿 ${lo.toFixed(2)}，买 ${sharesPlan.buyQty} 股（分批）${gapToBuy(cp, lo)}`)
steps.push(`反弹：回到上沿 ${hi.toFixed(2)}，卖 ${sharesPlan.sellQty} 股（先把现金收回来）${gapToSell(cp, hi)}`)

  steps.push(`若继续下探：只在更低一档回补，避免一次打光`)
  warn.push('亏损T底线：必须在上沿卖回去，禁止一路补成摊平')
}


    if(scene.includes('关键位')) warn.push('关键位临界：先小T，破位就停')
    if(scene.includes('超买')) warn.push('极端超买：以“减”为主，减少回撤')
    if(scene.includes('超卖')) warn.push('极端超卖：以“买”为主，但分批')
    if(scene.includes('换手异常过高')) warn.push('换手过高：冲高回落概率大，本次股数自动缩手')
    if(scene.includes('波动异常')) warn.push('波动放大：挂单别追价，拉宽价差')
    if(scene.includes('仓位过重')) warn.push('仓位重：宁可少做，先控风险')
    if(scene.includes('空间不足')) warn.push('空间不足：不划算，宁可不做T')

    // ✅ 账户风控“降速/停手”明确写给你
    // ✅ 日线换手风控提示
if(String(turnoverRisk).toUpperCase() === 'HIGH'){
  warn.unshift('日线换手HIGH：进入防守做T（股数已自动减半，优先减不追）')
}

// ✅ 账户风控“降速/停手”明确写给你
const r = String(accountRisk||'GREEN').toUpperCase()
if(r === 'YELLOW') warn.unshift('账户YELLOW：本次做T已自动缩手（股数减半）')
if(r === 'RED' || r === 'STOP') warn.unshift(`账户${r}：暂停回补，只允许减仓风控`)


    // ✅ 未落库也提示你“保存一次”后就永远知道原核心仓
    if(!hasAnchor){
      warn.unshift('提示：当前用“临时锚点=当前持仓”推算；请在弹窗里保存 core/base 股数，之后卖出也不会丢锚点')
    }

    const tone = pnlPos ? 'pos' : 'warn'
    tPlan = {
      tag: `${scene}${pnlPos ? '盈利做T' : '亏损做T'}`,
      tone,
      title: '做T可执行计划（股数+价格）',
      band: { lo, hi },
      shares: sharesPlan,
      steps,
      warn
    }
  }

  // === 展示 chips ===
  const chips = [
    
    { text: trend, tone: (trend==='上行'?'pos':trend==='下行'?'neg':'mid') },
    { text: `距保护线 ${(distProtectPct*100).toFixed(2)}%`, tone: distProtectPct>=0 ? 'pos':'neg' },
    { text: `热 ${heatVal.toFixed(2)}`, tone: heatVal>=0 ? 'pos':'neg' },
    { text: mood, tone: (mood.includes('偏空')||mood.includes('微空')) ? 'warn' : (mood.includes('偏多')||mood.includes('微多')) ? 'pos' : 'mid' }
  ]
  if(tPlan?.shares?.enabled){
    chips.unshift({ text: `T 卖${tPlan.shares.sellQty}/买${tPlan.shares.buyQty}`, tone: tPlan.tone || 'warn' })
    if(actionGroup !== 'need') chips.unshift({ text: '做T：按股数执行', tone: 'warn' })
  }

  return {
    actionGroup,
    actionTitle,
    actionReason,
turnoverRisk, 
 // ✅ 量能输出（给列表过滤/排序用）
    volStatus: vpack.status,
    volScore: vpack.score,
    volTag: vpack.tag,
    protectPrice: protect,
    supportPrice: supportD,
    resistPrice: resistD,

    chips,
    tPlan,
    mode
  }
}
