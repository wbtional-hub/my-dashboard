import { computed, reactive, ref } from 'vue'
import axios from 'axios'
import {
  buildPositionReviewDigest,
  ensureSharedPositionLots,
  formatPercent,
  formatPrice,
  getLotActionAdvice,
  normalizePositionLotGroups
} from './positionLots.shared'

export const REVIEW_REMINDER = '严禁下跌补仓保住本金'
export const REVIEW_PRINCIPLES = [
  '严禁下跌补仓保住本金',
  '先保护本金，再考虑盈利',
  '小亏要认，大亏要防',
  '盈利回撤必须处理',
  '止盈靠纪律，不靠幻想'
]

export const isMobile = ref(false)
function updateIsMobile() {
  isMobile.value = window.matchMedia('(max-width: 992px)').matches
}
if (typeof window !== 'undefined') {
  updateIsMobile()
  window.addEventListener('resize', updateIsMobile, { passive: true })
}
export function disposeResponsive() {
  try { window.removeEventListener('resize', updateIsMobile) } catch {}
}

export const loading = ref(false)
export const saving = ref(false)
export const snapshotLoading = ref(false)
export const reviewLoading = ref(false)
export const calendarLoading = ref(false)
export const actionListLoading = ref(false)
export const error = ref('')
export const today = ref(formatLocalDate())
export const weekdays = ['日', '一', '二', '三', '四', '五', '六']
export const snapshot = ref([])
export const snapshotSummary = ref({ stock_count: 0, lot_count: 0, total_qty_remaining: 0 })
export const latestQuoteDate = ref('')
export const aiResult = ref('')
export const stockNameLibrary = ref([])
export const currentMonth = ref(today.value.slice(0, 7))
export const reviewDateMarks = ref([])
export const buyDateMarks = ref([])
export const sellDateMarks = ref([])
export const actionDateMarks = ref([])
export const actionList = ref([])
export const accountOverview = ref({
  total_capital: null,
  cash_amount: null,
  financing_amount: null,
  market_value: null,
  suggested_position: null,
  actual_position: null,
  summary_position: null,
  lots_remaining: null,
  has_position_mismatch: false
})

const CAPITAL_MIN_ALERT_LINE = 200000
const CAPITAL_STAGE_STEP = 50000
const CAPITAL_MIN_TARGET = 250000

export const marketStatusOptions = ['强', '偏强', '震荡', '偏弱', '弱']
export const profitEffectOptions = ['好', '一般', '差']
export const marketStyleOptions = ['趋势', '题材', '轮动', '混乱']
export const mainSectorOptions = ['机器人', '算力', 'AI应用', '半导体', '医药', '军工', '消费', '券商', '新能源', '低空经济']
export const difficultyOptions = ['好做', '一般', '难做']
export const actionTypeOptions = ['买入', '卖出', '持有观察']
export const reasonOptions = ['突破', '回踩', '低吸', '情绪', '不清楚']
export const positionLevelOptions = ['低位', '中位', '高位', '不清楚']
export const resultEvalOptions = ['正确', '一般', '错误']
export const errorTagOptions = ['追高', '卖飞', '死扛', '冲动', '仓位重', '节奏错']
export const stageOptions = ['低位', '启动', '主升', '高位', '破位']
export const trendOptions = ['向上', '震荡', '走弱']
export const actionAdviceOptions = ['持有', '减仓', '观察', '防守']
export const biggestErrorOptions = ['追高', '死扛', '卖飞', '仓位重', '节奏错', '临盘冲动', '没有明显错误']
export const correctActionOptions = ['空仓等待', '执行纪律', '卖点果断', '仓位克制', '聚焦主线']
export const planTypeOptions = ['进攻', '试错', '观察', '防守']
export const positionStrategyOptions = ['加仓', '保持', '降仓']
export const quickOperationButtons = [
  { label: '买入', action_type: '买入', reason: '突破', result_eval: '一般' },
  { label: '卖出', action_type: '卖出', reason: '不清楚', result_eval: '一般' },
  { label: '加仓', action_type: '买入', reason: '回踩', result_eval: '一般' },
  { label: '减仓', action_type: '卖出', reason: '不清楚', result_eval: '一般' },
  { label: '持有', action_type: '持有观察', reason: '不清楚', result_eval: '一般' },
  { label: '清仓', action_type: '卖出', reason: '不清楚', result_eval: '正确' }
]
export const quickJudgeButtons = ['继续持有', '减仓', '止损', '清仓']

export const form = reactive({
  id: null,
  review_date: today.value,
  market_status: '',
  profit_effect: '',
  market_style: '',
  main_sector: [],
  difficulty: '',
  operations: [],
  position_judges: [],
  insight: '',
  biggest_error: '',
  biggest_error_note: '',
  correct_action: '',
  plan_type: '',
  position_strategy: '',
  allow_new_position: false,
  focus_sector: [],
  focus_stocks: []
})

function formatLocalDate(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}
function normalizeReviewDateInput(v) {
  const s = String(v || '').trim()
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/)
  return m ? m[1] : formatLocalDate()
}
function normalizeMonthInput(v) {
  const s = String(v || '').trim()
  const m = s.match(/^(\d{4}-\d{2})/)
  return m ? m[1] : formatLocalDate().slice(0, 7)
}
function formatMonthLabel(monthStr) {
  const [y, m] = normalizeMonthInput(monthStr).split('-')
  return `${Number(y)}年${Number(m)}月`
}
function getWeekText(dateStr) {
  const [y, m, d] = normalizeReviewDateInput(dateStr).split('-').map(Number)
  const weekMap = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  return weekMap[new Date(y, m - 1, d).getDay()]
}
function shiftMonth(monthStr, offset) {
  const [y, m] = normalizeMonthInput(monthStr).split('-').map(Number)
  const date = new Date(y, m - 1 + offset, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}
function buildCalendarCells(monthStr, selectedDate, reviewDates, buyDates, sellDates, actionDates) {
  const month = normalizeMonthInput(monthStr)
  const [year, mon] = month.split('-').map(Number)
  const firstDay = new Date(year, mon - 1, 1)
  const firstWeekday = firstDay.getDay()
  const daysInMonth = new Date(year, mon, 0).getDate()
  const cells = []
  const reviewSet = new Set(reviewDates || [])
  const buySet = new Set(buyDates || [])
  const sellSet = new Set(sellDates || [])
  const actionMap = new Map((actionDates || []).map(item => [item.date, item]))
  const selected = normalizeReviewDateInput(selectedDate)
  const todayStr = formatLocalDate()

  for (let i = 0; i < firstWeekday; i += 1) {
    cells.push({ key: `empty-head-${i}`, date: '', label: '', inMonth: false, isToday: false, isSelected: false, hasReview: false, hasBuy: false, hasSell: false, tooltip: '' })
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateStr = `${month}-${String(day).padStart(2, '0')}`
    const hasReview = reviewSet.has(dateStr)
    const hasBuy = buySet.has(dateStr)
    const hasSell = sellSet.has(dateStr)
    const actionInfo = actionMap.get(dateStr) || null
    const tips = [dateStr]
    if (hasReview) tips.push('✔ 已复盘')
    if (hasBuy) tips.push('✔ 有买入')
    if (hasSell) tips.push('✔ 有卖出')
    if (actionInfo) tips.push(`✔ 动作提醒 ${actionInfo.level === 'high' ? '高优先级' : actionInfo.level === 'medium' ? '中优先级' : '低优先级'}`)
    cells.push({
      key: dateStr,
      date: dateStr,
      label: String(day),
      inMonth: true,
      isToday: dateStr === todayStr,
      isSelected: dateStr === selected,
      hasReview,
      hasBuy,
      hasSell,
      hasAction: !!actionInfo,
      actionLevel: actionInfo?.level || '',
      actionStrength: actionInfo?.strength || '',
      actionCount: actionInfo?.count || 0,
      tooltip: tips.join('\n')
    })
  }
  while (cells.length % 7 !== 0) {
    const idx = cells.length
    cells.push({ key: `empty-tail-${idx}`, date: '', label: '', inMonth: false, isToday: false, isSelected: false, hasReview: false, hasBuy: false, hasSell: false, tooltip: '' })
  }
  return cells
}
function num(v, def = 0) {
  const n = Number(v)
  return Number.isFinite(n) ? n : def
}
function formatCapitalStageLabel(amount) {
  const value = Number(amount)
  if (!Number.isFinite(value)) return '-'
  return `${Math.round(value / 10000)}万`
}
function formatMoneyDisplay(amount) {
  const value = Number(amount)
  if (!Number.isFinite(value)) return '-'
  return value.toLocaleString()
}
function formatWanDisplay(amount, digits = 1) {
  const value = Number(amount)
  if (!Number.isFinite(value)) return '-'
  return `${(value / 10000).toFixed(digits)}万`
}
function addPrefix(code = '') {
  const raw = String(code).trim().toLowerCase().replace(/^(sh|sz)/, '')
  if (!/^\d{6}$/.test(raw)) return String(code || '')
  return raw.startsWith('6') ? `sh${raw}` : `sz${raw}`
}
function deepClone(v) {
  return JSON.parse(JSON.stringify(v))
}
function toast(type, text) {
  window?.$toast?.[type]?.(text)
}

function createOperation(item = {}) {
  return {
    stock_name: item.stock_name || '',
    action_type: item.action_type || '',
    reason: item.reason || '',
    position_level: item.position_level || '',
    result_eval: item.result_eval || '',
    error_tags: Array.isArray(item.error_tags) ? [...item.error_tags] : []
  }
}
function createPositionJudge(item = {}) {
  return {
    stock_name: item.stock_name || '',
    stock_code: addPrefix(item.stock_code || ''),
    buy_reason: item.buy_reason || '',
    sell_reason: item.sell_reason || '',
    stage: item.stage || '',
    trend: item.trend || '',
    action_advice: item.action_advice || '',
    weekly_drop_pct: item.weekly_drop_pct == null ? null : num(item.weekly_drop_pct, null),
    bear_market_flag: !!item.bear_market_flag,
    system_advice: item.system_advice || ''
  }
}

export const snapshotStockOptions = computed(() =>
  snapshot.value.map(item => ({
    stock_name: item.stock_name,
    stock_code: item.stock_code
  }))
)

export const operationStockSuggestions = computed(() => {
  const map = new Map()
  for (const item of snapshotStockOptions.value) {
    const key = String(item.stock_name || '').trim()
    if (key && !map.has(key)) map.set(key, { stock_name: key, stock_code: item.stock_code || '' })
  }
  for (const item of stockNameLibrary.value) {
    const key = String(item.stock_name || '').trim()
    if (key && !map.has(key)) map.set(key, { stock_name: key, stock_code: item.stock_code || '' })
  }
  return Array.from(map.values())
})
export const monthLabel = computed(() => formatMonthLabel(currentMonth.value))
export const calendarMonthSummary = computed(() => ({
  reviewCount: reviewDateMarks.value.length,
  buyCount: buyDateMarks.value.length,
  sellCount: sellDateMarks.value.length,
  actionCount: actionDateMarks.value.length,
  highActionCount: actionDateMarks.value.filter(item => item.level === 'high').length
}))
export const selectedDateTitle = computed(() => {
  const dateStr = normalizeReviewDateInput(form.review_date)
  const [y, m, d] = dateStr.split('-').map(Number)
  return `${y}年${m}月${d}日  ${getWeekText(dateStr)}`
})
export const calendarDays = computed(() =>
  buildCalendarCells(currentMonth.value, form.review_date, reviewDateMarks.value, buyDateMarks.value, sellDateMarks.value, actionDateMarks.value)
)

export const actionListInsight = computed(() => {
  const highCount = actionList.value.filter(item => item.action_level === 'high').length
  const mediumCount = actionList.value.filter(item => item.action_level === 'medium').length
  const lowCount = actionList.value.filter(item => item.action_level === 'low').length

  let tone = '今日暂无需要强制执行的动作提醒，可继续按计划完成复盘。'
  if (highCount > 0) tone = `当前有 ${highCount} 项高优先级动作，请先处理防守、止损或退出，不要迟疑。`
  else if (mediumCount > 0) tone = `当前有 ${mediumCount} 项中优先级动作，建议尽快完成减仓、锁盈或仓位调整。`
  else if (lowCount > 0) tone = `当前有 ${lowCount} 项低优先级动作，建议持续观察并保持跟踪。`

  return {
    highCount,
    mediumCount,
    lowCount,
    tone,
    totalCount: actionList.value.length
  }
})

function getActionPriorityRank(level) {
  if (level === 'high') return 3
  if (level === 'medium') return 2
  return 1
}

export const visibleActionList = computed(() =>
  [...actionList.value]
    .sort((a, b) => {
      const levelDiff = getActionPriorityRank(b.action_priority || b.action_level) - getActionPriorityRank(a.action_priority || a.action_level)
      if (levelDiff !== 0) return levelDiff
      return String(a.stock_name || '').localeCompare(String(b.stock_name || ''), 'zh-Hans-CN')
    })
    .slice(0, 3)
)

export function getCapitalAlertState(totalCapital) {
  const capital = Number(totalCapital)
  if (!Number.isFinite(capital)) {
    return {
      hasData: false,
      targetCapital: null,
      lowerBound: null,
      level: 'safe',
      progress: null,
      title: '等待资金数据',
      message: '补充账户数据后显示总资金阶段预警',
      badgeText: '待录入',
      stageText: '',
      iconType: 'none',
      iconSymbol: '',
      textColor: '#163d74',
      badgeColor: '#163d74',
      badgeBgColor: '#edf4ff',
      badgeBorderColor: 'rgba(22, 61, 116, 0.16)',
      panelBgColor: '#f8fbff',
      panelBorderColor: 'rgba(22, 61, 116, 0.12)'
    }
  }

  if (capital < CAPITAL_MIN_ALERT_LINE) {
    return {
      hasData: true,
      targetCapital: CAPITAL_MIN_TARGET,
      lowerBound: CAPITAL_MIN_ALERT_LINE,
      level: 'critical',
      progress: null,
      title: '最低预警线失守',
      message: '总资金已低于 20 万，必须进入强防守状态',
      badgeText: '最低预警线失守',
      stageText: '最低安全线 20万',
      iconType: 'critical',
      iconSymbol: '!',
      textColor: '#b42318',
      badgeColor: '#b42318',
      badgeBgColor: '#fff1f0',
      badgeBorderColor: 'rgba(180, 35, 24, 0.18)',
      panelBgColor: '#fff6f5',
      panelBorderColor: 'rgba(180, 35, 24, 0.14)'
    }
  }

  const targetCapital = Math.max(CAPITAL_MIN_TARGET, Math.ceil(capital / CAPITAL_STAGE_STEP) * CAPITAL_STAGE_STEP)
  const lowerBound = targetCapital - CAPITAL_STAGE_STEP
  const progress = Math.max(0, Math.min((capital - lowerBound) / CAPITAL_STAGE_STEP, 1))
  const targetLabel = `目标 ${formatCapitalStageLabel(targetCapital)}`
  const stageText = `阶段区间 ${formatCapitalStageLabel(lowerBound)} ~ ${formatCapitalStageLabel(targetCapital)}`

  if (progress < 0.2) {
    return {
      hasData: true,
      targetCapital,
      lowerBound,
      level: 'danger',
      progress,
      title: '阶段成果预警',
      message: '已接近本阶段失守区，应提高防守意识',
      badgeText: '阶段成果预警',
      stageText,
      iconType: 'danger',
      iconSymbol: '!',
      textColor: '#c2410c',
      badgeColor: '#c2410c',
      badgeBgColor: '#fff3eb',
      badgeBorderColor: 'rgba(194, 65, 12, 0.18)',
      panelBgColor: '#fff8f3',
      panelBorderColor: 'rgba(194, 65, 12, 0.14)'
    }
  }

  if (progress < 0.4) {
    return {
      hasData: true,
      targetCapital,
      lowerBound,
      level: 'warning',
      progress,
      title: '接近本阶段下沿',
      message: '建议留意资金回撤，优先守住当前资金台阶',
      badgeText: '接近阶段下沿',
      stageText,
      iconType: 'warning',
      iconSymbol: '!',
      textColor: '#b45309',
      badgeColor: '#b45309',
      badgeBgColor: '#fff7e8',
      badgeBorderColor: 'rgba(180, 83, 9, 0.18)',
      panelBgColor: '#fffaf2',
      panelBorderColor: 'rgba(180, 83, 9, 0.14)'
    }
  }

  return {
    hasData: true,
    targetCapital,
    lowerBound,
    level: 'safe',
    progress,
    title: targetLabel,
    message: '当前处于本阶段安全区',
    badgeText: targetLabel,
    stageText,
    iconType: 'none',
    iconSymbol: '',
    textColor: '#10233f',
    badgeColor: '#163d74',
    badgeBgColor: '#edf4ff',
    badgeBorderColor: 'rgba(22, 61, 116, 0.14)',
    panelBgColor: '#f8fbff',
    panelBorderColor: 'rgba(22, 61, 116, 0.12)'
  }
}

export function getPositionRiskState(cash, marketValue) {
  const cashAmount = Number(cash)
  const currentMarketValue = Number(marketValue)
  const totalCapital = (Number.isFinite(cashAmount) ? cashAmount : 0) + (Number.isFinite(currentMarketValue) ? currentMarketValue : 0)
  const positionRatio = totalCapital > 0 ? currentMarketValue / totalCapital : 0

  if (totalCapital <= 0) {
    return {
      level: 'safe',
      positionRatio: 0,
      title: '仓位安全',
      message: '补充现金与市值后可显示仓位风险',
      badgeText: '待录入',
      color: '#163d74',
      badgeBgColor: '#edf4ff',
      badgeBorderColor: 'rgba(22, 61, 116, 0.14)'
    }
  }

  if (positionRatio >= 0.8) {
    return {
      level: 'danger',
      positionRatio,
      title: '仓位过高',
      message: '当前仓位暴露偏大，应优先控制回撤与集中风险',
      badgeText: '仓位过高',
      color: '#c2410c',
      badgeBgColor: '#fff1eb',
      badgeBorderColor: 'rgba(194, 65, 12, 0.18)'
    }
  }

  if (positionRatio >= 0.6) {
    return {
      level: 'warning',
      positionRatio,
      title: '仓位偏高',
      message: '当前仓位已偏高，若资金回撤需更快切回防守',
      badgeText: '仓位偏高',
      color: '#b45309',
      badgeBgColor: '#fff7e8',
      badgeBorderColor: 'rgba(180, 83, 9, 0.18)'
    }
  }

  if (positionRatio >= 0.3) {
    return {
      level: 'normal',
      positionRatio,
      title: '仓位正常',
      message: '当前仓位处于常规区间，可继续按计划管理风险',
      badgeText: '仓位正常',
      color: '#163d74',
      badgeBgColor: '#eef5ff',
      badgeBorderColor: 'rgba(22, 61, 116, 0.14)'
    }
  }

  return {
    level: 'safe',
    positionRatio,
    title: '仓位安全',
    message: '当前现金缓冲较充足，仓位风险较低',
    badgeText: '仓位安全',
    color: '#1d4ed8',
    badgeBgColor: '#eff6ff',
    badgeBorderColor: 'rgba(29, 78, 216, 0.14)'
  }
}

export function getOverallRiskState(capitalState, positionState) {
  if (capitalState?.level === 'critical') {
    return {
      overallLevel: 'critical',
      overallText: '最低预警，必须防守',
      actionText: '先保护本金，暂停进攻，优先压降风险暴露。'
    }
  }

  if (capitalState?.level === 'danger' && positionState?.positionRatio >= 0.8) {
    return {
      overallLevel: 'danger',
      overallText: '接近阶段失守且仓位过高，应优先降低风险',
      actionText: '先减仓或收缩风险敞口，守住当前资金台阶。'
    }
  }

  if (capitalState?.level === 'warning' && positionState?.positionRatio >= 0.6) {
    return {
      overallLevel: 'warning',
      overallText: '资金接近阶段下沿，仓位偏高，需提高警惕',
      actionText: '减少回撤容忍度，控制仓位与节奏。'
    }
  }

  if (capitalState?.level === 'danger') {
    return {
      overallLevel: 'danger',
      overallText: '资金已接近本阶段失守区，应优先防守',
      actionText: '先守资金台阶，再考虑后续目标。'
    }
  }

  if (positionState?.level === 'danger') {
    return {
      overallLevel: 'danger',
      overallText: '仓位过高，需优先控制回撤风险',
      actionText: '适度降低仓位，避免风险集中。'
    }
  }

  if (capitalState?.level === 'warning' || positionState?.level === 'warning') {
    return {
      overallLevel: 'warning',
      overallText: '状态偏紧，需提高风险意识',
      actionText: '盯住仓位与回撤，不要放松纪律。'
    }
  }

  return {
    overallLevel: 'safe',
    overallText: '状态正常',
    actionText: '当前结构平稳，继续按计划执行。'
  }
}

export function getPositionMismatchState(summaryPosition, lotsRemaining, capitalState, positionState) {
  const summary = Number(summaryPosition)
  const lots = Number(lotsRemaining)
  const dataMismatch = Number.isFinite(summary) && Number.isFinite(lots) && Math.abs(summary - lots) > 0.0001
  const structureMismatch = ['warning', 'danger'].includes(capitalState?.level) && (positionState?.positionRatio || 0) >= 0.8

  if (dataMismatch) {
    return {
      hasPositionMismatch: true,
      summaryPosition: summary,
      lotsRemaining: lots,
      mismatchType: 'data',
      level: 'danger',
      mismatchText: '持仓汇总与分笔剩余不一致，请检查数据同步',
      detailText: '仓位数据存在差异，建议优先核对仓位汇总与分笔剩余。'
    }
  }

  if (structureMismatch) {
    return {
      hasPositionMismatch: true,
      summaryPosition: Number.isFinite(summary) ? summary : null,
      lotsRemaining: Number.isFinite(lots) ? lots : null,
      mismatchType: 'structure',
      level: 'warning',
      mismatchText: '当前资金已接近阶段保护区，但仓位仍偏高',
      detailText: '当前仓位与防守需求不一致，应提高警惕。'
    }
  }

  return {
    hasPositionMismatch: false,
    summaryPosition: Number.isFinite(summary) ? summary : null,
    lotsRemaining: Number.isFinite(lots) ? lots : null,
    mismatchType: '',
    level: 'safe',
    mismatchText: '',
    detailText: ''
  }
}

export const formattedTotalCapital = computed(() => (
  accountOverview.value.total_capital == null ? '-' : Number(accountOverview.value.total_capital).toLocaleString()
))

export const capitalAlertState = computed(() => (
  accountOverview.value.total_capital == null
    ? getCapitalAlertState(null)
    : getCapitalAlertState(accountOverview.value.total_capital)
))

export const positionRiskState = computed(() => (
  getPositionRiskState(accountOverview.value.cash_amount, accountOverview.value.market_value)
))

export const overallRiskState = computed(() => (
  getOverallRiskState(capitalAlertState.value, positionRiskState.value)
))

export const positionMismatchState = computed(() => (
  getPositionMismatchState(
    accountOverview.value.summary_position,
    accountOverview.value.lots_remaining,
    capitalAlertState.value,
    positionRiskState.value
  )
))

export const tradingCockpitState = computed(() => {
  const totalCapital = num(accountOverview.value.total_capital, NaN)
  const cashAmount = num(accountOverview.value.cash_amount, NaN)
  const marketValue = num(accountOverview.value.market_value, NaN)
  const targetCapital = capitalAlertState.value.targetCapital
  const distanceToTarget = Number.isFinite(totalCapital) && Number.isFinite(targetCapital)
    ? Math.max(targetCapital - totalCapital, 0)
    : null

  return {
    capitalState: capitalAlertState.value,
    positionState: positionRiskState.value,
    overallState: overallRiskState.value,
    mismatchState: positionMismatchState.value,
    targetCapital,
    lowerBound: capitalAlertState.value.lowerBound,
    stageText: capitalAlertState.value.stageText,
    distanceToTarget,
    targetLabel: targetCapital ? formatCapitalStageLabel(targetCapital) : '-',
    distanceLabel: distanceToTarget == null ? '-' : formatWanDisplay(distanceToTarget),
    cashLabel: formatWanDisplay(cashAmount),
    marketValueLabel: formatWanDisplay(marketValue),
    positionRatioLabel: formatPercent(positionRiskState.value.positionRatio * 100, 0),
    summaryPositionLabel: formatMoneyDisplay(accountOverview.value.summary_position),
    lotsRemainingLabel: formatMoneyDisplay(accountOverview.value.lots_remaining)
  }
})

export const accountOverviewInsight = computed(() => {
  const totalCapital = num(accountOverview.value.total_capital, 0)
  const cashAmount = num(accountOverview.value.cash_amount, 0)
  const financingAmount = num(accountOverview.value.financing_amount, 0)
  const marketValue = num(accountOverview.value.market_value, 0)
  const suggestedPosition = num(accountOverview.value.suggested_position, NaN)
  const actualPosition = num(accountOverview.value.actual_position, NaN)
  const positionGap = Number.isFinite(suggestedPosition) && Number.isFinite(actualPosition)
    ? actualPosition - suggestedPosition
    : null

  const cashBufferText = totalCapital > 0
    ? `现金缓冲约 ${formatPercent((cashAmount / totalCapital) * 100, 2)}，${cashAmount > totalCapital * 0.2 ? '缓冲尚可' : '偏薄，回撤时要更谨慎'}`
    : '补充账户数据后可看到现金缓冲分析'

  const leverageText = totalCapital > 0 && financingAmount > 0
    ? `融资约占总资金 ${formatPercent((financingAmount / totalCapital) * 100, 2)}，${financingAmount > totalCapital * 0.2 ? '杠杆偏高' : '杠杆可控'}`
    : '当前融资压力不高，继续关注仓位节奏'

  let positionText = '建议仓位与实际仓位录入后，可自动提示仓位偏差'
  if (Number.isFinite(positionGap)) {
    if (positionGap >= 15) positionText = `实际仓位高于建议仓位 ${formatPercent(positionGap, 2)}，明日优先降仓`
    else if (positionGap <= -15) positionText = `实际仓位低于建议仓位 ${formatPercent(Math.abs(positionGap), 2)}，等待更清晰机会再加回`
    else positionText = `仓位偏差 ${formatPercent(Math.abs(positionGap), 2)}，当前基本处于计划区间`
  }

  const utilizationText = totalCapital > 0
    ? `当前市值占总资金约 ${formatPercent((marketValue / totalCapital) * 100, 2)}`
    : '补充账户数据后可看到资金利用率'

  return {
    cashBufferText,
    leverageText,
    positionText,
    utilizationText
  }
})

export const marketSummary = computed(() => {
  const parts = []
  if (form.market_status) parts.push(`市场状态${form.market_status}`)
  if (form.profit_effect) parts.push(`赚钱效应${form.profit_effect}`)
  if (form.market_style) parts.push(`风格偏${form.market_style}`)
  if (form.main_sector.length) parts.push(`主线聚焦${form.main_sector.join('、')}`)
  if (form.difficulty) parts.push(`今日难度${form.difficulty}`)
  return parts.join('，')
})

export const systemAnalysis = computed(() => {
  const marketConclusion = []
  const behaviorConclusion = []
  const positionRisk = []
  const nextDayAdvice = []

  if ((form.market_status === '偏弱' || form.market_status === '弱') && form.profit_effect === '差') {
    marketConclusion.push('当前市场不适合进攻，应控制仓位')
  }
  if (!marketConclusion.length) {
    marketConclusion.push(form.market_status ? `当前市场整体偏${form.market_status}，先求节奏稳定` : '先完成市场判断，再看系统结论')
  }

  const counter = new Map()
  for (const item of form.operations) {
    for (const tag of item.error_tags || []) {
      counter.set(tag, (counter.get(tag) || 0) + 1)
    }
  }
  if ((counter.get('追高') || 0) >= 2) behaviorConclusion.push('今日主要问题为追高')
  if ((counter.get('死扛') || 0) >= 1) behaviorConclusion.push('存在风控不足问题')
  if (!behaviorConclusion.length) behaviorConclusion.push('今日行为问题暂不集中，继续保持计划先行')
  if (num(accountOverview.value.financing_amount, 0) > 0 && num(accountOverview.value.total_capital, 0) > 0) {
    behaviorConclusion.push(`融资约占总资金 ${formatPercent((num(accountOverview.value.financing_amount, 0) / num(accountOverview.value.total_capital, 0)) * 100, 2)}，先考虑回撤承受力`)
  }

  for (const item of form.position_judges) {
    if (item.bear_market_flag) {
      positionRisk.push(`${item.stock_name || item.stock_code || '该持仓'}近一周跌幅已达熊市条件，先防守`)
      continue
    }
    if (item.stage === '高位' && item.trend === '走弱') {
      positionRisk.push(`${item.stock_name || item.stock_code || '该持仓'}高位走弱，需防守`)
    }
    if (item.stage === '破位') {
      positionRisk.push(`${item.stock_name || item.stock_code || '该持仓'}进入风险区，应防守`)
    }
  }
  if (!positionRisk.length) positionRisk.push('当前持仓未见统一高风险信号，继续逐只跟踪')

  if ((form.market_status === '偏弱' || form.market_status === '弱') && form.plan_type === '进攻') {
    nextDayAdvice.push('市场环境与明日计划存在冲突，建议降低进攻预期')
  }
  if ((form.market_status === '偏弱' || form.market_status === '弱') && form.allow_new_position) {
    nextDayAdvice.push('弱势环境下新开仓要更谨慎')
  }
  if (Number.isFinite(num(accountOverview.value.actual_position, NaN)) && Number.isFinite(num(accountOverview.value.suggested_position, NaN))) {
    const gap = num(accountOverview.value.actual_position, 0) - num(accountOverview.value.suggested_position, 0)
    if (gap >= 15) nextDayAdvice.push(`实际仓位高于建议仓位 ${formatPercent(gap, 2)}，建议先降仓`)
    if (gap <= -15) nextDayAdvice.push(`实际仓位低于建议仓位 ${formatPercent(Math.abs(gap), 2)}，等待更清晰机会再回补`)
  }
  if (num(accountOverview.value.financing_amount, 0) > 0 && num(accountOverview.value.actual_position, 0) >= 70) {
    nextDayAdvice.push('融资与高仓位叠加，优先处理杠杆风险')
  }
  if (!nextDayAdvice.length) nextDayAdvice.push('明日优先做确定性，不做情绪化交易')
  nextDayAdvice.push(REVIEW_REMINDER)

  return {
    marketConclusion: dedupeKeepOrder(marketConclusion).join('；'),
    behaviorConclusion: dedupeKeepOrder(behaviorConclusion).join('；'),
    positionRisk: dedupeKeepOrder(positionRisk).join('；'),
    nextDayAdvice: dedupeKeepOrder(nextDayAdvice).join('；')
  }
})

export const reviewPortfolioDigest = computed(() => buildPositionReviewDigest(snapshot.value))

export const lotAdviceSummaryLines = computed(() => {
  const lines = []
  for (const item of snapshot.value) {
    for (const lot of item.lots || []) {
      const advice = getLotActionAdvice(lot, lot.current_price)
      lines.push(
        `${item.stock_name || item.stock_code} ${lot.open_time || '-'} / ` +
        `盈亏=${formatPercent(advice.meta.profitPct)} / 标签=${advice.tag} / ` +
        `已兑现=${formatPercent(advice.meta.realizedRatio * 100, 0)} / ` +
        `剩余仓位=${formatPercent(advice.meta.remainingRatio * 100, 0)}` +
        `${advice.meta.drawdownFromPeak !== null ? ` / 较高点回撤=${formatPercent(advice.meta.drawdownFromPeak)}` : ''}`
      )
    }
  }
  return lines
})

export const reviewSummaryText = computed(() => {
  const opLines = form.operations.map((item, idx) => {
    const tags = (item.error_tags || []).join('、') || '无'
    return `${idx + 1}. ${item.stock_name || '-'} / ${item.action_type || '-'} / 原因:${item.reason || '-'} / 位置:${item.position_level || '-'} / 结果:${item.result_eval || '-'} / 错误标签:${tags}`
  })
  const judgeLines = form.position_judges.map((item, idx) => {
    return `${idx + 1}. ${item.stock_name || item.stock_code || '-'} / 买入理由:${item.buy_reason || '-'} / 卖出理由:${item.sell_reason || '-'} / 阶段:${item.stage || '-'} / 趋势:${item.trend || '-'} / 建议:${item.action_advice || '-'} / 周跌幅:${item.weekly_drop_pct == null ? '-' : formatPercent(item.weekly_drop_pct, 2)} / 熊市:${item.bear_market_flag ? '是' : '否'}`
  })
  return [
    `日期：${form.review_date}`,
    `市场判断：状态=${form.market_status || '-'}；赚钱效应=${form.profit_effect || '-'}；风格=${form.market_style || '-'}；主线=${form.main_sector.join('、') || '-'}；难度=${form.difficulty || '-'}`,
    `市场摘要：${marketSummary.value || '-'}`,
    `组合摘要：${reviewPortfolioDigest.value.reviewPositionSummary}`,
    `组合风险：${reviewPortfolioDigest.value.reviewRiskSummary}`,
    `本金保护：${reviewPortfolioDigest.value.reviewCapitalProtectionSummary}`,
    `明日持仓策略：${reviewPortfolioDigest.value.reviewTomorrowSuggestion}`,
    '分笔持仓快照：',
    ...(lotAdviceSummaryLines.value.length ? lotAdviceSummaryLines.value : ['当前无未平分笔']),
    '操作复盘：',
    ...(opLines.length ? opLines : ['无']),
    '持仓判断：',
    ...(judgeLines.length ? judgeLines : ['无']),
    `今日认知：最重要认知=${form.insight || '-'}；最大错误=${[form.biggest_error, form.biggest_error_note].filter(Boolean).join(' / ') || '-'}；做对一点=${form.correct_action || '-'}`,
    `账户约束：总资金=${accountOverview.value.total_capital ?? '-'}；融资=${accountOverview.value.financing_amount ?? '-'}；市值=${accountOverview.value.market_value ?? '-'}；建议仓位=${accountOverview.value.suggested_position == null ? '-' : `${accountOverview.value.suggested_position}%`}；实际仓位=${accountOverview.value.actual_position == null ? '-' : `${accountOverview.value.actual_position}%`}`,
    `明日计划：预期=${form.plan_type || '-'}；仓位策略=${form.position_strategy || '-'}；允许新开仓=${form.allow_new_position ? '是' : '否'}；重点方向=${form.focus_sector.join('、') || '-'}；重点股票=${form.focus_stocks.join('、') || '-'}`,
    `系统自动分析：市场结论=${systemAnalysis.value.marketConclusion}；操作问题=${systemAnalysis.value.behaviorConclusion}；持仓风险=${systemAnalysis.value.positionRisk}；明日建议=${systemAnalysis.value.nextDayAdvice}`,
    `风险提醒：${REVIEW_REMINDER}`
  ].join('\n')
})

export const aiPromptText = computed(() => {
  return [
    '请你扮演A股交易复盘教练，基于以下结构化复盘内容进行分析。',
    '要求：',
    '1. 先判断市场环境与交易计划是否匹配',
    '2. 再指出今天最需要修正的行为问题',
    '3. 再评估当前持仓风险',
    '4. 最后给出明日执行建议',
    `5. 禁止给出“下跌补仓保本”或“补仓摊低成本”类建议，必须强调“${REVIEW_REMINDER}”`,
    '',
    '以下包含当日复盘与当前真实分笔持仓建议摘要：',
    '',
    reviewSummaryText.value
  ].join('\n')
})

function dedupeKeepOrder(arr) {
  return Array.from(new Set((arr || []).filter(Boolean)))
}

function syncPositionJudgesWithSnapshot() {
  const savedMap = new Map(
    (form.position_judges || []).map(item => [String(item.stock_code || item.stock_name || ''), createPositionJudge(item)])
  )
  form.position_judges = snapshot.value.map(item => {
    const key = String(item.stock_code || item.stock_name || '')
    const base = savedMap.get(key) || {}
    return createPositionJudge({
      ...base,
      stock_name: item.stock_name,
      stock_code: item.stock_code
    })
  })
}

export async function loadSnapshot() {
  snapshotLoading.value = true
  try {
    snapshot.value = normalizePositionLotGroups(await ensureSharedPositionLots())
    snapshotSummary.value = buildPositionReviewDigest(snapshot.value)
    latestQuoteDate.value = ''
    syncPositionJudgesWithSnapshot()
  } catch (e) {
    console.error('loadSnapshot failed:', e)
    toast('error', '持仓快照加载失败')
  } finally {
    snapshotLoading.value = false
  }
}

export async function loadStockNameLibrary() {
  try {
    const { data } = await axios.get('/api/stocks/names')
    const arr = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : []
    stockNameLibrary.value = arr.map(item => ({
      stock_name: String(item?.stock_name || '').trim(),
      stock_code: String(item?.stock_code || '').trim()
    })).filter(item => item.stock_name)
  } catch (e) {
    console.error('loadStockNameLibrary failed:', e)
    stockNameLibrary.value = []
  }
}

export async function loadAccountOverview() {
  try {
    const { data } = await axios.get('/api/account-profile')
    accountOverview.value = {
      total_capital: data?.data?.total_capital ?? null,
      cash_amount: data?.data?.cash_amount ?? null,
      financing_amount: data?.data?.financing_amount ?? null,
      market_value: data?.data?.market_value ?? null,
      suggested_position: data?.data?.suggested_position ?? null,
      actual_position: data?.data?.actual_position ?? null,
      summary_position: data?.data?.summary_position ?? null,
      lots_remaining: data?.data?.lots_remaining ?? null,
      has_position_mismatch: !!data?.data?.has_position_mismatch
    }
  } catch (e) {
    console.error('loadAccountOverview failed:', e)
    accountOverview.value = {
      total_capital: null,
      cash_amount: null,
      financing_amount: null,
      market_value: null,
      suggested_position: null,
      actual_position: null,
      summary_position: null,
      lots_remaining: null,
      has_position_mismatch: false
    }
  }
}

export async function loadCalendarMarks(month = currentMonth.value) {
  const current = normalizeMonthInput(month)
  calendarLoading.value = true
  try {
    const [reviewRes, tradeRes, actionRes] = await Promise.all([
      axios.get('/api/review/dates', { params: { month: current } }),
      axios.get('/api/trades/dates', { params: { month: current } }),
      axios.get('/api/actions/dates', { params: { month: current } })
    ])
    reviewDateMarks.value = Array.isArray(reviewRes?.data?.dates)
      ? reviewRes.data.dates
      : Array.isArray(reviewRes?.data?.review_dates)
        ? reviewRes.data.review_dates
        : []
    buyDateMarks.value = Array.isArray(tradeRes?.data?.buy_dates)
      ? tradeRes.data.buy_dates
      : Array.isArray(tradeRes?.data?.trade_dates)
        ? tradeRes.data.trade_dates
        : []
    sellDateMarks.value = Array.isArray(tradeRes?.data?.sell_dates) ? tradeRes.data.sell_dates : []
    actionDateMarks.value = Array.isArray(actionRes?.data?.dates) ? actionRes.data.dates : []
  } catch (e) {
    console.error('loadCalendarMarks failed:', e)
    reviewDateMarks.value = []
    buyDateMarks.value = []
    sellDateMarks.value = []
    actionDateMarks.value = []
  } finally {
    calendarLoading.value = false
  }
}

export async function loadActionList(date = form.review_date) {
  actionListLoading.value = true
  try {
    const targetDate = normalizeReviewDateInput(date)
    const { data } = await axios.get('/api/actions/list', { params: { date: targetDate } })
    actionList.value = Array.isArray(data?.data) ? data.data : []
  } catch (e) {
    console.error('loadActionList failed:', e)
    actionList.value = []
  } finally {
    actionListLoading.value = false
  }
}

function patchFormFromServer(data) {
  const review = data?.review || {}
  const operations = Array.isArray(data?.operations) ? data.operations : []
  const positions = Array.isArray(data?.positions)
    ? data.positions
    : Array.isArray(data?.position_judges)
      ? data.position_judges
      : []
  const actions = Array.isArray(data?.actions) ? data.actions : []

  form.id = review?.id ?? null
  form.review_date = normalizeReviewDateInput(review?.review_date || form.review_date || today.value)
  form.market_status = review?.market_status || ''
  form.profit_effect = review?.profit_effect || ''
  form.market_style = review?.market_style || ''
  form.main_sector = Array.isArray(review?.main_sector) ? [...review.main_sector] : []
  form.difficulty = review?.difficulty || ''
  form.operations = operations.map(createOperation)
  form.position_judges = positions.map(createPositionJudge)
  form.insight = review?.insight || ''
  form.biggest_error = review?.biggest_error || ''
  form.biggest_error_note = review?.biggest_error_note || ''
  form.correct_action = review?.correct_action || ''
  form.plan_type = review?.plan_type || ''
  form.position_strategy = review?.position_strategy || ''
  form.allow_new_position = !!review?.allow_new_position
  form.focus_sector = Array.isArray(review?.focus_sector) ? [...review.focus_sector] : []
  form.focus_stocks = Array.isArray(review?.focus_stocks) ? [...review.focus_stocks] : []
  aiResult.value = review?.ai_result || ''
  if (actions.length) actionList.value = actions

  if (snapshot.value.length) syncPositionJudgesWithSnapshot()
  if (!form.operations.length) addOperation()
}

export async function loadTodayReview() {
  reviewLoading.value = true
  try {
    const reviewDate = normalizeReviewDateInput(form.review_date)
    const { data } = await axios.get('/api/review/daily', { params: { date: reviewDate } })
    if (data?.data) {
      patchFormFromServer(data.data)
    } else {
      form.review_date = reviewDate
      resetFormKeepDate()
      if (snapshot.value.length) syncPositionJudgesWithSnapshot()
      addOperation()
    }
  } catch (e) {
    console.error('loadTodayReview failed:', e)
    toast('error', '当天复盘加载失败')
  } finally {
    reviewLoading.value = false
  }
}

export function resetFormKeepDate() {
  const reviewDate = form.review_date || today.value
  form.id = null
  form.review_date = reviewDate
  form.market_status = ''
  form.profit_effect = ''
  form.market_style = ''
  form.main_sector = []
  form.difficulty = ''
  form.operations = []
  form.position_judges = []
  form.insight = ''
  form.biggest_error = ''
  form.biggest_error_note = ''
  form.correct_action = ''
  form.plan_type = ''
  form.position_strategy = ''
  form.allow_new_position = false
  form.focus_sector = []
  form.focus_stocks = []
  aiResult.value = ''
}

export async function initializePage() {
  loading.value = true
  error.value = ''
  try {
    await Promise.all([
      loadSnapshot(),
      loadAccountOverview(),
      loadStockNameLibrary(),
      loadCalendarMarks(currentMonth.value)
    ])
    await Promise.all([loadTodayReview(), loadActionList(form.review_date)])
  } catch (e) {
    error.value = e?.message || '初始化失败'
  } finally {
    loading.value = false
  }
}

export async function selectReviewDate(dateStr) {
  form.review_date = normalizeReviewDateInput(dateStr)
  currentMonth.value = form.review_date.slice(0, 7)
  await Promise.all([loadTodayReview(), loadActionList(form.review_date)])
}

export async function goPrevMonth() {
  currentMonth.value = shiftMonth(currentMonth.value, -1)
  await loadCalendarMarks(currentMonth.value)
}

export async function goNextMonth() {
  currentMonth.value = shiftMonth(currentMonth.value, 1)
  await loadCalendarMarks(currentMonth.value)
}

export function addOperation() {
  form.operations.push(createOperation())
}
export function addQuickOperation(config = {}) {
  form.operations.unshift(createOperation({
    stock_name: config.stock_name || '',
    action_type: config.action_type || '',
    reason: config.reason || '',
    result_eval: config.result_eval || ''
  }))
}
export function removeOperation(index) {
  form.operations.splice(index, 1)
  if (!form.operations.length) addOperation()
}
export function addPositionJudge() {
  form.position_judges.push(createPositionJudge())
}
export function removePositionJudge(index) {
  form.position_judges.splice(index, 1)
  if (!form.position_judges.length && snapshot.value.length) syncPositionJudgesWithSnapshot()
}
export function setQuickJudge(item, action) {
  item.action_advice = action
}

export function toggleMulti(field, value, max = Infinity) {
  const list = form[field]
  const idx = list.indexOf(value)
  if (idx >= 0) {
    list.splice(idx, 1)
    return
  }
  if (list.length >= max) {
    toast('warning', `最多选择 ${max} 项`)
    return
  }
  list.push(value)
}

export function toggleErrorTag(item, tag) {
  const list = item.error_tags || (item.error_tags = [])
  const idx = list.indexOf(tag)
  if (idx >= 0) list.splice(idx, 1)
  else list.push(tag)
}

export function applySnapshotStockToJudge(item, code) {
  const picked = snapshot.value.find(row => row.stock_code === code)
  item.stock_code = code || ''
  item.stock_name = picked?.stock_name || ''
}

function buildPayload() {
  return {
    review_date: normalizeReviewDateInput(form.review_date),
    market_status: form.market_status,
    profit_effect: form.profit_effect,
    market_style: form.market_style,
    difficulty: form.difficulty,
    main_sector: deepClone(form.main_sector),
    market_summary: marketSummary.value,
    operations: form.operations.map(item => ({
      stock_name: item.stock_name,
      action_type: item.action_type,
      reason: item.reason,
      position_level: item.position_level,
      result_eval: item.result_eval,
      error_tags: deepClone(item.error_tags || [])
    })),
    position_judges: form.position_judges.map(item => ({
      stock_name: item.stock_name,
      stock_code: item.stock_code,
      buy_reason: item.buy_reason,
      sell_reason: item.sell_reason,
      stage: item.stage,
      trend: item.trend,
      action_advice: item.action_advice
    })),
    insight: form.insight,
    biggest_error: form.biggest_error,
    biggest_error_note: form.biggest_error_note,
    correct_action: form.correct_action,
    plan_type: form.plan_type,
    position_strategy: form.position_strategy,
    allow_new_position: form.allow_new_position,
    focus_sector: deepClone(form.focus_sector),
    focus_stocks: deepClone(form.focus_stocks),
    ai_result: aiResult.value
  }
}

export async function saveReview() {
  saving.value = true
  try {
    const { data } = await axios.post('/api/review/daily', buildPayload())
    if (!data?.success) throw new Error(data?.error || '保存失败')
    patchFormFromServer(data.data || {})
    await loadCalendarMarks(currentMonth.value)
    toast('success', '复盘已保存')
  } catch (e) {
    console.error('saveReview failed:', e)
    toast('error', '复盘保存失败')
  } finally {
    saving.value = false
  }
}

async function copyText(text, successText) {
  try {
    await navigator.clipboard.writeText(text)
    toast('success', successText)
  } catch (e) {
    console.error('copy failed:', e)
    toast('error', '复制失败')
  }
}

export async function copyReviewSummary() {
  return copyText(reviewSummaryText.value, '复盘摘要已复制')
}

export async function copyAiPrompt() {
  return copyText(aiPromptText.value, 'AI 提示词已复制')
}

export function fillAiPromptPreview() {
  toast('info', '下方已生成适合提交给 AI 的结构化文本')
}
