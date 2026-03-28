// src/components/stock/stockHistory.logic.js
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import axios from 'axios'
import { calcEMA, generateCrossSignals } from '@/utils/ema320.js'
import { filterStocks } from '@/utils/stockSelector'
import { STRATEGIES, runStrategy } from '@/utils/strategies'

// —— 工具函数 —— //
const normalize = (code='') => code.replace(/^(sh|sz)/i,'')
const safeNum = v => { const n = Number(v); return Number.isFinite(n) ? n : null }
const fmtNum = (v, d = 2) => (v == null ? '--' : Number(v).toFixed(d))
const fmtPct = (v, d = 2) => (v == null || !isFinite(v) ? '--' : (v >= 0 ? '+' : '') + Number(v).toFixed(d) + '%')
const fmtMoney = v => (v == null || !isFinite(v) ? '--' : (v >= 0 ? '+' : '') + v.toFixed(2))
const pctCls = v => (v == null || !isFinite(v) ? '' : (v >= 0 ? 'up' : 'down'))

// RSI(14)
function calcRSI(closes, period = 14) {
  if (closes.length < period + 1) return null
  let gain = 0, loss = 0
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1]
    if (diff > 0) gain += diff; else loss -= diff
  }
  const rs = loss === 0 ? 100 : gain / loss
  return 100 - 100 / (1 + rs)
}

// 布林带(60, 2σ)
function calcBB(closes, period = 60, k = 2) {
  if (!closes.length) return { upper: [], lower: [], middle: [] }
  const p = Math.min(period, closes.length)
  const mid = [], up = [], low = []
  for (let i = 0; i < closes.length; i++) {
    if (i < p - 1) { mid.push(null); up.push(null); low.push(null) }
    else {
      const slice = closes.slice(i - p + 1, i + 1)
      const m = slice.reduce((a, b) => a + b, 0) / p
      const variance = slice.reduce((a, b) => a + Math.pow(b - m, 2), 0) / p
      const sd = Math.sqrt(variance)
      mid.push(m); up.push(m + k * sd); low.push(m - k * sd)
    }
  }
  return { upper: up, lower: low, middle: mid }
}

// 交易建议
function buildTradingAdvice(pctB, bandWidth, volumeRatio, rsi, closes, highs, lows, kellyVal) {
  const len = closes.length
  const mom = len >= 5 ? (closes[len-1] - closes[len-5]) / closes[len-5] : 0
  const highVol = volumeRatio > 1.5
  const upTrend = mom > 0.02
  const dnTrend = mom < -0.02

  let signal = 'Hold', confidence = 'Medium'
  let stopLoss = lows[len-1], takeProfit = highs[len-1]
  let posSize = kellyVal ? Math.min(kellyVal * 50, 50).toFixed(1) + '%' : '0%'

  if (pctB > 1 && highVol && upTrend && rsi < 70) {
    signal = 'Buy'; confidence = 'Strong'
    stopLoss = Math.min(...lows.slice(-5))
    takeProfit = closes[len-1] * 1.05
    posSize = kellyVal ? Math.min(kellyVal * 75, 75).toFixed(1) + '%' : '50%'
  } else if (pctB < 0 && highVol && dnTrend && rsi > 30) {
    signal = 'Sell'; confidence = 'Strong'
    stopLoss = Math.max(...highs.slice(-5))
    takeProfit = closes[len-1] * 0.95
    posSize = '0%'
  } else if (pctB < 0.1 && rsi < 30 && highVol) {
    signal = 'Buy'; confidence = 'Medium'
    stopLoss = Math.min(...lows.slice(-5))
    takeProfit = closes[len-1] * 1.03
    posSize = kellyVal ? Math.min(kellyVal * 50, 30).toFixed(1) + '%' : '25%'
  } else if (pctB > 0.9 && rsi > 70 && highVol) {
    signal = 'Sell'; confidence = 'Medium'
    stopLoss = Math.max(...highs.slice(-5))
    takeProfit = closes[len-1] * 0.97
    posSize = '0%'
  }

  return {
    signal,
    confidence,
    advice: `${signal} (信心: ${confidence}) | 仓位: ${posSize} | 止损: ${fmtNum(stopLoss)} | 止盈: ${fmtNum(takeProfit)}`,
    color: signal === 'Buy' ? '#1b9e3c' : signal === 'Sell' ? '#d62828' : '#666'
  }
}

// 布林提示
function buildBBTip(pctB, bandWidth, volumeRatio, rsi) {
  if (!isFinite(pctB) || !isFinite(bandWidth)) return ''
  if (bandWidth < 0.08) return '布林带明显收窄（SQUEEZE），警惕即将放量选择方向'
  if (pctB > 1 && volumeRatio > 1.5) return '放量突破上轨，趋势强化，注意追高风险或顺势加仓'
  if (pctB < 0 && volumeRatio > 1.5) return '放量跌破下轨，弱势释放，谨慎抄底'
  if (pctB < 0.1 && rsi != null && rsi < 30) return '靠近下轨且RSI超卖，均值回归机会'
  if (pctB > 0.9 && rsi != null && rsi > 70) return '靠近上轨且RSI超买，注意回调'
  return '布林带中性，结合其他指标判断'
}

// 指标统一计算
function calculateIndicators(closes, highs, lows, vols) {
  const sliceBB = calcBB(closes, 60, 2)
  const idx = closes.length - 1
  const rsi = calcRSI(closes, 14)
  const bw  = sliceBB.middle[idx] ? (sliceBB.upper[idx] - sliceBB.lower[idx]) / sliceBB.middle[idx] : null
  const pctB = sliceBB.upper[idx] != null && sliceBB.lower[idx] != null
    ? (closes[idx] - sliceBB.lower[idx]) / (sliceBB.upper[idx] - sliceBB.lower[idx])
    : null
  const avgVol = vols.length ? (vols.reduce((a,b)=>a+b,0)/vols.length) : 0
  const volR = avgVol ? vols[idx] / avgVol : 1
  return { sliceBB, rsi, bw, pctB, volR }
}

// 小工具：按代码求交集
function intersectByCode(a = [], b = []) {
  if (!a.length || !b.length) return []
  const keep = new Set(b.map(x => String(x.stock_code)))
  return a.filter(x => keep.has(String(x.stock_code)))
}

export function useStockHistory() {
// ==== 全局进度遮罩（只在筛选/复跑策略时使用）====
const blocking = ref(false)
const blockText = ref('')

function blockStart(text = '正在筛选，请稍候…') {
  blocking.value = true
  blockText.value = text
}
function blockEnd() {
  blocking.value = false
  blockText.value = ''
}
  // ===== 选股弹窗 / 状态 =====
  const showPicker = ref(false)
  const picking = ref(false)
  const pickedStocks = ref([])       // 本次筛选出的票
  const usingScreener = ref(false)   // 左侧列表是否展示筛选结果
  const lastStrategyId = ref('')
  const lastStrategyParams = ref(null)
  const lastStrategyName = computed(
    () => STRATEGIES.find(s => s.id === lastStrategyId.value)?.name || ''
  )

  function openStrategyPicker () {
    showPicker.value = true
  }

  // 确认后跑策略并替换左侧列表
  async function onStrategyConfirm ({ strategyId, params }) {
    showPicker.value = false
    picking.value = true
    blockStart('正在筛选，请稍候…')    // <<< 开始全局遮罩
    try {
      lastStrategyId.value = strategyId
      lastStrategyParams.value = params

      // 确保有候选池
      if (!stocks.value?.length) await loadStockList()

      const res = await runStrategy({
        axios,
        strategyId,
        universe: stocks.value,   // 用当前候选池（已受板块/仓位影响）
        params
      })

      pickedStocks.value = Array.isArray(res) ? res : []
      usingScreener.value = true

      if (pickedStocks.value.length) {
        selectStock(pickedStocks.value[0])   // 自动选第一只
      }
    } catch (err) {
      console.error('策略筛选失败', err)
      pickedStocks.value = []
      usingScreener.value = false
      alert('选股失败：' + (err?.message || '请稍后再试'))
    } finally {
      picking.value = false
      blockEnd()                           // <<< 结束遮罩
    }
  }

  // ===== 布局 / 侧栏 =====
  const isMobile = ref(false)
  const mobileSidebarOpen = ref(false)
  const collapsed = ref(false)
  const listRef = ref(null)

  // ===== 左侧筛选 =====
  const newSectors = ref([])
  const selectedNewSector = ref('')
  const onlyMyPosition = ref(false)
  const selectStocks = ref(false)        // “帮我选股”开关（沿用你本地 filterStocks）
  const filter = ref('')

  const stocks = ref([])                 // 原始列表（受板块/仓位影响）
  const stockCode = ref('')              // 当前选中代码

  // ===== 概览数据 =====
  const currentPrice = ref(null)
  const changePercent = ref(null)
  const odds = ref(null)
  const winRate = ref(null)
  const kelly = ref(null)
  const advice = ref('')

  const costPrice = ref(null)
  const positionQty = ref(null)
  const pnlAmount = ref(null)

  const signalQuality = ref({ signal: 'N/A', confidence: '', advice: '', color: '' })
  const bbTip = ref('')

  // ===== 图表 =====
  const palette = ['#b94ff7','#34c38f','#ff0000','#8e7cc3','#ff8c00','#2d8cf0','#6e0a0a','#338004']
  const priceOption = ref({
    color: palette,
    title: { text: '—— 近20日价格走势' },
    tooltip: { trigger: 'axis' },
    legend: { data:['开盘','收盘','当前价','昨收','最高','最低','5日最高','5日最低'], top:24 },
    grid: { top:60,left:60,right:20,bottom:40 },
    xAxis:{ type:'category', data:[], boundaryGap:false, axisLabel:{rotate:45} },
    yAxis:{ type:'value', name:'价格(元)', min:null, max:null },
    series:[
      { name:'开盘', type:'line', smooth:true, data:[], lineStyle:{width:1.5} },
      { name:'收盘', type:'line', smooth:true, data:[], lineStyle:{width:1.5} },
      { name:'当前价', type:'line', smooth:true, data:[], z:10, lineStyle:{width:3}, emphasis:{focus:'series'} },
      { name:'昨收', type:'line', smooth:true, data:[], lineStyle:{width:1.2,type:'dotted'} },
      { name:'最高', type:'line', smooth:true, data:[], lineStyle:{width:2} },
      { name:'最低', type:'line', smooth:true, data:[], lineStyle:{width:2} },
      { name:'5日最高', type:'line', smooth:true, data:[], lineStyle:{type:'dashed',width:1.2} },
      { name:'5日最低', type:'line', smooth:true, data:[], lineStyle:{type:'dashed',width:1.2} },
    ]
  })
  const volumeOption = ref({
    title:{ text:'—— 成交量 & 20日均量' },
    tooltip:{ trigger:'axis' },
    legend:{ data:['日量','20日均'], top:24 },
    grid:{ top:60,left:60,right:20,bottom:60 },
    xAxis:{ type:'category', data:[], axisLabel:{rotate:45} },
    yAxis:{ type:'value', name:'成交量' },
    series:[
      { name:'日量', type:'bar', data:[] },
      { name:'20日均', type:'bar', data:[], barGap:'30%' },
    ]
  })
  const bbOption = ref(null)
  const maOption = ref(null)

  // EMA/信号
  const crossSignalsRef = ref([])
  const currentSignalAdvice = computed(() => {
    const sigs = crossSignalsRef.value
    if (!sigs.length) return '--'
    const last = sigs[sigs.length - 1]
    return last.type === 'buy'
      ? `买入 → 止盈: ${last.takeProfit}，止损: ${last.stopLoss}`
      : '卖出'
  })

  // ===== 计算派生 =====
  const kellyDisp = computed(() =>
    kelly.value != null && isFinite(kelly.value) ? (kelly.value * 100).toFixed(2) + '%' : '--'
  )
  const kellyFullPct = computed(() => Math.max(0, (kelly.value || 0) * 100))
  const kellyHalfPct = computed(() => Math.max(0, (kelly.value || 0) * 50))
  const suggestFull = computed(() => isFinite(kellyFullPct.value) ? kellyFullPct.value.toFixed(1) + '%' : '--')
  const suggestHalf = computed(() => isFinite(kellyHalfPct.value) ? kellyHalfPct.value.toFixed(1) + '%' : '--')
  const posRange = computed(() =>
    isFinite(kellyFullPct.value) ? `${kellyHalfPct.value.toFixed(1)}% ~ ${kellyFullPct.value.toFixed(1)}%` : '--'
  )
  const showBothPos = computed(() => Math.abs(kellyFullPct.value - kellyHalfPct.value) >= 5)
  const qualityColor = computed(() => signalQuality.value.color || '#666')

  // 原“帮我选股”开关（本地 filterStocks）
  const baseList = computed(() => {
    if (!selectStocks.value) return stocks.value || []
    try { return filterStocks(stocks.value || []) || [] } catch { return stocks.value || [] }
  })

  // —— 关键：策略结果 ∩ 当前板块/仓位候选，再做关键词过滤 —— //
  const filteredStocks = computed(() => {
    const base = baseList.value || []    // 已受板块/仓位（+本地开关）影响
    let list = usingScreener.value
      ? intersectByCode(pickedStocks.value || [], base)
      : base

    const kw = String(filter.value || '').trim().toLowerCase()
    if (kw) {
      list = list.filter(s =>
        String(s.stock_name || '').toLowerCase().includes(kw) ||
        String(s.stock_code || '').toLowerCase().includes(kw)
      )
    }
    return list
  })

  const row1Data = computed(() => [
    { label: '当前价格', value: () => fmtNum(currentPrice.value) },
    { label: '成本价',   value: () => fmtNum(costPrice.value) },
    { label: '涨跌幅',   value: () => fmtPct(changePercent.value), cls: () => pctCls(changePercent.value) },
    { label: '盈亏',     value: () => fmtMoney(pnlAmount.value),   cls: () => pctCls(pnlAmount.value) },
    { label: '赔率',     value: () => fmtNum(odds.value, 2) },
    { label: '胜率',     value: () => fmtPct((winRate.value || 0) * 100, 2) },
    { label: '凯利值',   value: () => kellyDisp.value },
  ])

  // ===== API =====
  async function loadSectors() {
    const { data } = await axios.get('/api/sectors')
    newSectors.value = (Array.isArray(data) ? data : [])
      .map(s => typeof s === 'string' ? { name: s } : (s && s.name ? { name: s.name } : null))
      .filter(Boolean)
  }

  async function loadStockList() {
    const params = {}
    if (selectedNewSector.value) params.sector = selectedNewSector.value
    if (onlyMyPosition.value)    params.hasPosition = 'true'
    const { data } = await axios.get('/api/stocks/names', { params })
    stocks.value = data
  }

  async function fetchDecision(code) {
    try {
      const res = await axios.get(`/api/decision/${code}`)
      if (res.data?.success) {
        const d = res.data.data
        odds.value    = safeNum(d.odds)
        winRate.value = safeNum(d.winRate)
        kelly.value   = safeNum(d.kelly)
        advice.value  = d.advice || '--'
      }
    } catch (e) {
      console.error('fetchDecision 失败', e)
    }
  }

  async function fetchPosition(code) {
    try {
      const raw = normalize(code)
      const { data: resp } = await axios.get(`/api/positions/${raw}`)
      const d = resp && resp.success ? resp.data : resp
      costPrice.value   = safeNum(d?.cost_price)
      positionQty.value = safeNum(d?.position)
    } catch {
      costPrice.value = positionQty.value = null
    }
  }

  // ===== 交互 =====
  function onSelectStocksChange() { /* 本地筛选，无需请求 */ }

  function calcPnl() {
    if (currentPrice.value != null && costPrice.value != null && positionQty.value != null) {
      pnlAmount.value = (currentPrice.value - costPrice.value) * positionQty.value
    } else {
      pnlAmount.value = null
    }
  }

  async function refreshQuote(code) {
    try {
      const { data } = await axios.get(`/api/stocks/${code}/quote`)
      if (!data) return
      currentPrice.value  = data.current_price
      changePercent.value = ((data.current_price - data.previous_close) / data.previous_close) * 100

      const last = priceOption.value.series[2].data.length - 1
      if (last >= 0) {
        priceOption.value.series[1].data[last] = data.current_price
        priceOption.value.series[2].data[last] = data.current_price
      }

      const closes = priceOption.value.series[1].data
      const vols   = volumeOption.value.series[0].data
      const highs  = priceOption.value.series[4].data
      const lows   = priceOption.value.series[5].data

      const { sliceBB, rsi, bw, pctB, volR } = calculateIndicators(closes, highs, lows, vols)
      bbTip.value = buildBBTip(pctB, bw, volR, rsi)
      signalQuality.value = buildTradingAdvice(pctB, bw, volR, rsi, closes, highs, lows, kelly.value)
    } catch (e) {
      console.error('refreshQuote error', e)
    }
  }

  let liveTimer = null
  const LIVE_MS = 30000
  const isLive = ref(true)
  function startLive(code) {
    stopLive()
    if (!isLive.value || !code) return
    refreshQuote(code)
    liveTimer = setInterval(() => refreshQuote(code), LIVE_MS)
  }
  function stopLive() { if (liveTimer) { clearInterval(liveTimer); liveTimer = null } }

  function scrollToActive() {
    const ul = listRef.value
    if (!ul) return
    const el = ul.querySelector('li.active')
    el && el.scrollIntoView({ block: 'nearest' })
  }

  function selectStock(s) {
    stockCode.value = s.stock_code
    onLoadHistory()
    nextTick(scrollToActive)
    startLive(s.stock_code)
    if (isMobile.value) mobileSidebarOpen.value = false
  }

  // ===== 主流程：加载历史 & 画图 =====
  async function onLoadHistory() {
    const code = stockCode.value.trim()
    if (!code) return
    try {
      const { data: rows } = await axios.get(`/api/stocks/${code}/history`, { params: { limit: 60 } })
      if (!rows.length) return

      const dates  = rows.map(r => r.record_date)
      const opens  = rows.map(r => r.open_price)
      const closes = rows.map(r => +r.current_price)
      const prevs  = rows.map(r => r.previous_close)
      const highs  = rows.map(r => r.high_price)
      const lows   = rows.map(r => r.low_price)
      const vols   = rows.map(r => r.volume)

      currentPrice.value  = closes.at(-1)
      changePercent.value = safeNum(((closes.at(-1) - prevs.at(-1)) / prevs.at(-1)) * 100)

      await fetchDecision(code)
      await fetchPosition(code)

      const { sliceBB, rsi, bw, pctB, volR } = calculateIndicators(closes, highs, lows, vols)

      // 5日高低 & y 轴
      const h5 = Math.max(...highs.slice(-5))
      const l5 = Math.min(...lows.slice(-5))
      const upperVal = sliceBB.upper[closes.length - 1] ?? h5
      const lowerVal = sliceBB.lower[closes.length - 1] ?? l5
      const yMin = Math.min(l5, lowerVal) * 0.98
      const yMax = Math.max(h5, upperVal) * 1.02

      // 价格图
      priceOption.value.yAxis.min = yMin
      priceOption.value.yAxis.max = yMax
      priceOption.value.title.text  = `${code} — 近20日价格走势`
      priceOption.value.xAxis.data  = dates
      priceOption.value.series[0].data = opens
      priceOption.value.series[1].data = closes
      priceOption.value.series[2].data = closes
      priceOption.value.series[3].data = prevs
      priceOption.value.series[4].data = highs
      priceOption.value.series[5].data = lows
      priceOption.value.series[6].data = Array(dates.length).fill(h5)
      priceOption.value.series[7].data = Array(dates.length).fill(l5)

      // 成交量
      const avgVol = +(vols.reduce((a,b)=>a+b,0) / vols.length).toFixed(0)
      volumeOption.value.title.text = `${code} — 成交量对比`
      volumeOption.value.xAxis.data = dates
      volumeOption.value.series[0].data = vols
      volumeOption.value.series[1].data = Array(dates.length).fill(avgVol)

      // 布林带图（前向填充）
      let { upper, middle, lower } = sliceBB
      const firstIdx = upper.findIndex(v => v != null)
      if (firstIdx > 0) {
        for (let i=0;i<firstIdx;i++){
          upper[i] = upper[firstIdx]; middle[i] = middle[firstIdx]; lower[i] = lower[firstIdx]
        }
      }
      bbTip.value = buildBBTip(pctB, bw, volR, rsi)
      bbOption.value = {
        color: ['#ffb84d','#6c5ce7','#74b9ff','#e74c3c'],
        title: { text: `${code} — 布林带 (60, 2σ)`, left: 'center', top: 6, textStyle: { fontSize: 14 } },
        tooltip: { trigger: 'axis' },
        legend: { data: ['上轨', '中轨', '下轨', '收盘价'], top: 24 },
        grid: { top: 60, left: 60, right: 20, bottom: 40 },
        xAxis: { type: 'category', data: dates, axisLabel: { rotate: 45 } },
        yAxis: { type: 'value', name: '价格(元)', min: yMin, max: yMax },
        series: [
          { name:'上轨', type:'line', data: upper,  smooth:true, lineStyle:{width:1.2}, symbolSize:3, areaStyle:{ color:'rgba(255,184,77,0.08)' }, z:1 },
          { name:'中轨', type:'line', data: middle, smooth:true, lineStyle:{width:1.2, type:'dashed'}, symbolSize:3, z:2 },
          { name:'下轨', type:'line', data: lower,  smooth:true, lineStyle:{width:1.2}, symbolSize:3, z:1 },
          { name:'收盘价', type:'line', data: closes, smooth:true, lineStyle:{width:2.2}, symbolSize:5, z:3 },
        ]
      }

      // EMA320 信号图
      const ema320 = calcEMA(closes, 320)
      const crossSignals = generateCrossSignals(dates, closes, ema320, code)
      crossSignalsRef.value = crossSignals
      const scatterData = crossSignals.map(sig => [sig.coord[0], sig.coord[1], sig.text, sig.color])

      maOption.value = {
        title: { text: `${code} — EMA320 趋势信号图`, left: 'center', top: 6, textStyle: { fontSize: 14 } },
        tooltip: { trigger: 'axis' },
        legend: { data: ['收盘价','EMA(320)','信号','成本线'], top: 24 },
        grid: { top: 60, left: 60, right: 20, bottom: 40 },
        xAxis: { type:'category', data: dates, axisLabel:{ rotate:45 } },
        yAxis: { type:'value', name:'价格(元)', min: yMin, max: yMax },
        series: [
          { name:'收盘价', type:'line', data: closes, smooth:true, symbol:'circle', symbolSize:6, lineStyle:{ width:1.5 }, z:2 },
          { name:'EMA(320)', type:'line', data: ema320, smooth:true, symbol:'circle', symbolSize:6, lineStyle:{ width:2, color:'#f06292' }, z:1 },
          {
            name:'信号', type:'scatter', encode:{ x:0, y:1 }, data: scatterData, symbol:'triangle', symbolSize:12, symbolOffset:[0,-10], z:10,
            itemStyle:{ color: p => (String(p.data[2]).includes('卖出') ? '#1b9e3c' : (String(p.data[2]).includes('买入') ? '#d62828' : '#888')) },
            label:{ show:true, position:'top', fontSize:12, fontWeight:'bold', formatter: p => p.data[2] }
          },
          { name:'成本线', type:'line', data: new Array(dates.length).fill(costPrice.value), smooth:true, lineStyle:{ type:'dashed', color:'#0000ff' }, z:0 }
        ]
      }

      // 交易建议
      signalQuality.value = buildTradingAdvice(pctB, bw, volR, rsi, closes, highs, lows, kelly.value)
    } catch (e) {
      console.error('onLoadHistory 失败', e)
    }
  }

  // 当切换板块/仓位后，如正在使用筛选，则自动复跑
watch(
  () => [selectedNewSector.value, onlyMyPosition.value],
  async () => {
    // 更新原始列表
    await loadStockList()

    // 如果当前处于“筛选模式”，自动复跑，并展示遮罩
    if (usingScreener.value && lastStrategyId.value) {
      blockStart('正在复跑策略，请稍候…')        // <<<
      try {
        const res = await runStrategy({
          axios,
          strategyId: lastStrategyId.value,
          universe: stocks.value,
          params: lastStrategyParams.value
        })
        pickedStocks.value = Array.isArray(res) ? res : []
      } catch (e) {
        console.error('复跑策略失败', e)
      } finally {
        blockEnd()                                 // <<<
      }
    }
  }
)

  // ===== 生命周期 / 监听 =====
  let mq, mqHandler
  const syncMatch = () => {
    isMobile.value = mq.matches
    if (!isMobile.value) mobileSidebarOpen.value = false
  }

  onMounted(async () => {
    mq = window.matchMedia('(max-width: 992px)')
    syncMatch()
    mqHandler = () => syncMatch()
    mq.addEventListener?.('change', mqHandler)
    window.addEventListener('orientationchange', syncMatch)

    await loadSectors()
    await loadStockList()

    // 键盘上下切换
    const handleKey = (e) => {
      const tag = document.activeElement?.tagName
      if (['INPUT','TEXTAREA','SELECT'].includes(tag)) return
      const list = filteredStocks.value
      if (!list.length) return
      let idx = list.findIndex(s => s.stock_code === stockCode.value)
      if (e.key === 'ArrowDown') { e.preventDefault(); idx = (idx === -1 ? 0 : idx + 1) % list.length; selectStock(list[idx]) }
      else if (e.key === 'ArrowUp') { e.preventDefault(); idx = (idx <= 0 ? list.length - 1 : idx - 1); selectStock(list[idx]) }
    }
    window.addEventListener('keydown', handleKey)

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopLive(); else startLive(stockCode.value)
    })

    onBeforeUnmount(() => {
      mq?.removeEventListener?.('change', mqHandler)
      window.removeEventListener('orientationchange', syncMatch)
      window.removeEventListener('keydown', handleKey)
      stopLive()
    })
  })

  watch([currentPrice, costPrice, positionQty], calcPnl)

  // ===== 暴露给模板 =====
  return {
    // layout
    isMobile, mobileSidebarOpen, collapsed, listRef,
    // 左侧
    newSectors, selectedNewSector, onlyMyPosition, filter, filteredStocks,
    selectStocks, onSelectStocksChange,
    // 列表/操作
    stocks, stockCode, selectStock, onLoadHistory,
    // 概览
    currentPrice, row1Data, qualityColor, signalQuality,
    suggestHalf, suggestFull, posRange, showBothPos, advice, bbTip,
    // 图表
    priceOption, volumeOption, bbOption, maOption, currentSignalAdvice,
    // 选股弹窗 & 选股结果
    showPicker, picking, openStrategyPicker, onStrategyConfirm,
    usingScreener, lastStrategyName, pickedStocks,
    blocking, blockText
  }
}
