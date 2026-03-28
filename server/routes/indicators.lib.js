// server/routes/indicators.lib.js
// ---- 技术指标通用函数 ----

function calcBB(closes, period = 20, k = 2) {
  const len = closes.length;
  const up = [], mid = [], low = [];
  if (!len) return { upper: up, middle: mid, lower: low };

  for (let i = 0; i < len; i++) {
    // 实际窗口长度：最少 2 条才有意义，最多 period
    const win = Math.min(period, i + 1);
    if (win < 2) { up.push(null); mid.push(null); low.push(null); continue; }

    const slice = closes.slice(i - win + 1, i + 1);
    const m = slice.reduce((a, b) => a + b, 0) / win;
    const variance = slice.reduce((a, b) => a + Math.pow(b - m, 2), 0) / win;
    const sd = Math.sqrt(variance);

    mid.push(m);
    up.push(m + k * sd);
    low.push(m - k * sd);
  }
  return { upper: up, middle: mid, lower: low };
}


function calcRSI(closes, period = 14) {
  if (closes.length < period + 1) return null;
  let gain = 0, loss = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gain += diff;
    else loss -= diff;
  }
  const rs = loss === 0 ? 100 : gain / loss;
  return 100 - 100 / (1 + rs);
}

function pctB(close, upper, lower) {
  if (upper == null || lower == null || upper === lower) return null;
  return (close - lower) / (upper - lower);
}

function bandWidth(upper, lower, middle) {
  if (middle == null || middle === 0) return null;
  return (upper - lower) / middle;
}

function normalizeCode(code='') {
  return code.trim().toLowerCase().replace(/^(sh|sz)/,'');
}

module.exports = { calcBB, calcRSI, pctB, bandWidth, normalizeCode };
