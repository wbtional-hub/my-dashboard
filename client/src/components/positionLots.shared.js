import { computed, ref } from 'vue'
import axios from 'axios'

const POSITION_LOTS_CACHE_TTL = 60 * 1000

const sharedLots = ref([])
const sharedLotsUpdatedAt = ref(0)
const sharedLotsPending = ref(null)
const sharedLotsError = ref(null)

function num(v, def = 0) {
  const n = Number(v)
  return Number.isFinite(n) ? n : def
}

function clampRatio(v) {
  if (!Number.isFinite(v)) return 0
  if (v < 0) return 0
  if (v > 1) return 1
  return v
}

function roundTo(v, digits = 4) {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  const base = 10 ** digits
  return Math.round(n * base) / base
}

export function formatPrice(v, digits = 2) {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n.toFixed(digits) : '-'
}

export function formatPercent(v, digits = 2) {
  const n = Number(v)
  return Number.isFinite(n) ? `${n.toFixed(digits)}%` : '-'
}

function deriveLotMetrics(lot, currentPrice) {
  const avgCost = num(lot?.avg_cost, num(lot?.cost_price, 0))
  const qtyOpened = num(lot?.qty_opened, num(lot?.shares, num(lot?.qty_remaining, 0)))
  const qtyRemaining = num(lot?.qty_remaining, num(lot?.shares, 0))
  const soldQty = Math.max(0, qtyOpened - qtyRemaining)
  const realizedRatio = qtyOpened > 0 ? clampRatio(soldQty / qtyOpened) : 0
  const remainingRatio = qtyOpened > 0 ? clampRatio(qtyRemaining / qtyOpened) : 0
  const current = num(currentPrice, 0)
  const profitRate = avgCost > 0 && current > 0 ? roundTo((current - avgCost) / avgCost) : 0
  const maxPrice = num(lot?.max_price, 0)
  const maxProfit = avgCost > 0 && maxPrice > 0 ? roundTo((maxPrice - avgCost) / avgCost) : Math.max(profitRate, 0)
  const drawdown = maxProfit > 0 ? roundTo(Math.max(0, maxProfit - profitRate)) : 0
  const relativeDrawdown = maxProfit > 0 ? roundTo(drawdown / maxProfit) : 0
  return {
    avgCost,
    qtyOpened,
    qtyRemaining,
    soldQty,
    realizedRatio,
    remainingRatio,
    currentPrice: current,
    profitRate,
    maxProfit,
    drawdown,
    relativeDrawdown
  }
}

function resolveLotSignals(lot) {
  return {
    trendSignal: String(lot?.trendSignal || lot?.trend_signal || '').trim(),
    techWeakSignal: Boolean(lot?.techWeakSignal || lot?.tech_weak_signal || lot?.technicalWeak || lot?.technical_weak || lot?.techSignalWeak || lot?.tech_signal_weak),
    breakSupportSignal: Boolean(lot?.breakSupportSignal || lot?.break_support_signal),
    isAddOnDrop: Boolean(lot?.isAddOnDrop || lot?.is_add_on_drop),
    lastBuyPrice: num(lot?.lastBuyPrice, num(lot?.last_buy_price, 0))
  }
}

function buildLotAdviceEngine(lot, currentPrice) {
  const metrics = deriveLotMetrics(lot, currentPrice)
  const signals = resolveLotSignals(lot)
  const valuationPercentile = Number(lot?.valuationPercentile ?? lot?.valuation_percentile)
  const stopLossThreshold = num(lot?.stopLossThreshold, num(lot?.stop_loss_threshold, 0.08))
  const nearCostLine = metrics.profitRate >= 0 && metrics.profitRate <= 0.03
  const profitBackToCost = metrics.maxProfit > 0.05 && nearCostLine

  const adviceBase = {
    skillType: 'trend_hold',
    adviceTitle: '继续持有',
    adviceAction: '观察',
    adviceText: '当前仓位暂未触发保本、止损或止盈条件，可继续观察趋势发展',
    adviceTags: ['趋势持有', '风险可控']
  }

  if (metrics.profitRate < 0 && signals.isAddOnDrop) {
    return {
      ...adviceBase,
      skillType: 'forbid_add_on_drop',
      adviceTitle: '严禁下跌补仓',
      adviceAction: '禁止补仓',
      adviceText: '当前仓位处于亏损状态，下跌补仓只会放大风险，严禁用补仓方式保住本金。',
      adviceTags: ['禁止补仓', '保护本金', '风险控制'],
      priority: 1,
      tone: { color: '#b42318', bgColor: '#fff1f0' },
      metrics,
      signals
    }
  }

  if (metrics.profitRate <= -Math.abs(stopLossThreshold || 0.08)) {
    return {
      ...adviceBase,
      skillType: 'stop_loss',
      adviceTitle: '触发止损',
      adviceAction: '止损',
      adviceText: '当前仓位已达到止损阈值，应优先退出，避免小亏拖成大亏。',
      adviceTags: ['止损执行', '控制亏损'],
      priority: 2,
      tone: { color: '#991b1b', bgColor: '#fee2e2' },
      metrics,
      signals
    }
  }

  if (nearCostLine) {
    return {
      ...adviceBase,
      skillType: 'protect_capital',
      adviceTitle: '保住本金',
      adviceAction: '谨慎持有',
      adviceText: profitBackToCost
        ? '该仓位已从盈利回落到成本附近，应优先保住本金，不让盈利单变成亏损单。'
        : '当前仓位接近成本区，应把保护本金放在首位，不可情绪化补仓或盲目硬扛。',
      adviceTags: ['保住本金', '风险优先'],
      priority: 3,
      tone: { color: '#1d4ed8', bgColor: '#eff6ff' },
      metrics,
      signals
    }
  }

  if (signals.breakSupportSignal || (signals.techWeakSignal && metrics.profitRate <= 0)) {
    return {
      ...adviceBase,
      skillType: 'weak_break_exit',
      adviceTitle: '弱势破位退出',
      adviceAction: '退出',
      adviceText: '当前仓位已出现转弱或破位信号，且没有足够利润保护，应优先退出。',
      adviceTags: ['趋势转弱', '破位退出'],
      priority: 4,
      tone: { color: '#7c2d12', bgColor: '#ffedd5' },
      metrics,
      signals
    }
  }

  if (
    metrics.drawdown >= 0.08 ||
    (metrics.maxProfit > 0 && metrics.relativeDrawdown >= 0.3)
  ) {
    return {
      ...adviceBase,
      skillType: 'drawdown_protect',
      adviceTitle: '盈利回撤保护',
      adviceAction: '减仓',
      adviceText: '该仓位从最高盈利出现明显回撤，建议优先锁定利润，避免利润大幅回吐',
      adviceTags: ['回撤保护', '风险控制'],
      priority: 5,
      tone: { color: '#c2410c', bgColor: '#fff0e3' },
      metrics,
      signals
    }
  }

  if (metrics.profitRate >= 0.2) {
    return {
      ...adviceBase,
      skillType: 'scale_out',
      adviceTitle: '分批止盈',
      adviceAction: '减仓',
      adviceText: '该仓位已进入明显盈利区，建议分批兑现部分利润，保留趋势仓位',
      adviceTags: ['分批止盈', '锁定利润'],
      priority: 6,
      tone: { color: '#a16207', bgColor: '#fff8de' },
      metrics,
      signals
    }
  }

  if (metrics.profitRate >= 0.15) {
    return {
      ...adviceBase,
      skillType: 'target_take_profit',
      adviceTitle: '达到目标收益',
      adviceAction: '止盈',
      adviceText: '当前仓位已达到目标收益率，建议按纪律执行止盈。',
      adviceTags: ['目标止盈', '纪律执行'],
      priority: 7,
      tone: { color: '#0f766e', bgColor: '#e8fbf8' },
      metrics,
      signals
    }
  }

  if (signals.techWeakSignal && metrics.profitRate > 0) {
    return {
      ...adviceBase,
      skillType: 'technical_take_profit',
      adviceTitle: '技术止盈',
      adviceAction: '减仓',
      adviceText: '当前仓位盈利中，但技术形态开始转弱，建议逐步兑现利润。',
      adviceTags: ['技术信号', '趋势转弱'],
      priority: 8,
      tone: { color: '#7c3aed', bgColor: '#f3e8ff' },
      metrics,
      signals
    }
  }

  if (Number.isFinite(valuationPercentile) && valuationPercentile >= 0.7) {
    return {
      ...adviceBase,
      skillType: 'valuation_take_profit',
      adviceTitle: '估值止盈',
      adviceAction: '减仓',
      adviceText: '当前估值已进入历史高位区间，建议降低仓位',
      adviceTags: ['估值高位', '配置调整'],
      priority: 10,
      tone: { color: '#be123c', bgColor: '#fff1f2' },
      metrics,
      signals
    }
  }

  return {
    ...adviceBase,
    skillType: 'trend_hold',
    priority: 9,
    tone: { color: '#476284', bgColor: '#eef5ff' },
    metrics,
    signals
  }
}

function buildDisciplineScore(lot, advicePayload) {
  const metrics = advicePayload.metrics
  const signals = advicePayload.signals || resolveLotSignals(lot)
  let capitalProtectionScore = 20
  let stopLossScore = 20
  let drawdownScore = 20
  let takeProfitScore = 20
  let positionScore = 20
  if ((metrics.profitRate < 0 && signals.isAddOnDrop) || (metrics.profitRate <= 0.03 && metrics.remainingRatio >= 0.85)) capitalProtectionScore -= 8
  if (advicePayload.skillType === 'protect_capital' || advicePayload.skillType === 'forbid_add_on_drop') capitalProtectionScore += 3

  if (metrics.profitRate <= -0.08 && advicePayload.skillType !== 'stop_loss') stopLossScore -= 12
  else if (metrics.profitRate <= -0.05 && advicePayload.adviceAction === '观察') stopLossScore -= 7
  if (advicePayload.skillType === 'stop_loss' || advicePayload.skillType === 'weak_break_exit') stopLossScore += 3

  if (metrics.drawdown >= 0.08) drawdownScore -= 9
  else if (metrics.drawdown >= 0.04) drawdownScore -= 5
  if (advicePayload.skillType === 'drawdown_protect') drawdownScore += 3

  if (metrics.profitRate >= 0.15 && metrics.realizedRatio === 0) takeProfitScore -= 8
  else if (metrics.profitRate >= 0.15 && metrics.realizedRatio < 0.25) takeProfitScore -= 5
  if (advicePayload.skillType === 'scale_out') takeProfitScore += 3
  if (advicePayload.skillType === 'target_take_profit' || advicePayload.skillType === 'technical_take_profit') takeProfitScore += 2

  if (metrics.remainingRatio >= 0.85 && metrics.profitRate >= 0.2) positionScore -= 6
  else if (metrics.remainingRatio >= 0.7 && metrics.profitRate >= 0.15) positionScore -= 4
  if (metrics.realizedRatio > 0 && metrics.realizedRatio < 0.7) positionScore += 2
  if (advicePayload.skillType === 'forbid_add_on_drop') positionScore -= 2

  capitalProtectionScore = Math.max(0, Math.min(20, capitalProtectionScore))
  stopLossScore = Math.max(0, Math.min(20, stopLossScore))
  drawdownScore = Math.max(0, Math.min(20, drawdownScore))
  takeProfitScore = Math.max(0, Math.min(20, takeProfitScore))
  positionScore = Math.max(0, Math.min(20, positionScore))

  const disciplineScore = capitalProtectionScore + stopLossScore + drawdownScore + takeProfitScore + positionScore
  let disciplineText = '当前仓位执行整体稳定，继续保持先控风险、后看收益的节奏。'
  if (disciplineScore < 60) {
    disciplineText = '当前仓位的本金保护与止损纪律偏弱，建议优先按规则收紧风险。'
  } else if (advicePayload.skillType === 'forbid_add_on_drop') {
    disciplineText = '当前仓位出现亏损且有补仓倾向，必须先保护本金，严禁继续摊低成本。'
  } else if (advicePayload.skillType === 'stop_loss' || advicePayload.skillType === 'weak_break_exit') {
    disciplineText = '当前仓位已进入应退出区，止损与执行纪律要放在第一位。'
  } else if (advicePayload.skillType === 'protect_capital') {
    disciplineText = '当前仓位接近成本区，本金保护优先级最高，不能让交易重新转亏。'
  } else if (disciplineScore < 75) {
    disciplineText = '当前仓位具备一定基础，但本金保护、止损或止盈纪律仍需加强。'
  } else if (advicePayload.skillType === 'drawdown_protect') {
    disciplineText = '当前仓位纪律感较强，但已出现回撤，建议优先保护已有利润。'
  } else if (advicePayload.skillType === 'trend_hold') {
    disciplineText = '当前仓位风险可控，纪律执行较稳定，可继续按趋势观察。'
  }

  return {
    disciplineScore,
    disciplineBreakdown: {
      capitalProtectionScore,
      stopLossScore,
      takeProfitScore,
      drawdownScore,
      positionScore
    },
    disciplineText
  }
}

export function normalizePositionLotGroups(rows = []) {
  return rows.map(item => {
    const currentPrice = num(item.current_price, 0)
    const lots = (item.lots || []).map(lot => {
      const avgCost = num(lot.avg_cost, num(lot.cost_price, 0))
      const qtyOpened = num(lot.qty_opened, num(lot.shares, 0))
      const qtyRemaining = num(lot.qty_remaining, num(lot.shares, 0))
      const lotCurrentPrice = num(lot.current_price, currentPrice)
      const advice = getLotActionAdvice({
        ...lot,
        avg_cost: avgCost,
        qty_opened: qtyOpened,
        qty_remaining: qtyRemaining,
        max_price: num(lot.max_price, 0)
      }, lotCurrentPrice)
      const discipline = buildDisciplineScore({
        ...lot,
        avg_cost: avgCost,
        qty_opened: qtyOpened,
        qty_remaining: qtyRemaining
      }, advice)

      return {
        ...lot,
        avg_cost: avgCost,
        qty_opened: qtyOpened,
        qty_remaining: qtyRemaining,
        shares: num(lot.shares, qtyRemaining),
        current_price: lotCurrentPrice,
        pnl_pct: advice.metrics.profitRate,
        max_price: num(lot.max_price, 0),
        openTime: lot.open_time || '',
        costPrice: avgCost,
        remainShares: qtyRemaining,
        currentPrice: lotCurrentPrice,
        profitRate: advice.metrics.profitRate,
        maxProfit: advice.metrics.maxProfit,
        drawdown: advice.metrics.drawdown,
        trendSignal: advice.signals.trendSignal,
        techWeakSignal: advice.signals.techWeakSignal,
        breakSupportSignal: advice.signals.breakSupportSignal,
        isAddOnDrop: advice.signals.isAddOnDrop,
        lastBuyPrice: advice.signals.lastBuyPrice,
        skillType: advice.skillType,
        adviceTitle: advice.adviceTitle,
        adviceAction: advice.adviceAction,
        adviceText: advice.adviceText,
        adviceTags: advice.adviceTags,
        adviceBasisTags: [
          `当前盈亏 ${formatPercent(advice.metrics.profitRate * 100)}`,
          ...(advice.metrics.maxProfit > 0 ? [`最高盈利 ${formatPercent(advice.metrics.maxProfit * 100)}`] : []),
          ...(advice.metrics.drawdown > 0 ? [`回撤 ${formatPercent(advice.metrics.drawdown * 100)}`] : []),
          `剩余仓位 ${formatPercent(advice.metrics.remainingRatio * 100, 0)}`,
          ...(advice.signals.isAddOnDrop ? ['存在补仓倾向'] : []),
          ...(advice.signals.breakSupportSignal ? ['破位信号'] : []),
          ...(advice.signals.techWeakSignal ? ['技术转弱'] : []),
          ...(advice.skillType === 'stop_loss' ? ['触发止损阈值'] : []),
          ...(advice.skillType === 'protect_capital' ? ['接近成本区'] : [])
        ],
        disciplineScore: discipline.disciplineScore,
        disciplineBreakdown: discipline.disciplineBreakdown,
        disciplineText: discipline.disciplineText,
        advice
      }
    })

    return {
      stock_code: item.stock_code,
      stock_name: item.stock_name,
      stockCode: item.stock_code,
      stockName: item.stock_name,
      position: num(item.position, num(item.total_shares, 0)),
      cost_price: num(item.cost_price, 0),
      current_price: currentPrice,
      currentPrice,
      total_lot_qty: num(item.total_lot_qty, num(item.total_shares, 0)),
      lots
    }
  })
}

export function buildPositionLotsSummary(groups = []) {
  const lots = groups.flatMap(item => item.lots || [])
  const reduceCount = lots.filter(lot => lot.adviceAction === '减仓').length
  const exitCount = lots.filter(lot => lot.adviceAction === '止盈' || lot.adviceAction === '退出').length
  const continueCount = lots.filter(lot => lot.adviceAction === '观察').length
  const stopLossCount = lots.filter(lot => lot.skillType === 'stop_loss').length
  const protectCapitalCount = lots.filter(lot => lot.skillType === 'protect_capital').length
  const forbidAddCount = lots.filter(lot => lot.skillType === 'forbid_add_on_drop').length
  const weakExitCount = lots.filter(lot => lot.skillType === 'weak_break_exit').length
  const highRiskCount = lots.filter(lot =>
    ['forbid_add_on_drop', 'stop_loss', 'weak_break_exit', 'drawdown_protect'].includes(lot.skillType) || lot.disciplineScore < 60
  ).length
  const avgDisciplineScore = lots.length
    ? Math.round(lots.reduce((sum, lot) => sum + num(lot.disciplineScore, 0), 0) / lots.length)
    : 0

  return {
    stock_count: groups.length,
    lot_count: lots.length,
    total_qty_remaining: groups.reduce((sum, item) => sum + num(item.position, 0), 0),
    continueCount,
    reduceCount,
    exitCount,
    stopLossCount,
    protectCapitalCount,
    forbidAddCount,
    weakExitCount,
    highRiskCount,
    avgDisciplineScore
  }
}

export function getLotActionAdvice(lot, currentPrice) {
  const payload = buildLotAdviceEngine(lot, currentPrice)
  const metrics = payload.metrics
  return {
    level: `priority-${payload.priority}`,
    tag: payload.adviceTitle,
    color: payload.tone.color,
    bgColor: payload.tone.bgColor,
    message: payload.adviceText,
    meta: {
      profitPct: metrics.profitRate * 100,
      soldQty: metrics.soldQty,
      realizedRatio: metrics.realizedRatio,
      remainingRatio: metrics.remainingRatio,
      maxProfitPct: metrics.maxProfit > 0 ? metrics.maxProfit * 100 : null,
      drawdownFromPeak: metrics.drawdown > 0 ? metrics.drawdown * 100 : null
    },
    skillType: payload.skillType,
    adviceTitle: payload.adviceTitle,
    adviceAction: payload.adviceAction,
    adviceText: payload.adviceText,
    adviceTags: payload.adviceTags,
    signals: payload.signals,
    metrics
  }
}

export function buildPositionReviewDigest(groups = []) {
  const summary = buildPositionLotsSummary(groups)
  const lots = groups.flatMap(item => item.lots || [])
  const continueLots = lots.filter(lot => lot.adviceAction === '观察')
  const reduceLots = lots.filter(lot => lot.adviceAction === '减仓')
  const exitLots = lots.filter(lot => lot.adviceAction === '止盈' || lot.adviceAction === '退出')
  const capitalProtectLots = lots.filter(lot => lot.skillType === 'protect_capital')
  const stopLossLots = lots.filter(lot => lot.skillType === 'stop_loss')
  const weakExitLots = lots.filter(lot => lot.skillType === 'weak_break_exit')
  const forbidAddLots = lots.filter(lot => lot.skillType === 'forbid_add_on_drop')
  const drawdownLots = lots.filter(lot => lot.skillType === 'drawdown_protect')
  const highRiskLots = lots.filter(lot => ['forbid_add_on_drop', 'stop_loss', 'weak_break_exit', 'drawdown_protect'].includes(lot.skillType) || lot.disciplineScore < 60)

  let reviewPositionSummary = '当前暂无未平仓分笔，可把复盘重点放在计划和执行复盘上。'
  if (lots.length) {
    const actions = [
      capitalProtectLots.length ? `保本 ${capitalProtectLots.length} 笔` : '',
      continueLots.length ? `观察 ${continueLots.length} 笔` : '',
      reduceLots.length ? `减仓 ${reduceLots.length} 笔` : '',
      exitLots.length ? `止盈 ${exitLots.length} 笔` : ''
    ].filter(Boolean)
    reviewPositionSummary = `当前持仓整体以${actions.join('、') || '观察'}为主，暂无统一清仓信号。`
  }

  const reviewRiskSummary = highRiskLots.length
    ? `当前有 ${highRiskLots.length} 笔仓位进入高风险处理区，其中止损 ${stopLossLots.length} 笔、弱势退出 ${weakExitLots.length} 笔、回撤保护 ${drawdownLots.length} 笔。`
    : '当前持仓整体风险可控，未出现统一高风险清仓信号。'

  const reviewCapitalProtectionSummary = forbidAddLots.length || capitalProtectLots.length
    ? `有 ${capitalProtectLots.length} 笔仓位接近成本区，另有 ${forbidAddLots.length} 笔仓位必须严禁下跌补仓，明日要先保护本金。`
    : '当前仓位没有明显的补仓保本风险，但仍应坚持先保护本金、后考虑盈利。'

  const reviewTomorrowSuggestion = [
    stopLossLots.length || weakExitLots.length ? '明日先处理止损和弱势破位仓位，不能继续硬扛。' : capitalProtectLots.length ? '明日优先保护接近成本区的仓位，不让交易重新转亏。' : '明日策略以纪律执行为主，继续跟踪趋势持有仓。',
    forbidAddLots.length ? '严禁对亏损仓位做下跌补仓，不允许用摊低成本的方式自我安慰。' : '先保护本金，再考虑盈利。',
    `平均纪律评分 ${summary.avgDisciplineScore || 0} 分，${summary.avgDisciplineScore >= 75 ? '整体执行较稳' : '仍需加强本金保护和止损一致性'}。`,
    '严禁下跌补仓保住本金。'
  ].join('')

  return {
    ...summary,
    reviewPositionSummary,
    reviewRiskSummary,
    reviewCapitalProtectionSummary,
    reviewTomorrowSuggestion
  }
}

export function useSharedPositionLots() {
  return {
    groups: sharedLots,
    summary: computed(() => buildPositionLotsSummary(sharedLots.value)),
    updatedAt: sharedLotsUpdatedAt,
    pending: sharedLotsPending,
    error: sharedLotsError
  }
}

export async function ensureSharedPositionLots(options = {}) {
  const { force = false } = options
  const now = Date.now()
  if (!force && sharedLots.value.length && now - sharedLotsUpdatedAt.value < POSITION_LOTS_CACHE_TTL) {
    return sharedLots.value
  }
  if (sharedLotsPending.value) return sharedLotsPending.value

  sharedLotsPending.value = axios.get('/api/positions/lots')
    .then(({ data }) => {
      const rows = Array.isArray(data) ? data : data?.data || []
      sharedLots.value = normalizePositionLotGroups(rows)
      sharedLotsUpdatedAt.value = Date.now()
      sharedLotsError.value = null
      console.debug('[positionLots.shared] loaded groups:', sharedLots.value.length, 'lots:', sharedLots.value.reduce((sum, item) => sum + (item.lots?.length || 0), 0))
      return sharedLots.value
    })
    .catch((error) => {
      sharedLotsError.value = error
      throw error
    })
    .finally(() => {
      sharedLotsPending.value = null
    })

  return sharedLotsPending.value
}

export async function refreshSharedPositionLots() {
  return ensureSharedPositionLots({ force: true })
}
