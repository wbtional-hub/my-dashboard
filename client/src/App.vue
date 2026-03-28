<template>
  <div id="app">
    <nav class="nav">
    <router-link to="/backtest" class="link">博士策略</router-link>
    <router-link to="/cockpit" class="link">仓位座舱</router-link>
      <router-link to="/bigscreen" class="link">15分钟MA展示</router-link>
      <router-link to="/heat" class="link">热力分析</router-link>
      <router-link to="/stockHistory" class="link">个股走势</router-link>
      
      <router-link class="link" to="/positions">我的仓位</router-link>
      <router-link class="link" to="/review">每日复盘</router-link>

      <router-link class="link" to="/addStock">股票维护</router-link>
      <router-link class="link" to="/settings">参数设置</router-link>
      <router-link class="link" to="/spend">资金管理</router-link>
      <router-link class="link" to="/study">分数管理</router-link>
    </nav>
    <router-view />
  </div>
</template>

<script setup>
</script>

<style>
html, body {
  height: 100%;
  margin: 0;
}
#app {
  height: 100%;
  display: flex;
  flex-direction: column;
}
.nav {
  padding: 8px 16px;
  background: #fafafa;
  border-bottom: 1px solid #ddd;
  flex-shrink: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.link {
  text-decoration: none;
  color: #333;
  font-size: clamp(13px, 1.4vw, 15px);
}
.router-link-active {
  font-weight: bold;
}
</style>
