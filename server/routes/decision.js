// server/routes/decision.js
const express = require('express');
const router  = express.Router();
const pool    = require('../db');

// ===== 配置加载（防 require 抛错） =====
let emotionConfig;
try {
  emotionConfig = require('../config/emotion_winrate.json');
} catch (_) {
  emotionConfig = {
    pessimistic: [{ threshold: 0, win_rate: 0.5 }],
    neutral:     [{ threshold: 0, win_rate: 0.5 }],
    optimistic:  [{ threshold: 0, win_rate: 0.5 }],
  };
}

let scoreConfigRaw;
try {
  scoreConfigRaw = require('../config/score_config.json');
} catch (_) {
  scoreConfigRaw = {};
}

// —— 预处理情绪阈值（不改你的结构/算法）——
const sortedEmotionConfig = Object.entries(emotionConfig).reduce((acc, [key, list]) => {
  const arr = Array.isArray(list) ? list.slice().sort((a,b)=>a.threshold-b.threshold) : [];
  const valid = arr.length && arr.every(i=> typeof i.threshold==='number' && typeof i.win_rate==='number');
  acc[key] = valid ? arr : [{ threshold:0, win_rate:0.5 }];
  return acc;
}, {});

// —— 默认评分配置（保持你的默认值）——
const defaultScoreConfig = {
  changePercent: {
    thresholds: [
      { min: 15,  score: 90 },
      { min: 5,   score: 70 },
      { min: -5,  score: 50 },
      { min: -15, score: 30 },
    ],
    defaultScore: 10,
  },
  mainForce: {
    thresholds: [
      { minRatio: 1.5, score: 80 },
      { minRatio: 1.2, score: 70 },
      { minRatio: 1.0, score: 60 },
    ],
    zeroSellScore: 50,
    defaultScore: 40,
  },
  volumePrice: {
    thresholds: [
      { volumeRatio: 1.8, absChange: 0.5, score: 30 },
      { volumeRatio: 1.5, changeMin: 0,   score: 80 },
      { volumeRatio: 0.7, changeMin: 0,   score: 75, volumeLess: true },
      { volumeRatio: 1.5, changeMax: 0,   score: 50 },
      { volumeRatio: 0.7, changeMax: 0,   score: 40, volumeLess: true },
    ],
    defaultScore: 60,
  },
  weights: { changePercent: 0.4, mainForce: 0.3, volumePrice: 0.3 },
};

// —— 合并配置（不改变你的取值逻辑）——
const scoringConfig = {
  changePercent: {
    thresholds: scoreConfigRaw.changePercent?.thresholds || defaultScoreConfig.changePercent.thresholds,
    defaultScore: scoreConfigRaw.changePercent?.defaultScore ?? defaultScoreConfig.changePercent.defaultScore,
  },
  mainForce: {
    thresholds: scoreConfigRaw.mainForce?.thresholds  || defaultScoreConfig.mainForce.thresholds,
    zeroSellScore: scoreConfigRaw.mainForce?.zeroSellScore ?? defaultScoreConfig.mainForce.zeroSellScore,
    defaultScore: scoreConfigRaw.mainForce?.defaultScore  ?? defaultScoreConfig.mainForce.defaultScore,
  },
  volumePrice: {
    thresholds: scoreConfigRaw.volumePrice?.thresholds || defaultScoreConfig.volumePrice.thresholds,
    defaultScore: scoreConfigRaw.volumePrice?.defaultScore ?? defaultScoreConfig.volumePrice.defaultScore,
  },
  weights: scoreConfigRaw.weights || defaultScoreConfig.weights,
};

// ===== 工具函数（保持原有逻辑）=====
function normalizeCode(raw='') { return raw.trim().toLowerCase().replace(/^(sh|sz)/,''); }
async function fetchEmotionType(){
  try{
    const [[row]] = await pool.query(
      "SELECT setting_value FROM application_settings WHERE setting_name='emotion_type' LIMIT 1"
    );
    return row?.setting_value || 'neutral';
  }catch(e){
    console.error('[fetchEmotionType]', e.message);
    return 'neutral';
  }
}
function lookupWinRate(ths, value){
  if(!Array.isArray(ths) || !ths.length) return 0.5;
  let rate = ths[0].win_rate;
  for(const {threshold, win_rate} of ths){ if(value >= threshold) rate = win_rate; else break; }
  return rate;
}
function calculateChangePercentScore(pct, cfg){ for (const {min, score} of cfg.changePercent.thresholds){ if (pct > min) return score; } return cfg.changePercent.defaultScore; }
function calculateMainForceScore(buyVol, sellVol, cfg){ if (sellVol === 0) return cfg.mainForce.zeroSellScore; const ratio = buyVol / sellVol; for (const {minRatio, score} of cfg.mainForce.thresholds){ if (ratio > minRatio) return score; } return cfg.mainForce.defaultScore; }
function calculateVolumePriceScore(vol, avgVol, chg, cfg){
  if (avgVol === 0) return cfg.volumePrice.defaultScore;
  const ratio = vol / avgVol;
  const absChg = Math.abs(chg);
  for (const r of cfg.volumePrice.thresholds){
    const { volumeRatio, absChange, changeMin, changeMax, volumeLess, score } = r;
    if (absChange !== undefined && ratio > volumeRatio && absChg < absChange) return score;
    if (changeMin  !== undefined && ratio > volumeRatio && chg > changeMin)  return score;
    if (changeMax  !== undefined && ratio > volumeRatio && chg < changeMax)  return score;
    if (volumeLess && changeMin !== undefined && ratio < volumeRatio && chg > changeMin) return score;
    if (volumeLess && changeMax !== undefined && ratio < volumeRatio && chg < changeMax) return score;
  }
  return cfg.volumePrice.defaultScore;
}

// NEW: 凯利公式（不变）
function calcKelly(winRate, odds){
  if (odds <= 0 || !isFinite(odds) || !isFinite(winRate)) return 0;
  return (winRate * odds - (1 - winRate)) / odds;
}

// NEW: 盘口建议（不变）
function genTapeAdvice(d){
  if (!d) return '--';
  const { bid1_price: S, bid1_volume: T, ask1_price: V, ask1_volume: U,
          bid2_volume: X, ask2_volume: Y,
          bid3_volume: AB, ask3_volume: AC,
          bid4_volume: AF, ask4_volume: AG,
          bid5_volume: AJ, ask5_volume: AK } = d;
  const all = [S,T,U,V,X,Y,AB,AC,AF,AG,AJ,AK];
  if (all.some(v => v === undefined || v === null)) return '--';
  if (S === V && T >= 2 * U) return '买一强支撑，适当低吸';
  if (V === S && U >= 2 * T) return '卖一压盘，谨慎追涨';
  const buySum  = T + X + AB + AF + AJ;
  const sellSum = U + Y + AC + AG + AK;
  if (buySum  > 1.5 * sellSum) return '多档买单强，主力吸筹可能';
  if (sellSum > 1.5 * buySum)  return '多档卖单压制，注意诱多风险';
  if (Math.abs(S - V) < 0.01 && T < 200 && U < 200) return '盘口虚弱，回避';
  return '盘口均衡，观望';
}

// NEW: 信号质量（不变）
function classifySignal(kelly, winRate){
  if (!isFinite(kelly) || !isFinite(winRate)) return { level:'无', color:'gray', advice:'数据不足', suggest:'' };
  if (kelly <= 0 || winRate < 0.5) return { level:'差', color:'gray', advice:'信号不足，回避/不加仓', suggest:'0%' };
  if (kelly < 0.02) return { level:'弱', color:'#999',    advice:'轻仓试错',                 suggest:'≤2%' };
  if (kelly < 0.05) return { level:'中', color:'#2d8cf0', advice:'半凯利或更低',             suggest:'≈' + (kelly*50).toFixed(1) + '%' };
  if (kelly < 0.10) return { level:'较强', color:'#34c38f', advice:'0.5~1倍凯利，分批建仓',     suggest:'≈' + (kelly*100).toFixed(1) + '%' };
  return                { level:'强', color:'#ff8c00', advice:'接近满凯利，但注意分散与回撤', suggest:'≈' + (kelly*100).toFixed(1) + '%' };
}

// >>> NEW: 指标计算 & 文案（保持你的实现）
function calcBB(closes, period = 20, k = 2) {
  const up = [], mid = [], low = [];
  for (let i = 0; i < closes.length; i++) {
    if (i < period - 1) { up.push(null); mid.push(null); low.push(null); continue; }
    const slice = closes.slice(i - period + 1, i + 1);
    const m = slice.reduce((a,b)=>a+b,0) / period;
    const variance = slice.reduce((a,b)=>a + Math.pow(b - m, 2), 0) / period;
    const sd = Math.sqrt(variance);
    mid.push(m); up.push(m + k * sd); low.push(m - k * sd);
  }
  return { upper: up, middle: mid, lower: low };
}
function pctB(close, upper, lower) {
  if (!upper || !lower || upper === lower) return null;
  return (close - lower) / (upper - lower);
}
function bandWidth(upper, lower, middle) {
  if (!middle) return null;
  return (upper - lower) / middle;
}
function buildBBTip(pctBVal, bw, volumeRatio, rsi) {
  if (!isFinite(pctBVal) || !isFinite(bw)) return '';
  if (bw < 0.08) return '布林带明显收窄（SQUEEZE），警惕即将放量选择方向';
  if (pctBVal > 1 && volumeRatio > 1.5) return '放量突破上轨，趋势强化，注意追高风险或顺势加仓';
  if (pctBVal < 0 && volumeRatio > 1.5) return '放量跌破下轨，弱势释放，谨慎抄底';
  if (pctBVal < 0.1 && rsi != null && rsi < 30) return '靠近下轨且RSI超卖，均值回归机会';
  if (pctBVal > 0.9 && rsi != null && rsi > 70) return '靠近上轨且RSI超买，注意回调';
  return '布林带中性，结合其他指标判断';
}
// <<< NEW

// ===== 主流程（不改你的计算路径）=====
async function computeDecision(rawCode){
  const code = normalizeCode(rawCode);
  if (!/^\d{6}$/.test(code)) throw new Error('invalid code');

  const [[avgRow]] = await pool.query('SELECT get_avg_volume_20(?) AS avg_vol', [code]);
  const avgVol = Number(avgRow?.avg_vol) || 0;

  const [[q]] = await pool.query(
    `SELECT current_price AS cp, change_percent AS pct,
            upper_limit_price AS up, lower_limit_price AS lp,
            volume AS vol, change_amount AS chg,
            external_volume AS ext_vol, internal_volume AS int_vol,
            bid1_price, bid1_volume, bid2_price, bid2_volume, bid3_price, bid3_volume,
            bid4_price, bid4_volume, bid5_price, bid5_volume,
            ask1_price, ask1_volume, ask2_price, ask2_volume, ask3_price, ask3_volume,
            ask4_price, ask4_volume, ask5_price, ask5_volume
       FROM stock_quotes
      WHERE stock_code = ?
      ORDER BY record_date DESC, id DESC
      LIMIT 1`,
    [code]
  );
  if (!q) throw new Error(`No data for ${rawCode}`);

  const cp     = +q.cp   || 0;
  const pct    = +q.pct  || 0;
  const up     = +q.up   || 0;
  const lp     = +q.lp   || 0;
  const vol    = +q.vol  || 0;
  const chg    = +q.chg  || 0;
  const extVol = +q.ext_vol|| 0;
  const intVol = +q.int_vol|| 0;

  if (cp === lp || lp === 0) throw new Error('Invalid price data');

  const sc1 = calculateChangePercentScore(pct, scoringConfig);
  const sc2 = calculateMainForceScore(extVol, intVol, scoringConfig);
  const sc3 = calculateVolumePriceScore(vol, avgVol, chg, scoringConfig);
  const totalScore = Math.round(
    sc1 * scoringConfig.weights.changePercent +
    sc2 * scoringConfig.weights.mainForce +
    sc3 * scoringConfig.weights.volumePrice
  );

  const odds    = (up - cp) / (cp - lp); // 保持你的定义
  const metric  = totalScore * 0.7 + odds * 100 * 0.3;

  const emotion = await fetchEmotionType();
  const ths     = sortedEmotionConfig[emotion] || sortedEmotionConfig.neutral;
  const winRate = lookupWinRate(ths, metric);
  const kelly   = calcKelly(winRate, odds);
  const advice  = genTapeAdvice(q);
  const quality = classifySignal(kelly, winRate);

  // >>> 保持你的布林带/RSI/%B/BW 计算逻辑
  let bollinger = null;
  let bbTipText = '';
  try{
    const [hist] = await pool.query(`
      SELECT DATE_FORMAT(record_date,'%Y-%m-%d') AS d, current_price AS c, volume AS v
        FROM stock_quotes
       WHERE stock_code = ?
       ORDER BY record_date ASC
       LIMIT 120
    `,[code]);

    if (hist.length >= 20){
      const closes = hist.map(r=>+r.c);
      const vols   = hist.map(r=>+r.v);
      const { upper, middle, lower } = calcBB(closes, 20, 2);
      const rsi = calcRSI(closes, 14);
      const idx = closes.length - 1;
      const PB  = pctB(closes[idx], upper[idx], lower[idx]);
      const BW  = bandWidth(upper[idx], lower[idx], middle[idx]);
      const avgVolHist = vols.slice(-20).reduce((a,b)=>a+b,0) / Math.max(1, Math.min(20, vols.length));
      const volumeRatio = avgVolHist ? vols[idx] / avgVolHist : 1;
      bbTipText = buildBBTip(PB, BW, volumeRatio, rsi);

      bollinger = {
        upper: upper[idx],
        middle: middle[idx],
        lower: lower[idx],
        pctB: PB,
        bandWidth: BW,
        rsi
      };
    }
  }catch(err){
    console.error('[decision] bollinger calc error:', err.message);
  }
  // <<<

  return {
    winRate,
    odds,
    kelly,
    kelly_full: kelly,
    kelly_half: kelly/2,
    kelly_full_pct: +(kelly*100).toFixed(2),
    kelly_half_pct: +(kelly*50).toFixed(2),
    totalScore,
    advice,
    signalQuality: quality,
    scores: { changePercent: sc1, mainForce: sc2, volumePrice: sc3 },

    // 附带布林带与文案
    bollinger,
    bbTip: bbTipText
  };
}

// ===== 路由 =====
router.get('/:code', async (req,res)=>{
  try{
    const param = String(req.params.code || '').trim();
    // 允许 sh/sz 前缀；主体必须 6 位数字（只做入参校验，不改你的业务）
    if (!/^(sh|sz)?\d{6}$/i.test(param)) {
      return res.status(400).json({ success:false, error:'invalid code' });
    }

    const data = await computeDecision(param);
    return res.json({ success:true, data });
  }catch(e){
    console.error('[decision]', e.message);
    return res.status(400).json({ success:false, error:e.message });
  }
});

module.exports = router;
