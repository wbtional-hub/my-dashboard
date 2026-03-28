import { ref, computed } from 'vue'
import axios from 'axios'
import { buildDecisionPack } from './positionCockpit.strategy'
import { buildTurnoverAlert } from '@/utils/turnoverAlert'


// responsive
export const isMobile = ref(false)
function updateIsMobile(){
  isMobile.value = window.matchMedia('(max-width: 992px)').matches
}
if (typeof window !== 'undefined') {
  updateIsMobile()
  window.addEventListener('resize', updateIsMobile, { passive: true })
}
export function disposeResponsive(){
  try { window.removeEventListener('resize', updateIsMobile) } catch {}
}

/** ============ state ============ */
export const loading = ref(false)
export const error = ref('')
export const onlyMyPosition = ref(true)

export const holdings = ref([]) // 全量持仓数据（含计算字段）
export const selectedCode = ref('')
export const detailOpen = ref(false)

export const selected = computed(()=>{
  const raw = normalizeCode(selectedCode.value)
  if(!raw) return null
  return holdings.value.find(r => normalizeCode(r.stock_code) === raw) || null
})

export function openDetail(row){
  selectedCode.value = normalizeCode(row?.stock_code)
  detailOpen.value = true
}


/** ============ Account HWM 风控（5%最大回撤）=========== */
const HWM_KEY = 'pcockpit_hwm_v1'
export const accountEquity = ref(0)
export const accountHwm = ref(0)
export const accountDdPct = ref(0)        // 0~1
export const accountRisk = ref('GREEN')   // GREEN|YELLOW|RED|STOP
export const accountCash = ref(0)
export const accountSuggestedPosition = ref(0)
export const accountActualPosition = ref(0)
export const accountProfileSaving = ref(false)

function loadHwmCache(){
  try{
    const v = Number(localStorage.getItem(HWM_KEY))
    if(Number.isFinite(v) && v > 0) accountHwm.value = v
  }catch{}
}
function persistHwmCache(){
  try{
    if(Number.isFinite(accountHwm.value) && accountHwm.value > 0){
      localStorage.setItem(HWM_KEY, String(accountHwm.value))
    }
  }catch{}
}
export const accountDebt = ref(0)   // ✅ 融资负债（借款余额）
export function setAccountDebt(v){
  const n = Number(v)
  accountDebt.value = Number.isFinite(n) ? n : 0
  reapplyOverlayAndResort()
}
export function setAccountCash(v){
  const n = Number(v)
  accountCash.value = Number.isFinite(n) ? n : 0
  // ✅ 现金改变也要重算 overlay+排序
  reapplyOverlayAndResort()
}
export function setAccountSuggestedPosition(v){
  const n = Number(v)
  accountSuggestedPosition.value = Number.isFinite(n) ? n : 0
}
export function setAccountActualPosition(v){
  const n = Number(v)
  accountActualPosition.value = Number.isFinite(n) ? n : 0
}

export async function loadAccountProfile(){
  const { data } = await axios.get('/api/account-profile')
  const row = data?.data || {}
  accountCash.value = num(row.cash_amount, 0)
  accountDebt.value = num(row.financing_amount, 0)
  accountSuggestedPosition.value = num(row.suggested_position, 0)
  accountActualPosition.value = num(row.actual_position, 0)
}

export async function saveAccountProfile(){
  accountProfileSaving.value = true
  try{
    const { data } = await axios.post('/api/account-profile', {
      cash_amount: num(accountCash.value, 0),
      financing_amount: num(accountDebt.value, 0),
      suggested_position: num(accountSuggestedPosition.value, 0),
      actual_position: num(accountActualPosition.value, 0)
    })
    const row = data?.data || {}
    accountCash.value = num(row.cash_amount, 0)
    accountDebt.value = num(row.financing_amount, 0)
    accountSuggestedPosition.value = num(row.suggested_position, 0)
    accountActualPosition.value = num(row.actual_position, 0)
    reapplyOverlayAndResort()
    window?.$toast?.success?.('账户概览已保存')
  }catch(e){
    console.error('[cockpit] saveAccountProfile failed:', e)
    window?.$toast?.error?.('账户概览保存失败')
  }finally{
    accountProfileSaving.value = false
  }
}
function calcAccountRisk(){
  const eq = Number(accountEquity.value) || 0
  if(eq <= 0) { accountDdPct.value = 0; accountRisk.value = 'GREEN'; return }

  if(accountHwm.value <= 0) accountHwm.value = eq
  if(eq > accountHwm.value) accountHwm.value = eq

  const dd = (accountHwm.value - eq) / accountHwm.value
  accountDdPct.value = dd

  // 你的设计：2/3.5/5 分级
  if(dd >= 0.05) accountRisk.value = 'STOP'
  else if(dd >= 0.035) accountRisk.value = 'RED'
  else if(dd >= 0.02) accountRisk.value = 'YELLOW'
  else accountRisk.value = 'GREEN'

  persistHwmCache()
}

/** ============ quote：拿 current_price + previous_close（用于当日涨跌幅）=========== */
async function loadQuote(raw){
  try{
    const { data } = await axios.get(`/api/stocks/${raw}/quote`)
    const cp = num(data?.current_price ?? data?.price ?? data?.currentPrice, 0)
    const prev = num(data?.previous_close ?? data?.pre_close ?? data?.prevClose, 0)
    return { currentPrice: cp, prevClose: prev }
  }catch(e){
    try{
      const { data } = await axios.get(`/api/stocks/${raw}/lastPrice`)
      return { currentPrice: num(data?.price, 0), prevClose: 0 }
    }catch{
      return { currentPrice: 0, prevClose: 0 }
    }
  }
}

/** ============ 技术小工具 ============ */


const num = (v, d=0) => Number.isFinite(Number(v)) ? Number(v) : d
const normalizeCode = (c='') => String(c).trim().toLowerCase().replace(/^(sh|sz)/,'')
const addPrefix = (code='') => {
  const raw = normalizeCode(code)
  if(!/^\d{6}$/.test(raw)) return String(code||'')
  return raw.startsWith('6') ? `sh${raw}` : `sz${raw}`
}
// ✅ 只用于 sector 取值，避免空格/undefined 造成“未分类”
const cleanStr = (v) => String(v ?? '').trim()

async function asyncPool(limit, arr, iterator){
  const ret=[]
  const executing=[]
  for(const item of arr){
    const p = Promise.resolve().then(()=>iterator(item))
    ret.push(p)
    const e = p.then(()=>executing.splice(executing.indexOf(e),1))
    executing.push(e)
    if(executing.length >= limit) await Promise.race(executing)
  }
  return Promise.all(ret)
}

function turnoverRiskDaily(dailyTurns){
  const arr = (dailyTurns || []).filter(Number.isFinite).slice(-20)
  if(arr.length < 10) return { risk:'NORMAL', ratio:1, today:null, base:null }

  const today = arr[arr.length-1]
  const s = [...arr].sort((a,b)=>a-b)
  const base = s[Math.floor(s.length/2)] || 0.000001
  const ratio = base > 0 ? (today / base) : 1

  // ✅阈值：1.8倍算“放量异常”，2.2倍算“爆量”
  const risk = (ratio >= 1.8) ? 'HIGH' : 'NORMAL'
  return { risk, ratio, today, base }
}

// ===== 换手预警：单只股票计算（放在 asyncPool 下面）=====
async function fetchTurnoverAlert(axios, raw){
  // raw 这里用你现有的 normalizeCode 后的 6 位数字（refreshAll 里传 raw）
  let dailyTurns = []
  let t15 = []

  // ① 日线换手（近20日）
  try{
    // ⚠️ 这里的接口路径你要按你后端实际有的来改
    // 如果你后端没有 /history 或没有 turnover_rate 字段，会走 catch，不会影响页面
    const { data: dailyRows } = await axios.get(`/api/stocks/${raw}/history`, { params: { limit: 60, _t: Date.now() } })
    dailyTurns = (dailyRows || [])
      .map(r => {
  const x = Number(r.turnover_rate ?? r.turnoverRate ?? r.turn ?? r.tr)
  if(!Number.isFinite(x)) return NaN
  return x > 0 && x < 1 ? x * 100 : x  // ✅0~1 自动转成百分比
})
      .filter(Number.isFinite)
      .slice(-20)
  }catch{}

  // ② 15分钟换手（盘中预测用，可选）
  try{
    const { data: rows15 } = await axios.get(`/api/stocks/${raw}/history15`, { params: { _t: Date.now() } })
    t15 = (rows15 || [])
      .map(r => {
  const x = Number(r.turnover_rate ?? r.turnoverRate ?? r.turn ?? r.tr)
  if(!Number.isFinite(x)) return NaN
  return x > 0 && x < 1 ? x * 100 : x  // ✅0~1 自动转成百分比
})
      .filter(Number.isFinite)
  }catch{}

  // ③ 生成预警对象（你已经 import 了 buildTurnoverAlert）
  // ⚠️ 如果你的 buildTurnoverAlert 入参不是这个结构，就按 utils/turnoverAlert.js 里定义改这里这一行
  const alert = buildTurnoverAlert({
  dailyTurns,
  turn15mSeries: t15,
  now: new Date()
}) || {}

const dr = turnoverRiskDaily(dailyTurns)
return {
  ...alert,
  dailyRisk: dr.risk,       // 'NORMAL' | 'HIGH'
  dailyRatio: dr.ratio,     // 今日 / 20日中位数
  todayTurn: dr.today,      // 今日换手（%）
  baseTurn: dr.base         // 20日中位数换手（%）
}


}


/** ============ 每只股票：策略模式（默认长线） ============ */
const MODE_KEY = 'pcockpit_strategy_mode_v1'
export const strategyModeMap = ref({}) // { [rawCode]: 'LONG'|'SHORT' }

// ============ 每只股票：风格（稳健/激进） ============
const RISK_KEY = 'pcockpit_risk_style_v1'
export const riskStyleMap = ref({}) // { [rawCode]: 'SAFE'|'FAST' }

function loadRiskCache(){
  try{
    const s = localStorage.getItem(RISK_KEY)
    const obj = s ? JSON.parse(s) : {}
    if(obj && typeof obj === 'object') riskStyleMap.value = obj
  }catch{}
}
function persistRiskCache(){
  try{ localStorage.setItem(RISK_KEY, JSON.stringify(riskStyleMap.value || {})) }catch{}
}
function getRaw(code){
  return normalizeCode(code)
}
export function getRiskStyle(code){
  const raw = getRaw(code)
  return riskStyleMap.value?.[raw] === 'FAST' ? 'FAST' : 'SAFE'
}
export function setRiskStyle(code, style /* 'SAFE'|'FAST' */){
  const raw = getRaw(code)
  if(!raw) return
  riskStyleMap.value = { ...(riskStyleMap.value||{}), [raw]: (style==='FAST'?'FAST':'SAFE') }
  persistRiskCache()
  recomputeOne(raw) // ✅ 内部会 reapplyOverlayAndResort
}

function loadModeCache(){
  try{
    const s = localStorage.getItem(MODE_KEY)
    const obj = s ? JSON.parse(s) : {}
    if(obj && typeof obj === 'object') strategyModeMap.value = obj
  }catch{}
}
function persistModeCache(){
  try{ localStorage.setItem(MODE_KEY, JSON.stringify(strategyModeMap.value || {})) }catch{}
}
export function getStrategyMode(code){
  const raw = getRaw(code)
  return strategyModeMap.value?.[raw] === 'SHORT' ? 'SHORT' : 'LONG'
}
export function setStrategyMode(code, mode /* 'LONG'|'SHORT' */){
  const raw = getRaw(code)
  if(!raw) return
  strategyModeMap.value = { ...(strategyModeMap.value||{}), [raw]: (mode==='SHORT'?'SHORT':'LONG') }
  persistModeCache()
  recomputeOne(raw) // ✅ 内部会 reapplyOverlayAndResort
}

/** ============ API ============ */
async function loadStockNames(){
  const { data } = await axios.get('/api/stocks/names', {
    params: { hasPosition: onlyMyPosition.value ? 'true' : 'false' }
  })
  const arr = Array.isArray(data) ? data : (data?.data || data?.rows || data?.list || data?.items || [])
  let out = arr.map(x=>{
    if(typeof x==='string'){
      const m = x.match(/([A-Za-z]{2}\d{6}|\d{6})/)
      const code = m ? m[1] : x
      return {
        stock_code: addPrefix(code),
        stock_name: x.replace(code,'').replace(/[()]/g,'').trim() || code,
        sector: ''
      }
    }
    const code = x.stock_code ?? x.code ?? x.symbol ?? x.ticker ?? ''
    const name = x.stock_name ?? x.name ?? x.displayName ?? x.cn_name ?? x.title ?? ''
    const sector = x.sector ?? x.sector_name ?? x.industry ?? x.board ?? x.block ?? ''
    return { stock_code: addPrefix(code), stock_name: String(name||code).trim(), sector: String(sector||'') }
  }).filter(s=>s.stock_code)

  const needFill = out.some(x => !String(x.sector||'').trim())
  if(needFill){
    try{
      const { data: full } = await axios.get('/api/stocks/list', {
        params: { hasPosition: onlyMyPosition.value ? 'true' : 'false' }
      })
      const list = Array.isArray(full) ? full : (full?.data || full?.rows || full?.list || full?.items || [])
      const mp = new Map()
      for(const r of list){
        const code = normalizeCode(r.stock_code ?? r.code ?? r.symbol ?? r.ticker ?? '')
        const sec = String(r.sector ?? r.sector_name ?? r.industry ?? r.board ?? r.block ?? '').trim()
        if(code && sec) mp.set(code, sec)
      }
      out = out.map(s=>{
        const raw = normalizeCode(s.stock_code)
        const sec = String(s.sector||'').trim() || mp.get(raw) || ''
        return { ...s, sector: sec }
      })
    }catch(e){
      console.warn('[cockpit] sector补齐失败（可忽略）:', e?.message || e)
    }
  }

  return out
}

async function loadPosition(raw){
  try{
    const { data: resp } = await axios.get(`/api/positions/${raw}`)
    const d = resp?.success ? resp.data : null
    return d ? {
  position:    num(d.position,0),
  cost_price:  num(d.cost_price,0),
  notes:       d.notes||'',
  base_shares: num(d.base_shares,0),
  core_shares: num(d.core_shares,0),
} : { position:0, cost_price:0, notes:'', base_shares:0, core_shares:0 }

  }catch{
    return { position:0, cost_price:0, notes:'', base_shares:0, core_shares:0 }
  }
}

async function loadLastPrice(raw){
  try{
    const { data } = await axios.get(`/api/stocks/${raw}/lastPrice`)
    return num(data?.price, 0)
  }catch{
    return 0
  }
}

async function loadKline(raw, days=120){
  try{
    const { data } = await axios.get(`/api/stocks/${raw}/kline`, { params:{ days } })
    const rows = data?.data || []
    return (Array.isArray(rows)?rows:[]).map(r=>({ d:r.d, c:+r.c, v:+r.v }))
  }catch{
    return []
  }
}

async function loadHeatMap(){
  try{
    const { data } = await axios.get('/api/heat/rank', {
      params:{
        scope:'GLOBAL',
        pageSize:9999,
        hasPosition: onlyMyPosition.value ? 'true' : 'false'
      }
    })
    const arr = Array.isArray(data) ? data : (data?.data || data?.rows || data?.list || data?.items || [])
    const mp = new Map()

    for(const r of arr){
      const code = normalizeCode(addPrefix(r.stock_code ?? r.code ?? r.symbol ?? r.ticker ?? ''))
      if(!code) continue

      const sector = cleanStr(
        r.sector ?? r.sector_name ?? r.sectorName ?? r.industry ?? r.board ?? r.block ?? ''
      )

      mp.set(code, {
        heat: num(r.heat ?? r.HEAT, 0),
        volCoef: num(r.volCoef ?? r.vol_coef ?? r.volumeCoef ?? r.volume_coef, 0),
        slopes: r.slopes ?? r.slope ?? null,
        sector
      })
    }
    return mp
  }catch(e){
    console.warn('[cockpit] loadHeatMap failed:', e)
    return new Map()
  }
}

/** ============ computed ============ */
export const filteredHoldings = computed(()=> holdings.value.slice())

export const summary = computed(()=>{
  const list = holdings.value
  const totalMV = list.reduce((s,r)=>s + num(r.marketValue,0), 0)
  const totalCost = list.reduce((s,r)=>s + num(r.costValue,0), 0)
  const totalPnl = list.reduce((s,r)=>s + num(r.pnlAmt,0), 0)
  const totalPnlPct = totalCost ? totalPnl / totalCost : 0

  const shares = list
    .map(r => ({ code:r.stock_code, mv:num(r.marketValue,0) }))
    .sort((a,b)=>b.mv-a.mv)

  const top1 = totalMV ? shares.slice(0,1).reduce((s,x)=>s+x.mv,0)/totalMV : 0
  const top3 = totalMV ? shares.slice(0,3).reduce((s,x)=>s+x.mv,0)/totalMV : 0

  const needAction = list.filter(r => r.actionGroup === 'need').length

  const sectorMap = new Map()
  for(const r of list){
    const k = (r.sector && String(r.sector).trim()) ? String(r.sector).trim() : '未分类'
    sectorMap.set(k, (sectorMap.get(k)||0) + num(r.marketValue,0))
  }
  const sectorTop1 = totalMV ? Math.max(...Array.from(sectorMap.values()), 0) / totalMV : 0

  return {
    totalMV, totalCost, totalPnl, totalPnlPct,
    top1, top3, sectorTop1,
    needAction,
    count: list.length
  }
})
async function postStrategyLog(list){
  try{
    await axios.post('/api/strategy/log', {
      ts: Date.now(),
      date: new Date().toISOString().slice(0,10),
      meta: { version: 'pcockpit_v1' },

      summary: {
        ...summary.value,
        accountEquity: Number(accountEquity.value || 0),
        accountCash:   Number(accountCash.value || 0),
        accountDdPct:  Number(accountDdPct.value || 0),
        marketRisk:    String(accountRisk.value || 'GREEN'),
        regime: ''
      },

      holdings: (list || []).map(r => ({
        code: normalizeCode(r.stock_code),
        name: r.stock_name,
        sector: r.sector,
        mode: r.strategyMode || 'LONG',
        riskStyle: r.riskStyle || 'SAFE',
        price: Number(r.currentPrice || 0),
        position: Number(r.position || 0),
        cost: Number(r.cost_price || 0),
        weight: Number(r.weight || 0),
        actionGroup: r.actionGroup,
        actionTitle: r.actionTitle,
        signal: (r.actionGroup === 'need' ? 'SELL'
              : r.actionGroup === 'hold' ? 'HOLD'
              : r.actionGroup === 'watch'? 'WATCH'
              : 'HOLD')
      }))
    })
  }catch(e){
    console.warn('[cockpit] postStrategyLog failed:', e?.message || e)
  }
}

/** ============ actions ============ */
export function toggleOnly(){
  onlyMyPosition.value = !onlyMyPosition.value
  refreshAll()
}

/* ===========================
   ✅ 系统级覆盖层（移到模块顶层）
=========================== */
const SECTOR_REGIME_KEY = 'pcockpit_sector_regime_v1'
function loadSectorRegimeCache(){
  try{
    const s = localStorage.getItem(SECTOR_REGIME_KEY)
    const obj = s ? JSON.parse(s) : {}
    return (obj && typeof obj==='object') ? obj : {}
  }catch{ return {} }
}
function persistSectorRegimeCache(mp){
  try{ localStorage.setItem(SECTOR_REGIME_KEY, JSON.stringify(mp||{})) }catch{}
}

function retN(closes, n=10){
  if(!Array.isArray(closes) || closes.length < n+1) return null
  const a = Number(closes.at(-1))
  const b = Number(closes.at(-1-n))
  if(!Number.isFinite(a) || !Number.isFinite(b) || b<=0) return null
  return (a/b - 1)
}
function sectorRegimeFromScore(score){
  if(!Number.isFinite(score)) return 'YELLOW'
  if(score >= 0.02) return 'GREEN'
  if(score <= -0.02) return 'RED'
  return 'YELLOW'
}
function rsTag(stockScore, sectorScore){
  if(!Number.isFinite(stockScore) || !Number.isFinite(sectorScore)) return 'MID'
  const diff = stockScore - sectorScore
  if(diff >= 0.015) return 'STRONG'
  if(diff <= -0.015) return 'WEAK'
  return 'MID'
}
function profitStage(pnlPct, mode, riskStyle){
  const p = Number(pnlPct)
  if(!Number.isFinite(p)) return null

  const aggressive = (riskStyle === 'FAST')

  const P1 = (mode==='SHORT')
    ? (aggressive ? 0.02 : 0.03)
    : (aggressive ? 0.03 : 0.05)

  const P2 = (mode==='SHORT')
    ? (aggressive ? 0.06 : 0.10)
    : (aggressive ? 0.08 : 0.12)

  const P3 = (mode==='SHORT')
    ? (aggressive ? 0.10 : 0.15)
    : (aggressive ? 0.15 : 0.20)

  if(p >= P3) return 'P3'
  if(p >= P2) return 'P2'
  if(p >= P1) return 'P1'
  return null
}

function applySystemOverlay(list){
  // 1) 板块强度
  const sectorAgg = new Map()
  for(const r of list){
    const sec = cleanStr(r.sector) || '未分类'
    const sc10 = retN(r._closes, 10)
    if(!sectorAgg.has(sec)) sectorAgg.set(sec, { sum:0, cnt:0, mv:0 })
    const t = sectorAgg.get(sec)
    if(Number.isFinite(sc10)){ t.sum += sc10; t.cnt += 1 }
    t.mv += num(r.marketValue,0)
  }

  const sectorScore = new Map()
  const sectorRegime = new Map()
  for(const [sec, t] of sectorAgg.entries()){
    const score = t.cnt ? (t.sum / t.cnt) : 0
    sectorScore.set(sec, score)
    sectorRegime.set(sec, sectorRegimeFromScore(score))
  }

  // 2) 系统性下跌触发器（SHORT）
  const totalMV = list.reduce((s,r)=>s + num(r.marketValue,0),0) || 0.000001
  let redShare = 0
  for(const r of list){
    const sec = cleanStr(r.sector) || '未分类'
    if(sectorRegime.get(sec) === 'RED'){
      redShare += num(r.marketValue,0) / totalMV
    }
  }

  const prevRegimeObj = loadSectorRegimeCache()
  let hasTurnWeak = false
  const nowRegimeObj = {}
  for(const [sec, rg] of sectorRegime.entries()){
    nowRegimeObj[sec] = rg
    const prev = prevRegimeObj?.[sec]
    if(prev === 'GREEN' && (rg === 'YELLOW' || rg === 'RED')) hasTurnWeak = true
  }
  persistSectorRegimeCache(nowRegimeObj)

  // 3) 覆盖每只票
  for(const r of list){
    // ✅ 每次 overlay 先 reset 回“基础输出”，避免 chips/action 越叠越乱
    if(r._baseActionGroup) r.actionGroup = r._baseActionGroup
    if(r._baseActionTitle) r.actionTitle = r._baseActionTitle
    if(r._baseActionReason !== undefined) r.actionReason = r._baseActionReason
    r.chips = Array.isArray(r._baseChips) ? r._baseChips.slice() : (Array.isArray(r.chips)?r.chips.slice():[])

    const mode = r.strategyMode || 'LONG'
    const riskStyle = r.riskStyle || 'SAFE'

    const redShareTh = (riskStyle === 'FAST') ? 0.25 : 0.35
    const defenseTriggered =
  (accountRisk.value !== 'GREEN') ||
  (redShare >= redShareTh) ||
  hasTurnWeak ||
  (String(r.turnoverRisk || '').toUpperCase() === 'HIGH')  // ✅日线换手触发防守

    const sec = cleanStr(r.sector) || '未分类'
    const secRg = sectorRegime.get(sec) || 'YELLOW'
    const stScore = retN(r._closes, 10)
    const secSc   = sectorScore.get(sec)
    const rs      = rsTag(stScore, secSc)

    // 写入短线字段
    r.sectorRegime = (mode==='SHORT') ? secRg : null
    r.rs = (mode==='SHORT') ? rs : null

    // 盈利阶段
    const ps = profitStage(r.pnlPct, mode, riskStyle)
    r.profitStage = ps

    // chips（overlay附加）
    if(accountRisk.value !== 'GREEN'){
      r.chips.unshift({
        text:`账户${accountRisk.value} ${(accountDdPct.value*100).toFixed(2)}%`,
        tone: (accountRisk.value==='YELLOW'?'warn':'neg')
      })
    }
    if(String(r.turnoverRisk || '').toUpperCase() === 'HIGH'){
  r.chips.unshift({ text:'日换手 HIGH 防守', tone:'warn' })
}

    if(mode==='SHORT'){
      r.chips.unshift({ text:`RS ${rs}`, tone: (rs==='STRONG'?'pos':rs==='WEAK'?'neg':'mid') })
      r.chips.unshift({ text:`板块 ${secRg}`, tone: (secRg==='GREEN'?'pos':secRg==='RED'?'neg':'warn') })
    }
    if(ps){
      const txt = ps==='P1' ? 'P1 保本' : ps==='P2' ? 'P2 锁利' : 'P3 奔跑'
      r.chips.unshift({ text: txt, tone: (ps==='P3'?'pos':'warn') })
    }

    // 原有 need 不覆盖
    if(r.actionGroup === 'need') continue
    if(num(r.position,0) <= 0) continue

    // STOP / RED 覆盖
    if(accountRisk.value === 'STOP'){
      r.actionGroup = 'need'
      r.actionTitle = 'STOP：硬闸降仓'
      r.actionReason = '账户回撤≥5%，必须降到最低风险配置'
      continue
    }
    if(accountRisk.value === 'RED'){
      r.actionGroup = 'need'
      r.actionTitle = '保命：强制降风险'
      r.actionReason = '账户回撤≥3.5%，禁止开仓/加仓，建议减仓/仅留最小底仓'
      continue
    }

    // SHORT 系统性下跌覆盖
    if(mode === 'SHORT' && defenseTriggered){
      if(secRg === 'RED'){
        if(rs === 'WEAK'){
          r.actionGroup = 'need'
          r.actionTitle = '系统下跌：砍最弱（退出）'
          r.actionReason = '板块RED且相对弱'
        }else if(rs === 'MID'){
          r.actionGroup = 'need'
          r.actionTitle = '系统下跌：减仓防守'
          r.actionReason = '板块RED且中性强弱'
        }else{
          r.actionGroup = 'watch'
          r.actionTitle = '系统下跌：保留底仓+抬止损'
          r.actionReason = '板块RED但个股相对强'
        }
      }else if(secRg === 'YELLOW'){
        r.actionGroup = 'watch'
        r.actionTitle = '板块转弱：观察/抬止损'
        r.actionReason = '板块失速'
      }
    }

    // 盈利三段式（不抢 need）
    if(ps && r.actionGroup !== 'need'){
      if(ps === 'P1'){
        r.actionTitle = '保本：止损上移（利润变免费）'
        r.actionReason = '浮盈达到P1'
      }else if(ps === 'P2'){
        r.actionTitle = '锁利：落袋一部分，降低回撤'
        r.actionReason = '浮盈达到P2（建议减仓1/3或1/4）'
      }else if(ps === 'P3'){
        r.actionTitle = '让利润奔跑：跟随止损持有'
        r.actionReason = '浮盈进入P3（只跟随止损）'
      }
    }
  }
}

/** ✅ overlay 后要重排（动作组优先） */
function sortHoldings(list){
  const groupRank = { need:0, watch:1, hold:2, none:3 }
  list.sort((a,b)=>{
    const ga = groupRank[a.actionGroup] ?? 9
    const gb = groupRank[b.actionGroup] ?? 9
    if(ga !== gb) return ga - gb
    // ✅ 同组内：量能高的优先（你要的核心）
    const va = Number(a.volScore || 0)
    const vb = Number(b.volScore || 0)
    if(vb !== va) return vb - va
    if(num(b.weight,0) !== num(a.weight,0)) return num(b.weight,0) - num(a.weight,0)
    return num(b.pnlPct,0) - num(a.pnlPct,0)
  })
}

/** ✅ 核心：切换 SAFE/FAST 或 LONG/SHORT 后，必须重跑 overlay + 重排 */
function reapplyOverlayAndResort(){
  const list = Array.isArray(holdings.value) ? holdings.value.slice() : []
  if(!list.length){
    holdings.value = list
    return
  }

  // 账户净值 + 风险灯（必须在 overlay 前）
  accountEquity.value =
  list.reduce((s,r)=>s + num(r.marketValue,0), 0)
  + num(accountCash.value,0)
  - num(accountDebt.value,0)   // ✅ 扣掉融资负债

  calcAccountRisk()

  // overlay + 排序
  applySystemOverlay(list)
  sortHoldings(list)

  holdings.value = list
}

/** 只重算某一只股票的策略（切换短线/长线/稳健激进用） */
function recomputeOne(raw){
  const idx = holdings.value.findIndex(r => normalizeCode(r.stock_code) === raw)
  if(idx < 0) return
  const row = holdings.value[idx]

  const mode = getStrategyMode(raw)
  const riskStyle = getRiskStyle(raw)

  const pack = buildDecisionPack({
  mode,
  riskStyle,
  closes: row?._closes || [],
  vols: row?._vols || [],
  t15Closes: row?._t15Closes || [],
  t15Vols: row?._t15Vols || [],
 baseShares: num(row.base_shares, 0),
 coreShares: num(row.core_shares, 0),
accountRisk: String(accountRisk.value || 'GREEN'),
accountDdPct: Number(accountDdPct.value || 0),
turnoverRisk: row.turnoverRisk || row?.turnoverAlert?.dailyRisk || 'NORMAL',


  heat: row?._heat || { heat:0, volCoef:0, slopes:null, sector:'' },
  currentPrice: num(row.currentPrice, 0),
  position: num(row.position, 0),
  cost: num(row.cost_price, 0),
  weight: num(row.weight, 0),
  turnoverAlert: row.turnoverAlert || null
})


  // ✅ 保存“基础输出”，overlay 每次先 reset
  const base = {
    _baseActionGroup: pack.actionGroup,
    _baseActionTitle: pack.actionTitle,
    _baseActionReason: pack.actionReason,
    _baseChips: Array.isArray(pack.chips) ? pack.chips.slice() : []
  }

  holdings.value[idx] = {
    ...row,
    strategyMode: mode,
    riskStyle,
    ...pack,
    ...base
  }

  // ✅ 关键：重跑 overlay + 重排
  reapplyOverlayAndResort()
}

export { reapplyOverlayAndResort }

function errMsg(e){
  return e?.response?.data?.message
    || e?.response?.data?.error
    || e?.response?.data
    || e?.message
    || String(e)
}

async function safeCall(tag, fn, fallback){
  try{
    return await fn()
  }catch(e){
    // 1) 控制台打印最完整信息
    console.error(`[cockpit] ${tag} failed:`, e)
    // 2) 直接把错误写到 error.value（让页面也看到）
    error.value = `加载失败：${tag} | ${errMsg(e)}`
    return fallback
  }
}
export function resetHwm(){
  try{ localStorage.removeItem(HWM_KEY) }catch{}
  accountHwm.value = 0
  reapplyOverlayAndResort()
}
async function loadHistory15(raw, limit=600){
  try{
    const { data } = await axios.get(`/api/stocks/${raw}/history15`, { params:{ _t: Date.now() } })
    const rows = Array.isArray(data) ? data : []
    // history15 返回的是 current_price / volume / update_time
    return rows.map(r=>({
      t: r.update_time_str || r.update_time,  // ✅ 这里改
      c: Number(r.current_price),
      v: Number(r.volume),
      tr: Number(r.turnover_rate)
    })).filter(x=>Number.isFinite(x.c))
  }catch{
    return []
  }
}

/** ============ refreshAll ============ */
export async function refreshAll(){

  if(typeof window !== 'undefined'){
    loadModeCache()
    loadRiskCache()
    loadHwmCache()
  }

  loading.value = true
  error.value = ''
  try{
    await loadAccountProfile()
    const heatMap = await loadHeatMap()
    const names = await loadStockNames()

    // ======= refreshAll 里 asyncPool 那段：请用这段替换 =======
const enriched = await asyncPool(6, names, async (b)=> {
  const raw = normalizeCode(b.stock_code)
  const mode = getStrategyMode(raw)
  const riskStyle = getRiskStyle(raw)

  const [posObj, quote, kline, h15, turnoverAlert] = await Promise.all([
  safeCall(`positions/${raw}`, () => loadPosition(raw), { position:0, cost_price:0, notes:'', base_shares:0, core_shares:0 }),
  safeCall(`quote/${raw}`, () => loadQuote(raw), { currentPrice:0, prevClose:0 }),
  safeCall(`kline/${raw}`, () => loadKline(raw, 120), []),
  safeCall(`history15/${raw}`, () => loadHistory15(raw, 600), []),
  safeCall(`turnoverAlert/${raw}`, () => fetchTurnoverAlert(axios, raw), null),
])


  const t15Closes = (h15 || []).map(x=>Number(x.c)).filter(Number.isFinite)
  const t15Vols   = (h15 || []).map(x=>Number(x.v)).filter(Number.isFinite)

  const closes = (kline || []).map(x=>Number(x.c)).filter(Number.isFinite)
  const vols   = (kline || []).map(x=>Number(x.v)).filter(Number.isFinite)
  const turnoverRisk = turnoverAlert?.dailyRisk || 'NORMAL'

  const currentPrice = Number(quote?.currentPrice || 0) || closes.at(-1) || 0
const prevClose    = Number(quote?.prevClose || 0)



  // ===== ✅ 当天涨跌幅 changePct（%）=====
  let changePct = null
  const now = new Date()
  const yyyy = now.getFullYear()
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  const todayStr = `${yyyy}-${mm}-${dd}`
  const lastBarDate = kline?.length ? String(kline[kline.length - 1]?.d || '') : ''
  const klineHasToday = !!lastBarDate && lastBarDate.startsWith(todayStr)
// last：优先用 quote 的 currentPrice；没有就用K线最后一根收盘
const last = (Number.isFinite(currentPrice) && currentPrice > 0)
  ? currentPrice
  : (Number(closes.at(-1)) || 0)
// prev：优先用 quote 的昨收；没有就用K线倒数第二根收盘
const prev = (Number.isFinite(prevClose) && prevClose > 0)
  ? prevClose
  : (Number(closes.at(-2)) || 0)

if(Number.isFinite(last) && last > 0 && Number.isFinite(prev) && prev > 0){
  changePct = (last - prev) / prev * 100
}


  if (Number.isFinite(last) && last > 0) {
    const prevClose = klineHasToday ? closes.at(-2) : closes.at(-1)
    if (Number.isFinite(prevClose) && prevClose > 0) {
      changePct = (last - prevClose) / prevClose * 100
    }
  } else {
    if (closes.length >= 2) {
      const prevClose = closes.at(-2)
      const lastClose = closes.at(-1)
      if (Number.isFinite(prevClose) && prevClose > 0 && Number.isFinite(lastClose)) {
        changePct = (lastClose - prevClose) / prevClose * 100
      }
    }
  }

  const position = num(posObj.position,0)
  const cost = num(posObj.cost_price,0)
  const cpSafe = Number.isFinite(currentPrice) ? currentPrice : (closes.at(-1) || 0)
const marketValue = cpSafe * position

  const costValue   = cost * position
  const pnlAmt = (currentPrice - cost) * position
  const pnlPct = cost ? (currentPrice - cost) / cost : 0

  const heat = heatMap.get(raw) || { heat: 0, volCoef: 0, slopes: null, sector: '' }

  // 临时 weight（最终会二次重算，第一次不依赖账户总资产）
const tmpWeight = 0


  // ✅ 双仓锚点（从positions读取）
  const baseShares = num(posObj.base_shares, 0)
  const coreShares = num(posObj.core_shares, 0)

  // ✅ 把 accountRisk 传进去（让做T自动降速）
  const pack = buildDecisionPack({
    mode,
    riskStyle,
    closes,
    vols,
    t15Closes,
    t15Vols,
    heat,
    currentPrice,
    position,
    cost,
    weight: tmpWeight,
    turnoverAlert: turnoverAlert || null,
turnoverRisk,
    baseShares,
    coreShares
  })

  const sectorFinal = cleanStr(b.sector) || cleanStr(heat.sector) || '未分类'

  const base = {
    _baseActionGroup: pack.actionGroup,
    _baseActionTitle: pack.actionTitle,
    _baseActionReason: pack.actionReason,
    _baseChips: Array.isArray(pack.chips) ? pack.chips.slice() : []
  }

      return {
    stock_code: b.stock_code,
    stock_name: b.stock_name,
    sector: sectorFinal,

    notes: posObj.notes || '',
    riskStyle,

    position,
    cost_price: cost,
    currentPrice,
    changePct,
    turnoverAlert: turnoverAlert || null,
turnoverRisk,
    // ✅ 双仓锚点挂到 row（给弹窗输入/展示）
    base_shares: baseShares,
    core_shares: coreShares,

    _t15Closes: t15Closes,
    _t15Vols: t15Vols,

    marketValue,
    costValue,
    pnlAmt,
    pnlPct,
    weight: 0,

    strategyMode: mode,
    _closes: closes,
    _vols: vols,
    _heat: heat,

    ...pack,
    ...base
  }
})

    // ✅ 没量不玩：仅在“非仅持仓”模式下过滤弱量/无量
let list = onlyMyPosition.value ? enriched.filter(x => x.position > 0) : enriched

if(!onlyMyPosition.value){
  list = list.filter(x => String(x.volStatus) === 'PASS') // 只留量能合格
}


// ① 先算最终权重
const totalMV = list.reduce((s,r)=>s + num(r.marketValue,0), 0) || 0.000001
for(const r of list){
  r.weight = r.marketValue / totalMV
}

// ② 先算账户净值 + 风险灯（让 pack2 拿到最新 accountRisk）
accountEquity.value =
  list.reduce((s,r)=>s + num(r.marketValue,0), 0)
  + num(accountCash.value,0)
  - num(accountDebt.value,0)

calcAccountRisk()

// ③ 再用最终 weight + 最新风控结果重跑一次策略（pack2）
for(const r of list){
  const raw = normalizeCode(r.stock_code)
  const mode = getStrategyMode(raw)
  const riskStyle = getRiskStyle(raw)

  const turnoverRisk2 = r.turnoverRisk || r.turnoverAlert?.dailyRisk || 'NORMAL'

  const pack2 = buildDecisionPack({
    mode,
    riskStyle,
    closes: r._closes || [],
    vols: r._vols || [],
    t15Closes: r._t15Closes || [],
    t15Vols: r._t15Vols || [],
    heat: r._heat || { heat:0, volCoef:0, slopes:null, sector:'' },
    currentPrice: num(r.currentPrice,0),
    position: num(r.position,0),
    cost: num(r.cost_price,0),
    weight: num(r.weight,0),
    turnoverAlert: r.turnoverAlert || null,

    turnoverRisk: turnoverRisk2,

    baseShares: num(r.base_shares,0),
    coreShares: num(r.core_shares,0),

    accountRisk: String(accountRisk.value || 'GREEN'),
    accountDdPct: Number(accountDdPct.value || 0),
  })

  r.actionGroup = pack2.actionGroup
  r.actionTitle = pack2.actionTitle
  r.actionReason = pack2.actionReason
  r.chips = Array.isArray(pack2.chips) ? pack2.chips : []
  r.tPlan = pack2.tPlan
  r.mode = pack2.mode

  // 同步 base（给 overlay reset 用）
  r._baseActionGroup = pack2.actionGroup
  r._baseActionTitle = pack2.actionTitle
  r._baseActionReason = pack2.actionReason
  r._baseChips = Array.isArray(pack2.chips) ? pack2.chips.slice() : []
}

// ④ 排序 + overlay + 再排序
sortHoldings(list)
applySystemOverlay(list)
sortHoldings(list)

// ⑤ 写回 & 打日志
holdings.value = list
await postStrategyLog(list)


    

  }catch(e){
    console.error('[cockpit] refreshAll failed:', e)
  error.value = `加载失败：refreshAll | ${errMsg(e)}`
  }finally{
    loading.value = false
  }
}
