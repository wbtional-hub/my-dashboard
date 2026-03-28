<template>
  <div class="pcockpit" :class="{ mobile: isMobile }">
    <!-- 顶部工具条 -->
    <header class="pc-topbar">
      <div class="pc-title">
        <span class="dot"></span>
        <div class="ttl">
          <div class="t1">仓位座舱</div>
          <div class="t2">把复杂指标收敛成“动作提示”</div>
        </div>
      </div>

      <div class="pc-actions">
        <button class="btn ghost" @click="toggleOnly">
          {{ onlyMyPosition ? '只看持仓：开' : '只看持仓：关' }}
        </button>
        <button class="btn primary" @click="doRefresh('manual')" :disabled="loading">
  <span class="spin" v-if="loading"></span>
  {{ loading ? '刷新中' : `刷新 (${remainText})` }}
</button>

      </div>
    </header>

    <main class="pc-container">
      <GlobalSummaryBar
  :summary="summary"
  :loading="loading"
  :error="error"
  :onlyMyPosition="onlyMyPosition"
  :accountEquity="accountEquity"
  :accountHwm="accountHwm"
  :accountDdPct="accountDdPct"
  :accountRisk="accountRisk"
  :accountCash="accountCash"
  :accountDebt="accountDebt"
  :accountTotalCapital="summary.totalMV - Number(accountDebt || 0) + Number(accountCash || 0)"
  :accountSuggestedPosition="accountSuggestedPosition"
  :accountActualPosition="accountActualPosition"
  :accountProfileSaving="accountProfileSaving"
  @set-cash="setAccountCash"
  @set-debt="setAccountDebt"
  @set-suggested-position="setAccountSuggestedPosition"
  @set-actual-position="setAccountActualPosition"
  @save-profile="saveAccountProfile"
  @reset-hwm="resetHwm"
/>


      <AllocationPanel
        :holdings="filteredHoldings"
        :isMobile="isMobile"
      />

      <HoldingsActionList
        :holdings="filteredHoldings"
        @openDetail="openDetail"
      />
    </main>

    <!-- 详情抽屉 -->
    <StockDetailDrawer
      v-if="detailOpen"
      :isMobile="isMobile"
      :row="selected"
      @close="detailOpen=false"
    />
  </div>
</template>

<script setup>
import { onMounted, onBeforeUnmount, ref, computed } from 'vue'
import GlobalSummaryBar from './GlobalSummaryBar.vue'
import AllocationPanel from './AllocationPanel.vue'
import HoldingsActionList from './HoldingsActionList.vue'
import StockDetailDrawer from './StockDetailDrawer.vue'
import {
  setAccountCash,
  setAccountDebt,
  setAccountSuggestedPosition,
  setAccountActualPosition,
  saveAccountProfile,
  resetHwm
} from './positionCockpit.logic'

import {
  isMobile,
  loading, error,
  onlyMyPosition,
  filteredHoldings,
  summary,
  refreshAll,
  toggleOnly,
  selected, detailOpen,
  openDetail,
  accountEquity, accountHwm, accountDdPct, accountRisk, accountCash,
  accountDebt, accountSuggestedPosition, accountActualPosition,
  accountProfileSaving
} from './positionCockpit.logic'

// =======================
// ✅ 自动倒计时刷新（5分钟）
// =======================
const AUTO_REFRESH_MS = 5 * 60 * 1000
// ✅ 前端交易时段判断：只用于“自动刷新拦截”，不影响手动刷新
const MORNING_START   = 9 * 60 + 30
const MORNING_END     = 11 * 60 + 32
const AFTERNOON_START = 13 * 60
const AFTERNOON_END   = 15 * 60 + 2

function isTradingTimeLocal(d = new Date()){
  const m = d.getHours() * 60 + d.getMinutes()
  return (m >= MORNING_START && m <= MORNING_END) || (m >= AFTERNOON_START && m <= AFTERNOON_END)
}
function isTradingDayLocal(d = new Date()){
  const w = d.getDay()
  return !(w === 0 || w === 6) // 先排除周末；节假日你若要严格，也可后续接后端
}
function isMarketOpenLocal(d = new Date()){
  return isTradingDayLocal(d) && isTradingTimeLocal(d)
}

const nextAt = ref(Date.now() + AUTO_REFRESH_MS)
const nowTs = ref(Date.now())
let timer = null

const remainMs = computed(() => Math.max(0, nextAt.value - nowTs.value))
const remainText = computed(() => {
  const s = Math.ceil(remainMs.value / 1000)
  const mm = String(Math.floor(s / 60)).padStart(2, '0')
  const ss = String(s % 60).padStart(2, '0')
  return `${mm}:${ss}`
})
async function postStrategyLog(payload){
  try{
    await fetch('/api/strategy/log', {
      method: 'POST',
      headers: { 'Content-Type':'application/json' },
      body: JSON.stringify(payload)
    })
  } catch(e){
    // 不影响主流程
    console.warn('strategy log failed', e)
  }
}

const refreshing = ref(false) // ✅ 防止 tick 连续触发

async function doRefresh(reason = 'manual'){
  if (loading.value || refreshing.value) return
  refreshing.value = true

  try{
    // ✅ 只拦截自动刷新：交易时间不刷新；手动/初始化不拦截
    if (reason === 'auto' && isMarketOpenLocal()){
      // 交易中：不要刷全量，避免影响体验；60 秒后再试
      nextAt.value = Date.now() + 60 * 1000
      return
    }

    await refreshAll()

    // ✅ 2.3 闭环：refreshAll 完成后自动上报（不影响主流程）
    postStrategyLog({
  ts: Date.now(),
  reason, // init/manual/auto
  summary: summary.value,
  holdings: (filteredHoldings.value || []).map(r => ({
    stock_code: r.stock_code,
    stock_name: r.stock_name,
    sector: r.sector || '',
    currentPrice: Number(r.currentPrice || 0),
    changePct: (r.changePct == null ? null : Number(r.changePct)),
    pnlPct: Number(r.pnlPct || 0),
    weight: Number(r.weight || 0),
    position: Number(r.position || 0),
    actionGroup: r.actionGroup,
    actionTitle: r.actionTitle,
    actionReason: r.actionReason,
    tPlan: r.tPlan || null,
    mode: r.strategyMode || r.mode || 'LONG',
    riskStyle: r.riskStyle || 'SAFE',
    turnoverRisk: r.turnoverRisk || 'NORMAL'
  }))
})


    // ✅ 刷新完成后重置 5 分钟（只在真正刷新完成后）
    nextAt.value = Date.now() + AUTO_REFRESH_MS

  } finally {
    refreshing.value = false
  }
}



function tick(){
  nowTs.value = Date.now()
  if (remainMs.value <= 0){
    // ✅ 防止倒计时为 0 时每秒都触发
    if (!loading.value && !refreshing.value){
      doRefresh('auto')
    }
  }
}


onMounted(async () => {
  // 进来先刷新一次（你原来就是这样）
  await doRefresh('init')

  // 再启动倒计时
  timer = window.setInterval(tick, 1000)
})

onBeforeUnmount(() => {
  if (timer) window.clearInterval(timer)
})
</script>


<style src="./positionCockpit.css"></style>
