// server/routes/heat.js
const express = require('express');
const router = express.Router();
const pool = require('../db');

const {
  computeSignals, SMAarr, diffCumVol, blendMA320
} = require('../lib/signals');

const { loadDefaultParamsByScope } = require('../lib/params');

function addPrefix(code = '') {
  return /^[6]/.test(code) ? `sh${code}` : `sz${code}`;
}

function SMA(arr, n) {
  const out = new Array(arr.length).fill(null);
  let sum = 0;
  for (let i = 0; i < arr.length; i++) {
    sum += arr[i] ?? 0;
    if (i >= n) sum -= arr[i - n] ?? 0;
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

// —— 热度 —— //
function linRegSlopePctPer10(arr, lookback = 8) {
  const n = arr.length;
  if (n < lookback) return null;
  const y = arr.slice(n - lookback).map(v => Math.log(v));
  const x = Array.from({ length: lookback }, (_, i) => i);
  const mean = a => a.reduce((p, c) => p + c, 0) / a.length;
  const mx = mean(x), my = mean(y);
  let num = 0, den = 0;
  for (let i = 0; i < lookback; i++) {
    const dx = x[i] - mx, dy = y[i] - my;
    num += dx * dy;
    den += dx * dx;
  }
  if (!den) return 0;
  const slope = num / den;
  return (Math.exp(slope * 10) - 1) * 100;
}

function calcHeat({ closes, vols, lookbacks = [4, 8, 16] }) {
  const slopes = lookbacks.map(L => linRegSlopePctPer10(closes, L));
  const volSma = SMA(vols, 20);
  const last = vols.at(-1), base = volSma.at(-1);
  const volRatio = (Number.isFinite(last) && Number.isFinite(base) && base > 0) ? (last / base) : 1;

  const clip = (v, a, b) => Math.max(a, Math.min(b, v));
  const s1 = clip(slopes[0] ?? 0, -5, 5);
  const s2 = clip(slopes[1] ?? 0, -5, 5);
  const s3 = clip(slopes[2] ?? 0, -5, 5);

  const slopeScore = 0.5 * s1 + 0.3 * s2 + 0.2 * s3;
  const vr = Math.min(2, Math.max(0.3, volRatio));
  const heat = slopeScore * vr;
  return { heat, volRatio: vr, slopes: { s1, s2, s3 } };
}

// —— MACD & 形态识别 —— //
function calcMACD(closes, short = 12, long = 26, signal = 9) {
  const n = closes.length;
  const emaShort = new Array(n).fill(null);
  const emaLong = new Array(n).fill(null);
  const dif = new Array(n).fill(null);
  const dea = new Array(n).fill(null);
  const hist = new Array(n).fill(null);

  if (n === 0) return { dif, dea, hist };

  const kShort = 2 / (short + 1);
  const kLong = 2 / (long + 1);
  const kSig = 2 / (signal + 1);

  // 初始化第一根
  emaShort[0] = closes[0];
  emaLong[0] = closes[0];
  dif[0] = emaShort[0] - emaLong[0];
  dea[0] = dif[0];
  hist[0] = dif[0] - dea[0]; // 初始为 0

  for (let i = 1; i < n; i++) {
    const price = closes[i];
    emaShort[i] = emaShort[i - 1] + kShort * (price - emaShort[i - 1]);
    emaLong[i] = emaLong[i - 1] + kLong * (price - emaLong[i - 1]);

    dif[i] = emaShort[i] - emaLong[i];
    dea[i] = dea[i - 1] + kSig * (dif[i] - dea[i - 1]);
    hist[i] = dif[i] - dea[i];
  }

  return { dif, dea, hist };
}

/**
 * 回调 + MACD 缩短扭头 + 红角线
 *  - 近期有明显回调（默认 40 根 15m 内回撤 5%~25%）
 *  - MACD 柱绝对值缩短，整体向上
 *  - 上一根柱为负，当前柱刚转正，且变化幅度不太小
 */
function detectMacdTurnUpPattern(closes, hist, pullbackLookback = 40) {
  const n = closes.length;
  if (n < pullbackLookback + 5) return false; // 样本太少不判

  // ===== 1. 近期回调很多 =====
  const recent = closes.slice(-pullbackLookback);
  const lastPrice = recent[recent.length - 1];
  const maxRecent = Math.max(...recent);
  if (!Number.isFinite(lastPrice) || !Number.isFinite(maxRecent) || maxRecent <= 0) {
    return false;
  }

  const pullbackPct = (maxRecent - lastPrice) / maxRecent * 100;
  // 回撤在 5% ~ 25% 之间，可按盘感微调
  if (pullbackPct < 5 || pullbackPct > 25) {
    return false;
  }

  // ===== 2. MACD 柱缩短、向上扭头 =====
  const len = hist.length;
  if (len < 3) return false;

  const h1 = hist[len - 1]; // 最新
  const h2 = hist[len - 2];
  const h3 = hist[len - 3];

  if (![h1, h2, h3].every(Number.isFinite)) return false;

  const abs = Math.abs;

  // 柱子绝对值逐步缩短
  const isShortening = abs(h3) >= abs(h2) && abs(h2) >= abs(h1);

  // 整体向上：最近三根递增
  const turningUp = h1 > h2 && h2 > h3;

  // ===== 3. 红角线：上一根负、当前根刚转正 =====
  const redCorner = (h2 < 0 && h1 > 0);

  // 变化幅度不能太小
  const changeStrength = (h1 - h2) / (abs(h2) || 1);
  const bigEnough = changeStrength >= 0.3; // 30%，可调

  return isShortening && turningUp && redCorner && bigEnough;
}

// —— DB —— //
async function getPool({ sector, hasPosition, maxPool = 120 }) {
  const [[drow]] = await pool.query(`SELECT MAX(record_date) AS d FROM stock_quotes`);
  const d = drow?.d;
  if (!d) return [];

  let sql =
    `SELECT DISTINCT
         sq.stock_code,
         sq.stock_name,
         sq.sector,
         sq.pe_ratio               -- 市盈率(PE)
       FROM stock_quotes sq
      ${hasPosition ? 'JOIN positions p ON p.stock_code = sq.stock_code AND p.position > 0' : ''}
      WHERE sq.record_date = ?`;
  const params = [d];

  if (sector) {
    sql += ` AND sq.sector = ?`;
    params.push(sector);
  }

  sql += ` ORDER BY sq.stock_name LIMIT ?`;
  params.push(maxPool);

  const [rows] = await pool.query(sql, params);

  return rows.map(r => ({
    code: String(r.stock_code).padStart(6, '0'),
    name: r.stock_name,
    sector_name: r.sector || '',
    pe: (r.pe_ratio != null && r.pe_ratio !== '')
      ? Number(r.pe_ratio)
      : null
  }));
}

async function getTableNameFor(code) {
  const [[row]] = await pool.query(
    `SELECT tabel_name FROM stock_quotes WHERE stock_code = ? LIMIT 1`,
    [code]
  );
  return row?.tabel_name || null;
}

async function load15mRows(table, code, limit = 400) {
  const [rows] = await pool.query(
    `
    SELECT update_time, current_price, previous_close, open_price,
           volume, high_price, low_price, change_percent
      FROM \`${table}\`
     WHERE stock_code = ?
     ORDER BY update_time DESC
     LIMIT ?`,
    [code, limit]
  );
  return rows.reverse(); // 时间正序
}

// —— 产出金线：SMA320 优先 + EMA 融合兜底 —— //
function calcMA320Full(closes) {
  const sma = SMAarr(closes, 320);
  return blendMA320(closes, sma, 320);
}
const lastFinite = (arr) => {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (Number.isFinite(arr[i])) return arr[i];
  }
  return null;
};

// ====== 热度排名 ====== //
router.get('/rank', async (req, res) => {
  try {
    const scope = req.query.scope || 'GLOBAL';
    const sector = req.query.sector || '';
    const hasPosition = req.query.hasPosition === 'true';
    const limit = Math.max(1, Math.min(50, parseInt(req.query.limit || '10', 10)));
    const offset = Math.max(0, parseInt(req.query.offset || '0', 10));
    const maxPool = Math.max(limit + offset, Math.min(300, parseInt(req.query.maxPool || '150', 10)));
    const preferAboveMA = !(req.query.preferAboveMA === '0' || req.query.preferAboveMA === 'false');

    // 统一：用回测页维护的“该 scope 默认因子”
    const defaultRule = await loadDefaultParamsByScope(scope, pool);

    const poolList = await getPool({ sector, hasPosition, maxPool });
    if (!poolList.length) return res.json({ total: 0, items: [] });

    const results = [];
    const missingTables = [];   // 记录不存在的表

    for (const it of poolList) {
      const code = String(it.code).padStart(6, '0');
      const table = await getTableNameFor(code);
      if (!table) continue;

      let rows;
      try {
        rows = await load15mRows(table, code, 400);
      } catch (err) {
        if (err && err.code === 'ER_NO_SUCH_TABLE') {
          console.warn(`[heat/rank] skip ${code}, table ${table} not exists`);
          missingTables.push({ code, table });
          continue;
        }
        throw err;
      }

      if (!rows || !rows.length) continue;

      const dates = rows.map(r => r.update_time);
      const closes = rows.map(r => +r.current_price);
      const highs = rows.map(r => +r.high_price);
      const lows = rows.map(r => +r.low_price);
      const cumVol = rows.map(r => +r.volume);
      const reals = diffCumVol(cumVol);

      const ma320 = calcMA320Full(closes);

      const last = rows.at(-1) || {};
      const price = +last.current_price || 0;
      let changePct = Number(last.change_percent);
      if (!Number.isFinite(changePct)) {
        const prev = +last.previous_close || 0;
        changePct = (prev > 0 && price > 0) ? ((price / prev - 1) * 100) : 0;
      }

      const maRef = lastFinite(ma320);
      const aboveMA = (Number.isFinite(maRef) && Number.isFinite(price)) ? (price >= maRef) : false;

      const { heat, volRatio, slopes } = calcHeat({ closes, vols: reals, lookbacks: [4, 8, 16] });

      // 中图热度序列（近30根）
      const heatSeries = [];
      const start = Math.max(20, closes.length - 30);
      for (let i = start; i < closes.length; i++) {
        const subCl = closes.slice(0, i + 1);
        const subVo = reals.slice(0, i + 1);
        const hs = calcHeat({ closes: subCl, vols: subVo, lookbacks: [4, 8, 16] }).heat;
        heatSeries.push(Number.isFinite(hs) ? +hs.toFixed(2) : 0);
      }

      // MACD + 回调扭头红角线形态识别
      const { dif, dea, hist } = calcMACD(closes);
      const macdTurnUp = detectMacdTurnUpPattern(closes, hist);

      // 策略信号（使用“默认因子”，让热度页与回测页一致）
      const signals = computeSignals(
        { dates, closes, highs, lows, ma320, reals },
        { ...defaultRule, returnLimit: 12, explain: false, analyzeLoss: false }
      );

      results.push({
        code: addPrefix(code),
        name: it.name,
        sector_name: it.sector_name || '',
        sector: it.sector_name || '',

        price: +price.toFixed(3),
        changePct: Number.isFinite(changePct) ? +changePct.toFixed(2) : 0,

        aboveMA,
        ma320Last: Number.isFinite(maRef) ? +maRef.toFixed(3) : null,

        heat: +(+heat).toFixed(3),
        volRatio: Number.isFinite(volRatio) ? +volRatio.toFixed(2) : null,
        slopes,

        pe: it.pe,             // 市盈率
        macdTurnUp,            // 回调+MACD扭头+红角形态标记

        mid: { dates: dates.slice(-heatSeries.length), heatSeries },
        right: { dates, closes, highs, lows, ma320 },

        signals
      });
    }

    // 排序：MA320优先 -> PE优先 -> MACD扭头红角优先 -> 热度
    results.sort((a, b) => {
      // 1）是否在 MA320 之上
      if (preferAboveMA) {
        const mo = Number(b.aboveMA) - Number(a.aboveMA);
        if (mo !== 0) return mo;
      }

      // 2）市盈率：PE>0 的票优先，且 PE 越小越靠前
      const aPe = a.pe;
      const bPe = b.pe;
      const aPos = Number.isFinite(aPe) && aPe > 0;
      const bPos = Number.isFinite(bPe) && bPe > 0;

      if (aPos !== bPos) {
        // 有正 PE 的优先
        return bPos - aPos;
      }
      if (aPos && bPos && aPe !== bPe) {
        // PE 越小越靠前
        return aPe - bPe;
      }

      // 3）MACD 回调扭头红角形态：有这种形态的优先
      const aFlag = Number(!!a.macdTurnUp);
      const bFlag = Number(!!b.macdTurnUp);
      if (aFlag !== bFlag) {
        return bFlag - aFlag; // true 在前
      }

      // 4）回到原来的热度排序逻辑
      return (b.heat - a.heat)
        || ((b.volRatio ?? 0) - (a.volRatio ?? 0))
        || ((b.slopes?.s1 ?? 0) - (a.slopes?.s1 ?? 0));
    });

    const total = results.length;
    const items = results.slice(offset, offset + limit);
    res.json({ total, items, missingTables });
  } catch (e) {
    console.error('[heat/rank] error:', e);
    res.status(500).json({
      total: 0,
      items: [],
      error: e.message || 'Server error',
      code: e.code || null,
      detail: e.sqlMessage || e.stack || String(e)
    });
  }
});

module.exports = router;