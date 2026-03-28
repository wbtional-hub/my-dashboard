const express = require('express');
const router = express.Router();

const db = require('../db');
const multer = require('multer');
const ExcelJS = require('exceljs');
const upload = multer({ storage: multer.memoryStorage() });
// === 统一请求日志（含耗时、uid、方法、路径、状态码）===
router.use(async (req, res, next) => {
  const start = Date.now();
  const uid = await resolveUserId(req).catch(()=>null);
  const tag = `[study ${req.method} ${req.originalUrl}] uid=${uid ?? '-'}`
  res.on('finish', () => {
    const ms = Date.now() - start;
    console.log(`${tag} -> ${res.statusCode} (${ms}ms)`)
  })
  next();
});
// 顶部工具
function canonSubjectName(name = '') {
  const n = String(name).trim()
    .replace(/\s+/g, '')        // 去空白
    .replace(/[（）()]/g, '')   // 去括号
  // 常见别名合并
  if (/(道德与法治|道法|思政)/.test(n)) return '政治'
  if (/生物学/.test(n)) return '生物'
  if (/物理学/.test(n)) return '物理'
  return n
}
// ===== 细项预设（福建常见题型，供前端一键填充；仅作建议，可删改） =====
const ITEM_PRESETS = {
  '数学': [
    { item_group: '选择题', item_name: '选择题', full_score: 40, score: 0 },
    { item_group: '填空题', item_name: '填空题', full_score: 20, score: 0 },
    { item_group: '解答题', item_name: '解答题', full_score: 90, score: 0 },
  ],
  '语文': [
    { item_group: '现代文阅读', item_name: '现代文阅读', full_score: 35, score: 0 },
    { item_group: '古代诗文阅读', item_name: '古代诗文阅读', full_score: 35, score: 0 },
    { item_group: '语言文字运用', item_name: '语言文字运用', full_score: 20, score: 0 },
    { item_group: '写作', item_name: '写作', full_score: 60, score: 0 },
  ],
  '英语': [
    { item_group: '听力', item_name: '听力', full_score: 30, score: 0 },
    { item_group: '阅读理解', item_name: '阅读理解', full_score: 50, score: 0 },
    { item_group: '语言运用', item_name: '语言运用', full_score: 30, score: 0 },
    { item_group: '写作', item_name: '写作', full_score: 40, score: 0 },
  ],
  '物理': [
    { item_group: '选择题', item_name: '选择题', full_score: 40, score: 0 },
    { item_group: '填空题', item_name: '填空题', full_score: 20, score: 0 },
    { item_group: '计算题', item_name: '计算题', full_score: 40, score: 0 },
  ],
  '化学': [
    { item_group: '选择题', item_name: '选择题', full_score: 42, score: 0 }, // 14题×3分
    { item_group: '填空题', item_name: '填空题', full_score: 30, score: 0 },
    { item_group: '综合题', item_name: '综合题', full_score: 28, score: 0 },
  ],
  '生物': [
    { item_group: '选择题', item_name: '选择题', full_score: 40, score: 0 },
    { item_group: '非选择题', item_name: '非选择题', full_score: 60, score: 0 },
  ],
  '历史': [
    { item_group: '选择题', item_name: '选择题', full_score: 48, score: 0 },
    { item_group: '材料解析', item_name: '材料解析', full_score: 30, score: 0 },
    { item_group: '论述题', item_name: '论述题', full_score: 22, score: 0 },
  ],
  '地理': [
    { item_group: '选择题', item_name: '选择题', full_score: 40, score: 0 },
    { item_group: '综合题', item_name: '综合题', full_score: 60, score: 0 },
  ],
  '政治': [
    { item_group: '选择题', item_name: '选择题', full_score: 40, score: 0 },
    { item_group: '材料分析', item_name: '材料分析', full_score: 30, score: 0 },
    { item_group: '论述题', item_name: '论述题', full_score: 30, score: 0 },
  ],
};
// 便捷：尝试把字符串解析成对象
function parseMaybeJSON(x) {
  if (x && typeof x === 'string') {
    try { return JSON.parse(x) } catch { return x }
  }
  return x
}

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
   // ✅ 开发态日志：看清解析到的 uid 与方法/路径
 if (process.env.NODE_ENV !== 'production') {
   const hdr = req.headers['x-user-id']
   const q = req.query?.__uid
   const b = req.body?.__uid
   console.log('[study uid check]', req.method, req.originalUrl, 'hdr=', hdr, 'q=', q, 'body=', b)
 }
  next();
});

async function q(sql, params = []) { const [rows] = await db.query(sql, params); return rows; }

/* ===== 用户解析：新增 __uid 兜底（代理吃头也不怕） ===== */
async function resolveUserId(req) {
  if (req.session?.studyUserId) return req.session.studyUserId;
  if (req.session?.userId) return req.session.userId;
 // ✅ 先 body/query，最后再看 header，最大限度规避“代理吃头”
 const qUid = req.body?.__uid ?? req.query?.__uid;
 const header = req.headers['x-user-id'];
  const pick = header ?? qUid ?? process.env.STUDY_DEFAULT_USER;
  if (pick && /^\d+$/.test(String(pick))) return +pick;
  return null;
}
async function requireUser(req, res, next) {
  const uid = await resolveUserId(req);
  if (!uid) return res.status(401).json({ authorized: false });
  req.userId = uid; next();
}

/* ===== 登录 & 状态（原样） ===== */
router.get('/auth/status', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.set('Pragma', 'no-cache');
  res.json({ authorized: !!(req.session && req.session.studyUserId) });
});

router.post('/auth/login', async (req, res) => {
  try {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    if (!username) return res.status(400).json({ error: '缺少用户名或密码' });

    const [rows] = await db.query('SELECT id, password_hash FROM study_users WHERE username=? LIMIT 1', [username]);
    let userId;
    if (!rows.length) {
      if (String(process.env.STUDY_AUTO_SIGNUP || '1') === '1') {
        const [ins] = await db.query('INSERT INTO study_users (username, password_hash) VALUES (?, ?)', [username, null]);
        userId = ins.insertId;
        console.log('[study login] auto-signup user:', username, '->', userId);
      } else {
        return res.status(400).json({ error: '用户不存在' });
      }
    } else { userId = rows[0].id; }
    req.session.studyUserId = userId;
    res.json({ ok: true, userId });
  } catch (e) { console.error('[study login]', e); res.status(500).json({ error: 'login failed' }); }
});

router.post('/auth/logout', (req, res) => {
  try { req.session.destroy(() => res.json({ ok: true })); }
  catch { res.json({ ok: true }); }
});

/* ===== 工具 & 字典（原样） ===== */
async function ensureDict(table, userId, name) {
  const r1 = await q(`SELECT id FROM ${table} WHERE user_id=? AND name=? LIMIT 1`, [userId, name]);
  if (r1.length) return r1[0].id;
  await db.query(`INSERT INTO ${table} (user_id, name) VALUES (?,?)`, [userId, name]);
  const r2 = await q(`SELECT id FROM ${table} WHERE user_id=? AND name=? LIMIT 1`, [userId, name]);
  return r2[0].id;
}

router.get('/dicts', async (req, res) => {
  try {
    // ✅ 合并公共库(user_id=0) + 用户自建(user_id=当前)
    const uid = await resolveUserId(req).catch(() => 0) || 0;

    const subjects = await q(
      'SELECT id,name FROM study_subjects WHERE (user_id=0 OR user_id=?) AND is_active=1 ORDER BY IFNULL(sort_order,9999), id',
      [uid]
    );
    const types = await q(
      'SELECT id,name FROM study_exam_types WHERE user_id=0 AND is_active=1 ORDER BY IFNULL(sort_order,9999), id'
    );
    const scopes = await q(
      'SELECT id,name FROM study_ranking_scopes WHERE (user_id=0 OR user_id=?) AND is_active=1 ORDER BY IFNULL(sort_order,9999), id',
      [uid]
    );
    const schools = await q(
      'SELECT id,name FROM study_schools WHERE (user_id=0 OR user_id=?) AND is_active=1 ORDER BY IFNULL(sort_order,9999), id',
      [uid]
    );
    // ✅ 新增：专业字典（与表 study_target_majors 对齐）
    const majors = await q(
      'SELECT id,name FROM study_target_majors WHERE (user_id=0 OR user_id=?) AND is_active=1 ORDER BY IFNULL(sort_order,9999), id',
      [uid]
    );

    res.json({ subjects, types, scopes, schools, majors });
  } catch (e) {
    console.error('[dicts] error:', e);
    res.status(500).json({ error: 'dicts failed' });
  }
});


router.post('/dicts/:kind', requireUser, async (req, res) => {
  const m = { subject:'study_subjects', type:'study_exam_types', scope:'study_ranking_scopes', school:'study_schools',major:'study_target_majors' };
  const table = m[req.params.kind];
  if (!table) return res.status(400).json({ error: 'invalid kind' });
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'name required' });
  const id = await ensureDict(table, req.userId, name);
  res.json({ id, name });
});

/* ===== 保存考试（原样 + 稳定性校验） ===== */
router.post('/exams', requireUser, async (req, res) => {
  const uid = req.userId;
// ✅ 在这里插入“UID 混用”日志
  const bodyUid = Number(req.body?.__uid ?? req.query?.__uid ?? 0);
  if (bodyUid && bodyUid !== uid) {
    console.warn('[study exams] uid mismatch:', {
      route: '/exams',
      tokenUid: uid,
      clientUid: bodyUid,
      ip: req.ip
    });
  }
  // ⭐ 取出 items_map（可能是 JSON 字符串）
  let { id, term_tag, exam_type_id, exam_type_name, exam_date, note,
        subjects = [], rankings = [], others = [], items_map = null } = req.body || {}
  items_map = parseMaybeJSON(items_map)
  if (items_map && typeof items_map !== 'object') items_map = null

  if (!term_tag || !exam_date || !String(exam_date).trim()) {
    return res.status(400).json({ error: 'term_tag & exam_date required' })
  }

  const [rows150] = await db.query(
    `SELECT id FROM study_subjects WHERE (user_id=0 OR user_id=?) AND name IN ('语文','数学','英语')`, [uid]
  )
  const default150Ids = new Set(rows150.map(r => r.id))

  let typeId = exam_type_id || null
if (!typeId && exam_type_name) {
  typeId = await ensureDict('study_exam_types', uid, String(exam_type_name).trim())
}
if (!typeId) {
  const [row] = await q("SELECT id FROM study_exam_types WHERE user_id=0 AND name='未分类' LIMIT 1")
  typeId = row?.id ?? null
}


  const conn = await db.getConnection()
  try {
    await conn.beginTransaction()
    let examId = id

    if (examId) {
      // ⭐ 修复：需要接收返回值，才能用 affectedRows
      const [r] = await conn.query(
        `UPDATE study_exams SET term_tag=?, exam_type_id=?, exam_date=?, note=?, updated_at=NOW() WHERE id=? AND user_id=?`,
        [term_tag, typeId, exam_date, note || null, examId, uid]
      )
      if (!r.affectedRows) throw new Error('update exam affectedRows=0')

      await conn.query(`DELETE FROM study_exam_subject_scores WHERE user_id=? AND exam_id=?`, [uid, examId])
      await conn.query(`DELETE FROM study_exam_rankings      WHERE user_id=? AND exam_id=?`, [uid, examId])
      await conn.query(`DELETE FROM study_exam_other_schools WHERE user_id=? AND exam_id=?`, [uid, examId])
      // 注意：细项不要在这里“一刀切”删，下面会“按科目选择性删”
    } else {
      const [ins] = await conn.query(
        `INSERT INTO study_exams (user_id, term_tag, exam_type_id, exam_date, note, created_at) VALUES (?,?,?,?,?, NOW())`,
        [uid, term_tag, typeId, exam_date, note || null]
      )
      if (!ins.insertId) throw new Error('insert exam failed, no insertId')
      examId = ins.insertId
    }

    // 记住科目分数，供 items_map 严格校验
    const subjectScoreMap = new Map()

    // === 科目成绩 ===
    for (const r of subjects) {
      let sid = r.subject_id
      if (!sid && r.subject_name) sid = await ensureDict('study_subjects', uid, r.subject_name)
      if (!sid) continue

      const score = Number(r.score)
      let full = r.full_score != null ? Number(r.full_score) : NaN

      if (!Number.isFinite(full) || full === 100) {
        if (default150Ids.has(Number(sid))) full = 150
        if (!Number.isFinite(full)) full = 100
      }
      if (!Number.isFinite(score) || !Number.isFinite(full)) continue

      await conn.query(
        `INSERT INTO study_exam_subject_scores (user_id,exam_id,subject_id,score,full_score) VALUES (?,?,?,?,?)`,
        [uid, examId, sid, score, full]
      )
      // ⭐ 记录下来，后面 items_map 要用
      subjectScoreMap.set(Number(sid), { score, full })
    }

    // === 排名 ===
    for (const r of rankings) {
      let scopeId = r.scope_id
      if (!scopeId && r.scope_name) scopeId = await ensureDict('study_ranking_scopes', uid, r.scope_name)
      if (!scopeId) continue

      const hasSubject = !!r.subject_id
      const subjectId = hasSubject ? Number(r.subject_id) || null : null
      const rank = parseInt(r.rank, 10)
      const total = hasSubject ? null : (r.total != null ? parseInt(r.total, 10) : null)

      if (!Number.isFinite(rank)) continue
      if (!hasSubject && !Number.isFinite(total)) continue

      await conn.query(
        `INSERT INTO study_exam_rankings (user_id,exam_id,scope_id,subject_id,\`rank\`,\`total\`) VALUES (?,?,?,?,?,?)`,
        [uid, examId, scopeId, subjectId, rank, total]
      )
    }

// === 市联考（其他学校） ===
let othersSaved = 0
for (const o of others) {
  let schoolId = o.school_id, subId = o.subject_id
  // 先兜底成 0；如果你希望“0 代表未知范围”，和 NOT NULL DEFAULT 0 对齐
  let scopeId  = (o.scope_id != null && o.scope_id !== '') ? Number(o.scope_id) : 0

  // 如果你更倾向具体字典 id（如“全校排名”），可保留原来的查字典逻辑：
  if (!scopeId) {
    const [rowsScope] = await conn.query(
      `SELECT id FROM study_ranking_scopes
       WHERE (user_id=? OR user_id=0) AND name='全校排名'
       ORDER BY user_id DESC LIMIT 1`,
      [uid]
    )
    scopeId = rowsScope?.[0]?.id || 0
  }

  if (!schoolId && o.school_name) schoolId = await ensureDict('study_schools',  uid, o.school_name)
  if (!subId    && o.subject_name) subId   = await ensureDict('study_subjects', uid, o.subject_name)
  if (!schoolId || !subId) continue

  const score = Number(o.score)
  const rank  = (o.rank != null && o.rank !== '' ? parseInt(o.rank, 10) : null)

  // ⭐ 改为 UPSERT：依赖 A-3 的唯一键
  await conn.query(
    `INSERT INTO study_exam_other_schools
       (user_id, exam_id, school_id, subject_id, score, scope_id, \`rank\`)
     VALUES (?,?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE
       score=VALUES(score),
       scope_id=VALUES(scope_id),
       \`rank\`=VALUES(\`rank\`)`,
    [uid, examId, schoolId, subId, score, scopeId, rank]
  )
}


    // === ⭐ 细项（items_map）：严格校验 + 选择性“先删后插” ===
    let itemsSaved = 0
    if (items_map && Object.keys(items_map).length) {
      for (const [sidKey, listRaw] of Object.entries(items_map)) {
        const subjectId = Number(sidKey)
        if (!Number.isFinite(subjectId)) continue

        const list = Array.isArray(listRaw) ? listRaw : []
        if (!list.length) {
          // 如果你想“清空某科细项”，可以在前端传空数组；这里就只删不插
          await conn.query(
            `DELETE FROM study_exam_subject_items WHERE user_id=? AND exam_id=? AND subject_id=?`,
            [uid, examId, subjectId]
          )
          console.log('[study exams] items_map: clear subject', { uid, examId, subjectId })
          continue
        }

        // 校验合计 = 科目得分/满分（若本次没传该科分数，从库里捞一次）
        let subj = subjectScoreMap.get(subjectId)
        if (!subj) {
          const [r0] = await conn.query(
            `SELECT score, full_score FROM study_exam_subject_scores WHERE user_id=? AND exam_id=? AND subject_id=? LIMIT 1`,
            [uid, examId, subjectId]
          )
          if (r0?.length) subj = { score: Number(r0[0].score)||0, full: Number(r0[0].full_score)||0 }
        }

        let sumScore = 0, sumFull = 0
        for (const it of list) {
          const nm   = String(it.item_name || '').trim()
          const sc   = Number(it.score)
          const full = Number(it.full_score)
          if (!nm || !Number.isFinite(sc) || !Number.isFinite(full)) {
            throw new Error(`items invalid for subject ${subjectId}: empty name or NaN`)
          }
          sumScore += sc
          sumFull  += full
        }

        if (subj) {
          const sameFull  = Math.abs(sumFull  - Number(subj.full))  < 1e-6
          const sameScore = Math.abs(sumScore - Number(subj.score)) < 1e-6
          if (!sameFull || !sameScore) {
            throw new Error(`items sum mismatch for subject ${subjectId}: sum=${sumScore}/${sumFull}, subject=${subj.score}/${subj.full}`)
          }
        }

        // 仅对当前科目做“先删后插”，避免误删其它科目的旧细项
        await conn.query(
          `DELETE FROM study_exam_subject_items WHERE user_id=? AND exam_id=? AND subject_id=?`,
          [uid, examId, subjectId]
        )

        for (const it of list) {
          const item_group = it.item_group != null ? String(it.item_group).trim() : null
          const item_name  = String(it.item_name || '').trim()
          const score      = Number(it.score) || 0
          const full_score = Number(it.full_score) || 0
          const tags       = it.tags != null ? String(it.tags).trim() : null

          await conn.query(
            `INSERT INTO study_exam_subject_items
             (user_id, exam_id, subject_id, item_group, item_name, score, full_score, tags)
             VALUES (?,?,?,?,?,?,?,?)`,
            [uid, examId, subjectId, item_group, item_name, score, full_score, tags]
          )
          itemsSaved++
        }
      }
      console.log('[study exams] items_map saved', { uid, examId, subjects: Object.keys(items_map).length, itemsSaved })
    } else {
      console.log('[study exams] items_map: none')
    }

    await conn.commit()
    // 201 + 可选 itemsSaved 便于观察
    res.status(201).json({ ok: true, id: examId, itemsSaved })

  } catch (e) {
    if (conn) {
      try { await conn.rollback() } 
      catch (rbErr) {
        // 关键：连接已关闭/未开启事务时不要再抛
        console.warn('[study exams] rollback skipped:', rbErr.message)
      }
    }
    console.error('[study exams] save error:', e)
    if (!res.headersSent) {
      res.status(500).json({ error: String(e?.message || 'server error') })
    }
  } finally {
    try { conn?.release() } catch {}
  }});

/* 列表 / 详情 / 删除（原样） */
router.get('/exams', requireUser, async (req, res) => {
  const uid = Number(req.userId || 0);
  const { type_id, from, to, q: kw } = req.query;
  const wh = ['user_id=?'], ps = [uid];
  if (type_id) { wh.push('exam_type_id=?'); ps.push(+type_id); }
  if (from)    { wh.push('exam_date>=?');   ps.push(from); }
  if (to)      { wh.push('exam_date<=?');   ps.push(to); }
  if (kw)      { wh.push('(term_tag LIKE ? OR note LIKE ?)'); ps.push(`%${kw}%`, `%${kw}%`); }
  const [rows] = await db.query(
    `SELECT id, term_tag, exam_date, exam_type_id, note, created_at, updated_at
     FROM study_exams WHERE ${wh.join(' AND ')} ORDER BY exam_date DESC, id DESC LIMIT 500`, ps);
  res.json(rows);
});

router.get('/exams/:id', requireUser, async (req, res) => {
  const uid = req.userId, id = +req.params.id;
  const [exam] = await db.query(`SELECT * FROM study_exams WHERE id=? AND user_id=? LIMIT 1`, [id, uid]);
  if (!exam.length) return res.status(404).json({ error: 'not found' });

  const [subjects] = await db.query(`
    SELECT s.id, s.subject_id, sub.name AS subject_name, s.score, s.full_score
    FROM study_exam_subject_scores s LEFT JOIN study_subjects sub ON sub.id=s.subject_id
    WHERE s.exam_id=? AND s.user_id=? ORDER BY sub.name`, [id, uid]);

    // 细项汇总（保持你原本的 subjects 结构不变）
const [itemAgg] = await db.query(`
  SELECT subject_id,
         COUNT(*)          AS items_count,
         SUM(score)        AS items_sum_score,
         SUM(full_score)   AS items_sum_full
  FROM study_exam_subject_items
  WHERE exam_id=? AND user_id=?
  GROUP BY subject_id
`, [id, uid]);

const mp = new Map(itemAgg.map(r => [String(r.subject_id), r]));

// ★ 关键：subjects 已经是“行数组”，直接遍历 subjects
for (const s of subjects) {
  const agg = mp.get(String(s.subject_id));
  s.items_count      = agg?.items_count || 0;
  s.items_sum_score  = Number(agg?.items_sum_score || 0);
  s.items_sum_full   = Number(agg?.items_sum_full  || 0);
}


  const [ranks] = await db.query(`
    SELECT r.id, r.scope_id, sc.name AS scope_name,
           r.subject_id, sub.name AS subject_name,
           r.rank, r.total
    FROM study_exam_rankings r
    LEFT JOIN study_ranking_scopes sc ON sc.id = r.scope_id
    LEFT JOIN study_subjects       sub ON sub.id = r.subject_id
    WHERE r.exam_id = ? AND r.user_id = ?
    ORDER BY sc.id, r.subject_id IS NULL DESC, r.subject_id, r.id
  `, [id, uid]);

  const [others] = await db.query(`
    SELECT o.id, o.school_id, sch.name AS school_name, o.subject_id, sub.name AS subject_name,
           o.score, o.scope_id, sc.name AS scope_name, o.rank
    FROM study_exam_other_schools o
    LEFT JOIN study_schools sch ON sch.id=o.school_id
    LEFT JOIN study_subjects sub ON sub.id=o.subject_id
    LEFT JOIN study_ranking_scopes sc ON sc.id=o.scope_id
    WHERE o.exam_id=? AND o.user_id=?`, [id, uid]);

  const [histList] = await db.query(
    `SELECT id, term_tag, exam_date FROM study_exams 
     WHERE user_id=? ORDER BY exam_date DESC, id DESC LIMIT 10`, [uid]);
  const history = [];
  for (const row of histList){
    const [ss] = await db.query(`
      SELECT s.subject_id, sub.name AS subject_name, s.score, s.full_score
      FROM study_exam_subject_scores s 
      LEFT JOIN study_subjects sub ON sub.id=s.subject_id
      WHERE s.exam_id=? AND s.user_id=? ORDER BY sub.name`, [row.id, uid]);
    history.push({ exam_id: row.id, term_tag: row.term_tag, exam_date: row.exam_date, subjects: ss });
  }

  res.json({ exam: exam[0], subjects, ranks, others, history: history.reverse() });
});

router.delete('/exams/:id', requireUser, async (req, res) => {
  const uid = req.userId, id = +req.params.id;
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(`DELETE FROM study_exam_subject_scores WHERE exam_id=? AND user_id=?`, [id, uid]);
    await conn.query(`DELETE FROM study_exam_rankings      WHERE exam_id=? AND user_id=?`, [id, uid]);
    await conn.query(`DELETE FROM study_exam_other_schools WHERE exam_id=? AND user_id=?`, [id, uid]);
    const [r] = await conn.query(`DELETE FROM study_exams WHERE id=? AND user_id=?`, [id, uid]);
    await conn.commit();
    if (!r.affectedRows) return res.status(404).json({ error:'not found' });
    res.json({ ok:true });
  } catch(e){
    await conn.rollback();
    console.error('delete exam err', e);
    res.status(500).json({ error:'server error' });
  } finally { conn.release(); }
});

/* 模板 & 导入（原样） */
router.get('/template', requireUser, async (req, res) => {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('模板');
  sheet.addRow(['term_tag','exam_type_name','exam_date(YYYY-MM-DD)','note']);
  sheet.addRow(['2024-期中','期中考','2024-04-20','可选备注']);
  const sub = wb.addWorksheet('科目成绩');
  sub.addRow(['term_tag','subject_name','score','full_score']);
  sub.addRow(['2024-期中','数学',120,150]);
  const rk = wb.addWorksheet('排名');
  rk.addRow(['term_tag','scope_name','rank','total']);
  rk.addRow(['2024-期中','班级排名',1,45]);
  const other = wb.addWorksheet('其他学校');
  other.addRow(['term_tag','school_name','subject_name','score','scope_name','rank']);
  other.addRow(['2024-期中','一中','数学',128,'全市排名',120]);
  res.setHeader('Content-Disposition','attachment; filename="study_template.xlsx"');
  res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  await wb.xlsx.write(res); res.end();
});

router.post('/import', requireUser, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error:'no file' });
  const uid = req.userId;
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(req.file.buffer);
  const read = (n)=> (wb.getWorksheet(n)?.getSheetValues() || []).slice(2);

  const exams = read('模板').map(r => ({
    term_tag: String(r[1]||'').trim(),
    exam_type_name: String(r[2]||'').trim(),
    exam_date: String(r[3]||'').trim(),
    note: r[4]!=null ? String(r[4]) : null
  })).filter(x=>x.term_tag && x.exam_type_name && x.exam_date);

  const scores = read('科目成绩').map(r => ({
    term_tag: String(r[1]||'').trim(),
    subject_name: String(r[2]||'').trim(),
    score: Number(r[3]), full_score: Number(r[4])
  })).filter(x=>x.term_tag && x.subject_name && Number.isFinite(x.score) && Number.isFinite(x.full_score));

  const ranks = read('排名').map(r => ({
    term_tag: String(r[1]||'').trim(),
    scope_name: String(r[2]||'').trim(),
    rank: parseInt(r[3],10), total: parseInt(r[4],10)
  })).filter(x=>x.term_tag && x.scope_name && Number.isFinite(x.rank) && Number.isFinite(x.total));

  const others = read('其他学校').map(r => ({
    term_tag: String(r[1]||'').trim(),
    school_name: String(r[2]||'').trim(),
    subject_name: String(r[3]||'').trim(),
    score: Number(r[4]),
    scope_name: r[5]!=null ? String(r[5]).trim() : null,
    rank: r[6]!=null ? parseInt(r[6],10) : null
  })).filter(x=>x.term_tag && x.school_name && x.subject_name && Number.isFinite(x.score));

  const conn = await db.getConnection();
  let inserted = 0;
  try {
    await conn.beginTransaction();
    for (const ex of exams) {
      const typeId = await ensureDict('study_exam_types', uid, ex.exam_type_name);
      const [ins] = await conn.query(
        `INSERT INTO study_exams (user_id, term_tag, exam_type_id, exam_date, note, created_at) VALUES (?,?,?,?,?, NOW())`,
        [uid, ex.term_tag, typeId, ex.exam_date, ex.note]
      );
      if (ins.insertId) inserted++;
    }
    const [list] = await conn.query(`SELECT id,term_tag FROM study_exams WHERE user_id=?`, [uid]);
    const map = new Map(list.map(x=>[x.term_tag, x.id]));

    for (const s of scores) {
      const examId = map.get(s.term_tag); if (!examId) continue;
      const sid = await ensureDict('study_subjects', uid, s.subject_name);
      await conn.query(`INSERT INTO study_exam_subject_scores (user_id,exam_id,subject_id,score,full_score) VALUES (?,?,?,?,?)`,
        [uid, examId, sid, s.score, s.full_score]);
    }
    for (const r of ranks) {
      const examId = map.get(r.term_tag); if (!examId) continue;
      const scopeId = await ensureDict('study_ranking_scopes', uid, r.scope_name);
      await conn.query(`INSERT INTO study_exam_rankings (user_id,exam_id,scope_id,subject_id,\`rank\`,\`total\`) VALUES (?,?,?,?,?,?)`,
        [uid, examId, scopeId, null, r.rank, r.total]);
    }
    for (const o of others) {
      const examId = map.get(o.term_tag); if (!examId) continue;
      const schoolId = await ensureDict('study_schools', uid, o.school_name);
      const subId    = await ensureDict('study_subjects', uid, o.subject_name);
      const scopeId  = o.scope_name ? await ensureDict('study_ranking_scopes', uid, o.scope_name) : null;
      await conn.query(`INSERT INTO study_exam_other_schools (user_id,exam_id,school_id,subject_id,score,scope_id,\`rank\`) VALUES (?,?,?,?,?,?,?)`,
        [uid, examId, schoolId, subId, o.score, scopeId, o.rank]);
    }
    await conn.commit();
    res.json({ inserted });
  } catch (e) {
    await conn.rollback();
    console.error('import err', e);
    res.status(500).json({ error:'server error' });
  } finally { conn.release(); }
});
// ========== 获取某场考试某科目的细项列表 ==========
router.get('/exams/:id/subjects/:sid/items', requireUser, async (req, res) => {
  const uid = req.userId, examId = +req.params.id, sid = +req.params.sid;
  try {
    const [rows] = await db.query(
      `SELECT id, item_group, item_name, score, full_score, tags
       FROM study_exam_subject_items
       WHERE user_id=? AND exam_id=? AND subject_id=?
       ORDER BY id ASC`,
      [uid, examId, sid]
    );
    res.json(rows);
  } catch (e) {
    console.error('[items:list] err', e); res.status(500).json({ error:'server error' });
  }
});

// ========== 保存某场考试某科目的细项（全量覆盖式） ==========
router.post('/exams/:id/subjects/:sid/items', requireUser, async (req, res) => {
  const uid = req.userId, examId = +req.params.id, sid = +req.params.sid;
  const items = Array.isArray(req.body?.items) ? req.body.items : [];

  // 基本校验
  for (const it of items) {
    it.item_name = String(it.item_name || '').trim();
    it.item_group = (it.item_group != null) ? String(it.item_group) : null;
    it.score = Number(it.score);
    it.full_score = Number(it.full_score);
    if (!it.item_name || !Number.isFinite(it.score) || !Number.isFinite(it.full_score)) {
      return res.status(400).json({ error: '细项字段不完整（item_name/score/full_score）' });
    }
  }

  // 找到该考试该科目的「科目总分/得分」
  const [rows] = await db.query(
    `SELECT score, full_score FROM study_exam_subject_scores
     WHERE user_id=? AND exam_id=? AND subject_id=? LIMIT 1`,
    [uid, examId, sid]
  );
  if (!rows.length) return res.status(404).json({ error:'未找到科目成绩，请先在上方填写该科目的得分/满分并保存考试' });

  const subjScore = Number(rows[0].score || 0);
  const subjFull  = Number(rows[0].full_score || 0);
  const sumScore = items.reduce((s, x) => s + Number(x.score || 0), 0);
  const sumFull  = items.reduce((s, x) => s + Number(x.full_score || 0), 0);

  // 严格验证：细项总分=科目满分；细项得分=科目得分
  if (Math.abs(sumFull - subjFull) > 1e-6) {
    return res.status(400).json({ error: `细项总分(${sumFull}) 必须等于该科满分(${subjFull})` });
  }
  if (Math.abs(sumScore - subjScore) > 1e-6) {
    return res.status(400).json({ error: `细项得分(${sumScore}) 必须等于该科得分(${subjScore})` });
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `DELETE FROM study_exam_subject_items WHERE user_id=? AND exam_id=? AND subject_id=?`,
      [uid, examId, sid]
    );
    for (const it of items) {
      await conn.query(
        `INSERT INTO study_exam_subject_items (user_id, exam_id, subject_id, item_group, item_name, score, full_score, tags)
         VALUES (?,?,?,?,?,?,?,?)`,
        [uid, examId, sid, it.item_group || null, it.item_name, it.score, it.full_score, it.tags || null]
      );
    }
    await conn.commit();
    res.json({ ok:true, items: items.length, sumScore, sumFull });
  } catch (e) {
    await conn.rollback();
    console.error('[items:save] err', e);
    res.status(500).json({ error:'server error' });
  } finally {
    conn.release();
  }
});

// ========== 获取某科目的细项预设（按科目名称匹配） ==========
router.get('/subjects/:sid/item-presets', requireUser, async (req, res) => {
  const uid = req.userId, sid = +req.params.sid;
  try {
    const [r] = await db.query(`SELECT name FROM study_subjects WHERE id=? LIMIT 1`, [sid]);
    const raw = r?.[0]?.name || '';
    const key = canonSubjectName(raw);
    const preset = ITEM_PRESETS[key] || ITEM_PRESETS[raw] || [];
    res.json(preset);
  } catch (e) {
    console.error('[items:presets] err', e); res.status(500).json({ error:'server error' });
  }
});
// GET /api/study/scorelines?school_id=&major_id=&province=&batch=&year=
router.get('/scorelines', requireUser, async (req, res) => {
  const uid = req.userId;
  const { school_id, major_id, province, batch, year } = req.query;

  const wh = ['(user_id=0 OR user_id=?)'];  // 公共库 + 用户私库
  const ps = [uid];

  if (school_id) { wh.push('school_id=?'); ps.push(+school_id); }

  // ✅ MySQL 5.5 约定：未指定专业用 0
  if (major_id != null && String(major_id).trim() !== '') {
    wh.push('major_id=?'); ps.push(+major_id);
  } else {
    wh.push('major_id=0');
  }

  if (province) { wh.push('province=?'); ps.push(String(province)); }
  if (batch)    { wh.push('batch=?');    ps.push(String(batch)); }
  if (year)     { wh.push('year=?');     ps.push(+year); }

  try {
    const rows = await q(
      `SELECT id, user_id, school_id, major_id, province, batch, year, total_line, subject_lines, source, note
       FROM study_scorelines
       WHERE ${wh.join(' AND ')}
       ORDER BY year DESC, id DESC
       LIMIT 1000`, ps
    );
    res.json(rows.map(r => ({ ...r, subject_lines: parseMaybeJSON(r.subject_lines) })));
  } catch (e) {
    console.error('[scorelines:list] err', e);
    res.status(500).json({ error: 'server error' });
  }
});
// POST /api/study/scorelines/import
// 表格格式（Sheet: scorelines）
// columns: school_name, major_name, province, batch, year, total_line, subject_lines(JSON), source, note
router.post('/scorelines/import', requireUser, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'no file' });

  const uid = req.userId;
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(req.file.buffer);
    const sheet = wb.getWorksheet('scorelines');
    if (!sheet) return res.status(400).json({ error: '缺少 scorelines 工作表' });

    const rows = (sheet.getSheetValues() || []).slice(2); // 跳过前2行（索引+表头）
    const conn = await db.getConnection();
    let ok = 0;

    try {
      await conn.beginTransaction();

      for (const r of rows) {
        const schoolName = String(r[1] || '').trim();
        const majorName  = String(r[2] || '').trim();
        const province   = String(r[3] || '').trim();
        const batch      = String(r[4] || '').trim();
        const year       = parseInt(r[5], 10);
        const totalLine  = Number(r[6]);
        const subjJson   = r[7] ? String(r[7]).trim() : '';
        const source     = r[8] != null ? String(r[8]).trim() : null;
        const note       = r[9] != null ? String(r[9]).trim() : null;

        // 基本校验
        if (!schoolName || !province || !batch || !Number.isFinite(year) || !Number.isFinite(totalLine)) continue;

        // 建字典：沿用 ensureDict（你已有）
        const schoolId = await ensureDict('study_schools', uid, schoolName);
        // ✅ 未指定专业 = 0（兼容 5.5 唯一键）
        const majorId  = majorName ? await ensureDict('study_target_majors', uid, majorName) : 0;

        // 解析单科线 JSON 文本
        let subject_lines = null;
        if (subjJson) {
          try { subject_lines = JSON.parse(subjJson); } catch { subject_lines = null; }
        }

        // —— upsert：按 (user_id, school_id, major_id, province, batch, year) —— //
        const [exists] = await conn.query(
          `SELECT id FROM study_scorelines
           WHERE user_id=? AND school_id=? AND major_id=? AND province=? AND batch=? AND year=? LIMIT 1`,
          [uid, schoolId, majorId || 0, province, batch, year]
        );

        if (exists.length) {
          await conn.query(
            `UPDATE study_scorelines
             SET total_line=?, subject_lines=?, source=?, note=?, updated_at=NOW()
             WHERE id=?`,
            [totalLine,
             subject_lines ? JSON.stringify(subject_lines) : null,
             source, note, exists[0].id]
          );
          ok++;
        } else {
          await conn.query(
            `INSERT INTO study_scorelines
             (user_id, school_id, major_id, province, batch, year, total_line, subject_lines, source, note, created_at, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?, NOW(), NOW())`,
            [uid, schoolId, majorId || 0, province, batch, year, totalLine,
             subject_lines ? JSON.stringify(subject_lines) : null,
             source, note]
          );
          ok++;
        }
      }

      await conn.commit();
      res.json({ inserted_or_updated: ok });
    } catch (e) {
      await conn.rollback();
      console.error('[scorelines:import] tx err', e);
      res.status(500).json({ error: 'server error' });
    } finally {
      conn.release();
    }
  } catch (e) {
    console.error('[scorelines:import] err', e);
    res.status(500).json({ error: 'server error' });
  }
});
// POST /api/study/scorelines
// 作用：手工录入（若同键存在则更新 = upsert）
// body:
//   school_id | school_name (二选一；若传 name 会自动建字典)
//   major_id  | major_name  (可选；未指定按 0）
//   province, batch, year, total_line (必填)
//   subject_lines (可为对象或 JSON 字符串；可空)
//   source, note (可选)
router.post('/scorelines', requireUser, async (req, res) => {
  const uid = req.userId;

  // 1) 入参解析
  let {
    school_id, school_name,
    major_id,  major_name,
    province, batch, year,
    total_line,
    subject_lines,
    source, note
  } = req.body || {};

  province = String(province || '').trim();
  batch    = String(batch || '').trim();
  year     = parseInt(year, 10);
  total_line = Number(total_line);

  // 2) 基本校验
  if ((!school_id && !school_name) || !province || !batch || !Number.isFinite(year) || !Number.isFinite(total_line)) {
    return res.status(400).json({ error: '缺少必填字段（school / province / batch / year / total_line）' });
  }

  try {
    // 3) 字典解析（支持 name 侧录）
    if (!school_id && school_name) {
      school_id = await ensureDict('study_schools', uid, String(school_name).trim());
    }
    school_id = Number(school_id);

    if (!major_id && major_name) {
      major_id = await ensureDict('study_target_majors', uid, String(major_name).trim());
    }
    // ✅ 5.5 约定：未指定专业 -> 0
    major_id = major_id ? Number(major_id) : 0;

    // 4) subject_lines 解析（TEXT 存 JSON）
    if (subject_lines && typeof subject_lines === 'string') {
      try { subject_lines = JSON.parse(subject_lines); } catch { subject_lines = null; }
    }
    const subjectLinesJSON = subject_lines ? JSON.stringify(subject_lines) : null;

    // 5) upsert
    const [exists] = await db.query(
      `SELECT id FROM study_scorelines
       WHERE user_id=? AND school_id=? AND major_id=? AND province=? AND batch=? AND year=? LIMIT 1`,
      [uid, school_id, major_id, province, batch, year]
    );

    if (exists.length) {
      await db.query(
        `UPDATE study_scorelines
         SET total_line=?, subject_lines=?, source=?, note=?, updated_at=NOW()
         WHERE id=?`,
        [total_line, subjectLinesJSON, source || null, note || null, exists[0].id]
      );
      return res.json({ ok: true, id: exists[0].id, upsert: 'updated' });
    } else {
      const [ins] = await db.query(
        `INSERT INTO study_scorelines
         (user_id, school_id, major_id, province, batch, year, total_line, subject_lines, source, note, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?, NOW(), NOW())`,
        [uid, school_id, major_id, province, batch, year, total_line, subjectLinesJSON, source || null, note || null]
      );
      return res.status(201).json({ ok: true, id: ins.insertId, upsert: 'inserted' });
    }
  } catch (e) {
    console.error('[scorelines:create/upsert] err', e);
    res.status(500).json({ error: 'server error' });
  }
});
// GET /api/study/scorelines/:id
router.get('/scorelines/:id', requireUser, async (req, res) => {
  const uid = req.userId, id = +req.params.id;
  try {
    const [rows] = await db.query(
      `SELECT id, user_id, school_id, major_id, province, batch, year, total_line, subject_lines, source, note, created_at, updated_at
       FROM study_scorelines WHERE id=? AND (user_id=0 OR user_id=?) LIMIT 1`,
      [id, uid]
    );
    if (!rows.length) return res.status(404).json({ error: 'not found' });
    const r = rows[0];
    res.json({ ...r, subject_lines: parseMaybeJSON(r.subject_lines) });
  } catch (e) {
    console.error('[scorelines:getOne] err', e);
    res.status(500).json({ error: 'server error' });
  }
});
// PUT /api/study/scorelines/:id
// 备注：与 POST 类似，只是按 id 严格更新，不走唯一键匹配
router.put('/scorelines/:id', requireUser, async (req, res) => {
  const uid = req.userId, id = +req.params.id;

  let {
    school_id, school_name,
    major_id,  major_name,
    province, batch, year,
    total_line,
    subject_lines,
    source, note
  } = req.body || {};

  // 允许部分字段更新，但最少要能落库
  if (school_name && !school_id) {
    school_id = await ensureDict('study_schools', uid, String(school_name).trim());
  }
  if (major_name && !major_id) {
    major_id = await ensureDict('study_target_majors', uid, String(major_name).trim());
  }
  if (major_id == null) major_id = 0;

  if (subject_lines && typeof subject_lines === 'string') {
    try { subject_lines = JSON.parse(subject_lines); } catch { subject_lines = null; }
  }
  const subjectLinesJSON = subject_lines ? JSON.stringify(subject_lines) : null;

  // 组装 SQL 动态更新（保持简单：全量 set；为空就原样传 null）
  try {
    const [own] = await db.query(`SELECT id FROM study_scorelines WHERE id=? AND user_id=? LIMIT 1`, [id, uid]);
    if (!own.length) return res.status(403).json({ error: 'forbidden (只能修改自己录入的分数线)' });

    const [r] = await db.query(
      `UPDATE study_scorelines SET
         school_id = COALESCE(?, school_id),
         major_id  = COALESCE(?, major_id),
         province  = COALESCE(?, province),
         batch     = COALESCE(?, batch),
         year      = COALESCE(?, year),
         total_line= COALESCE(?, total_line),
         subject_lines = ?,
         source    = COALESCE(?, source),
         note      = COALESCE(?, note),
         updated_at= NOW()
       WHERE id=? AND user_id=?`,
      [
        school_id != null ? Number(school_id) : null,
        major_id  != null ? Number(major_id)  : null,
        province != null ? String(province) : null,
        batch    != null ? String(batch)    : null,
        year     != null ? Number(year)     : null,
        total_line != null ? Number(total_line) : null,
        subjectLinesJSON, // 直接覆盖，保持与 POST 语义一致
        source != null ? String(source) : null,
        note   != null ? String(note)   : null,
        id, uid
      ]
    );
    if (!r.affectedRows) return res.status(404).json({ error: 'not found' });
    res.json({ ok: true, id });
  } catch (e) {
    console.error('[scorelines:updateById] err', e);
    res.status(500).json({ error: 'server error' });
  }
});
// DELETE /api/study/scorelines/:id
router.delete('/scorelines/:id', requireUser, async (req, res) => {
  const uid = req.userId, id = +req.params.id;
  try {
    // 只允许删除自己写入的
    const [own] = await db.query(`SELECT id FROM study_scorelines WHERE id=? AND user_id=? LIMIT 1`, [id, uid]);
    if (!own.length) return res.status(403).json({ error: 'forbidden (只能删除自己录入的分数线)' });

    const [r] = await db.query(`DELETE FROM study_scorelines WHERE id=? AND user_id=?`, [id, uid]);
    if (!r.affectedRows) return res.status(404).json({ error: 'not found' });
    res.json({ ok: true });
  } catch (e) {
    console.error('[scorelines:delete] err', e);
    res.status(500).json({ error: 'server error' });
  }
});
// GET /api/study/targets
router.get('/targets', requireUser, async (req, res) => {
  const uid = req.userId;
  try {
    const rows = await q(
      `SELECT g.*, sch.name AS school_name, mj.name AS major_name
       FROM study_user_goals g
       LEFT JOIN study_schools sch ON sch.id=g.school_id
       LEFT JOIN study_target_majors mj ON mj.id=g.major_id
       WHERE g.user_id=?
       ORDER BY g.updated_at DESC, g.id DESC
       LIMIT 100`, [uid]
    );
    res.json(rows.map(r => ({
      ...r,
      target_subject_lines: parseMaybeJSON(r.target_subject_lines)
    })));
  } catch (e) {
    console.error('[targets:list] err', e);
    res.status(500).json({ error: 'server error' });
  }
});
// POST /api/study/targets
// body(二选一)：school_id 或 school_name（若传 name 会自动建字典）
// 可选：major_id 或 major_name（未指定用 0）
// 必填：province, batch, plan_year
// 可选：target_total_line, target_subject_lines(JSON对象或字符串), strategy_mode
router.post('/targets', requireUser, async (req, res) => {
  const uid = req.userId;
  try {
    let {
      id,
      school_id, school_name,
      major_id,  major_name,
      province, batch, plan_year,
      target_total_line = null,
      target_subject_lines = null,
      strategy_mode = 'roi_first'
    } = req.body || {};

    // 基本校验
    province = String(province || '').trim();
    batch    = String(batch || '').trim();
    plan_year = parseInt(plan_year, 10);

    if ((!school_id && !school_name) || !province || !batch || !Number.isFinite(plan_year)) {
      return res.status(400).json({ error: '缺少必填字段（school / province / batch / plan_year）' });
    }

    // 字典：school/major
    if (!school_id && school_name) {
      school_id = await ensureDict('study_schools', uid, String(school_name).trim());
    }
    school_id = Number(school_id);

    if (!major_id && major_name) {
      major_id = await ensureDict('study_target_majors', uid, String(major_name).trim());
    }
    major_id = major_id ? Number(major_id) : 0; // ✅ 与 5.5 约定一致

    // 目标单科线解析（TEXT 存 JSON）
    if (target_subject_lines && typeof target_subject_lines === 'string') {
      try { target_subject_lines = JSON.parse(target_subject_lines); } catch { target_subject_lines = null; }
    }
    const subjectLinesJSON = target_subject_lines ? JSON.stringify(target_subject_lines) : null;

    const totalLineNum = target_total_line != null ? Number(target_total_line) : null;

    if (id) {
      // 更新
      const [r] = await db.query(
        `UPDATE study_user_goals SET
           school_id=?,
           major_id=?,
           province=?,
           batch=?,
           plan_year=?,
           target_total_line=?,
           target_subject_lines=?,
           strategy_mode=?,
           updated_at=NOW()
         WHERE id=? AND user_id=?`,
        [school_id, major_id, province, batch, plan_year,
         totalLineNum, subjectLinesJSON, strategy_mode, Number(id), uid]
      );
      if (!r.affectedRows) return res.status(404).json({ error: 'not found' });
      return res.json({ ok: true, id: Number(id) });
    } else {
      // 插入
      const [ins] = await db.query(
        `INSERT INTO study_user_goals
         (user_id, school_id, major_id, province, batch, plan_year,
          target_total_line, target_subject_lines, strategy_mode, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?, NOW(), NOW())`,
        [uid, school_id, major_id, province, batch, plan_year,
         totalLineNum, subjectLinesJSON, strategy_mode]
      );
      return res.status(201).json({ ok: true, id: ins.insertId });
    }
  } catch (e) {
    console.error('[targets:save] err', e);
    res.status(500).json({ error: 'server error' });
  }
});
// GET /api/study/targets/:id
router.get('/targets/:id', requireUser, async (req, res) => {
  const uid = req.userId, id = +req.params.id;
  try {
    const [rows] = await db.query(
      `SELECT g.*, sch.name AS school_name, mj.name AS major_name
       FROM study_user_goals g
       LEFT JOIN study_schools sch ON sch.id=g.school_id
       LEFT JOIN study_target_majors mj ON mj.id=g.major_id
       WHERE g.id=? AND g.user_id=? LIMIT 1`,
      [id, uid]
    );
    if (!rows.length) return res.status(404).json({ error: 'not found' });
    const r = rows[0];
    res.json({ ...r, target_subject_lines: parseMaybeJSON(r.target_subject_lines) });
  } catch (e) {
    console.error('[targets:getOne] err', e);
    res.status(500).json({ error: 'server error' });
  }
});
// DELETE /api/study/targets/:id
router.delete('/targets/:id', requireUser, async (req, res) => {
  const uid = req.userId, id = +req.params.id;
  try {
    const [r] = await db.query(`DELETE FROM study_user_goals WHERE id=? AND user_id=?`, [id, uid]);
    if (!r.affectedRows) return res.status(404).json({ error: 'not found' });
    res.json({ ok: true });
  } catch (e) {
    console.error('[targets:delete] err', e);
    res.status(500).json({ error: 'server error' });
  }
});
// ====== Step 5: Projection Helper ======
const DEFAULT_FULL_MAP = { '语文':150, '数学':150, '英语':150 }; // 其他默认100
const toFixed2 = (n)=> Math.round(Number(n||0)*100)/100;

async function _subjectMaps(uid){
  const rows = await q('SELECT id,name FROM study_subjects WHERE (user_id=0 OR user_id=?) AND is_active=1',[uid]);
  const id2name = new Map(rows.map(r => [Number(r.id), String(r.name)]));
  const name2id = new Map(rows.map(r => [String(r.name), Number(r.id)]));
  return { id2name, name2id };
}
function _fullOf(name, fallback=100){
  if (!name) return fallback;
  return DEFAULT_FULL_MAP[name] ?? fallback;
}

/**
 * 计算目标预测
 * @param {number} uid
 * @param {number} goalId
 * @param {'recent3_weighted'|'latest'} baseMode
 * @param {'balanced'|'shortfall_first'|'roi_first'} strategy
 * @param {{max_per_subject?: number|null}} constraints
 * @returns {object} { baseline,target,gap,plan,explain }
 */
async function computeProjection(uid, goalId, baseMode='recent3_weighted', strategy='roi_first', constraints={}) {
  const { id2name, name2id } = await _subjectMaps(uid);

  // 1) 取目标
  const goalRows = await q('SELECT * FROM study_user_goals WHERE id=? AND user_id=? LIMIT 1', [goalId, uid]);
  if (!goalRows.length) throw new Error('目标不存在');
  const goal = goalRows[0];
  const majVal = goal.major_id ? Number(goal.major_id) : 0;

  // 2) 推导目标线（优先用户显式；否则从 scorelines 取 <=plan_year 最近一条）
  let target_total = goal.target_total_line != null ? Number(goal.target_total_line) : null;
  let target_subject_lines = parseMaybeJSON(goal.target_subject_lines) || null;

  if (target_total == null || !target_subject_lines) {
    const rows = await q(
      `SELECT year, total_line, subject_lines
         FROM study_scorelines
        WHERE (user_id=0 OR user_id=?)
          AND school_id=? AND major_id=? AND province=? AND batch=? AND year<=?
        ORDER BY year DESC
        LIMIT 1`,
      [uid, goal.school_id, majVal, goal.province, goal.batch, goal.plan_year]
    );
    if (rows.length) {
      if (target_total == null) target_total = Number(rows[0].total_line);
      if (!target_subject_lines) {
        const sl = parseMaybeJSON(rows[0].subject_lines);
        if (sl && typeof sl === 'object') target_subject_lines = sl;
      }
    }
  }
  if (target_total == null) throw new Error('无法推导目标总分（缺少 target_total_line 或 scorelines）');

  // 3) 基线 = 最近 N 场“达成率”加权后换算到目标学段满分
  const exRows = await q(
    `SELECT id, exam_date FROM study_exams WHERE user_id=? ORDER BY exam_date DESC, id DESC LIMIT 3`, [uid]
  );
  const examIds = exRows.map(r => Number(r.id));
  if (!examIds.length) {
    // 没有历史考试也要可返回：视为 0 基线
  }
  const weights = (baseMode==='recent3_weighted')
    ? [1,2,3].slice(3-examIds.length)
    : examIds.map(_=>1);

  // 拉每场分科得分
  let rateBySid = new Map();
  if (examIds.length) {
    const ph = examIds.map(()=>'?').join(',');
    const rows = await q(
      `SELECT exam_id, subject_id, score, full_score
         FROM study_exam_subject_scores
        WHERE user_id=? AND exam_id IN (${ph})`,
      [uid, ...examIds]
    );
    const idx = new Map(examIds.map((id,i)=>[id,i]));
    const acc = new Map(); // sid -> {sum, w}
    for (const r of rows) {
      const i = idx.get(Number(r.exam_id));
      const w = weights[i] || 1;
      const full = Number(r.full_score)||0;
      const score= Number(r.score)||0;
      const rate = full>0 ? (score/full) : 0;
      const sid = Number(r.subject_id);
      const prev = acc.get(sid) || {sum:0, w:0};
      prev.sum += rate*w; prev.w += w;
      acc.set(sid, prev);
    }
    acc.forEach((v, sid) => { rateBySid.set(sid, v.w? (v.sum/v.w) : 0); });
  }

  // 目标科目集合：来自单科线的 key + 常见九科
  const subjNames = new Set([
    ...(target_subject_lines ? Object.keys(target_subject_lines) : []),
    '语文','数学','英语','物理','化学','生物','历史','地理','政治'
  ]);

  // 最近一场的“满分兜底”
  const lastExamId = examIds[0];
  const lastFullRows = lastExamId ? await q(
    `SELECT subject_id, full_score FROM study_exam_subject_scores WHERE user_id=? AND exam_id=?`,
    [uid, lastExamId]
  ) : [];
  const lastFullMap = new Map(lastFullRows.map(r => [Number(r.subject_id), Number(r.full_score)]));

  // 3.1 计算基线分 by_subject & total
  const baseline_by_subject = {};
  let baseline_total = 0;
  subjNames.forEach(name => {
    const sid = name2id.get(name);
    const rate = (sid && rateBySid.has(sid)) ? rateBySid.get(sid) : 0;
    const tgtFull = _fullOf(name, sid ? (lastFullMap.get(sid) || 100) : 100);
    const baseScore = toFixed2(rate * tgtFull);
    baseline_by_subject[name] = baseScore;
    baseline_total += baseScore;
  });
  baseline_total = toFixed2(baseline_total);

  // 4) 提分空间 & 弹性参数（improve_assumptions）
  const assuRows = await q(
    `SELECT subject_id, ceiling, elasticity, weight FROM study_improve_assumptions WHERE user_id=?`, [uid]
  );
  const assuByName = new Map(assuRows.map(r => {
    const nm = id2name.get(Number(r.subject_id)) || '';
    return [nm, {
      ceiling:     r.ceiling!=null ? Number(r.ceiling)     : null,
      elasticity:  r.elasticity!=null ? Number(r.elasticity) : 1,
      weight:      r.weight!=null ? Number(r.weight)       : 1
    }];
  }));

  const space = {};
  const scoreYield = {};
  Object.keys(baseline_by_subject).forEach(name => {
    const base = Number(baseline_by_subject[name]) || 0;
    const full = _fullOf(name, 100);
    const ceiling = assuByName.get(name)?.ceiling ?? full;
    space[name] = Math.max(0, toFixed2(Math.min(ceiling, full) - base));
    const elas = assuByName.get(name)?.elasticity ?? 1;
    const w    = assuByName.get(name)?.weight ?? 1;
    scoreYield[name] = elas * w; // fatigue 暂不引入，V1 保持可解释
  });

  // 5) 差距（总分差距 + 单科硬线差距）
  const gap_total_raw = toFixed2(Number(target_total) - baseline_total);
  const need_min = {}; // 每科至少需要补到的“线”
  let need_sum = 0;
  if (target_subject_lines && typeof target_subject_lines === 'object') {
    Object.entries(target_subject_lines).forEach(([name, line]) => {
      const base = Number(baseline_by_subject[name] || 0);
      const g = Math.max(0, toFixed2(Number(line) - base));
      need_min[name] = g; need_sum += g;
    });
  }
  // 如果单科线之和 > 总分差距，则以单科线之和为“有效目标差距”
  const gap_total = Math.max(0, toFixed2(Math.max(gap_total_raw, need_sum)));

  // 6) 生成分配 Δ（先满足 need_min，再按策略分配其余）
  const delta = {}; Object.keys(baseline_by_subject).forEach(n => delta[n]=0);
  const maxPer = constraints?.max_per_subject != null ? Number(constraints.max_per_subject) : null;

  // 6.1 先分配“必须补足”的 need_min
  let allocated = 0;
  for (const name of Object.keys(need_min)) {
    const want = need_min[name];
    const cap  = space[name] || 0;
    const limit = maxPer!=null ? Math.min(cap, maxPer) : cap;
    const take = Math.min(want, limit);
    delta[name] += take; allocated += take;
  }
  let remain = Math.max(0, toFixed2(gap_total - allocated));

  // 6.2 分配剩余差距：三种策略
  function allocGreedyOrder(orderNames){
    for (const name of orderNames) {
      if (remain <= 0) break;
      const cap = Math.max(0, (space[name]||0) - (delta[name]||0));
      const limit = maxPer!=null ? Math.min(cap, Math.max(0, maxPer - (delta[name]||0))) : cap;
      if (limit <= 0) continue;
      const take = Math.min(remain, limit);
      delta[name] += take; remain = toFixed2(remain - take);
      if (remain <= 0) break;
    }
  }

  if (remain > 0) {
    if (strategy === 'balanced') {
      // 均分多轮，避免尾差
      const names = Object.keys(baseline_by_subject);
      let guard = 0;
      while (remain > 1e-6 && guard++ < 5) {
        const per = remain / names.length;
        let moved = 0;
        for (const name of names) {
          const cap = Math.max(0, (space[name]||0) - (delta[name]||0));
          const limit = maxPer!=null ? Math.min(cap, Math.max(0, maxPer - (delta[name]||0))) : cap;
          if (limit <= 0) continue;
          const take = Math.min(limit, per);
          if (take > 0) { delta[name] += take; moved += take; }
        }
        remain = toFixed2(remain - moved);
        if (moved <= 1e-6) break; // 分不动了
      }
      if (remain > 0) {
        // 再贪心扫一轮把小尾巴塞满
        allocGreedyOrder(Object.keys(baseline_by_subject));
      }
    } else if (strategy === 'shortfall_first') {
      const order = Object.keys(baseline_by_subject)
        .sort((a,b) => {
          const fa = _fullOf(a,100), fb = _fullOf(b,100);
          const sa = fa - (baseline_by_subject[a]||0);
          const sb = fb - (baseline_by_subject[b]||0);
          return sb - sa;
        });
      allocGreedyOrder(order);
    } else { // roi_first（默认）
      const order = Object.keys(baseline_by_subject)
        .sort((a,b) => (scoreYield[b]||0) - (scoreYield[a]||0));
      allocGreedyOrder(order);
    }
  }

  // 7) 可实现度灯号
  const sum_space = Object.values(space).reduce((s,x)=>s+Number(x||0), 0);
  const feasible = (gap_total<=1e-6) || (Object.keys(delta).every(k => (delta[k]||0) <= (space[k]||0)) && remain<=1e-6);
  const light = feasible
    ? 'green'
    : (sum_space >= 0.7*gap_total ? 'yellow' : 'red');

  // 8) 目标科目建议分（用于前端“目标建议分”列）
  const target_by_subject = {};
  Object.keys(baseline_by_subject).forEach(name => {
    const base = Number(baseline_by_subject[name]||0);
    const add  = Number(delta[name]||0);
    // 若有单科线，至少取线；否则 = baseline + Δ
    const line = target_subject_lines && target_subject_lines[name]!=null ? Number(target_subject_lines[name]) : null;
    target_by_subject[name] = toFixed2(Math.max(line!=null ? line : 0, base + add));
  });

  // 9) gap by subject（用于展示）
  const gap_by_subject = {};
  Object.keys(baseline_by_subject).forEach(name => {
    const tg = target_by_subject[name] || 0;
    const base = baseline_by_subject[name] || 0;
    gap_by_subject[name] = Math.max(0, toFixed2(tg - base));
  });

  return {
    baseline: { total: baseline_total, by_subject: baseline_by_subject },
    target:   { total: Number(target_total), by_subject: target_by_subject },
    gap:      { total: toFixed2(Number(target_total) - baseline_total), by_subject: gap_by_subject },
    plan:     { delta_by_subject: Object.fromEntries(Object.entries(delta).map(([k,v])=>[k,toFixed2(v)])), feasible, light },
    explain:  {
      strategy, base_mode: baseMode,
      sum_space: toFixed2(sum_space),
      assumptions: Object.fromEntries(
        Object.keys(baseline_by_subject).map(name => ([
          name, {
            elasticity: (assuByName.get(name)?.elasticity ?? 1),
            weight:     (assuByName.get(name)?.weight ?? 1),
            ceiling:    (assuByName.get(name)?.ceiling ?? _fullOf(name,100))
          }
        ]))
      ),
      exams_used: examIds
    }
  };
}
// POST /api/study/projection/preview
// body: { goal_id, base_mode?:'recent3_weighted'|'latest', strategy?:'roi_first'|'balanced'|'shortfall_first', constraints?:{max_per_subject?:number} }
router.post('/projection/preview', requireUser, async (req, res) => {
  const uid = req.userId;
  try {
    const { goal_id, base_mode='recent3_weighted', strategy='roi_first', constraints=null } = req.body || {};
    const baseMode = String(req.body?.base_mode || 'recent3_weighted')
const baseWindow = Math.max(1, Math.min(8, parseInt(req.body?.base_window, 10) || 3))
const normalize = String(req.body?.normalize || 'none')  // 'none' | 'percentile' | 'zscore'

    if (!goal_id) return res.status(400).json({ error: 'goal_id required' });

    const result = await computeProjection(uid, Number(goal_id), String(base_mode), String(strategy), constraints || {});
    // 这里是“预览”，默认不落库；如需留痕，可打开以下保存代码块

    // 可选：留痕（注释默认关闭）
    // try {
    //   await db.query(
    //     `INSERT INTO study_projection_runs (user_id, goal_id, exam_id, params_json, result_json, created_at)
    //      VALUES (?,?,?,?,?, NOW())`,
    //     [uid, Number(goal_id), null, JSON.stringify({ base_mode, strategy, constraints }), JSON.stringify(result)]
    //   );
    // } catch (e) { console.warn('[target PREVIEW] snapshot fail:', e?.message); }

    res.json(result);
  } catch (e) {
    console.error('[target PREVIEW] uid=', uid, 'goal=', req.body?.goal_id, e);
    res.status(500).json({ error: e?.message || 'server error' });
  }
});
// POST /api/study/projection/run
// body: { goal_id, base_mode, strategy, constraints, baseline_exam_id, result }
// 说明：把 /projection/preview 的结果（result）原样存档，便于回看
router.post('/projection/run', requireUser, async (req, res) => {
  const uid = req.userId
  try {
    const { goal_id, base_mode, strategy, constraints, baseline_exam_id=null, result } = req.body || {}
    if (!goal_id || !result) return res.status(400).json({ error:'goal_id & result required' })

    const [ins] = await db.query(
      `INSERT INTO study_projection_runs
       (user_id, goal_id, exam_id, params_json, result_json, created_at)
       VALUES (?,?,?,?,?, NOW())`,
      [uid, Number(goal_id), baseline_exam_id ? Number(baseline_exam_id) : null,
       JSON.stringify({ base_mode, strategy, constraints }), JSON.stringify(result)]
    )
    res.status(201).json({ ok:true, id: ins.insertId })
  } catch (e) {
    console.error('[projection:run save] err', e)
    res.status(500).json({ error:'server error' })
  }
})
// GET /api/study/projection/runs?goal_id=&limit=10
router.get('/projection/runs', requireUser, async (req, res) => {
  const uid = req.userId
  const goal_id = Number(req.query?.goal_id || 0)
  const limit = Math.min(100, Math.max(1, Number(req.query?.limit || 10)))
  if (!goal_id) return res.status(400).json({ error:'goal_id required' })
  try {
    const rows = await q(
      `SELECT id, goal_id, exam_id, params_json, result_json, created_at
         FROM study_projection_runs
        WHERE user_id=? AND goal_id=?
        ORDER BY id DESC
        LIMIT ?`,
      [uid, goal_id, limit]
    )
    const out = rows.map(r => ({
      id: r.id,
      goal_id: r.goal_id,
      exam_id: r.exam_id,
      params: parseMaybeJSON(r.params_json),
      result: parseMaybeJSON(r.result_json),
      created_at: r.created_at
    }))
    res.json(out)
  } catch (e) {
    console.error('[projection:run list] err', e)
    res.status(500).json({ error:'server error' })
  }
})
// GET /api/study/improve-assumptions
// 返回当前用户所有学科的提分参数（带科目名）
router.get('/improve-assumptions', requireUser, async (req, res) => {
  const uid = req.userId;
  try {
    const rows = await q(
      `SELECT a.id, a.subject_id, s.name AS subject_name,
              a.ceiling, a.elasticity, a.weight, a.note, a.updated_at
         FROM study_improve_assumptions a
         LEFT JOIN study_subjects s ON s.id = a.subject_id
        WHERE a.user_id = ?
        ORDER BY s.name`, [uid]
    );
    res.json(rows.map(r => ({
      id: r.id,
      subject_id: Number(r.subject_id),
      subject_name: r.subject_name || '',
      ceiling: r.ceiling != null ? Number(r.ceiling) : null,
      elasticity: r.elasticity != null ? Number(r.elasticity) : 1,
      weight: r.weight != null ? Number(r.weight) : 1,
      note: r.note || '',
      updated_at: r.updated_at
    })));
  } catch (e) {
    console.error('[assumps:list] err', e);
    res.status(500).json({ error: 'server error' });
  }
});
// POST /api/study/improve-assumptions
// body: { id?, subject_id | subject_name, ceiling?, elasticity?, weight?, note? }
router.post('/improve-assumptions', requireUser, async (req, res) => {
  const uid = req.userId;
  try {
    let { id, subject_id, subject_name, ceiling, elasticity, weight, note } = req.body || {};

    // 解析科目
    if (!subject_id && subject_name) {
      subject_id = await ensureDict('study_subjects', uid, String(subject_name).trim());
    }
    subject_id = subject_id ? Number(subject_id) : null;
    if (!subject_id && !id) {
      return res.status(400).json({ error: 'subject_id or subject_name required' });
    }

    // 数值清洗（可空）
    ceiling    = (ceiling === '' || ceiling == null) ? null : Number(ceiling);
    elasticity = (elasticity === '' || elasticity == null) ? 1 : Number(elasticity);
    weight     = (weight === '' || weight == null) ? 1 : Number(weight);
    note       = note != null ? String(note) : null;

    if (id) {
      // 按 id 更新（只能改自己的）
      const [own] = await db.query(`SELECT id FROM study_improve_assumptions WHERE id=? AND user_id=? LIMIT 1`, [Number(id), uid]);
      if (!own.length) return res.status(403).json({ error: 'forbidden' });

      const [r] = await db.query(
        `UPDATE study_improve_assumptions
            SET subject_id = COALESCE(?, subject_id),
                ceiling = ?, elasticity = ?, weight = ?, note = ?, updated_at = NOW()
          WHERE id=? AND user_id=?`,
        [subject_id, ceiling, elasticity, weight, note, Number(id), uid]
      );
      if (!r.affectedRows) return res.status(404).json({ error: 'not found' });
      return res.json({ ok: true, id: Number(id) });
    }

    // upsert by (user_id, subject_id)
    const [exist] = await db.query(
      `SELECT id FROM study_improve_assumptions WHERE user_id=? AND subject_id=? LIMIT 1`, [uid, subject_id]
    );
    if (exist.length) {
      const [r] = await db.query(
        `UPDATE study_improve_assumptions
            SET ceiling=?, elasticity=?, weight=?, note=?, updated_at=NOW()
          WHERE id=? AND user_id=?`,
        [ceiling, elasticity, weight, note, exist[0].id, uid]
      );
      return res.json({ ok: true, id: exist[0].id, upsert: 'updated' });
    } else {
      const [ins] = await db.query(
        `INSERT INTO study_improve_assumptions
           (user_id, subject_id, ceiling, elasticity, weight, note, created_at, updated_at)
         VALUES (?,?,?,?,?,?, NOW(), NOW())`,
        [uid, subject_id, ceiling, elasticity, weight, note]
      );
      return res.status(201).json({ ok: true, id: ins.insertId, upsert: 'inserted' });
    }
  } catch (e) {
    console.error('[assumps:save] err', e);
    res.status(500).json({ error: 'server error' });
  }
});
// DELETE /api/study/improve-assumptions/:id
router.delete('/improve-assumptions/:id', requireUser, async (req, res) => {
  const uid = req.userId, id = +req.params.id;
  try {
    const [r] = await db.query(`DELETE FROM study_improve_assumptions WHERE id=? AND user_id=?`, [id, uid]);
    if (!r.affectedRows) return res.status(404).json({ error: 'not found' });
    res.json({ ok: true });
  } catch (e) {
    console.error('[assumps:delete] err', e);
    res.status(500).json({ error: 'server error' });
  }
});
// GET /api/study/target-catalog
// 从 application_settings 读取 remark='target' 的设置，解析为“学校 -> 专业列表(含总分线)”
router.get('/target-catalog', requireUser, async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT setting_name, setting_value_comment
         FROM application_settings
        WHERE remark = 'target'`
    )

    // 解析函数：支持中/英文分隔符（;、； / :、：），自动去空格
    const parseMajors = (s) => {
      if (!s) return []
      const list = []
      String(s).split(/[;；]/).forEach(seg => {
        const t = seg.trim()
        if (!t) return
        const parts = t.split(/[:：]/)
        const major = (parts[0] || '').trim()
        const num   = (parts[1] || '').trim()
        const total = Number.parseInt(num, 10)
        if (major && Number.isFinite(total)) {
          list.push({ major, total })
        }
      })
      return list
    }

    // setting_name => 学校名；setting_value_comment => "经济管理学院:649;医学院:625"
    const majorsBySchool = {}
    const schools = []
    for (const r of rows) {
      const school = String(r.setting_name || '').trim()
      if (!school) continue
      const majors = parseMajors(r.setting_value_comment)
      if (!majors.length) continue
      majorsBySchool[school] = majors
      schools.push({ name: school })
    }

    res.json({ schools, majorsBySchool })
  } catch (err) {
    console.error('[target-catalog]', err)
    res.status(500).json({ error: 'server error' })
  }
})
// GET /api/study/rank-trend?scope_name=班级排名
// 说明：按「学科 + 某个排名维度」输出历史多场考试的名次曲线
router.get('/rank-trend', requireUser, async (req, res) => {
  const uid = req.userId;
  let scopeName = String(req.query.scope_name || '').trim();
  if (!scopeName) scopeName = '班级排名'; // 默认班级

  try {
    // 1）找到对应的排名维度（公共 + 私有，优先私有）
    const [scRows] = await db.query(
      `SELECT id
         FROM study_ranking_scopes
        WHERE (user_id = 0 OR user_id = ?)
          AND name = ?
        ORDER BY user_id DESC
        LIMIT 1`,
      [uid, scopeName]
    );
    if (!scRows.length) {
      return res.json([]);  // 没这个维度 => 空
    }
    const scopeId = scRows[0].id;

    // 2）按考试时间 + 学科汇总
    //    - r.subject_id 不为 NULL：单科排名
    //    - 同时捞该科的分数和满分
    const [rows] = await db.query(
      `SELECT
         e.id        AS exam_id,
         e.term_tag  AS term_tag,
         e.exam_date AS exam_date,
         r.subject_id,
         sub.name    AS subject_name,
         r.rank      AS \`rank\`,
         r.total     AS total,
         sc.score    AS score,
         sc.full_score AS full_score
       FROM study_exam_rankings r
       JOIN study_exams e
         ON r.exam_id = e.id AND r.user_id = e.user_id
       LEFT JOIN study_subjects sub
         ON sub.id = r.subject_id
       LEFT JOIN study_exam_subject_scores sc
         ON sc.exam_id = e.id AND sc.user_id = e.user_id AND sc.subject_id = r.subject_id
       WHERE e.user_id = ?
         AND r.scope_id = ?
         AND r.subject_id IS NOT NULL       -- 只看单科排名
       ORDER BY sub.name, e.exam_date ASC, e.id ASC`,
      [uid, scopeId]
    );

    // 3）按学科分组
    const bySubject = new Map();
    for (const r of rows) {
      const sid = Number(r.subject_id);
      if (!sid) continue;
      if (!bySubject.has(sid)) {
        bySubject.set(sid, {
          subject_id: sid,
          subject_name: r.subject_name || `学科${sid}`,
          points: []
        });
      }
      bySubject.get(sid).points.push({
        exam_id:    Number(r.exam_id),
        term_tag:   r.term_tag,
        exam_date:  r.exam_date,
        rank:       Number(r.rank || 0),
        total:      Number(r.total || 0),
        score:      Number(r.score || 0),
        full_score: Number(r.full_score || 0)
      });
    }

    res.json(Array.from(bySubject.values()));
  } catch (e) {
    console.error('[rank-trend] err', e);
    res.status(500).json({ error: 'server error' });
  }
});

module.exports = router;
