// server/lib/signals.js
// === 放在 signals.js 顶部（DEFAULT_PARAMS 定义附近）===


const { FACTOR_META } = require('./factorMeta');

// ========================= 默认参数 =========================
const DEFAULT_PARAMS = {
  // —— 核心风格 —— //
  instrumentType: 'AUTO',      // 'ETF' | 'STOCK' | 'AUTO'
  marketLimitUpPct: 10,
  marketLimitDnPct: -10,

  // —— 累计阈值口径（核心保留） —— //
  upThrPct: 2.0,
  dnThrPct: 1.0,
  cumulativeBiasMode: true,
  cumulativeBasis: 'bias',
  cumulativeCapPct: 10,
  confirmBars: 3,
  minBiasDeltaPct: 0.5,
  onePerCycle: true,
  returnLimit: 12,

  // —— 均线/斜率 —— //
  maPeriod: 320,
  useSlope: true,
  slopeLag: 5,

  // —— 时间过滤 —— //
  filterTime: false,

  // —— 量能与波动 —— //
  useVolume: true,
  volrMinUp: 1.0,
  volrMinDn: 0.8,
  useVolSpikeFilter: true,
  volSpikeThreshold: 3.0,
  useVolatilityFilter: true,
  volatilityThreshold: 0.5,

  // —— RSI —— //
  useRSI: true,
  rsiBuyThreshold: 50,
  rsiSellThreshold: 50,

  // —— 防守与趋势跟随 —— //
  useATR: true,
  atrMultiplierStop: 1.5,
  takeProfitPct: 0,
  maxHoldBars: 0,
  exitOnBiasBelowZero: false,
  protectiveExitIgnoreGate: true,
  rideWinnerMode: true,
  trailAtrMult: 2.5,
  trailLockProfitPct: 0,
  breakEvenAfterPct: 2.0,

  // —— 回踩买 —— //
  reboundBuy: true,
  reboundMaxConfirmBars: 2,
  reboundNearMaBias: 0.6,
  reboundMinBarPct: 1.2,
  reboundMinVolr: 1.05,

  // —— 交替限制 —— //
  enforceAlternation: true,
  startPos: 0,

  // —— 时间衰减 —— //
  timeDecayExitBars: 5,
  timeDecayFrac: 0.5,

  // —— 个股“量化陷阱”过滤 —— //
  stockGuard: {
    gapUpMaxPct: 3.0,
    longUpperShadowMaxPct: 2.0,
    maxConsecutiveUp: 3,
    nearLimitUpBandPct: 2.0,
    illiquidVolrMin: 0.6,
    overheatedVolrMax: 3.5
  },

  // —— 买入评分 —— //
  factorWeights: {
    trend: 0.30,
    momentum: 0.20,
    pullback: 0.20,
    quality: 0.15,
    liquidity: 0.10,
    crowdingPenalty: 0.15
  },
  minBuyScoreStock: 0.62,
  minBuyScoreETF: 0.40,

  // —— NEW: 趋势回归再上车 —— //
  allowTrendRejoin: true,         // NEW 开启
  trendRejoinLookback: 10,        // NEW 前一次离场后10根内允许再上车
  trendRejoinBiasMin: 0.2,        // NEW BIAS 至少>0.2%
  trendRejoinSlopeReq: true,      // NEW 斜率需向上

  // —— NEW: 高级分析开关 —— //
  advancedReport: true,
  targetPF: 2.0,                  // 目标盈亏比（Profit Factor）
  targetWinRate: 0.55,

  debug: true,
  analyzeLoss: true,

  // —— Explain —— //
  explain: false,
  explainBars: 60
};

// ========================= 基础工具函数 =========================
function SMAarr(arr, period) {
  const n = arr.length;
  const out = new Array(n).fill(null);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = Number(arr[i]);
    if (!Number.isFinite(v)) continue;
    sum += v;
    if (i >= period) {
      sum -= Number(arr[i - period]) || 0;
      out[i] = sum / period;
    } else if (i === period - 1) {
      out[i] = sum / period;
    }
  }
  return out;
}

function EMA(arr, period = 320) {
  const n = arr.length;
  const out = new Array(n).fill(null);
  if (!n) return out;
  const k = 2 / (period + 1);
  let prev = Number(arr[0]);
  out[0] = Number.isFinite(prev) ? prev : 0;
  for (let i = 1; i < n; i++) {
    const v = Number(arr[i]);
    prev = Number.isFinite(v) ? k * v + (1 - k) * prev : prev;
    out[i] = prev;
  }
  return out;
}

function diffCumVol(cum) {
  const n = cum.length;
  if (!n) return [];
  const out = new Array(n).fill(0);
  out[0] = Math.max(0, Number(cum[0]) || 0);
  for (let i = 1; i < n; i++) {
    const curr = Number(cum[i]) || 0;
    const prev = Number(cum[i - 1]) || 0;
    out[i] = Math.max(0, curr - prev);
  }
  return out;
}

function blendMA(closes, maLike, period = 320) {
  const ema = EMA(closes, period);
  if (!Array.isArray(maLike) || maLike.length !== closes.length) return ema;
  return closes.map((_, i) => {
    const m = Number(maLike[i]);
    return Number.isFinite(m) ? m : ema[i];
  });
}

function hhmmFromTs(ts) {
  return ts instanceof Date ? ts.toTimeString().slice(0, 5) : String(ts).slice(11, 16);
}
function timeOK(ts) {
  const restrictedTimes = ['09:30', '09:45', '14:30', '14:45'];
  return !restrictedTimes.includes(hhmmFromTs(ts));
}

function calcStdDev(closes, period) {
  const n = closes.length;
  const out = new Array(n).fill(null);
  const sma = SMAarr(closes, period);
  for (let i = period - 1; i < n; i++) {
    const slice = closes.slice(Math.max(0, i - period + 1), i + 1).map(Number);
    const mean = sma[i];
    if (!Number.isFinite(mean)) continue;
    const variance = slice.reduce((s, v) => Number.isFinite(v) ? s + (v - mean) ** 2 : s, 0) / slice.length;
    out[i] = Math.sqrt(variance);
  }
  return out;
}

function pctRank(series, lookback, i) {
  const from = Math.max(0, i - lookback + 1);
  const arr = series.slice(from, i + 1).map(Number).filter(Number.isFinite);
  if (arr.length < 2) return null;
  const v = arr[arr.length - 1];
  let cnt = 0;
  for (const x of arr) if (x <= v) cnt++;
  return cnt / arr.length; // 0..1
}

function priceChangePct(closes, i, jBack = 1) {
  if (i - jBack < 0) return null;
  const a = Number(closes[i - jBack]), b = Number(closes[i]);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0) return null;
  return (b / a - 1) * 100;
}

function candleUpperShadowPct(opens, highs, lows, closes, i) {
  const o = Number(opens?.[i]), h = Number(highs?.[i]), c = Number(closes?.[i]), l = Number(lows?.[i]);
  if (![o, h, c, l].every(Number.isFinite)) return null;
  const bodyHigh = Math.max(o, c);
  if (h <= bodyHigh || c <= 0) return 0;
  return ((h - bodyHigh) / c) * 100;
}

function guessInstrumentType(P, closes, stdDev, i) {
  if (P.instrumentType && P.instrumentType !== 'AUTO') return P.instrumentType;
  const v = Number(stdDev?.[i]);
  const m = Number(SMAarr(closes, 20)?.[i]);
  if (!Number.isFinite(v) || !Number.isFinite(m) || m <= 0) return 'STOCK';
  const vol = v / m;
  return vol < 0.012 ? 'ETF' : 'STOCK';
}

// ========================= 核心：计算信号 =========================
function computeSignals({
  dates, opens = [], closes, highs = [], lows = [],
  ma, ma320, reals = [], atr = [], rsi = []
}, params = {}) {
  const n = closes.length;
  if (
    !n || dates.length !== n ||
    (ma && ma.length !== n) ||
    (ma320 && ma320.length !== n) ||
    (reals.length && reals.length !== n) ||
    (atr.length && atr.length !== n) ||
    (rsi.length && rsi.length !== n)
  ) {
    return { points: [], lossAnalysis: {} };
  }

  const P = { ...DEFAULT_PARAMS, ...params };
  const maLike = ma ?? ma320;
  const base = blendMA(closes, maLike, P.maPeriod);

  // BIAS（%）
  const bias = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const p = Number(closes[i]);
    const m = Number(base[i]);
    if (Number.isFinite(p) && Number.isFinite(m) && m > 0) {
      bias[i] = (p / m - 1) * 100;
    }
  }

  // 量能比
  let volr = new Array(n).fill(1);
  if (P.useVolume && reals.length === n) {
    const vSma20 = SMAarr(reals, 20);
    for (let i = 0; i < n; i++) {
      const v = Number(reals[i]);
      const s = Number(vSma20[i]);
      volr[i] = (Number.isFinite(v) && Number.isFinite(s) && s > 0) ? (v / s) : 1;
    }
  }

  // 波动/均量
  const stdDev = (P.useATR || P.useVolatilityFilter) ? calcStdDev(closes, 20) : new Array(n).fill(null);
  const volMean = P.useVolSpikeFilter ? SMAarr(reals, 20) : new Array(n).fill(null);

  // 斜率方向
  const slopeDir = (i) => {
    if (!P.useSlope) return 0;
    const a = base[i];
    const b = base[Math.max(0, i - P.slopeLag)];
    return (Number.isFinite(a) && Number.isFinite(b)) ? (a > b ? 1 : (a < b ? -1 : 0)) : 0;
  };

  const passTime = P.filterTime ? timeOK : () => true;

  const rsiOK = (i, type) => {
    if (!P.useRSI || !Number.isFinite(Number(rsi[i]))) return true;
    const val = Number(rsi[i]);
    return type === 'buy' ? val > P.rsiBuyThreshold : val < P.rsiSellThreshold;
  };

  const priceVolConsistent = (i, type) => {
    if (!P.useVolume || i < 1) return true;
    const pc = (Number(closes[i]) / Number(closes[i - 1]) - 1) * 100;
    const vc = volr[i] >= 1.0 ? 1 : -1;
    return type === 'buy' ? (pc > 0 && vc > 0) : (pc < 0 && vc < 0);
  };

  const noVolSpike = (i) => {
    if (!P.useVolSpikeFilter || !Number.isFinite(Number(reals[i])) || !Number.isFinite(Number(volMean[i]))) return true;
    const v = Number(reals[i]), mean = Number(volMean[i]);
    return mean > 0 ? (v / mean < P.volSpikeThreshold) : true;
  };

  const notInChoppyMarket = (i) => {
    if (!P.useVolatilityFilter || !Number.isFinite(Number(stdDev[i])) || !Number.isFinite(Number(base[i]))) return true;
    const volatility = Number(stdDev[i]) / Number(base[i]);
    return volatility <= P.volatilityThreshold;
  };

  // —— 交易评分（针对个股） —— //
  const computeBuyFactorScore = (i, type) => {
    const W = P.factorWeights || {};
    const trend = (Number(closes[i]) > Number(base[i]) ? 0.6 : 0) + (slopeDir(i) > 0 ? 0.4 : 0);
    const momRank = pctRank(
      Array.from({ length: i + 1 }, (_, k) => priceChangePct(closes, k, 20) ?? 0),
      Math.min(60, i + 1),
      i
    ) ?? 0.5;
    const nearMa = Math.abs(Number(bias[i])) <= Math.max(0.4, P.reboundNearMaBias);
    const barUpPct = priceChangePct(closes, i, 1) ?? 0;
    const pullback = (nearMa ? 0.7 : 0.2) + (barUpPct > 0 ? 0.3 : 0);
    const q = (() => {
      const sd = Number(stdDev[i]), m = Number(base[i]);
      if (!Number.isFinite(sd) || !Number.isFinite(m) || m <= 0) return 0.5;
      const vol = sd / m;
      if (vol < 0.012) return 1.0;
      if (vol < 0.018) return 0.8;
      if (vol < 0.025) return 0.6;
      if (vol < 0.035) return 0.4;
      return 0.2;
    })();
    const liq = (() => {
      const v = Number(volr[i]);
      if (!Number.isFinite(v)) return 0.5;
      if (v < P.stockGuard.illiquidVolrMin) return 0.2;
      if (v > P.stockGuard.overheatedVolrMax) return 0.3;
      if (v < 1.0) return 0.5;
      if (v < 1.8) return 0.8;
      if (v < 2.5) return 0.7;
      return 0.6;
    })();
    let penalty = 0;
    const upShadow = candleUpperShadowPct(opens, highs, lows, closes, i) ?? 0;
    const gapUp = (() => {
      const y = Number(closes[i - 1]) || 0, o = Number(opens?.[i]) || 0;
      if (!(y > 0 && o > 0)) return 0;
      return (o / y - 1) * 100;
    })();
    const nearLimitUp = (() => {
      const y = Number(closes[i - 1]) || 0, h = Number(highs?.[i]) || 0;
      if (!(y > 0 && h > 0)) return false;
      const lim = P.marketLimitUpPct;
      const toLimit = lim - ((h / y - 1) * 100);
      return toLimit <= P.stockGuard.nearLimitUpBandPct;
    })();
    if (Number(volr[i]) > P.volSpikeThreshold) penalty += 0.4;
    if (upShadow > P.stockGuard.longUpperShadowMaxPct) penalty += 0.3;
    if (gapUp > P.stockGuard.gapUpMaxPct) penalty += 0.3;
    if (nearLimitUp) penalty += 0.3;
    let consUp = 0;
    for (let k = i; k >= 1 && consUp < 10; k--) {
      const d = priceChangePct(closes, k, 1);
      if (d != null && d > 0) consUp++; else break;
    }
    if (consUp >= P.stockGuard.maxConsecutiveUp) penalty += 0.2;

    const score =
      (W.trend ?? 0.30) * trend +
      (W.momentum ?? 0.20) * (momRank ?? 0.5) +
      (W.pullback ?? 0.20) * pullback +
      (W.quality ?? 0.15) * q +
      (W.liquidity ?? 0.10) * liq -
      (W.crowdingPenalty ?? 0.15) * penalty;

    return Math.max(0, Math.min(1, score));
  };

  // Explain
  const explain = P.explain ? [] : null;
  const wantSnap = (i, force = false) =>
    P.explain && (force || i >= n - Math.max(1, P.explainBars));

  let canBuy = false, canSell = false;
  let buyGate = -1, sellGate = -1;
  let lastBuyPrice = null, lastBuyIndex = -1;

  let peakPrice = null; // 入场后的最高价
  let lastSellIndex = -1, lastSellCategory = null; // NEW: 记录最近一次离场

  let inPos = !!P.startPos;
  let cumUpDelta = 0;
  let cumDnDelta = 0;

  const points = [];
  const trades = [];

  const snap = (i, decision, note) => {
    if (!wantSnap(i, decision === 'buy' || decision === 'sell')) return;
    const m1 = Number(base[i]), p1 = Number(closes[i]), b1 = Number(bias[i]);
    let addPct = 0;
    if (P.useATR && m1 > 0) {
      const ref = Number.isFinite(Number(atr[i])) ? Number(atr[i]) : (Number.isFinite(Number(stdDev[i])) ? Number(stdDev[i]) : null);
      if (Number.isFinite(ref)) addPct = (ref / m1) * 100;
    }
    explain.push({
      i, t: dates[i], decision, note,
      price: p1, ma: m1, bias: b1,
      volr: Number(volr[i]), slope: slopeDir(i),
      rsi: Number(rsi[i]), atr: Number(atr[i]), stdDev: Number(stdDev[i]),
      addPct, thrUp: P.upThrPct + addPct, thrDn: P.dnThrPct + addPct * 0.5,
      gates: { canBuy, canSell, buyGate, sellGate },
      filters: {
        rsiBuy: rsiOK(i, 'buy'),
        rsiSell: rsiOK(i, 'sell'),
        volOKup: (!P.useVolume) || (volr[i] >= P.volrMinUp),
        volOKdn: (!P.useVolume) || (volr[i] >= P.volrMinDn),
        slopeOKup: (!P.useSlope) || (slopeDir(i) > 0),
        slopeOKdn: (!P.useSlope) || (slopeDir(i) < 0),
        pvcBuy: priceVolConsistent(i, 'buy'),
        pvcSell: priceVolConsistent(i, 'sell'),
        time: passTime(dates[i]),
        noVolSpike: noVolSpike(i),
        notChoppy: notInChoppyMarket(i)
      },
      cumUpDelta, cumDnDelta, cumCap: (Number(P.cumulativeCapPct) > 0 ? Number(P.cumulativeCapPct) : null),
      inPos, peakPrice, lastSellIndex, lastSellCategory
    });
  };

  // ========================= 循环 =========================
  for (let i = 1; i < n; i++) {
    const b0 = bias[i - 1];
    const b1 = bias[i];
    const p1 = Number(closes[i]);
    const m1 = Number(base[i]);

    if (!Number.isFinite(b1) || !Number.isFinite(p1) || !Number.isFinite(m1)) continue;

    // 时间/环境过滤
    if (!passTime(dates[i])) { snap(i, 'hold', 'filtered_by_time'); continue; }
    if (!noVolSpike(i))      { snap(i, 'skip_volume_spike', 'volume_spike'); continue; }
    if (!notInChoppyMarket(i)){ snap(i, 'skip_choppy', 'choppy_market'); continue; }

    // 动态阈值（随 ATR/StdDev）
    let addPct = 0;
    if (P.useATR && m1 > 0) {
      const ref = Number.isFinite(Number(atr[i])) ? Number(atr[i])
                : (Number.isFinite(Number(stdDev[i])) ? Number(stdDev[i]) : null);
      if (Number.isFinite(ref)) addPct = (ref / m1) * 100;
    }
    const dynamicUpThr = P.upThrPct + addPct;
    const dynamicDnThr = P.dnThrPct + addPct * 0.5;

    // 零轴穿越 -> 门闸
    if (Number.isFinite(b0)) {
      if (b0 <= 0 && b1 > 0) {
        canBuy = true; canSell = false; buyGate = i; snap(i, 'gate_buy');
        cumUpDelta = 0;
      }
      if (b0 >= 0 && b1 < 0) {
        canSell = true; canBuy = false; sellGate = i; snap(i, 'gate_sell');
        cumDnDelta = 0;
      }
    }

    // —— 严格“累计口径” —— //
    if (P.cumulativeBasis === 'price' || !P.cumulativeBiasMode) {
      if (canBuy && Number.isFinite(closes[i]) && Number.isFinite(closes[i - 1]) && closes[i - 1] > 0) {
        const incPct = (closes[i] / closes[i - 1] - 1) * 100;
        if (incPct > 0) cumUpDelta += incPct;
      }
      if (canSell && Number.isFinite(closes[i]) && Number.isFinite(closes[i - 1]) && closes[i - 1] > 0) {
        const decPct = (closes[i - 1] / closes[i] - 1) * 100;
        if (decPct > 0) cumDnDelta += decPct;
      }
    } else {
      if (canBuy && Number.isFinite(b0) && Number.isFinite(b1)) {
        const inc = b1 - b0; if (inc > 0) cumUpDelta += inc;
      }
      if (canSell && Number.isFinite(b0) && Number.isFinite(b1)) {
        const dec = b0 - b1; if (dec > 0) cumDnDelta += dec;
      }
    }
    const _cap = Number(P.cumulativeCapPct);
    if (_cap > 0) { if (cumUpDelta > _cap) cumUpDelta = _cap; if (cumDnDelta > _cap) cumDnDelta = _cap; }

    // 量能 / 斜率 / 单根变化（过滤用）
    const biasUpOK = !Number.isFinite(b0) || (b1 - b0) >= P.minBiasDeltaPct;
    const biasDnOK = !Number.isFinite(b0) || (b0 - b1) >= P.minBiasDeltaPct;
    const volOKup   = !P.useVolume || volr[i] >= P.volrMinUp;
    const volOKdn   = !P.useVolume || volr[i] >= P.volrMinDn;
    const slopeOKup = !P.useSlope  || (slopeDir(i) > 0);
    const slopeOKdn = !P.useSlope  || (slopeDir(i) < 0);

    // ========= 持仓内保护：移动止盈/保本/止损 =========
    let trailStopPrice = null;
    let hardStopPrice = null;
    let stopLossTriggered = false;
    let takeProfitTriggered = false;

    if (inPos && lastBuyPrice != null) {
      peakPrice = (peakPrice == null) ? p1 : Math.max(peakPrice, p1);

      if (P.useATR && Number.isFinite(Number(atr[i]))) {
        hardStopPrice = lastBuyPrice - Number(atr[i]) * P.atrMultiplierStop;
      } else {
        hardStopPrice = lastBuyPrice * (1 - (Math.max(0, P.stopLossPct ?? 2.5) / 100));
      }

      const gainPct = (p1 / lastBuyPrice - 1) * 100;
      if (P.breakEvenAfterPct > 0 && gainPct >= P.breakEvenAfterPct) {
        hardStopPrice = Math.max(hardStopPrice, lastBuyPrice);
      }

      if (P.rideWinnerMode) {
        if (P.useATR && Number.isFinite(Number(atr[i]))) {
          trailStopPrice = peakPrice - Number(atr[i]) * P.trailAtrMult;
        } else if (Number.isFinite(Number(stdDev[i]))) {
          trailStopPrice = peakPrice - Number(stdDev[i]) * P.trailAtrMult;
        } else {
          trailStopPrice = peakPrice * (1 - Math.max(0, P.trailLockProfitPct) / 100);
        }
        if (hardStopPrice != null) trailStopPrice = Math.max(trailStopPrice, hardStopPrice);
      }

      const stopLine = P.rideWinnerMode ? (trailStopPrice ?? hardStopPrice) : hardStopPrice;
      if (stopLine != null && p1 <= stopLine) {
        stopLossTriggered = true;
      }

      if (P.takeProfitPct && P.takeProfitPct > 0) {
        const chgPct = (p1 / lastBuyPrice - 1) * 100;
        takeProfitTriggered = chgPct >= P.takeProfitPct;
      }
    }

    const holdTimeExceeded = (P.maxHoldBars > 0) && lastBuyIndex >= 0 && (i - lastBuyIndex) >= P.maxHoldBars;
    const reverseBreakout  = lastBuyPrice !== null && (i - lastBuyIndex) <= 2 && p1 < m1 && b1 < 0;

    // ========= NEW: 保护性离场一旦触发 -> 立即卖出（不受其它过滤限制） =========
    const protective = stopLossTriggered || takeProfitTriggered || holdTimeExceeded || reverseBreakout;
    if (!(P.enforceAlternation && !inPos)) {
      if (protective) {
        let category = 'Threshold';
        if (stopLossTriggered) category = (P.rideWinnerMode && peakPrice != null && p1 <= (peakPrice - 1e-9)) ? 'TrailStop' : 'StopLoss';
        else if (takeProfitTriggered) category = 'TakeProfit';
        else if (holdTimeExceeded) category = 'MaxHold';
        else if (reverseBreakout) category = 'ReverseBreakout';

        const reason =
          category === 'StopLoss' || category === 'TakeProfit' || category === 'TrailStop'
            ? `${category}=${((p1 / lastBuyPrice - 1) * 100).toFixed(2)}%`
            : (category === 'MaxHold'
                ? `MaxHoldBars=${i - lastBuyIndex}`
                : `${category}`);

        points.push({ i, t: dates[i], type: 'sell', y: p1, bias: b1, reason, category });
        if (P.analyzeLoss && lastBuyPrice !== null) {
          trades.push({
            category,
            buyIndex: lastBuyIndex,
            sellIndex: i,
            buyPrice: lastBuyPrice,
            sellPrice: p1,
            profit: ((p1 / lastBuyPrice - 1) * 100).toFixed(2)
          });
        }
        lastSellIndex = i; lastSellCategory = category; // NEW 记录最近离场
        lastBuyPrice = null; lastBuyIndex = -1; peakPrice = null; cumDnDelta = 0;
        if (P.enforceAlternation) inPos = false;
        if (P.onePerCycle) canSell = false;
        if (P.debug) console.log(`Sell(protect) @${i}: ${reason}`);
        snap(i, 'sell_protect', reason);
        continue; // 本bar保护性离场后不再继续其它逻辑
      }
    }

    // ========= 买入路径 =========
    const sinceBuyGate = i - buyGate;
    const barUpPct = i > 0 ? (Number(closes[i]) / Number(closes[i - 1]) - 1) * 100 : 0;
    const nearMa   = Math.abs(Number(bias[i]))   <= P.reboundNearMaBias
                  || Math.abs(Number(bias[i - 1])) <= P.reboundNearMaBias;

    const typeNow = guessInstrumentType(P, closes, stdDev, i);
    const factorScore = computeBuyFactorScore(i, typeNow);
    const passScore =
      typeNow === 'ETF'
        ? (factorScore >= (P.minBuyScoreETF ?? 0.40))
        : (factorScore >= (P.minBuyScoreStock ?? 0.62));

    // —— NEW: 趋势回归再上车（不等门闸） —— //
    const rejoinOK =
      P.allowTrendRejoin &&
      lastSellIndex >= 0 &&
      (i - lastSellIndex) <= P.trendRejoinLookback &&
      b1 > P.trendRejoinBiasMin &&
      p1 > m1 &&
      (!P.trendRejoinSlopeReq || slopeDir(i) > 0);

    const reboundOK =
      P.reboundBuy &&
      (canBuy || rejoinOK) &&                           // CHG: 允许再上车
      sinceBuyGate >= 1 && sinceBuyGate <= P.reboundMaxConfirmBars ||
      (rejoinOK && nearMa) &&
      Number(p1) > Number(m1) &&
      Number(b1) > 0 && b1 < dynamicUpThr &&
      nearMa &&
      barUpPct >= P.reboundMinBarPct &&
      volOKup && priceVolConsistent(i, 'buy') &&
      (!P.useSlope || slopeDir(i) >= 0) &&
      rsiOK(i, 'buy') &&
      passScore;

    if (!(P.enforceAlternation && inPos)) {
      if (reboundOK) {
        const reason = `rebound_buy${rejoinOK ? '(rejoin)' : ''}: +${barUpPct.toFixed(2)}%, nearMA, BIAS=${b1.toFixed(2)}, VolR=${volr[i].toFixed(2)}, score=${factorScore.toFixed(2)}${P.useRSI && Number.isFinite(Number(rsi[i])) ? `, RSI=${(+rsi[i]).toFixed(1)}` : ''}`;
        points.push({ i, t: dates[i], type: 'buy', y: p1, bias: b1, reason, category: rejoinOK ? 'Rejoin' : 'ReboundBuy' });
        lastBuyPrice = p1;
        lastBuyIndex = i;
        peakPrice = p1;
        if (P.enforceAlternation) inPos = true;
        if (P.onePerCycle) canBuy = false;
        cumUpDelta = 0;
        if (P.debug) console.log(`Buy(rebound${rejoinOK ? '/rejoin' : ''}) @${i}: ${reason}`);
        snap(i, 'buy_rebound', reason);
        continue;
      }

      const buyReached = P.cumulativeBiasMode ? (cumUpDelta >= dynamicUpThr) : (cumUpDelta >= dynamicUpThr);
      const gateOK = (canBuy && sinceBuyGate >= P.confirmBars) || rejoinOK; // CHG
      if (gateOK
          && buyReached
          && p1 > m1
          && volOKup && slopeOKup && biasUpOK
          && rsiOK(i, 'buy') && priceVolConsistent(i, 'buy')
          && passScore) {
        const reason = `CUM>=${dynamicUpThr.toFixed(2)} via ${P.cumulativeBiasMode ? 'BIAS' : 'PRICE'}; Price>${m1.toFixed(2)}, VolR=${volr[i].toFixed(2)}, SlopeUp, score=${factorScore.toFixed(2)}${rejoinOK ? ', Rejoin' : ''}`;
        points.push({ i, t: dates[i], type: 'buy', y: p1, bias: b1, reason, category: rejoinOK ? 'Rejoin' : 'Threshold' });
        lastBuyPrice = p1;
        lastBuyIndex = i;
        peakPrice = p1;
        if (P.enforceAlternation) inPos = true;
        if (P.onePerCycle) canBuy = false;
        cumUpDelta = 0;
        if (P.debug) console.log(`Buy @${i}: ${reason}`);
        snap(i, 'buy', reason);
        continue;
      }
    }

    // ========= 卖出路径（阈值路径） =========
    const sinceSellGate = i - sellGate;
    const earlyExit   = P.exitOnBiasBelowZero && b1 < 0 && p1 < m1;

    const sellReached = P.cumulativeBiasMode ? (cumDnDelta >= dynamicDnThr) : (cumDnDelta >= dynamicDnThr);

    const gateOK     = canSell && sinceSellGate >= P.confirmBars && (earlyExit || (sellReached && p1 < m1));

    if (!(P.enforceAlternation && !inPos)) {
      if (gateOK
          && volOKdn && slopeOKdn && biasDnOK
          && rsiOK(i, 'sell') && priceVolConsistent(i, 'sell')) {

        const category = earlyExit ? 'EarlyExit' : 'Threshold';
        const reason = earlyExit ? `EarlyExit` : `CUM>=${dynamicDnThr.toFixed(2)}; BIAS=${b1.toFixed(2)}`;

        points.push({ i, t: dates[i], type: 'sell', y: p1, bias: b1, reason, category });

        if (P.analyzeLoss && lastBuyPrice !== null) {
          trades.push({
            category,
            buyIndex: lastBuyIndex,
            sellIndex: i,
            buyPrice: lastBuyPrice,
            sellPrice: p1,
            profit: ((p1 / lastBuyPrice - 1) * 100).toFixed(2)
          });
        }

        lastSellIndex = i; lastSellCategory = category; // NEW
        lastBuyPrice = null;
        lastBuyIndex = -1;
        peakPrice = null;
        cumDnDelta = 0;
        if (P.enforceAlternation) inPos = false;
        if (P.onePerCycle) canSell = false;
        if (P.debug) console.log(`Sell @${i}: ${reason}`);
        snap(i, 'sell', reason);
        continue;
      }
    }

    snap(i, 'hold');
  }

  // ========================= 分析与建议（高级） =========================
  const lossAnalysis = P.analyzeLoss ? analyzeTrades(trades) : {};
  let adv = null;
  if (P.advancedReport) {
    adv = advancedAnalyze({ trades, highs, lows, closes, dates, base, bias, P });
  }

  const payload = {
    points: points.slice(-P.returnLimit),
    lossAnalysis,
    ...(adv ? { adv } : {})
  };
  if (P.explain) payload.explain = explain;
  return payload;
}

// ========================= 交易分析（基础） =========================
function analyzeTrades(trades) {
  if (!trades.length) return { summary: 'No trades to analyze' };

  const totalTrades = trades.length;
  const lossTrades = trades.filter(t => Number(t.profit) < 0);
  const winTrades  = trades.filter(t => Number(t.profit) >= 0);

  const lossRate = (lossTrades.length / totalTrades * 100).toFixed(2);
  const winRate  = (winTrades.length  / totalTrades * 100).toFixed(2);

  const avgLoss = lossTrades.length
    ? (lossTrades.reduce((s, t) => s + Number(t.profit), 0) / lossTrades.length).toFixed(2)
    : '0.00';
  const avgWin = winTrades.length
    ? (winTrades.reduce((s, t) => s + Number(t.profit), 0) / winTrades.length).toFixed(2)
    : '0.00';

  const byCat = {};
  for (const t of lossTrades) {
    const key = t.category || 'Threshold';
    byCat[key] = (byCat[key] || 0) + 1;
  }

  const suggestions = [];
  if ((byCat['ReverseBreakout'] || 0) > lossTrades.length * 0.3) suggestions.push('假突破频繁：提高 confirmBars 或上调 upThrPct。');
  if ((byCat['Threshold'] || 0) > lossTrades.length * 0.3)      suggestions.push('阈值离场较多：适当降低 dnThrPct 或改用 ATR 止损。');
  if ((byCat['StopLoss'] || 0) > lossTrades.length * 0.3)       suggestions.push('止损触发多：可适度增大 atrMultiplierStop 或收紧进场（提高 minBuyScore / volrMinUp）。');

  return {
    totalTrades,
    winTrades: winTrades.length,
    lossTrades: lossTrades.length,
    winRate: `${winRate}%`,
    lossRate: `${lossRate}%`,
    avgWin: `${avgWin}%`,
    avgLoss: `${avgLoss}%`,
    byCategory: byCat,
    suggestions,
  };
}

// ========================= 高级分析与建议（NEW） =========================
function advancedAnalyze({ trades, highs, lows, closes, dates, base, bias, P }) {
  if (!trades?.length) return { summary: 'No trades' };

  // 1) 胜率/盈亏比/期望
  const pfNum = trades.filter(t => +t.profit >= 0).reduce((s, t) => s + (+t.profit), 0);
  const pfDen = Math.abs(trades.filter(t => +t.profit < 0).reduce((s, t) => s + (+t.profit), 0));
  const profitFactor = pfDen === 0 ? Infinity : pfNum / pfDen;

  const wins = trades.filter(t => +t.profit >= 0);
  const losses = trades.filter(t => +t.profit < 0);
  const winRate = wins.length / trades.length;
  const avgWin = wins.length ? wins.reduce((s,t)=>s+(+t.profit),0)/wins.length : 0;
  const avgLoss = losses.length ? Math.abs(losses.reduce((s,t)=>s+(+t.profit),0)/losses.length) : 0; // 正数
  const expectancy = winRate*avgWin - (1-winRate)*avgLoss; // 单笔期望收益（%）

  // 2) MFE/MAE 与捕捉效率
  function mfeMae(t){
    const hi = Math.max(...highs.slice(t.buyIndex, t.sellIndex+1).map(Number).filter(Number.isFinite));
    const lo = Math.min(...lows.slice(t.buyIndex, t.sellIndex+1).map(Number).filter(Number.isFinite));
    const buy = +t.buyPrice;
    const mfe = buy>0 && Number.isFinite(hi) ? (hi/buy-1)*100 : 0;
    const mae = buy>0 && Number.isFinite(lo) ? (lo/buy-1)*100 : 0; // 负数
    return { mfe, mae };
  }
  const mfeList = trades.map(t => mfeMae(t).mfe).filter(Number.isFinite);
  const maeList = trades.map(t => mfeMae(t).mae).filter(Number.isFinite);
  const medMFE = percentile(mfeList, 0.5) ?? 0;
  const medMAE = percentile(maeList, 0.5) ?? 0;
  const captureEff = wins.length
      ? median(wins.map(t => {
          const { mfe } = mfeMae(t); const r = +t.profit / Math.max(1e-9, mfe);
          return Math.max(0, Math.min(1, r));
        }))
      : 0;

  // 3) 时长与“鞭打率”
  const holdBars = trades.map(t => t.sellIndex - t.buyIndex);
  const medHold = median(holdBars) ?? 0;
  const whipsawRate = losses.length
    ? losses.filter(t => (t.sellIndex - t.buyIndex) <= Math.min(P.confirmBars+2, 8)).length / losses.length
    : 0;

  // 4) 与一直持有对比（区间）——以首尾收盘价估算
  const buyHold = (Number(closes[closes.length-1]) / Number(closes[0]) - 1) * 100;
  const stratReturn = trades.reduce((s,t)=> s * (1 + (+t.profit)/100), 1) - 1; // 复利
  const stratPct = stratReturn * 100;
  const alphaPct = stratPct - buyHold;

  // 5) 错过再涨（离场后持续上行）
  const missLook = 15;
  const missCount = trades.filter(t => {
    const after = closes.slice(t.sellIndex, Math.min(closes.length, t.sellIndex+missLook));
    if (after.length < 3) return false;
    const ret = (Number(after[after.length-1]) / Number(after[0]) - 1) * 100;
    const aboveMA = Number(after[after.length-1]) > Number(base[Math.min(base.length-1, t.sellIndex+missLook-1)]);
    return ret > 5 && aboveMA; // 参考：离场后15根涨幅>5%且在MA上方
  }).length;
  const missRate = trades.length ? missCount / trades.length : 0;

  // 6) 建议（规则化启发）
  const rec = [];
  const paramDeltas = {};
  if (profitFactor < P.targetPF) {
    if (whipsawRate > 0.35) {
      rec.push('短持亏损偏多：提高 confirmBars 或上调 upThrPct 0.2~0.5，以抑制假突破。');
      paramDeltas.confirmBars = (P.confirmBars||3) + 1;
    }
    if (avgLoss >  Math.max(1.2*avgWin, 1.5)) {
      rec.push('亏损均值偏大：增大 atrMultiplierStop 0.3~0.5 或降低 trailAtrMult 0.3，收紧止损/移动止盈。');
      paramDeltas.atrMultiplierStop = (P.atrMultiplierStop||1.5) + 0.3;
      paramDeltas.trailAtrMult = Math.max(1.8, (P.trailAtrMult||2.5) - 0.3);
    }
  }
  if (captureEff < 0.45 && medMFE > 0) {
    rec.push('盈利捕捉效率偏低：适度降低 trailAtrMult 或启用分位回撤止盈（从峰值回撤≥50%·MFE 退出）。');
    paramDeltas.trailAtrMult = Math.max(1.8, (paramDeltas.trailAtrMult ?? P.trailAtrMult) - 0.2);
  }
  if (missRate > 0.25) {
    rec.push('离场后经常继续大涨：开启/强化“趋势回归再上车”并缩短回看窗口。');
    paramDeltas.allowTrendRejoin = true;
    paramDeltas.trendRejoinLookback = Math.max(6, Math.min(12, (P.trendRejoinLookback||10) - 2));
  }
  if (alphaPct < 0 && profitFactor >= 1.5) {
    rec.push('收益不及一直持有，多因空仓时间过长：略降低 upThrPct 0.2 或放宽 rsiBuyThreshold 2 点。');
    paramDeltas.upThrPct = Math.max(0.5, (P.upThrPct||2.0) - 0.2);
    paramDeltas.rsiBuyThreshold = Math.max(40, (P.rsiBuyThreshold||50) - 2);
  }
  // 目标门槛
  if (winRate < P.targetWinRate) {
    rec.push('提升胜率：提高 minBuyScore（个股），或提升 volrMinUp 至 1.1，过滤弱势反弹。');
    paramDeltas.minBuyScoreStock = Math.min(0.7, (P.minBuyScoreStock||0.62) + 0.03);
    paramDeltas.volrMinUp = Math.max(1.0, (P.volrMinUp||1.0) + 0.1);
  }

  return {
    metrics: {
      trades: trades.length,
      winRate: +(winRate*100).toFixed(2),
      avgWin: +avgWin.toFixed(2),
      avgLoss: +avgLoss.toFixed(2),
      profitFactor: +((pfDen===0?Infinity:profitFactor)).toFixed(2),
      expectancy: +expectancy.toFixed(2),
      medMFE: +medMFE.toFixed(2),
      medMAE: +medMAE.toFixed(2),
      captureEff: +captureEff.toFixed(2),
      medHoldBars: medHold,
      whipsawRate: +whipsawRate.toFixed(2),
      buyHoldPct: +buyHold.toFixed(2),
      stratPct: +stratPct.toFixed(2),
      alphaPct: +alphaPct.toFixed(2),
      missRate: +missRate.toFixed(2)
    },
    recommendation: rec,
    paramDeltas
  };
}

function median(arr){ if(!arr?.length) return null; const a=arr.slice().sort((x,y)=>x-y); const m=Math.floor(a.length/2); return a.length%2?a[m]:(a[m-1]+a[m])/2 }
function percentile(arr,p){ if(!arr?.length) return null; const a=arr.slice().sort((x,y)=>x-y); const idx = Math.min(a.length-1, Math.max(0, Math.floor(p*(a.length-1)))); return a[idx] }

// 兼容导出
function blendMA320(closes, maLike, period = 320) {
  return blendMA(closes, maLike, period);
}
// 合并：以 DEFAULT_PARAMS 为基，浅合并 rule
function mergeParams(base, patch){
  if (!patch) return { ...base };
  const out = { ...base, ...patch };
  if (base.factorWeights && patch.factorWeights){
    out.factorWeights = { ...base.factorWeights, ...patch.factorWeights };
  }
  if (base.stockGuard && patch.stockGuard){
    out.stockGuard = { ...base.stockGuard, ...patch.stockGuard };
  }
  return out;
}

/** 把 advancedAnalyze 产出的 paramDeltas → 人类可读的“逐因子建议” */
function buildPerFactorAdvice(paramDeltas = {}, P = {}) {
  const list = [];
  for (const [k, v] of Object.entries(paramDeltas)) {
    const meta = FACTOR_META[k];
    const label = meta?.label || k;
    const hint  = meta?.hint  || '';
    const old   = P?.[k];
    const rv    = (typeof v === 'number' && typeof old === 'number')
      ? `${old} → ${v}`
      : (v === true || v === false) ? `${old ? 'ON' : 'OFF'} → ${v ? 'ON' : 'OFF'}` : `${v}`;

    list.push({
      key: k,
      label,
      change: rv,
      reason: hint
    });
  }
  return list;
}

module.exports.FACTOR_META  = FACTOR_META;
module.exports.mergeParams  = mergeParams;

// signals.js 末尾，统一导出（务必包含 advancedAnalyze）
module.exports = {
  computeSignals,
  SMAarr,
  EMA,
  diffCumVol,
  blendMA,
  blendMA320,
  DEFAULT_PARAMS,
  FACTOR_META,
  mergeParams,
  advancedAnalyze,
  buildPerFactorAdvice,
};


