// server/routes/sectors.js
const express = require('express');
const router  = express.Router();
const pool    = require('../db');
const path    = require('path');

function cleanNames(arr) {
  return Array.from(
    new Set(
      (arr || [])
        .map(s => (s ?? '').toString().trim())
        .filter(Boolean)
    )
  );
}

router.get('/', async (req, res) => {
  try {
    // ① 按你要求：从 application_settings 取
    const [s1] = await pool.query(
      `SELECT setting_name AS name
         FROM application_settings
        WHERE remark = '数据表已创建'
        ORDER BY setting_name`
    );
    const fromSettings = cleanNames(s1?.map(r => r.name));
    if (fromSettings.length) {
      // console.log('[sectors] source: application_settings');
      return res.json(fromSettings);
    }

    // ② 退化方案：stock_quotes 最新交易日的 sector 去重
    const [[{ latestDate } = {}]] = await pool.query(
      `SELECT MAX(record_date) AS latestDate FROM stock_quotes`
    );
    if (latestDate) {
      const [s2] = await pool.query(
        `SELECT DISTINCT sector
           FROM stock_quotes
          WHERE record_date = ?
            AND sector IS NOT NULL AND sector <> ''
          ORDER BY sector`,
        [latestDate]
      );
      const fromQuotes = cleanNames(s2?.map(r => r.sector));
      if (fromQuotes.length) {
        // console.log('[sectors] source: stock_quotes');
        return res.json(fromQuotes);
      }
    }

    // ③ 兜底：本地 config/sectors.json（如果存在）
    try {
      const cfg = require(path.resolve(__dirname, '../config/sectors.json'));
      const fromConfig = cleanNames(
        Array.isArray(cfg) ? cfg.map(x => (typeof x === 'string' ? x : x?.name)) : []
      );
      // console.log('[sectors] source: config file');
      return res.json(fromConfig);
    } catch {
      // 没有文件或读取失败，继续往下
    }

    // 实在没有，就返回空数组
    return res.json([]);
  } catch (err) {
    console.error('[sectors] error:', err);
    res.status(500).json({ error: 'Cannot load sectors' });
  }
});

module.exports = router;
