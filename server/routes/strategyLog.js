// server/routes/strategyLog.js
const express = require('express')
const fs = require('fs')
const path = require('path')

const router = express.Router()

// 内存快照：用于“下一次刷新”验证“上一次建议”是否方向正确
const lastSnapshot = new Map()
// ✅ 验证阈值：过滤横盘噪声（默认 0.2%）
// BUY：涨幅 >= +0.2% 才算 ✅
// SELL：跌幅 <= -0.2% 才算 ✅
// 介于中间 -> 不计入对错（ok=null）
const VERIFY_MOVE_PCT = 0.002

// ✅ 两次刷新间隔太久（比如隔夜/隔天）就不做验证，避免统计失真
const VERIFY_MAX_GAP_MS = 6 * 60 * 60 * 1000  // 6小时

function dayKey(ts){
  const d = ts ? new Date(ts) : new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth()+1).padStart(2,'0')
  const dd = String(d.getDate()).padStart(2,'0')
  return `${y}-${m}-${dd}`
}
function timeKey(ts){
  const d = ts ? new Date(ts) : new Date()
  const hh = String(d.getHours()).padStart(2,'0')
  const mm = String(d.getMinutes()).padStart(2,'0')
  const ss = String(d.getSeconds()).padStart(2,'0')
  return `${hh}:${mm}:${ss}`
}

// 从 actionTitle/actionReason 粗分信号（先做方向闭环）
function classifySignal(r){
  const t = String(r?.actionTitle || '')
  const reason = String(r?.actionReason || '')
  const s = (t + ' ' + reason)

  if(/STOP|保命|强制|退出|清仓|减仓|破位|跌破/.test(s)) return 'SELL'
  if(/买|加仓|回补|低吸|上车/.test(s)) return 'BUY'
  if(/持有|继续拿|HOLD/.test(s)) return 'HOLD'
  return 'WATCH'
}

// 方向正确性：
// 上次 SELL -> 这次价格下跌/不涨算对（<=0）
// 上次 BUY  -> 这次价格上涨/不跌算对（>=0）
function validateDirection(prev, nowPrice){
  if(!prev || !Number.isFinite(Number(nowPrice)) || !Number.isFinite(Number(prev.price))) return null

  // ✅ 太久不验证（隔夜/隔天会导致统计失真）
  const gap = Date.now() - Number(prev.at || 0)
  if(Number.isFinite(gap) && gap > VERIFY_MAX_GAP_MS) return null

  const deltaPct = (Number(nowPrice) - Number(prev.price)) / Number(prev.price)
  const sig = prev.signal

  let ok = null

  // ✅ 过滤横盘噪声：小于阈值不判对错
  if(Math.abs(deltaPct) < VERIFY_MOVE_PCT) {
    ok = null
  } else {
    if(sig === 'SELL') ok = (deltaPct <= -VERIFY_MOVE_PCT)
    if(sig === 'BUY')  ok = (deltaPct >=  VERIFY_MOVE_PCT)
  }

  return { deltaPct, ok }
}


router.post('/strategy/log', async (req, res) => {
  try{
    const { ts, summary, holdings, meta } = req.body || {}
    const list = Array.isArray(holdings) ? holdings : []

    const day = dayKey(ts)
    const time = timeKey(ts)
    const logDir = path.join(process.cwd(), 'logs', 'strategy')
    await fs.promises.mkdir(logDir, { recursive: true })
    const fp = path.join(logDir, `${day}.txt`)

    const lines = []
    lines.push(`\n================ ${day} ${time} ================`)
    if(meta?.version) lines.push(`version: ${meta.version}`)
    if(summary){
      lines.push(`account: equity=${summary.accountEquity ?? ''} cash=${summary.accountCash ?? ''} dd=${summary.accountDdPct ?? ''}`)
      lines.push(`market: risk=${summary.marketRisk ?? ''} regime=${summary.regime ?? ''}`)
    }

    // 统计验证
    let vTotal = 0, vOk = 0

    for(const r of list){
      const code = r.stock_code || r.code || ''
      const name = r.stock_name || r.name || ''
      const px = Number(r.currentPrice)
      const pnl = Number(r.pnlPct)

      const signal = classifySignal(r)

      // 验证：用上一笔快照
      const prev = lastSnapshot.get(code)
      const v = validateDirection(prev, px)
      if(v && (prev.signal === 'SELL' || prev.signal === 'BUY') && v.ok !== null){
  vTotal += 1
  if(v.ok) vOk += 1
}


      const vText = v
        ? ` | verify(prev:${prev?.signal}@${prev?.price}) -> Δ=${(v.deltaPct*100).toFixed(2)}% ${v.ok===null?'':(v.ok?'✅':'❌')}`
        : ''

      lines.push(
        `- ${name} ${code} | px=${Number.isFinite(px)?px.toFixed(2):'--'} | pnl=${Number.isFinite(pnl)?(pnl*100).toFixed(2)+'%':'--'} | group=${r.actionGroup||''} | ${r.actionTitle||''} | ${r.actionReason||''}${vText}`
      )

      // 记录下次验证快照
      if(code && Number.isFinite(px)){
        lastSnapshot.set(code, { price: px, signal, at: Date.now() })
      }
    }

    if(vTotal > 0){
      lines.push(`verify(summary): BUY/SELL direction hit = ${vOk}/${vTotal} = ${(vOk/vTotal*100).toFixed(2)}%`)
    }else{
      lines.push(`verify(summary): no BUY/SELL samples`)
    }

    await fs.promises.appendFile(fp, lines.join('\n'), 'utf8')
    res.json({ ok: true, file: `${day}.txt`, verify: { vOk, vTotal } })
  } catch(e){
    res.status(500).json({ ok:false, error: e?.message || String(e) })
  }
})

module.exports = router
