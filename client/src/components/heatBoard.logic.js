import { ref, computed, onMounted, onUnmounted } from 'vue'
import axios from 'axios'

export function useHeatBoard(){
  const scope = ref('GLOBAL')
  // ===== filters =====
  const newSectors = ref([])
  const selectedSector = ref('')
  const hasPosition = ref(false)

  // ===== data =====
  const rows = ref([])
  const total = ref(0)
  const pageSize = ref(10)
  const visible = ref(10)
  const loading = ref(false)
  const error = ref('')

  //let timer = null
  const missingTablesAlerted = new Set()  // ⭐ 已经提示过的表，避免重复弹窗
  // 加载板块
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

  // ===== 小图：热度曲线 =====
  function buildHeatSpark(dates = [], heat = []) {
    return {
      grid: { top: 6, bottom: 8, left: 6, right: 6 },
      xAxis: { type:'category', data:dates, axisLabel:{show:false}, axisLine:{show:false}, axisTick:{show:false} },
      yAxis: { type:'value', axisLabel:{show:false}, axisLine:{show:false}, axisTick:{show:false}, splitLine:{show:false} },
      series: [{
        name: 'Heat',
        type:'line',
        data:heat,
        smooth:true,
        symbol:'none',
        lineStyle:{ width:1.6, color:'#6b8cff', opacity:.95 },
        areaStyle:{
          opacity:.18,
          color:{
            type:'linear', x:0, y:0, x2:0, y2:1,
            colorStops:[ { offset:0, color:'#6b8cff' }, { offset:1, color:'#ffffff' } ]
          }
        },
        z:2
      }],
      tooltip: {
        trigger: 'axis',
        formatter: (ps) => {
          const p = ps?.[0];
          if(!p) return '';
          return `${p.axisValue}<br/>热度：<b>${(+p.data).toFixed(2)}</b>`;
        }
      }
    }
  }

  // ===== 趋势图（含 EMA 回退 + 信号标注） =====
  function buildMA320Mini(dates = [], closes = [], ma320 = [], extras = {}) {
    const { highs = [], lows = [], signals = { points: [] } } = extras;
    const N = Math.min(640, dates.length);
    const ds = dates.slice(-N);
    const ps = closes.slice(-N);
    let ms = (Array.isArray(ma320) ? ma320 : []).slice(-N);

    const validCnt = ms.filter(v => Number.isFinite(v)).length;
    if (validCnt < 40) {
      const ema = new Array(ps.length).fill(null);
      const k = 2 / (320 + 1);
      let prev = ps[0]; ema[0] = prev;
      for (let i = 1; i < ps.length; i++) { prev = k * ps[i] + (1 - k) * prev; ema[i] = prev; }
      ms = ema;
    }

    const all = [];
    for (let i = 0; i < ps.length; i++) { Number.isFinite(ps[i]) && all.push(ps[i]); Number.isFinite(ms[i]) && all.push(ms[i]); }
    let ymin = Math.min(...all), ymax = Math.max(...all);
    if (!Number.isFinite(ymin) || !Number.isFinite(ymax) || ymin === ymax) {
      ymin = (ps.at(-1) || 0) * 0.98; ymax = (ps.at(-1) || 1) * 1.02;
    }
    const pad = (ymax - ymin) * 0.007; ymin -= pad; ymax += pad;

    const buys = [], sells = [];
    let lastBuyIdx = -1, lastSellIdx = -1;

    if (Array.isArray(signals?.points)) {
      const start = dates.length - N;
      signals.points.forEach((pt, idx) => {
        const j = pt.i - start;
        if (j >= 0 && j < ds.length && Number.isFinite(ps[j])) {
          const item = { value: [ds[j], ps[j]], bias: pt.bias, t: pt.t, rawIndex: idx };
          if (pt.type === 'buy')  { buys.push(item);  lastBuyIdx  = buys.length - 1; }
          if (pt.type === 'sell') { sells.push(item); lastSellIdx = sells.length - 1; }
        }
      });
    }

    const buyData = buys.map((d, i) => i === lastBuyIdx  ? { ...d, label: { show: true, position: 'top',  offset: [0,-6], formatter: '买入', fontSize: 10, color: '#dc2626', backgroundColor:'rgba(220,38,38,.08)', padding:[2,6], borderRadius:6 } } : d);
    const sellData= sells.map((d, i) => i === lastSellIdx ? { ...d, label: { show: true, position: 'bottom', offset: [0, 6], formatter: '卖出', fontSize: 10, color: '#16a34a', backgroundColor:'rgba(22,163,74,.08)',  padding:[2,6], borderRadius:6 } } : d);

    return {
      grid: { top: 12, bottom: 18, left: 28, right: 10 },
      legend: {
        show: true, data: ['收盘价', 'MA320'], top: 4, left: 'center',
        itemWidth: 8, itemHeight: 8, textStyle: { fontSize: 10, fontWeight: 600, color: '#475569' }
      },
      xAxis: { type: 'category', data: ds, axisLabel: { show: false }, axisLine: { show: false }, axisTick: { show: false } },
      yAxis: { type: 'value', min: ymin, max: ymax, scale: true, axisLabel: { show: false }, axisLine: { show: false }, axisTick: { show: false }, splitLine: { show: false } },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'line', lineStyle: { type: 'dashed', color: '#cbd5e1' } },
        formatter: (params) => {
          const time = params?.[0]?.axisValue || '';
          let price, ma; params.forEach(p => { if (p.seriesName === '收盘价') price = p.data; if (p.seriesName === 'MA320') ma = p.data; });
          const lines = [time];
          if (Number.isFinite(price)) lines.push(`<span style="color:#64748b">收盘</span> <b>${(+price).toFixed(3)}</b>`);
          if (Number.isFinite(ma))    lines.push(`<span style="color:#64748b">MA320</span> <b>${(+ma).toFixed(3)}</b>`);
          return lines.join('<br/>');
        }
      },
      series: [
        { name: '收盘价', type: 'line', data: ps, smooth: true, symbol: 'none',
          lineStyle: { width: 1.8, color: '#3b82f6', opacity: .95 }, z: 2 },
        { name: 'MA320', type: 'line', data: ms, smooth: true, symbol: 'none', connectNulls: true,
          lineStyle: { width: 2.2, color: '#ff9900', type: 'dashed', shadowColor: '#ffb347', shadowBlur: 6 }, z: 3 },
        { name: '买入信号', type: 'scatter', data: buyData, symbol: 'triangle', symbolSize: 12,
          itemStyle: { color: '#dc2626', shadowBlur: 12, shadowColor: 'rgba(220,38,38,.35)' }, z: 6 },
        { name: '卖出信号', type: 'scatter', data: sellData, symbol: 'triangle', symbolRotate: 180, symbolSize: 12,
          itemStyle: { color: '#16a34a', shadowBlur: 12, shadowColor: 'rgba(22,163,74,.35)' }, z: 6 }
      ]
    };
  }

  // ===== RS 指标（MA320 优先，SMA/EMA 兜底） =====
  function buildRS(dates = [], closes = [], benchCloses = [], ma320 = []) {
    if (!Array.isArray(dates) || !dates.length) return null
    const WINDOW = 320

    const emaFromCloses = (arr, n = 320) => {
      const out = new Array(arr.length).fill(null)
      const k = 2 / (n + 1)
      let prev = arr[0]
      out[0] = prev
      for (let i = 1; i < arr.length; i++) {
        const v = arr[i]
        if (!Number.isFinite(v)) { out[i] = prev; continue }
        prev = k * v + (1 - k) * prev
        out[i] = prev
      }
      return out
    }
    const sma = (arr, n = 320) => {
      const out = new Array(arr.length).fill(null)
      let sum = 0, q = []
      for (let i = 0; i < arr.length; i++) {
        const v = Number(arr[i])
        if (Number.isFinite(v)) {
          sum += v; q.push(v)
        }
        if (q.length > n) sum -= q.shift()
        if (q.length === n) out[i] = sum / n
      }
      return out
    }
    const firstFinite = a => a.findIndex(Number.isFinite)

    let baseline = []
    let benchLabel = 'MA320'

    const hasMA = Array.isArray(ma320) && ma320.some(Number.isFinite)
    if (hasMA) {
      baseline = ma320
      benchLabel = 'MA320'
    } else {
      const sma320 = sma(closes, 320)
      if (sma320.some(Number.isFinite)) {
        baseline = sma320
        benchLabel = 'MA320'
      } else {
        baseline = emaFromCloses(closes, 320)
        benchLabel = 'EMA320'
      }
    }

    const start = Math.max(firstFinite(baseline), dates.length - WINDOW)
    const ds = dates.slice(start)
    const ps = closes.slice(start)
    const bs = baseline.slice(start)

    let raw = ps.map((p, i) =>
      (Number.isFinite(p) && Number.isFinite(bs[i]) && bs[i] > 0) ? p / bs[i] : null
    )

    const first = raw.find(Number.isFinite); if (!Number.isFinite(first)) return null
    const _ema = (arr, k = 0.4) => {
      const out = []; let prev = null
      for (const v of arr) {
        if (!Number.isFinite(v)) { out.push(prev); continue }
        prev = prev == null ? v : k * v + (1 - k) * prev
        out.push(prev)
      }
      return out
    }
    const winsorize = (arr, p = 0.02) => {
      const vals = arr.filter(Number.isFinite).slice().sort((a, b) => a - b)
      if (!vals.length) return arr
      const lo = vals[Math.floor(p * (vals.length - 1))]
      const hi = vals[Math.ceil((1 - p) * (vals.length - 1))]
      return arr.map(v => Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : v)
    }

    let rsIdx = raw.map(v => Number.isFinite(v) ? v / first : v)
    rsIdx = _ema(rsIdx, 0.4)
    rsIdx = winsorize(rsIdx, 0.02)

    const vals = rsIdx.filter(Number.isFinite)
    let ymin = Math.min(...vals), ymax = Math.max(...vals)
    if (ymin === ymax) { ymin *= 0.98; ymax *= 1.02 }
    const pad = Math.max(0.05, (ymax - ymin) * 0.1)
    ymin = Math.min(1 - pad, ymin); ymax = Math.max(1 + pad, ymax)

    const option = {
      grid: { top: 22, bottom: 8, left: 6, right: 6 },
      title: { text: 'RS', left: 4, top: 2, textStyle: { fontSize: 12, color: '#64748b' } },
      xAxis: { type: 'category', data: ds, axisLabel: { show: false }, axisLine: { show: false }, axisTick: { show: false } },
      yAxis: { type: 'value', min: ymin, max: ymax, axisLabel: { show: false }, axisLine: { show: false }, axisTick: { show: false }, splitLine: { show: false } },
      series: [
        { type: 'line', data: rsIdx, smooth: true, symbol: 'none', lineStyle: { width: 1.5, color: '#2563eb' }, z: 2 },
        { type: 'line', data: new Array(rsIdx.length).fill(1), symbol: 'none', lineStyle: { width: 1, type: 'dashed', color: '#94a3b8' }, z: 1 },
      ],
      tooltip: { trigger: 'axis' }
    }

    const mean20 = (() => {
      const n = Math.min(320, vals.length)
      const seg = vals.slice(-n)
      return seg.reduce((a, b) => a + b, 0) / Math.max(1, seg.length)
    })()
    const above1Days = (() => {
      const per = Math.max(1, Math.floor(rsIdx.length / 20))
      let cnt = 0
      for (let i = 0; i < 20; i++) {
        const s = i * per, e = Math.min(rsIdx.length, (i + 1) * per)
        const slice = rsIdx.slice(s, e).filter(Number.isFinite)
        if (!slice.length) continue
        const avg = slice.reduce((a, b) => a + b, 0) / slice.length
        if (avg > 1) cnt++
      }
      return cnt
    })()

    return { option, current: rsIdx.at(-1), mean20, above1Days, benchmark: benchLabel }
  }

  // —— RS 兜底：即使 buildRS 返回 null，也能渲染 —— //
  function mkEmptyRS(dates = []) {
    return {
      option: {
        grid: { top: 22, bottom: 8, left: 6, right: 6 },
        xAxis: { type: 'category', data: dates, axisLabel: { show: false }, axisLine: { show: false }, axisTick: { show: false } },
        yAxis: { type: 'value', min: 0.9, max: 1.1, axisLabel: { show: false }, axisLine: { show: false }, axisTick: { show: false }, splitLine: { show: false } },
        series: [
          { type: 'line', data: new Array(Math.max(1, dates.length)).fill(1), symbol: 'none', lineStyle: { width: 1, type: 'dashed', color: '#94a3b8' } }
        ],
        tooltip: { trigger: 'axis' }
      },
      current: 1, mean20: 1, above1Days: 0, benchmark: 'MA320'
    };
  }

  // ===== 百分位（横截面） =====
  function injectRanks(arr){
    const heats = arr.map(x => Number(x.heat)).filter(v => Number.isFinite(v))
    const sorted = [...heats].sort((a,b)=>b-a)
    const heat2pct = v => {
      const pos = sorted.lastIndexOf(v)
      const rank = pos>=0 ? pos+1 : sorted.length
      return Math.round(100 * (1 - (rank - 1) / sorted.length))
    }
    arr.forEach(it => { it.percentile = Number.isFinite(it.heat) ? heat2pct(it.heat) : 0 })
  }

  // ===== 板块名称抽取 =====
  function sectorChip(it){
    if (!it || typeof it !== 'object') return ''
    const candidates = [
      it.sector_name, it.sectorName, it.sector, it.board, it.bk,
      it.industry, it.industry_name, it.industryName,
      it?.sector?.name, it?.board?.name, it?.industry?.name,
      Array.isArray(it.sectors) ? it.sectors[0] : undefined,
      Array.isArray(it.sectors) ? it.sectors[0]?.name : undefined,
      Array.isArray(it.boards)  ? it.boards[0]  : undefined,
      Array.isArray(it.boards)  ? it.boards[0]?.name  : undefined,
    ]
    for (const v of candidates){
      if (v == null) continue
      if (typeof v === 'string'){
        const t = v.trim(); if (t) return t
      } else if (typeof v === 'object'){
        const n = (v.name ?? v.title ?? v.label ?? '').toString().trim()
        if (n) return n
      }
    }
    return ''
  }

  // ===== 接地气解读 =====
  function describeStock(it){
    const rs = it.rs?.current ?? 1
    const heatPct = it.percentile ?? 0
    const rvol = it.volRatio ?? 1
    const aboveMA = (()=>{ // 价格 vs MA320
      const last = it?.right?.closes?.at?.(-1)
      const ma = it?.right?.ma320?.at?.(-1)
      if (!Number.isFinite(last) || !Number.isFinite(ma)) return null
      return (last - ma) / ma
    })()

    const points = []
    let head = '参考解读'

    if (aboveMA!=null){
      if (aboveMA > 0.02) points.push('在长期均线之上，趋势健康')
      else if (Math.abs(aboveMA) <= 0.02) points.push('踩在长期均线附近，随时可能走出方向')
      else points.push('还在长期均线下，逆水行舟')
    }

    if (rs >= 1.05) points.push('跑赢大盘一截，正踩油门')
    else if (rs >= 1.02) points.push('比大盘略强，刚冒头')
    else if (rs > 0.98) points.push('跟大盘差不多')
    else if (rs > 0.95) points.push('略弱于大盘，有点掉队')
    else points.push('明显弱于大盘，拖后腿')

    if (heatPct >= 95 && rvol >= 2.0) points.push('热度爆表+真放量，场面很热')
    else if (heatPct >= 90 && rvol >= 1.5) points.push('热度高且有量，资金在盯')
    else if (heatPct >= 80) points.push('热度不低，但还没到龙头级别')
    else if (heatPct < 30) points.push('人气一般，角落里的小透明')

    if (rvol >= 2.0) points.push('量能大，真金白银在砸')
    else if (rvol < 0.9) points.push('缩量偏冷，交易不活跃')

    if (rs>1 && heatPct>=90 && rvol>=1.5 && (aboveMA==null || aboveMA>=0)) head='真龙头：强+热+有量'
    else if (rs>1 && heatPct<60) head='低调的强者：还没被市场发现'
    else if (rs<1 && heatPct>=90) head='逆势冲高：热闹但跑不赢'
    else if (rs>1 && rvol<0.9) head='强势歇口气：量能降温'

    return { head, points }
  }

  // ===== 稳定性提示 =====
  function stabilityTip(it){
    if (!it?.stability) return '近3天数据不足'
    const s = it.stability
    return `近${s.recentDays}天进榜${s.hitDays}天，连击${s.streak || 0}天`
  }

  // ===== 拉取并装配 =====
  async function fetchRank({ offset=0, limit=pageSize.value }={}){
    loading.value = true; error.value=''
    try{
      const { data } = await axios.get('/api/heat/rank', {
        params: {
          sector: selectedSector.value || '',
          hasPosition: hasPosition.value ? 'true' : '',
          offset, limit, maxPool: Math.max(150, limit+offset),
          preferAboveMA: '1',
          scope: scope.value
        }
      })
      total.value = data?.total ?? 0
      const items = Array.isArray(data?.items) ? data.items : []
      // ⭐ 新增：有缺表信息时弹窗提示（只提示未提示过的）
      if (Array.isArray(data?.missingTables) && data.missingTables.length) {
        const fresh = data.missingTables.filter(t => {
          const key = `${t.table}|${t.code}`
          if (missingTablesAlerted.has(key)) return false
          missingTablesAlerted.add(key)
          return true
        })
        if (fresh.length) {
          const msg = fresh
            .map(t => `股票 ${t.code} -> 表 ${t.table}`)
            .join('\n')
          // 你要“弹出方式告诉我”，这里用最简单的浏览器弹窗
          window.alert('以下股票对应的明细表不存在，已自动跳过：\n' + msg)
        }
      }

      items.forEach(it => {
        const mid = it.mid || { dates: [], heatSeries: [] }
        const right = it.right || { dates: [], closes: [], ma320: [], benchCloses: [] }

        it.heatMiniOption = buildHeatSpark(mid.dates, mid.heatSeries)
        it.heatOption  = it.heatMiniOption
        it.ma320Option = buildMA320Mini(
          right.dates, right.closes, right.ma320,
          { highs: right.highs, lows: right.lows, signals: it.signals }
        )

        // ⭐ 关键：RS 兜底，保证 it.rs.option 存在
        const rsObj = buildRS(right.dates, right.closes, right.benchCloses, right.ma320)
        it.rs = rsObj || mkEmptyRS(right.dates)

        it.right = right
        it._expanded = false
      })

      injectRanks(items)
      items.forEach(it => { it._desc = describeStock(it) })

      if (offset === 0) rows.value = items
      else rows.value = rows.value.concat(items)
    }catch(e){
      console.error('fetchRank error:', e)
      // 有响应（比如 500）
  if (e.response) {
    const status = e.response.status
    const data   = e.response.data || {}

    const msgPieces = []

    msgPieces.push(`热度接口异常(${status})`)

    if (data.error) {
      msgPieces.push(`原因：${data.error}`)
    }
    if (data.code) {
      msgPieces.push(`代码：${data.code}`)
    }

    // 页面上显示一行相对简短的信息
    error.value = msgPieces.join('；')

    // 开发模式下，直接把 detail 用弹窗给你看，方便快速定位
    if (import.meta.env.DEV && data.detail) {
      window.alert('热度接口后端报错详情：\n' + data.detail)
    }

  // 请求发出但收不到响应（服务挂了、网络问题）
  } else if (e.request) {
    error.value = '热度数据加载失败：服务器无响应（可能是网络或服务未启动）'

  // 其它前端错误
  } else {
    error.value = '热度数据加载失败：' + (e.message || '未知错误')
  }
    }finally{
      loading.value = false
    }
  }

  function showMore(){
    const old = visible.value
    visible.value = Math.min(total.value || old + pageSize.value, old + pageSize.value)
    if (rows.value.length < visible.value && rows.value.length < (total.value||0)){
      fetchRank({ offset: rows.value.length, limit: pageSize.value })
    }
  }

 async function onFiltersChanged () {
  // 重置分页
  visible.value = pageSize.value
  rows.value = []
  total.value = 0

  // 按当前条件，从第 0 条开始取 pageSize 条
  await fetchRank({ offset: 0, limit: pageSize.value })
}

  // function startAutoRefresh(){
  //   stopAutoRefresh()
  //   timer = setInterval(()=> {
  //     fetchRank({ offset:0, limit: Math.max(visible.value, pageSize.value) })
  //   }, 900000) // 15分钟
  // }
  // function stopAutoRefresh(){ if (timer){ clearInterval(timer); timer=null } }

  onMounted(async ()=>{
    await loadSectors()
    await fetchRank({ offset:0, limit:pageSize.value })
    //startAutoRefresh()
  })
 // onUnmounted(()=> stopAutoRefresh())
  onUnmounted(()=> {})
  const shown = computed(()=> rows.value.slice(0, visible.value))
  const hasMore = computed(()=> (total.value || 0) > visible.value)

  return {
    scope,
    newSectors, selectedSector, hasPosition,
    rows, shown, total, visible, pageSize, loading, error, hasMore,
    fetchRank, showMore, onFiltersChanged,
    sectorChip, stabilityTip
  }
}
