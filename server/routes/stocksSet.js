// server/routes/stocksSet.js
const express = require('express');
const router  = express.Router();
const pool    = require('../db');
const { normalizeCode, addPrefix } = require('../utils/stockCode');

// 1) 列表所有股票
router.get('/', async (req, res) => {
  try {
    const sql = `
      SELECT id, stock_code, stock_name, sectors,
             DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
             DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
        FROM stocks
       ORDER BY stock_code
    `;
    const [rows] = await pool.query(sql);
    const data = rows.map(r => ({
      id:          r.id,
      // 假定 addPrefix 幂等：已带 sh/sz 则原样返回；纯数字则补前缀
      stock_code:  addPrefix(String(r.stock_code || '')),
      stock_name:  r.stock_name,
      sectors:     r.sectors,
      created_at:  r.created_at,
      updated_at:  r.updated_at
    }));
    res.json(data);
  } catch (err) {
    console.error('[stocksSet GET /] DB error:', err);
    res.status(500).json({ error: 'Database error' });
  }
});

// 2) 获取单只股票详情
router.get('/:id', async (req, res) => {
  try {
    const rawId = String(req.params.id || '').trim();
    if (!/^\d+$/.test(rawId)) {
      return res.status(400).json({ error: 'Invalid id' });
    }
    const id = Number.parseInt(rawId, 10);

    const sql = `
      SELECT id, stock_code, stock_name, sectors,
             DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
             DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
        FROM stocks
       WHERE id = ?
       LIMIT 1
    `;
    const [rows] = await pool.query(sql, [id]);
    if (!rows.length) return res.json(null);

    const r = rows[0];
    res.json({
      id:          r.id,
      stock_code:  addPrefix(String(r.stock_code || '')),
      stock_name:  r.stock_name,
      sectors:     r.sectors,
      created_at:  r.created_at,
      updated_at:  r.updated_at
    });
  } catch (err) {
    console.error('[stocksSet GET /:id] DB error:', err);
    res.status(500).json({ error: 'Database error' });
  }
});

// 3) 新增／更新（单条接口兼容插入和更新）
router.post('/', async (req, res) => {
  try {
    let { stock_code, stock_name, sectors } = req.body || {};

    stock_code = normalizeCode(String(stock_code || '').trim());
    stock_name = String(stock_name || '').trim();
    sectors    = String(sectors || '').trim();

    // 仍旧要求纯数字 6 位，且必填
    if (!/^\d{6}$/.test(stock_code) || !stock_name || !sectors) {
      return res.status(400).json({ error: 'Missing or invalid fields' });
    }

    const codeWithPrefix = addPrefix(stock_code);

    const sql = `
      INSERT INTO stocks
        (stock_code, stock_name, sectors, created_at, updated_at)
      VALUES
        (?, ?, ?, NOW(), NOW())
      ON DUPLICATE KEY UPDATE
        stock_name = VALUES(stock_name),
        sectors    = VALUES(sectors),
        updated_at = NOW()
    `;
    await pool.query(sql, [codeWithPrefix, stock_name, sectors]);
    res.json({ success: true });
  } catch (err) {
    console.error('[stocksSet POST /] DB error:', err);
    res.status(500).json({ error: 'Database error' });
  }
});

// 4) 删除
router.delete('/:id', async (req, res) => {
  try {
    const rawId = String(req.params.id || '').trim();
    if (!/^\d+$/.test(rawId)) {
      return res.status(400).json({ error: 'Invalid id' });
    }
    const id = Number.parseInt(rawId, 10);

    const [result] = await pool.query('DELETE FROM stocks WHERE id = ?', [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Stock not found' });
    }
    res.json({ success: true });
  } catch (err) {
    console.error('[stocksSet DELETE /:id] DB error:', err);
    res.status(500).json({ error: 'Database error' });
  }
});

// 5) 批量导入
router.post('/import', async (req, res) => {
  try {
    const list = (req.body && req.body.stocks) || [];
    if (!Array.isArray(list)) {
      return res.status(400).json({ error: '格式错误' });
    }

    let inserted = 0, skipped = 0;

    for (const item of list) {
      try {
        let { stock_code, stock_name, sectors } = item || {};
        stock_code = normalizeCode(String(stock_code || '').trim());
        stock_name = String(stock_name || '').trim();
        sectors    = String(sectors || '').trim();

        if (!/^\d{6}$/.test(stock_code) || !stock_name || !sectors) {
          skipped++;
          continue;
        }

        const codeWithPrefix = addPrefix(stock_code);

        const [result] = await pool.query(
          `INSERT IGNORE INTO stocks
             (stock_code, stock_name, sectors, created_at, updated_at)
           VALUES
             (?, ?, ?, NOW(), NOW())`,
          [codeWithPrefix, stock_name, sectors]
        );
        if (result.affectedRows) inserted++;
        else skipped++;
      } catch {
        // 单条失败不影响整体
        skipped++;
      }
    }

    res.json({ inserted, skipped });
  } catch (err) {
    console.error('[stocksSet POST /import] DB error:', err);
    res.status(500).json({ error: '导入失败' });
  }
});

module.exports = router;
