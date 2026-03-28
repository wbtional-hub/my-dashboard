<template>
  <div class="sp-wrapper">
    <!-- 顶部：品牌 + 时间选择 -->
    <header class="sp-top">
      <div class="brand">💸 Spend Hub<small>简单记账 · 一目了然</small></div>
      <div class="range">
        <button class="btn mini" @click="reloadAll">刷新</button>
        <router-link class="btn mini ghost" to="/spendReport">📊 统计</router-link>
        <button class="btn ghost mini" @click="ui.showSettings=true">⚙️</button>
      </div>
    </header>

    <!-- 总览卡片 -->
    <section class="grid two">
      <article class="card kpi">
        <div class="kpi-title">当前余额</div>
        <div class="kpi-value pos">¥ {{ money(nowCash) }}</div>
        <div class="kpi-sub tiny">
          期初 ¥{{ money(summary.opening) }} ｜ 收入 +¥{{ money(summary.income) }} ｜ 支出 -¥{{ money(summary.expense) }}
        </div>
      </article>
      <article class="card kpi">
        <div class="kpi-title">本月总支出</div>
        <div class="kpi-value neg">¥ {{ money(summary.expense) }}</div>
        <div class="kpi-sub tiny">共 {{ txns.length }} 笔</div>
      </article>
    </section>

    <!-- 图表区 -->
    <section class="card">
      <h4>{{ curMonth }} · 支出分类占比</h4>
      <div ref="catPieRef" class="chart"></div>
    </section>

    <!-- 快速记一笔 -->
    <section class="card">
      <div class="row-head">
        <h4>快速记一笔</h4>
        <div class="quick-keys">
          <button class="btn mini" @click="draft.amount+=10">+10</button>
          <button class="btn mini" @click="draft.amount+=50">+50</button>
          <button class="btn mini" @click="draft.amount+=100">+100</button>
          <button class="btn mini ghost" @click="draft.amount=Math.max(0,draft.amount-1)">少1</button>
        </div>
      </div>

      <div class="form-row">
        <select v-model="draft.type">
          <option value="expense">支出</option>
          <option value="income">收入</option>
        </select>
        <input type="number" v-model.number="draft.amount" inputmode="decimal" placeholder="金额" />
        <input
          v-model.trim="draft.category"
          @focus="loadCatNames"
          :list="`cat-${draft.type}`"
          placeholder="类别（如 餐饮/购物）"
          autocomplete="off"
        />
        <datalist :id="`cat-${draft.type}`">
          <option v-for="name in catNameList" :key="name" :value="name"></option>
        </datalist>
      </div>
      <div class="form-row">
        <input v-model="draft.note" placeholder="备注（可选）" />
      </div>
      <button class="btn primary wide" @click="commitDraft">保存</button>
      <div v-if="warnText" class="tiny" style="margin-top:6px;color:#ff9e66;">{{ warnText }}</div>
    </section>

    <!-- 最近记录 -->
    <section class="card">
      <div class="row-head">
        <h4>{{ curMonth }} · 记录明细</h4>
        <div style="display:flex;gap:6px;">
          <button class="btn mini ghost" @click="exportJSON">导出JSON</button>
          <button class="btn mini ghost" @click="api.exportCSV()">导出CSV</button>
        </div>
      </div>
      <ul class="list">
        <li v-for="t in txns" :key="t.id">
          <div>
            <strong>{{ t.type==='expense'?'支出':'收入' }} · {{ t.category }}</strong>
            <div class="tiny">{{ fmtTime(t.ts) }} {{ t.note || '' }}</div>
          </div>
          <div style="display:flex; align-items:center; gap:6px;">
            <span :class="t.type==='expense'?'neg':'pos'">
              {{ t.type==='expense' ? '-' : '+' }}¥{{ money(t.amount) }}
            </span>
            <button class="btn mini ghost" @click="removeTxn(t)">删</button>
          </div>
        </li>
        <li v-if="!txns.length" class="tiny" style="opacity:.7;padding:12px 6px;">暂无记录</li>
      </ul>
    </section>

    <!-- 设置抽屉 -->
    <div class="drawer" :class="{open:ui.showSettings}">
      <div class="drawer-head">
        <h4>设置</h4>
        <button class="btn ghost" @click="closeSettings">✕</button>
      </div>
      <div class="drawer-body">
        <div class="form-row"><label>期初余额</label><input type="number" v-model.number="data.openingBalance" /></div>
        <div class="form-row"><label>月预算（可选）</label><input type="number" v-model.number="data.monthBudget" /></div>
      </div>
    </div>
    <div v-if="ui.showSettings" class="mask" @click="closeSettings"></div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, nextTick } from 'vue'
import * as echarts from 'echarts'
import { useSpendHub } from './spendHub.logic'
import './spendHub.css'

const { data, ui, api, charts, dateUtil } = useSpendHub()

/* 当前月份 */
const curMonth = computed(()=> dateUtil.monthKey(new Date()))

/* 汇总信息 */
const summary = reactive({ opening:0, income:0, expense:0, current:0 })
const nowCash = computed(()=> Number(summary.current ?? (summary.opening + summary.income - summary.expense)))

/* 明细记录 */
const txns = ref([])

/* 类别饼图数据 */
const catStats = ref([])

/* 类别联想 */
const catNameList = ref([])
const draft = reactive({ type:'expense', amount:0, category:'', note:'' })
const warnText = ref('')

async function loadCatNames(){
  const names = await api.listCategoryNames(draft.type)
  catNameList.value = Array.from(new Set(names.filter(Boolean)))
}

/* 记一笔 */
async function commitDraft(){
  warnText.value = ''
  if(!draft.amount || !draft.category) return
  const taboo = /(期初|存量|opening|balance)/i
  if(draft.type==='income' && taboo.test(draft.category)){
    warnText.value = '期初余额请在⚙️中维护，不要作为收入记录'
    return
  }
  await api.ensureCategory(draft.category, draft.type)
  await api.createTxn({
    type: draft.type,
    amount: draft.amount,
    category: draft.category,
    note: draft.note,
    ts: new Date().toISOString()
  })
  draft.amount=0; draft.note=''
  await reloadAll()
}

/* 删除记录 */
async function removeTxn(t){
  if(!confirm('确定删除这条记录吗？')) return
  await api.deleteTxn(t.id)
  await reloadAll()
}

/* 导出 */
async function exportJSON(){
  const blob = new Blob([JSON.stringify(txns.value,null,2)],{type:'application/json;charset=utf-8'})
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href=url; a.download=`spend_${curMonth.value}.json`; a.click()
  URL.revokeObjectURL(url)
}

/* 刷新数据 */
async function reloadAll(){
  const mk = curMonth.value
  const s = await api.getSummary(mk)
  if(s){
    summary.opening = Number(s.opening_balance||0)
    summary.income  = Number(s.income_sum||0)
    summary.expense = Number(s.expense_sum||0)
    summary.current = Number(s.current_balance||0)
  }
  txns.value = await api.listTxns()
  catStats.value = await api.catStatsThisMonth()
  await nextTick()
  charts.renderPie(catPieRef.value, catStats.value)
}

/* 设置 */
async function closeSettings(){
  ui.showSettings=false
  const mk = curMonth.value
  await api.saveAccount({
    month_key: mk,
    opening_balance: Number(data.openingBalance||0),
    month_budget: Number(data.monthBudget||0)
  })
  await reloadAll()
}

/* 初始化 */
onMounted(async()=>{
  await loadCatNames()
  await reloadAll()
})

/* 工具 */
function money(n){ return Number(n||0).toFixed(2) }
function fmtTime(iso){ return new Date(iso).toLocaleString() }

/* 图表容器 */
const catPieRef = ref(null)
</script>
