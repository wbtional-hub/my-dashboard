<template>
  <div class="sd-root">
    <div class="mask" @click="$emit('close')"></div>

    <aside class="drawer" :class="{ mobile: isMobile }" role="dialog" aria-modal="true">
      <!-- 顶部栏 -->
      <div class="dhead">
        <div class="t">
          <div class="titleRow">
            <b class="name">{{ vm.stock_name || '-' }}</b>
            <span class="code">{{ vm.stock_code || '-' }}</span>
            <span class="sector">{{ vm.sector || '未分类' }}</span>
          </div>

          <div class="subRow">
            <span class="tag" :class="toneClass(vm.actionGroup)">
              {{ toneText(vm.actionGroup) }}
            </span>

            <span v-if="vm.turnover?.level" class="tag soft" :class="toneClass(vm.turnover.level)">
              换手预警：{{ vm.turnover.text }}
            </span>

            <span v-if="vm.profitStage" class="tag soft warn">
              {{ vm.profitStage }}
            </span>
          </div>
        </div>

        <button class="x" @click="$emit('close')" aria-label="close">✕</button>
      </div>

      <div class="dbody">
        <!-- 关键指标 2x2 -->
        <div class="kv">
          <div class="stat">
            <div class="k">占比</div>
            <div class="v">{{ fmtPct(vm.weight) }}</div>
            <div class="sub">市值 {{ fmtMoney(vm.marketValue) }}</div>
          </div>

          <div class="stat">
            <div class="k">现价 / 成本</div>
            <div class="v">
              <span :class="priceCls(vm)">{{ fmtPrice(vm.currentPrice) }}</span>
              <span class="sep">/</span>
              <span class="mid">{{ fmtPrice(vm.cost_price) }}</span>
            </div>
            <div class="sub">今日 {{ fmtChgPct(vm.changePct) }}</div>
          </div>

          <div class="stat" :class="(vm.pnlPct||0)>=0?'pos':'neg'">
            <div class="k">盈亏</div>
            <div class="v">{{ fmtMoney(vm.pnlAmt) }}</div>
            <div class="sub">{{ fmtPct(vm.pnlPct) }}</div>
          </div>

          <div class="stat">
            <div class="k">下一步动作</div>
            <div class="v strong">{{ vm.actionTitle || '-' }}</div>
            <div class="sub">{{ vm.actionReason || '-' }}</div>
          </div>
        </div>

        <!-- chips -->
        <div v-if="vm.chips?.length" class="chipWrap">
          <span
            v-for="(c, idx) in vm.chips"
            :key="idx"
            class="chip"
            :class="c.tone || 'mid'"
          >{{ c.text }}</span>
        </div>

        <!-- 6 张能力卡：桌面 2 列 / 手机 1 列 -->
        <div class="cards">
          <div class="mini">
            <div class="h">趋势</div>
            <div class="v" :class="toneClass(vm.cards.trend.level)">
              {{ vm.cards.trend.value || '-' }}
            </div>
          </div>

          <div class="mini">
            <div class="h">保护线</div>
            <div class="v" :class="toneClass(vm.cards.stop.level)">
              保护线：{{ fmtPrice(vm.cards.stop.stopLine) }}
            </div>
            <div class="sub">距保护线：{{ fmtPct(vm.cards.stop.stopDist) }}</div>
          </div>

          <div class="mini">
            <div class="h">加仓/做T</div>
            <div class="v" :class="toneClass(vm.cards.add.level)">
              {{ vm.cards.add.value || '-' }}
            </div>
            <div class="sub">{{ vm.cards.add.sub || '' }}</div>
          </div>

          <div class="mini">
            <div class="h">风险</div>
            <div class="v" :class="toneClass(vm.cards.risk.level)">
              {{ vm.cards.risk.value || '-' }}
            </div>
            <div class="sub">{{ vm.cards.risk.sub || '' }}</div>
          </div>

          <div class="mini">
            <div class="h">热度</div>
            <div class="v" :class="toneClass(vm.cards.heat.level)">
              热度：{{ fmtNum(vm.cards.heat.heat) }} · 量能：{{ fmtNum(vm.cards.heat.volCoef) }}
            </div>
            <div class="sub">{{ vm.cards.heat.sub || '' }}</div>
          </div>

          <div class="mini">
            <div class="h">情绪</div>
            <div class="v" :class="toneClass(vm.cards.sent.level)">
              {{ vm.cards.sent.value || '-' }}（{{ fmtNum(vm.cards.sent.sentiment) }}）
            </div>
            <div class="sub">{{ vm.cards.sent.sub || '' }}</div>
          </div>
        </div>

        <!-- 做T 计划 -->
        <div v-if="vm.tPlan?.title" class="tplan">
          <div class="th">做T计划</div>
          <div class="tt">{{ vm.tPlan.title }}</div>
          <div class="tx">{{ vm.tPlan.text }}</div>
        </div>

        <!-- 备注 -->
        <div v-if="vm.notes" class="note">备注：{{ vm.notes }}</div>

        <div class="bottomSpace"></div>
      </div>
    </aside>
  </div>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  row: { type: Object, default: null },
  isMobile: { type: Boolean, default: false }
})
defineEmits(['close'])

function toneText(g){
  if(g==='need') return '需要处理'
  if(g==='watch') return '观察'
  if(g==='hold') return '持有'
  return '其他'
}
function toneClass(g){
  if(g==='need' || g==='RED' || g==='STOP') return 'neg'
  if(g==='watch' || g==='YELLOW') return 'warn'
  if(g==='hold' || g==='GREEN') return 'pos'
  return 'mid'
}

function fmtPrice(v){
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n.toFixed(2) : '-'
}
function fmtMoney(v){
  const n = Number(v)
  if(!Number.isFinite(n)) return '-'
  const a = Math.abs(n)
  if(a>=1e8) return (n/1e8).toFixed(2)+'亿'
  if(a>=1e4) return (n/1e4).toFixed(2)+'万'
  return n.toFixed(2)
}
function fmtPct(v){
  const n = Number(v)
  return Number.isFinite(n) ? (n*100).toFixed(2)+'%' : '-'
}
function fmtNum(v){
  const n = Number(v)
  return Number.isFinite(n) ? n.toFixed(2) : '-'
}
function fmtChgPct(v){
  const n = Number(v)
  if(!Number.isFinite(n)) return '-'
  const sign = n>0 ? '+' : ''
  return sign + n.toFixed(2) + '%'
}
function priceCls(vm){
  const chg = Number(vm?.changePct)
  if(Number.isFinite(chg) && chg !== 0) return chg > 0 ? 'pos' : 'neg'
  const cp = Number(vm?.currentPrice)
  const cost = Number(vm?.cost_price)
  if(Number.isFinite(cp) && Number.isFinite(cost) && cost > 0 && cp !== cost) return cp > cost ? 'pos' : 'neg'
  return 'mid'
}

// ✅ 关键：做一个“兼容层”，把不同字段名统一成弹窗用的
const vm = computed(()=>{
  const r = props.row || {}

  // ===== action 兼容 =====
  const actionTitle  = r.actionTitle ?? r.action ?? ''
  const actionReason = r.actionReason ?? r.reason ?? ''
  const actionGroup  = r.actionGroup ?? r.group ?? 'none'

  // ===== chips 解析兜底（关键：把“文字 chip”转成结构化数据）=====
  const chips = Array.isArray(r.chips) ? r.chips : []
  const chipTexts = chips.map(c => String(c?.text ?? '')).filter(Boolean)

  function findText(pred){
    const t = chipTexts.find(pred)
    return t || ''
  }
  function pickPercentFromText(t){
    // 支持： "距保护线 13.40%" / "13.40%" / "-3.61%"
    const m = String(t||'').match(/(-?\d+(?:\.\d+)?)%/)
    if(!m) return null
    const p = Number(m[1])
    return Number.isFinite(p) ? p/100 : null
  }
  function pickNumberFromText(t){
    // 支持： "热 1.00" / "量能 0.80" / "热度：1.00"
    const m = String(t||'').match(/(-?\d+(?:\.\d+)?)/)
    if(!m) return null
    const n = Number(m[1])
    return Number.isFinite(n) ? n : null
  }

  // 趋势：常见是 “震荡/上行/下行/反弹/回调”
  const trendText =
    findText(t => ['震荡','上行','下行','反弹','回调','横盘','走强','走弱'].includes(t))
    || findText(t => t.length <= 6 && !t.includes('距保护线') && !t.startsWith('热') && !t.startsWith('情绪') && !t.startsWith('RS') && !t.startsWith('板块') && !t.startsWith('P'))

  // 距保护线：来自 chip “距保护线 13.40%”
  const stopDistText = findText(t => t.includes('距保护线'))
  const stopDist = pickPercentFromText(stopDistText)

  // 热度：来自 chip “热 1.00”
  const heatText = findText(t => t.startsWith('热') || t.includes('热度'))
  const heatNum = pickNumberFromText(heatText)

  // 情绪：来自 chip “情绪 微多”
  const sentText = findText(t => t.startsWith('情绪'))
  const sentValue = sentText ? sentText.replace(/^情绪\s*/,'') : ''

  // ===== 原 cards（如果策略有输出，就优先用策略输出）=====
  const cards = r.cards || {}
  const stop  = cards.stop  || {}
  const heat  = cards.heat  || {}
  const sent  = cards.sent  || {}
  const add   = cards.add   || {}
  const risk  = cards.risk  || {}
  const trend = cards.trend || {}

  // heat fallback：你 holdings 里也有 _heat
  const fallbackHeat = r._heat || {}

  // ✅ 构造最终 cards：先用 cards，其次用字段 fallback，最后用 chips 解析
  const finalCards = {
    trend: {
      level: trend.level || 'mid',
      value: trend.value || trendText || ''
    },
    stop: {
      level: stop.level || 'mid',
      stopLine: stop.stopLine ?? r.stopLine ?? null,        // 没有就显示 -
      stopDist: stop.stopDist ?? r.stopDist ?? stopDist     // ✅ 重点：没有结构化字段时，用 chips 解析出的 stopDist
    },
    add: {
      level: add.level || 'mid',
      value: add.value || '',
      sub: add.sub || ''
    },
    risk: {
      level: risk.level || 'mid',
      value: risk.value || '',
      sub: risk.sub || ''
    },
    heat: {
      level: heat.level || 'mid',
      heat: heat.heat ?? heatNum ?? fallbackHeat.heat,      // ✅ 用 chips 的“热 1.00”兜底
      volCoef: heat.volCoef ?? fallbackHeat.volCoef,        // 量能如果你没做 chip，可继续走 _heat
      sub: heat.sub || ''
    },
    sent: {
      level: sent.level || 'mid',
      value: sent.value || sentValue || '',                 // ✅ 用 chips 的“情绪 微多”兜底
      sentiment: sent.sentiment ?? r.sentiment ?? null,
      sub: sent.sub || ''
    }
  }

  // 换手预警
  const turnover = (() => {
    const t = r.turnoverAlert
    if(!t) return { level:'', text:'' }
    const level = t.level || t.tone || t.severity || 'YELLOW'
    const text  = t.text || t.title || t.msg || '有提示'
    return { level, text }
  })()

  return {
    ...r,
    actionTitle,
    actionReason,
    actionGroup,
    turnover,
    cards: finalCards
  }
})

</script>

<style scoped>
.sd-root{ position:fixed; inset:0; z-index:999; }
.mask{
  position:absolute; inset:0;
  background: rgba(15, 18, 25, .35);
  backdrop-filter: blur(2px);
}

.drawer{
  position:absolute; top:16px; right:16px; bottom:16px;
  width: 720px;
  max-width: calc(100% - 32px);
  background:#fff;
  border-radius: 18px;
  box-shadow: 0 18px 60px rgba(0,0,0,.18);
  overflow:hidden;
  display:flex; flex-direction:column;
}

.drawer.mobile{
  top:10px; right:10px; left:10px; bottom:10px;
  width:auto;
  border-radius: 18px;
}

.dhead{
  padding: 14px 16px 12px;
  border-bottom: 1px solid rgba(0,0,0,.06);
  display:flex; align-items:flex-start; justify-content:space-between; gap:12px;
  background: linear-gradient(180deg, rgba(246,248,255,1), rgba(255,255,255,1));
}

.titleRow{ display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.name{ font-size: 22px; letter-spacing:.2px; }
.code{ color:#6b7280; font-weight:600; }
.sector{
  padding: 4px 10px;
  border-radius: 999px;
  border:1px solid rgba(0,0,0,.08);
  background:#fafafa;
  font-size: 12px;
  color:#374151;
}

.subRow{ margin-top:8px; display:flex; gap:8px; flex-wrap:wrap; }
.tag{
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  border: 1px solid rgba(0,0,0,.08);
  background:#fff;
}
.tag.soft{ background:#fafafa; }

.x{
  border:0;
  width:34px; height:34px;
  border-radius: 10px;
  background: rgba(0,0,0,.04);
  cursor:pointer;
  font-size: 18px;
}
.x:hover{ background: rgba(0,0,0,.08); }

.dbody{
  padding: 14px 16px 18px;
  overflow:auto;
}

.kv{
  display:grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
@media (max-width: 700px){
  .kv{ grid-template-columns: 1fr; }
}

.stat{
  border: 1px solid rgba(0,0,0,.07);
  border-radius: 16px;
  padding: 14px 14px 12px;
  background: #fbfbfd;
}
.k{ color:#6b7280; font-size: 12px; }
.v{ margin-top: 8px; font-size: 22px; font-weight: 800; color:#111827; }
.v.strong{ font-size: 18px; font-weight: 900; line-height:1.2; }
.sub{ margin-top:6px; color:#6b7280; font-size: 12px; line-height:1.35; }
.sep{ margin:0 6px; color:#9ca3af; font-weight:700; }

.chipWrap{
  margin-top: 12px;
  display:flex;
  flex-wrap:wrap;
  gap: 8px;
}
.chip{
  padding: 6px 10px;
  border-radius: 999px;
  font-size: 12px;
  border:1px solid rgba(0,0,0,.08);
  background:#fff;
}

.cards{
  margin-top: 12px;
  display:grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
@media (max-width: 700px){
  .cards{ grid-template-columns: 1fr; }
}

.mini{
  border: 1px dashed rgba(0,0,0,.18);
  border-radius: 16px;
  padding: 12px 14px;
  background:#fff;
}
.mini .h{ font-weight: 900; color:#111827; }
.mini .v{ margin-top: 8px; font-weight: 800; font-size: 14px; }
.mini .sub{ margin-top: 6px; }

.tplan{
  margin-top: 14px;
  border-radius: 16px;
  border: 1px solid rgba(0,0,0,.07);
  background: #fbfbfd;
  padding: 12px 14px;
}
.th{ font-weight: 900; color:#111827; margin-bottom: 8px; }
.tt{ font-weight: 800; color:#111827; }
.tx{ margin-top: 6px; color:#4b5563; line-height:1.55; font-size: 13px; }

.note{
  margin-top: 14px;
  padding: 12px 14px;
  border-radius: 16px;
  border: 1px solid rgba(0,0,0,.07);
  background: #fff;
  color:#374151;
}

.bottomSpace{ height: 10px; }

/* tone */
.pos{ color:#16a34a !important; }
.neg{ color:#ef4444 !important; }
.warn{ color:#f59e0b !important; }
.mid{ color:#6b7280 !important; }
</style>
