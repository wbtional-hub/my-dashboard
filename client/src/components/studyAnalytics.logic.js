// client/src/studyAnalytics.logic.js
import { ref, reactive, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'

import axios from 'axios'
import { ensureAccess } from '@/utils/gateCenter'

import * as echarts from 'echarts'

const rankScopeOptions = [
  { label: '班级', value: '班级排名' },
  { label: '年段', value: '年段排名' },
  { label: '全校', value: '全校排名' },
  { label: '全市', value: '全市排名' }
];

const rankScopeSel = ref('班级排名');
const rankTrendRaw = ref([]);   // 原始数组：后端返回
const rankTrendRefs = new Map(); // subject_id -> DOM
function collectRankTrendRef(subjectId, el) {
  if (!el) {
    rankTrendRefs.delete(subjectId);
  } else {
    rankTrendRefs.set(subjectId, el);
  }
}
const rankTrendSubjects = computed(() => {
  const arr = Array.isArray(rankTrendRaw.value) ? rankTrendRaw.value : [];
  // 只保留有 points 的
  return arr.filter(s => Array.isArray(s.points) && s.points.length);
});

/* ============ 本地调试用户（可用 .env 或 localStorage 覆盖） ============ */
const DEV_UID =
  Number(import.meta?.env?.VITE_STUDY_DEV_USER_ID ?? localStorage.getItem('study:devUid') ?? '') || 1

/* ============ Axios 基础实例（仅基础配置；拦截器在 useStudy 内挂） ============ */
const ax = axios.create({ withCredentials: true })

/* ============ ECharts 懒加载 ============ */
let _echarts = null
async function getEcharts() {
  if (_echarts) return _echarts
  try {
    const mod = await import('echarts')
    _echarts = mod?.default ?? mod
    return _echarts
  } catch {
    return null
  }
}

/* ============ 登录检测（学习模块） ============ */
export async function ensureStudyLogin () {
  try {
    const { data } = await ax.get('/api/study/auth/status')
    if (data?.authorized) return true
  } catch {}
  return ensureAccess('study')
}
const isUnauthorized = (data) => data && typeof data === 'object' && data.authorized === false

/* ============ API ============ */
async function apiGetDicts(){ const {data} = await ax.get('/api/study/dicts'); return data }
async function apiGetTargetCatalog(){ const { data } = await ax.get('/api/study/target-catalog'); return data }


async function apiGetExams(params){ const {data} = await ax.get('/api/study/exams',{params}); return data }
// 支持传入 { signal }，用于快速切换时取消上一个请求
async function apiGetExamDetail(id, cfg = {}) {
  const { data } = await ax.get(`/api/study/exams/${id}`, cfg)
  return data
}


async function apiListAssumps(){ const {data} = await ax.get('/api/study/improve-assumptions'); return data }
// 保存提分因子：前端去重 + 边界校验后再提交
async function apiSaveAssump(payload){
  // 允许单条或数组；统一转数组处理
  const list = Array.isArray(payload) ? payload : [payload]
  const seen = new Set()
  const sanitized = []
  for (const x of list) {
    const subject_id = Number(x.subject_id || 0)
    const factor_key = String(x.factor_key || 'default')
    const key = `${subject_id}::${factor_key}`
    if (seen.has(key)) continue
    seen.add(key)

    // 合理边界：elasticity ∈ [0,3]；weight ∈ [0,10]；ceiling ∈ [0, full]
    const full = Number(x.full_score ?? 100)
    const ceiling = Math.max(0, Math.min(full, Number(x.ceiling ?? full)))
    const elasticity = Math.max(0, Math.min(3, Number(x.elasticity ?? 1)))
    const weight = Math.max(0, Math.min(10, Number(x.weight ?? 1)))

    sanitized.push({ ...x, subject_id, factor_key, ceiling, elasticity, weight })
  }
  const { data } = await ax.post('/api/study/improve-assumptions', { list: sanitized, __uid: DEV_UID })
  return data
}
async function apiDeleteAssump(id){ const {data} = await ax.delete(`/api/study/improve-assumptions/${id}`); return data }

async function apiGetTargets(){ const {data} = await ax.get('/api/study/targets'); return data }
async function apiGetTarget(id){ const {data} = await ax.get(`/api/study/targets/${id}`); return data }

// 生成方案预览：优先走后端，失败则使用本地兜底算法
// 生成方案预览（仅走后端；未完成就提示）
async function apiPreviewProjection(payload){
  try {
    const { data } = await ax.post('/api/study/projection/preview', { ...payload, __uid: DEV_UID })
    return data
  } catch (e) {
    const msg = e?.response?.data?.error || e?.message || '生成方案失败'
    throw new Error(`${msg}\n建议：在目标中填写“目标总分/单科线”，或先导入该校该专业的历年分数线后再试。`)
  }
}




/** 关键：把 __uid 放进 body，绕过“代理吞 query/header”的情况 */
async function apiSaveExam(payload){ const {data} = await ax.post('/api/study/exams', { ...payload, __uid: DEV_UID }); return data }
async function apiDeleteExam(id){ const {data} = await ax.delete(`/api/study/exams/${id}`); return data }


// 已编辑/加载过的细项缓存：{ [subject_id]: Array<item> }


/* ============ 页面逻辑 ============ */
export default function useStudy(){
  
  const itemsCache = reactive({});  // key: String(subject_id) -> [{item_group,item_name,full_score,score,tags}]
  const inflight = reactive({ detail: false })
// === 多科小环（一次性渲染所有科目） ===
const subjectDomMap = reactive(new Map())   // sid -> DOM
const subjectChartMap = new Map()           // sid -> echarts 实例
// —— 学科排序（优先）——
const SUBJECT_ORDER = ['语文','数学','英语','物理','化学','生物','历史','政治','地理']
// —— 学科配色（低饱和、舒适） —— //
const SUBJECT_COLORS = {
  '语文': '#6366F1',  // indigo
  '数学': '#22C55E',  // green
  '英语': '#0EA5E9',  // sky
  '物理': '#A855F7',  // purple
  '化学': '#F59E0B',  // amber
  '生物': '#10B981',  // emerald
  '历史': '#EC4899',  // pink
  '政治': '#F97316',  // orange
  '地理': '#3B82F6',  // blue
}
// 放在 useStudy() 内部的工具函数区
function fix1(n) {
  const x = Number(n)
  return Number.isFinite(x) ? +x.toFixed(1) : 0
}
const GAP_COLOR = '#E5E7EB' // 差距的统一浅灰
function switchSection(key){
    ui.section = key
    const map = {
      overview:'#sec-overview', global:'#sec-global', ranks:'#sec-ranks',
     heatmap:'#sec-heat', compare:'#sec-compare', insights:'#sec-insights'
    }
    const el = document.querySelector(map[key]); if (el) el.scrollIntoView({ behavior:'smooth', block:'start' })
  }
// 是否在后端失败时启用本地兜底生成方案
const USE_LOCAL_PREVIEW_FALLBACK = true
// 统一的登录提醒（顺手触发 lockForAuth）
// 统一弹窗 + 拉起登录；返回是否成功登录
// 统一弹窗 + 拉起登录；返回是否成功登录
async function mustLoginTip(why = '') {
  // 轻提示
  try { alert('登录已过期，请重新登录后再操作'); } catch {}
  const ok = await lockForAuth(why);   // 内部会 rehydrateAfterLogin 并把 locked=false
  return ok === true;
}

// 通用执行器：若掉线 → 登录 → 登录成功后继续执行 cb
async function runOrLogin(cb, reason) {
  try {
    if (locked.value) {
      console.log('[UI] locked; requesting login:', reason);
      const ok = await mustLoginTip(reason);
      if (!ok) return;  // 用户取消或登录失败
    }
    await nextTick();
    await cb();
  } catch (e) {
    console.error('[runOrLogin]', e);
    try { alert('操作失败：' + (e?.message || e)); } catch {}
  }
}
// 通用：执行 fn()，如遇“未授权被取消”则拉起登录并重试一次
async function withAuthRetry(fn, reason = '') {
  try {
    return await fn()
  } catch (e) {
    const msg = String(e?.message || e)
    const canceled = (axios.isCancel?.(e) && msg.includes('unauthorized')) || msg === 'unauthorized'
    const status401 = e?.response?.status === 401
    if (canceled || status401) {
      const ok = await lockForAuth('retry:' + reason)
      if (ok) return await fn()        // ✅ 登录成功后，自动重试一次原操作
    }
    throw e
  }
}

// 按钮事件：新增 / 全局分析
async function onClickStartNew() {
  await runOrLogin(() => startNew(), 'startNew');
}
function onClickGlobal() {
  ui.section = 'global'
}


// 切到“全局分析”（同上）
async function onClickGlobal() {
  if (locked.value) {
    const ok = await mustLoginTip('switch:global');
    if (!ok) return;
  }
  switchSection('global');
}



function colorOf(name) {
  if (SUBJECT_COLORS[name]) return SUBJECT_COLORS[name];
  // 兜底：柔和 HSL，避免撞色
  let h = 0; for (const c of String(name||'')) h = (h*31 + c.charCodeAt(0)) % 360;
  return `hsl(${h}, 55%, 55%)`;
}
// —— 学科排序（语/数/英 → 理科 → 文科 → 其他） —— //
const CORE = ['语文','数学','英语']
const SCI  = ['物理','化学','生物']
const ARTS = ['历史','政治','地理']
function subjectOrderIndex(name) {
  const iCore = CORE.indexOf(name); if (iCore >= 0) return iCore
  const iSci  = SCI.indexOf(name);  if (iSci  >= 0) return 3 + iSci
  const iArts = ARTS.indexOf(name); if (iArts >= 0) return 6 + iArts
  return 9  // 其它靠后
}

function collectSubjectRef(sid, el) {
  if (!el) { subjectDomMap.delete(Number(sid)); return }
  subjectDomMap.set(Number(sid), el)
}

async function renderSubjectSummaries() {
  const ec = await getEcharts(); if (!ec) return
  const rows = lastDetail.value?.subjects || []
  const byId = new Map(rows.map(r => [Number(r.subject_id), r]))

  // 为本场所有科目创建/更新小环
  for (const [sid, el] of subjectDomMap.entries()) {
    const row = byId.get(Number(sid))
    if (!el || !row) continue
    let chart = subjectChartMap.get(sid)
    if (chart && chart.getDom && chart.getDom() !== el) {
      try { chart.dispose() } catch {}
      chart = null
    }
    chart = chart || ec.getInstanceByDom(el) || ec.init(el)
    subjectChartMap.set(sid, chart)

    const score = Number(row.score || 0)
    const full  = Number(row.full_score || 0)
    const rate  = full > 0 ? +(score * 100 / full).toFixed(1) : 0

   const main = colorOf(String(row.subject_name||''))
chart.setOption({
  animation: false,
  hoverAnimation: false,
  series: [{
    type: 'pie',
    radius: ['58%', '80%'],
    startAngle: 90,
    avoidLabelOverlap: true,
    labelLine: { show: false },
    label: {
      show: true, position: 'center',
      formatter: `{b|${score}}/{c|${full}}\n{r|${rate}%}`,
      rich: {
        b: { fontSize: 20, fontWeight: 700, lineHeight: 22, color: '#111827' },
        c: { fontSize: 12, color: '#94A3B8' },
        r: { fontSize: 13, color: '#0EA5E9' }
      }
    },
    // 两段颜色：主色 + 浅灰
    data: [
      { value: score, name: '得分', itemStyle: { color: main, borderColor: '#fff', borderWidth: 2 } },
      { value: Math.max(0, full - score), name: '差距', itemStyle: { color: GAP_COLOR, borderColor: '#fff', borderWidth: 2 } }
    ]
  }],
  legend: { show: false },
  tooltip: {}
}, true)

    chart.resize?.()
  }

  // 释放已不需要的实例
  for (const [sid, chart] of subjectChartMap.entries()) {
    if (!subjectDomMap.has(sid)) {
      try { chart.dispose() } catch {}
      subjectChartMap.delete(sid)
    }
  }
}
// ===== 成绩趋势（历史多场） =====
// === 每科趋势图：DOM 和实例管理 ===
const trendDomMap = reactive(new Map())   // sid -> DOM
const trendChartMap = new Map()           // sid -> echarts 实例
function collectTrendRef(sid, el) {
  if (!el) { trendDomMap.delete(Number(sid)); return }
  trendDomMap.set(Number(sid), el)
}

// 已有配色工具：colorOf(name)（若你还没加，参考我之前给的 SUBJECT_COLORS + colorOf）
function hexToRgba(hex, a = 1) {
  const s = String(hex).replace('#','');
  const to = (x)=>parseInt(x,16);
  if (s.length === 3) return `rgba(${to(s[0]+s[0])},${to(s[1]+s[1])},${to(s[2]+s[2])},${a})`;
  return `rgba(${to(s.slice(0,2))},${to(s.slice(2,4))},${to(s.slice(4,6))},${a})`;
}

// ===== 成绩趋势（历史多场；每科一张小折线）=====
// [替换] 成绩趋势（每科一张卡：折线 + 平均值虚线）
// ===== 成绩趋势（历史多场；每科一张小折线 + 点上显示“分数+排名”）=====
// ===== 成绩趋势（历史多场；每科一张小折线 + 点上显示“分数+排名”）=====
// ===== 成绩趋势（历史多场；每科一张卡：分数 + 排名）=====
async function renderSubjectTrends () {
  const ec = await getEcharts(); if (!ec) return

  // 按“语数英优先，其余拼音排序”的当前科目顺序
  const history = (lastDetail.value?.history || [])
  const currSubs = (lastDetail.value?.subjects || [])
    .slice()
    .sort((a, b) => {
      const ORDER = ['语文','数学','英语','物理','化学','生物','历史','政治','地理']
      const ia = ORDER.indexOf(String(a.subject_name || ''))
      const ib = ORDER.indexOf(String(b.subject_name || ''))
      const wa = ia < 0 ? 999 : ia
      const wb = ib < 0 ? 999 : ib
      if (wa !== wb) return wa - wb
      return String(a.subject_name||'').localeCompare(String(b.subject_name||''))
    })

  // 标签复用：分数清晰、排名半透明；悬停放大&变清晰
  const scoreRankFormatter = (p) => {
    const d = p?.data || {}
    if (d.value == null) return ''
    const vtxt = (d.value % 1 === 0 ? d.value : d.value.toFixed(1))
    return d.__rk
      ? `{v|${vtxt}}\n{rk|${d.__rk}${d.__pct ? ' ' + d.__pct : ''}}`
      : `{v|${vtxt}}`
  }

  // 无历史：占位
  if (!history.length) {
    for (const [, el] of trendDomMap) {
      if (!el) continue
      const c = ec.getInstanceByDom(el) || ec.init(el)
      c.clear()
      c.setOption({
        title:{ text:'暂无历史数据', left:'center', top:'middle',
          textStyle:{ color:'#94a3b8', fontSize:14 } }
      }, true)
    }
    return
  }

  // X 轴
  const xLabels = history.map(h => h.term_tag || h.exam_date || '')

  // 构建“单科排名查表”：允许缺 total（只显示“第 N 名”）
  const examRankBySid = new Map() // exam_id -> Map(subject_id -> {rk, total?, pct?})
  for (const ex of history) {
    const m = new Map()
    const ranks = Array.isArray(ex.ranks) ? ex.ranks : []
    for (const r of ranks) {
      if (!r?.subject_id) continue
      const rk  = Number(r.rank)
      const tot = Number(r.total)
      if (Number.isFinite(rk)) {
        const hasTot = Number.isFinite(tot) && tot > 0
        const pct = hasTot ? +((1 - (rk - 1) / tot) * 100).toFixed(1) : null
        m.set(Number(r.subject_id), { rk, total: hasTot ? tot : null, pct })
      }
    }
    if (m.size) examRankBySid.set(ex.exam_id, m)
  }

  // 为每个科目画一张小图
  for (const row of currSubs) {
    const sid  = Number(row.subject_id)
    const name = String(row.subject_name || '')
    const el   = trendDomMap.get(sid)
    if (!el) continue

    // DOM 变化释放旧实例
    let chart = trendChartMap.get(sid)
    if (chart && chart.getDom && chart.getDom() !== el) { try{ chart.dispose() }catch{}; chart=null }
    chart = chart || ec.getInstanceByDom(el) || ec.init(el)
    trendChartMap.set(sid, chart)

    // 构建数据点（带满分、达成率、名次信息）
    const data = history.map(ex => {
      const srow = (ex.subjects || []).find(x => Number(x.subject_id) === sid)
      if (!srow) return { value: null }
      const v    = Number(srow.score)
      const full = Number(srow.full_score) || 0
      if (!Number.isFinite(v)) return { value: null }

      let rkStr, pctStr
      const m = examRankBySid.get(ex.exam_id)
      if (m && m.has(sid)) {
        const { rk, total, pct } = m.get(sid)
        rkStr  = total ? `第 ${rk} / ${total}` : `第 ${rk} 名`
        pctStr = pct != null ? `(${pct}%)` : ''
      }
      return { value: +v.toFixed(1), __full: full, __rk: rkStr, __pct: pctStr }
    })

    // 统计：min/max/avg + 给每个点补“较上次”“是否最好/最低”“达成率”
    const vals = data.map(d => d.value).filter(v => v != null)
    const vmin = vals.length ? Math.min(...vals) : 0
    const vmax = vals.length ? Math.max(...vals) : 0
    const avg  = vals.length ? +(vals.reduce((s,x)=>s+x,0) / vals.length).toFixed(1) : null
    for (let i=0;i<data.length;i++){
      const d = data[i]
      if (d.value == null) continue
      // 上一个有效分
      let j=i-1, prev=null
      while (j>=0){ const pv = data[j]?.value; if (pv!=null){ prev=pv; break } j-- }
      d.__deltaPrev = (prev==null) ? null : +(d.value - prev).toFixed(1)
      d.__avg  = avg
      d.__rate = d.__full > 0 ? +((d.value*100)/d.__full).toFixed(1) : null
      d.__isBest  = (d.value === vmax)
      d.__isWorst = (d.value === vmin)
    }

    // y 轴范围
    let yMin = Math.max(0, Math.floor(vmin - vmin * 0.1))
    let yMax = Math.max(yMin + 1, Math.ceil(vmax + vmax * 0.1))

    // 颜色 & 面积
    const col  = colorOf(name)
    const area = new ec.graphic.LinearGradient(0, 0, 0, 1, [
      { offset: 0, color: hexToRgba(col, 0.18) },
      { offset: 1, color: hexToRgba(col, 0.02) },
    ])

    // 平均值
    const meanLine = (avg == null) ? undefined : {
      symbol: 'none',
      lineStyle: { type: 'dashed', color: '#9ca3af' },
      label: {
        show: true,
        color: '#64748b',
        backgroundColor: '#fff',
        borderColor: '#e5e7eb',
        borderWidth: 1,
        borderRadius: 4,
        padding: [1,4],
        formatter: () => `均 ${avg}`
      },
      data: [{ yAxis: avg }]
    }

    chart.setOption({
      animation: false,
      grid: { left: 56, right: 20, top: 26, bottom: 32 },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'line' },
        confine: true,
        appendToBody: true,
        borderWidth: 0,
        backgroundColor: 'rgba(255,255,255,0.98)',
        textStyle: { color: '#111827' },
        // 🚀 更详细的悬停卡片
        formatter: (ps) => {
          const p = Array.isArray(ps) ? ps[0] : ps
          const d = p?.data || {}
          const idx = p?.dataIndex ?? 0
          const t = xLabels[idx] || ''

          const rows = []
          rows.push(`<div style="font-weight:700;margin-bottom:6px;">${t}</div>`)
          rows.push(`<div>科目：<b>${name}</b></div>`)
          rows.push(`<div>分数：<b>${d.value ?? '-'}</b>${d.__full ? ` / ${d.__full}` : ''}${d.__rate!=null ? `（${d.__rate}%）` : ''}</div>`)
          if (d.__rk) rows.push(`<div>排名：${d.__rk}${d.__pct ? ' ' + d.__pct : ''}</div>`)
          if (d.__deltaPrev != null) {
            const sign = d.__deltaPrev >= 0 ? '▲ +' : '▼ '
            rows.push(`<div>较上次：${sign}${Math.abs(d.__deltaPrev)}</div>`)
          }
          if (d.__avg != null) {
            const diff = +(d.value - d.__avg).toFixed(1)
            rows.push(`<div>历史均值：${d.__avg}（${diff>=0 ? '高' : '低'} ${Math.abs(diff)}）</div>`)
          }
          if (d.__isBest)  rows.push(`<div>⚑ 历史最好</div>`)
          if (d.__isWorst) rows.push(`<div>⚐ 历史最低</div>`)
          return `<div style="min-width:220px;line-height:1.6;">${rows.join('')}</div>`
        }
      },
      xAxis: {
        type: 'category',
        data: xLabels,
        axisLabel: { color:'#64748b' },
        axisTick: { show: false },
        axisLine: { lineStyle:{ color:'#e5e7eb' } }
      },
      yAxis: {
        type: 'value',
        min: yMin,
        max: yMax,
        axisLabel: { color:'#475569', fontSize: 12 },
        splitLine: { show: true, lineStyle: { color: '#eef2f7' } }
      },
      series: [{
        name,
        type: 'line',
        smooth: true,
        connectNulls: true,
        symbol: 'circle',
        symbolSize: 7,
        lineStyle:  { width: 3, color: col },
        itemStyle:  { color: col, borderColor:'#fff', borderWidth: 2 },
        areaStyle:  { color: area },
        data,

        // 分数清晰 + 排名半透明（标签），悬停放大
        label: {
          show: true,
          position: 'top',
          distance: 8,
          align: 'center',
          verticalAlign: 'middle',
          backgroundColor: '#fff',
          borderColor: '#e5e7eb',
          borderWidth: 1,
          borderRadius: 8,
          padding: [6,10],
          shadowColor: 'rgba(0,0,0,0.06)',
          shadowBlur: 4,
          formatter: scoreRankFormatter,
          rich: {
            v:  { fontSize: 12, fontWeight: 700, color: '#111827', lineHeight: 18, align: 'center' },
            rk: { fontSize: 10, color: 'rgba(55,65,81,0.50)', lineHeight: 16, align: 'center' }
          }
        },
        labelLayout: { hideOverlap: true, moveOverlap: 'shiftY' },
        emphasis: {
          focus: 'series',
          scale: true,
          itemStyle: { shadowBlur: 6, shadowColor: 'rgba(0,0,0,0.18)' },
          label: {
            formatter: scoreRankFormatter,  // 悬停也保持同一 formatter
            backgroundColor: 'rgba(255,255,255,0.98)',
            borderColor: '#cbd5e1',
            borderWidth: 1,
            borderRadius: 8,
            padding: [6,10],
            rich: {
              v:  { fontSize: 14, fontWeight: 800, color: '#111827', lineHeight: 20, align: 'center' },
              rk: { fontSize: 12, color: 'rgba(55,65,81,0.95)', lineHeight: 18, align: 'center' }
            }
          }
        },

        markLine: meanLine
      }]
    }, true)

    chart.resize?.()
  }

  // 清理没 DOM 的实例
  for (const [sid, inst] of trendChartMap) {
    if (!trendDomMap.has(sid)) { try { inst.dispose() } catch {}; trendChartMap.delete(sid) }
  }
  try {
  await loadRankTrend('年段排名')
} catch (e) {
  console.warn('[rankTrend] auto load failed', e)
}
}






  // ===== 当前选中考试的完整详情（供对比/细项推荐/保存方案使用） =====
const lastDetail = ref({
  exam: null,
  subjects: [],
  ranks: [],
  others: [],
  history: []
})
const LD_subjects = computed(() => lastDetail.value?.subjects || [])

// 相同详情不必重绘的版本号（exam.id/updated_at）
const _detailVersion = ref('')
const saving = ref(false)
    // ===== 细项编辑器（内嵌在科目表格行下方） =====

const projSaving = ref(false)
const projRuns = ref([])
// ===== 提分参数（上限/弹性/权重） =====
const assumps = ref([])           // 列表
const assumpLoading = ref(false)
const assumpSaving = ref(false)

async function loadAssumps(){
  assumpLoading.value = true
  try { const rows = await apiListAssumps(); assumps.value = Array.isArray(rows) ? rows : [] }
  catch(e){ console.error('[assumps:list] err', e) }
  finally{ assumpLoading.value = false }
}
async function editExam(ex) {
  try {
    if (locked.value) {
      const ok = await lockForAuth()
      if (!ok) return
    }
    const id = Number(ex?.id || currentId.value)
    if (!id) return

    // 拉详情
    const data = await apiGetExamDetail(id)

    // 把详情喂给表单
    const e = data?.exam || {}
    form.id           = e.id
    form.term_tag     = e.term_tag || ''
    form.exam_type_id = e.exam_type_id || ''
    form.exam_date    = (e.exam_date || '').slice(0,10)
    form.note         = e.note || ''

    // 学科成绩
    form.subjects = (data?.subjects || []).map(r => ({
      subject_id:  r.subject_id,
      subject_name:r.subject_name || '',
      score:       Number(r.score) || 0,
      full_score:  Number(r.full_score) || 0
    }))

    // 排名
    form.rankings = (data?.ranks || []).map(r => ({
      scope_id:   r.scope_id,
      subject_id: r.subject_id || '',
      rank:       Number(r.rank) || 0,
      total:      r.subject_id ? null : (Number(r.total) || null)
    }))

    // 市联考其他学校
    form.others = (data?.others || []).map(o => ({
      school_id:  o.school_id,
      subject_id: o.subject_id,
      score:      Number(o.score) || 0,
      scope_id:   o.scope_id || '',
      rank:       o.rank != null ? Number(o.rank) : null
    }))

    // 选中高亮 + 进入编辑模式
    currentId.value = id
    editing.value   = true

    // 供“最近3场/细项推荐”用
    if (lastDetail) lastDetail.value = data

    // 移动端顺手收起抽屉
    try { if (isMobile.value) drawerOpen.value = false } catch {}

    await nextTick()
    await renderAll()
    setTimeout(() => window.dispatchEvent(new Event('resize')), 30)
  } catch (e) {
    console.error('[editExam] load detail failed', e)
    alert('加载考试详情失败')
  }
}

async function saveAssumpRow(row){
  // row 可以是已有项（带 id），也可以是新行（无 id）
  if (!row.subject_id && !row.subject_name) { alert('请选择科目'); return }
  assumpSaving.value = true
  try {
    const payload = {
      id: row.id || undefined,
      subject_id: row.subject_id || undefined,
      subject_name: row.subject_name || undefined,
      ceiling: row.ceiling === '' ? null : row.ceiling,
      elasticity: row.elasticity === '' ? 1 : row.elasticity,
      weight: row.weight === '' ? 1 : row.weight,
      note: row.note || null
    }
    const ret = await withAuthRetry(() => apiSaveAssump(payload), 'saveAssump')
    if (!row.id && ret?.id) row.id = ret.id
    // 保存成功后刷新一次（保持与服务端一致）
    await loadAssumps()
    // 若当前已有 projection，则为了直观，自动重算一次
    try { if (goalSel.goalId) await previewProjection() } catch {}
  } catch (e) {
    alert('保存失败：' + (e?.response?.data?.error || e?.message || 'server error'))
  } finally {
    assumpSaving.value = false
  }
}

async function deleteAssumpRow(row){
  if (!row?.id) { // 新行未保存，直接从前端移除
    const idx = assumps.value.indexOf(row); if (idx>=0) assumps.value.splice(idx,1)
    return
  }
  if (!confirm('确认删除该科目的提分参数？')) return
  try {
    await withAuthRetry(() => apiDeleteAssump(row.id), 'deleteAssump')
    await loadAssumps()
    try { if (goalSel.goalId) await previewProjection() } catch {}
  } catch (e) {
    alert('删除失败：' + (e?.response?.data?.error || e?.message || 'server error'))
  }
}

function addAssumpRow(){
  // 新行：默认空，让用户选科目；弹性/权重默认 1
  assumps.value = assumps.value || []
  assumps.value.unshift({ id:null, subject_id:'', subject_name:'', ceiling:'', elasticity:1, weight:1, note:'' })
}

async function saveCurrentProjection(){
  if (!projection.value || !goalSel.goalId) { alert('没有可保存的方案'); return }
  projSaving.value = true
  try {
    await apiSaveProjRun({
      goal_id: Number(goalSel.goalId),
      base_mode: goalSel.baseMode,
      strategy: goalSel.strategy,
      constraints: { max_per_subject: goalSel.maxPerSubject!=null && goalSel.maxPerSubject!=='' ? Number(goalSel.maxPerSubject) : null },
      baseline_exam_id: lastDetail.value?.exam?.id || null,
      result: projection.value
    })
    alert('已保存本次方案')
    try { projRuns.value = await apiListProjRuns(Number(goalSel.goalId), 5) } catch {}
  } catch (e) {
    alert('保存失败：' + (e?.response?.data?.error || e?.message || 'server error'))
  } finally {
    projSaving.value = false
  }
}

  const itemEditor = reactive({
    openKey: '',       // `${form.id}-${subject_id}` 打开谁
    loading: false,
    list: [],          // [{ item_group, item_name, full_score, score, tags }]
    sums: { full: 0, score: 0 },
    subjectRow: null,  // 当前编辑的科目行引用
    recoTop: [],   // 🔹用于承载“建议优先题型”
  });
  // ===== 目标院校（最小接入） =====
const targets = ref([])                             // 目标列表
const goalSel = reactive({
  goalId: '',                                       // 下拉选择的目标 id
  baseMode: 'recent3_weighted',                     // 或 'latest'
  strategy: 'roi_first',                            // 'balanced' | 'shortfall_first'
   windowN: 3,              // ✅ 默认使用最近3场
 normalizeMode: 'none',   // ✅ 默认不归一
  maxPerSubject: null                               // 可选上限
})
const projection = ref(null)                        // 预览结果对象
const projLoading = ref(false)
const projErr = ref('')
// —— 从 application_settings 读取的“学校/专业/总分线”目录 —— //
const catalog = reactive({ schools: [], majorsBySchool: {} })
const schoolSel = ref('')      // 选中的学校（按名称）
const majorSel  = ref('')      // 选中的专业（按名称）
const majorTotal = computed(() => {
  const list = catalog.majorsBySchool[schoolSel.value] || []
  const hit = list.find(x => x.major === majorSel.value)
  return hit ? Number(hit.total) : null
})

async function loadTargetCatalog(){
  let d; try { d = await apiGetTargetCatalog() } catch { d = null }
  catalog.schools = Array.isArray(d?.schools) ? d.schools : []
  catalog.majorsBySchool = (d && typeof d.majorsBySchool === 'object') ? d.majorsBySchool : {}
  // 默认：若后端有数据，自动选第一所学校与其第一个专业
  if (!schoolSel.value && catalog.schools.length) {
    schoolSel.value = String(catalog.schools[0].name || '')
  }
  if (schoolSel.value && !majorSel.value) {
    const list = catalog.majorsBySchool[schoolSel.value] || []
    if (list.length) majorSel.value = String(list[0].major || '')
  }
}


const projectionSummary = computed(() => {
  const p = projection.value
  if (!p) return ''
  const t = p?.target?.total
  const b = p?.baseline?.total
  const inc = p?.plan?.gain_total ?? (Number.isFinite(t) && Number.isFinite(b) ? (t - b) : null)
  const gap = p?.gap?.total ?? (Number.isFinite(t) && Number.isFinite(b) ? Math.max(0, t - b) : null)
  const light = String(p?.plan?.light ?? p?.light ?? '').toLowerCase()
  const lightLabel = light === 'green' ? '高' : light === 'yellow' ? '中' : light ? '低' : '-'
  const fmt = (x) => (x == null ? '-' : x)
  return `基线${fmt(b)} → 目标${fmt(t)}，差距${fmt(gap)}，预计提升${fmt(inc)}；可实现度：${lightLabel}`
})

const projectionRows = computed(() => {
  const p = projection.value || {}
  const baseMap   = p?.baseline?.by_subject || {}
  const targetMap = p?.target?.by_subject   || {}
  const addMap    = p?.plan?.delta_by_subject || {}
  const names = Array.from(new Set([
    ...Object.keys(baseMap),
    ...Object.keys(targetMap),
    ...Object.keys(addMap),
  ]))
  return names.map(name => {
    const base = Number(baseMap[name]   || 0)
    const targ = Number(targetMap[name] || base)
    const add  = Number(addMap[name]    || (targ - base))
    const gap  = Math.max(0, targ - base)
    return { name, base, target: targ, add, gap }
  })
})
// —— 数字美化：统一 1 位小数
const to1 = (x) => (x == null || isNaN(x)) ? '-' : (+x).toFixed(1)

// 统一 1 位小数
//const fix1 = (n) => (Number.isFinite(+n) ? +(+n).toFixed(1) : 0)
const fmt1 = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? (Math.round(n * 10) / 10).toFixed(1) : '0.0';
};
// KPI（projection 未就绪时返回 null）
const kpis = computed(() => {
  const p = projection.value
  if (!p) return null
  const gain = p?.plan?.gain_total ?? (
    Number.isFinite(p?.target?.total) && Number.isFinite(p?.baseline?.total)
      ? p.target.total - p.baseline.total
      : null
  )
  return {
    baseline: fmt1(p?.baseline?.total),
    target:   fmt1(p?.target?.total),
    gap:      fmt1(p?.gap?.total),
    gain:     fmt1(p?.plan?.gain_total),
    light:    String(p?.plan?.light || p?.light || 'red')
  }
})

// 表格友好的行（补齐满分 & 小数处理）
const FULL150 = ['语文','数学','英语']
const fullOfName = (n) => (FULL150.includes(n) ? 150 : 100)

const prettyProjectionRows = computed(() => {
  const rows = projectionRows.value || []
  return rows.map(r => ({
    name: r.name,
    full: fullOfName(r.name),
    base: fix1(r.base),
    add:  fix1(r.add),
    target: fix1(r.target),
    gap:  fix1(r.gap)
  }))
})

// 进度条宽度（0~100）
function barPct(r){
  const full = Math.max(1, Number(r.full) || 100)
  const base = Math.max(0, Math.min(100, (Number(r.base) / full) * 100))
  const add  = Math.max(0, Math.min(100 - base, ((Number(r.target) - Number(r.base)) / full) * 100))
  return { base: +base.toFixed(1), add: +add.toFixed(1) }
}

// 可实现度文案
function lightLabel(v){
  const t = String(v || '')
  return t === 'green' ? '高' : t === 'yellow' ? '中' : t === 'red' ? '低' : '-'
}

// 方案历史（/projection/runs 返回，后面可选用来做“最近预览记录”）
const projectionRuns = ref([])
// 预览指定目标的方案（会把结果写入 projection.value）
async function previewPlanByGoalId(goalId, opts = {}) {
  // 默认策略：最近三场加权 + ROI 优先
  const payload = {
    goal_id: Number(goalId),
    base_mode: opts.base_mode || 'recent3_weighted',
    strategy:  opts.strategy  || 'roi_first',
    constraints: opts.constraints || null
  }
  const res = await apiPreviewProjection(payload)
  projection.value = res
  try { computeSubjectMeta() } catch {}
  return res
}

// （可选）把一次预览结果归档保存，便于后续回看
async function savePreviewRun(goalId, baseline_exam_id = null) {
  if (!projection.value) return null
  const body = {
    goal_id: Number(goalId),
    base_mode: projection.value?.explain?.base_mode || 'recent3_weighted',
    strategy:  projection.value?.explain?.strategy  || 'roi_first',
    constraints: null,
    baseline_exam_id,
    result: projection.value
  }
  const { data } = await ax.post('/api/study/projection/run', { ...body, __uid: DEV_UID })
  return data   // { ok:true, id }
}
// 把 projection 结果映射成“表格友好”的行 [{name, base, add, target, gap}]
function getProjectionRows() {
  const p = projection.value
  if (!p) return []
  const baseMap   = p?.baseline?.by_subject || {}
  const addMap    = p?.plan?.delta_by_subject || {}
  const targetMap = p?.target?.by_subject || {}
  const gapMap    = p?.gap?.by_subject || {}
  const names = Object.keys(baseMap)
  return names.map(name => ({
    name,
    base:   Number(baseMap[name] || 0),
    add:    Number(addMap[name] || 0),
    target: Number(targetMap[name] || 0),
    gap:    Number(gapMap[name] || 0)
  }))
}

// 提供一个“总览”对象，便于头部展示
function getProjectionSummary() {
  const p = projection.value
  if (!p) return null
  return {
    baseline_total: Number(p?.baseline?.total || 0),
    target_total:   Number(p?.target?.total || 0),
    gap_total:      Number(p?.gap?.total || 0),
    feasible:       !!p?.plan?.feasible,
    light:          String(p?.plan?.light || 'red'), // 'green' | 'yellow' | 'red'
    strategy:       String(p?.explain?.strategy || ''),
    base_mode:      String(p?.explain?.base_mode || ''),
    exams_used:     [].concat(p?.explain?.exams_used || [])
  }
}
async function loadTargets(){
  try{
    const list = await apiGetTargets()
    targets.value = Array.isArray(list) ? list : []
    // 默认选择“最新更新的目标”一条
    if (!goalSel.goalId && targets.value.length) {
      goalSel.goalId = String(targets.value[0].id)
    }
  }catch(e){
    console.error('[targets] load err', e)
  }
}
async function apiSaveProjRun(payload){ const {data} = await ax.post('/api/study/projection/run', { ...payload, __uid: DEV_UID }); return data }
async function apiListProjRuns(goalId, limit=10){ const {data} = await ax.get('/api/study/projection/runs', { params:{ goal_id: goalId, limit } }); return data }

async function previewProjection(){
  const hasTarget = (Number(goalSel.goalId) > 0) || (Number(majorTotal.value) > 0)
  if (!hasTarget) {
    alert('请选择一个“我的目标”，或在上方“数据库目录”中选择学校/专业（需要有总分线）再生成。')
    return
  }

  projLoading.value = true
  projErr.value = ''
  projection.value = null
  console.log('[projection] start -> goalId=', goalSel.goalId, 'majorTotal=', majorTotal.value)

  try {
    const payload = {
      goal_id: Number(goalSel.goalId || 0) || undefined,
      base_mode: goalSel.baseMode,
      base_window: Number(goalSel.windowN) || 3,
      strategy: goalSel.strategy,
      normalize: String(goalSel.normalizeMode || 'none'),
      constraints: {
        max_per_subject: (goalSel.maxPerSubject!=null && goalSel.maxPerSubject!=='')
          ? Number(goalSel.maxPerSubject) : null
      }
    }
    const ret = await apiPreviewProjection(payload)   // 有后端就走后端
    projection.value = ret || null
    console.log('[projection] backend ok')
  } catch (e) {
    console.warn('[projection] backend failed, fallback to local', e)
    // ⬇️ 没后端或报错 → 用本地兜底算出方案
    projection.value = buildLocalProjectionFallback()
    console.log('[projection] local fallback ok')
  } finally {
    projLoading.value = false
    try { computeSubjectMeta() } catch {}
  }
}




// —— 严格满分：语数英=150，其它=100（不超上限） —— //

function fullOf(name){ return FULL150.includes(name) ? 150 : 100 }

// 近 N 场基线（加权：1,2,3……）
function computeBaselineBySubject(N = Number(goalSel.windowN) || 3) {
  const hist = (lastDetail.value?.history || []).slice(-N)
  const weights = hist.map((_,i)=> i+1)            // 1..N
  const W = weights.reduce((s,x)=>s+x,0) || 1
  const map = new Map()

  for (let i=0;i<hist.length;i++) {
    const ex = hist[i], w = weights[i]
    for (const r of (ex.subjects || [])) {
      const name = String(r.subject_name || '')
      const score = Number(r.score || 0)
      const acc = map.get(name) || 0
      map.set(name, acc + score * w / W)
    }
  }
  // 如果历史不足，用当前场兜底
  if (!map.size) {
    for (const r of (lastDetail.value?.subjects || [])) {
      map.set(String(r.subject_name||''), Number(r.score||0))
    }
  }
  // 四舍五入一位
  const byName = {}
  for (const [k,v] of map) byName[k] = +(+v).toFixed(1)
  return byName
}

// 本地兜底方案：把需要补的分数按“各科剩余空间占比”分配
function buildLocalProjectionFallback(){
  // 目标总分：优先数据库目录下拉得到的 majorTotal
  const targetTotal = Number(majorTotal.value || 0)
  if (!Number.isFinite(targetTotal) || targetTotal <= 0) {
    throw new Error('没有目标总分线，无法本地生成方案')
  }

  // 基线（近 N 场加权）
  const baseByName = computeBaselineBySubject()
  const names = Object.keys(baseByName)
  // 若字典有更多科目但没分数，不强行加入

  // 满分与“剩余可提升空间”
  const fullByName = {}
  const remainByName = {}
  for (const nm of names) {
    // 先用当前场的满分；没有就用规则满分
    const row = (lastDetail.value?.subjects || []).find(s => String(s.subject_name)===nm)
    const full = Number(row?.full_score ?? fullOf(nm))
    const base = Number(baseByName[nm] || 0)
    fullByName[nm] = full
    remainByName[nm] = Math.max(0, full - base)
  }

  const baselineTotal = names.reduce((s,nm)=> s + Number(baseByName[nm]||0), 0)
  let gap = Math.max(0, targetTotal - baselineTotal)

  const totalRemain = names.reduce((s,nm)=> s + remainByName[nm], 0)

  const addByName = {}
  if (gap <= 0 || totalRemain <= 0) {
    // 无需提升或无空间
    for (const nm of names) addByName[nm] = 0
  } else {
    // 按剩余空间占比分配，再做“余数补偿”
    for (const nm of names) {
      const share = remainByName[nm] / totalRemain
      addByName[nm] = Math.min(remainByName[nm], Math.floor(gap * share))
    }
    // 把余数逐个补给仍有空间的科目
    let rest = targetTotal - (baselineTotal + Object.values(addByName).reduce((s,x)=>s+x,0))
    while (rest > 0) {
      let moved = false
      for (const nm of names) {
        if (addByName[nm] < remainByName[nm]) {
          addByName[nm] += 1
          rest -= 1
          moved = true
          if (rest <= 0) break
        }
      }
      if (!moved) break
    }
  }

  // 目标/缺口
  const targetByName = {}
  const gapByName = {}
  for (const nm of names) {
    const base = Number(baseByName[nm] || 0)
    const t = Math.min(fullByName[nm], base + Number(addByName[nm] || 0))
    targetByName[nm] = +t.toFixed(1)
    gapByName[nm]    = Math.max(0, +t.toFixed(1) - base)
  }

  // 汇总
  const targetSum = names.reduce((s,nm)=> s + targetByName[nm], 0)
  const deltaSum  = names.reduce((s,nm)=> s + Number(addByName[nm]||0), 0)

  const feasible = totalRemain >= (targetTotal - baselineTotal)
  const ratio = totalRemain ? (targetTotal - baselineTotal) / totalRemain : 0
  const light = !feasible ? 'red' : (ratio <= 0.6 ? 'green' : 'yellow')

  return {
    baseline: {
      total: +baselineTotal.toFixed(1),
      by_subject: baseByName
    },
    target: {
      total: +targetSum.toFixed(1),
      by_subject: targetByName
    },
    gap: {
      total: Math.max(0, +(targetTotal - baselineTotal).toFixed(1)),
      by_subject: gapByName
    },
    plan: {
      feasible,
      light, // 'green' | 'yellow' | 'red'
      delta_by_subject: addByName,
      gain_total: +deltaSum.toFixed(1)
    },
    explain: {
      from: 'local_fallback',
      base_mode: goalSel.baseMode,
      base_window: Number(goalSel.windowN) || 3,
      strategy: goalSel.strategy,
      exams_used: (lastDetail.value?.history || []).slice(- (Number(goalSel.windowN)||3)).map(e => e.exam_id)
    }
  }
}

// ===== 题型常模（权重，默认=1；按学段可自行调整） =====
const NORM_WEIGHTS = {
  '语文': { '现代文阅读':1.2, '古代诗文阅读':1.1, '语言文字运用':1.0, '写作':1.3 },
  '数学': { '选择题':1.0, '填空题':1.1, '解答题':1.3 },
  '英语': { '听力':0.8, '阅读理解':1.2, '语言运用':1.0, '写作':1.1 },
  '物理': { '选择题':1.0, '填空题':1.1, '计算题':1.3 },
  '化学': { '选择题':1.0, '填空题':1.1, '综合题':1.2 },
  '生物': { '选择题':1.0, '非选择题':1.2 },
  '历史': { '选择题':1.0, '材料解析':1.1, '论述题':1.2 },
  '地理': { '选择题':1.0, '综合题':1.2 },
  '政治': { '选择题':1.0, '材料分析':1.1, '论述题':1.2 },
}
// 返回：[{ group:'选择题', avgLoss: 8.5, score: 8.5*norm }] 已按 score 从高到低排好序
async function getRecentItemPriority(subjectRowOrId, subjectName) {
  const sid = typeof subjectRowOrId === 'object' ? Number(subjectRowOrId.subject_id) : Number(subjectRowOrId)
  if (!sid) return []
  // 最近 3 场考试 id（你已有 lastDetail.history）
  const h = (lastDetail.value?.history || []).slice(-3)  // 已是时间升序（buildHistory里 reverse 过），这里取近3
  const examIds = h.map(r => r.exam_id).filter(Boolean)
  if (!examIds.length) return []

  // 聚合 loss by item_group
  const groupAgg = new Map() // name -> {lossSum, cnt}
  for (const exid of examIds) {
    let items = []
    try { items = await apiGetItems(exid, sid) } catch { items = [] }
    for (const it of items) {
      const g = String(it.item_group || it.item_name || '未分组')
      const loss = Math.max(0, Number(it.full_score||0) - Number(it.score||0))
      const v = groupAgg.get(g) || {lossSum:0, cnt:0}
      v.lossSum += loss; v.cnt += 1
      groupAgg.set(g, v)
    }
  }

  // 平均失分 × 常模权重
  const subj = String(subjectName || '')
  const W = NORM_WEIGHTS[subj] || {}
  const arr = Array.from(groupAgg.entries()).map(([group, v]) => {
    const avgLoss = v.cnt ? v.lossSum / v.cnt : 0
    const score = avgLoss * (W[group] != null ? W[group] : 1.0)
    return { group, avgLoss: +avgLoss.toFixed(2), score: +score.toFixed(2) }
  })
  // 高到低
  arr.sort((a,b) => b.score - a.score)
  return arr
}

// 小工具：把灯号映射为样式
function lightStyle(light){
  if (light === 'green') return { color:'#16a34a', fontWeight: 700 }
  if (light === 'yellow') return { color:'#f59e0b', fontWeight: 700 }
  return { color:'#dc2626', fontWeight: 700 }
}

  function calcItemSums(){
    const full = (itemEditor.list || []).reduce((s,x)=> s + (+x.full_score||0), 0);
    const score = (itemEditor.list || []).reduce((s,x)=> s + (+x.score||0), 0);
    itemEditor.sums.full = +full.toFixed(2);
    itemEditor.sums.score = +score.toFixed(2);
  }

  function addItemRow(){
    itemEditor.list.push({ item_group:'', item_name:'', full_score:0, score:0, tags:'' });
    calcItemSums();
  }
  function removeItemRow(idx){
    itemEditor.list.splice(idx,1);
    calcItemSums();
  }

  // 顶部加一个轻量日志开关（可选）
const DEBUG = String(localStorage.getItem('study:debug') || '') === '1'
const dlog = (...args) => { if (DEBUG) console.log('[study]', ...args) }

async function openItems(row){
  dlog('openItems click', { examId: form.id, subject_id: row?.subject_id })

  // 1) 必须先选科目
  if (!row?.subject_id) { alert('请先选择科目'); return }

  // 2) 展开/收起 & 绑定当前行
  const key = `${String(form.id)}-${row.subject_id}`
  itemEditor.openKey = (itemEditor.openKey === key) ? '' : key
  itemEditor.subjectRow = row
  if (!itemEditor.openKey) return

  const sidKey = String(row.subject_id)
  const subjName = nameById(row.subject_id) || ''   // 用于本地兜底
  itemEditor.loading = true

  try {
    let loaded = false

    // 2.1 先试图读取后端已保存的细项
    if (form.id) {
      const cur = await apiGetItems(form.id, row.subject_id).catch(() => [])
      if (Array.isArray(cur) && cur.length) {
        itemsCache[sidKey] = cur.map(x => ({
          item_group: x.item_group || '',
          item_name:  x.item_name  || '',
          full_score: +x.full_score || 0,
          score:      +x.score      || 0,
          tags:       x.tags || ''
        }))
        loaded = true
      }
    }

    // 2.2 后端没有 → 拉服务端预设
    if (!loaded) {
      let preset = await apiGetItemPresets(row.subject_id).catch(() => [])
      // 2.3 服务端预设也空 → 用本地兜底
      if (!Array.isArray(preset) || !preset.length) {
        preset = LOCAL_ITEM_PRESETS[subjName] || []
      }
      itemsCache[sidKey] = (preset || []).map(p => ({
        item_group: p.item_group || '',
        item_name:  p.item_name  || '',
        full_score: +p.full_score || 0,
        score:      0,
        tags: ''
      }))
    }

    // 2.4 挂到编辑器并刷新汇总
    itemEditor.list = itemsCache[sidKey]
    calcItemSums()
    // === 🔎 追加：若该科在 projection 中有提分（Δ>0），计算“建议优先题型” ===
try {
  const subjName = row.subject_name || nameById(row.subject_id) || ''
  const deltaMap = (projection.value?.plan?.delta_by_subject) || {}
  const deltaNeed = Number(deltaMap[subjName] || 0)
  if (deltaNeed > 0) {
    const pri = await getRecentItemPriority(row, subjName)
    // 选择 top3 作为推荐
    itemEditor.recoTop = pri.slice(0, 3)   // ✅ 新增一个字段挂到 itemEditor
  } else {
    itemEditor.recoTop = []
  }
} catch (e) {
  console.warn('[items:priority] fail', e)
  itemEditor.recoTop = []
}

  } catch (e) {
    console.error('[items:open] err → fallback local', e)
    // 兜底：即使异常也用本地预设，保证能编辑
    const preset = LOCAL_ITEM_PRESETS[subjName] || []
    itemsCache[sidKey] = preset.map(p => ({
      item_group: p.item_group || '',
      item_name:  p.item_name  || '',
      full_score: +p.full_score || 0,
      score:      0,
      tags: ''
    }))
    itemEditor.list = itemsCache[sidKey]
    calcItemSums()
  } finally {
    itemEditor.loading = false
  }
}





  function itemRate(it){
    const f = +it.full_score || 0, s = +it.score || 0;
    return f>0 ? (s*100/f).toFixed(1) : '0.0';
  }

async function saveItems(){
  if (!itemEditor.subjectRow) return
  const subjFull  = +itemEditor.subjectRow.full_score || 0
  const subjScore = +itemEditor.subjectRow.score || 0
  calcItemSums()
  // 仍然做一次本地一致性校验（可按需保留/放宽）
  if (Math.abs(itemEditor.sums.full - subjFull) > 1e-6) {
    alert(`细项总分(${itemEditor.sums.full}) 必须等于该科满分(${subjFull})`); return
  }
  if (Math.abs(itemEditor.sums.score - subjScore) > 1e-6) {
    alert(`细项得分(${itemEditor.sums.score}) 必须等于该科得分(${subjScore})`); return
  }

  // 仅本地暂存（itemsCache 与 itemEditor.list 已经同指同个数组，通常无需再拷贝）
  const sidKey = String(itemEditor.subjectRow.subject_id)
  itemsCache[sidKey] = itemEditor.list.map(it => ({
    item_group: it.item_group || '',
    item_name:  String(it.item_name || '').trim(),
    full_score: Number(it.full_score) || 0,
    score:      Number(it.score) || 0,
    tags:       it.tags || ''
  }))
  alert('细项已暂存，点击下方【保存】将与整场考试一起提交')
}


  // ===== UI 全局状态（分区/模式/过滤/移动平均） =====
  const ui = reactive({
       sections: [
     { key:'overview', name:'概览' },     // 单场概览（默认）
     { key:'global',   name:'全局分析' }, // 只在点击按钮时显示“趋势 + 目标”
     { key:'ranks',    name:'排名趋势' },
     { key:'heatmap',  name:'热力图' },
     { key:'compare',  name:'对比' },
     { key:'insights', name:'洞察' },
   ],
   section: 'overview',
    scoreMode: 'rate', // 'raw' | 'rate'
    rankMode:  'rank', // 'rank' | 'pct'
    onlyRanked: false,
    typeSet: new Set(),        // 过滤考试类型
    subjectSet: new Set(),     // 显示科目
    compare: false,            // 对比模式开关
    ma: 3,                     // 移动平均窗口（Trends 用）
  })

  

  // 展示 chips：常见 3 科 + 其他最多 4 个
  const dicts = reactive({ subjects:[], types:[], scopes:[], schools:[] })
  const subjectChips = computed(() => {
    const common = new Set(['语文','数学','英语'])
    const list = [...dicts.subjects]
    const head = list.filter(s => common.has(s.name))
    const tail = list.filter(s => !common.has(s.name)).slice(0, 4)
    return [...head, ...tail]
  })
  function toggleSubject(id){
    const k = String(id); if (ui.subjectSet.has(k)) ui.subjectSet.delete(k); else ui.subjectSet.add(k)
    refreshChartsByMode()
  }
  function openSubjectSheet(){ alert('这里可以换成 ActionSheet：勾选更多科目（留接口）') }
  function toggleType(id){
    const k = String(id); if (ui.typeSet.has(k)) ui.typeSet.delete(k); else ui.typeSet.add(k)
    // 用现有 filters.typeId 做基本过滤（可扩展为多选）
    filters.typeId = [...ui.typeSet][0] || ''
    loadExams()
  }
  function toggleCompare(){ ui.compare = !ui.compare }
  function refreshChartsByMode(){ renderTrend(); renderCompare(); renderRadar(); renderRank(); /* + 热力/矩阵 */ }
  watch(() => [ui.scoreMode, ui.rankMode, ui.onlyRanked].join(','), refreshChartsByMode)

watch(() => ui.scoreMode, renderTrend)   // 你原来就有的


  // ===== 响应式尺寸 / 抽屉 =====
const isMobile = ref(false); const drawerOpen = ref(false)
const mq = window.matchMedia('(max-width: 960px)')
const onResize = ()=>{ isMobile.value = mq.matches }
onMounted(()=>{ onResize(); mq.addEventListener?.('change', onResize) })
onBeforeUnmount(()=> mq.removeEventListener?.('change', onResize))
watch(isMobile, (v) => { if (!v) drawerOpen.value = false })
  try {
    addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && !mq.matches) drawerOpen.value = false
    })
  } catch {}

  // ===== 登录锁定（唯一来源，放在 useStudy 内） =====
  const locked = ref(false)
  async function lockForAuth(reason = '') {
    locked.value = true
    const ok = await ensureAccess('study')
    if (ok) {
      locked.value = false
      await rehydrateAfterLogin('lock:'+reason)
      return true
    }
    return false
  }
 // —— 登录后统一重载（防重复）
 const rehydrating = ref(false)
 async function rehydrateAfterLogin(reason='') {
   if (rehydrating.value) return
   rehydrating.value = true
   try {
     await Promise.all([
  loadDicts().catch(()=>{}),
  loadExams().catch(()=>{}),
  loadTargets().catch(()=>{}),
  loadAssumps().catch(()=>{}),
  loadTargetCatalog().catch(()=>{}),  // ✅ 新增：确保“学校/专业/总分线”就绪
  (async () => { try { await loadTargetCatalog() } catch(e){ console.error('[study] loadTargetCatalog failed', e) } })(),
  (async () => { try { await loadRankTrend('班级排名') } catch(e){ console.error('[study] loadRankTrend failed', e) } })()
])
     // 恢复右侧详情
     if (currentId.value) {
       try { await selectExam({ id: currentId.value }) } catch {}
     } else if (exams.value.length) {
       try { await selectExam(exams.value[0]) } catch {}
     }
   } finally {
     rehydrating.value = false
   }
 }

  // ===== 列表 / 过滤 =====
  const filters = reactive({ typeId:'', from:'', to:'', q:'' })
  const exams = ref([]); const currentId = ref(null)
  const typeName = (id)=> dicts.types.find(x=>x.id===id)?.name || id

async function loadDicts () {
  let d; try { d = await apiGetDicts() } catch { return }
  Object.assign(dicts, {
    subjects: Array.isArray(d?.subjects) ? d.subjects : [],
    types:    Array.isArray(d?.types)    ? d.types    : [],
    scopes:   Array.isArray(d?.scopes)   ? d.scopes   : [],
    schools:  Array.isArray(d?.schools)  ? d.schools  : [],
  })
  // 不在这里补默认选择，交给 watch(dicts.subjects) 统一处理
  await nextTick()
  renderTrend()
}




    async function loadExams(opts = {}) {
  const { selectId = null, keepCurrent = false } = opts || {}
  dlog('loadExams()', opts)

  let data
  try {
    data = await apiGetExams({ type_id: filters.typeId, from: filters.from, to: filters.to, q: filters.q })
  } catch (e) {
        if (axios.isCancel?.(e)) return
    if (e?.response?.status === 401) { await lockForAuth('list 401'); return }
    console.error('[study] loadExams request failed', e)
    throw e
  }
  if (isUnauthorized(data)) {
    await lockForAuth('list unauthorized')
    return
  }

  const list = Array.isArray(data) ? data : (Array.isArray(data?.rows) ? data.rows : [])
  const normalized = Array.isArray(list) ? list.map(row => ({ ...row })) : []
  normalized.sort((a, b) => {
    const da = new Date(a?.exam_date || 0).getTime()
    const db = new Date(b?.exam_date || 0).getTime()
    if (da !== db) return db - da     // 时间倒序
    return (b?.id || 0) - (a?.id || 0) // 同日按 id 倒序
  })
  exams.value = normalized

  // 列表空：清空选中与详情
  if (!exams.value.length) {
    currentId.value = null
    try {
      // 如果文件里能访问到 lastDetail，就同步清一把；没有就略过
      lastDetail.value = { exam: null, subjects: [], ranks: [], others: [], history: [] }
    } catch {}
    dlog('loadExams: got 0 items; cleared current & detail')
    return
  }

  // 计算目标 id：优先 selectId，其次保留当前；否则取第一条
  let targetId = selectId
  if (targetId == null) {
    targetId = (keepCurrent && currentId.value != null) ? currentId.value : exams.value[0].id
  }

  // 先找到实际行，再写 currentId（避免写入一个列表里不存在的 id）
  const cur = exams.value.find(x => x.id === targetId) || exams.value[0]
  currentId.value = cur?.id ?? null

  if (cur) {
    try {
      await selectExam(cur)
    } catch (e) {
      console.error('[study] selectExam failed after loadExams', e)
    }
  }

  dlog('loadExams: got', exams.value.length, 'items; targetId=', targetId, ' -> currentId=', currentId.value)
}


  async function apiGetItems(examId, subjectId){
  const { data } = await ax.get(`/api/study/exams/${examId}/subjects/${subjectId}/items`);
  return data;
}
async function apiSaveItems(examId, subjectId, items){
  const { data } = await ax.post(`/api/study/exams/${examId}/subjects/${subjectId}/items`, { items, __uid: DEV_UID });
  return data;
}
async function apiGetItemPresets(subjectId){
  const { data } = await ax.get(`/api/study/subjects/${subjectId}/item-presets`);
  return data;
}

  // ===== 默认满分 & 表单 =====
  const DEFAULT_FULL = { '语文':150, '数学':150, '英语':150 }
  const defaultFullFor = (name) => DEFAULT_FULL[name] ?? 100
  const nameById = (id) => (dicts.subjects.find(s => String(s.id) === String(id))?.name) || ''
  const idByName = (nm) => (dicts.subjects.find(s => String(s.name) === String(nm))?.id) || ''

  const editing = ref(false)
  const form = reactive({ id:null, term_tag:'', exam_type_id:'', exam_date:'', note:'', subjects:[], rankings:[], others:[] })

  function pickNextSubjectId(used = new Set()) {
    const all = dicts.subjects || []; const cand = all.find(s => !used.has(String(s.id)))
    return cand ? cand.id : (all[0]?.id ?? '')
  }
// 获取与当前 DOM 绑定的实例；若 DOM 变更则重新 init
async function ensureChartInstance(refEl, holder) {
  const ec = await getEcharts()
  const el = refEl?.value
  if (!ec || !el) return null

  // 若已有实例但不是当前这个 DOM，就 dispose
  let inst = ec.getInstanceByDom(el)
  if (!inst) {
    // 之前可能持有旧实例（被 v-if 卸载过），主动释放一下
    try { holder?.chart?.dispose?.() } catch {}
    inst = ec.init(el)
  }
  // 回写到 holder，避免外面再保留旧实例
  if (holder) holder.chart = inst
  return inst
}
  function startNew(){
    if (locked.value) { alert('登录已过期，请重新登录后再操作'); return }
    editing.value = true
    form.id = null; form.term_tag=''; form.exam_type_id = dicts.types[0]?.id || ''; form.exam_date=''; form.note=''
    form.subjects = []

    const want = ['语文','数学','英语']; const used = new Set()
    for (const w of want) {
      const s = dicts.subjects.find(x => x.name === w)
      if (s) { form.subjects.push({ subject_id:s.id, score:0, full_score: defaultFullFor(w), _autoFull:true, subject_name:w }); used.add(String(s.id)) }
    }
    while (form.subjects.length < 3 && dicts.subjects.length) {
      const sid = pickNextSubjectId(used); if (!sid) break
      const nm = nameById(sid)
      form.subjects.push({ subject_id:sid, score:0, full_score: defaultFullFor(nm), _autoFull:true, subject_name:nm })
      used.add(String(sid))
    }

    form.rankings = dicts.scopes.slice(0,1).map(s=>({ scope_id:s.id, subject_id:'', rank:1, total:1 }))
    form.others = []
  }
   const cancelEdit = async ()=> {
   editing.value = false
   // 等 DOM 重新挂回去再重绘
   await nextTick()
   await renderAll()
   // 给 ECharts 一个 resize 机会（容器尺寸可能变化）
   setTimeout(() => window.dispatchEvent(new Event('resize')), 30)
}
 watch(editing, async (v) => {
   if (!v) {
     await nextTick()
     await renderAll()
     setTimeout(() => window.dispatchEvent(new Event('resize')), 30)
   }
 })
  function addSubjectRow(){
      dlog('addSubjectRow click', { locked: locked.value, curr: form.subjects?.length })
  if (locked.value) { alert('登录已过期，请重新登录后再操作'); return }
    const used = new Set((form.subjects || []).map(r => String(r.subject_id)))
    const sid = pickNextSubjectId(used); if (!sid) return alert('没有更多科目可以添加')
    const nm = nameById(sid)
    form.subjects.push({ subject_id:sid, score:0, full_score: defaultFullFor(nm), _autoFull:true, subject_name:nm })
  }
  function addRanking(){
    dlog('addRanking click', { locked: locked.value, curr: form.rankings?.length })
    if (locked.value) { alert('登录已过期，请重新登录后再操作'); return }

    // 规定顺序：第1条（索引0）为空=总分；之后按语文>数学>英语>物理>化学>生物>历史>政治>地理
    const ORDER = ['', '语文','数学','英语','物理','化学','生物','历史','政治','地理']
    const idx = Number(form.rankings?.length || 0)
    const subjectName = ORDER[idx] ?? ''    // 超出顺序时继续给空（总分）
    const subject_id = subjectName ? idByName(subjectName) : ''

    // 维度：第一条用 scopes[0]；之后默认沿用第一条的维度
    const firstScope = form.rankings?.[0]?.scope_id ?? (dicts.scopes[0]?.id || '')
    const scope_id = idx === 0 ? (dicts.scopes[0]?.id || '') : firstScope

    // total：总分行需要填写总人数；单科行 total=null（表单已有禁用逻辑）
    const rec = {
      scope_id,
      subject_id,
      rank: 1,
      total: subject_id ? null : 1
    }
    form.rankings.push(rec)
  }
  function onSubjectChange(row){
    if (locked.value) { return }
    const nm = nameById(row.subject_id); if (row._autoFull !== false) row.full_score = defaultFullFor(nm); row.subject_name = nm
  }
  function onFullScoreInput(row){
    if (locked.value) { return }
    const nm = row.subject_name || nameById(row.subject_id); row._autoFull = (Number(row.full_score) === defaultFullFor(nm))
  }

  /* -------- 保存：容错加强版 -------- */
  function tryParseJSON(x){
    if (!x) return x
    if (typeof x === 'string') { try { return JSON.parse(x) } catch { return x } }
    return x
  }

  async function saveExam() {
  if (saving.value) return   // 软互斥；还没真正上锁

  try {
    saving.value = true      // ⬅️ 放进 try/finally，确保任何 return 都会解锁

    if (locked.value) { alert('登录已过期，请重新登录后再操作'); return }
    if (!form.term_tag || !form.exam_date) { alert('请填写学段标签与考试日期'); return }

    // 1) 组装 items_map（保持你的原逻辑）
    const items_map = {}
    for (const row of (form.subjects || [])) {
      const sid = row?.subject_id
      if (!sid) continue
      const sidKey = String(sid)
      const list = itemsCache[sidKey]
      if (!Array.isArray(list) || !list.length) continue

      const subjScore = Number(row.score)
      const subjFull  = Number(row.full_score)
      if (!Number.isFinite(subjScore) || !Number.isFinite(subjFull)) {
        console.warn('[saveExam] skip items because subject score/full not ready:', row)
        continue
      }

      let sumScore = 0, sumFull = 0, bad = null
      for (const it of list) {
        const name  = String(it.item_name || '').trim()
        const score = Number(it.score)
        const full  = Number(it.full_score)
        if (!name || !Number.isFinite(score) || !Number.isFinite(full)) {
          const nm = row.subject_name || dicts.subjects.find(s => String(s.id) === sidKey)?.name || sidKey
          bad = `【${nm}】细项字段不完整`; break
        }
        sumScore += score; sumFull += full
      }
      if (bad) { alert(bad); return }

      if (Math.abs(sumFull - subjFull) > 1e-6) {
        const nm = row.subject_name || dicts.subjects.find(s => String(s.id) === sidKey)?.name || sidKey
        alert(`【${nm}】细项总分(${sumFull}) ≠ 该科满分(${subjFull})`); return
      }
      if (Math.abs(sumScore - subjScore) > 1e-6) {
        const nm = row.subject_name || dicts.subjects.find(s => String(s.id) === sidKey)?.name || sidKey
        alert(`【${nm}】细项得分(${sumScore}) ≠ 该科得分(${subjScore})`); return
      }

      items_map[sidKey] = list.map(it => ({
        item_group: (it.item_group ?? '').toString().trim() || null,
        item_name:  (it.item_name  ?? '').toString().trim(),
        full_score: Number(it.full_score) || 0,
        score:      Number(it.score) || 0,
        tags:       (it.tags ?? '').toString().trim() || null
      }))
      .filter(it => it.item_name && Number.isFinite(it.full_score) && Number.isFinite(it.score))
    }

    // 2) payload（保持你的原逻辑）
    const subjects = (form.subjects || [])
      .filter(x => x?.subject_id != null && x.subject_id !== '' && Number.isFinite(+x.score) && Number.isFinite(+x.full_score))
      .map(x => ({ subject_id: Number(x.subject_id), score: +x.score, full_score: +x.full_score }))

    const rankings = (form.rankings || [])
      .map(x => ({
        scope_id: Number(x.scope_id),
        subject_id: x.subject_id ? Number(x.subject_id) : null,
        rank: x.rank != null && x.rank !== '' ? Number(x.rank) : NaN,
        total: x.subject_id ? null : (x.total != null && x.total !== '' ? Number(x.total) : NaN)
      }))
      .filter(r => {
        if (!Number.isFinite(r.scope_id)) return false
        if (!Number.isFinite(r.rank) || r.rank <= 0) return false
        if (r.subject_id == null && (!Number.isFinite(r.total) || r.total <= 0)) return false
        return true
      })

    const others = (form.others || [])
      .map(x => ({
        school_id: Number(x.school_id),
        subject_id: Number(x.subject_id),
        score: Number(x.score),
        scope_id: x.scope_id ? Number(x.scope_id) : null,
        rank: x.rank != null && x.rank !== '' ? Number(x.rank) : null
      }))
      .filter(o => Number.isFinite(o.school_id) && Number.isFinite(o.subject_id) && Number.isFinite(o.score))

    const hasItems = Object.keys(items_map).length > 0

    const payload = {
      id: form.id || undefined,
      term_tag: form.term_tag,
      exam_type_id: form.exam_type_id || null,
      exam_date: form.exam_date,
      note: String(form.note || '').trim() || null,
      subjects,
      rankings,
      others,
      ...(hasItems ? { items_map } : {}) // ✅ 无细项就不传
    }

    dlog('saveExam: payload', payload)

    // 3) 提交 + 刷新
    let ret = await withAuthRetry(() => apiSaveExam(payload), 'saveExam')
    let newId = Number(ret?.id || 0) || null

    if (!newId) {
      const data = await apiGetExams({ type_id: filters.typeId, from: filters.from, to: filters.to, q: filters.q })
      const list = Array.isArray(data) ? data : (Array.isArray(data?.rows) ? data.rows : [])
      const guess = (list || []).find(x =>
        String(x.term_tag) === String(form.term_tag) &&
        String(x.exam_date) === String(form.exam_date)
      )
      newId = guess?.id || null
    }

    editing.value = false
    if (newId) currentId.value = newId
    await loadExams({ selectId: newId ?? null, keepCurrent: true })
    alert(newId ? '保存成功' : '已保存（已刷新列表）')
  } catch (e) {
    console.error('[study] save error', e)
    alert('保存失败：' + (e?.response?.data?.error || e?.message || 'server error'))
  } finally {
    saving.value = false          // ⬅️ 不管哪里 return，都会执行
  }
}

  async function removeExam(id){
    if (locked.value) { alert('登录已过期，请重新登录后再操作'); return }
    if (!confirm('确认删除？')) return
    try { await withAuthRetry(() => apiDeleteExam(id), 'removeExam') }
    catch(e){
      if (axios.isCancel?.(e)) return
      alert('删除失败：' + (e?.response?.data?.error || e.message))
    }
    // 刷新后，若当前被删，则自动选第一条
    const deletedWasCurrent = (currentId.value === id)
    await loadExams()
    if (deletedWasCurrent && exams.value.length) {
      await selectExam(exams.value[0])
    } else if (!exams.value.length) {
  currentId.value = null
  try {
    // 如果文件里能访问到 lastDetail，就同步清一把；没有就略过
    lastDetail.value = { exam: null, subjects: [], ranks: [], others: [], history: [] }
  } catch {}
  dlog('loadExams: got 0 items; cleared current & detail')
  return
}
  }
  async function deleteFromList(id) { await removeExam(id) }

  // ===== 详情 + 分析 =====
  //const lastDetail = ref({ exam:null, subjects:[], ranks:[], others:[], history:[] })
  const analysisRows = ref([])

  // [替换] 拉取全部历史（按时间升序）
// [替换] 拉取全部历史（按时间升序）
// [替换] 拉取全部历史（按时间升序，带 ranks）
async function buildHistory(){
  try{
    if (!exams.value?.length) return []
    const sorted = [...exams.value].sort((a,b) => {
      const da = new Date(a.exam_date || 0).getTime()
      const db = new Date(b.exam_date || 0).getTime()
      if (da === db) return (a.id||0) - (b.id||0)
      return da - db
    })
    const details = await Promise.all(sorted.map(e => apiGetExamDetail(e.id)))
    return details.map(d => ({
      exam_id:  d.exam?.id,
      term_tag: d.exam?.term_tag || '',
      exam_date:d.exam?.exam_date || '',
      subjects: d.subjects || [],
      ranks:    Array.isArray(d.ranks) ? d.ranks : []   // ✅ 带上每一场的排名
    }))
  } catch { return [] }
}


function pickSubjectRank(exam, sid){
  const rows = (exam.ranks || []).filter(r => Number(r.subject_id) === Number(sid))
  if (!rows.length) return null
  // 选总人数最大的那条
  const best = rows.reduce((a,b) => (Number(a.total||0) >= Number(b.total||0) ? a : b))
  if (!Number.isFinite(best.rank) || !Number.isFinite(best.total) || best.total <= 0) return null
  return { r: Number(best.rank), tot: Number(best.total) }
}



  const selecting = ref(false)

   // [PATCH] 统一的考试详情加载逻辑
// [PATCH] 统一的考试详情加载逻辑
// [PATCH] 统一的考试详情加载逻辑
async function selectExam(ex) {
  if (!ex || !ex.id) return
  currentId.value = ex.id
  selecting.value = true

  // 取消上一个详情请求
  try { inflight.detail?.abort?.() } catch {}
  const ctl = new AbortController()
  inflight.detail = ctl

  let detail
  try {
    // ✅ 请求详情，支持 signal，用于快速切换时取消
    detail = await apiGetExamDetail(ex.id, { signal: ctl.signal })
  } catch (e) {
    if (axios.isCancel?.(e)) { selecting.value = false; return }
    if (String(e?.name || '').includes('AbortError')) { selecting.value = false; return }
    if (e?.response?.status === 401) {
      await lockForAuth('detail 401')
      selecting.value = false
      return
    }
    console.error('[selectExam] load detail failed', e)
    alert('加载考试详情失败')
    selecting.value = false
    return
  }

  // ===== 去重（相同 exam.id/updated_at 不重绘）=====
  const v = String(detail?.exam?.id || '') + '/' + String(detail?.exam?.updated_at || '')
  if (v === _detailVersion.value) {
    selecting.value = false
    return
  }

  // ===== 构建历史 + 写入 lastDetail =====
  const history = await buildHistory()
  lastDetail.value = { ...detail, history }
  _detailVersion.value = v

  // ===== 构建分析 & 一次性刷新所有图表 =====
  buildAnalysis()
  computeSubjectMeta()

  ui.section = 'overview'             // 列表点击后默认展示“单场概览”
  await renderAll()                   // 趋势/对比/雷达/排名/联考
  await renderExamSummary()           // 概览总环
  await nextTick()
  await renderSubjectSummaries()      // ⬅️ 小科目环（一次性全部）
  await renderSubjectTrends()         // ⬅️ 每科历史曲线

  // 高亮第一个科目（供右侧小环/其他联动）
  activeSubjectId.value = Number(lastDetail.value?.subjects?.[0]?.subject_id ?? null)

  selecting.value = false
  inflight.detail = null
}




  function buildAnalysis(){
    const cur = lastDetail.value, h = cur.history || []
    const prev = h.length >= 2 ? h[h.length - 2] : null
    const prevMap = new Map((prev?.subjects || []).map(s=>[String(s.subject_id), Number(s.score)||0]))
    analysisRows.value = (cur.subjects || []).map(s=>{
      const score = Number(s.score)||0, full = Number(s.full_score)||100
      const delta = score - (prevMap.get(String(s.subject_id)) || 0)
      const rate = full>0 ? score/full : 0
      const gap = Math.max(0, full - score)
      const comment = rate>=0.85? '优势稳定' : rate>=0.7? '中等待提升' : '短板优先补齐'
      return { subject_id:s.subject_id, subject_name:s.subject_name, score, full_score:full, rate, gap, delta: Math.round(delta*10)/10, comment }
    })
  }
  
// 聚合用于小卡片徽标的指标：{ [subject_id]: { deltaPrev, percentile, rankStr, targetGap, avgRecent } }
// 供小卡片徽标使用的元信息
const subjectMetaById = ref({})

function computeSubjectMeta() {
  const cur = lastDetail.value || {}
  const rows = cur.subjects || []
  const h = cur.history || []
  const prev = h.length >= 2 ? h[h.length - 2] : null

  // 上一场 map
  const prevMap = new Map((prev?.subjects || []).map(s => [String(s.subject_id), Number(s.score) || 0]))

  // 近 N 场均值（默认 3 场）
  const recentN = 3
  const recentById = new Map()
  for (const ex of h.slice(-recentN)) {
    for (const s of (ex.subjects || [])) {
      const k = String(s.subject_id)
      const arr = recentById.get(k) || []
      arr.push(Number(s.score) || 0)
      recentById.set(k, arr)
    }
  }

  // 目标差距 / 排名
  const gapByName = (cur?.gap?.by_subject) || {}
  const rankBySid = new Map()
  for (const r of (cur.ranks || [])) {
    if (!r.subject_id) continue
    const pct = (Number(r.total) > 0) ? (1 - (Number(r.rank) - 1) / Number(r.total)) : null
    rankBySid.set(String(r.subject_id), {
      rankStr: `${r.rank}/${r.total}`,
      percentile: (pct != null) ? +(pct * 100).toFixed(1) : null
    })
  }

  const meta = {}
  for (const s of rows) {
    const sid = String(s.subject_id)
    const name = String(s.subject_name || '')
    const deltaPrev = Math.round(((Number(s.score) || 0) - (prevMap.get(sid) || 0)) * 10) / 10
    const arr = recentById.get(sid) || []
    const avgRecent = arr.length ? +(arr.reduce((t, x) => t + x, 0) / arr.length).toFixed(1) : null
    const targetGap = Number.isFinite(Number(gapByName[name])) ? Number(gapByName[name]) : null
    const rk = rankBySid.get(sid) || {}
    meta[sid] = { deltaPrev, avgRecent, targetGap, percentile: rk.percentile ?? null, rankStr: rk.rankStr ?? null }
  }
  subjectMetaById.value = meta
}


  // ====== 图表 ======
  const chartState = reactive({ 
    selected: ['total'], 
  })
  watch(() => dicts.subjects, (v) => { if (v && v.length) ensureTrendDefaultSelection() }, { immediate: true })

  function ensureTrendDefaultSelection() {
  if (!Array.isArray(dicts.subjects) || !dicts.subjects.length) return
  // 仅当现在正好是 ['total'] 时才自动补“语数英”
  if (!(chartState.selected.length === 1 && chartState.selected[0] === 'total')) return

  const commons = ['语文','数学','英语']
  const wanted = ['total', ...dicts.subjects
    .filter(s => commons.includes(s.name))
    .map(s => String(s.id))
  ]

  // 已经一样就不再写，避免无意义 set 触发 watcher
  const same = chartState.selected.length === wanted.length
    && chartState.selected.every((x,i) => x === wanted[i])
  if (same) return

  chartState.selected = wanted
}


  const trendRef = ref(null), radarRef = ref(null), rankRef = ref(null), othersRef = ref(null), compareRef = ref(null)
  const examSummaryRef = ref(null), subjectSummaryRef = ref(null)
  let tChart=null, rChart=null, rkChart=null, oChart=null, cChart=null, ovChart=null, subChart=null

  const activeSubjectId = ref(null)
   function setActiveSubject(sid){
   activeSubjectId.value = Number(sid)
   renderSubjectSummary()
 }

function resizeAll(){ for (const c of [tChart, rChart, rkChart, oChart, cChart]) { try { c?.resize?.() } catch {} } }
const onVis = () => { if (document.visibilityState === 'visible') setTimeout(resizeAll, 60) }
onMounted(() => document.addEventListener('visibilitychange', onVis))
onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVis))

  async function renderAll(){
    await nextTick()
    await Promise.all([renderTrend(), renderCompare(), renderRadar(), renderRank(), renderOthers()])
    setTimeout(() => window.dispatchEvent(new Event('resize')), 30)
  }

  async function renderTrend () {
  try {
    const ec = await getEcharts()
    if (!ec || !trendRef.value) return
    const el = trendRef.value
    const chart = ec.getInstanceByDom(el) || ec.init(el)

    // 1) 历史数据（你后端 /exams/:id 已返回 history 升序）
    const history = (lastDetail.value?.history || [])
    if (!history.length) {
      chart.clear()
      chart.setOption({ title:{ text:'暂无历史数据', left:'center', top:'middle', textStyle:{ color:'#94a3b8', fontSize:14 } } })
      return
    }

    // x 轴：用学段标签（兜底日期）
    const xLabels = history.map(h => h.term_tag || h.exam_date || '')

    // 2) 选中的系列键：'total' 或 '学科ID字符串'
    let sel = Array.isArray(chartState.selected) ? chartState.selected.slice() : []
     // 全局分析：强制“总分 + 全科”
     if (ui.section==='global') {
       sel = ['total', ...dicts.subjects.map(s=>String(s.id))]
     }
    // 无选择时默认显示总分
    if (!sel.length) sel.push('total')

    // 3) 工具：按考试记录取「某科」分数/达成率
    const id2name = new Map(dicts.subjects.map(s => [String(s.id), s.name]))
    function subjectValueInExam(exam, sidStr) {
      const sid = Number(sidStr)
      const row = (exam.subjects || []).find(x => Number(x.subject_id) === sid)
      if (!row) return null
      const score = Number(row.score || 0)
      const full  = Number(row.full_score || 0)
      if (ui.scoreMode === 'rate') {
        return full > 0 ? +(score * 100 / full).toFixed(1) : 0
      }
      return +score.toFixed(1)
    }
    function totalValueInExam(exam) {
      if (ui.scoreMode === 'rate') {
        // 总分达成率：按各科“得分/满分”求平均（避免不同满分简单相加造成偏差）
        const rows = (exam.subjects || [])
        if (!rows.length) return 0
        const avg = rows.reduce((s, r) => {
          const f = Number(r.full_score || 0), sc = Number(r.score || 0)
          return s + (f > 0 ? (sc / f) : 0)
        }, 0) / rows.length
        return +(avg * 100).toFixed(1)
      }
      // 原始总分：各科得分相加
      const sum = (exam.subjects || []).reduce((s, r) => s + Number(r.score || 0), 0)
      return +sum.toFixed(1)
    }

    // 4) 组装多条 series
    const series = sel.map(key => {
      const isTotal = key === 'total'
      const name = isTotal ? '总分' : (id2name.get(key) || `科目#${key}`)
      const data = history.map(ex => isTotal ? totalValueInExam(ex) : subjectValueInExam(ex, key))
      return {
        name,
        type: 'line',
        smooth: true,
        showSymbol: false,
        emphasis: { focus: 'series' },
        data
      }
    })

    // 5) y 轴单位
    const yName = ui.scoreMode === 'rate' ? '达成率(%)' : '分数'

    chart.setOption({
      tooltip: { trigger: 'axis' },
      legend: { top: 8 },
      grid: { left: 40, right: 16, bottom: 30, top: 36 },
      xAxis: {
        type: 'category',
        data: xLabels,
        axisLabel: { interval: 0, rotate: 0 }
      },
      yAxis: {
        type: 'value',
        name: yName,
        min: 0
      },
      series
    }, true)

    chart.resize()
  } catch (e) {
    console.error('[renderTrend] failed', e)
  }
}


  async function renderCompare () {
  // 1) DOM 就绪
  const el = compareRef.value
  if (!el) return

  // 2) 拿到 ECharts，并把实例与当前 DOM 绑定（如果之前实例绑在旧 DOM，先释放）
  const ec = await getEcharts()
  if (!ec) return
  if (cChart && cChart.getDom && cChart.getDom() !== el) {
    try { cChart.dispose() } catch {}
    cChart = null
  }
  cChart = ec.getInstanceByDom(el) || ec.init(el)

  // 3) 数据
  const s = lastDetail.value?.subjects || []
  if (!s.length) {
    cChart.clear()
    cChart.setOption({
      title: { text: '无数据', left: 'center', top: 'middle',
        textStyle: { color: '#94a3b8', fontSize: 14 } }
    }, true)
    cChart.resize?.()
    return
  }
  const cats = s.map(x => x.subject_name)
  const vals = s.map(x => Number(x.score) || 0)

  // 4) 画图
  cChart.setOption({
  grid: { left: 64, right: 16, top: 32, bottom: 48 },
  xAxis: { type: 'category', data: cats, axisLabel: { rotate: 0 } },
  yAxis: { type: 'value', splitLine: { show: true, lineStyle: { color: '#f0f2f5' } } },
  tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
  series: [{
    type: 'bar',
    data: vals.map((v,i)=>({
      value: v,
      itemStyle: { color: colorOf(cats[i]), borderRadius: [6,6,0,0], opacity: 0.95 }
    })),
    barWidth: 22,            // ← 中等
    barCategoryGap: '35%',   // ← 适度间距
    label: { show: true, position: 'top', fontSize: 11, color: '#475569' },
    emphasis: { focus: 'series' }
  }]
}, true)


  // 5) 保底自适应
  cChart.resize?.()
}


  // 雷达：本场学科对比
// 雷达：本场学科对比（美学统一版）
async function renderRadar () {
  const el = radarRef.value
  if (!el) return

  const ec = await getEcharts()
  if (!ec) return

  // 若之前实例绑在别的 DOM，上一个实例要先销毁
  if (rChart && rChart.getDom && rChart.getDom() !== el) {
    try { rChart.dispose() } catch {}
    rChart = null
  }
  rChart = ec.getInstanceByDom(el) || ec.init(el)

  const mySubs = lastDetail.value?.subjects || []
  if (!mySubs.length) {
    rChart.clear()
    rChart.setOption({
      title: {
        text: '无数据', left: 'center', top: 'middle',
        textStyle: { color: '#94a3b8', fontSize: 14 }
      }
    }, true)
    rChart.resize?.()
    return
  }

  // ===== 1) 基础数据（本场） =====
  const subjectNames = mySubs.map(x => String(x.subject_name))
  const myValues = mySubs.map(x => Number(x.score) || 0)
  const fullList = mySubs.map(x => Number(x.full_score) || 100)

  // ===== 2) 同场联考均分（从 lastDetail.value.others 聚合）=====
  const others = Array.isArray(lastDetail.value?.others) ? lastDetail.value.others : [] // 同场
  // subject_name -> { sum, cnt }
  const agg = new Map()
  for (const r of others) {
    const name = String(r?.subject_name || '')
    if (!name) continue
    const sc = Number(r?.score)
    if (!Number.isFinite(sc)) continue
    const obj = agg.get(name) || { sum: 0, cnt: 0 }
    obj.sum += sc; obj.cnt += 1
    agg.set(name, obj)
  }
  const othersValues = subjectNames.map(n => {
    const a = agg.get(n)
    return a && a.cnt ? +(a.sum / a.cnt).toFixed(1) : null
  })

  // 若全部为 null，则不画对比序列
  const hasOthers = othersValues.some(v => v != null)

  // ===== 3) 指标上限：兼顾本场 / 满分 / 同场均分 =====
  const indicators = subjectNames.map((name, i) => {
    const full = fullList[i] ?? 100
    const me   = myValues[i] ?? 0
    const oth  = othersValues[i] ?? 0
    const max  = Math.max(full, me, oth)
    return { name, max }
  })

  // ===== 4) 统一配色 =====
  const MAIN_LINE   = '#4F46E5'                 // 本场
  const MAIN_AREA   = 'rgba(79,70,229,0.12)'
  const OTHER_LINE  = '#0ea5e9'                 // 同场
  const OTHER_AREA  = 'rgba(14,165,233,0.10)'
  const GRID_COLOR  = '#E5E7EB'
  const NAME_COLOR  = '#334155'

  // ===== 5) 组装系列 =====
  const seriesData = [{
    type: 'radar',
    name: '本场分数',
    data: [{ value: myValues }],
    lineStyle: { width: 2.5, color: MAIN_LINE },
    itemStyle: { color: MAIN_LINE },
    symbol: 'circle',
    symbolSize: 4,
    areaStyle: { color: MAIN_AREA },
    emphasis: { focus: 'series' }
  }]
  if (hasOthers) {
    seriesData.push({
      type: 'radar',
      name: '同场联考均分',
      data: [{ value: othersValues.map(v => (v == null ? 0 : v)) }],
      lineStyle: { width: 2.5, color: OTHER_LINE },
      itemStyle: { color: OTHER_LINE },
      symbol: 'circle',
      symbolSize: 4,
      areaStyle: { color: OTHER_AREA },
      emphasis: { focus: 'series' }
    })
  }

  rChart.setOption({
    animation: false,
    legend: {
      show: true,
      top: 0,
      data: hasOthers ? ['本场分数', '同场联考均分'] : ['本场分数']
    },
    tooltip: {
      trigger: 'item',
      formatter: (p) => {
        // p is a series item;展示同名各维度的值
        // 统一显示：科目: 本场/同场
        const lines = [`<b>${p.seriesName}</b>`]
        subjectNames.forEach((name, idx) => {
          const me = myValues[idx]
          const ot = hasOthers ? othersValues[idx] : null
          if (p.seriesName === '本场分数') {
            lines.push(`${name}：${me}${hasOthers && ot!=null ? ` / ${ot}` : ''}`)
          } else {
            lines.push(`${name}：${ot!=null ? ot : '-' }${me!=null ? ` / ${me}` : ''}`)
          }
        })
        return lines.join('<br/>')
      }
    },
    radar: {
      center: ['50%', '55%'],
      radius: '70%',
      indicator: indicators,
      axisName: { color: NAME_COLOR, fontSize: 12 },
      splitNumber: 5,
      axisLine:  { lineStyle: { color: GRID_COLOR } },
      splitLine: { lineStyle: { color: GRID_COLOR } },
      splitArea: { show: true, areaStyle: { color: ['#fff', '#fbfcfe'] } }
    },
    series: seriesData
  }, true)

  rChart.resize?.()
}


  // 环形总分（概览）
 async function renderExamSummary(){
   if (!examSummaryRef.value) return
   const ec = await getEcharts(); if (!ec) return
   const el = examSummaryRef.value
   if (ovChart?.getDom && ovChart.getDom() !== el) { try{ ovChart.dispose() }catch{}; ovChart=null }
   ovChart = ec.getInstanceByDom(el) || ec.init(el)

   const rows = lastDetail.value?.subjects || []
   const totalScore = rows.reduce((s,r)=>s+Number(r.score||0),0)
   const totalFull  = rows.reduce((s,r)=>s+Number(r.full_score||0),0)
   const rate = totalFull>0 ? +(totalScore*100/totalFull).toFixed(1) : 0

   ovChart.setOption({
     tooltip:{ trigger:'item' },
     series:[{
       type:'pie', radius:['60%','85%'], avoidLabelOverlap:false,
       label:{ show:true, position:'center',
         formatter:`{a|考试得分}\n{b|${totalScore}}\n{c|总分${totalFull}}`,
         rich:{ a:{fontSize:12,color:'#64748b'}, b:{fontSize:28,fontWeight:700}, c:{fontSize:12,color:'#94a3b8'} }
       },
       data:[
         { value: totalScore, name:'得分' },
         { value: Math.max(0,totalFull-totalScore), name:'差距' }
       ]
     }],
     legend:{ show:false }
   }, true)
 }
 // 科目卡片（概览右侧）：这里给一个简洁的“达成率/得分”小环 + 文案。你想换成折线也可以后续再改。
 async function renderSubjectSummary(){
   if (!subjectSummaryRef.value) return
   const ec = await getEcharts(); if (!ec) return
   const el = subjectSummaryRef.value
   if (subChart?.getDom && subChart.getDom() !== el) { try{ subChart.dispose() }catch{}; subChart=null }
   subChart = ec.getInstanceByDom(el) || ec.init(el)
   const sid = Number(activeSubjectId.value ?? lastDetail.value?.subjects?.[0]?.subject_id)
   const row = (lastDetail.value?.subjects || []).find(x => Number(x.subject_id) === sid)
   if (!row){ subChart.clear(); return }
   const score = Number(row.score||0), full = Number(row.full_score||0)
   const rate = full>0 ? +(score*100/full).toFixed(1) : 0
   subChart.setOption({
     title:{ text:`${row.subject_name}`, left:0, top:0, textStyle:{fontSize:14} },
     series:[{
       type:'pie', radius:['55%','80%'], startAngle:90,
       label:{ show:true, position:'center',
         formatter:`{b|${score}}/{c|${full}}\n{r|${rate}%}`,
         rich:{ b:{fontSize:22,fontWeight:700}, c:{fontSize:12,color:'#94a3b8'}, r:{fontSize:14,color:'#0ea5e9'} }
       },
       data:[ {value:score,name:'得分'}, {value:Math.max(0,full-score),name:'差距'} ]
     }],
     legend:{ show:false },
     tooltip:{}
   }, true)
 }


  // 排名：本场排名条形图
// 排名：本场排名条形图（美学统一版）
async function renderRank () {
  const el = rankRef.value
  if (!el) return

  const ec = await getEcharts()
  if (!ec) return

  if (rkChart && rkChart.getDom && rkChart.getDom() !== el) {
    try { rkChart.dispose() } catch {}
    rkChart = null
  }
  rkChart = ec.getInstanceByDom(el) || ec.init(el)

  const rows = lastDetail.value?.ranks || []
  if (!rows.length) {
    rkChart.clear()
    rkChart.setOption({
      title: {
        text: '无排名数据', left: 'center', top: 'middle',
        textStyle: { color: '#94a3b8', fontSize: 14 }
      }
    }, true)
    rkChart.resize?.()
    return
  }

  const labels = rows.map(x =>
    x.subject_id ? `${x.scope_name}-${x.subject_name}` : `${x.scope_name}-总分`
  )
  const data = rows.map(x => Number(x.rank) || 0)
  const xmax = Math.max(...data, 1)

  // 每条柱子的颜色：有科目用科目色；总分用品牌主色
  const barColors = rows.map(r =>
    r.subject_name ? colorOf(String(r.subject_name)) : '#4F46E5'
  )

  rkChart.setOption({
    animation: false,
    grid: { left: 120, right: 24, top: 32, bottom: 24 },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (params) => {
        const p = Array.isArray(params) ? params[0] : params
        return `${p.name}<br/>第 ${p.value} 名`
      }
    },
    xAxis: {
      type: 'value',
      inverse: true,               // 名次越小越靠右
      min: 0,
      max: Math.max(xmax, 1),
      splitLine: { show: true, lineStyle: { color: '#f0f2f5' } },
      axisLabel: { color: '#64748b' }
    },
    yAxis: {
      type: 'category',
      data: labels,
      axisLabel: { color: '#334155' }
    },
    series: [{
      type: 'bar',
      data: data.map((v, i) => ({
        value: v,
        itemStyle: { color: barColors[i], borderRadius: 6, opacity: 0.95 }
      })),
      barWidth: 20,                // 中等粗细
      barCategoryGap: '35%',       // 适度间距
      showBackground: true,        // 背景轨道更易读
      backgroundStyle: { color: '#F8FAFC', borderRadius: 6 },
      label: {
        show: true,
        position: 'right',
        formatter: (p) => `第 ${p.value} 名`,
        color: '#334155',
        fontSize: 11
      },
      emphasis: { focus: 'series' }
    }]
  }, true)

  rkChart.resize?.()
}



async function renderOthers () {
  const el = othersRef.value
  if (!el) return
  const echarts = await getEcharts(); if (!echarts) return

  // ✅ DOM 若变化，先释放旧实例，再重绑
  if (oChart && oChart.getDom && oChart.getDom() !== el) {
    try { oChart.dispose() } catch {}
    oChart = null
  }
  oChart = oChart || echarts.getInstanceByDom(el) || echarts.init(el)

  const myRows     = lastDetail.value.subjects || []     // 我的本场各科
  const othersRows = lastDetail.value.others   || []     // 其他学校

  if (!myRows.length && !othersRows.length) {
    oChart.setOption({ title:{ text:'无数据', left:'center', top:'middle',
      textStyle:{ color:'#94a3b8', fontSize:14 } }, series:[] }, true)
    oChart.resize?.()
    return
  }

  // 1) 我的分数：subject_name -> score
  const myScoreMap = new Map(myRows.map(r => [String(r.subject_name), Number(r.score) || 0]))

  // 2) 其他学校：school -> (subject -> score / rank)
  const scoreBySchool = new Map()
  const rankBySchool  = new Map()
  const scopeCounter  = new Map()

  for (const r of othersRows) {
    const sch  = String(r.school_name || '其他学校')
    const subj = String(r.subject_name || '')
    const sc   = Number(r.score) || 0
    const rk   = (r.rank != null && r.rank !== '') ? Number(r.rank) : null

    if (!scoreBySchool.has(sch)) scoreBySchool.set(sch, new Map())
    if (!rankBySchool.has(sch))  rankBySchool.set(sch,  new Map())

    scoreBySchool.get(sch).set(subj, sc)
    rankBySchool.get(sch).set(subj, rk)
    if (r.scope_id) scopeCounter.set(r.scope_id, (scopeCounter.get(r.scope_id) || 0) + 1)
  }

  // 3) 选择多数的“排名维度”
  let majorityScopeId = null
  if (scopeCounter.size) {
    majorityScopeId = [...scopeCounter.entries()].sort((a,b) => b[1] - a[1])[0][0]
  }

  // 我的该维度下的排名
  const myRankMap = new Map() // subject_name -> rank
  for (const r of (lastDetail.value.ranks || [])) {
    if (majorityScopeId && Number(r.scope_id) !== Number(majorityScopeId)) continue
    const subName = r.subject_id
      ? (dicts.subjects.find(s => Number(s.id) === Number(r.subject_id))?.name || r.subject_name || '')
      : '总分'
    myRankMap.set(String(subName), Number(r.rank))
  }

  // 4) X 轴科目（并集）
  const subjSet = new Set([...myScoreMap.keys()])
  for (const m of scoreBySchool.values()) for (const k of m.keys()) subjSet.add(k)
  const subjects = Array.from(subjSet)

  const MY_COLOR = '#4F46E5'
  const OTHER_COLOR = '#9CA3AF'

  // 5) 画图
  oChart.setOption({
    legend: { top: 4 },
    grid: { left: 64, right: 16, top: 36, bottom: 48 },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    xAxis: { type: 'category', data: subjects },
    yAxis: { type: 'value', splitLine: { show: true, lineStyle: { color: '#f0f2f5' } } },
    series: [
      {
        name: '我的',
        type: 'bar',
        data: subjects.map(s => myScoreMap.get(s) || 0),
        barWidth: 20,
        barGap: '20%',
        itemStyle: { color: MY_COLOR, borderRadius: [6,6,0,0], opacity: 0.95 },
        label: { show: true, position: 'top', fontSize: 11, color: '#334155' }
      },
      ...[...scoreBySchool.keys()].map(sch => ({
        name: sch,
        type: 'bar',
        data: subjects.map(s => (scoreBySchool.get(sch).get(s) || 0)),
        barWidth: 20,
        barGap: '20%',
        itemStyle: { color: OTHER_COLOR, borderRadius: [6,6,0,0], opacity: 0.75 },
        emphasis: { itemStyle: { opacity: 0.95 } }
      }))
    ]
  }, true)

  oChart.resize?.()
}



  onBeforeUnmount(() => {
    for (const c of [tChart, rChart, rkChart, oChart, cChart]) { try { c?.dispose?.() } catch {} }
    tChart = rChart = rkChart = oChart = cChart = null
  })

  watch(currentId, renderAll)
  watch(
  () => chartState.selected.slice(),
  async () => { await nextTick(); renderTrend() }
)




  // ===== 在 useStudy 内部注册 axios 拦截器（确保能访问到 lockForAuth / loadExams） =====
  if (!ax.__studyInterceptorInstalled) {
    ax.interceptors.request.use(cfg => {
      if (String(cfg.url || '').startsWith('/api/study')) {
        cfg.headers = cfg.headers || {}
        cfg.headers['Cache-Control'] = 'no-cache'
        cfg.headers['Pragma'] = 'no-cache'
        cfg.headers['x-user-id'] = DEV_UID
        cfg.params = { ...(cfg.params || {}), __uid: DEV_UID }
      }
      return cfg
    })
    ax.interceptors.response.use(
      async (resp) => {
        const url = String(resp?.config?.url || '')
        const method = String(resp?.config?.method || 'get').toLowerCase()
        const data = resp?.data
        if (resp?.status === 401) {
          await lockForAuth('401') // 内部会调用 rehydrateAfterLogin
          throw new axios.Cancel('unauthorized')
        }
        if (url.includes('/api/study/auth/status')) return resp
        if (method !== 'get' && data && typeof data === 'object' && data.authorized === false) {
          await lockForAuth('body unauthorized')
          throw new axios.Cancel('unauthorized')
        }
        return resp
      },
      async (err) => {
        if (err?.response?.status === 401) {
          await lockForAuth('401')
          return Promise.reject(new axios.Cancel('unauthorized'))
        }
        return Promise.reject(err)
      }
    )
    ax.__studyInterceptorInstalled = true
  }

  // ===== 首次装载：拉字典 + 列表 =====
  onMounted(async () => {
     const authed = await ensureStudyLogin()
   if (!authed) { locked.value = true; return }
   await rehydrateAfterLogin('mounted')
})

function selectAllTrends(){
  chartState.selected = ['total', ...dicts.subjects.map(s => String(s.id))]
  renderTrend()
}
function clearAllTrends(){
  chartState.selected = ['total']
  renderTrend()
}
// splitTotalIntoSix(totalLine, dicts.subjects, baselineByName?)
const sixSplitRows = computed(() =>
  splitTotalIntoSix(majorTotal.value, dicts.subjects, projection.value?.baseline?.by_subject)
)
// ===== 本地兜底方案（无后端时也能出结果） =====
function buildLocalProjectionFallback() {
  // —— 取当前/历史数据
  const curr = lastDetail.value || {}
  const hist = Array.isArray(curr.history) ? curr.history.slice() : []  // 升序
  const subjectsDict = Array.isArray(dicts.subjects) ? dicts.subjects : []
  const byIdName = new Map(subjectsDict.map(s => [String(s.id), String(s.name)]))

  // —— 最近 N 场窗口
  const N = Number(goalSel.windowN) || 3
  const used = hist.slice(-N)
  if (!used.length) throw new Error('没有历史考试可作为基线')

  // —— 计算基线：最近N场加权/或最新一场
  const baseMode = String(goalSel.baseMode || 'recent3_weighted')
  const weightOfIndex = (i, len) => (i + 1) // 1..len
  const baselineByName = {}

  if (baseMode === 'latest') {
    const last = used[used.length - 1]
    for (const r of (last.subjects || [])) {
      const name = String(r.subject_name || byIdName.get(String(r.subject_id)) || '')
      if (!name) continue
      baselineByName[name] = Number(r.score) || 0
    }
  } else {
    // recentN weighted
    const acc = {}   // name -> {sum, w}
    const len = used.length
    used.forEach((ex, idx) => {
      const w = weightOfIndex(idx, len)     // 1..len 递增权重
      for (const r of (ex.subjects || [])) {
        const name = String(r.subject_name || byIdName.get(String(r.subject_id)) || '')
        if (!name) continue
        const v = Number(r.score) || 0
        const t = acc[name] || { sum:0, w:0 }
        t.sum += v * w
        t.w   += w
        acc[name] = t
      }
    })
    for (const [name, t] of Object.entries(acc)) {
      baselineByName[name] = t.w > 0 ? +(t.sum / t.w).toFixed(1) : 0
    }
  }

  // —— 基线总分（按现有科目求和）
  const baselineTotal = Object.values(baselineByName).reduce((s,x)=>s+Number(x||0), 0)

  // —— 目标总分：优先目录“该专业目标总分”
  const targetTotal = Number(majorTotal.value || 0) || baselineTotal

  // —— 拆分目标到六科（含合理上限/不超满分）
  //   语数英=150，其它=100；函数会结合 baselineByName 微调中心
  const rows = splitTotalIntoSix(targetTotal, subjectsDict, baselineByName)  // [{name, full, center, low, high}]
  const targetByName = {}
  for (const r of rows) {
    // 保底不超过该科满分
    const cap = (['语文','数学','英语'].includes(r.name)) ? 150 : 100
    targetByName[r.name] = Math.min(cap, Number(r.center||0))
  }

  // —— Δ与可行度
  const deltaByName = {}
  let gainTotal = 0
  for (const name of Object.keys(targetByName)) {
    const base = Number(baselineByName[name] || 0)
    const targ = Number(targetByName[name] || base)
    const d = Math.max(0, +(targ - base).toFixed(1))
    deltaByName[name] = d
    gainTotal += d
  }
  gainTotal = +gainTotal.toFixed(1)

  const gapByName = {}
  for (const name of Object.keys(targetByName)) {
    const base = Number(baselineByName[name] || 0)
    const targ = Number(targetByName[name] || base)
    gapByName[name] = Math.max(0, +(targ - base).toFixed(1))
  }
  const gapTotal = Math.max(0, +(targetTotal - baselineTotal).toFixed(1))

  // —— 灯号（非常粗略的启发式）
  const reach = baselineTotal / (targetTotal || 1)
  const light = reach >= 0.95 ? 'green' : reach >= 0.85 ? 'yellow' : 'red'

  // —— 输出结构，保持与后端一致
  return {
    baseline: {
      total: +baselineTotal.toFixed(1),
      by_subject: baselineByName
    },
    target: {
      total: +targetTotal.toFixed(1),
      by_subject: targetByName
    },
    plan: {
      feasible: true,
      light,
      gain_total: gainTotal,
      delta_by_subject: deltaByName
    },
    gap: {
      total: gapTotal,
      by_subject: gapByName
    },
    explain: {
      base_mode: baseMode,
      strategy: goalSel.strategy || 'roi_first',
      exams_used: used.map(x => x.term_tag || x.exam_date || x.exam_id)
    }
  }
}

// ===== 目标拆解模型（合理性版：语文≤130，数学≤140，英语≤150；其余≤100） =====


// ===== 科目满分（严格版） =====
// 三科 150，其他 100；上限=满分
//const FULL150 = ['语文','数学','英语']
const CEIL = { '语文': 150, '数学': 150, '英语': 150 } // 其余默认 100
function fullOf(name){ return FULL150.includes(name) ? 150 : 100 }
function ceilOf(name){ return CEIL[name] ?? 100 }


// 区间半宽（建议范围）
function halfWidth(name){
  if (name === '数学') return 10
  if (name === '英语') return 8
  if (name === '语文') return 6
  return 6
}

// 选出 6 科（优先字典里的语数英 + 三门常见选科）
function pickSixSubjects(dictSubjects = []){
  const names = Array.isArray(dictSubjects) ? dictSubjects.map(s => String(s.name)) : []
  const core  = ['语文','数学','英语']
  const pool  = ['物理','化学','生物','历史','地理','政治']
  const res = []
  for (const c of core) res.push(c)
  for (const p of pool){
    if (res.length >= 6) break
    // 若字典里出现则优先；否则也可补齐
    if (names.includes(p) || true) res.push(p)
  }
  return res.slice(0,6)
}

/**
 * 将目标总分拆到 6 科（带“合理上限”与“基线微调”）
 * @param {number} totalLine  目标总分（例如 649）
 * @param {Array}  dictSubjects  科目字典（含 name），用于确定 6 科名单
 * @param {Object} baselineByName 可选，{科目名: 当前/基线分}，用于微调区间
 * @returns Array<{name, full, center, low, high}>
 */
function splitTotalIntoSix(totalLine, dictSubjects = [], baselineByName = null){
  const T = Number(totalLine || 0)
  if (!Number.isFinite(T) || T <= 0) return []

  const subjects = pickSixSubjects(dictSubjects) // 长度 6
  const fulls = subjects.map(n => fullOf(n))
  const ceils = subjects.map(n => ceilOf(n))
  const sumFull = fulls.reduce((s,x)=>s+x,0) || 750
  const ratio = T / sumFull

  // 1) 初始中心：按比例映射并套“合理上限”
  let centers = subjects.map((name, i) => {
    const c = Math.round(fulls[i] * ratio)
    return Math.min(c, ceils[i])
  })

  // 2) 回收/分配，使 ∑center ≈ T
  const sum = centers.reduce((s,x)=>s+x,0)
  let delta = Math.round(T - sum)

  if (delta !== 0){
    // 上调优先级（有“头寸”的科目）：英语 > 其他三科 > 数学 > 语文
    const others = subjects.filter(n => !['语文','数学','英语'].includes(n))
    const orderUp   = ['英语', ...others, '数学', '语文']
    const orderDown = ['英语', ...others, '数学', '语文'] // 下调同序（让高可得先让分）

    const idxOf = (name) => subjects.findIndex(n => n === name)

    if (delta > 0){
      // 需要补分：按优先级向“有上限余量”的科目递增分
      while (delta > 0){
        let moved = false
        for (const name of orderUp){
          const i = idxOf(name)
          if (i < 0) continue
          if (centers[i] < ceils[i]) {
            centers[i] += 1
            delta -= 1
            moved = true
            if (delta <= 0) break
          }
        }
        if (!moved) break // 无可再分配余量
      }
    } else {
      // 需要降分：按优先级从中心较高处微降
      delta = -delta
      while (delta > 0){
        let moved = false
        for (const name of orderDown){
          const i = idxOf(name)
          if (i < 0) continue
          if (centers[i] > 0){
            centers[i] -= 1
            delta -= 1
            moved = true
            if (delta <= 0) break
          }
        }
        if (!moved) break
      }
    }
  }

  // 3) 形成建议区间；结合基线微调（30% 漂移）
  const rows = subjects.map((name, i) => {
    const full = fulls[i]
    const center0 = centers[i]
    let center = center0
    let low = Math.max(0, center - halfWidth(name))
    let high = Math.min(full, center + halfWidth(name))

    const base = baselineByName && Number(baselineByName[name])
    if (Number.isFinite(base)){
      // 向基线方向微调 30%
      const drift = Math.round((base - center) * 0.3)
      center = Math.min(full, Math.max(0, center + drift))
      low = Math.max(0, center - halfWidth(name))
      high = Math.min(full, center + halfWidth(name))
      // 保证基线落区间内，且不过满分
      if (base < low)  low  = Math.max(0, base - 2)
      if (base > high) high = Math.min(full, base + 2)
    }

    if (low > high) [low, high] = [high, low]
    return { name, full, center, low, high }
  })

  return rows
}

/* ===== 末尾 watch：在 lastDetail/ui 初始化之后再注册，避免 TDZ ===== */

// 历史变化 → 重绘“每科多场曲线”
watch(() => lastDetail.value?.history, async () => {
  await nextTick()
  renderSubjectTrends()
})

// 本场科目列表变化 → 重绘
watch(
  () => (lastDetail.value?.subjects || []).map(s => s.subject_id).join(','),
  async () => {
    await nextTick()
    renderSubjectTrends()
  }
)

// 切换到会重建 DOM 的分区（概览/全局分析）→ 补绘
watch(() => ui.section, async (sec) => {
  if (sec === 'global' || sec === 'overview') {
    await nextTick()
    renderSubjectTrends()
  }
  // 🔹 新增：切到“排名趋势”时，等 DOM 挂好后再画一次
  if (sec === 'ranks') {
    await nextTick()
    renderRankTrends()
  }
})
async function onGenPlanClick(e){
  e?.preventDefault?.(); e?.stopPropagation?.()
  if (projLoading.value) return
  try {
    await previewProjection()      // ✅ 一定要 await
  } catch (err) {
    alert(err?.message || '生成方案失败')
  }
}
// 根据 lastDetail.history 直接算出“排名趋势”
// scopeName 为 chips 上的文案：班级排名 / 年段排名 / 全校排名 / 全市排名
async function loadRankTrend(scopeName) {
  const label = scopeName || rankScopeSel.value || '年段排名'
  rankScopeSel.value = label

  // 1）从字典里找到对应 scope_id（尽量模糊匹配一下）
  const scopes = Array.isArray(dicts.scopes) ? dicts.scopes : []
  const hit = scopes.find(s =>
    String(s.name) === label ||
    String(s.name).includes(label.replace('排名', ''))
  )
  const scopeId = hit ? Number(hit.id) : null

  // 2）拿全部历史考试（selectExam 里已经 buildHistory 写进 lastDetail.history）
  const hist = Array.isArray(lastDetail.value?.history)
    ? lastDetail.value.history
    : []

  if (!hist.length) {
    rankTrendRaw.value = []
    return
  }

  // 3）按 subject 聚合：subject_id -> { subject_id, subject_name, points:[] }
  const bySubject = new Map()

  for (const ex of hist) {
    const examLabel = ex.term_tag || ex.exam_date || ''
    const ranks = Array.isArray(ex.ranks) ? ex.ranks : []
    const subs  = Array.isArray(ex.subjects) ? ex.subjects : []

    for (const sRow of subs) {
      const sid = Number(sRow.subject_id)
      if (!sid) continue
      const name = String(sRow.subject_name || '')
      if (!name) continue

      // 在本场考试里，找这个科目在“指定维度(scopeId)”下的那条排名
      let rr = null
      if (scopeId != null) {
        rr = ranks.find(r =>
          Number(r.subject_id) === sid &&
          Number(r.scope_id) === scopeId
        )
      } else {
        // 没找到对应维度，就退而求其次：该科目所有排名里 total 最大的那条
        const same = ranks.filter(r => Number(r.subject_id) === sid)
        if (same.length) {
          rr = same.reduce(
            (a, b) =>
              (Number(a.total || 0) >= Number(b.total || 0) ? a : b)
          )
        }
      }
      if (!rr || !Number.isFinite(Number(rr.rank))) continue

      let rec = bySubject.get(sid)
      if (!rec) {
        rec = { subject_id: sid, subject_name: name, points: [] }
        bySubject.set(sid, rec)
      }
      rec.points.push({
        exam_id:   ex.exam_id,
        term_tag:  examLabel,
        exam_date: ex.exam_date || '',
        rank:      Number(rr.rank),
        total:     Number(rr.total) || 0,
        score:     Number(sRow.score) || 0,
        full_score:Number(sRow.full_score) || 0
      })
    }
  }

  // 4）每个科目的 points 按时间升序排一下
  for (const rec of bySubject.values()) {
    rec.points.sort(
      (a, b) =>
        new Date(a.exam_date || 0).getTime() -
        new Date(b.exam_date || 0).getTime()
    )
  }

  // 5）写进 rankTrendRaw，并按“语数英→理科→文科”排序一下
  rankTrendRaw.value = Array.from(bySubject.values())
    .filter(s => s.points && s.points.length)
    .sort(
      (a, b) =>
        subjectOrderIndex(String(a.subject_name || '')) -
        subjectOrderIndex(String(b.subject_name || ''))
    )

  await nextTick()
  await renderRankTrends()
}
// 把 rankTrendRaw 画成“每科一张名次折线图”
// 把 rankTrendRaw 画成“每科一张名次折线图（或大圆点）”
async function renderRankTrends() {
  const ec = await getEcharts()
  if (!ec) return

  const list = rankTrendSubjects.value
  if (!list.length) {
    // 没数据时：如果有容器就显示一个“暂无数据”占位
    for (const [, el] of rankTrendRefs) {
      if (!el) continue
      const chart = ec.getInstanceByDom(el) || ec.init(el)
      chart.clear()
      chart.setOption({
        title: {
          text: '暂无该维度的历史排名数据',
          left: 'center',
          top: 'middle',
          textStyle: { color: '#9ca3af', fontSize: 12 }
        }
      }, true)
    }
    return
  }

  for (const s of list) {
    const el = rankTrendRefs.get(s.subject_id)
    if (!el) continue

    let chart = el.__rankChart__
    if (chart && chart.getDom && chart.getDom() !== el) {
      try { chart.dispose() } catch {}
      chart = null
    }
    chart = chart || ec.getInstanceByDom(el) || ec.init(el)
    el.__rankChart__ = chart

    const pts = s.points || []
    if (!pts.length) continue

    const xLabels = pts.map(p => p.term_tag || p.exam_date || '')

    // 计算当前科目历史名次区间，用来压缩纵轴
    let minRank = Infinity
    let maxRank = -Infinity
    for (const p of pts) {
      const r = Number(p.rank)
      if (!Number.isFinite(r)) continue
      if (r < minRank) minRank = r
      if (r > maxRank) maxRank = r
    }
    if (!Number.isFinite(minRank)) {
      minRank = 1
      maxRank = 10
    }

    // 给一点上下缓冲，不要顶到边缘
    const span = Math.max(5, maxRank - minRank)
    const padding = Math.round(span * 0.2)
    const yMin = Math.max(1, minRank - padding)
    const yMax = maxRank + padding

    const seriesData = pts.map(p => ({
      value: p.rank || 0,
      exam:  p.term_tag || p.exam_date || '',
      rank:  p.rank || 0,
      total: p.total || 0,
      score: p.score || 0,
      full:  p.full_score || 0
    }))

    const hasLine = pts.length > 1   // 只有一场考试就不要画线和面积

    chart.setOption({
      animation: false,
      grid: { left: 40, right: 12, top: 10, bottom: 30 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        axisPointer: { type: 'line' },
        formatter(params) {
          const d = params && params[0] && params[0].data
          if (!d) return ''
          const rankStr  = d.total ? `${d.rank}/${d.total}` : `${d.rank}`
          const scoreStr = d.full ? `${d.score}/${d.full}` : `${d.score}`
          return [
            `<b>${d.exam}</b>`,
            `名次：第 ${rankStr} 名`,
            `分数：${scoreStr}`
          ].join('<br/>')
        }
      },
      xAxis: {
        type: 'category',
        data: xLabels,
        axisLabel: { rotate: 30, color: '#9ca3af', fontSize: 11 },
        axisLine: { lineStyle: { color: '#e5e7eb' } },
        axisTick: { show: false }
      },
      yAxis: {
        type: 'value',
        inverse: true,          // 名次 1 在最上面
        min: yMin,
        max: yMax,
        // 不要那么多刻度，最多 4~5 个
        splitNumber: 4,
        axisLabel: {
          color: '#9ca3af',
          fontSize: 11,
          formatter: v => Math.round(v)
        },
        axisLine: { show: false },
        splitLine: {
          show: true,
          lineStyle: { color: '#f1f5f9' }
        }
      },
      series: [{
        name: s.subject_name || '',
        type: 'line',
        smooth: true,
        data: seriesData,
        symbol: 'circle',
        symbolSize:  hasLine ? 6 : 9,        // 只有一个点时放大一点
        lineStyle:   { width: hasLine ? 2.5 : 0 },
        areaStyle:   hasLine ? { opacity: 0.08 } : undefined,
        itemStyle:   { borderWidth: 2, borderColor: '#fff' },
        label: {
          show: true,
          formatter: p => {
            // 只在“最后一个点”上显示文本：第 xx 名
            if (p.dataIndex !== seriesData.length - 1) return ''
            const r = p.data && p.data.rank
            return r ? `第 ${r} 名` : ''
          },
          position: 'top',
          color: '#0f172a',
          fontSize: 11,
          padding: [2, 4],
          backgroundColor: '#f9fafb',
          borderRadius: 4,
          borderWidth: 0.5,
          borderColor: '#e5e7eb'
        }
      }]
    }, true)

    chart.resize?.()
  }
}



  // ===== 对外导出 =====
return {
  // 登录锁定
  locked, lockForAuth,

  // UI
  isMobile, drawerOpen,

  // 字典/列表
  dicts, filters, exams, currentId, typeName,
  loadDicts, loadExams, selectExam, saving,

  // 编辑
  editing, form, startNew, cancelEdit, saveExam, removeExam, deleteFromList,
  addSubjectRow, addRanking, onSubjectChange, onFullScoreInput,

  // 图表 + 分析
  chartState, trendRef, radarRef, rankRef, othersRef, compareRef,
  renderTrend, analysisRows,
  // ✅ 在这里补「排名趋势」相关导出
  // ✅ 新增：排名趋势相关
  rankScopeOptions,
  rankScopeSel,
  rankTrendSubjects,
  loadRankTrend,
  collectRankTrendRef,
  renderRankTrends,
  // loadRankTrend, renderRankTrends 已经在上面导出过，就不用重复了
  // 兼容导出
  ensureStudyLogin,

  // 全局控制
  ui, switchSection, subjectChips, toggleSubject,
  openSubjectSheet, toggleType, toggleCompare, refreshChartsByMode,

  // 细项
  itemEditor, openItems, addItemRow, removeItemRow, saveItems, itemRate, calcItemSums,
  previewProjection,
  // 目标院校
  targets, goalSel, projection, projLoading, projErr,
  loadTargets, previewProjection, lightStyle,colorOf,
  projSaving, projRuns, saveCurrentProjection,
  projectionSummary, projectionRows,
 kpis, prettyProjectionRows, barPct, lightLabel, fix1,
  // 提分参数
  assumps, assumpLoading, assumpSaving,
  loadAssumps, saveAssumpRow, deleteAssumpRow, addAssumpRow,
  collectTrendRef, renderSubjectTrends,
  // 目录下拉 & 选中结果
  catalog, schoolSel, majorSel, majorTotal, loadTargetCatalog,
// 概览小环相关
collectSubjectRef, renderSubjectSummaries,
  // 其它
  editExam, lastDetail, subjectMetaById, computeSubjectMeta,
  splitTotalIntoSix,onGenPlanClick,
  examSummaryRef, subjectSummaryRef, activeSubjectId, setActiveSubject,
  onClickStartNew,onClickGlobal,
  previewPlanByGoalId, savePreviewRun, getProjectionRows, getProjectionSummary
}


}
