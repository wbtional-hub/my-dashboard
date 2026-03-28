// src/utils/strategies.js
// 轻量前端策略器：并发拉取历史 -> 计算指标 -> 打分排序（不依赖 EMA）

const CONCURRENCY = 6;       // 并发上限，避免把接口打爆
const UNIVERSE_CAP = 300;    // 候选集合过大时的上限（可调）

/** 公共工具 **/
const avg = (arr) => arr.reduce((a,b)=>a+b,0) / (arr.length || 1);
const isIn = (v, [lo, hi]) => Number.isFinite(v) && v >= lo && v <= hi;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function ma(arr, n){
  const out = new Array(arr.length).fill(null);
  let sum = 0;
  for (let i=0;i<arr.length;i++){
    sum += arr[i];
    if (i >= n) sum -= arr[i-n];
    if (i >= n-1) out[i] = sum / n;
  }
  return out;
}
function rsi(closes, n = 14) {
  if (closes.length <= n) return null;
  let gain=0, loss=0;
  for (let i=1;i<=n;i++){
    const ch = closes[i]-closes[i-1];
    if (ch>=0) gain += ch; else loss -= ch;
  }
  let avgG = gain/n, avgL = loss/n;
  let res  = avgL===0 ? 100 : 100 - 100/(1+avgG/avgL);
  for (let i=n+1;i<closes.length;i++){
    const ch = closes[i]-closes[i-1];
    const g = ch>0?ch:0, l = ch<0?-ch:0;
    avgG = (avgG*(n-1)+g)/n;
    avgL = (avgL*(n-1)+l)/n;
    res  = avgL===0 ? 100 : 100 - 100/(1+avgG/avgL);
  }
  return res;
}
function atr(highs,lows,closes,n=14){
  const tr = highs.map((h,i)=>{
    const l = lows[i];
    const pc = i>0 ? closes[i-1] : closes[i];
    return Math.max(h-l, Math.abs(h-pc), Math.abs(l-pc));
  });
  const out = new Array(tr.length).fill(null);
  if (tr.length < n) return out;
  let sum=0;
  for (let i=0;i<n;i++) sum += tr[i];
  out[n-1] = sum/n;
  for (let i=n;i<tr.length;i++){
    out[i] = (out[i-1]*(n-1)+tr[i])/n;
  }
  return out;
}
function boll(closes, n=60, k=2){
  const up=[], mid=[], low=[];
  for (let i=0;i<closes.length;i++){
    if (i < n-1){ up.push(null); mid.push(null); low.push(null); continue; }
    const s = closes.slice(i-n+1, i+1);
    const m = avg(s);
    const sd = Math.sqrt(s.reduce((t,v)=>t + (v-m)*(v-m),0)/n);
    up.push(m + k*sd); mid.push(m); low.push(m - k*sd);
  }
  return { upper:up, middle:mid, lower:low };
}
function isETF(code=''){
  const c = String(code).replace(/^(sh|sz)/i,'');
  return /^(5|51|56|15|16|18|159)/.test(c);
}

/** 批量抓历史（带并发） **/
async function batchHistory(axios, universe, limit=60){
  const list = universe.slice(0, UNIVERSE_CAP); // 大集合时截断，避免过慢
  const out  = [];
  const q = list.slice();
  const workers = Array.from({length: CONCURRENCY}, ()=>worker());
  await Promise.all(workers);
  return out;

  async function worker(){
    while(q.length){
      const s = q.shift();
      try{
        const { data: rows } = await axios.get(`/api/stocks/${s.stock_code}/history`, { params:{ limit } });
        if (!Array.isArray(rows) || rows.length < 20) continue;
        out.push({ meta: s, rows });
      }catch(e){ /* 单票失败忽略 */ }
    }
  }
}

/** 策略注册表 **/
export const STRATEGIES = [
  {
    id: 'ma_trend',
    name: 'MA趋势 (20>60)',
    note: '顺势精选：close>MA20>MA60，BIAS20 控制在合理区间，流动性达标',
    params: { minAvgVol20: 1_000_000, biasBand:[-5, 8] },
    async run({ axios, universe }){
      const packs = await batchHistory(axios, universe, 60);
      const rows = [];
      for (const { meta, rows: rs } of packs){
        const closes = rs.map(r=>+r.current_price);
        const highs  = rs.map(r=>+r.high_price);
        const lows   = rs.map(r=>+r.low_price);
        const vols   = rs.map(r=>+r.volume);
        const ma20 = ma(closes,20), ma60 = ma(closes,60);
        const last = closes.at(-1), m20=ma20.at(-1), m60=ma60.at(-1);
        const bias20 = m20 ? (last-m20)/m20*100 : null;
        const avgVol20 = avg(vols.slice(-20));

        let score = 0;
        if (avgVol20 >= this.params.minAvgVol20) score++;
        if (last>m20 && m20>m60) score++;
        if (isIn(bias20, this.params.biasBand)) score++;

        if (score >= 2){
          rows.push({
            stock_code: meta.stock_code,
            stock_name: meta.stock_name,
            score,
            avgVol20,
            bias20: Number.isFinite(bias20)? +bias20.toFixed(2):null
          });
        }
      }
      rows.sort((a,b)=> b.score - a.score || (b.avgVol20||0)-(a.avgVol20||0));
      return rows;
    }
  },
  {
    id: 'bb_squeeze_break',
    name: '布林收缩→突破',
    note: '带宽收窄后准备选择方向，优先量能配合的向上突破',
    params: { widthMax: 0.08, pctBNearHigh: 0.8 },
    async run({ axios, universe }){
      const packs = await batchHistory(axios, universe, 60);
      const out=[];
      for (const { meta, rows: rs } of packs){
        const closes = rs.map(r=>+r.current_price);
        const highs  = rs.map(r=>+r.high_price);
        const lows   = rs.map(r=>+r.low_price);
        const { upper, middle, lower } = boll(closes,60,2);
        const i = closes.length-1;
        if (!upper[i] || !lower[i] || !middle[i]) continue;
        const bw = (upper[i]-lower[i]) / middle[i]; // 带宽
        const pctB = (closes[i]-lower[i]) / (upper[i]-lower[i]);
        const h5 = Math.max(...highs.slice(-5));
        const nearHigh = h5 ? closes[i]/h5 : 0;
        let score = 0;
        if (bw <= this.params.widthMax) score++;
        if (pctB >= this.params.pctBNearHigh) score++;
        if (nearHigh >= 0.98) score++;
        if (score >= 2) out.push({ ...meta, score, bw:+(bw*100).toFixed(2), pctB:+pctB.toFixed(2) });
      }
      out.sort((a,b)=> b.score-a.score || b.pctB-a.pctB);
      return out;
    }
  },
  {
    id: 'rsi_revert',
    name: 'RSI均值回归(超卖)',
    note: 'RSI(14) 低于阈值且靠近下轨，博短反弹',
    params: { rsiMax: 35, pctBMax: 0.2 },
    async run({ axios, universe }){
      const packs = await batchHistory(axios, universe, 60);
      const out=[];
      for (const { meta, rows: rs } of packs){
        const closes = rs.map(r=>+r.current_price);
        const { upper, lower } = boll(closes,60,2);
        const i = closes.length-1;
        if (!upper[i] || !lower[i]) continue;
        const r = rsi(closes,14);
        const pctB = (closes[i]-lower[i])/(upper[i]-lower[i]);
        let score=0;
        if (Number.isFinite(r) && r <= this.params.rsiMax) score++;
        if (pctB <= this.params.pctBMax) score++;
        if (score>=2) out.push({ ...meta, score, rsi:+r.toFixed(1), pctB:+pctB.toFixed(2) });
      }
      out.sort((a,b)=> b.score-a.score || a.rsi-b.rsi);
      return out;
    }
  },
  {
    id: 'atr_moderate',
    name: '波动适中(ATR%)',
    note: 'ATR(14)%处于可操作区间，过滤噪声或过度波动',
    params: { range: [0.8, 3.5] },
    async run({ axios, universe }){
      const packs = await batchHistory(axios, universe, 60);
      const out=[];
      for (const { meta, rows: rs } of packs){
        const closes = rs.map(r=>+r.current_price);
        const highs  = rs.map(r=>+r.high_price);
        const lows   = rs.map(r=>+r.low_price);
        const atrArr = atr(highs,lows,closes,14);
        const last = closes.at(-1);
        const at = atrArr.at(-1);
        const atrPct = Number.isFinite(at)&&last? at/last*100 : null;
        if (!Number.isFinite(atrPct)) continue;
        if (isIn(atrPct, this.params.range)){
          out.push({ ...meta, score:2, atrPct:+atrPct.toFixed(2) });
        }
      }
      out.sort((a,b)=> (a.atrPct - b.atrPct)); // 越接近中位越靠前
      return out;
    }
  },
  {
    id: 'ma320_etf',
    name: 'MA320稳健(ETF)',
    note: '仅筛 ETF：close>MA320 且 BIAS320 不过热',
    params: { biasBand: [0, 6] },
    async run({ axios, universe }){
      const etf = universe.filter(s=>isETF(s.stock_code));
      const packs = await batchHistory(axios, etf, 60);
      const out=[];
      for (const { meta, rows: rs } of packs){
        const closes = rs.map(r=>+r.current_price);
        const ma320 = ma(closes, 320);
        const last = closes.at(-1), m = ma320.at(-1);
        if (!Number.isFinite(last) || !Number.isFinite(m)) continue;
        const bias = (last - m)/m*100;
        let score = 0;
        if (last > m) score++;
        if (isIn(bias, this.params.biasBand)) score++;
        if (score>=2) out.push({ ...meta, score, bias:+bias.toFixed(2) });
      }
      out.sort((a,b)=> Math.abs(a.bias) - Math.abs(b.bias));
      return out;
    }
  }
];

/** 运行指定策略 */
export async function runStrategy({ axios, strategyId, universe, params }){
  const s = STRATEGIES.find(x=>x.id===strategyId);
  if (!s) throw new Error('未知策略:'+strategyId);
  const saved = s.params;
  try{
    if (params && typeof params==='object') s.params = { ...s.params, ...params };
    return await s.run({ axios, universe });
  } finally {
    s.params = saved; // 还原默认参数
  }
}
