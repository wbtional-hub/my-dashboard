// server/routes/positionCockpit.js
const express = require('express');
const router  = express.Router();
const pool    = require('../db');

function normalizeCode(code=''){
  return String(code).trim().toLowerCase().replace(/^(sh|sz)/,'');
}
function addPrefix(code=''){
  const c = normalizeCode(code);
  if (!/^\d{6}$/.test(c)) return code;
  return c.startsWith('6') ? `sh${c}` : `sz${c}`;
}
function num(v, d=0){
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

/**
 * GET /api/positionCockpit/summary
 * 返回：全局汇总 + 板块占比 + 个股占比（含盈亏）
 *
 * 依赖：
 * - positions(stock_code, stock_name, position, cost_price)
 * - stock_quotes(record_date, stock_code, sector, close/close_price/price ...)
 */
router.get('/summary', async (req, res) => {
  try{
    // 1) 最新交易日
    const [[{ latestDate } = {}]] = await pool.query(
      `SELECT MAX(record_date) AS latestDate FROM stock_quotes`
    );
    if(!latestDate){
      return res.json({
        success: true,
        latestDate: null,
        summary: { totalMarket: 0, totalCost: 0, totalPnl: 0, pnlPct: 0 },
        bySector: [],
        byStock: []
      });
    }

    // 2) 这里的 close 字段名可能不同：close / close_price / price
    //    先用 close，不行你再把它换成你表里的真实字段名即可。
    const PRICE_COL = 'close'; // ✅ 如不对，改成 close_price / price / last 等

    // 3) 拉取“持仓>0”的股票 + 最新价 + 板块
    const [rows] = await pool.query(
      `
      SELECT
        p.stock_code,
        p.stock_name,
        p.position,
        p.cost_price,
        q.sector,
        q.${PRICE_COL} AS last_price
      FROM positions p
      LEFT JOIN stock_quotes q
        ON q.record_date = ?
       AND q.stock_code = p.stock_code
      WHERE p.position > 0
      `,
      [latestDate]
    );

    const stocks = (rows||[]).map(r=>{
      const raw = normalizeCode(r.stock_code);
      const qty = num(r.position, 0);
      const cost = num(r.cost_price, 0);
      const last = num(r.last_price, 0);
      const mv = qty * last;
      const cv = qty * cost;
      const pnl = mv - cv;
      const sector = (r.sector && String(r.sector).trim()) ? String(r.sector).trim() : '未分类';

      return {
        stock_code: addPrefix(raw),
        stock_code_raw: raw,
        stock_name: r.stock_name || addPrefix(raw),
        sector,
        qty,
        costPrice: cost,
        lastPrice: last,
        marketValue: mv,
        costValue: cv,
        pnl,
        pnlPct: cv > 0 ? pnl / cv : 0
      };
    }).filter(x => x.qty > 0);

    // 4) 全局汇总
    const totalMarket = stocks.reduce((s,x)=>s + x.marketValue, 0);
    const totalCost   = stocks.reduce((s,x)=>s + x.costValue, 0);
    const totalPnl    = totalMarket - totalCost;
    const pnlPct      = totalCost > 0 ? totalPnl / totalCost : 0;

    // 5) 板块汇总
    const sectorMap = new Map();
    for(const x of stocks){
      const k = x.sector || '未分类';
      if(!sectorMap.has(k)){
        sectorMap.set(k, { sector:k, marketValue:0, costValue:0, pnl:0, count:0 });
      }
      const t = sectorMap.get(k);
      t.marketValue += x.marketValue;
      t.costValue   += x.costValue;
      t.pnl         += x.pnl;
      t.count       += 1;
    }
    let bySector = Array.from(sectorMap.values()).map(t=>({
      ...t,
      pnlPct: t.costValue > 0 ? t.pnl / t.costValue : 0,
      share: totalMarket > 0 ? t.marketValue / totalMarket : 0
    })).sort((a,b)=>b.marketValue - a.marketValue);

    // 6) 个股占比（按市值排序）
    let byStock = stocks
      .slice()
      .sort((a,b)=>b.marketValue - a.marketValue)
      .map(x=>({
        stock_code: x.stock_code,
        stock_name: x.stock_name,
        sector: x.sector,
        marketValue: x.marketValue,
        costValue: x.costValue, 
        pnl: x.pnl,
        pnlPct: x.pnlPct,
        share: totalMarket > 0 ? x.marketValue / totalMarket : 0
      }));

    // 7) TopN + 其它（防止卡片太多、图太乱）
    const topSectorN = 8;
    const topStockN  = 12;

    function topNWithOther(arr, n, nameKey){
      if(arr.length <= n) return arr;
      const head = arr.slice(0,n);
      const tail = arr.slice(n);
      const other = tail.reduce((o,x)=>{
        o.marketValue += x.marketValue;
        o.pnl += x.pnl;
        o.costValue += (x.costValue ?? 0);
        o.count += (x.count ?? 1);
        return o;
      }, { [nameKey]:'其他', marketValue:0, pnl:0, costValue:0, count:0 });

      if(nameKey === 'sector'){
        other.pnlPct = other.costValue > 0 ? other.pnl / other.costValue : 0;
        other.share  = totalMarket > 0 ? other.marketValue / totalMarket : 0;
        return head.concat([other]);
      }else{
        // stock
        return head.concat([{
          stock_code: 'other',
          stock_name: '其他',
          sector: '',
          marketValue: other.marketValue,
          costValue: other.costValue,
          pnl: other.pnl,
          pnlPct: other.costValue > 0 ? other.pnl / other.costValue : 0,
          share: totalMarket > 0 ? other.marketValue / totalMarket : 0
        }]);
      }
    }

    bySector = topNWithOther(bySector, topSectorN, 'sector');
    byStock  = topNWithOther(byStock,  topStockN,  'stock_name');

    return res.json({
      success: true,
      latestDate,
      summary: {
        totalMarket,
        totalCost,
        totalPnl,
        pnlPct,
        stockCount: stocks.length
      },
      bySector,
      byStock
    });
  }catch(e){
    console.error('[positionCockpit/summary] error:', e);
    return res.status(500).json({ success:false, error:'server error' });
  }
});

module.exports = router;
