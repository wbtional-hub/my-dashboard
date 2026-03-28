// client/src/components/BacktestPanel.logic.js
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import axios from 'axios'

// ✅ 本地共享（兜底渲染；后端返回后会覆盖）
//import META_DEFAULT from '@shared/factorsMeta.json'
//import DEFAULTS from '@shared/factorsDefault.json'
 import META_DEFAULT from '../config/factorsMeta.json'
 import DEFAULTS from '../config/factorsDefault.json'

/* ---------------- 工具 ---------------- */
function defaultValueOf(key, meta) {
  if (Object.prototype.hasOwnProperty.call(DEFAULTS, key)) return DEFAULTS[key]
  const m = meta?.[key] || {}
  return ('min' in m || 'max' in m || 'step' in m) ? 0 : false
}
function buildDefaultFromMeta(meta) {
  const obj = {}
  for (const k of Object.keys(meta || {})) obj[k] = defaultValueOf(k, meta)
  return obj
}
// 深度克隆
function dclone(v){ return JSON.parse(JSON.stringify(v ?? {})) }
// 深度合并（用默认值补齐用户 rule；支持一级嵌套如 factorWeights/stockGuard）
function deepMerge(base = {}, patch = {}) {
  const out = dclone(base)
  for (const k of Object.keys(patch || {})) {
    const bv = base?.[k], pv = patch[k]
    if (
      pv && typeof pv === 'object' && !Array.isArray(pv) &&
      bv && typeof bv === 'object' && !Array.isArray(bv)
    ) {
      out[k] = deepMerge(bv, pv)
    } else {
      out[k] = pv
    }
  }
  return out
}

/* ---------------- 逻辑主函数 ---------------- */
export function useBacktestPanel (props) {
  // ------- 通用 UI -------
  const analysisNotes = ref([])

  // 统一轻量通知（有全局 toast 则用，没有就用 alert）
  function notify(type, msg) {
    const text = `[${type}] ${msg}`
    try {
      if (window.$toast) {
        const fn = window.$toast[type] || window.$toast
        fn(text)
      } else {
        alert(text)
      }
    } catch {
      alert(text)
    }
  }
  const fmtTime = (t) => t ? String(t).replace('T',' ').replace('Z','') : ''

  // ------- 过滤 & scope -------
  const sectors = ref([])
  const scope = ref('GLOBAL')

  // ------- 服务器默认参数缓存 -------
  const SERVER_DEFAULTS = ref({})

  // ------- 预设 -------
  const presets = ref([])
  const selectedPresetId = ref('')  // 兼容旧用法（下拉）
  const newPresetName = ref('')
  const newPresetDefault = ref(false)

  // ------- 因子元数据 + 表单 -------
  const META = ref(META_DEFAULT)  // 先用本地 META
  // ⭐ 强制重建 FactorForm 的 key（用于切换预设后完整刷新子组件）
  const factorFormKey = ref(1)

  const form = ref({
    sector: props.defaultSector || '',
    hasPosition: props.hasPosition || false,
    qty: 100,
    fee: { bps: 2.0, tax_bps: 10.0 },
    slip_bps: 2.0,
    rule: {},                     // 由 loadMeta / loadDefault 回填
    benchmarkMode: 'auto'
  })

  // 用当前规则整体替换 + 强制刷新 FactorForm
  function replaceRule(nextRule, toastMsg){
    const merged = deepMerge(SERVER_DEFAULTS.value, dclone(nextRule || {}))
    form.value.rule = merged
    factorFormKey.value++     // 强制 FactorForm 重挂载
    if (toastMsg) notify('success', toastMsg)
  }

  // ------- 加载元数据 + 服务器默认 -------
  async function loadMeta () {
    try {
      const { data } = await axios.get('/api/factors/meta')
      // 1) meta
      META.value = (data?.meta && Object.keys(data.meta).length) ? data.meta : META_DEFAULT
      // 2) defaults（服务端 DEFAULT_PARAMS）
      if (data?.defaultParams && Object.keys(data.defaultParams).length) {
        SERVER_DEFAULTS.value = dclone(data.defaultParams)
      } else if (Object.keys(DEFAULTS).length) {
        SERVER_DEFAULTS.value = dclone(DEFAULTS)
      } else {
        SERVER_DEFAULTS.value = {}
      }
      // 3) rule 若为空，用服务端默认；若已有值，用默认补齐缺项
      if (!form.value.rule || !Object.keys(form.value.rule).length) {
        const seed = Object.keys(SERVER_DEFAULTS.value).length
          ? dclone(SERVER_DEFAULTS.value)
          : buildDefaultFromMeta(META.value)
        replaceRule(seed)
      } else {
        replaceRule(deepMerge(SERVER_DEFAULTS.value, form.value.rule))
      }
    } catch (e) {
      console.warn('[factors/meta] 加载失败，使用本地兜底', e)
      META.value = META_DEFAULT
      SERVER_DEFAULTS.value = Object.keys(DEFAULTS).length ? dclone(DEFAULTS) : {}
      if (!form.value.rule || !Object.keys(form.value.rule).length) {
        const seed = Object.keys(SERVER_DEFAULTS.value).length
          ? dclone(SERVER_DEFAULTS.value)
          : buildDefaultFromMeta(META.value)
        replaceRule(seed, '元数据加载失败，已用本地兜底')
      } else {
        replaceRule(deepMerge(SERVER_DEFAULTS.value, form.value.rule), '元数据加载失败，已用本地兜底')
      }
    }
  }

  // 按 scope 读取默认（数据库中该 scope 的 is_default=1），若无则退到服务端 DEFAULTS，再退到 META 兜底
  async function loadDefault(){
    try{
      const { data } = await axios.get('/api/factors/default', { params:{ scope: scope.value } })
      if (data?.params && Object.keys(data.params).length) {
        replaceRule(data.params, `已载入默认策略（scope=${scope.value}）`)
      } else if (Object.keys(SERVER_DEFAULTS.value).length) {
        replaceRule(SERVER_DEFAULTS.value, '已载入兜底默认')
      } else {
        replaceRule(buildDefaultFromMeta(META.value), '已载入META默认')
      }
      await fetchPresets()
    }catch(e){
      replaceRule(
        Object.keys(SERVER_DEFAULTS.value).length ? SERVER_DEFAULTS.value : buildDefaultFromMeta(META.value),
        '默认策略读取失败，已使用兜底参数'
      )
      await fetchPresets().catch(()=>{})
    }
  }

  // ------- 运行状态 -------
  const starting = ref(false)
  const running  = ref(false)
  const done     = ref(false)
  const jobId    = ref('')

  const progress     = ref({ done:0, total:0, elapsedMs:0 })
  const summary      = ref(null)
  const loss         = ref(null)
  const sectorRows   = ref([])
  const recentTrades = ref([])
  const pairs        = ref([])
  const byCode       = ref([])

  const factorAdvice = ref([])
  const usedParams   = ref(null)

  const debug = ref({ status: '待机', error: '', last: '' })

  // ------- 计算字段 / 工具 -------
  const pctStr = computed(() =>
    progress.value.total
      ? (100 * progress.value.done / progress.value.total).toFixed(1) + '%'
      : '0%'
  )
  const fmt = (v, n=2) => {
    if (v == null) return '—'
    const num = +v
    if (Number.isNaN(num)) return '—'
    if (!Number.isFinite(num)) return num > 0 ? '∞' : (num < 0 ? '-∞' : '—')
    return num.toFixed(n)
  }
  const fmtPct = v => (v==null || Number.isNaN(+v)) ? '—' : (+v).toFixed(2) + '%'
  const numCls = v => (v>0 ? 'up' : (v<0 ? 'dn' : ''))

  const byCodeRows = computed(() => Array.isArray(byCode.value) ? byCode.value : [])

  // ------- 预设 API -------
  async function fetchPresets(){
    try{
      const { data } = await axios.get('/api/factors', { params:{ scope: scope.value } })
      presets.value = Array.isArray(data?.items) ? data.items : []
    }catch(e){
      presets.value = []
      notify('error', '预设列表加载失败')
    }
  }

  // 兼容：如果不传 id，则用 selectedPresetId
  function applyPresetById(idOpt){
    const id = idOpt ?? selectedPresetId.value
    if (!id) return notify('error', '请选择一个预设')
    const p = presets.value.find(x => String(x.id) === String(id))
    if (p?.params_json) {
      replaceRule(p.params_json, `已应用预设「${p.name}」`)
    } else {
      notify('error', '该预设参数为空或未找到')
    }
  }

  // 覆盖保存：把“当前表单参数”写回这个预设
  async function overwritePresetById(id){
    const p = presets.value.find(x => String(x.id) === String(id))
    if (!p) return notify('error', '预设不存在')
    if (!confirm(`用当前因子参数覆盖预设「${p.name}」？`)) return
    try {
      await axios.put(`/api/factors/${id}`, { params: form.value.rule })
      await fetchPresets()
      notify('success', `已覆盖预设「${p.name}」`)
    } catch (e) {
      notify('error', e?.response?.data?.error || '覆盖失败')
    }
  }

  // 设为默认
  async function setDefault(){
    const id = selectedPresetId.value
    if (!id) return notify('error', '请选择一个预设')
    await setDefaultPreset(id)
  }
  async function setDefaultPreset(id){
    try{
      await axios.post(`/api/factors/${id}/default`)
      await fetchPresets()
      await loadDefault()
      notify('success', '已设为默认')
    }catch(e){
      notify('error', e?.response?.data?.error || '设为默认失败')
    }
  }

  // 删除预设
  async function removePreset(){
    const id = selectedPresetId.value
    if (!id) return notify('error', '请选择一个预设')
    await removePresetById(id)
  }
  async function removePresetById(id){
    const p = presets.value.find(x => String(x.id) === String(id))
    if (!p) return notify('error','预设不存在')
    if (!confirm(`确定删除预设「${p.name}」？`)) return
    try{
      await axios.delete(`/api/factors/${id}`)
      selectedPresetId.value = ''
      await fetchPresets()
      notify('success', `已删除「${p.name}」`)
    }catch(e){
      notify('error', e?.response?.data?.error || '删除失败')
    }
  }
function selectPreset(p) {
  if (!p) return;
  selectedPresetId.value = p.id;
  // 载入该预设（用服务器默认补齐缺项，避免老预设丢字段）
  form.value.rule = deepMerge(SERVER_DEFAULTS.value, dclone(p.params_json || {}));
  window.$toast?.info?.(`已载入预设：${p.name}`);
}

async function overwriteSelected(idMaybe){
  const id = idMaybe || selectedPresetId.value;
  if (!id) return window.$toast?.warning?.('请先点击一个预设名称');
  try{
    await axios.put(`/api/factors/${id}`, { params: form.value.rule });
    await fetchPresets();
    window.$toast?.success?.('已覆盖该预设');
  }catch(e){
    console.error('[overwriteSelected]', e);
    window.$toast?.error?.('覆盖失败');
  }
}

async function setDefaultSelected(idMaybe){
  const id = idMaybe || selectedPresetId.value;
  if (!id) return window.$toast?.warning?.('请先选择一个预设');
  try{
    await axios.post(`/api/factors/${id}/default`);
    await fetchPresets();
    // 设为默认后，可选择是否把“当前表单”也替换为默认；这里顺手刷新一次默认并更新表单
    await loadDefault().catch(()=>{});
    window.$toast?.success?.('已设为默认（当前 scope）');
  }catch(e){
    console.error('[setDefaultSelected]', e);
    window.$toast?.error?.('设为默认失败');
  }
}

async function removePresetSelected(idMaybe){
  const id = idMaybe || selectedPresetId.value;
  if (!id) return window.$toast?.warning?.('请先选择一个预设');
  if (!confirm('删除该预设？')) return;
  try{
    await axios.delete(`/api/factors/${id}`);
    selectedPresetId.value = '';
    await fetchPresets();
    window.$toast?.success?.('已删除');
  }catch(e){
    console.error('[removePresetSelected]', e);
    window.$toast?.error?.('删除失败');
  }
}

  // 保存为新预设
  async function savePreset(){
    const name = newPresetName.value.trim()
    if (!name) return notify('error', '请输入预设名称')
    const body = {
      name,
      scope: scope.value,
      is_default: !!newPresetDefault.value,
      params: form.value.rule
    }
    try{
      await axios.post('/api/factors', body)
      newPresetName.value = ''
      newPresetDefault.value = false
      await fetchPresets()
      notify('success', '已保存为新预设')
    }catch(e){
      notify('error', e?.response?.data?.error || '保存失败')
    }
  }

  // ------- 网络 & 运行 -------
  let es = null
  let pollTimer = null

  async function loadSectors () {
    try {
      const { data } = await axios.get('/api/sectors')
      sectors.value = Array.isArray(data) ? data.map(i => (typeof i === 'string' ? { name: i } : i)) : []
    } catch (e) {
      sectors.value = []
      notify('error', '板块列表加载失败')
    }
  }

  async function ping () {
    debug.value = { status: '测试 /api/heat/backtest/ping …', error: '', last: '' }
    try {
      const { data } = await axios.get('/api/heat/backtest/ping')
      debug.value = { status: '后端 OK', error: '', last: JSON.stringify(data) }
      notify('success', '后端连通正常')
    } catch (e) {
      const msg = e?.response?.status
        ? `HTTP ${e.response.status}: ${e.response.statusText}`
        : (e.message || String(e))
      debug.value = { status: '后端不可达', error: msg, last: '' }
      notify('error', '后端路由不可访问：' + msg + '\n请检查 server/index.js 是否挂了 /api/heat/backtest')
    }
  }

  async function start () {
    if (starting.value || running.value) return
    starting.value = true

    debug.value = { status: '准备启动…', error: '', last: '' }
    running.value = true
    done.value    = false

    // 清空旧数据
    summary.value      = null
    loss.value         = null
    sectorRows.value   = []
    recentTrades.value = []
    pairs.value        = []
    byCode.value       = []
    progress.value     = { done:0, total:0, elapsedMs:0 }
    factorAdvice.value = []
    usedParams.value   = null
    analysisNotes.value = []   // 复位思考卡片

    try {
      const payload = {
        sector:         form.value.sector,
        hasPosition:    form.value.hasPosition,
        qty:            form.value.qty,
        fee_bps:        form.value.fee.bps,
        tax_bps:        form.value.fee.tax_bps,
        slip_bps:       form.value.slip_bps,
        rule:           form.value.rule,
        benchmark_mode: form.value.benchmarkMode,
        scope:          scope.value
      }
      debug.value.status = 'POST /api/heat/backtest/start …'
      const res = await axios.post('/api/heat/backtest/start', payload)
      if (!res?.data?.jobId) throw new Error('启动成功但未返回 jobId')
      jobId.value = res.data.jobId

      // 启动即刻快照一次（有些情况下后端会直接完成）
      try {
        const snap = await axios.get('/api/heat/backtest/poll', { params:{ jobId: jobId.value } })
        const s = snap?.data
        if (s?.progress?.total === 0) {
          running.value  = false
          done.value     = true
          summary.value  = s.summary || null
          loss.value     = s.loss || null
          progress.value = s.progress || { done:0,total:0,elapsedMs:0 }
          factorAdvice.value = s.factorAdvice || []
          usedParams.value   = s.usedParams || null
          analysisNotes.value = Array.isArray(s?.analysisNotes) ? s.analysisNotes : []
          debug.value.status = '完成'
          debug.value.last   = 'progress 0/0'
          notify('warning', '本次回测没有可用标的：请取消“只看持仓”或更换板块/确认当日有数据')
          return
        }
      } catch (_) {}

      debug.value = { status: `已启动，jobId=${jobId.value}`, error:'', last: '' }
      notify('success', '回测已启动')
      openStream()
    } catch (e) {
      running.value = false
      debug.value.error  = e?.response?.data?.error || e.message || String(e)
      debug.value.status = '启动失败'
      notify('error', '回测启动失败：' + debug.value.error)
      console.error('[BT start error]', e)
    } finally {
      starting.value = false
    }
  }

  function getApiBase () {
    const { protocol, hostname } = window.location
    return `${protocol}//${hostname}:3006`
  }

  function startPolling (API_BASE) {
    if (pollTimer) clearInterval(pollTimer)
    debug.value.status = '改用轮询中…'
    pollTimer = setInterval(async () => {
      try {
        const { data } = await axios.get(`${API_BASE}/api/heat/backtest/poll`, { params:{ jobId: jobId.value } })
        if (data?.progress) { progress.value = data.progress; debug.value.last = `progress ${data.progress.done}/${data.progress.total}` }
        if (data?.summary)   summary.value  = data.summary
        if (data?.loss)      loss.value     = data.loss
        if (Array.isArray(data?.sectors))   sectorRows.value = data.sectors
        if (Array.isArray(data?.trades))    recentTrades.value = data.trades
        if (Array.isArray(data?.pairs))     pairs.value = data.pairs
        if (Array.isArray(data?.by_code))   byCode.value = data.by_code
        if (Array.isArray(data?.factorAdvice)) factorAdvice.value = data.factorAdvice
        if (data?.usedParams) usedParams.value = data.usedParams
        if (Array.isArray(data?.analysisNotes)) analysisNotes.value = data.analysisNotes
        if (data?.done) {
          clearInterval(pollTimer); pollTimer = null
          running.value = false; done.value = true
          debug.value.status = '完成（轮询）'
          notify('success', '回测完成（轮询）')
        }
      } catch (e) { console.error('[BT poll error]', e) }
    }, 1200)
  }

  function openStream () {
    debug.value.status = 'SSE 连接中…'
    if (es) { try { es.close() } catch (_) {} ; es = null }

    const API_BASE = getApiBase()
    const url = `${API_BASE}/api/heat/backtest/stream?jobId=${encodeURIComponent(jobId.value)}`

    try { es = new EventSource(url) } catch (e) { return startPolling(API_BASE) }

    es.onopen = () => { debug.value.status = 'SSE 已连接' }
    es.onerror = (_ev) => {
      debug.value.error  = 'SSE 出错，已降级轮询'
      debug.value.status = 'SSE 出错'
      try { es && es.close() } catch (_) {}
      es = null
      startPolling(API_BASE)
    }

    es.addEventListener('progress', ev => {
      const p = JSON.parse(ev.data)
      progress.value = p
      debug.value.last = `progress ${p.done}/${p.total}`
    })
    es.addEventListener('summary', ev => { summary.value = JSON.parse(ev.data) })
    es.addEventListener('sector',  ev => {
      const r = JSON.parse(ev.data)
      const i = sectorRows.value.findIndex(x => x.name === r.name)
      if (i >= 0) sectorRows.value[i] = r
      else sectorRows.value.push(r)
    })
    es.addEventListener('trade', ev => {
      const t = JSON.parse(ev.data)
      recentTrades.value.unshift(t)
      if (recentTrades.value.length > 10) recentTrades.value.pop()
    })
    es.addEventListener('pair', ev => {
      const k = JSON.parse(ev.data)
      pairs.value.push(k)
      if (pairs.value.length > 1000) pairs.value.shift()
    })
    es.addEventListener('by_code', ev => {
      const arr = JSON.parse(ev.data)
      if (Array.isArray(arr)) byCode.value = arr
    })
    es.addEventListener('loss', ev => { loss.value = JSON.parse(ev.data) })

    es.addEventListener('factorAdvice', ev => { factorAdvice.value = JSON.parse(ev.data) })
    es.addEventListener('usedParams',    ev => { usedParams.value   = JSON.parse(ev.data) })
    es.addEventListener('analysisNotes', ev => { analysisNotes.value = JSON.parse(ev.data) || [] })

    es.addEventListener('done', _ => {
      running.value = false
      done.value = true
      debug.value.status = '完成'
      notify('success', '回测完成')

      if (es) { try { es.close() } catch (_) {} ; es = null }
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
    })
  }

  async function stop () {
    try { await axios.post('/api/heat/backtest/stop', { jobId: jobId.value }) } catch (_) {}
    running.value = false
    if (es) { try { es.close() } catch (_) {} ; es = null }
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
    debug.value.status = '已停止'
    notify('warning', '回测已停止')
  }

  async function downloadCsv () {
    if (!jobId.value) return notify('error', '暂无可导出的任务')
    try{
      const { data } = await axios.get('/api/heat/backtest/csv', {
        params: { jobId: jobId.value },
        responseType: 'blob'
      })
      const url = URL.createObjectURL(new Blob([data], { type:'text/csv;charset=utf-8;' }))
      const a = document.createElement('a')
      a.href = url
      a.download = `backtest_${jobId.value}.csv`
      a.click()
      URL.revokeObjectURL(url)
      notify('success', 'CSV 导出成功')
    }catch(e){
      notify('error', 'CSV 导出失败')
    }
  }

  // 一键应用建议
  function applySingleAdvice(a){
    if (!a || !a.key) return
    const k = a.key
    const m = a.change?.toString() || ''
    const match = m.match(/([-+.\d]+)\s*→\s*([-+.\dA-Za-z]+)/)
    const next = match ? match[2] : null
    if (next == null) return
    const v = isFinite(+next) ? +next : (next==='ON' ? true : (next==='OFF' ? false : next))
    // 支持 factorWeights/stockGuard 子键（a.key 可能是 "stockGuard.gapUpMaxPct"）
    if (k.includes('.')) {
      const [p, c] = k.split('.')
      if (!form.value.rule[p] || typeof form.value.rule[p] !== 'object') form.value.rule[p] = {}
      form.value.rule[p][c] = v
    } else {
      form.value.rule[k] = v
    }
  }
  function applyAllAdvice(){
    for (const a of (factorAdvice.value || [])) applySingleAdvice(a)
    notify('success', '已应用全部因子建议到当前表单')
  }

  // ------- 生命周期 -------
  onMounted(async () => {
    await loadSectors().catch(()=>{})
    await loadMeta().catch(()=>{})
    await loadDefault().catch(()=>{}) // scope 默认（可被后端合并 DEFAULT_PARAMS）
  })

  onBeforeUnmount(() => {
    if (es) { try { es.close() } catch (_) {} ; es = null }
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
  })

  // ⭐ scope 变更时自动刷新默认与预设
  watch(scope, async () => {
    selectedPresetId.value = ''
    await loadDefault().catch(()=>{})
    await fetchPresets().catch(()=>{})
  })

  return {
    // 表单
    sectors, form, META, SERVER_DEFAULTS,

    // 运行
    starting, running, done,
    progress, summary, loss, sectorRows, recentTrades,
    debug, pairs, byCodeRows,

    // 工具
    pctStr, fmt, fmtPct, numCls, fmtTime,

    // 操作
    ping, start, stop, downloadCsv,

    // 预设 & 建议
    scope, presets, selectedPresetId, newPresetName, newPresetDefault,
    loadDefault, applyPresetById, savePreset, removePreset, setDefault,
    selectPreset,                 
  overwriteSelected,            
  setDefaultSelected,           
  removePresetSelected,          
    // 新增扩展 API（在你新的表格按钮里会用到）
    overwritePresetById, removePresetById, setDefaultPreset,

    factorAdvice, applySingleAdvice, applyAllAdvice,

    // 思考卡片
    analysisNotes,

    // 强制刷新 FactorForm
    factorFormKey
  }
}
