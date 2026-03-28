<template>
  <div class="bt-drawer">
    <header class="bt-hd">
      <div class="ttl">📊 回测 · HeatBoard 规则</div>
      <button class="x" @click="$emit('close')">✕</button>
    </header>

    <!-- 基本参数 -->
    <section class="bt-params">
      <div class="row">
        <label>板块</label>
        <select v-model="form.sector">
          <option value="">全部</option>
          <option v-for="s in sectors" :key="s.name" :value="s.name">{{ s.name }}</option>
        </select>
      </div>

      <div class="row">
        <label>只看持仓</label>
        <input type="checkbox" v-model="form.hasPosition" />
      </div>

      <div class="row">
        <label>买入股数</label>
        <input type="number" v-model.number="form.qty" min="1" />
      </div>

      <div class="row">
        <label>费用假设</label>
        <div class="cols">
          <input type="number" v-model.number="form.fee.bps" min="0" step="0.1" /> 佣金bp（双边）
          <input type="number" v-model.number="form.fee.tax_bps" min="0" step="0.1" /> 卖出印花税bp
          <input type="number" v-model.number="form.slip_bps" min="0" step="0.1" /> 滑点bp（双边）
        </div>
      </div>
    </section>

    <!-- 因子设置：可折叠 -->
    <details class="bt-factors" open>
      <summary class="card-head">
        <span class="card-title">⚙️ 因子设置（点击折叠/展开）</span>
      </summary>

      <!-- ⭐ :key 确保载入预设时强制刷新表单 -->
      <FactorForm
        :key="factorFormKey"
        :meta="META"
        v-model:rule="form.rule"
        :defaults="SERVER_DEFAULTS"
      />
    </details>

    <!-- 我的策略 -->
    <details class="bt-presets" open>
      <summary class="card-head">
        <span class="card-title">🧩 我的策略（{{ presets.length }}）</span>
      </summary>

      <div v-if="!presets.length" class="no-presets">
        暂无预设。可在上方调整参数后点击「保存为新预设」。
      </div>

      <table v-else class="preset-table">
        <thead>
          <tr>
            <th style="width:48%">名称</th>
            <th>Scope</th>
            <th>默认</th>
            <th>更新时间</th>
            <th style="text-align:right">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="p in presets" :key="p.id">
            <!-- 名称=加载该预设到表单 -->
            <td>
              <button class="linklike" @click="applyPreset(p.id)" title="点击应用此策略">
                {{ p.name }}
                <i v-if="p.is_default" class="tag">默认</i>
              </button>
            </td>
            <td>{{ p.scope }}</td>
            <td>{{ p.is_default ? '✓' : '' }}</td>
            <td>{{ fmtTime(p.updated_at || p.created_at) }}</td>
            <td class="ops">
              <button class="btn sm" @click="applyPreset(p.id)">应用</button>
              <button class="btn sm danger" @click="overwritePresetById(p.id)">覆盖到此预设</button>
              <button
                class="btn sm ghost"
                @click="setDefaultPreset(p.id)"
                :disabled="p.is_default===1 || p.is_default===true"
              >设为默认</button>
              <button class="btn sm danger" @click="removePresetById(p.id)">删除</button>
            </td>
          </tr>
        </tbody>
      </table>

      <!-- 保存为新预设 -->
      <div class="preset-actions">
        <input v-model="newPresetName" placeholder="预设名称 Preset name" />
        <label class="chk">
          <input type="checkbox" v-model="newPresetDefault" />
          同时设为该 scope 默认
        </label>
        <button class="btn" @click="savePreset">保存为新预设</button>
      </div>

      <div class="hint small">
        「逐因子建议」里的“应用”只会把建议值写到上面的表单，不会保存到数据库。
        如需保存，请点「保存为新预设」或「覆盖到此预设」。
      </div>
    </details>

    <section class="bt-params">
      <div class="row">
        <label>指数基准</label>
        <select v-model="form.benchmarkMode">
          <option value="auto">自动（按成分匹配）</option>
          <option value="csi1000">统一：中证1000</option>
          <option value="csi500">统一：中证500</option>
          <option value="off">关闭</option>
        </select>
      </div>

      <div class="ops">
        <button class="btn ghost" :disabled="starting || running" @click="start" :aria-busy="starting">开始回测</button>
        <button class="btn ghost" :disabled="!running" @click="stop">停止</button>
        <button class="btn ghost" @click="ping">测试后端</button>
        <button class="btn ghost" :disabled="!done" @click="downloadCsv">导出CSV</button>
      </div>

      <div class="prog" v-if="progress.total>0">
        <div class="bar"><i :style="{width: pctStr}"></i></div>
        <div class="txt">{{progress.done}} / {{progress.total}} · {{(progress.elapsedMs/1000).toFixed(1)}}s</div>
      </div>
    </section>

    <!-- 顶部 KPI -->
    <section class="bt-kpis" v-if="summary">
      <div class="kpi"><b>{{ fmt(summary.total_return*100,2) }}%</b><span>总收益</span></div>
      <div class="kpi"><b>{{ fmt(summary.profit_factor,2) }}</b><span>PF</span></div>
      <div class="kpi"><b>{{ fmt(summary.win_rate*100,2) }}%</b><span>胜率</span></div>
      <div class="kpi"><b>{{ fmt(summary.avg_rr,2) }}</b><span>盈亏比</span></div>
      <div class="kpi"><b>{{ fmt(summary.max_dd*100,2) }}%</b><span>最大回撤</span></div>
      <div class="kpi"><b>{{ summary.trades }}</b><span>交易笔数</span></div>
    </section>

    <!-- 逐因子建议 -->
    <section class="bt-advice" v-if="factorAdvice.length">
      <h4>逐因子建议 Per-factor Suggestions</h4>
      <table>
        <thead>
          <tr><th>因子</th><th>调整</th><th>说明</th><th>动作</th></tr>
        </thead>
        <tbody>
          <tr v-for="(a,idx) in factorAdvice" :key="idx">
            <td><b>{{a.label}}</b><div class="subk">{{a.key}}</div></td>
            <td>{{a.change}}</td>
            <td class="hint">{{a.reason}}</td>
            <td><button class="btn ghost" @click="applySingleAdvice(a)">应用</button></td>
          </tr>
        </tbody>
      </table>
      <div class="advice-ops">
        <button class="btn" @click="applyAllAdvice">全部应用</button>
        <button class="btn ghost" @click="start">应用后回测</button>
      </div>
    </section>

    <!-- 思考卡片 -->
    <section class="bt-thoughts" v-if="analysisNotes && analysisNotes.length">
      <h4>🧠 思考卡片 Strategy Insights</h4>
      <ul class="thoughts">
        <li v-for="(t,i) in analysisNotes" :key="i">{{ t }}</li>
      </ul>
      <div class="advice-ops">
        <button class="btn ghost" @click="start">按当前建议回测</button>
      </div>
    </section>

    <!-- 其他分析 -->
    <section class="bt-analysis" v-if="loss">
      <h4>分析</h4>
      <div>总笔数：{{ loss.totalTrades || 0 }}；亏损笔数：{{ loss.lossTrades || 0 }}</div>
      <div v-if="loss.byCategory">
        <b>亏损分类：</b>
        <ul>
          <li v-for="(v,k) in loss.byCategory" :key="k">{{k}}：{{v}}</li>
        </ul>
      </div>
      <div v-if="Array.isArray(loss.suggestions) && loss.suggestions.length">
        <b>建议：</b>
        <ul>
          <li v-for="(s,i) in loss.suggestions" :key="i">{{s}}</li>
        </ul>
      </div>
    </section>

    <!-- Toast 容器（固定右上） -->
    <div class="toast-wrap">
      <div v-for="n in notices" :key="n.id" class="toast" :class="n.type">{{ n.text }}</div>
    </div>
  </div>
</template>

<script setup>
import { ref, nextTick } from 'vue'
import { useBacktestPanel } from './BacktestPanel.logic.js'
import FactorForm from './FactorForm.vue'
import { notices } from '@/composables/notify.js'

const props = defineProps({
  defaultSector: { type: String, default: '' },
  hasPosition:   { type: Boolean, default: false }
})
defineEmits(['close'])

const api = useBacktestPanel(props)
const {
  sectors, form, META, SERVER_DEFAULTS,

  starting, running, done,
  progress, summary, loss, sectorRows, recentTrades,
  debug, pairs, byCodeRows,

  pctStr, fmt, fmtPct, numCls,

  ping, start, stop, downloadCsv,

  // 预设 & 建议
  scope, presets,
  newPresetName, newPresetDefault,
  loadDefault, applyPresetById, savePreset,
  removePresetById, setDefaultPreset, overwritePresetById,  // ⭐ 补充覆盖
  factorAdvice, applySingleAdvice, applyAllAdvice,

  // 思考卡片
  analysisNotes,

  // util
  fmtTime
} = api

// 本地 key：当程序化替换 form.rule 时强制重渲
const factorFormKey = ref(0)
async function applyPreset(id) {
  await applyPresetById(id)
  await nextTick()
  factorFormKey.value++
}
</script>

<style scoped src="./BacktestPanel.css"></style>

<style scoped>
.bt-factors{ margin:12px 0; padding:12px; border:1px solid #e5e7eb; border-radius:14px; background:#fff; }
.card-head{ display:flex; align-items:center; justify-content:space-between; margin-bottom:8px; cursor:pointer; }
.card-title{ font-weight:800; color:#0f172a }

/* 我的策略列表 */
.bt-presets{ margin:12px 0; padding:12px; border:1px solid #e5e7eb; border-radius:14px; background:#fff; }
.no-presets{ font-size:12px; color:#64748b }
.preset-table{ width:100%; border-collapse: collapse; font-size:12px; }
.preset-table th, .preset-table td{ border-bottom:1px dashed #e8eef7; padding:6px; }
.preset-table .ops{ text-align:right; white-space:nowrap; display:flex; gap:6px; justify-content:flex-end; align-items:center; }
.linklike{ background:transparent; border:0; color:#0f172a; font-weight:700; cursor:pointer; }
.tag{ margin-left:6px; font-size:11px; color:#4338ca; background:#eef2ff; border:1px solid #c7d2fe; border-radius:999px; padding:1px 6px }

/* 保存为新预设区域 */
.preset-actions{ display:flex; gap:10px; align-items:center; margin-top:10px; flex-wrap:wrap; }
.preset-actions input{ padding:6px 8px; border:1px solid #e2e8f0; border-radius:8px; width:220px }
.preset-actions .chk{ display:flex; align-items:center; gap:6px; font-size:12px; color:#475569 }

.btn{ padding:6px 12px; border:1px solid #cbd5e1; border-radius:10px; background:#111; color:#fff; cursor:pointer; transition:.15s ease; }
.btn:hover{ opacity:.95; transform: translateY(-0.5px); }
.btn.ghost{ background:#fff; color:#111 }
.btn.sm{ padding:4px 10px; border-radius:8px; font-size:12px }
.btn.danger{ background:#991b1b; color:#fff }

.bt-advice{ margin-top:10px; border:1px solid #e2e8f0; border-radius:12px; padding:10px; background:#fbfffc }
.bt-advice table{ width:100%; border-collapse: collapse; }
.bt-advice th, .bt-advice td{ border-bottom:1px dashed #e2e8f0; padding:6px; font-size:12px; text-align:left }
.bt-advice .subk{ font-size:11px; color:#94a3b8 }
.bt-advice .hint{ color:#475569 }
.advice-ops{ display:flex; gap:8px; margin-top:8px }

.toast-wrap{
  position: fixed; right: 16px; top: 16px; z-index: 9999;
  display: flex; flex-direction: column; gap: 8px;
}
.toast{
  min-width: 180px; max-width: 320px;
  background:#111; color:#fff; padding:8px 12px;
  border-radius: 10px; font-size: 13px; box-shadow: 0 6px 18px rgba(0,0,0,.12);
}
.toast.success{ background:#16a34a }
.toast.error{ background:#dc2626 }
.toast.info{ background:#0ea5e9 }
.hint.small{ margin-top:6px; color:#64748b; font-size:12px }
</style>
