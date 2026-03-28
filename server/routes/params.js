// server/routes/params.js
const express = require('express');
const router = express.Router();

const {
  loadDefaultParamsByScope,
  listPresets, getPresetById,
  createPreset, overwritePresetById,
  removePresetById, setDefaultPresetById,
} = require('../lib/params');

// 读取 scope 默认参数（回测/热度页可用）
router.get('/default', async (req, res) => {
  try {
    const scope = req.query.scope || 'GLOBAL';
    const params = await loadDefaultParamsByScope(scope);
    res.json({ scope, params });
  } catch (e) {
    console.error('[params/default]', e);
    res.status(500).json({ error: 'server error' });
  }
});

// 列出预设
router.get('/presets', async (req, res) => {
  try {
    const scope = req.query.scope || 'GLOBAL';
    const rows = await listPresets(scope);
    res.json({ scope, presets: rows });
  } catch (e) {
    console.error('[params/presets/list]', e);
    res.status(500).json({ error: 'server error' });
  }
});

// 读取单个预设
router.get('/presets/:id', async (req, res) => {
  try {
    const one = await getPresetById(req.params.id);
    if (!one) return res.status(404).json({ error: 'not found' });
    res.json(one);
  } catch (e) {
    console.error('[params/presets/get]', e);
    res.status(500).json({ error: 'server error' });
  }
});

// 新增预设
router.post('/presets', async (req, res) => {
  try {
    const { name, scope='GLOBAL', is_default=0, params } = req.body || {};
    if (!name) return res.status(400).json({ error: 'name required' });
    const id = await createPreset({ name, scope, is_default: +is_default ? 1 : 0, params: params || {} });
    res.json({ ok: true, id });
  } catch (e) {
    console.error('[params/presets/create]', e);
    res.status(500).json({ error: 'server error' });
  }
});

// 覆盖（只更新 name/params）
router.patch('/presets/:id', async (req, res) => {
  try {
    const ok = await overwritePresetById(req.params.id, { name: req.body?.name, params: req.body?.params });
    res.json({ ok });
  } catch (e) {
    console.error('[params/presets/patch]', e);
    res.status(500).json({ error: 'server error' });
  }
});

// 设置为默认（不需要传 scope，由服务端根据该 id 所属 scope 处理）
router.post('/presets/:id/default', async (req, res) => {
  try {
    const ok = await setDefaultPresetById(req.params.id);
    res.json({ ok });
  } catch (e) {
    console.error('[params/presets/default]', e);
    res.status(500).json({ error: 'server error' });
  }
});

// 删除
router.delete('/presets/:id', async (req, res) => {
  try {
    const ok = await removePresetById(req.params.id);
    res.json({ ok });
  } catch (e) {
    console.error('[params/presets/delete]', e);
    res.status(500).json({ error: 'server error' });
  }
});

module.exports = router;
