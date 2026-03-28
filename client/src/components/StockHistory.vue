<!-- src/components/stock/StockHistoryWrapper.vue -->
<template>
<!-- 全局跑条遮罩：筛选/复跑策略期间禁止操作 -->
<div class="global-blocker" v-if="blocking" aria-busy="true" aria-live="polite">
  <div class="gb-card">
    <div class="gb-bar"><span class="gb-line"></span></div>
    <div class="gb-text">{{ blockText }}</div>
  </div>
</div>
  <div class="stock-history-wrapper" :class="{ 'is-mobile': isMobile }">
  <!-- 顶部进度条（全局） -->
<div class="top-progress" v-show="picking">
  <div class="bar"></div>
</div>
    <!-- 手机顶部栏 -->
    <header class="topbar" v-if="isMobile">
      <button class="menu-btn" @click="mobileSidebarOpen = true" aria-label="打开股票列表">☰</button>
      <div class="topbar-title">行情</div>
    </header>

    <!-- 侧边栏 -->
    <aside
      class="sidebar"
      :class="{ open: isMobile && mobileSidebarOpen, collapsed: !isMobile && collapsed }"
    >
      <div class="sidebar-head"><span>股票列表</span></div>

      <!-- 帮我选股 -->
      <!-- 侧栏：帮我选股按钮 -->
  <div class="select-box">
  <button
    type="button"
    class="pick-btn"
    @click="openStrategyPicker"
    :disabled="picking"
  >
    <template v-if="!picking">🧠 帮我选股</template>
    <template v-else>
      <span class="spinner"></span> 正在筛选…
    </template>
  </button>
  <small v-if="usingScreener" class="pick-hint">
    已选：{{ lastStrategyName }}（{{ pickedStocks.length }} 只）
  </small>
</div>

  <!-- 页面任意位置放一次弹窗即可 -->
  <StrategyPicker
    :show="showPicker"
    :loading="picking"
    @close="showPicker = false"
    @confirm="onStrategyConfirm"
  />

      <!-- 我的仓位 -->
      <div class="position-box">
        <label>
          <input type="checkbox" v-model="onlyMyPosition" />
          我的仓位
        </label>
      </div>

      <!-- 板块筛选 -->
      <div class="filter-box">
        <label>板块：</label>
        <select v-model="selectedNewSector">
          <option value="">全部板块</option>
          <option v-for="sec in newSectors" :key="sec.name" :value="sec.name">{{ sec.name }}</option>
        </select>
      </div>

      <!-- 本地关键字搜索 -->
      <div class="search-box">
        <input v-model="filter" placeholder="搜索股票名称或代码" />
      </div>

      <!-- 列表 -->
      <ul ref="listRef">
        <li
          v-for="(s, idx) in filteredStocks"
          :key="s.stock_code"
          :data-idx="idx"
          @click="selectStock(s)"
          :class="{ active: s.stock_code === stockCode }"
        >
          {{ s.stock_name }} ({{ s.stock_code }})
        </li>
      </ul>
    </aside>

    <!-- 手机遮罩 -->
    <div
      v-if="isMobile && mobileSidebarOpen"
      class="backdrop"
      @click="mobileSidebarOpen = false"
      aria-label="关闭侧栏"
    ></div>

    <!-- 折叠按钮 -->
    <button class="collapse-btn" @click="collapsed = !collapsed">
      <span class="arrow" :class="{ collapsed }"></span>
    </button>

    <!-- 右侧内容 -->
    <section class="content">
      <div class="controls">
        <input v-model="stockCode" placeholder="输入或点击选择股票代码" @keyup.enter="onLoadHistory" />
        <button @click="onLoadHistory">加载行情</button>
      </div>

      <!-- 摘要面板 -->
      <div class="summary-panel" v-if="currentPrice !== null">
        <div class="row-box">
          <div class="grid-box row1">
            <div class="item" v-for="d in row1Data" :key="d.label">
              <div class="label">{{ d.label }}</div>
              <div class="value" :class="d.cls && d.cls()">{{ d.value() }}</div>
            </div>
            <div class="item quality-tag">
              <div class="label">信号质量</div>
              <div class="value" :style="{ color: qualityColor }">{{ signalQuality.signal || '--' }}</div>
            </div>
          </div>
        </div>

        <div class="row-box">
          <div class="grid-box row2">
            <template v-if="showBothPos">
              <div class="item">
                <div class="label">建议仓位(半凯利)</div>
                <div class="value">{{ suggestHalf }}</div>
              </div>
              <div class="item">
                <div class="label">建议仓位(全凯利)</div>
                <div class="value">{{ suggestFull }}</div>
              </div>
            </template>
            <template v-else>
              <div class="item">
                <div class="label">建议仓位</div>
                <div class="value">{{ posRange }}</div>
              </div>
            </template>
          </div>

          <div class="text-boxes">
            <div class="text-block clip-3">
              <div class="label small">盘口建议</div>
              <div class="text-value">{{ advice || '--' }}</div>
            </div>
            <div class="text-block clip-3">
              <div class="label small">布林带提示</div>
              <div class="text-value">{{ bbTip || '--' }}</div>
            </div>
            <div class="text-block clip-3">
              <div class="label small">交易建议</div>
              <div class="text-value" :style="{ color: signalQuality.color || '#666' }">
                {{ signalQuality.advice || '--' }}
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 图表 -->
      <div class="charts">
        <div class="chart-wrapper price-chart">
          <v-chart class="chart" :option="priceOption" autoresize />
        </div>
        <div class="chart-wrapper volume-chart">
          <v-chart class="chart" :option="volumeOption" autoresize />
        </div>
        <div class="chart-wrapper bb-chart" v-if="bbOption">
          <v-chart class="chart" :option="bbOption" autoresize />
        </div>
        <div class="chart-wrapper ma320-chart" v-if="maOption">
          <v-chart class="chart" :option="maOption" autoresize />
        </div>
        <div class="ma-advice">
          <span class="label">趋势信号建议：</span>
          <span class="value">{{ currentSignalAdvice }}</span>
        </div>
      </div>
    </section>
  </div>

</template>

<script setup>
import { useStockHistory } from './stockHistory.logic'
import StrategyPicker from './StrategyPicker.vue'   // ✅ 在渲染页里导入
const {
  // layout
  isMobile, mobileSidebarOpen, collapsed, listRef,
  // 左侧筛选
  newSectors, selectedNewSector, onlyMyPosition, filter, filteredStocks,
  selectStocks, onSelectStocksChange,
  // 列表 & 选中
  stocks, stockCode, selectStock, onLoadHistory,
  // ✅ 新增：弹窗相关 & 结果
  showPicker, picking, openStrategyPicker, onStrategyConfirm,
  usingScreener, lastStrategyName, pickedStocks,
  // 摘要
  currentPrice, row1Data, qualityColor, signalQuality,
  suggestHalf, suggestFull, posRange, showBothPos, advice, bbTip,
  // 图表
  priceOption, volumeOption, bbOption, maOption, currentSignalAdvice,
  blocking, blockText
} = useStockHistory()
</script>

<style scoped src="./stockHistory.css"></style>
