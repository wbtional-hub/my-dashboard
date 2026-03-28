// server/routes/spend.js
const express = require('express')
const router = express.Router()
const db = require('../db') // 复用你现有的 MySQL 连接池（mysql2/promise）
const crypto = require('crypto')
const gid = () => crypto.randomBytes(9).toString('hex')  // 24位内够用

/* ============= 工具：统一时间口径（左闭右开） ============= */
function pad(n){ return (n<10?'0':'')+n }
function defaultMonthRange(){
  const now = new Date()
  const y = now.getFullYear(), m = now.getMonth()
  const first = `${y}-${pad(m+1)}-01`
  const nextMonthFirst = (m===11) ? `${y+1}-01-01` : `${y}-${pad(m+2)}-01`
  // 左闭右开：from = 当月1号 00:00:00，toOpen = 下月1号 00:00:00
  return { from: first, to: new Date(nextMonthFirst).toISOString().slice(0,10) }
}

// 统一返回 SQL 用的左闭右开边界
function getSqlRange(req){
  let { from, to } = req.query || {}
  if(!from || !to){
    const r = defaultMonthRange()
    from = r.from
    to = r.to
  }
  const fromSQL = `${from} 00:00:00`
  // toOpen: 把 to 推到下一天零点，作为右开区间
  const toDate = new Date(to)
  const toNext = new Date(toDate.getTime() + 24*60*60*1000)
  const toSQL = `${toNext.toISOString().slice(0,10)} 00:00:00`
  return { from, to, fromSQL, toSQL }
}


/* ============= 规范化子查询片段（就地清洗 + 中英文兼容） =============
   - type: '支出'/'expense' => 'expense'；'收入'/'income' => 'income'
   - subtype: '转账'/'transfer' => 'transfer'；空 => 'normal'
   - '(null)'、空白 => NULL
   之后所有统计 SQL 继续：FROM ( ${TX_NORM_SQL} ) tx
======================================================== */
const TX_NORM_SQL = `
  SELECT
    id,
    CAST(amount AS DECIMAL(18,2))                               AS amount,

    /* —— type 统一为英文 —— */
    CASE
      WHEN LOWER(TRIM(type)) IN ('expense','支出','out','-') THEN 'expense'
      WHEN LOWER(TRIM(type)) IN ('income','收入','in','+')   THEN 'income'
      ELSE LOWER(TRIM(type))
    END                                                        AS type,

    /* —— category / merchant / tags 统一空值 —— */
    CASE
      WHEN category='(null)' OR TRIM(category)='' THEN NULL
      ELSE TRIM(category)
    END                                                        AS category,
    CASE
      WHEN merchant='(null)' OR TRIM(merchant)='' THEN NULL
      ELSE TRIM(merchant)
    END                                                        AS merchant,
    CASE
      WHEN tags='(null)' OR TRIM(tags)='' THEN NULL
      ELSE TRIM(tags)
    END                                                        AS tags,

    /* —— subtype 统一为英文（默认 normal）—— */
    CASE
      WHEN LOWER(TRIM(subtype)) IN ('transfer','转账') THEN 'transfer'
      WHEN TRIM(subtype)='' OR subtype IS NULL                THEN 'normal'
      ELSE LOWER(TRIM(subtype))
    END                                                        AS subtype,

    ts
  FROM spend_txn
`;


/* =========================
 * Account（每月期初 & 总预算）
 * ========================= */
router.get('/spend/account', async (req,res)=>{
  const { month } = req.query // 'YYYY-MM'
  const [rows] = await db.query(
    'SELECT month_key, opening_balance, month_budget FROM spend_account WHERE month_key=?',
    [month]
  )
  res.json(rows[0] || null)
})

router.put('/spend/account', async (req,res)=>{
  const { month_key, opening_balance=0, month_budget=0 } = req.body
  await db.query(
    `INSERT INTO spend_account(month_key, opening_balance, month_budget)
     VALUES(?,?,?)
     ON DUPLICATE KEY UPDATE opening_balance=VALUES(opening_balance), month_budget=VALUES(month_budget)`,
    [month_key, opening_balance, month_budget]
  )
  res.json({ ok:true })
})

/* =========================
 * Read-only 月度汇总（不改库）
 * =========================
 * GET /api/spend/summary?month_key=YYYY-MM
 * 口径：左闭右开；排除 transfer；就地清洗
 */
router.get('/spend/summary', async (req, res) => {
  try {
    const monthKey = (req.query.month_key || new Date().toISOString().slice(0, 7)) // 'YYYY-MM'
    const sql = `
      SELECT
        /* 期初：优先 account，否则回溯到当月开始前的净入账（排除transfer） */
        CAST(
          COALESCE(
            (SELECT sa.opening_balance
               FROM spend_account sa
              WHERE sa.month_key = ?
              LIMIT 1),
            (SELECT COALESCE(SUM(
                      CASE WHEN tt.type='income' THEN tt.amount
                           WHEN tt.type='expense' THEN -tt.amount
                           ELSE 0 END
                    ),0)
               FROM (
                     SELECT
                       CAST(amount AS DECIMAL(18,2))     AS amount,
                       LOWER(TRIM(type))                 AS type,
                       COALESCE(NULLIF(TRIM(subtype),''),'normal') AS subtype,
                       ts
                     FROM spend_txn
                    ) tt
              WHERE tt.subtype <> 'transfer'
                AND tt.ts < STR_TO_DATE(CONCAT(?, '-01'), '%Y-%m-%d')
            )
          ) AS DECIMAL(18,2)
        ) AS opening_balance,

        /* 本月收入 */
        CAST(COALESCE((
          SELECT SUM(tt.amount)
            FROM (
                  SELECT
                    CAST(amount AS DECIMAL(18,2))     AS amount,
                    LOWER(TRIM(type))                 AS type,
                    COALESCE(NULLIF(TRIM(subtype),''),'normal') AS subtype,
                    ts
                  FROM spend_txn
                 ) tt
           WHERE tt.type='income'
             AND tt.subtype <> 'transfer'
             AND tt.ts >= STR_TO_DATE(CONCAT(?, '-01'), '%Y-%m-%d')
             AND tt.ts <  DATE_ADD(STR_TO_DATE(CONCAT(?, '-01'), '%Y-%m-%d'), INTERVAL 1 MONTH)
        ),0) AS DECIMAL(18,2)) AS income_sum,

        /* 本月支出 */
        CAST(COALESCE((
          SELECT SUM(tt.amount)
            FROM (
                  SELECT
                    CAST(amount AS DECIMAL(18,2))     AS amount,
                    LOWER(TRIM(type))                 AS type,
                    COALESCE(NULLIF(TRIM(subtype),''),'normal') AS subtype,
                    ts
                  FROM spend_txn
                 ) tt
           WHERE tt.type='expense'
             AND tt.subtype <> 'transfer'
             AND tt.ts >= STR_TO_DATE(CONCAT(?, '-01'), '%Y-%m-%d')
             AND tt.ts <  DATE_ADD(STR_TO_DATE(CONCAT(?, '-01'), '%Y-%m-%d'), INTERVAL 1 MONTH)
        ),0) AS DECIMAL(18,2)) AS expense_sum
    `;

    const params = [monthKey, monthKey, monthKey, monthKey, monthKey, monthKey];
    const [rows] = await db.query(sql, params);
    const row = rows[0] || { opening_balance: 0, income_sum: 0, expense_sum: 0 };

    const [[acc]] = await db.query(
      'SELECT month_budget FROM spend_account WHERE month_key=? LIMIT 1',
      [monthKey]
    );
    const [[bal]] = await db.query(
      `SELECT COALESCE(SUM(
          CASE
            WHEN LOWER(TRIM(type))='income'
                 AND COALESCE(NULLIF(TRIM(subtype),''),'normal')<>'transfer' THEN amount
            WHEN LOWER(TRIM(type))='expense'
                 AND COALESCE(NULLIF(TRIM(subtype),''),'normal')<>'transfer' THEN -amount
            ELSE 0
          END
        ),0) AS balance
       FROM spend_txn`
    )
    res.json({
      month_key: monthKey,
      opening_balance: Number(row.opening_balance || 0),
      income_sum: Number(row.income_sum || 0),
      expense_sum: Number(row.expense_sum || 0),
      month_budget: Number(acc?.month_budget || 0),
      current_balance: Number(bal?.balance || 0)
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: '汇总失败' });
  }
});

// 全局余额：与时间段无关，排除 transfer
router.get('/spend/balance', async (_req, res) => {
  const [rows] = await db.query(
    `SELECT COALESCE(SUM(
        CASE
          WHEN LOWER(TRIM(type))='income'
               AND COALESCE(NULLIF(TRIM(subtype),''),'normal')<>'transfer' THEN amount
          WHEN LOWER(TRIM(type))='expense'
               AND COALESCE(NULLIF(TRIM(subtype),''),'normal')<>'transfer' THEN -amount
          ELSE 0
        END
      ),0) AS balance
     FROM spend_txn`
  )
  res.json({ balance: Number(rows?.[0]?.balance || 0) })
})

/* =========================
 * Categories（类别）
 * ========================= */
router.post('/spend/categories/ensure', async (req,res)=>{
  const { name, kind='expense' } = req.body
  const [rows] = await db.query('SELECT id, kind FROM spend_category WHERE name=? LIMIT 1', [name])
  if (!rows[0]) {
    await db.query('INSERT INTO spend_category(name, month_budget, kind) VALUES(?, 0, ?)', [name, kind])
  } else {
    const cur = rows[0].kind
    if (cur !== kind && cur !== 'both') {
      await db.query('UPDATE spend_category SET kind="both" WHERE id=?', [rows[0].id])
    }
  }
  res.json({ ok:true })
})

router.get('/spend/categories', async (_req,res)=>{
  const [rows] = await db.query(
    'SELECT id, name, month_budget AS budget, kind FROM spend_category ORDER BY id ASC'
  )
  res.json(rows)
})

router.post('/spend/categories', async (req,res)=>{
  const { name, budget=0, kind='expense' } = req.body
  const [ret] = await db.query(
    'INSERT INTO spend_category(name, month_budget, kind) VALUES(?,?,?)',
    [name, budget, kind]
  )
  res.json({ id: ret.insertId })
})

router.put('/spend/categories/:id', async (req,res)=>{
  const { id } = req.params
  const { name, budget=0, kind='expense' } = req.body
  await db.query(
    'UPDATE spend_category SET name=?, month_budget=?, kind=? WHERE id=?',
    [name, budget, kind, id]
  )
  res.json({ ok:true })
})

router.delete('/spend/categories/:id', async (req,res)=>{
  await db.query('DELETE FROM spend_category WHERE id=?', [req.params.id])
  res.json({ ok:true })
})

router.get('/spend/categories/names', async (req,res)=>{
  const kind = (req.query.kind || '').toLowerCase()
  const [rows1] = await db.query(
    `SELECT name
       FROM spend_category
      WHERE (? = '' OR kind IN (?, 'both'))
      ORDER BY id DESC`,
    [kind, kind]
  )
  const [rows2] = await db.query(
    `SELECT DISTINCT category AS name
       FROM spend_txn
      WHERE (? = '' OR type = ?)`,
    [kind, kind]
  )
  const set = new Set()
  ;[...rows1, ...rows2].forEach(r => { if (r?.name) set.add(r.name) })
  res.json([...set])
})

/* =========================
 * Bills（必要账单）
 * ========================= */
router.get('/spend/bills', async (_req,res)=>{
  const [rows] = await db.query(
    'SELECT id, name, amount, due_day, cycle, anchor_month FROM spend_bill ORDER BY COALESCE(due_day,31) ASC, id ASC'
  )
  res.json(rows)
})

router.get('/spend/bills/find', async (req,res)=>{
  const { name } = req.query
  const [rows] = await db.query('SELECT id, name FROM spend_bill WHERE name=? LIMIT 1', [name])
  res.json(rows[0] || null)
})

router.post('/spend/bills', async (req,res)=>{
  const { name, amount=0, due_day=null, cycle='monthly', anchor_month=null } = req.body
  const [ret] = await db.query(
    'INSERT INTO spend_bill(name, amount, due_day, cycle, anchor_month) VALUES(?,?,?,?,?)',
    [name, amount, due_day, cycle, anchor_month]
  )
  res.json({ id: ret.insertId })
})

router.put('/spend/bills/:id', async (req,res)=>{
  const { id } = req.params
  const { name, amount=0, due_day=null, cycle='monthly', anchor_month=null } = req.body
  await db.query(
    'UPDATE spend_bill SET name=?, amount=?, due_day=?, cycle=?, anchor_month=? WHERE id=?',
    [name, amount, due_day, cycle, anchor_month, id]
  )
  res.json({ ok:true })
})

router.delete('/spend/bills/:id', async (req,res)=>{
  await db.query('DELETE FROM spend_bill WHERE id=?', [req.params.id])
  res.json({ ok:true })
})

/* =========================
 * Txns（支出/收入）
 * ========================= */
router.get('/spend/txns', async (req,res)=>{
  const { from, to, fromSQL, toSQL } = getSqlRange(req)
  const [rows] = await db.query(
    `SELECT id, type, amount, category, essential, note, ts
       FROM spend_txn
      WHERE ts >= ? AND ts < ?
      ORDER BY ts DESC, id DESC`,
    [fromSQL, toSQL]
  )
  res.json(rows)
})

router.post('/spend/txns', async (req,res)=>{
  const { type, amount, category, essential=0, note='', ts } = req.body
  const tsSQL = ts ? ts.replace('T',' ').slice(0,19) : new Date().toISOString().slice(0,19).replace('T',' ')
  const [ret] = await db.query(
    'INSERT INTO spend_txn(type, amount, category, essential, note, ts) VALUES(?,?,?,?,?,?)',
    [type, amount, category, essential?1:0, note, tsSQL]
  )
  res.json({ id: ret.insertId })
})

router.delete('/spend/txns/:id', async (req,res)=>{
  await db.query('DELETE FROM spend_txn WHERE id=?', [req.params.id])
  res.json({ ok:true })
})

/* =========================
 * Stats（聚合）
 * ========================= */
router.get('/spend/monthly', async (req,res)=>{
  const months = Math.max(1, Math.min(24, Number(req.query.months||6)))
  const [rows] = await db.query(
    `SELECT DATE_FORMAT(ts,'%Y-%m') AS month_key,
            SUM(CASE WHEN type='expense' AND subtype<>'transfer' THEN amount ELSE 0 END) AS expense
       FROM ( ${TX_NORM_SQL} ) tx
      GROUP BY DATE_FORMAT(ts,'%Y-%m')
      ORDER BY month_key ASC`
  )
  res.json(rows.slice(-months))
})

router.get('/spend/cat-this-month', async (_req,res)=>{
  const now = new Date()
  const y = now.getFullYear(), m = now.getMonth()+1
  const monthKey = `${y}-${pad(m)}`
  const monthStart = `${monthKey}-01 00:00:00`
  const nextMonth = new Date(`${monthKey}-01T00:00:00Z`)
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1)
  const nextMonthStr = `${nextMonth.getUTCFullYear()}-${pad(nextMonth.getUTCMonth()+1)}-01 00:00:00`

  const [rows] = await db.query(
    `SELECT COALESCE(category,'(未分类)') AS category, SUM(amount) AS total
       FROM ( ${TX_NORM_SQL} ) tx
      WHERE type='expense' AND subtype<>'transfer'
        AND ts >= ? AND ts < ?
      GROUP BY category
      ORDER BY total DESC`,
    [monthStart, nextMonthStr]
  )
  res.json(rows)
})

/* ====== 交易：更新、搜索、导入导出、拆分、转账 ====== */
router.put('/spend/txns/:id', async (req,res)=>{
  const { id } = req.params
  const { type, amount, category, essential=0, note='', ts, merchant='', tags='' } = req.body
  const tsSQL = ts ? ts.replace('T',' ').slice(0,19) : null
  await db.query(
    `UPDATE spend_txn
        SET type=?, amount=?, category=?, essential=?, note=?, ts=COALESCE(?, ts),
            merchant=?, tags=?
      WHERE id=?`,
    [type, amount, category, essential?1:0, note, tsSQL, merchant, tags, id]
  )
  res.json({ ok:true })
})

router.post('/spend/txns/batch-delete', async (req,res)=>{
  const { ids=[] } = req.body
  if(!Array.isArray(ids) || ids.length===0) return res.json({ ok:true, deleted:0 })
  const [ret] = await db.query(`DELETE FROM spend_txn WHERE id IN (${ids.map(_=>'?').join(',')})`, ids)
  res.json({ ok:true, deleted: ret.affectedRows || 0 })
})

router.get('/spend/txns/search', async (req,res)=>{
  const { fromSQL, toSQL } = getSqlRange(req)
  const { keyword='', type='', category='', essential='', min='', max='' } = req.query

  const where = []
  const args = []
  if(type)     { where.push('type=?'); args.push(type) }
  if(category) { where.push('category=?'); args.push(category) }
  if(essential!=='') { where.push('essential=?'); args.push(Number(!!Number(essential))) }
  if(min) { where.push('amount>=?'); args.push(Number(min)) }
  if(max) { where.push('amount<=?'); args.push(Number(max)) }
  if(keyword){
    where.push('(note LIKE ? OR merchant LIKE ? OR tags LIKE ?)')
    args.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`)
  }
  where.push('ts >= ? AND ts < ?')
  args.push(fromSQL, toSQL)

  const sql = `SELECT id,type,amount,category,essential,note,ts,merchant,tags,subtype,group_id
                 FROM spend_txn
                ${where.length?'WHERE '+where.join(' AND '):''}
                ORDER BY ts DESC, id DESC
                LIMIT 500`
  const [rows] = await db.query(sql, args)
  res.json(rows)
})

router.get('/spend/txns/export-csv', async (_req,res)=>{
  const [rows] = await db.query(
    `SELECT id,type,amount,category,essential,note,ts,merchant,tags,subtype,group_id
       FROM spend_txn ORDER BY ts DESC, id DESC LIMIT 5000`
  )
  const header = 'id,type,amount,category,essential,note,ts,merchant,tags,subtype,group_id'
  const body = rows.map(r=>[
    r.id,
    r.type,
    r.amount,
    r.category,
    r.essential,
    String(r.note||'').replace(/,/g,' '),
    (r.ts instanceof Date ? r.ts.toISOString().slice(0,19).replace('T',' ')
                          : String(r.ts).slice(0,19).replace('T',' ')),
    r.merchant||'',
    r.tags||'',
    r.subtype||'normal',
    r.group_id||''
  ].join(',')).join('\n')
  res.setHeader('Content-Type','text/csv; charset=utf-8')
  res.setHeader('Content-Disposition','attachment; filename=spend_txns.csv')
  res.send(header+'\n'+body)
})

router.post('/spend/txns/import-csv', async (req,res)=>{
  const { rows=[] } = req.body
  if(!Array.isArray(rows) || rows.length===0) return res.json({ ok:true, inserted:0 })
  let cnt=0
  for(const r of rows){
    const [type,amount,category,essential,note,ts,merchant='',tags=''] = r
    if(!type || !amount || !category) continue
    const tsSQL = ts ? String(ts).slice(0,19).replace('T',' ') : new Date().toISOString().slice(0,19).replace('T',' ')
    await db.query(
      `INSERT INTO spend_txn(type,amount,category,essential,note,ts,merchant,tags)
       VALUES(?,?,?,?,?,?,?,?)`,
      [type,Number(amount),category, essential?1:0, note||'', tsSQL, merchant, tags]
    )
    cnt++
  }
  res.json({ ok:true, inserted:cnt })
})

router.post('/spend/txns/split', async (req,res)=>{
  const { base, parts=[] } = req.body
  if(!Array.isArray(parts) || parts.length===0) return res.status(400).json({ message:'no parts' })
  const gidVal = gid()
  for(const p of parts){
    const tsSQL = (base.ts ? base.ts : new Date().toISOString()).slice(0,19).replace('T',' ')
    await db.query(
      `INSERT INTO spend_txn(type,amount,category,essential,note,ts,merchant,tags,subtype,group_id)
       VALUES(?,?,?,?,?,?,?,?, 'split', ?)`,
      [p.type, Number(p.amount||0), p.category, base.essential?1:0, base.note||'', tsSQL, base.merchant||'', base.tags||'', gidVal]
    )
  }
  res.json({ ok:true, group_id: gidVal })
})

router.post('/spend/transfer', async (req,res)=>{
  const { from_account, to_account, amount, ts, note='' } = req.body
  if(!amount || !from_account || !to_account) return res.status(400).json({ message:'bad params' })
  const gidVal = gid()
  const tsSQL = (ts ? ts : new Date().toISOString()).slice(0,19).replace('T',' ')
  await db.query(
    `INSERT INTO spend_txn(type,amount,category,essential,note,ts,subtype,group_id)
     VALUES('expense', ?, ?, 1, ?, ?, 'transfer', ?)`,
    [Number(amount), `转出:${from_account}->${to_account}`, note, tsSQL, gidVal]
  )
  await db.query(
    `INSERT INTO spend_txn(type,amount,category,essential,note,ts,subtype,group_id)
     VALUES('income', ?, ?, 1, ?, ?, 'transfer', ?)`,
    [Number(amount), `转入:${to_account}<=${from_account}`, note, tsSQL, gidVal]
  )
  res.json({ ok:true, group_id: gidVal })
})

/* ====== 类别预算（含结转） ====== */
router.get('/spend/cat-budget', async (req,res)=>{
  const { month_key } = req.query
  if(!month_key) return res.status(400).json({ message:'month_key required' })
  const [cats] = await db.query(`SELECT id,name,month_budget AS base_budget FROM spend_category ORDER BY id ASC`)
  const [rows] = await db.query(
    `SELECT category_id,budget,rollover_mode,rollover_ratio
       FROM spend_cat_budget WHERE month_key=?`, [month_key]
  )
  const map = new Map(rows.map(r=>[r.category_id, r]))
  // 上月剩余额度（支出类）
  const [prevSpend] = await db.query(
    `SELECT c.id AS category_id, COALESCE(b.budget, c.month_budget) AS bud,
            COALESCE(SUM(CASE WHEN t.type='expense' THEN t.amount ELSE 0 END),0) AS used
       FROM spend_category c
  LEFT JOIN spend_cat_budget b
         ON b.category_id=c.id AND b.month_key=DATE_FORMAT(DATE_SUB(STR_TO_DATE(CONCAT(?,'-01'),'%Y-%m-%d'), INTERVAL 1 MONTH),'%Y-%m')
  LEFT JOIN spend_txn t
         ON t.category=c.name
        AND DATE_FORMAT(t.ts,'%Y-%m') = DATE_FORMAT(DATE_SUB(STR_TO_DATE(CONCAT(?,'-01'),'%Y-%m-%d'), INTERVAL 1 MONTH),'%Y-%m')
      GROUP BY c.id, b.budget, c.month_budget`,
    [month_key, month_key]
  )

  const prevMap = new Map(prevSpend.map(r=>[r.category_id, Number(r.bud||0) - Number(r.used||0)]))
  const out = cats.map(c=>{
    const o = map.get(c.id)
    let budget = o ? Number(o.budget||0) : Number(c.base_budget||0)
    const remainPrev = prevMap.get(c.id) || 0
    if(o?.rollover_mode==='full') budget += Math.max(0, remainPrev)
    if(o?.rollover_mode==='ratio') budget += Math.max(0, remainPrev) * Number(o.rollover_ratio||0)
    return {
      category_id: c.id,
      name: c.name,
      month_budget: Number(budget.toFixed(2)),
      rollover_mode: o?.rollover_mode || 'none',
      rollover_ratio: Number(o?.rollover_ratio||0)
    }
  })
  res.json(out)
})

router.put('/spend/cat-budget', async (req,res)=>{
  const { month_key, items=[] } = req.body
  if(!month_key || !Array.isArray(items)) return res.status(400).json({ message:'bad params' })
  for(const it of items){
    await db.query(
      `INSERT INTO spend_cat_budget(month_key,category_id,budget,rollover_mode,rollover_ratio)
       VALUES(?,?,?,?,?)
       ON DUPLICATE KEY UPDATE budget=VALUES(budget),rollover_mode=VALUES(rollover_mode),rollover_ratio=VALUES(rollover_ratio)`,
      [month_key, it.category_id, Number(it.month_budget||0), (it.rollover_mode||'none'), Number(it.rollover_ratio||0)]
    )
  }
  res.json({ ok:true })
})

router.get('/spend/bills/calendar', async (req,res)=>{
  const { month_key } = req.query
  if(!month_key) return res.status(400).json({ message:'month_key required' })
  const [rows] = await db.query(`SELECT id,name,amount,due_day,cycle,anchor_month FROM spend_bill ORDER BY id ASC`)
  const [y,m] = month_key.split('-').map(Number)
  const endDay = new Date(y, m, 0).getDate()
  const inMonth = (due) => `${month_key}-${String(Math.min(due||1, endDay)).padStart(2,'0')}`
  const ret = []
  for(const b of rows){
    const cyc = b.cycle || 'monthly'
    const am = Number(b.anchor_month||1)
    if(cyc==='monthly') ret.push({ ...b, date: inMonth(b.due_day) })
    else if(cyc==='quarterly'){
      const months = [am, am+3, am+6, am+9].map(x=> ((x-1)%12)+1 )
      if(months.includes(m)) ret.push({ ...b, date: inMonth(b.due_day) })
    }else if(cyc==='yearly'){
      if(m===am) ret.push({ ...b, date: inMonth(b.due_day) })
    }
  }
  res.json(ret.sort((a,b)=> a.date.localeCompare(b.date)))
})

router.get('/spend/templates', async (_req,res)=>{
  const [rows] = await db.query(`SELECT id,name,type,amount,category,essential,note FROM spend_template ORDER BY id DESC`)
  res.json(rows)
})
router.post('/spend/templates', async (req,res)=>{
  const { name, type, amount=0, category, essential=0, note='' } = req.body
  const [ret] = await db.query(
    `INSERT INTO spend_template(name,type,amount,category,essential,note) VALUES(?,?,?,?,?,?)`,
    [name,type,Number(amount),category, essential?1:0, note]
  )
  res.json({ id: ret.insertId })
})
router.delete('/spend/templates/:id', async (req,res)=>{
  await db.query(`DELETE FROM spend_template WHERE id=?`, [req.params.id])
  res.json({ ok:true })
})

/* =========================
 * Insights（纯统计，像微信账单）— 全部改为子查询写法
 * ========================= */

// 总览
router.get('/spend/insights/summary', async (req,res)=>{
  const { from, to, fromSQL, toSQL } = getSqlRange(req)
  const [[tot]] = await db.query(
    `SELECT
       SUM(CASE WHEN type='expense' AND subtype<>'transfer' THEN amount ELSE 0 END) AS expense_sum,
       SUM(CASE WHEN type='income'  AND subtype<>'transfer' THEN amount ELSE 0 END) AS income_sum,
       SUM(CASE WHEN subtype<>'transfer' THEN 1 ELSE 0 END) AS txn_count
     FROM ( ${TX_NORM_SQL} ) tx
     WHERE ts >= ? AND ts < ?`,
    [fromSQL, toSQL]
  )
  const [[avg]] = await db.query(
    `SELECT AVG(amount) AS avg_expense
       FROM ( ${TX_NORM_SQL} ) tx
      WHERE type='expense' AND subtype<>'transfer' AND ts >= ? AND ts < ?`,
    [fromSQL, toSQL]
  )
  const [[topCat]] = await db.query(
    `SELECT COALESCE(category,'(未分类)') AS category, SUM(amount) AS total
       FROM ( ${TX_NORM_SQL} ) tx
      WHERE type='expense' AND subtype<>'transfer' AND ts >= ? AND ts < ?
      GROUP BY category ORDER BY total DESC LIMIT 1`,
    [fromSQL, toSQL]
  )
  const [[topMer]] = await db.query(
    `SELECT COALESCE(merchant,'(未填写)') AS merchant, SUM(amount) AS total
       FROM ( ${TX_NORM_SQL} ) tx
      WHERE type='expense' AND subtype<>'transfer' AND ts >= ? AND ts < ?
      GROUP BY merchant ORDER BY total DESC LIMIT 1`,
    [fromSQL, toSQL]
  )
  res.json({
    expense_sum: Number(tot?.expense_sum||0),
    income_sum: Number(tot?.income_sum||0),
    net: Number(((tot?.income_sum||0) - (tot?.expense_sum||0)).toFixed(2)),
    txn_count: Number(tot?.txn_count||0),
    avg_ticket: Number(avg?.avg_expense||0),
    top_category: topCat?.category || null,
    top_category_total: Number(topCat?.total||0),
    top_merchant: topMer?.merchant || null,
    top_merchant_total: Number(topMer?.total||0)
  })
})

// 类别占比
router.get('/spend/insights/by-category', async (req,res)=>{
  const metric = (req.query.metric||'amount').toLowerCase() // amount|count
  const { fromSQL, toSQL } = getSqlRange(req)

  const [[sumRow]] = await db.query(
    `SELECT COALESCE(SUM(amount),0) AS total
       FROM ( ${TX_NORM_SQL} ) tx
      WHERE type='expense' AND subtype<>'transfer' AND ts >= ? AND ts < ?`,
    [fromSQL, toSQL]
  )
  const totalExpense = Number(sumRow?.total || 0)

  const metricExpr = metric==='count' ? 'COUNT(*)' : 'SUM(amount)'
  const [rows] = await db.query(
    `SELECT COALESCE(category,'(未分类)') AS name,
            ${metricExpr} AS val,
            SUM(amount) AS amt,
            COUNT(*) AS cnt
       FROM ( ${TX_NORM_SQL} ) tx
      WHERE type='expense' AND subtype<>'transfer' AND ts >= ? AND ts < ?
      GROUP BY name
      ORDER BY val DESC`,
    [fromSQL, toSQL]
  )
  res.json(rows.map(r=>({
    name: r.name,
    value: metric==='count' ? Number(r.cnt||0) : Number(r.amt||0),
    count: Number(r.cnt||0),
    percent: totalExpense ? Number((Number(r.amt||0)/totalExpense*100).toFixed(2)) : 0
  })))
})

// 日累计
router.get('/spend/insights/daily', async (req,res)=>{
  const { fromSQL, toSQL } = getSqlRange(req)
  const [rows] = await db.query(
    `SELECT DATE_FORMAT(ts,'%Y-%m-%d') AS d, SUM(amount) AS v
       FROM ( ${TX_NORM_SQL} ) tx
      WHERE type='expense' AND subtype<>'transfer' AND ts >= ? AND ts < ?
      GROUP BY DATE_FORMAT(ts,'%Y-%m-%d')
      ORDER BY d ASC`,
    [fromSQL, toSQL]
  )
  let run=0
  const out = rows.map(r=>{ run += Number(r.v||0); return { date:r.d, value: run }})
  res.json(out)
})

// 月汇总
router.get('/spend/insights/monthly', async (req,res)=>{
  const months = Math.max(1, Math.min(24, Number(req.query.months||6)))
  const [rows] = await db.query(
    `SELECT DATE_FORMAT(ts,'%Y-%m') AS m,
            SUM(CASE WHEN type='expense' AND subtype<>'transfer' THEN amount ELSE 0 END) AS expense,
            SUM(CASE WHEN type='income'  AND subtype<>'transfer' THEN amount ELSE 0 END) AS income
       FROM ( ${TX_NORM_SQL} ) tx
      GROUP BY DATE_FORMAT(ts,'%Y-%m')
      ORDER BY m ASC`
  )
  res.json(rows.slice(-months).map(r=>({ month: r.m, expense: Number(r.expense||0), income: Number(r.income||0) })))
})

// Top 商户（保留但不在你的报表页使用）
router.get('/spend/insights/top-merchants', async (req,res)=>{
  const metric = (req.query.metric||'amount').toLowerCase() // amount|count
  const limit = Math.max(1, Math.min(20, Number(req.query.limit||10)))
  const { fromSQL, toSQL } = getSqlRange(req)
  const metricExpr = metric==='count' ? 'COUNT(*)' : 'SUM(amount)'
  const [rows] = await db.query(
    `SELECT COALESCE(merchant,'(未填写)') AS merchant,
            ${metricExpr} AS val,
            SUM(amount) AS total,
            COUNT(*) AS cnt
       FROM ( ${TX_NORM_SQL} ) tx
      WHERE type='expense' AND subtype<>'transfer' AND ts >= ? AND ts < ?
      GROUP BY merchant
      ORDER BY val DESC
      LIMIT ?`,
    [fromSQL, toSQL, limit]
  )
  res.json(rows.map(r=>({ merchant: r.merchant, total: Number(r.total||0), count: Number(r.cnt||0) })))
})

// 统计明细（只保留 构成/热力/每日）
router.get('/spend/insights/detail', async (req, res) => {
  try {
    const { from, to, fromSQL, toSQL } = getSqlRange(req)

    const [[sumRow]] = await db.query(
      `SELECT COALESCE(SUM(amount),0) AS total
         FROM ( ${TX_NORM_SQL} ) tx
        WHERE type='expense' AND subtype<>'transfer' AND ts >= ? AND ts < ?`,
      [fromSQL, toSQL]
    )
    const totalExpense = Number(sumRow?.total || 0)

    const [cats] = await db.query(
      `SELECT COALESCE(category,'(未分类)') AS category,
              SUM(amount) AS total,
              COUNT(*) AS cnt,
              ROUND(SUM(amount)/NULLIF(COUNT(*),0),2) AS avg,
              MAX(amount) AS max_spend,
              MIN(amount) AS min_spend
         FROM ( ${TX_NORM_SQL} ) tx
        WHERE type='expense' AND subtype<>'transfer' AND ts >= ? AND ts < ?
        GROUP BY category
        ORDER BY total DESC`,
      [fromSQL, toSQL]
    )
    const categories = cats.map(r => ({
      category: r.category,
      total: Number(r.total || 0),
      count: Number(r.cnt || 0),
      avg: Number(r.avg || 0),
      max: Number(r.max_spend || 0),
      min: Number(r.min_spend || 0),
      percent: totalExpense ? Number((Number(r.total || 0) / totalExpense * 100).toFixed(2)) : 0
    }))

    const [wh] = await db.query(
      `SELECT DAYOFWEEK(ts) AS weekday, HOUR(ts) AS hour, SUM(amount) AS total
         FROM ( ${TX_NORM_SQL} ) tx
        WHERE type='expense' AND subtype<>'transfer' AND ts >= ? AND ts < ?
        GROUP BY DAYOFWEEK(ts), HOUR(ts)
        ORDER BY weekday, hour`,
      [fromSQL, toSQL]
    )
    const heat = wh.map(r => ({
      weekday: Number(r.weekday || 0), // 1..7 （周日=1）
      hour: Number(r.hour || 0),       // 0..23
      value: Number(r.total || 0)
    }))

    const [daily] = await db.query(
      `SELECT DATE_FORMAT(ts,'%Y-%m-%d') AS d, SUM(amount) AS v, COUNT(*) AS cnt
         FROM ( ${TX_NORM_SQL} ) tx
        WHERE type='expense' AND subtype<>'transfer' AND ts >= ? AND ts < ?
        GROUP BY DATE_FORMAT(ts,'%Y-%m-%d')
        ORDER BY d ASC`,
      [fromSQL, toSQL]
    )
    const dailySeries = daily.map(r => ({ date: r.d, total: Number(r.v || 0), count: Number(r.cnt || 0) }))

    res.json({
      range: { from, to },
      total_expense: totalExpense,
      categories,
      heatmap: heat,
      daily: dailySeries
    })
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: 'insights/detail 统计失败' })
  }
})

module.exports = router
