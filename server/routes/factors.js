const express = require('express');
const router = express.Router();
const pool = require('../db');

// 把任意传参解析为 JS 对象
function parseParams(body){
  const raw = body?.params ?? body?.params_json ?? body;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch { return {}; }
  }
  return raw && typeof raw === 'object' ? raw : {};
}

// 列表
router.get('/', async (req,res)=>{
  const scope = req.query.scope || 'GLOBAL';
  const [rows] = await pool.query(
    `SELECT id,name,scope,is_default,params_json,created_at,updated_at
       FROM heat_factor_presets
      WHERE scope=? ORDER BY is_default DESC, id DESC`,
    [scope]
  );
  const items = rows.map(r=>({
    id: r.id,
    name: r.name,
    scope: r.scope,
    is_default: !!r.is_default,
    params_json: (()=>{ try{return JSON.parse(r.params_json)}catch{return{}} })(),
    created_at: r.created_at,
    updated_at: r.updated_at
  }));
  res.json({ items });
});

// 读取当前 scope 的默认
router.get('/default', async (req,res)=>{
  const scope = req.query.scope || 'GLOBAL';
  const [[row]] = await pool.query(
    `SELECT params_json FROM heat_factor_presets WHERE scope=? AND is_default=1 ORDER BY id DESC LIMIT 1`,
    [scope]
  );
  if (!row) return res.json({ params: {} });
  try { return res.json({ params: JSON.parse(row.params_json) }); }
  catch { return res.json({ params: {} }); }
});

// 新建
router.post('/', async (req,res)=>{
  const { name='', scope='GLOBAL', is_default=false } = req.body || {};
  const params = parseParams(req.body);
  if (!name.trim()) return res.status(400).json({ error:'name 不能为空' });
  const params_json = JSON.stringify(params);
  const [ret] = await pool.query(
    `INSERT INTO heat_factor_presets (name,scope,is_default,params_json,updated_at)
     VALUES (?,?,?,?,NOW())`,
    [name.trim(), scope, is_default?1:0, params_json]
  );
  if (is_default) {
    await pool.query(
      `UPDATE heat_factor_presets SET is_default=0 WHERE scope=? AND id<>?`,
      [scope, ret.insertId]
    );
  }
  res.json({ ok:true, id: ret.insertId });
});

// 覆盖（更新 params）
router.put('/:id', async (req,res)=>{
  const id = +req.params.id;
  if (!id) return res.status(400).json({ error:'invalid id' });
  const params = parseParams(req.body);
  const params_json = JSON.stringify(params);
  await pool.query(
    `UPDATE heat_factor_presets SET params_json=?, updated_at=NOW() WHERE id=?`,
    [params_json, id]
  );
  res.json({ ok:true });
});

// 设为默认
router.post('/:id/default', async (req,res)=>{
  const id = +req.params.id;
  if (!id) return res.status(400).json({ error:'invalid id' });
  const [[row]] = await pool.query(`SELECT scope FROM heat_factor_presets WHERE id=?`, [id]);
  if (!row) return res.status(404).json({ error:'not found' });
  const scope = row.scope;
  await pool.query(`UPDATE heat_factor_presets SET is_default=0 WHERE scope=?`, [scope]);
  await pool.query(`UPDATE heat_factor_presets SET is_default=1, updated_at=NOW() WHERE id=?`, [id]);
  res.json({ ok:true });
});

// 删除
router.delete('/:id', async (req,res)=>{
  const id = +req.params.id;
  if (!id) return res.status(400).json({ error:'invalid id' });
  await pool.query(`DELETE FROM heat_factor_presets WHERE id=?`, [id]);
  res.json({ ok:true });
});

module.exports = router;
