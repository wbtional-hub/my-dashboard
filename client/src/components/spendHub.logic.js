// client/src/components/spendHub.logic.js
import { reactive, computed } from 'vue'
import * as echarts from 'echarts'
import axios from 'axios'

export function useSpendHub(){
  /* ========== 全局响应数据 ========== */
  const data = reactive({
    openingBalance: 0,
    monthBudget: 0,
    bills: [],
    categories: []
  })
  const ui = reactive({ showSettings:false })

  /* ========== API ========== */
  const api = {
        // 编辑 / 批删
    async updateTxn(id, payload){ await axios.put(`/api/spend/txns/${id}`, payload) },
    async deleteTxns(ids){ await axios.post('/api/spend/txns/batch-delete', { ids }) },

    // 搜索
    async searchTxns(q){ const { data } = await axios.get('/api/spend/txns/search', { params:q }); return data||[] },

    // CSV
    exportCSV(){ window.location.href = '/api/spend/txns/export-csv' },
    async importCSV(rows){ await axios.post('/api/spend/txns/import-csv', { rows }) },

    // 拆分 / 转账
    async splitTxn(base, parts){ const { data } = await axios.post('/api/spend/txns/split', { base, parts }); return data },
    async transfer(payload){ const { data } = await axios.post('/api/spend/transfer', payload); return data },

    // 月度类别预算
    async getCatBudget(month_key){ const { data } = await axios.get('/api/spend/cat-budget', { params:{ month_key } }); return data||[] },
    async saveCatBudget(month_key, items){ await axios.put('/api/spend/cat-budget', { month_key, items }) },

    // 账单日历
    async billCalendar(month_key){ const { data } = await axios.get('/api/spend/bills/calendar', { params:{ month_key } }); return data||[] },

    // 模板
    async listTemplates(){ const { data } = await axios.get('/api/spend/templates'); return data||[] },
    async createTemplate(t){ const { data } = await axios.post('/api/spend/templates', t); return data },
    async deleteTemplate(id){ await axios.delete(`/api/spend/templates/${id}`) },

    // ✅ 只读汇总：opening/income/expense/month_budget（不写库）
    async getSummary(month_key){
      const { data } = await axios.get('/api/spend/summary', { params:{ month_key } })
      return data
    },

    // 类别名（联想）
    async listCategoryNames(kind){
      const { data } = await axios.get('/api/spend/categories/names', { params: { kind } })
      return Array.isArray(data) ? data : []
    },
    // 确保类别存在/升级 both（幂等）
    async ensureCategory(name, kind){ await axios.post('/api/spend/categories/ensure', { name, kind }) },

    // 账户设置（期初/预算）
    async getAccount(month_key){ const { data } = await axios.get('/api/spend/account', { params:{ month: month_key } }); return data },
    async saveAccount(payload){ await axios.put('/api/spend/account', payload) },

    // 类别维护
    async listCategories(){ const { data } = await axios.get('/api/spend/categories'); return data || [] },
    async upsertCategory(c){ if (c.id){ await axios.put(`/api/spend/categories/${c.id}`, c); return { id:c.id } } const { data } = await axios.post('/api/spend/categories', c); return data },
    async deleteCategory(id){ await axios.delete(`/api/spend/categories/${id}`) },

    // 账单
    async listBills(){ const { data } = await axios.get('/api/spend/bills'); return data || [] },
    async upsertBill(b){ if (b.id){ await axios.put(`/api/spend/bills/${b.id}`, b); return { id:b.id } } const { data } = await axios.post('/api/spend/bills', b); return data },
    async deleteBill(id){ await axios.delete(`/api/spend/bills/${id}`) },
    async findBillByName(name){ const { data } = await axios.get('/api/spend/bills/find', { params:{ name } }); return data },

    // 交易
    async listTxns(from, to){ const { data } = await axios.get('/api/spend/txns', { params:{ from, to } }); return data || [] },
    async createTxn(t){ const { data } = await axios.post('/api/spend/txns', t); return data },
    async deleteTxn(id){ await axios.delete(`/api/spend/txns/${id}`) },

    // 统计
    async monthlySeries(n=6){ const { data } = await axios.get('/api/spend/monthly', { params:{ months:n }}); return (data||[]).map(r=>({ month:r.month_key, value:Number(r.expense||0) })) },
    async catStatsThisMonth(){ const { data } = await axios.get('/api/spend/cat-this-month'); return (data||[]).map(r=>({ name:r.category, value:Number(r.total||0) })) },

    // 前端辅助：日累计曲线
    dailyCumSeries(list){
      const m = new Map()
      for(const t of list){
        if(t.type!=='expense') continue
        const d = String(t.ts).slice(0,10)
        m.set(d, (m.get(d)||0) + Number(t.amount||0))
      }
      let run=0
      return [...m.keys()].sort().map(k=>{ run+=m.get(k); return { date:k, value:run } })
    }
  }

  /* ========== 日期工具 ========== */
  function pad(n){ return (n<10?'0':'')+n }
  function monthKey(d){ return `${d.getFullYear()}-${pad(d.getMonth()+1)}` }

  const dateUtil = {
    monthKey,
    title(from,to){ return `${from} ~ ${to}` },
    quickRange(flag){
      const now = new Date()
      const y = now.getFullYear(), m = now.getMonth()
      const first = (Y,M)=> new Date(Y,M,1)
      const last  = (Y,M)=> new Date(Y,M+1,0)
      const iso = d => d.toISOString().slice(0,10)
      let s,e
      switch(flag){
        case 'this-month': s=first(y,m);   e=last(y,m);   break
        case 'last-month': s=first(y,m-1); e=last(y,m-1); break
        case 'last-3m':   s=first(y,m-2);  e=last(y,m);   break
        case 'half-year': s=first(y,0);    e=last(y,5);   break
        case 'this-year': s=first(y,0);    e=last(y,11);  break
        default:          s=first(y,m);    e=last(y,m)
      }
      return { start: iso(s), end: iso(e) }
    },
    daysLeftThisMonth(){
      const today = new Date(); const end = new Date(today.getFullYear(), today.getMonth()+1, 0)
      return Math.max(1, Math.ceil((end - today) / (1000*60*60*24)) + 1)
    }
  }

  /* ========== KPI（预算/进度等仍基于你当前口径） ========== */
  function kpi({ data, txns }){
    const totalIncomeAll = computed(()=> txns.value.filter(t=>t.type==='income').reduce((s,t)=>s+Number(t.amount||0),0))
    const totalExpenseAll = computed(()=> txns.value.filter(t=>t.type==='expense').reduce((s,t)=>s+Number(t.amount||0),0))
    // nowCash 值在页面里已改用服务端 summary，这里保留以防其他地方需要
    const nowCash = computed(()=> (data.openingBalance||0) + totalIncomeAll.value - totalExpenseAll.value)

    const monthVarSpent = computed(()=> txns.value.filter(t=>t.type==='expense' && !t.essential).reduce((s,t)=>s+Number(t.amount||0),0))

    function isBillDueThisMonth(b, refDate = new Date()){
      const m = refDate.getMonth() + 1
      const cycle = b.cycle || 'monthly'
      if (cycle === 'monthly') return true
      const anchor = Number(b.anchor_month || 1)
      if (cycle === 'yearly') return m === anchor
      if (cycle === 'quarterly') {
        const delta = (m - anchor + 12) % 12
        return delta % 3 === 0
      }
      return true
    }
    function committedAccrualMonthly(bills){
      let sum = 0
      for (const b of (bills||[])) {
        const amt = Number(b.amount || 0)
        const cycle = b.cycle || 'monthly'
        if (cycle === 'monthly') sum += amt
        else if (cycle === 'quarterly') sum += amt / 3
        else if (cycle === 'yearly') sum += amt / 12
      }
      return Math.round(sum)
    }
    function committedDueThisMonth(bills, refDate = new Date()){
      let sum = 0
      for (const b of (bills||[])) { if (isBillDueThisMonth(b, refDate)) sum += Number(b.amount || 0) }
      return Math.round(sum)
    }

    const totalBillsAccrual = computed(()=> committedAccrualMonthly(data.bills))
    const totalBillsDueThisMonth = computed(()=> committedDueThisMonth(data.bills))

    const allocatable = computed(()=> Math.max(0, (data.monthBudget||0) - totalBillsAccrual.value - monthVarSpent.value))
    const billPct = computed(()=> Math.min(100, Math.round(totalBillsAccrual.value / Math.max(1, data.monthBudget||0) * 100)))
    const varPct  = computed(()=> Math.min(100, Math.round(monthVarSpent.value / Math.max(1, data.monthBudget||0) * 100)))

    const daysLeft = computed(()=> dateUtil.daysLeftThisMonth())
    const varDailyForecast = computed(()=> Math.max(0, Math.round(allocatable.value / Math.max(1, daysLeft.value))))
    const remainingBill = computed(()=> Math.max(0, totalBillsDueThisMonth.value - 0))
    const monthRemainForecast = computed(()=> remainingBill.value + varDailyForecast.value * daysLeft.value)

    const allocCls = computed(()=> allocatable.value<=0 ? 'neg big-strong' : (allocatable.value < (data.monthBudget||0)*0.1 ? 'warn' : 'pos'))
    const forecastCls = computed(()=> monthRemainForecast.value > allocatable.value ? 'neg' : 'pos')

    return {
      totalIncomeAll, totalExpenseAll, nowCash,
      monthVarSpent, totalBills: totalBillsAccrual,
      allocatable, billPct, varPct,
      remainingBill, daysLeft, varDailyForecast, monthRemainForecast,
      allocCls, forecastCls
    }
  }

  /* ========== 图表 ========== */
  const charts = {
    renderPie(el, rows){
      if(!el) return
      const c = echarts.init(el)
      c.setOption({
        tooltip:{ trigger:'item' },
        series:[{
          type:'pie', radius:['45%','70%'], avoidLabelOverlap:false,
          label:{ show:false },
          emphasis:{ label:{ show:true, fontSize:16, formatter:'{b}\n¥{c}' } },
          data: rows
        }]
      })
      return c
    },
    renderBar(el, rows){
      if(!el) return
      const c = echarts.init(el)
      c.setOption({
        tooltip:{},
        grid:{ left:30, right:10, top:20, bottom:30 },
        xAxis:{ type:'category', data: rows.map(r=>r.month) },
        yAxis:{ type:'value' },
        series:[{ type:'bar', data: rows.map(r=>r.value), barWidth:'50%' }]
      })
      return c
    },
    renderLine(el, rows){
      if(!el) return
      const c = echarts.init(el)
      c.setOption({
        tooltip:{ trigger:'axis' },
        grid:{ left:30, right:10, top:20, bottom:30 },
        xAxis:{ type:'category', data: rows.map(r=>r.date) },
        yAxis:{ type:'value' },
        series:[{ type:'line', data: rows.map(r=>r.value), smooth:true }]
      })
      return c
    }
  }

  return { data, ui, api, charts, dateUtil, kpi }
}
