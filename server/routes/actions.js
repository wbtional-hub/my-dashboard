const express = require('express')
const router = express.Router()
const {
  todayDate,
  normalizeDate,
  normalizeMonth,
  buildCurrentActionItems,
  buildActionListForDate,
  projectActionDates
} = require('../lib/actionBoard')

router.get('/dates', async (req, res) => {
  try {
    const month = normalizeMonth(req.query?.month)
    const today = todayDate()
    const items = await buildCurrentActionItems()
    return res.json({
      success: true,
      dates: projectActionDates(items, month, today)
    })
  } catch (err) {
    console.error('[actions/dates] error:', err)
    return res.status(500).json({ success: false, dates: [] })
  }
})

router.get('/list', async (req, res) => {
  try {
    const date = normalizeDate(req.query?.date)
    const today = todayDate()
    const items = await buildCurrentActionItems()
    return res.json({
      success: true,
      data: buildActionListForDate(items, date, today)
    })
  } catch (err) {
    console.error('[actions/list] error:', err)
    return res.status(500).json({ success: false, data: [] })
  }
})

module.exports = router
