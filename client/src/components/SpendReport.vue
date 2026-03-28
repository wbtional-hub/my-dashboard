<template>
  <div class="sp-wrapper">
    <!-- 顶部 -->
    <header class="sp-top">
      <div class="brand">
        📊 Spend Report
        <small>支出构成 · 像微信一样看钱花哪儿了</small>
      </div>
      <div class="range">
        <select v-model="q.quick" @change="applyQuick">
          <option value="this-month">本月</option>
          <option value="last-month">上月</option>
          <option value="last-3m">近三个月</option>
          <option value="this-year">本年度</option>
          <option value="custom">自定义</option>
        </select>
        <input v-if="q.quick==='custom'" type="date" v-model="q.from" />
        <span v-if="q.quick==='custom'">~</span>
        <input v-if="q.quick==='custom'" type="date" v-model="q.to" />
        <button class="btn mini" @click="reload">查询</button>
        <router-link class="btn mini ghost" to="/spend">← 返回</router-link>
      </div>
    </header>

    <!-- 顶部三卡 -->
    <section class="grid three">
      <article class="card kpi">
        <div class="kpi-title">支出合计</div>
        <div class="kpi-value neg">¥ {{ money(totalExpense) }}</div>
        <div class="kpi-sub tiny">{{ title }}</div>
      </article>
      <article class="card kpi">
        <div class="kpi-title">最大类别</div>
        <div class="kpi-value warn">
          <template v-if="categories.length">
            {{ categories[0].category }} · ¥ {{ money(categories[0].total) }}
          </template>
          <template v-else>—</template>
        </div>
        <div class="kpi-sub tiny">
          占比 {{ categories.length ? categories[0].percent : 0 }}%
        </div>
      </article>
      <article class="card kpi">
        <div class="kpi-title">最高峰日</div>
        <div class="kpi-value pos">
          <template v-if="peakDay">
            {{ peakDay.date }} · ¥ {{ money(peakDay.total) }}
          </template>
          <template v-else>—</template>
        </div>
        <div class="kpi-sub tiny">笔数 {{ peakDay?.count || 0 }}</div>
      </article>
    </section>

    <!-- 标签栏（只保留两个） -->
    <nav class="tabs card">
      <button :class="['tab', tab==='compose' && 'active']" @click="tab='compose'">支出构成</button>
      <button :class="['tab', tab==='heat' && 'active']" @click="tab='heat'">时间热力</button>
    </nav>

    <!-- 支出构成 -->
    <section v-show="tab==='compose'" class="grid two">
      <article class="card">
        <div class="row-head"><h4>{{ title }} · 支出构成</h4></div>
        <div ref="pieRef" class="chart"></div>
      </article>
      <article class="card">
        <div class="row-head"><h4>类别明细（点击查看明细）</h4></div>
        <ul class="list">
          <li
            v-for="c in categories"
            :key="c.category"
            @click="gotoCategory(c.category)"
            class="clickable"
          >
            <div>
              <strong>{{ c.category }}</strong>
              <div class="tiny">
                笔数 {{ c.count }} · 平均单笔 ¥{{ money(c.avg) }} · 最大 ¥{{ money(c.max) }}
              </div>
            </div>
            <div style="text-align:right">
              <div><strong>¥ {{ money(c.total) }}</strong></div>
              <div class="tiny" :style="{ opacity: 0.8 }">{{ c.percent }}%</div>
            </div>
          </li>
          <li v-if="!categories.length" class="tiny" style="opacity: 0.8; padding: 12px 6px">
            暂无数据
          </li>
        </ul>
      </article>
    </section>

    <!-- 时间热力 -->
    <section v-show="tab==='heat'" class="card">
      <div class="row-head"><h4>{{ title }} · 支出时间热力</h4></div>
      <div ref="heatRef" class="chart chart-heat"></div>
      <div class="tiny" style="opacity: 0.75; margin-top: 6px">
        纵轴：周日(1)~周六(7)，横轴：0~23 点；颜色越深表示该时段支出越多。
      </div>
    </section>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, nextTick } from 'vue'
import * as echarts from 'echarts'
import axios from 'axios'
import { useRouter } from 'vue-router'

const router = useRouter()

/* ===== 时间区间 ===== */
const q = reactive({ quick: 'this-month', from: '', to: '' })
function applyQuick() {
  const now = new Date()
  const y = now.getFullYear(), m = now.getMonth()
  const first = (Y, M) => new Date(Y, M, 1)
  const last = (Y, M) => new Date(Y, M + 1, 0)
  const iso = d => d.toISOString().slice(0, 10)
  let s, e
  switch (q.quick) {
    case 'this-month': s = first(y, m); e = last(y, m); break
    case 'last-month': s = first(y, m - 1); e = last(y, m - 1); break
    case 'last-3m': s = first(y, m - 2); e = last(y, m); break
    case 'this-year': s = first(y, 0); e = last(y, 11); break
    case 'custom': s = q.from ? new Date(q.from) : first(y, m); e = q.to ? new Date(q.to) : last(y, m); break
    default: s = first(y, m); e = last(y, m)
  }
  q.from = iso(s)
  q.to = iso(e)
}
applyQuick()
const title = computed(() => `${q.from} ~ ${q.to}`)

/* ===== 数据容器（精简） ===== */
const tab = ref('compose')
const totalExpense = ref(0)
const categories = ref([])
const heat = ref([])
const daily = ref([])

const peakDay = computed(() => {
  if (!daily.value.length) return null
  return daily.value.reduce((a, b) => (a.total >= b.total ? a : b))
})

/* ===== ECharts 容器 ===== */
const pieRef = ref(null)
const heatRef = ref(null)

/* ===== 渲染图表 ===== */
function renderCharts() {
  // 支出构成
  if (pieRef.value) {
    const c = echarts.init(pieRef.value)
    c.setOption({
      tooltip: { trigger: 'item', formatter: p => `${p.name}<br/>¥${p.value}（${p.percent}%）` },
      series: [{
        type: 'pie', radius: ['45%', '70%'],
        label: { show: false },
        emphasis: { label: { show: true, fontSize: 16, formatter: '{b}\n¥{c}（{d}%）' } },
        data: categories.value.map(x => ({ name: x.category, value: Number(x.total || 0) }))
      }]
    })
    c.on('click', e => gotoCategory(e.name))
  }

// --- 热力图（用索引而不是类目文本；并指定 visualMap.dimension = 2）---
// --- 热力图（显式坐标、显式编码、显式配色）---
if (heatRef.value) {
  const weekdays = ['周日','周一','周二','周三','周四','周五','周六'];
  const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2,'0'));

  // 1) 整理后端数据 -> 索引网格（hourIdx, weekIdx, value）
  const raw = Array.isArray(heat.value) ? heat.value : [];
  const k = (w, h) => `${w}-${h}`;
  const m = new Map(
    raw.map(r => [
      k((Number(r.weekday) - 1 + 7) % 7, Number(r.hour)),
      Number(r.value || 0),
    ])
  );
  const grid = [];
  for (let wi = 0; wi < 7; wi++) {
    for (let hi = 0; hi < 24; hi++) {
      const v = m.get(k(wi, hi)) || 0;
      // 用对象形式 + value:[x,y,val]，并显式 encode，彻底规避“类目匹配”问题
      grid.push({ value: [hi, wi, v] });
    }
  }

  // 2) 分位数分段（piecewise），保证对比度
  const vals = grid.map(d => d.value[2]).filter(v => v > 0).sort((a,b)=>a-b);
  const pieces = vals.length ? (() => {
    const q = p => vals[Math.floor((vals.length - 1) * p)];
    const p60 = q(0.60), p80 = q(0.80), p90 = q(0.90), p97 = q(0.97);
    return [
      { min: 0, max: 0, label: '0' },
      { min: 0.0000001, max: p60, label: `≤${p60.toFixed(0)}` },
      { min: p60, max: p80, label: `${p60.toFixed(0)}~${p80.toFixed(0)}` },
      { min: p80, max: p90, label: `${p80.toFixed(0)}~${p90.toFixed(0)}` },
      { min: p90, max: p97, label: `${p90.toFixed(0)}~${p97.toFixed(0)}` },
      { min: p97, label: `≥${p97.toFixed(0)}` },
    ];
  })() : [{ min: 0, max: 0, label: '无' }];

  // 3) 复用实例
  let chart = echarts.getInstanceByDom(heatRef.value);
  if (chart) chart.dispose();
  chart = echarts.init(heatRef.value);

  chart.setOption({
    animation: false,
    grid: { left: 60, right: 30, top: 22, bottom: 56 },
    xAxis: {
      type: 'category',
      data: hours,               // 轴是类目文本
      boundaryGap: false,
      splitArea: { show: true },
      name: '小时',
    },
    yAxis: {
      type: 'category',
      data: weekdays,            // 轴是类目文本
      splitArea: { show: true },
    },
    visualMap: {
      type: 'piecewise',
      orient: 'horizontal',
      left: 'center',
      bottom: 6,
      // ★ 显式按 value 的索引(2)映射颜色
      dimension: 2,
      pieces,
      // ★ 显式配色，避免主题色和背景“融成一片”
      inRange: { color: ['#2f3542', '#6ea8fe', '#7bd389', '#ffd166', '#ff7b72'] },
      outOfRange: { color: '#2f3542' }
    },
    tooltip: {
      formatter: p => {
        const [xIdx, yIdx, val] = p.data.value;
        const hour = hours[xIdx];
        const wk = weekdays[yIdx];
        return `${wk} ${hour}:00 ~ ${hour}:59<br/>金额：¥ ${money(val)}`;
      }
    },
    series: [{
      type: 'heatmap',
      coordinateSystem: 'cartesian2d',
      // ★ 显式声明 x/y/value 的列索引
      encode: { x: 0, y: 1, value: 2 },
      data: grid,
      progressive: 0,
      itemStyle: {
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.06)',
      },
      emphasis: { focus: 'self' }
    }]
  });
}





}

/* ===== 跳转类别 ===== */
function gotoCategory(name) {
  router.push({ path: '/spend', query: { cat: name } })
}

/* ===== 拉取数据（精简） ===== */
async function reload() {
  const { data } = await axios.get('/api/spend/insights/detail', {
    params: { from: q.from, to: q.to }
  })
  totalExpense.value = Number(data?.total_expense || 0)
  categories.value = data?.categories || []
  heat.value = data?.heatmap || []
  daily.value = data?.daily || []
  await nextTick()
  renderCharts()
}

onMounted(reload)

/* ===== 工具 ===== */
function money(n) { return Number(n || 0).toFixed(2) }
// 把后端返回的 [{weekday:1..7, hour:0..23, value}] 补齐为 7×24 的完整网格
function buildHeatGrid(raw) {
  // 周日=1..周六=7，图上我们用 0..6
  const key = (w, h) => `${w}-${h}`
  const map = new Map(raw.map(r => [key(((r.weekday - 1 + 7) % 7), r.hour), Number(r.value || 0)]))
  const grid = []
  let max = 0
  for (let w = 0; w < 7; w++) {
    for (let h = 0; h < 24; h++) {
      const v = map.get(key(w, h)) || 0
      grid.push([h, w, v]) // x=hour, y=weekday(0..6)
      if (v > max) max = v
    }
  }
  return { grid, max }
}

// 按分位数做 piecewise 颜色分段，提升对比度
function buildPieces(values) {
  const nums = values.filter(v => v > 0).sort((a,b)=>a-b)
  if (!nums.length) return [{ min: 0, max: 0, label: '无' }]
  const q = p => nums[Math.floor((nums.length-1)*p)]
  const p60 = q(0.60), p80 = q(0.80), p90 = q(0.90), p97 = q(0.97)
  return [
    { min: 0, max: 0, label: '0' },
    { min: 0.0000001, max: p60, label: `≤${p60.toFixed(0)}` },
    { min: p60, max: p80, label: `${p60.toFixed(0)}~${p80.toFixed(0)}` },
    { min: p80, max: p90, label: `${p80.toFixed(0)}~${p90.toFixed(0)}` },
    { min: p90, max: p97, label: `${p90.toFixed(0)}~${p97.toFixed(0)}` },
    { min: p97, label: `≥${p97.toFixed(0)}` },
  ]
}
</script>

<style scoped>
.sp-wrapper { max-width:960px; margin:0 auto; padding:12px;
  font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial;
  color:#eaecef; background:#0b0f14; min-height:100dvh; box-sizing:border-box; }
.sp-top { display:flex; align-items:center; justify-content:space-between;
  margin-bottom:12px; position:sticky; top:0; background:#0b0f14; z-index:5; padding-bottom:6px; }
.brand { font-weight:700; font-size:18px; }
.brand small { display:block; font-weight:400; font-size:12px; opacity:.7; }
.range { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
.range select,.range input { background:#0f1520; color:#eaecef; border:1px solid #233047;
  border-radius:10px; padding:8px; }

.grid.two { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
.grid.three { display:grid; grid-template-columns:1fr 1fr 1fr; gap:12px; }
@media(max-width:640px){ .grid.two,.grid.three{ grid-template-columns:1fr; } }

.card { background:#101620; border:1px solid #1b2432; border-radius:14px;
  padding:12px; margin-bottom:12px; box-shadow:0 2px 10px rgba(0,0,0,.25); }
.card h4 { margin:0 0 8px; font-size:14px; color:#cfd7ff; }

.kpi .kpi-title { font-size:12px; opacity:.8; }
.kpi .kpi-value { font-size:28px; font-weight:800; margin:6px 0; }
.pos{color:#8de88f;} .warn{color:#ffd166;} .neg{color:#ff5858;}

.list{list-style:none;padding:0;margin:0;}
.list li{display:flex;align-items:center;justify-content:space-between;
  padding:10px 6px;border-bottom:1px dashed #1b2432;cursor:default;}
.list li:last-child{border-bottom:none;}
.clickable:hover{background:rgba(255,255,255,.05);cursor:pointer;}

.chart{width:100%;height:300px;}

.tabs{display:flex;gap:8px;}
.tab{background:#0f1520;color:#eaecef;border:1px solid #233047;
  border-radius:10px;padding:8px 12px;cursor:pointer;}
.tab.active{border-color:#2962ff;box-shadow:0 0 0 1px #2962ff inset;}
.chart-heat{ height:420px; width:900px} /* 原 chart 是 300px，热力图更高一些更清晰 */
</style>
