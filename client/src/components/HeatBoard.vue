<template>
  <div class="heatboard-wrapper heatboard" :class="[{ compact: isCompact }]">
    <!-- 顶部：标题 + 过滤 + 视图切换 -->
    <header class="hb-header">
      <div class="title">🔥 热度选股</div>

      <div class="filters">
        <label>
          <span>板块：</span>
          <select v-model="selectedSector" @change="reload" aria-label="选择板块">
            <option value="">全部板块</option>
            <option v-for="sec in newSectors" :key="sec.name" :value="sec.name">
              {{ sec.name }}
            </option>
          </select>
        </label>

        <label class="chk">
          <input type="checkbox" v-model="hasPosition" @change="reload" />
          只看我的持仓
        </label>

        <button class="btn" @click="reload">按策略排序</button>
        <button class="btn" @click="btOpen = true">回测</button>
      </div>
    </header>

    <!-- 列表 -->
    <section class="hb-list">
      <div v-if="error" class="err">{{ error }}</div>
      <div v-if="loading && shown.length===0" class="loading">加载中...</div>

      <article v-for="it in shown" :key="it.code" class="hb-row" role="article">
        <!-- 顶部信息条 -->
        <div class="row-head">
          <!-- 标识簇 -->
          <div class="head-id">
            <div
              class="name"
              :title="sectorChip(it) ? `${it.name}（板块：${sectorChip(it)}）` : it.name"
            >
              <span class="stock-name">{{ it.name }}</span>
              <span v-if="sectorChip(it)" class="sector-tag">{{ sectorChip(it) }}</span>
              <span v-if="(it.percentile||0) >= 90" class="chip chip-pct">P{{ it.percentile }}</span>
            </div>
            <div class="sub">
              <span class="code">{{ it.code }}</span>
              <span class="price">￥{{ (it.price ?? 0).toFixed(3) }}</span>
              <span class="chg" :class="{ up: it.changePct > 0, dn: it.changePct < 0 }">
                {{ it.changePct>0?'+':'' }}{{ (it.changePct ?? 0).toFixed(2) }}%
              </span>
            </div>
          </div>

          <!-- 持续性（有数据时） -->
          <div class="head-stability" v-if="it.stability && it.stability.recentDays >= 3" :title="stabilityTip(it)">
            <span class="stab-label">持续性</span>
            <div class="stab-bars">
              <i v-for="n in it.stability.recentDays"
                 :key="n"
                 :class="['bar', n <= it.stability.hitDays ? 'on' : 'off']"/>
            </div>
            <span class="stab-text">{{ it.stability.hitDays }}/{{ it.stability.recentDays }} 天</span>
          </div>
        </div>

        <!-- 图形工作区 -->
        <div class="row-body">
          <!-- 1) 趋势大图（占满一行） -->
          <div class="grid-12">
            <v-chart class="trend" :option="it.ma320Option" autoresize />
          </div>

          <!-- 2) 同行：左 RS 图（7） + 右 Heat 图（5） -->
          <div class="grid-7" v-if="it.rs && it.rs.option">
            <div class="panel">
              <div class="panel-title"><span>RS（20日）</span></div>
              <v-chart class="rs-chart" :option="it.rs.option" autoresize />
            </div>
          </div>

          <div class="grid-5">
            <div class="panel">
              <div class="panel-title"><span>Heat</span></div>
              <v-chart class="heat-mini" :option="it.heatMiniOption || it.heatOption" autoresize />
            </div>
          </div>

          <!-- 3) 下方三块说明板：左 RS 说明（7）｜右 真龙头（3） + Heat 说明（2） -->
          <div class="grid-7" v-if="it.rs && it.rs.option">
            <div class="rs-info">
              <div class="rs-title">RS 说明</div>
              <div class="rs-grid">
                <div class="rs-hint">
                  基准：{{ it.rs.benchmark || 'MA320' }}（15m）。RS&gt;1 表示价格强于基准，RS&lt;1 表示弱于基准；
                  “均值(20)”为最近20日RS均值；“连强天”为最近20日里日均RS&gt;1的天数，仅作数据说明。
                </div>

                <div class="rs-line"><span class="k">当前RS</span><span class="v">{{ (it.rs.current ?? 1).toFixed(2) }}</span></div>
                <div class="rs-line"><span class="k">均值(20)</span><span class="v">{{ (it.rs.mean20 ?? 1).toFixed(2) }}</span></div>
                <div class="rs-line"><span class="k">连强天</span><span class="v">{{ it.rs.above1Days ?? 0 }}/20</span></div>
              </div>
              <div class="rs-hint">RS&gt;1 强于基准，&lt;1 弱于基准。仅作数据说明。</div>
            </div>
          </div>

          <div class="grid-5">
            <div class="heat-extras">
              <!-- 真龙头｜接地气解读 -->
              <div v-if="it._desc" class="insight-card">
                <div class="insight-head">{{ it._desc.head }}</div>
                <ul class="insight-list">
                  <li v-for="(p,idx) in it._desc.points" :key="idx">{{ p }}</li>
                </ul>
              </div>

              <!-- Heat 说明 -->
              <div class="heat-info">
                <div class="heat-title">
                  <span class="dot-green"></span><span>Heat 说明</span>
                </div>
                <div class="heat-metrics">
                  <div class="row"><span class="k">热度</span><span class="v">{{ (it.heat ?? 0).toFixed(2) }}</span></div>
                  <div class="row"><span class="k">量能系数</span><span class="v">{{ (it.volRatio ?? 0).toFixed(2) }}</span></div>
                  <div class="row">
                    <span class="k">斜率(4/8/16)</span>
                    <span class="v">
                      {{ it.slopes?.s1!=null ? it.slopes.s1.toFixed(2) : '—' }}/
                      {{ it.slopes?.s2!=null ? it.slopes.s2.toFixed(2) : '—' }}/
                      {{ it.slopes?.s3!=null ? it.slopes.s3.toFixed(2) : '—' }}
                    </span>
                  </div>
                </div>
                <div class="heat-hint">热度≈斜率加权×量能系数（0.3–2.0），用于衡量“当下有多热”。</div>
              </div>
            </div>
          </div>
        </div>
      </article>

      <div class="more-bar" v-if="hasMore && !loading">
        <button class="btn" @click="showMore">显示更多</button>
      </div>
      <div class="loading" v-if="loading && shown.length>0">更新中…</div>
    </section>

    <!-- 回测抽屉 -->
    <BacktestPanel
      v-if="btOpen"
      :default-sector="selectedSector"
      :has-position="hasPosition"
      @close="btOpen=false"
    />
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { useHeatBoard } from './heatBoard.logic'
import BacktestPanel from './BacktestPanel.vue'

const isCompact = ref(false)
const btOpen = ref(false)

const {
  newSectors, selectedSector, hasPosition,
  shown, total, loading, error, hasMore, showMore,
  fetchRank, onFiltersChanged, sectorChip, stabilityTip
} = useHeatBoard()

async function reload(){ await onFiltersChanged() }
</script>

<style scoped>
/* —— 页面框架 —— */
.heatboard-wrapper{ padding:16px; }
.hb-header{ display:flex; align-items:center; justify-content:space-between; margin-bottom:12px }
.hb-header .title{ font-size:18px; font-weight:700 }
.hb-header .filters{ display:flex; gap:12px; align-items:center; flex-wrap:wrap }
.hb-header .filters label{ display:flex; align-items:center; gap:6px; font-size:13px }
.btn{ padding:6px 12px; border:1px solid #cbd5e1; border-radius:10px; background:#111; color:#fff; cursor:pointer; transition:.15s ease; }
.btn:hover{ opacity:.92; transform: translateY(-0.5px); }

/* —— 列表卡片 —— */
.hb-list{ display:flex; flex-direction:column; gap:12px }
.hb-row{
  display:flex; flex-direction:column; gap:12px;
  background:#fcfcff; border:1px solid #e5e7eb;
  border-radius:14px; padding:12px; transition:.15s ease;
}
.hb-row:hover{ box-shadow:0 6px 18px rgba(15,23,42,.06); border-color:#e2e8f0 }

/* —— 顶部信息条 —— */
.row-head{ display:grid; grid-template-columns: 1.6fr 1.2fr auto; gap:12px; align-items:center; }
.head-id .name{ display:flex; align-items:center; gap:8px; font-weight:700; font-size:16px; color:#0f172a; line-height:1.2 }
.stock-name{ letter-spacing:.2px; }
.sector-tag{ font-size:12px; background:#f1f5f9; border:1px solid #e2e8f0; border-radius:999px; padding:2px 8px; color:#475569 }
.chip{ font-size:11px; padding:2px 6px; border-radius:999px; border:1px solid #c7d2fe; background:#eef2ff; color:#3730a3 }

.sub{ display:flex; align-items:center; gap:10px; font-size:13px; color:#334155; flex-wrap:wrap; }
.sub .price{ font-weight:700 }
.sub .chg{ position:relative; z-index:2; display:inline-flex; align-items:center; justify-content:center; padding:2px 6px; border-radius:6px; line-height:1; color:#fff; font-weight:700; flex:0 0 auto; }
.sub .chg.up{ background:#dc2626 !important } .sub .chg.dn{ background:#16a34a !important }

.head-stability{ display:flex; align-items:center; gap:8px; font-size:12px; color:#475569 }
.stab-label{ color:#64748b }
.stab-bars{ display:flex; gap:4px }
.stab-bars .bar{ width:16px; height:6px; border-radius:3px; background:#e2e8f0 }
.stab-bars .bar.on{ background:#34d399 }

/* —— 图形工作区（12列栅格） —— */
.row-body{ display:grid; grid-template-columns: repeat(12, 1fr); gap:10px; }
.grid-12{ grid-column: 1 / -1; }
.grid-7 { grid-column: 1 / span 7; }
.grid-5 { grid-column: 8 / span 5; }
.panel{ background:#fff; border:1px solid #eef2f7; border-radius:12px; padding:8px }
.panel-title{ display:flex; align-items:center; justify-content:space-between; font-size:12px; color:#475569; margin-bottom:4px }
.trend{ width:100%; height:220px }
.rs-chart{ width:100%; height:140px }
.heat-mini{ width:100%; height:120px }

/* —— 左侧 RS 说明 —— */
.rs-info{
  background:#fbfbff; border:1px solid #e8eef7; border-radius:12px; padding:10px 12px;
  display:flex; flex-direction:column; gap:8px; justify-content:center;
}
.rs-title{ font-size:12px; font-weight:700; color:#334155 }
.rs-grid{ display:grid; grid-template-columns: repeat(2, minmax(0,1fr)); column-gap:14px; row-gap:6px; }
.rs-line{ display:flex; justify-content:space-between; font-size:12px; color:#475569 }
.rs-line .k{ color:#64748b } .rs-line .v{ font-weight:700 }
.rs-hint{ font-size:11px; color:#64748b }

/* —— 右侧：真龙头 + Heat 说明 —— */
.heat-extras{
  display:grid; grid-template-columns: 3fr 2fr; gap:10px;
}
.insight-card{
  background:#ffffff; border:1px solid #e8eef7; border-radius:12px; padding:10px 12px;
}
.insight-head{ font-size:12.5px; font-weight:800; color:#0f172a; margin-bottom:6px; }
.insight-list{ margin:0; padding-left:16px; display:grid; gap:4px }
.insight-list li{ font-size:12px; color:#475569 }

/* Heat 说明（青绿系） */
.heat-info{
  background:#f7fffb; border:1px solid #e2f4ea; border-radius:12px; padding:10px 12px;
  box-shadow: 0 2px 8px rgba(16,185,129,.04);
}
.heat-title{ display:flex; align-items:center; gap:8px; font-size:12px; font-weight:700; color:#065f46; margin-bottom:6px; }
.dot-green{ width:8px; height:8px; border-radius:999px; background:linear-gradient(180deg,#86efac,#22c55e); box-shadow:0 0 0 2px rgba(34,197,94,.12); }
.heat-metrics{ display:grid; grid-template-columns: 1fr; row-gap:6px; font-size:12px; color:#334155 }
.heat-metrics .row{ display:flex; justify-content:space-between; }
.heat-metrics .k{ color:#64748b } .heat-metrics .v{ font-weight:700 }
.heat-hint{ font-size:11px; color:#64748b; margin-top:6px; border-top:1px dashed #d7ecdf; padding-top:6px }

/* 紧凑模式 */
.compact .trend{ height:180px }
.compact .rs-chart{ height:110px }
.compact .heat-mini{ height:100px }

/* 响应式：窄屏改为纵向堆叠 */
@media (max-width: 1024px){
  .grid-7{ grid-column: 1 / -1 }
  .grid-5{ grid-column: 1 / -1 }
  .heat-extras{ grid-template-columns: 1fr; }
}
@media (max-width: 768px){
  .trend{ height:180px }
  .rs-chart{ height:120px }
}

/* 状态 */
.more-bar{ display:flex; justify-content:center; margin-top:6px }
.loading, .err{ text-align:center; padding:8px 0; font-size:13px; color:#64748b }
.err{ color:#ff6b6b }
</style>
