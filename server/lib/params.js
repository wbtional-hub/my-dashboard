// server/lib/params.js
const pool = require('../db');

/** 读取 scope 的默认参数；若该 scope 没有默认，回退到 GLOBAL */
async function loadDefaultParamsByScope(scope = 'GLOBAL') {
  const s = String(scope || 'GLOBAL').trim();
  const [rows] = await pool.query(
    `SELECT params_json FROM heat_factor_presets
      WHERE scope=? AND is_default=1
      ORDER BY updated_at DESC, id DESC LIMIT 1`, [s]
  );
  let json = rows && rows[0] && rows[0].params_json;
  if (!json && s !== 'GLOBAL') {
    const [r2] = await pool.query(
      `SELECT params_json FROM heat_factor_presets
        WHERE scope='GLOBAL' AND is_default=1
        ORDER BY updated_at DESC, id DESC LIMIT 1`
    );
    json = r2 && r2[0] && r2[0].params_json;
  }
  try { return json ? JSON.parse(json) : {}; } catch { return {}; }
}

/** 列出预设（含 is_default） */
async function listPresets(scope = 'GLOBAL') {
  const [rows] = await pool.query(
    `SELECT id, name, scope, is_default, created_at, updated_at
       FROM heat_factor_presets
      WHERE scope=?
      ORDER BY is_default DESC, updated_at DESC, id DESC`, [scope]
  );
  return rows;
}

/** 读取单个预设（含 params_json） */
async function getPresetById(id) {
  const [[row]] = await pool.query(
    `SELECT id, name, scope, is_default, params_json, created_at, updated_at
       FROM heat_factor_presets WHERE id=? LIMIT 1`, [id]
  );
  if (!row) return null;
  let params = {};
  try { params = JSON.parse(row.params_json || '{}'); } catch {}
  return { ...row, params };
}

/** 新增预设；可选 is_default=1（会清零同 scope 的其它默认） */
async function createPreset({ name, scope='GLOBAL', params={}, is_default=0 }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    if (is_default) {
      await conn.query(`UPDATE heat_factor_presets SET is_default=0 WHERE scope=?`, [scope]);
    }
    const [ret] = await conn.query(
      `INSERT INTO heat_factor_presets (name, scope, is_default, params_json, updated_at)
       VALUES (?,?,?,?, NOW())`,
      [name, scope, is_default ? 1 : 0, JSON.stringify(params || {})]
    );
    await conn.commit();
    return ret.insertId;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

/** 覆盖预设（只改 params / name）；不会自动改默认 */
async function overwritePresetById(id, { name, params }) {
  const sets = [];
  const args = [];
  if (name != null) { sets.push('name=?'); args.push(String(name)); }
  if (params != null) { sets.push('params_json=?'); args.push(JSON.stringify(params || {})); }
  sets.push('updated_at=NOW()');

  const sql = `UPDATE heat_factor_presets SET ${sets.join(', ')} WHERE id=?`;
  args.push(id);
  const [ret] = await pool.query(sql, args);
  return ret.affectedRows > 0;
}

/** 删除预设 */
async function removePresetById(id) {
  const [ret] = await pool.query(`DELETE FROM heat_factor_presets WHERE id=?`, [id]);
  return ret.affectedRows > 0;
}

/** 将某个 id 设为默认（自动按其 scope 清零其它默认） */
async function setDefaultPresetById(id) {
  const conn = await pool.getConnection();
  try {
    const [[row]] = await conn.query(
      `SELECT scope FROM heat_factor_presets WHERE id=? LIMIT 1`, [id]
    );
    if (!row) return false;
    const scope = row.scope;
    await conn.beginTransaction();
    await conn.query(`UPDATE heat_factor_presets SET is_default=0 WHERE scope=?`, [scope]);
    await conn.query(
      `UPDATE heat_factor_presets SET is_default=1, updated_at=NOW() WHERE id=?`, [id]
    );
    await conn.commit();
    return true;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

module.exports = {
  loadDefaultParamsByScope,
  listPresets,
  getPresetById,
  createPreset,
  overwritePresetById,
  removePresetById,
  setDefaultPresetById,
};
