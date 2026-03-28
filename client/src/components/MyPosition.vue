<template>
  <div class="my-position-wrapper" :class="{ 'is-mobile': isMobile }">
    <!-- 手机顶部栏 -->
    <header class="topbar" v-if="isMobile">
      <button class="menu-btn" @click="openDrawer" aria-label="打开股票列表">☰</button>
      <div class="topbar-title">我的仓位</div>
    </header>

    <!-- 左侧列表：桌面固定；手机抽屉 -->
    <aside
      class="sidebar"
      :class="{ open: isMobile && mobileSidebarOpen, collapsed: !isMobile && collapsed }"
      ref="sidebarRef"
    >
      <div class="sidebar-head">
        <span>股票列表</span>
        <button v-if="isMobile" class="close-btn" @click="closeDrawer" aria-label="关闭">✕</button>
      </div>

      <div class="filter-box">
        <select v-model="selectedSector">
          <option value="">全部板块</option>
          <option v-for="s in sectors" :key="s" :value="s">{{ s }}</option>
        </select>
      </div>
      <div class="search-box">
        <input v-model="filter" placeholder="搜索名称或代码" />
      </div>
      <div class="position-box">
        <label><input type="checkbox" v-model="onlyMyPosition" /> 我的仓位</label>
      </div>

      <ul class="stock-list">
        <li
          v-for="s in filteredStocks"
          :key="s.stock_code"
          @click="selectStock(s)"
          :class="{ active: s.stock_code === stockCode }"
        >
          {{ s.stock_name }} ({{ s.stock_code }})
        </li>
        <li v-if="!filteredStocks.length" class="empty">暂无数据</li>
      </ul>
    </aside>

    <!-- 桌面折叠按钮（手机隐藏） -->
    <button v-if="!isMobile" class="collapse-btn" @click="collapsed = !collapsed">
      <span class="arrow" :class="{ collapsed }"></span>
    </button>

    <!-- 手机遮罩 -->
    <div v-if="isMobile && mobileSidebarOpen" class="backdrop" @click="closeDrawer"></div>

    <!-- 右侧：持仓 + 图表 -->
    <section class="content">
      <h2>{{ stockName || '请选择一只股票' }}</h2>

      <div class="timestamps" v-if="stockCode">
        <div>创建时间：{{ createdAt || '-' }}</div>
        <div>修改时间：{{ updatedAt || '-' }}</div>
      </div>

      <form @submit.prevent="savePosition">
        <div class="form-row">
          <label>股票代码：</label>
          <input v-model="stockCode" disabled />
        </div>
        <div class="form-row">
          <label>持仓数量：</label>
          <input v-model.number="position" type="number" min="0" step="1" />
        </div>
        <div class="form-row">
          <label>成本价格：</label>
          <input v-model.number="costPrice" type="number" min="0" step="0.001" />
        </div>
        <div class="form-row">
          <label>备注：</label>
          <input v-model="notes" placeholder="可选" />
        </div>
<div class="form-row">
  <label>底仓股数：</label>
  <input v-model.number="baseShares" type="number" min="0" step="100" placeholder="base_shares" />
</div>

<div class="form-row">
  <label>锚定总股数：</label>
  <input v-model.number="coreShares" type="number" min="0" step="100" placeholder="core_shares" />
</div>

<div class="hint-row" v-if="stockCode">
  <button type="button" class="ghost" @click="capBaseToPosition">
  底仓不超过持仓
</button>
  <button type="button" class="btn-plain" @click="coreShares = position || 0">
    用当前持仓作为锚定
  </button>
</div>

        <div class="actions-row">
          <button type="submit">保存</button>
          <button type="button" class="btn-secondary" @click="toggleBuy(true)"  :disabled="!stockCode">买入</button>
          <button type="button" class="btn-secondary" @click="toggleSell(true)" :disabled="!stockCode">卖出</button>
        </div>
      </form>

      <!-- 买入表单 -->
      <div v-if="showBuy" class="detail-editor">
        <h4>买入</h4>
        <div class="form-row"><label>数量：</label><input v-model.number="buyForm.qty"  type="number" min="1" step="1" /></div>
        <div class="form-row"><label>价格：</label><input v-model.number="buyForm.price" type="number" min="0" step="0.001" /></div>
        <div class="form-row"><label>时间：</label><input v-model="buyForm.trade_time" type="datetime-local" /></div>
        <div class="form-row"><label>备注：</label><input v-model="buyForm.note" placeholder="可选" /></div>
        <div class="actions-row">
          <button type="button" @click="placeBuy">提交买入</button>
          <button type="button" class="btn-plain" @click="toggleBuy(false)">取消</button>
        </div>
      </div>

      <!-- 卖出表单 -->
      <div v-if="showSell" class="detail-editor">
        <h4>卖出</h4>
        <div class="form-row"><label>数量：</label><input v-model.number="sellForm.qty"  type="number" min="1" step="1" /></div>
        <div class="form-row"><label>价格：</label><input v-model.number="sellForm.price" type="number" min="0" step="0.001" /></div>
        <div class="form-row"><label>时间：</label><input v-model="sellForm.trade_time" type="datetime-local" /></div>
        <div class="form-row"><label>备注：</label><input v-model="sellForm.note" placeholder="可选" /></div>
        <div class="actions-row">
          <button type="button" @click="placeSell">提交卖出</button>
          <button type="button" class="btn-plain" @click="toggleSell(false)">取消</button>
        </div>
      </div>
      <PositionLots
        :groups="lotGroups"
        empty-text="暂无分笔记录（买入后会自动生成分笔）"
        :price-digits="3"
        @sell-lot="sellLot"
      />
      <!-- 量化图 -->
      <h3>量化图</h3>
      <div class="quant-chart" ref="quantChart"></div>

      <!-- 交易价带 -->
      <h3>交易价带</h3>
      <div class="buy-chart" ref="buyChart"></div>

      <!-- 交易记录 -->
      <div class="detail-list" v-if="trades.length">
        <h3>交易记录</h3>
        <div class="detail-card" v-for="t in trades" :key="t.id">
          <div class="detail-meta">
            <div>方向：<b :style="{color: t.side==='B' ? '#1677ff' : '#d4380d'}">{{ t.side==='B' ? '买入' : '卖出' }}</b></div>
            <div>数量：{{ t.qty }}</div>
            <div>价格：{{ t.price }}</div>
            <div>金额：{{ (t.qty * t.price).toFixed(2) }}</div>
            <div>时间：{{ t.trade_time || '-' }}</div>
            <div class="grow"></div>
            <button class="btn-danger" @click="deleteTrade(t.id)">删除</button>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup>
import { onMounted, onUnmounted, watch, ref } from 'vue'
import axios from 'axios'
import PositionLots from './PositionLots.vue'
import {
  // 外壳
  isMobile, mobileSidebarOpen, collapsed, sidebarRef, openDrawer, closeDrawer,
  // 基础与表单
  sectors, selectedSector, onlyMyPosition, stocks,
  stockCode, stockName, filter,
  position, costPrice, notes, createdAt, updatedAt,
  baseShares, coreShares,               
  filteredStocks, selectStock, savePosition,
  loadSectors, loadStockList,
  showBuy, showSell, toggleBuy, toggleSell,
  buyForm, sellForm, placeBuy, placeSell,
  trades, deleteTrade,
  // 图表 & 渲染
  quantChart, buyChart,
  renderQuantChart, renderBuyChart,
  loadCurrentPrice, currentPrice,
  loadTrades,
  disposeCharts
} from './myPosition.logic'
import {
  ensureSharedPositionLots,
  normalizePositionLotGroups,
  refreshSharedPositionLots
} from './positionLots.shared'

/* ============ lots 状态与方法（注意：不要使用 export） ============ */
const lotGroups = ref([])

async function loadLots(){
  lotGroups.value = []
  if(!stockCode.value) return
  try{
    const groups = normalizePositionLotGroups(await ensureSharedPositionLots())
    lotGroups.value = groups
      .filter(item => String(item.stock_code || '').replace(/^(sh|sz)/i, '') === String(stockCode.value || '').replace(/^(sh|sz)/i, ''))
      .map(item => ({
        ...item,
        current_price: Number(currentPrice.value || item.current_price || 0),
        lots: (item.lots || []).map(lot => ({
          ...lot,
          current_price: Number(currentPrice.value || lot.current_price || item.current_price || 0)
        }))
      }))
  }catch(e){
    console.error('loadLots 失败：', e)
  }
}
function capBaseToPosition(){
  const pos = Number(position.value || 0)
  const base = Number(baseShares.value || 0)

  // 没选股或没持仓，给个明确反馈
  if(!stockCode.value) return alert('请先选择股票')
  if(pos <= 0) {
    baseShares.value = 0
    return alert('当前持仓为 0，底仓已置为 0')
  }

  // 关键逻辑：底仓不能超过持仓
  if(base > pos) {
    baseShares.value = Math.floor(pos / 100) * 100  // 顺手按100股取整
    alert(`底仓已调整为 ${baseShares.value}（不超过持仓）`)
  } else {
    alert('底仓已符合要求，无需调整')
  }
}

async function sellLot(payload){
  const qty  = Number(payload?.qty||0)
  const px   = Number(payload?.price||0) || Number(currentPrice.value||0)
  if(!qty || !px){ return alert('请填写卖出数量与价格'); }

  try{
    const resp = await axios.post(`/api/lots/${payload.lot_id}/sell`, {
      qty, price: px, trade_time: new Date().toISOString().slice(0,19).replace('T',' ')
    })
    if(!resp?.data?.success){ throw new Error(resp?.data?.error || 'sell api failed'); }

    await refreshSharedPositionLots()
    await Promise.all([
      loadLots(),
      loadTrades(),
      selectStock({ stock_code: stockCode.value, stock_name: stockName.value })
    ])
    await loadCurrentPrice()
    await renderQuantChart()
    await renderBuyChart()
  }catch(e){
    console.error('sellLot 失败：', e)
    alert('卖出失败，请重试')
  }
}

/* ============ 初次加载 ============ */
onMounted(async () => {
  await loadSectors()
  await loadStockList()
})

/* ============ 列表过滤 ============ */
watch([selectedSector, onlyMyPosition], loadStockList)

/* ============ 数据变动 -> 重绘 ============ */
watch(trades, async () => {

    await loadLots()          
  await renderQuantChart()
  await renderBuyChart()
})
watch(currentPrice, async () => {
  await loadLots()
  await renderQuantChart()
  await renderBuyChart()
})

/* ============ 选股后加载并绘制（包含 lots） ============ */
watch(stockCode, async (v) => {
  if (!v) return
  await loadTrades()
  await loadCurrentPrice()
  await loadLots()          // 关键：选股后加载分笔
  await renderQuantChart()
  await renderBuyChart()
})

onUnmounted(() => disposeCharts())
</script>



<!-- ✅ 用 scoped 避免与其它页面串样式 -->
<style scoped src="./myPosition.css"></style>
