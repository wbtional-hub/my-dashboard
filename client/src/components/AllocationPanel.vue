<template>
  <section class="card alloc">
    <div class="card-head">
      <div>
        <div class="h">占比视图</div>
        <div class="s">两张大模块：板块占比 + 个股占比（不堆卡片）</div>
      </div>
    </div>

    <div class="alloc-grid">
      <div class="subcard">
        <div class="subhead">
          <div class="h2">板块占比</div>
          <div class="s2">按市值汇总 · Top8 列表</div>
        </div>

        <div class="subbody two">
          <div class="chart" ref="sectorRef"></div>

          <div class="toplist">
            <div class="row head">
              <span>板块</span><span>占比</span><span>盈亏</span>
            </div>
            <div class="row" v-for="x in sectorTop" :key="x.name">
              <span class="name" :title="x.name">{{ x.name }}</span>
              <span class="mono">{{ fmtPct(x.weight) }}</span>
              <span class="mono" :class="x.pnl>=0?'pos':'neg'">{{ fmtMoney(x.pnl) }}</span>
            </div>
          </div>
        </div>
      </div>

      <div class="subcard">
        <div class="subhead">
          <div class="h2">个股占比</div>
          <div class="s2">按市值 · Top12</div>
        </div>

        <div v-if="isMobile" class="mobileTop">
          <div class="row head">
            <span>股票</span><span>占比</span><span>盈亏%</span>
          </div>
          <div class="row" v-for="x in stockTop" :key="x.stock_code">
            <span class="name" :title="x.stock_name">{{ x.stock_name }} <i>{{ x.stock_code }}</i></span>
            <span class="mono">{{ fmtPct(x.weight) }}</span>
            <span class="mono" :class="x.pnlPct>=0?'pos':'neg'">{{ fmtPct(x.pnlPct) }}</span>
          </div>
        </div>

        <div v-else class="chart big" ref="stockRef"></div>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted, onUnmounted, watch, ref, nextTick } from 'vue'
import * as echarts from 'echarts'

const props = defineProps({
  holdings: { type: Array, default: () => [] },
  isMobile: { type: Boolean, default: false }
})

const sectorRef = ref(null)
const stockRef  = ref(null)
let sectorChart = null
let stockChart  = null
const num = (v,d=0)=> Number.isFinite(Number(v)) ? Number(v) : d

const sectorAgg = computed(()=>{
  const mp = new Map()
  let total = 0
  for(const r of props.holdings){
    const mv = num(r.marketValue,0)
    total += mv
    const key = r.sector || '未分类'
    const cur = mp.get(key) || { name:key, mv:0, pnl:0 }
    cur.mv += mv
    cur.pnl += num(r.pnlAmt,0)
    mp.set(key, cur)
  }
  const arr = Array.from(mp.values()).map(x=>({
    name:x.name,
    mv:x.mv,
    pnl:x.pnl,
    weight: total ? x.mv/total : 0
  })).sort((a,b)=>b.mv-a.mv)
  return { total, arr }
})

const sectorTop = computed(()=> sectorAgg.value.arr.slice(0,8))
const stockTop = computed(()=>{
  return props.holdings
    .slice()
    .sort((a,b)=> num(b.marketValue,0)-num(a.marketValue,0))
    .slice(0,12)
})

function fmtPct(v){ const n=Number(v); return Number.isFinite(n) ? (n*100).toFixed(2)+'%' : '-' }
function fmtMoney(v){
  const n=Number(v); if(!Number.isFinite(n)) return '-'
  const a=Math.abs(n)
  if(a>=1e8) return (n/1e8).toFixed(2)+'亿'
  if(a>=1e4) return (n/1e4).toFixed(2)+'万'
  return n.toFixed(2)
}

function renderSector(){
  if(!sectorRef.value) return
  if(!sectorChart) sectorChart = echarts.init(sectorRef.value)
  const total = sectorAgg.value.total || 1
  const data = sectorAgg.value.arr.slice(0,12).map(x=>({ name:x.name, value:x.mv }))
  sectorChart.setOption({
    tooltip:{ trigger:'item', formatter:(p)=>`${p.name}<br/>市值：${fmtMoney(p.value)}<br/>占比：${fmtPct(p.value/total)}` },
    series:[{
      type:'pie',
      radius:['58%','82%'],
      label:{ show:true, formatter:(p)=>`${p.name}\n${fmtPct(p.value/total)}` },
      data
    }]
  }, true)
}

function renderStock(){
  if(props.isMobile) return
  if(!stockRef.value) return
  if(!stockChart) stockChart = echarts.init(stockRef.value)

  const data = props.holdings.map(r=>({
    name: `${r.stock_name}\n${r.stock_code}`,
    value: num(r.marketValue,0),
    pnlPct: num(r.pnlPct,0)
  }))

  stockChart.setOption({
    tooltip:{ formatter:(p)=> {
      const d=p.data||{}
      return `${(d.name||'').replace('\n',' ')}<br/>市值：${fmtMoney(d.value)}<br/>盈亏%：${fmtPct(d.pnlPct)}`
    }},
    series:[{
      type:'treemap',
      roam:false,
      nodeClick:false,
      label:{ show:true, formatter:'{b}' },
      itemStyle:{ borderWidth:2, gapWidth:2 },
      data
    }]
  }, true)
}

function resize(){ sectorChart && sectorChart.resize(); stockChart && stockChart.resize() }

onMounted(async ()=>{
  await nextTick()
  renderSector(); renderStock()
  window.addEventListener('resize', resize, { passive:true })
})

watch(()=>props.holdings, async ()=>{
  await nextTick()
  renderSector(); renderStock()
}, { deep:true })

watch(()=>props.isMobile, async ()=>{
  await nextTick()
  if(stockChart){ stockChart.dispose(); stockChart=null }
  renderStock(); resize()
})

onUnmounted(()=>{
  window.removeEventListener('resize', resize)
  sectorChart && sectorChart.dispose(); sectorChart=null
  stockChart && stockChart.dispose(); stockChart=null
})
</script>
