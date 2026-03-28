// server/routes/bollinger.js
const express = require('express');
const router  = express.Router();
const pool    = require('../db');
const winston = require('winston');
const path    = require('path');

// 日志（尽量写到 logs/，失败时退回 console）
let logger;
try {
  const logPath = path.resolve(process.cwd(), 'logs', 'bollinger_strategy.log');
  logger = winston.createLogger({
    transports: [new winston.transports.File({ filename: logPath })],
  });
} catch {
  logger = console;
}

// --------- 工具函数 ----------
function normalizeCode(raw = '') {
  return raw.trim().toLowerCase().replace(/^(sh|sz)/, '');
}
function stddev(arr) {
  const n = arr.length;
  if (!n) return 0;
  const mean = arr.reduce((a, b) => a + b, 0) / n;
  const variance = arr.reduce((s, x) => s + Math.pow(x - mean, 2), 0) / (n > 1 ? n - 1 : 1);
  return Math.sqrt(variance);
}
function rsi14(closes) {
  if (closes.length < 15) return 50;
  let gains = 0, losses = 0;
  for (let i = closes.length - 14; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  const avgGain = gains / 14;
  const avgLoss = losses / 14 || 0.00001;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}
function atr14(highs, lows, prevCloses) {
  if (highs.length < 14) return 0.01;
  const trs = [];
  for (let i = highs.length - 14; i < highs.length; i++) {
    const h = highs[i], l = lows[i], pc = prevCloses[i - 1] ?? prevCloses[i];
    trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  return trs.reduce((a, b) => a + b, 0) / trs.length || 0.01;
}
function sma(arr) {
  if (!arr.length) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}
function classifyTrend(ma5, ma10, ma20) {
  if (ma5 > ma10 && ma10 > ma20) return 'bullish';
  if (ma5 < ma10 && ma10 < ma20) return 'bearish';
  return 'neutral';
}

// --------- 主逻辑 ----------
router.get('/:code', async (req, res) => {
  const raw = String(req.params.code || '').trim();
  if (!/^(sh|sz)?\d{6}$/i.test(raw)) {
    return res.status(400).json({ success:false, error:'invalid code' });
  }
  const code = normalizeCode(raw);

  try {
    // 1) 取最新 60 天，倒序
    const [rowsDesc] = await pool.query(
      `SELECT DATE_FORMAT(record_date,'%Y-%m-%d') AS d,
              current_price, high_price, low_price, previous_close, volume
         FROM stock_quotes
        WHERE stock_code = ?
        ORDER BY record_date DESC
        LIMIT 60`,
      [code]
    );
    if (!rowsDesc.length) return res.json({ success: true, data: null });

    // 2) 正序
    const rows = rowsDesc.reverse();

    const bbPeriod = 60; // 保持你的设定：用 60 日布林
    if (rows.length < bbPeriod) return res.json({ success: true, data: null });

    // 拆列
    const closes = rows.map(r => +r.current_price || 0);
    const highs  = rows.map(r => +r.high_price    || 0);
    const lows   = rows.map(r => +r.low_price     || 0);
    const prevs  = rows.map(r => +r.previous_close|| 0);
    const vols   = rows.map(r => +r.volume        || 0);

    // 指标
    const cp       = closes[closes.length - 1];
    const avgVol20 = sma(vols.slice(-20));

    // 计算当日 BB(bbPeriod,2)
    const closesN = closes.slice(-bbPeriod);
    const mid     = sma(closesN);
    const sd      = stddev(closesN);
    const upper   = mid + 2 * sd;
    const lower   = mid - 2 * sd;
    const bandWidth = mid ? (upper - lower) / mid : 0;

    // 生成滚动带宽序列（修正窗口索引：从 bbPeriod-1 开始）
    const widths = [];
    for (let i = bbPeriod - 1; i < closes.length; i++) {
      const seg = closes.slice(i - (bbPeriod - 1), i + 1);
      const m = sma(seg), s = stddev(seg);
      widths.push(m ? ((m + 2*s) - (m - 2*s)) / m : 0);
    }

    // Squeeze & Breakout
    const squeezeDaysWindow = 3;
    const lastWidths = widths.slice(-squeezeDaysWindow);
    const isSqueeze = lastWidths.length === squeezeDaysWindow && lastWidths.every(w => w < 0.08);

    let breakDir = 'none';
    if (Number.isFinite(cp) && Number.isFinite(upper) && Number.isFinite(lower)) {
      if (cp > upper * 1.002) breakDir = 'up';
      else if (cp < lower * 0.998) breakDir = 'down';
    }

    // 其他指标
    const rsi  = rsi14(closes);
    const atr  = atr14(highs, lows, prevs);
    const ma5  = sma(closes.slice(-5));
    const ma10 = sma(closes.slice(-10));
    const ma20 = sma(closes.slice(-20));
    const trend = classifyTrend(ma5, ma10, ma20);

    // 文案
    let bbText = '', bbSuggest = '';
    if (isSqueeze) {
      if (breakDir === 'up') {
        bbText    = `布林带极度收窄(${squeezeDaysWindow}天)后向上突破`;
        bbSuggest = '跟随突破，可轻仓试多，确认放量后加仓';
      } else if (breakDir === 'down') {
        bbText    = `布林带极度收窄(${squeezeDaysWindow}天)后向下破位`;
        bbSuggest = '谨慎，优先防守，等待企稳信号';
      } else {
        bbText    = `布林带极度收窄，方向未定`;
        bbSuggest = '耐心等待有效突破，轻仓试错';
      }
    } else {
      bbText    = '布林带正常，未见明显挤压';
      bbSuggest = '以其他信号为主';
    }

    // 返回
    res.json({
      success: true,
      data: {
        upper:       Number.isFinite(upper) ? +upper.toFixed(2) : null,
        middle:      Number.isFinite(mid)   ? +mid.toFixed(2)   : null,
        lower:       Number.isFinite(lower) ? +lower.toFixed(2) : null,
        bandWidth:   Number.isFinite(bandWidth) ? +bandWidth.toFixed(4) : null,
        widthSeries: widths.slice(-bbPeriod).map(w => Number.isFinite(w) ? +w.toFixed(4) : 0),
        isSqueeze,
        squeezeDays: isSqueeze ? squeezeDaysWindow : 0,
        breakDir,
        volumeRatio: avgVol20 ? +(vols[vols.length - 1] / avgVol20).toFixed(2) : 1,
        rsi:         Number.isFinite(rsi) ? +rsi.toFixed(1) : null,
        atr:         Number.isFinite(atr) ? +atr.toFixed(3) : null,
        trend,
        bbText,
        bbSuggest,
      }
    });
  } catch (e) {
    try { logger.error('[bollinger] ' + e.message); } catch {}
    res.status(500).json({ success: false, error: e.message });
  }
});

module.exports = router;
