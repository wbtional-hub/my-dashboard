function num(v, def = null) {
  const n = Number(v)
  return Number.isFinite(n) ? n : def
}

function clampRatio(v) {
  if (!Number.isFinite(v)) return 0
  if (v < 0) return 0
  if (v > 1) return 1
  return v
}

function getLotAdviceLiteFallback(lot, currentPrice) {
  const avgCost = Number(lot?.avg_cost || lot?.cost_price || 0)
  const qtyOpened = Number(lot?.qty_opened || lot?.qty_remaining || lot?.shares || 0)
  const qtyRemaining = Number(lot?.qty_remaining || lot?.shares || 0)
  const maxPrice = Number(lot?.max_price || 0)
  const soldQty = Math.max(0, qtyOpened - qtyRemaining)
  const realizedRatio = qtyOpened > 0 ? clampRatio(soldQty / qtyOpened) : 0
  const profitPct = avgCost > 0 && Number(currentPrice) > 0 ? ((Number(currentPrice) - avgCost) / avgCost) * 100 : 0
  const maxProfitPct = avgCost > 0 && maxPrice > 0 ? ((maxPrice - avgCost) / avgCost) * 100 : null
  const drawdownFromPeak = maxProfitPct !== null ? maxProfitPct - profitPct : null

  if (profitPct < -12) return { tag: '本金警报', message: '亏损已严重侵蚀本金，必须进入强警惕状态，优先考虑止损、防守和退出，而不是幻想补仓回本。' }
  if (profitPct < -8) return { tag: '套牢风险', message: '亏损正在向套牢区演化，必须高度重视处理，不能再以等待反弹代替决策。' }
  if (profitPct < -5) return { tag: '防守优先', message: '亏损已不小，继续迟疑容易伤本金，应以防守和风险控制为先，严禁以下跌补仓保住本金。' }
  if (profitPct < -3) return { tag: '减弱容忍', message: '已进入较明确亏损区，应显著提升处理敏感度，若逻辑走弱需优先考虑防守。' }
  if (profitPct < -2) return { tag: '风险抬升', message: '亏损开始扩大，应认真评估承接与趋势是否仍成立，避免从小亏拖成被动套牢。' }
  if (profitPct < -1) return { tag: '保本失败预警', message: '已明显跌回成本下方，保本逻辑失效，需提高风险意识，不能再用补仓思路麻痹自己。' }
  if (profitPct < 0) return { tag: '轻微失守', message: '已跌破成本线，先确认是否快速收回，严禁以下跌补仓保住本金。' }

  if (drawdownFromPeak !== null && drawdownFromPeak >= 4 && maxProfitPct !== null && maxProfitPct >= 5) {
    return { tag: '利润回撤警示', message: '该笔曾处于更高盈利区，当前已明显回吐，应强化兑现与利润保护意识。' }
  }
  if (profitPct >= 20) {
    if (realizedRatio === 0) return { tag: '强烈锁盈', message: '盈利显著却未处理，风险意识不足，必须重视兑现。' }
    if (realizedRatio < 0.3) return { tag: '兑现明显不足', message: '高盈利区仍暴露较大仓位，需显著收紧。' }
    return { tag: '兑现较好', message: '大部分利润已锁定，剩余仓位以防回撤为先。' }
  }
  if (profitPct >= 8) {
    if (realizedRatio === 0) return { tag: '认真锁盈', message: '已进入较强盈利区，不宜完全放任。' }
    if (realizedRatio < 0.5) return { tag: '继续兑现', message: '已开始锁盈，但仍需继续评估剩余仓位。' }
    return { tag: '剩余看趋势', message: '大部分利润已落袋，剩余仓位以趋势跟踪为主。' }
  }
  if (profitPct >= 5) {
    if (realizedRatio === 0) return { tag: '建议首次兑现', message: '利润垫形成，建议开始分批兑现。' }
    if (realizedRatio < 0.5) return { tag: '已开始兑现', message: '已开始兑现，但剩余仓位仍较大，需继续管理兑现节奏。' }
    return { tag: '已部分锁盈', message: '已完成部分兑现，后续重点防利润回吐。' }
  }
  return realizedRatio > 0
    ? { tag: '已有兑现动作', message: '该笔已有部分兑现，当前重点是观察剩余仓位是否还能维持优势，不要让已到手利润轻易回吐。' }
    : { tag: '继续观察', message: '仍处在成本上方不远处，先观察是否继续走强，暂不做机械化兑现提示。' }
}

function buildLotActionReminderFallback(payload = {}) {
  const advice = payload.advice || getLotAdviceLiteFallback(payload.lot, payload.current_price)
  const stockCode = String(payload.stock_code || '')
  const stockName = String(payload.stock_name || stockCode || '未命名标的')
  const lot = payload.lot || {}
  const currentPrice = num(payload.current_price, 0)
  const avgCost = num(lot.avg_cost, num(lot.cost_price, 0))
  const qtyRemaining = num(lot.qty_remaining, num(lot.shares, 0))
  const qtyOpened = num(lot.qty_opened, qtyRemaining)
  const maxPrice = num(lot.max_price, 0)
  const soldRatio = qtyOpened > 0 ? clampRatio((qtyOpened - qtyRemaining) / qtyOpened) : 0
  const profitPct = avgCost > 0 && currentPrice > 0 ? ((currentPrice - avgCost) / avgCost) * 100 : 0
  const maxProfitPct = avgCost > 0 && maxPrice > 0 ? ((maxPrice - avgCost) / avgCost) * 100 : null
  const drawdownPct = maxProfitPct !== null ? maxProfitPct - profitPct : null

  let actionType = '观察'
  let actionLevel = 'low'
  let actionTitle = '观察'

  switch (advice.tag) {
    case '本金警报':
    case '套牢风险':
      actionType = '止损'
      actionLevel = 'high'
      actionTitle = '止损'
      break
    case '防守优先':
    case '减弱容忍':
    case '风险抬升':
    case '保本失败预警':
    case '轻微失守':
      actionType = '防守'
      actionLevel = 'high'
      actionTitle = '防守'
      break
    case '利润回撤警示':
    case '强烈锁盈':
    case '认真锁盈':
    case '建议首次兑现':
    case '已开始兑现':
    case '兑现明显不足':
    case '兑现较好':
    case '已部分锁盈':
      actionType = '锁盈'
      actionLevel = 'medium'
      actionTitle = '锁盈'
      break
    case '继续兑现':
      actionType = '减仓'
      actionLevel = 'medium'
      actionTitle = '减仓'
      break
    case '剩余看趋势':
    case '已有兑现动作':
      actionType = '跟踪'
      actionLevel = 'low'
      actionTitle = '跟踪'
      break
    default:
      actionType = soldRatio > 0 ? '跟踪' : '观察'
      actionLevel = profitPct >= 12 || (drawdownPct !== null && drawdownPct >= 4) ? 'medium' : 'low'
      actionTitle = actionType
      break
  }

  if (actionType === '防守' && profitPct <= -8) {
    actionType = '退出'
    actionTitle = '退出'
  }
  if (actionType === '锁盈' && soldRatio === 0 && profitPct >= 15) {
    actionType = '减仓'
    actionTitle = '减仓'
  }
  if (actionType === '观察' && drawdownPct !== null && drawdownPct >= 3) {
    actionType = '调整仓位'
    actionTitle = '调整仓位'
    actionLevel = 'medium'
  }

  return {
    stock_code: stockCode,
    stock_name: stockName,
    lot_id: lot.lot_id || null,
    action_type: actionType,
    action_level: actionLevel,
    action_title: actionTitle,
    action_message: advice.message,
    source_type: 'lot',
    source_label: '来自分笔建议',
    suggestion_tag: advice.tag,
    current_price: currentPrice,
    avg_cost: avgCost,
    qty_remaining: qtyRemaining,
    profit_rate: profitPct,
    drawdown_pct: drawdownPct
  }
}

let lotAdvice

try {
  lotAdvice = require('./lotAdvice')
} catch (error) {
  if (error && error.code !== 'MODULE_NOT_FOUND') {
    throw error
  }
  console.warn('[lotAdviceCompat] fallback enabled:', error.message)
  lotAdvice = {
    getLotAdviceLite: getLotAdviceLiteFallback,
    buildLotActionReminder: buildLotActionReminderFallback
  }
}

module.exports = lotAdvice
