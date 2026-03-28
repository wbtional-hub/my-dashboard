const express = require('express');
const router = express.Router();
const db = require('../db'); // 按你的项目改成实际的 MySQL 连接

router.get('/status', (req, res) => {
  res.json({ authorized: !!req.session?.inviteOK });
});

router.post('/invite', async (req, res) => {
  try {
    const code = String(req.body?.code || '').trim();
    if (!code) return res.status(400).json({ error: '缺少邀请码' });

    const [rows] = await db.query(
      "select setting_value from application_settings where remark='password' limit 1"
    );
    const valid = rows?.[0]?.setting_value;
    if (!valid) return res.status(500).json({ error: '邀请码未配置' });

    if (code === String(valid)) {
      req.session.inviteOK = true;
      req.session.save(() => res.json({ ok: true }));
    } else {
      res.status(401).json({ error: '邀请码错误' });
    }
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: '服务器错误' });
  }
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

module.exports = router;
