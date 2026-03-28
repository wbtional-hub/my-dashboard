import { ref, reactive, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import axios from 'axios'
import * as echarts from 'echarts'

/** ========================
 * 条件类型
 * ======================== */
export const CONDITION_TYPES = [
  { key:'pct_change',            label:'近N日涨幅（大于|小于）x%',                 params:{ n:20, op:'gt', x:0.5 } },
  { key:'close_vs_ma',           label:'现价（大于|小于）近N日均线',               params:{ n:20, op:'gt' } },
  { key:'close_vs_ma_pct',       label:'现价（大于|小于）近N日均线的x%',           params:{ n:20, op:'gt', x:0.5 } },
  { key:'ma_vs_ma_shift',        label:'近N日均线（大于|小于）A日前的M日均线',     params:{ n:20, op:'gt', A:3, m:20 } },
  { key:'ma_vs_ma_shift_pct',    label:'近N日均线（大于|小于）A日前的M日均线的x%', params:{ n:20, op:'gt', A:3, m:20, x:0.5 } },
  { key:'ma_vs_ma',              label:'近N日均线（大于|小于）近M日均线',           params:{ n:20, op:'gt', m:60 } },
  { key:'close_vs_extreme_pct',  label:'现价（大于|小于）N日（高点|低点）的x%',    params:{ n:20, op:'gt', which:'high', x:0.5 } },
]

const DEFAULT_COND_KEY = 'pct_change'
const mapOp = (op) => op === 'gt' ? '大于' : '小于'
export const hasN = (k)=> ['pct_change','close_vs_ma','close_vs_ma_pct','ma_vs_ma','ma_vs_ma_shift','ma_vs_ma_shift_pct','close_vs_extreme_pct'].includes(k)
export const hasM = (k)=> ['ma_vs_ma','ma_vs_ma_shift','ma_vs_ma_shift_pct'].includes(k)
export const hasA = (k)=> ['ma_vs_ma_shift','ma_vs_ma_shift_pct'].includes(k)
export const hasX = (k)=> ['pct_change','close_vs_ma_pct','ma_vs_ma_shift_pct','close_vs_extreme_pct'].includes(k)

const deepClone = (x)=> JSON.parse(JSON.stringify(x))
const defaultModel = (key=DEFAULT_COND_KEY)=>{
  const def = CONDITION_TYPES.find(t=>t.key===key) || CONDITION_TYPES[0]
  return { key: def.key, params: deepClone(def.params) }
}
export const labelOf = (c)=>{
  if(!c || !c.key) return ''
  const p = { n:20, m:20, A:3, x:0.5, which:'high', op:'gt', ...c.params }
  switch(c.key){
    case 'pct_change':           return `近 ${p.n} 日涨幅 ${mapOp(p.op)} ${p.x}%`
    case 'close_vs_ma':          return `现价 ${mapOp(p.op)} 近 ${p.n} 日均线`
    case 'close_vs_ma_pct':      return `现价 ${mapOp(p.op)} 近 ${p.n} 日均线的 ${p.x}%`
    case 'ma_vs_ma':             return `近 ${p.n} 日均线 ${mapOp(p.op)} 近 ${p.m} 日均线`
    case 'ma_vs_ma_shift':       return `近 ${p.n} 日均线 ${mapOp(p.op)} ${p.A} 日前的 ${p.m} 日均线`
    case 'ma_vs_ma_shift_pct':   return `近 ${p.n} 日均线 ${mapOp(p.op)} ${p.A} 日前的 ${p.m} 日均线的 ${p.x}%`
    case 'close_vs_extreme_pct': return `现价 ${mapOp(p.op)} ${p.n} 日${p.which==='low'?'低点':'高点'}的 ${p.x}%`
    default: return ''
  }
}

/** ========================
 * 左侧：ETF 选品与策略列表
 * ======================== */
export const isMobile = ref(false)
export const sectors = ref([])
export const etfs    = ref([])
export const picked  = ref([]) // [{code,name,sector?}]
export const pickedCodeSet = computed(()=> new Set(picked.value.map(x=>x.code)))

export const ui = reactive({ sector:'', q:'' })

let debounceTimer = null
export function debouncedLoad(){
  clearTimeout(debounceTimer)
  debounceTimer = setTimeout(loadEtfs, 250)
}

export async function loadEtfs(){
  try{
    const { data } = await axios.get('/api/etf/list', { params: { sector: ui.sector, q: ui.q } })
    etfs.value = Array.isArray(data) ? data : []
  }catch(e){
    console.error('加载ETF失败', e); etfs.value=[]
  }
}

async function loadSectors(){
  try{
    const { data } = await axios.get('/api/etf/categories')
    sectors.value = Array.isArray(data) ? data : []
  }catch(e){
    console.error('加载类别失败', e); sectors.value=[]
  }
}

export function toggle(it){
  const i = picked.value.findIndex(x=>x.code===it.code)
  if (i>=0){
    picked.value.splice(i,1)
    excludeSet.value.delete(it.code)
  } else {
    picked.value.push({ code:it.code, name:it.name, sector:it.sector })
  }
}
export function remove(code){
  const i = picked.value.findIndex(x=>x.code===code)
  if(i>=0){
    picked.value.splice(i,1)
    excludeSet.value.delete(code)
  }
}

/** 批量取 code 的简要信息用于回填名称 */
async function hydratePickedByCodes(codes=[]){
  const unique = Array.from(new Set((codes||[]).map(c=>String(c).trim()).filter(Boolean)))
  if (!unique.length) { picked.value = []; return }
  try{
    const { data } = await axios.get('/api/etf/brief', { params: { codes: unique.join(',') } })
    picked.value = (Array.isArray(data) ? data : []).map(x => ({ code:x.code, name:x.name || x.code, sector:x.sector || '' }))
  }catch(e){
    console.warn('brief 回填失败，降级为仅代码', e)
    picked.value = unique.map(code => ({ code, name:code }))
  }
}

/** 已保存策略列表 */
export const savedStrategies = ref([])
async function loadSaved(){
  try{
    const { data } = await axios.get('/api/quant/strategies')
    savedStrategies.value = Array.isArray(data) ? data : []
  }catch(e){
    console.error('加载策略列表失败', e); savedStrategies.value=[]
  }
}

/** 当前高亮的策略 ID（用于 UI） */
export const selectedStrategyId = ref(null)

/** 点击左侧“已保存策略”列表项 */
export async function onClickSaved(s){
  try{
    console.log('[onClickSaved] click item =', s)
    selectedStrategyId.value = s?.id ?? null
    await loadStrategy(s.id)              // 真正加载
    await nextTick()
    console.log('[onClickSaved] form after load =', JSON.parse(JSON.stringify(form)))
  }catch(e){
    console.error('点击加载策略失败', e)
    alert('加载策略失败')
  }
}

export async function loadStrategy(id){
  try{
    console.log('[loadStrategy] begin id=', id)
    const { data } = await axios.get(`/api/quant/strategies/${id}`, { params: { _t: Date.now() } })

    // 兼容不同后端形状
    let raw = data?.params ?? data?.params_json ?? data?.config ?? null
    let p = null
    if (typeof raw === 'string') {
      try { p = JSON.parse(raw) } catch (e) { console.warn('params 字符串 JSON 解析失败', e) }
    } else if (raw && typeof raw === 'object') {
      p = raw
    }

    // fallback：从顶层字段拼一个最小可用对象
    if (!p) {
      p = {
        timeVersion: data?.time_version || 'close',
        direction  : data?.direction   || 'long',
        tMode      : data?.t_mode      || 'T',
        rebalance  : data?.rebalance   || { freq:'daily', weekDay:5, monthDay:20 },
        minHold    : data?.min_hold    || { days:1, unit:'natural' },
        fallbackBond: data?.fallback_bond || '',
        candidates : Array.isArray(data?.candidates) ? data.candidates : [],
        timing     : data?.timing || { enabled:false, index:'000300', compare:'>', maDays:200, allParticipate:true, exclude:[] },
        ranking    : data?.ranking || { rangeFrom:1, rangeTo:1, forceExitIfRankOut:false, topK:1, momentumType:'1', momentumParams:{ n:20 } },
        tradeMode  : data?.trade_mode || 'split',
        openConds  : data?.open_conds || [],
        closeConds : data?.close_conds || [],
        costBps    : data?.cost_bps ?? 5,
        slipBps    : data?.slip_bps ?? 0,
      }
      console.warn('[loadStrategy] 使用顶层字段回退构造 params')
    }

    console.log('[loadStrategy] got params:', p)

    // 表单回填 & 名称补全
    applyParamsToForm(p)
    await hydratePickedByCodes(p.candidates || [])

    // 清空旧预览
    preview.value = null

  }catch(e){
    console.error('加载策略失败', e)
    alert('加载策略失败：' + (e?.response?.data?.detail || e?.message || '未知错误'))
  }
}

/** ========================
 * 右侧：表单与弹窗
 * ======================== */
export const vers = [
  { k:'1130', n:'中午版' },
  { k:'1430', n:'下午30版' },
  { k:'1445', n:'下午45版' },
  { k:'close', n:'收盘版' },
]

export const form = reactive({
  timeVersion: 'close',
  direction: 'long',
  tMode: 'T',
  rebalance: { freq:'daily', weekDay:5, monthDay:20 },

  minHold: { days:1, unit:'natural' },
  fallbackBond: '511260',

  timing: {
    enabled: false,
    index: '000300',
    compare: '>',
    maDays: 200,
    allParticipate: true,
    exclude: []
  },

  ranking: {
    rangeFrom: 1,
    rangeTo: 1,
    forceExitIfRankOut: false,
    topK: 1,
    momentumType: '1',
  },

  momentum: {
    m1: { n: 20 },
    m2: { n: 20 },
    m3: { n: 20, m: 3 },
    m4: { n: 3,  m: 20 },
    m5: { n: 3,  m: 20, A: 20 },
  },

  tradeMode: 'split',
  openConds: [],
  closeConds: [],

  costBps: 5,
  slipBps: 0,
})

/** 条件编辑弹窗 */
export const uiDlg = reactive({
  open: false,
  target: 'open',
  editIndex: -1,
  model: defaultModel()
})
export function openCondDialog(kind, index){
  uiDlg.target = kind
  uiDlg.editIndex = index
  if (index >= 0){
    const list = kind==='open' ? form.openConds : form.closeConds
    uiDlg.model = deepClone(list[index])
  } else {
    uiDlg.model = defaultModel(DEFAULT_COND_KEY)
  }
  uiDlg.open = true
}
export function onTypeChange(){
  const key = uiDlg.model?.key || DEFAULT_COND_KEY
  uiDlg.model = defaultModel(key)
  uiDlg.open = true
}
export function closeCondDialog(){ uiDlg.open = false }
export function saveCondDialog(){
  const targetKey = uiDlg.target === 'open' ? 'openConds' : 'closeConds'
  const next = form[targetKey].slice()
  const model = deepClone(uiDlg.model)
  if (uiDlg.editIndex === -1) next.push(model)
  else next.splice(uiDlg.editIndex, 1, model)
  form[targetKey] = next
  uiDlg.open = false
}
export function removeCond(kind, idx){
  const targetKey = kind === 'open' ? 'openConds' : 'closeConds'
  const next = form[targetKey].slice()
  if (idx >= 0 && idx < next.length) {
    const removed = next.splice(idx, 1)
    form[targetKey] = next
    console.log('[removeCond]', kind, 'idx=', idx, 'removed=', removed, 'now=', form[targetKey])
  }
}

/** 择时排除弹窗 */
export const excludeSet = ref(new Set())
export const uiExclude = reactive({ open: false })
export function openExcludeDlg(){ uiExclude.open = true }
export function closeExcludeDlg(){ uiExclude.open = false }
export function toggleExclude(code){
  const s = new Set(excludeSet.value)
  if (s.has(code)) s.delete(code); else s.add(code)
  excludeSet.value = s
}

/** ========================
 * 运行&保存
 * ======================== */
export const loading = ref(false)
export const saving  = ref(false)
export const preview = ref(null)
export const chartRef = ref(null)
let chart = null

export function pct(x){ const v = Number(x||0); return (v*100).toFixed(2)+'%' }

function buildPayload(){
  const mt = form.ranking.momentumType
  const momentumParams = deepClone(form.momentum['m'+mt] || {})

  return {
    timeVersion: form.timeVersion,
    direction  : form.direction,
    tMode      : form.tMode,
    rebalance  : deepClone(form.rebalance),
    minHold    : deepClone(form.minHold),
    fallbackBond: form.fallbackBond?.trim() || null,

    candidates: picked.value.map(x=>x.code),

    timing: {
      enabled: !!form.timing.enabled,
      index  : form.timing.index,
      compare: form.timing.compare,
      maDays : Number(form.timing.maDays || 200),
      allParticipate: !!form.timing.allParticipate,
      exclude: form.timing.allParticipate ? [] : Array.from(excludeSet.value)
    },

    ranking: {
      rangeFrom: Number(form.ranking.rangeFrom || 1),
      rangeTo  : Number(form.ranking.rangeTo   || 1),
      forceExitIfRankOut: !!form.ranking.forceExitIfRankOut,
      topK     : Number(form.ranking.topK || 1),
      momentumType  : form.ranking.momentumType,
      momentumParams: momentumParams
    },

    tradeMode: form.tradeMode,
    openConds: deepClone(form.openConds),
    closeConds: deepClone(form.closeConds),

    costBps: Number(form.costBps||0),
    slipBps: Number(form.slipBps||0),
  }
}

function drawChart(){
  if (!preview.value || !chartRef.value) return
  if (!chart) chart = echarts.init(chartRef.value)
  const dates = (preview.value.equity || []).map(p=>p.date)
  const eq    = (preview.value.equity || []).map(p=>p.equity)
  chart.setOption({
    title:{ left:'center', text:'净值曲线' },
    tooltip:{ trigger:'axis' },
    grid:{ left:40, right:20, top:36, bottom:32 },
    xAxis:{ type:'category', data:dates },
    yAxis:{ type:'value', scale:true },
    series:[{ name:'净值', type:'line', data:eq, showSymbol:false }]
  })
}

export async function runPreview(){
  if (!picked.value.length) return alert('请先在左侧选择ETF')
  loading.value = true
  try{
    const payload = buildPayload()
    const { data } = await axios.post('/api/quant/preview', payload)
    preview.value = data
    drawChart()
  }catch(e){
    console.error('回测失败', e)
    alert('回测失败：' + (e?.response?.data?.detail || e?.message || '未知错误'))
  }finally{
    loading.value = false
  }
}

export async function saveStrategy(){
  if (!picked.value.length) return alert('请先在左侧选择ETF')
  const name = window.prompt('策略名称：')?.trim()
  if (!name) return
  saving.value = true
  try{
    const payload = buildPayload()
    await axios.post('/api/quant/strategies', { name, params: payload })
    await loadSaved()
    alert('已保存')
  }catch(e){
    console.error('保存失败', e)
    alert('保存失败：' + (e?.response?.data?.detail || e?.message || '未知错误'))
  }finally{
    saving.value = false
  }
}

/** ========================
 * 生命周期：mount/unmount
 * ======================== */
function handleResize(){
  isMobile.value = window.innerWidth < 1100
  if (chart) chart.resize()
}

export function onMountedInit(){
  onMounted(async ()=>{
    handleResize()
    window.addEventListener('resize', handleResize)
    await Promise.all([loadSectors(), loadEtfs(), loadSaved()])
  })
}

export function onBeforeUnmountClean(){
  onBeforeUnmount(()=>{
    window.removeEventListener('resize', handleResize)
    if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null }
    if (chart) { try{ chart.dispose() }catch{} chart = null }
  })
}

/** 将已保存策略的参数回填到表单 */
function applyParamsToForm(p){
  try{
    // 基础
    form.timeVersion = p.timeVersion ?? form.timeVersion
    form.direction   = p.direction   ?? form.direction
    form.tMode       = p.tMode       ?? form.tMode
    form.rebalance   = Object.assign({}, form.rebalance, p.rebalance || {})

    form.minHold.days = Number(p?.minHold?.days ?? form.minHold.days)
    form.minHold.unit = p?.minHold?.unit ?? form.minHold.unit
    form.fallbackBond = p?.fallbackBond ?? form.fallbackBond

    // 候选品种（名称稍后通过 /api/etf/brief 补齐）
    picked.value = Array.isArray(p.candidates) ? p.candidates.map(code=>({ code, name: code })) : []

    // 择时
    if (p.timing){
      form.timing.enabled = !!p.timing.enabled
      form.timing.index   = p.timing.index ?? form.timing.index
      form.timing.compare = p.timing.compare ?? form.timing.compare
      form.timing.maDays  = Number(p.timing.maDays ?? form.timing.maDays)
      form.timing.allParticipate = !!p.timing.allParticipate
      const rawExclude = Array.isArray(p.timing.exclude) ? p.timing.exclude : []
      excludeSet.value = new Set(form.timing.allParticipate ? [] : rawExclude)
      form.timing.exclude = rawExclude
    } else {
      excludeSet.value = new Set()
      form.timing.exclude = []
    }

    // 轮动
    if (p.ranking){
      form.ranking.rangeFrom = Number(p.ranking.rangeFrom ?? form.ranking.rangeFrom)
      form.ranking.rangeTo   = Number(p.ranking.rangeTo   ?? form.ranking.rangeTo)
      form.ranking.forceExitIfRankOut = !!p.ranking.forceExitIfRankOut
      form.ranking.topK      = Number(p.ranking.topK ?? form.ranking.topK)
      form.ranking.momentumType = String(p.ranking.momentumType ?? form.ranking.momentumType)
      const mt = 'm' + form.ranking.momentumType
      if (p.ranking.momentumParams && form.momentum[mt]){
        form.momentum[mt] = Object.assign({}, form.momentum[mt], p.ranking.momentumParams)
      }
    }

    // 交易条件（整体替换，确保响应式）
    form.tradeMode  = p.tradeMode ?? form.tradeMode
    form.openConds  = Array.isArray(p.openConds)  ? deepClone(p.openConds)  : []
    form.closeConds = Array.isArray(p.closeConds) ? deepClone(p.closeConds) : []

    // 费用
    form.costBps = Number(p.costBps ?? form.costBps)
    form.slipBps = Number(p.slipBps ?? form.slipBps)
  }catch(e){
    console.error('表单回填失败', e)
  }
}
