import { ref, computed, nextTick } from 'vue'
import axios from 'axios'
import * as echarts from 'echarts'
import { refreshSharedPositionLots } from './positionLots.shared'

/** ========= 外壳：与 BigScreen / AddStock 保持一致 ========= */
export const isMobile = ref(false)
export const mobileSidebarOpen = ref(false)
export const collapsed = ref(false)
export const sidebarRef = ref(null)

function updateIsMobile () {
  isMobile.value = window.matchMedia('(max-width: 992px)').matches
}
if (typeof window !== 'undefined') {
  updateIsMobile()
  window.addEventListener('resize', updateIsMobile, { passive: true })
}

export function openDrawer(){ mobileSidebarOpen.value = true }
export function closeDrawer(){ mobileSidebarOpen.value = false }

// 抽屉时锁定背景滚动 + 关闭后让图表自适应
import { watch } from 'vue'
watch(mobileSidebarOpen, async (open) => {
  document.body.style.overflow = open ? 'hidden' : ''
  if (!open) {
    await nextTick()
    quantChartInst && quantChartInst.resize()
    buyChartInst   && buyChartInst.resize()
  }
})

/** ========= 基础状态 ========= */
export const sectors        = ref([])
export const selectedSector = ref('')
export const onlyMyPosition = ref(false)
export const stocks         = ref([])

export const stockCode      = ref('')
export const stockName      = ref('')
export const filter         = ref('')

export const position       = ref(0)
export const costPrice      = ref(0)
export const notes          = ref('')

export const baseShares     = ref(0)   // ✅ 底仓股数 base_shares
export const coreShares     = ref(0)   // ✅ 锚定总股数 core_shares

export const createdAt      = ref('')
export const updatedAt      = ref('')

const normalizeCode = (code='') => String(code).replace(/^(sh|sz)/i, '')

/** ========= 列表过滤 ========= */
export const filteredStocks = computed(() => {
  const kw = filter.value.trim().toLowerCase()
  if (!kw) return stocks.value
  return stocks.value.filter(s =>
    String(s.stock_name || '').toLowerCase().includes(kw) ||
    String(s.stock_code || '').toLowerCase().includes(kw)
  )
})

/** ========= 侧边数据 ========= */
export async function loadSectors() {
  try {
    const { data } = await axios.get('/api/sectors')
    const arr = Array.isArray(data) ? data
      : Array.isArray(data?.data) ? data.data
      : Array.isArray(data?.list) ? data.list
      : Array.isArray(data?.items) ? data.items
      : Array.isArray(data?.rows) ? data.rows : []
    const pick = s => typeof s === 'string' ? s : (s?.name ?? s?.label ?? s?.value ?? s?.name_cn ?? null)
    const list = arr.map(pick).filter(Boolean)
    sectors.value = Array.from(new Set(list)).sort()
    if (selectedSector.value && !sectors.value.includes(selectedSector.value)) {
      selectedSector.value = ''
    }
  } catch (e) {
    console.error('loadSectors 失败：', e)
    sectors.value = []
  }
}

export async function loadStockList() {
  try {
    const params = {}
    if (selectedSector.value) params.sector = selectedSector.value
    params.hasPosition = onlyMyPosition.value ? 'true' : 'false'
    const { data } = await axios.get('/api/stocks/names', { params })
    const arr = Array.isArray(data) ? data
      : Array.isArray(data?.data) ? data.data
      : Array.isArray(data?.list) ? data.list
      : Array.isArray(data?.items) ? data.items
      : Array.isArray(data?.rows) ? data.rows : []
    const toStock = (x) => {
      if (!x) return null
      if (typeof x === 'string') {
        const m = x.match(/([A-Za-z]{2}\d{6}|\d{6})/)
        const code = m ? m[1] : x
        return { stock_code: code, stock_name: x.replace(code, '').replace(/[()]/g, '').trim() || code }
      }
      const code = x.stock_code ?? x.code ?? x.symbol ?? x.ticker ?? ''
      const name = x.stock_name ?? x.name ?? x.displayName ?? x.cn_name ?? x.title ?? ''
      if (!code && !name) return null
      return { stock_code: String(code).trim(), stock_name: String(name || code).trim() }
    }
    const list = arr.map(toStock).filter(Boolean)
    const map = new Map()
    for (const s of list) if (!map.has(s.stock_code)) map.set(s.stock_code, s)
    stocks.value = Array.from(map.values())
  } catch (e) {
    console.error('loadStockList 失败：', e)
    stocks.value = []
  }
}

/** ========= 交易 & 现价 & K线 ========= */
export const trades = ref([])
export const currentPrice = ref(0)

export async function loadTrades() {
  trades.value = []
  if (!stockCode.value) return
  const raw = normalizeCode(stockCode.value)
  try {
    const { data } = await axios.get(`/api/positions/${raw}/trades`)
    trades.value = Array.isArray(data) ? data : []
  } catch (e) {
    console.error('loadTrades 失败：', e)
  }
}

export async function loadCurrentPrice() {
  currentPrice.value = 0
  if (!stockCode.value) return
  const raw = normalizeCode(stockCode.value)
  try {
    const { data } = await axios.get(`/api/stocks/${raw}/lastPrice`)
    currentPrice.value = Number(data?.price) || 0
  } catch (e) {
    console.error('loadCurrentPrice 失败：', e)
  }
}

async function loadKline(days = 120) {
  if (!stockCode.value) return []
  const raw = normalizeCode(stockCode.value)
  try {
    const { data } = await axios.get(`/api/stocks/${raw}/kline`, { params: { days } })
    const rows = data?.data || []
    return rows.map(r => ({ time:r.d, open:+r.o, high:+r.h, low:+r.l, close:+r.c, volume:+r.v }))
  } catch (e) {
    console.error('loadKline 失败：', e)
    return []
  }
}

/** ========= 图表 ========= */
export const quantChart = ref(null)
export const buyChart   = ref(null)

let quantChartInst = null
let buyChartInst   = null

function buildQuantOption({ candles, trades, avgCost = 0, current = 0 }) {
  const times  = candles.map(d => +new Date(d.time))
  const close  = candles.map(d => d.close)
  const ema = (arr, n) => {
    if (!arr.length) return []
    const k = 2 / (n + 1)
    let prev = arr[0]
    return arr.map((v, i) => (i ? (prev = v * k + prev * (1 - k)) : v))
  }
  const ema20 = ema(close, 20)
  const ema50 = ema(close, 50)
  const buys  = trades.filter(t => t.side === 'B').map(t => ([+new Date(t.trade_time), +t.price, +t.qty]))
  const sells = trades.filter(t => t.side === 'S').map(t => ([+new Date(t.trade_time), +t.price, +t.qty]))

  return {
    legend: { top: 8, left: 80, icon: 'circle' },
    grid: [
      { left: 60, right: 16, top: 56, height: '58%' },
      { left: 60, right: 16, top: '66%', height: '18%' }
    ],
    tooltip: { trigger: 'axis', axisPointer: { type: 'cross' } },
    axisPointer: { link: [{ xAxisIndex: [0, 1] }] },
    dataZoom: [
      { type: 'inside', xAxisIndex: [0, 1], filterMode: 'filter' },
      { type: 'slider', xAxisIndex: [0, 1], height: 18, bottom: 6 }
    ],
    xAxis: [{ type: 'time', gridIndex: 0 }, { type: 'time', gridIndex: 1 }],
    yAxis: [
      { type: 'value', gridIndex: 0, scale: true, splitLine: { show: true, lineStyle: { color: '#f0f0f0' } } },
      { type: 'value', gridIndex: 1, scale: true, splitNumber: 3, axisLabel: { formatter: v => (v>=0? v: '') }, splitLine: { show: false } }
    ],
    series: [
      { name:'K线', type:'candlestick', xAxisIndex:0, yAxisIndex:0, data: candles.map(d => [ +new Date(d.time), d.open, d.close, d.low, d.high ]) },
      { name:'EMA20', type:'line', showSymbol:false, lineStyle:{ width:1.5 }, xAxisIndex:0, yAxisIndex:0, data: times.map((t,i)=>[t,ema20[i]]) },
      { name:'EMA50', type:'line', showSymbol:false, lineStyle:{ width:1.5 }, xAxisIndex:0, yAxisIndex:0, data: times.map((t,i)=>[t,ema50[i]]) },
      ...(current ? [{ name:'当前', type:'line', symbol:'none', xAxisIndex:0, yAxisIndex:0, data: times.map(t => [t, current]), lineStyle:{ type:'dashed', width:1.5 } }] : []),
      ...(avgCost ? [{ name:'均价', type:'line', symbol:'none', xAxisIndex:0, yAxisIndex:0, data: times.map(t => [t, avgCost]), lineStyle:{ type:'dashed', width:1.2 } }] : []),
      ...(buys.length ? [{ name:'买入', type:'effectScatter', xAxisIndex:0, yAxisIndex:0, data: buys, symbol:'triangle', symbolRotate:180, symbolSize:v=>Math.max(6, Math.sqrt(v[2])*0.7), label:{ show:true, position:'top', formatter:p=>`${p.data[2]}股` } }] : []),
      ...(sells.length ? [{ name:'卖出', type:'effectScatter', xAxisIndex:0, yAxisIndex:0, data: sells, symbol:'triangle', symbolSize:v=>Math.max(6, Math.sqrt(v[2])*0.7), label:{ show:true, position:'bottom', formatter:p=>`${p.data[2]}股` } }] : []),
      { name:'成交量', type:'bar', xAxisIndex:1, yAxisIndex:1, data: candles.map(d => [ +new Date(d.time), d.volume ]) }
    ]
  }
}

export async function renderQuantChart() {
  await nextTick()
  if (!quantChart.value) return
  if (!quantChartInst) {
    quantChartInst = echarts.init(quantChart.value)
    window.addEventListener('resize', handleResize)
  }
  const candles = await loadKline(120)
  const option  = buildQuantOption({
    candles,
    trades: trades.value,
    avgCost: Number(costPrice.value)    || 0,
    current: Number(currentPrice.value) || 0
  })
  quantChartInst.setOption(option, true)
}

/** ========= 交易价带 ========= */
function computeTradeBars() {
  const list = (trades.value || [])
    .slice()
    .sort((a,b) => new Date(a.trade_time || 0) - new Date(b.trade_time || 0))
  let bi=0, si=0
  const res=[]
  for (const t of list) {
    const side=String(t.side||'').toUpperCase(), price=+t.price||0, qty=+t.qty||0
    if (!price||!qty) continue
    if (side==='B') { bi+=1; res.push({ label:`买入${bi}`, side:'B', price, qty }) }
    else            { si+=1; res.push({ label:`卖出${si}`, side:'S', price, qty }) }
  }
  return res
}

function buildMixChartOption(items, currentPx) {
  const prices = items.map(it => Number(it.price) || 0)
  const labels = items.map(it => it.label)
  const curr   = Number(currentPx) || 0
  const baseMin = Math.min(prices.length ? Math.min(...prices) : Infinity, curr || Infinity)
  const baseMax = Math.max(prices.length ? Math.max(...prices) : -Infinity, curr || -Infinity)
  const noData  = !isFinite(baseMin) || !isFinite(baseMax)
  const span    = noData ? 1 : Math.max( (baseMax - baseMin), 0.01 )
  const pad     = Math.max(span * 0.06, 0.01)
  const yMin    = noData ? 0 : (baseMin - pad)
  const yMax    = noData ? 1 : (baseMax + pad)

  return {
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter(params) {
        const p = params?.find(x => x.seriesType === 'bar')
        if (!p) return ''
        const it = items[p.dataIndex]
        const amt = (Number(it.qty) || 0) * (Number(it.price) || 0)
        return [
          `${it.label}（${it.side === 'S' ? '卖出' : '买入'}）`,
          `价格：${Number(it.price).toFixed(3)}`,
          `数量：${(Number(it.qty) || 0).toLocaleString()} 股`,
          `金额：${amt.toFixed(2)}`,
          '——',
          curr ? `当前：${curr.toFixed(3)}` : ''
        ].filter(Boolean).join('<br/>')
      }
    },
    grid: { left: 72, right: 18, top: 18, bottom: 30, containLabel: true },
    xAxis: { type: 'category', data: labels, axisTick:{show:false}, axisLine:{show:false}, axisLabel:{show:false} },
    yAxis: { type: 'value', position: 'left', min:yMin, max:yMax, splitNumber: 6, axisLabel:{ formatter:v=>Number(v).toFixed(3) }, splitLine:{ show:true, lineStyle:{ color:'#f0f0f0' } } },
    series: [
      { type: 'bar', name:'交易价', data: prices, barWidth: 18,
        itemStyle:{ color:(p)=>{ const it=items[p.dataIndex]; if(it.side==='S') return '#cf1322'; const price=+it.price||0; if(!curr) return '#6277d9'; return price<=curr ? '#4C8BFF' : '#FF7A45' } },
        label:{ show:true, position:'right', distance:4, color:'#333', formatter:(p)=>`${(items[p.dataIndex]?.qty || 0).toLocaleString()} 股` }
      },
      ...(curr ? [{ type:'line', name:'当前价', data: items.map(()=>curr), symbol:'none', lineStyle:{ type:'dashed', width:2, color:'#d4380d' }, tooltip:{show:false}, z:1 }] : [])
    ],
    animation: false
  }
}

export async function renderBuyChart() {
  await nextTick()
  if (!buyChart.value) return
  if (!buyChartInst) {
    buyChartInst = echarts.init(buyChart.value)
    window.addEventListener('resize', handleResize)
  }
  const items = computeTradeBars()
  buyChart.value.style.height = `${Math.max(220, 80 + items.length * 48)}px`
  buyChartInst.setOption(buildMixChartOption(items, currentPrice.value), true)
}

/** ========= 通用 ========= */
function handleResize() {
  quantChartInst && quantChartInst.resize()
  buyChartInst   && buyChartInst.resize()
}
export function disposeCharts() {
  window.removeEventListener('resize', handleResize)
  if (quantChartInst) { quantChartInst.dispose(); quantChartInst = null }
  if (buyChartInst)   { buyChartInst.dispose();   buyChartInst   = null }
}

/** ========= 选股/保存/下单/删除 ========= */
export async function selectStock(s) {
  if (!s || !s.stock_code) return
  stockCode.value = s.stock_code
  stockName.value = s.stock_name

  position.value  = 0
  costPrice.value = 0
  notes.value     = ''
  createdAt.value = ''
  updatedAt.value = ''
  baseShares.value = 0
coreShares.value = 0


  const raw = normalizeCode(s.stock_code)
  try {
    const { data: resp } = await axios.get(`/api/positions/${raw}`)
    const d = resp && resp.success ? resp.data : null
    if (d) {
      position.value  = d.position   ?? 0
      costPrice.value = d.cost_price ?? 0
      notes.value     = d.notes      || ''
      baseShares.value = d.base_shares ?? 0   
  coreShares.value = d.core_shares ?? 0   
      createdAt.value = d.created_at || ''
      updatedAt.value = d.updated_at || ''
    }
  } catch (e) {
    console.error('selectStock 失败：', e)
  }

  await loadTrades()
  await loadCurrentPrice()
  await renderQuantChart()
  await renderBuyChart()
}

export async function savePosition() {
  if (!stockCode.value) return alert('请先选择股票')
  const raw = normalizeCode(stockCode.value)
  try {
    await axios.post(`/api/positions/${raw}`, {
      stock_name: stockName.value,
      position:   position.value,
      cost_price: costPrice.value,
      notes:      notes.value,
      base_shares: baseShares.value,  
  core_shares: coreShares.value   
    })
    alert('保存成功')
    await selectStock({ stock_code: stockCode.value, stock_name: stockName.value })
  } catch (e) {
    console.error('savePosition 失败：', e)
    alert('保存失败，请重试')
  }
}

export const showBuy  = ref(false)
export const showSell = ref(false)
export function toggleBuy(force){  showBuy.value  = typeof force==='boolean' ? force : !showBuy.value }
export function toggleSell(force){ showSell.value = typeof force==='boolean' ? force : !showSell.value }

export const buyForm  = ref({ qty: null, price: null, trade_time: '', note: '' })
export const sellForm = ref({ qty: null, price: null, trade_time: '', note: '' })

export async function placeBuy() {
  if (!stockCode.value) return alert('请先选择股票')
  const { qty, price, trade_time, note } = buyForm.value
  if (!qty || !price) return alert('数量与价格必须填写')
  const raw = normalizeCode(stockCode.value)
  try {
    await axios.post('/api/trades/buy', {
      stock_code: raw, stock_name: stockName.value, qty, price, trade_time: trade_time || null, note
    })
    await refreshSharedPositionLots()
    showBuy.value = false
    buyForm.value = { qty: null, price: null, trade_time: '', note: '' }
    await selectStock({ stock_code: stockCode.value, stock_name: stockName.value })
  } catch (e) {
    console.error('placeBuy 失败：', e)
    alert('买入失败，请重试')
  }
}

export async function placeSell() {
  if (!stockCode.value) return alert('请先选择股票')
  const { qty, price, trade_time, note } = sellForm.value
  if (!qty || !price) return alert('数量与价格必须填写')
  const raw = normalizeCode(stockCode.value)
  try {
    await axios.post('/api/trades/sell', {
      stock_code: raw, stock_name: stockName.value, qty, price, trade_time: trade_time || null, note
    })
    await refreshSharedPositionLots()
    showSell.value = false
    sellForm.value = { qty: null, price: null, trade_time: '', note: '' }
    await selectStock({ stock_code: stockCode.value, stock_name: stockName.value })
  } catch (e) {
    console.error('placeSell 失败：', e)
    alert('卖出失败，请重试')
  }
}

export async function deleteTrade(id) {
  if (!stockCode.value || !id) return
  if (!confirm('确认删除该交易？')) return
  try {
    await axios.delete(`/api/trades/${id}`)
    await refreshSharedPositionLots()
    await selectStock({ stock_code: stockCode.value, stock_name: stockName.value })
  } catch (e) {
    console.error('deleteTrade 失败：', e)
    alert('删除失败，请重试')
  }
}
