<template>
  <div class="addstock-wrapper" :class="{ 'is-mobile': isMobile }">
    <!-- 手机顶部栏 -->
    <header class="topbar" v-if="isMobile">
      <button class="menu-btn" @click="openDrawer" aria-label="打开侧边栏">☰</button>
      <div class="topbar-title">股票维护</div>
    </header>

    <!-- 左侧：桌面固定；手机抽屉 -->
    <aside
      class="sidebar"
      :class="{ open: isMobile && mobileSidebarOpen, collapsed: !isMobile && collapsed }"
      ref="sidebarRef"
    >
      <div class="sidebar-head">
        <span>股票列表</span>
        <button v-if="isMobile" class="close-btn" @click="closeDrawer" aria-label="关闭">✕</button>
      </div>

      <!-- 板块筛选 -->
      <div class="filter-section">
        <label for="sectorSelect">板块：</label>
        <select id="sectorSelect" v-model="selectedSector" @change="reloadFilter">
          <option value="">全部板块</option>
          <option v-for="sec in sectors" :key="sec.name" :value="sec.name">{{ sec.name }}</option>
        </select>
      </div>

      <!-- 导入/模板 -->
      <div class="import-section">
        <button @click="downloadTemplate" class="btn btn-secondary">📄 模板</button>
        <label for="excelFile" class="import-label">
          📥 导入
          <input id="excelFile" type="file" accept=".xlsx,.xls" @change="handleFile" />
        </label>
      </div>

      <!-- 搜索 -->
      <input
        v-model.trim="filter"
        class="search"
        placeholder="🔍 搜索代码或名称"
        @input="reloadFilter"
      />

      <!-- 列表 -->
      <ul class="stock-list">
        <li
          v-for="s in filteredStocks"
          :key="s.stock_code"
          @click="selectStock(s)"
          :class="{ active: selectedStock && selectedStock.stock_code === s.stock_code }"
        >
          <span class="code">{{ s.stock_code }}</span>
          <span class="name">{{ s.stock_name }}</span>
        </li>
      </ul>
    </aside>

    <!-- 桌面折叠按钮（手机隐藏） -->
    <button v-if="!isMobile" class="collapse-btn" @click="collapsed = !collapsed">
      <span class="arrow" :class="{ collapsed }"></span>
    </button>

    <!-- 手机遮罩 -->
    <div v-if="isMobile && mobileSidebarOpen" class="backdrop" @click="closeDrawer"></div>

    <!-- 右侧内容 -->
    <section class="detail">
      <h3 class="detail-title">{{ selectedStock ? `编辑 ${selectedStock.stock_name}` : '新增股票' }}</h3>

      <form @submit.prevent="onSubmit" class="form">
        <div class="row">
          <label for="code">代码</label>
          <input id="code" v-model="form.stock_code" :disabled="!!selectedStock" inputmode="numeric" placeholder="600000" />
        </div>
        <div class="row">
          <label for="name">名称</label>
          <input id="name" v-model="form.stock_name" placeholder="贵州茅台" />
        </div>
        <div class="row">
          <label for="sectors">板块</label>
          <input id="sectors" v-model="form.sectors" placeholder="多个板块用分号分隔" />
        </div>

        <div class="actions">
          <button type="submit" class="btn btn-primary">{{ selectedStock ? '保存' : '新增' }}</button>
          <button v-if="selectedStock" type="button" class="btn btn-danger" @click="deleteStock">删除</button>
          <button v-if="selectedStock" type="button" class="btn" @click="resetForm">取消</button>
        </div>
      </form>
    </section>
  </div>
</template>

<script setup>
import {
  // state
  stocks, sectors, selectedStock, selectedSector, filter, form,
  isMobile, mobileSidebarOpen, sidebarRef, filteredStocks, collapsed,
  // methods
  loadData, selectStock, resetForm, onSubmit, deleteStock,
  handleFile, downloadTemplate, reloadFilter, openDrawer, closeDrawer
} from './addStock.logic.js'

loadData()
</script>

<!-- 用 scoped，避免与其它页面的 .topbar/.sidebar 冲突 -->
<style scoped src="./addStock.css"></style>
