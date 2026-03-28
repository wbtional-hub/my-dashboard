// src/utils/turnoverAlert.js
const num = (v, d=NaN) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : d
}

function quantile(arr, q){
  const a = (arr||[]).filter(x => Number.isFinite(x)).slice().sort((x,y)=>x-y)
  if (!a.length) return null
  const pos = (a.length - 1) * q
  const base = Math.floor(pos)
  const rest = pos - base
  if (a[base+1] == null) return a[base]
  return a[base] + rest * (a[base+1]-a[base])
}

function median(arr){ return quantile(arr, 0.5) }

// A股交易时段进度（09:30-11:30, 13:00-15:00）
export function cnSessionProgress(now = new Date()){
  const d = (now instanceof Date) ? now : new Date(now)
  const mins = d.getHours()*60 + d.getMinutes()

  const AM_S = 9*60+30, AM_E = 11*60+30
  const PM_S = 13*60+0, PM_E = 15*60+0
  const total = (AM_E-AM_S) + (PM_E-PM_S) // 240min

  let done = 0
  if (mins <= AM_S) done = 0
  else if (mins < AM_E) done = mins - AM_S
  else if (mins < PM_S) done = (AM_E - AM_S)
  else if (mins < PM_E) done = (AM_E - AM_S) + (mins - PM_S)
  else done = total

  const p = total ? (done/total) : 0
  return Math.max(0, Math.min(1, p))
}

// 判断是否“累计序列”（单调不减）
function looksCumulative(series){
  const a = (series||[]).map(x=>num(x, NaN)).filter(Number.isFinite)
  if (a.length < 6) return false
  let down = 0
  for (let i=1;i<a.length;i++){
    if (a[i] + 1e-9 < a[i-1]) down++
  }
  return down <= Math.max(1, Math.floor(a.length*0.05))
}

// 取“当前累计换手”（兼容：15m为累计 or 增量）
export function getIntradayCumTurnover(turnSeries15m){
  const s = (turnSeries15m||[]).map(v => num(v, NaN))
  const fin = s.filter(Number.isFinite)
  if (!fin.length) return null

  if (looksCumulative(fin)) {
    // 已经是当日累计
    return fin[fin.length - 1]
  }
  // 当根是增量：累加
  return fin.reduce((a,b)=>a+b,0)
}

export function buildTurnoverAlert({
  dailyTurns = [],        // 近20日（日换手%）
  todayTurn = null,       // 今日换手%（如果有）
  turn15mSeries = null,   // 15m换手序列（增量或累计）
  now = new Date()
}){
  const hist = (dailyTurns||[]).filter(v => Number.isFinite(v))
  const med = median(hist)
  const p90 = quantile(hist, 0.9)

  // 盘中预测
  const cum = turn15mSeries ? getIntradayCumTurnover(turn15mSeries) : null
  const prog = cnSessionProgress(now)
  const proj = (Number.isFinite(cum) && prog > 0.05) ? (cum / prog) : null

  const absWarn = 10
  const absStrong = 15
  const absExtreme = 25

  const relWarn = Math.max(absWarn, Number.isFinite(p90)?p90:absWarn)
  const relRatioWarn = (Number.isFinite(med) && med>0) ? (2*med) : null
  const lowWarn = Math.min(1, (Number.isFinite(med)?(0.35*med):1))

  // 选择“当前用哪个值触发”：有 todayTurn 用 todayTurn；否则用 proj
  const cur = Number.isFinite(todayTurn) ? todayTurn : proj

  // 判级
  let level = 'none' // none / watch / need
  let tag = '正常'
  let why = []

  if (Number.isFinite(cur)) {
    if (cur >= absExtreme) { level='need'; tag='极端'; why.push(`换手≈${cur.toFixed(1)}% ≥ ${absExtreme}%`) }
    else if (cur >= absStrong) { level='need'; tag='强预警'; why.push(`换手≈${cur.toFixed(1)}% ≥ ${absStrong}%`) }
    else if (cur >= absWarn) { level='watch'; tag='预警'; why.push(`换手≈${cur.toFixed(1)}% ≥ ${absWarn}%`) }

    if (Number.isFinite(p90) && cur >= p90) why.push(`高于近20日P90≈${p90.toFixed(1)}%`)
    if (Number.isFinite(relRatioWarn) && cur >= relRatioWarn) why.push(`≥ 2×中位数≈${med.toFixed(1)}%`)
    if (cur <= lowWarn) { level = (level==='none'?'watch':level); tag='低流动性'; why.push(`换手≈${cur.toFixed(2)}% ≤ ${lowWarn.toFixed(2)}%`) }
  }

  const chips = []
  if (Number.isFinite(todayTurn)) chips.push(`今日换手 ${todayTurn.toFixed(2)}%`)
  if (Number.isFinite(proj)) chips.push(`盘中预测 ${proj.toFixed(1)}%`)
  if (Number.isFinite(p90)) chips.push(`20日P90 ${p90.toFixed(1)}%`)
  if (Number.isFinite(med)) chips.push(`20日中位 ${med.toFixed(1)}%`)

  return {
    level, tag,
    cur, todayTurn, proj, cum, prog,
    p90, med,
    text: why.length ? `${tag}：${why.join('；')}` : '换手率正常',
    chips
  }
}
