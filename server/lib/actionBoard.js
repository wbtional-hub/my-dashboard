const pool = require('../db')
const { buildLotActionReminder } = require('./lotAdviceCompat')

function normalizeCode(code = '') {
  return String(code).trim().toLowerCase().replace(/^(sh|sz)/, '')
}

function addPrefix(code = '') {
  return /^\d{6}$/.test(code) ? (code.startsWith('6') ? `sh${code}` : `sz${code}`) : code
}

function num(v, def = 0) {
  const n = Number(v)
  return Number.isFinite(n) ? n : def
}

function normalizeMonth(v = '') {
  const s = String(v || '').trim()
  const m = s.match(/^(\d{4}-\d{2})/)
  return m ? m[1] : todayDate().slice(0, 7)
}

function normalizeDate(v = '') {
  const s = String(v || '').trim()
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/)
  return m ? m[1] : todayDate()
}

function todayDate() {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function shiftDate(dateStr, offsetDays) {
  const [y, m, d] = normalizeDate(dateStr).split('-').map(Number)
  const date = new Date(y, m - 1, d + offsetDays)
  const yy = date.getFullYear()
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${yy}-${mm}-${dd}`
}

function listMonthDates(month) {
  const [year, mon] = normalizeMonth(month).split('-').map(Number)
  const days = new Date(year, mon, 0).getDate()
  return Array.from({ length: days }, (_, index) => {
    const day = String(index + 1).padStart(2, '0')
    return `${year}-${String(mon).padStart(2, '0')}-${day}`
  })
}

function actionLevelRank(level) {
  if (level === 'high') return 3
  if (level === 'medium') return 2
  return 1
}

function strengthRank(strength) {
  if (strength === 'urgent') return 3
  if (strength === 'important') return 2
  return 1
}

function resolveReminderStrength(level, dateStr, today) {
  if (level === 'high') {
    if (dateStr === today) return 'urgent'
    return 'important'
  }
  if (level === 'medium') return 'important'
  return 'normal'
}

function resolveActionStatus(level, dateStr, today) {
  if (dateStr < today) return 'pending'
  if (level === 'high') return 'triggered'
  if (level === 'medium') return 'pending'
  return 'waiting'
}

function enrichActionItem(item, dateStr, today) {
  const reminderStrength = resolveReminderStrength(item.action_level, dateStr, today)
  const actionStatus = resolveActionStatus(item.action_level, dateStr, today)
  return {
    ...item,
    action_priority: item.action_level,
    action_status: actionStatus,
    reminder_strength: reminderStrength,
    action_condition: item.action_message
  }
}

async function loadOpenLotRows() {
  const [rows] = await pool.query(
    `SELECT
        p.stock_code,
        p.stock_name,
        (
          SELECT sq.current_price
            FROM stock_quotes sq
           WHERE sq.stock_code = p.stock_code
           ORDER BY sq.update_time DESC, sq.record_date DESC
           LIMIT 1
        ) AS current_price,
        l.lot_id,
        DATE_FORMAT(l.open_time,'%Y-%m-%d %H:%i:%s') AS open_time,
        l.avg_cost,
        l.qty_opened,
        l.qty_remaining,
        l.max_price
     FROM positions p
     JOIN position_lots l
       ON l.stock_code = p.stock_code
      AND l.qty_remaining > 0
    WHERE p.position > 0
    ORDER BY p.stock_code ASC, l.open_time ASC, l.lot_id ASC`
  )
  return rows || []
}

async function buildCurrentActionItems() {
  const rows = await loadOpenLotRows()
  return rows
    .map((row) => buildLotActionReminder({
      stock_code: addPrefix(normalizeCode(row.stock_code)),
      stock_name: row.stock_name || addPrefix(normalizeCode(row.stock_code)),
      current_price: num(row.current_price, 0),
      lot: {
        lot_id: row.lot_id,
        open_time: row.open_time,
        avg_cost: num(row.avg_cost, 0),
        qty_opened: num(row.qty_opened, 0),
        qty_remaining: num(row.qty_remaining, 0),
        max_price: num(row.max_price, 0)
      }
    }))
    .sort((a, b) => {
      const levelGap = actionLevelRank(b.action_level) - actionLevelRank(a.action_level)
      if (levelGap !== 0) return levelGap
      return String(a.stock_code || '').localeCompare(String(b.stock_code || ''))
    })
}

function projectActionDates(items, month, today) {
  if (!items.length) return []
  const monthValue = normalizeMonth(month)
  const hasHigh = items.some(item => item.action_level === 'high')
  const startDate = hasHigh ? shiftDate(today, -1) : today
  const dates = listMonthDates(monthValue).filter(date => date >= startDate)
  const highestLevel = items.reduce((acc, item) => (
    actionLevelRank(item.action_level) > actionLevelRank(acc) ? item.action_level : acc
  ), 'low')

  return dates.map((date) => ({
    date,
    level: highestLevel,
    strength: resolveReminderStrength(highestLevel, date, today),
    count: items.length
  }))
}

function buildActionListForDate(items, dateStr, today) {
  const date = normalizeDate(dateStr)
  const earliestDate = items.some(item => item.action_level === 'high') ? shiftDate(today, -1) : today
  if (date < earliestDate) return []

  return items
    .map((item) => enrichActionItem(item, date, today))
    .sort((a, b) => {
      const levelGap = actionLevelRank(b.action_level) - actionLevelRank(a.action_level)
      if (levelGap !== 0) return levelGap
      const strengthGap = strengthRank(b.reminder_strength) - strengthRank(a.reminder_strength)
      if (strengthGap !== 0) return strengthGap
      return String(a.stock_code || '').localeCompare(String(b.stock_code || ''))
    })
}

module.exports = {
  todayDate,
  normalizeDate,
  normalizeMonth,
  buildCurrentActionItems,
  buildActionListForDate,
  projectActionDates
}
