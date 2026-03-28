<template>
  <div class="stock-history-wrapper" :class="{ 'is-mobile': isMobile }">
    <!-- 手机顶部栏（桌面不显示） -->
    <header class="topbar" v-if="isMobile">
      <button class="menu-btn" @click="mobileSidebarOpen = true" aria-label="打开股票列表">☰</button>
      <div class="topbar-title">15分钟MA展示</div>
    </header>

    <!-- 侧边栏：桌面=固定；手机=抽屉 -->
    <aside
      class="sidebar"
      :class="{ 'open': isMobile && mobileSidebarOpen, 'collapsed': !isMobile && collapsed }"
      ref="sidebarRef"
    >
      <div class="sidebar-head">
        <span>股票列表</span>
        <button v-if="isMobile" class="close-btn" @click="mobileSidebarOpen = false">✕</button>
      </div>

      <!-- 板块筛选 -->
      <div class="filter-box">
        <label>板块：</label>
        <select v-model="selectedNewSector" @change="onFilterChanged">
          <option value="">全部板块</option>
          <option v-for="sec in newSectors" :key="sec.name" :value="sec.name">{{ sec.name }}</option>
        </select>
      </div>

      <!-- 搜索 -->
      <div class="search-box">
        <input v-model.trim="filter" @input="onFilterChanged" placeholder="搜索股票名称或代码" />
      </div>

      <!-- 我的仓位 -->
      <div class="position-box">
        <label>
          <input type="checkbox" v-model="onlyMyPosition" @change="onFilterChanged" />
          我的仓位
        </label>
      </div>

      <!-- 股票列表 -->
      <ul ref="listRef" class="stock-list">
        <li
          v-for="(s, idx) in filteredStocks"
          :key="s.stock_code"
          :data-idx="idx"
          @click="toggleStockSelection(s)"
          :class="{ active: selectedStockCodes.includes(s.stock_code) }"
        >
          <input
            class="chk"
            type="checkbox"
            :checked="selectedStockCodes.includes(s.stock_code)"
            @click.stop
            @change="toggleStockSelection(s)"
          />
          <span class="item-name">{{ s.stock_name }}</span>
          <span class="item-code">({{ s.stock_code }})</span>
        </li>
      </ul>
    </aside>

    <!-- 桌面折叠按钮（手机隐藏） -->
    <button v-if="!isMobile" class="collapse-btn" @click="collapsed = !collapsed">
      <span class="arrow" :class="{ collapsed }"></span>
    </button>

    <!-- 手机遮罩层 -->
    <div
      v-if="isMobile && mobileSidebarOpen"
      class="backdrop"
      @click="mobileSidebarOpen = false"
      aria-label="关闭侧栏"
    ></div>

    <!-- 右侧内容 -->
    <section class="content">
      <div class="charts">
        <div v-for="code in selectedStockCodes" :key="code" class="chart-wrapper ma-chart">
          <h3>{{ getStockName(code) }} ({{ code }})</h3>
          <v-chart class="chart" :option="chartOptions[code]" autoresize />

<!-- BIAS 胶囊：可见性强、自动换行 -->
<div class="bias-values">
  <span class="badge badge--b1">BIAS1：{{ biasValues[code]?.bias1 ?? '--' }}</span>
  <span class="badge badge--b2">BIAS2：{{ biasValues[code]?.bias2 ?? '--' }}</span>
  <span class="badge badge--b3">BIAS3：{{ biasValues[code]?.bias3 ?? '--' }}</span>
</div>

<!-- 信息条：左=趋势信号建议；右=综合判断（PC并排/移动端折行） -->
<div class="advice-bar">
  <div class="advice-main">
    <span class="label">趋势信号建议：</span>
    <span class="value">{{ signalAdvice[code] ?? '--' }}</span>
  </div>

  <div class="advice-summary">
    <span class="summary-title">综合判断</span>
    <span class="summary-text">{{ widgetNotes[code]?.summary ?? '—' }}</span>
  </div>
</div>

<!-- 执行建议：单独一张冷灰卡，不和上面的信息条同一网格 -->
<div class="widget-summary">
  <span class="widget-title">执行建议</span>
  <div class="widget-note">{{ widgetNotes[code]?.execution ?? '—' }}</div>
</div>

<!-- 四个小组件：PC 两列 × 2；移动端 1 列纵排 -->
<div class="widgets">
  <div class="widget">
    <div class="widget-title">趋势力度(%)</div>
    <v-chart class="mini" :option="widgetOptions[code]?.trendGauge || { series: [] }" autoresize />
    <div class="widget-note">{{ widgetNotes[code]?.trend }}</div>
  </div>

  <div class="widget">
    <div class="widget-title">RSI(14)</div>
    <v-chart class="mini" :option="widgetOptions[code]?.rsiGauge || { series: [] }" autoresize />
    <div class="widget-note">{{ widgetNotes[code]?.rsi }}</div>
  </div>

  <div class="widget">
    <div class="widget-title">波动率(ATR%)</div>
    <v-chart class="mini" :option="widgetOptions[code]?.volSpark || { series: [] }" autoresize />
    <div class="widget-note">{{ widgetNotes[code]?.vol }}</div>
  </div>

  <div class="widget">
    <div class="widget-title">风险收益比</div>
    <v-chart class="mini" :option="widgetOptions[code]?.rrBullet || { series: [] }" autoresize />
    <div class="widget-note">{{ widgetNotes[code]?.rr }}</div>
  </div>
</div>


        </div>
      </div>
    </section>
  </div>
</template>

<script setup>
import { useBigScreen } from './bigScreen.logic'

const {
  // state
  newSectors, selectedNewSector, onlyMyPosition, filter, stocks,
  selectedStockCodes, collapsed, isMobile, mobileSidebarOpen,
  listRef, sidebarRef, chartOptions, biasValues, signalAdvice,
  // computed & methods
  filteredStocks, getStockName, toggleStockSelection, onFilterChanged, 
  widgetOptions,
  widgetNotes   // ← 新增
} = useBigScreen()
</script>

<style scoped src="./bigScreen.css"></style>
