<template>
  <div class="card alist">
    <div class="card-head">
      <div>
        <div class="h">动作清单</div>
        <div class="s">把每只股票收敛为“下一步动作”（支持：长线/短线切换）</div>
      </div>
    </div>
<!-- ✅ 即时操作汇总（不含条件单） -->
<div class="instant-card" v-if="instantList.length">
  <div class="instant-head">
    <div class="ih">
      <div class="t">⚡ 即时操作（不含条件单）</div>
      <div class="s">只展示“现在就该做”的动作；条件单留在单票详情里</div>
    </div>
    <span class="pillTag">{{ instantList.length }} 条</span>
  </div>

  <div class="instant-list">
    <div
      class="instant-row"
      v-for="r in instantList"
      :key="r.stock_code"
      @click="$emit('openDetail', r)"
    >
      <div class="left">
        <div class="nm">
          <b>{{ r.stock_name }}</b>
          <span class="code">{{ r.stock_code }}</span>
          <span class="sector">{{ r.sector || '未分类' }}</span>
        </div>
        <div class="op">
          <span class="badge2" :class="r._instantTone">{{ r._instantTag }}</span>
          <span class="txt">{{ r._instantText }}</span>
        </div>
        <div class="meta">
          <span class="m">持仓 {{ r.position }} 股</span>
          <span class="m">底仓 {{ r.base_shares || 0 }} 股</span>
          <span class="m">锚定 {{ r.core_shares || 0 }} 股</span>
        </div>
      </div>

 
    </div>
  </div>
</div>

    <div class="group" v-for="g in groups" :key="g.key">
      <div class="ghead" @click="toggleGroup(g.key)">
        <div style="display:flex;align-items:center;gap:10px;">
          <span class="badge" :class="badgeCls(g.key)">{{ g.title }}</span>
          <span class="cnt">{{ g.list.length }} 只</span>
        </div>
        <div style="display:flex;align-items:center;gap:12px;">
          <span class="muted">{{ openMap[g.key] ? '展开' : '收起' }}</span>
          <span class="arrow" :class="{ open: openMap[g.key] }"></span>
        </div>
      </div>

      <div class="glist" v-if="openMap[g.key]">
        <div v-if="!g.list.length" class="empty">暂无</div>

        <div
          class="rrow"
          v-for="r in g.list"
          :key="r.stock_code"
          @click="$emit('openDetail', r)"
        >
          <div class="r1">
  <!-- 第一行：名称/分类/报价 + 右侧按钮 -->
  <div class="row-top">
    <div class="nm">
      <b>{{ r.stock_name }}</b>
      <span class="code">{{ r.stock_code }}</span>
      <span class="sector">{{ r.sector || '未分类' }}</span>

      <!-- ✅ 现价/成本：紧跟“分类”后面 -->
      <span class="px">
        现价
        <b :class="priceCls(r)">
          {{ fmtPrice(r.currentPrice) }}
          <span class="sub">（{{ fmtChgPct(r) }}）</span>
        </b>
        <span class="sep">/</span>
        成本
        <b :class="costCls(r)">
          {{ fmtPrice(r.cost_price) }}
          <span class="sub">（{{ fmtPnlPct(r.pnlPct) }}）</span>
        </b>
      </span>
    </div>

    <!-- ✅ 按钮区：紧跟右侧对齐 -->
    <div class="ops" @click.stop>
      <!-- 短线/长线切换 -->
      <div class="modeSwitch">
        <span class="mLab" :class="{ on: modeOf(r)==='SHORT' }">短线</span>
        <label class="switch">
          <input
            type="checkbox"
            :checked="modeOf(r)==='SHORT'"
            @change="onModeChange(r, $event)"
          />
          <span class="slider"></span>
        </label>
        <span class="mLab" :class="{ on: modeOf(r)==='LONG' }">长线</span>
      </div>

      <!-- 风险切换 -->
      <div class="riskSwitch">
        <span class="mLab" :class="{ on: riskOf(r)==='FAST' }">激进</span>
        <label class="switch">
          <input
            type="checkbox"
            :checked="riskOf(r)==='FAST'"
            @change="onRiskChange(r, $event)"
          />
          <span class="slider"></span>
        </label>
        <span class="mLab" :class="{ on: riskOf(r)==='SAFE' }">稳健</span>
      </div>
    </div>
  </div>

  <!-- 第二行：提示区（自动换行） -->
  <div class="row-hint">
    <!-- 换手预警 -->
    <span
      v-if="r.turnoverAlert"
      class="taBadge"
      :class="taCls(r.turnoverAlert)"
      :title="taTitle(r.turnoverAlert)"
    >
      换手预警 · {{ taText(r.turnoverAlert) }}
    </span>

    <span class="a" :class="actionTone(r.actionGroup)">{{ r.actionTitle }}</span>
    <span class="why">{{ r.actionReason }}</span>
  </div>
</div>


          <div class="r2">
            <span class="pill mid">占比 {{ fmtPct(r.weight) }}</span>
            <span class="pill" :class="r.pnlPct>=0?'pos':'neg'">盈亏 {{ fmtPct(r.pnlPct) }}</span>

            <!-- 结构/热度/保护线等简化 chips -->
            <span
              v-for="(c, idx) in (r.chips || [])"
              :key="idx"
              class="chip"
              :class="c.tone || 'mid'"
            >{{ c.text }}</span>
          </div>

          <!-- 做T：降成本不下车 -->
          <div v-if="r.tPlan" class="tbar" style="margin-top:10px;">
            <div class="tbar-top">
              <div class="tbar-left">
                <span class="tchip" :class="r.tPlan.tone || 'warn'">做T</span>
                <span class="tchip mid">{{ r.tPlan.tag }}</span>
                <span class="tt">{{ r.tPlan.title }}</span>
              </div>

              <div class="tbar-right">
                <span class="tp" :class="r.tPlan.tone || 'warn'">T仓位 {{ Math.round((r.tPlan.rollPct || 0) * 100) }}%</span>
                <span class="ts">区间 {{ fmtPrice(r.tPlan.band?.lo) }} ～ {{ fmtPrice(r.tPlan.band?.hi) }}</span>
              </div>
            </div>

            <div class="tbar-rule">
              <div v-for="(s, i) in (r.tPlan.steps || [])" :key="i">• {{ s }}</div>
              <div v-if="(r.tPlan.warn || []).length" style="margin-top:6px;">
                <div v-for="(w, j) in (r.tPlan.warn || [])" :key="'w'+j">⚠️ {{ w }}</div>
              </div>
            </div>
          </div>

          <!-- ✅直观下单卡：放在做T卡片下面 -->
<div v-if="r.tPlan" class="torder-card">
  <div class="torder-head">
    <span class="torder-title">✅ 直观下单（照做即可）</span>
    <span class="torder-mode" :class="orderPack(r).modeClass">
      {{ orderPack(r).modeText }}
    </span>
  </div>

  <!-- ✅ 仓位摘要：标题下面、两条指令上面 -->
  <div class="tpos-box" v-if="posBox(r)">
    <div class="tpos-row">
      <span class="k">持仓</span><b class="v">{{ posBox(r).pos }}</b><span class="u">股</span>
      <span class="sep">·</span>
      <span class="k">锚定</span><b class="v">{{ posBox(r).core }}</b><span class="u">股</span>
      <span class="sep">·</span>
      <span class="k">底仓</span><b class="v">{{ posBox(r).base }}</b><span class="u">股</span>
      <span class="sep">·</span>
      <span class="k">浮动</span><b class="v">{{ posBox(r).float }}</b><span class="u">股</span>
    </div>

    <div class="tpos-row sub">
      <span class="k">本次卖</span><b class="v">{{ posBox(r).sellQty }}</b><span class="u">股</span>
      <span class="k2">→ 卖后</span><b class="v">{{ posBox(r).afterSell }}</b><span class="u">股</span>

      <span class="sep">|</span>

      <span class="k">本次买</span><b class="v">{{ posBox(r).buyQty }}</b><span class="u">股</span>
      <span class="k2">→ 买后</span><b class="v">{{ posBox(r).afterBuy }}</b><span class="u">股</span>

      <span class="tip" :class="posBox(r).riskClass">{{ posBox(r).riskText }}</span>
    </div>
  </div>

  <div class="torder-lines">
    <div
      v-for="(o,idx) in orderPack(r).orders"
      :key="idx"
      class="torder-line"
      :class="o.side"
    >
      <span class="tag">{{ o.side === 'SELL' ? '卖' : '买' }}</span>
      <span class="txt">{{ o.text }}</span>


    </div>
  </div>
</div>



        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue'

import { getStrategyMode, setStrategyMode, getRiskStyle, setRiskStyle } from './positionCockpit.logic'

import {
  accountCash, setAccountCash,
  accountDebt, setAccountDebt,   // ✅ 新增
  resetHwm,                      // ✅ 新增
  accountRisk, accountDdPct
} from './positionCockpit.logic' // 你实际路径按你的来

// 现金输入（你原来怎么写就保留）
const cashInput = ref(accountCash.value)
watch(accountCash, v => { cashInput.value = v })
function onCashInput(){
  setAccountCash(cashInput.value)
}

// ✅ 融资负债输入（新增）
const debtInput = ref(accountDebt.value)
watch(accountDebt, v => { debtInput.value = v })
function onDebtInput(){
  setAccountDebt(debtInput.value)
}
// ✅ A股整手
function roundLotDown(x){
  const n = Math.floor(Number(x) || 0)
  return Math.floor(n / 100) * 100
}

/**
 * ✅ 生成“即时操作”（不含条件单）
 * 只给出“现在立刻执行”的动作，不写触发价。
 */
function buildInstantOp(r){
  const pos  = Math.max(0, Number(r?.position || 0))
  const base = Math.max(0, Number(r?.base_shares ?? 0))
  const core = Math.max(0, Number(r?.core_shares ?? 0))

  // 1) 账户风控最高优先：STOP/RED
  // 你的 overlay 会把 actionTitle 写成 STOP/保命...，这里用关键词判断即可
  const t = String(r?.actionTitle || '')
  const reason = String(r?.actionReason || '')

  const isStop = /STOP|硬闸|保命|强制降风险|回撤/.test(t + reason)

  if(isStop){
    // 建议：降到“底仓”（有底仓就留底仓，没有就清到0）
    const target = base > 0 ? base : 0
    const sellQty = roundLotDown(Math.max(0, pos - target))
    const tag = sellQty > 0 ? `立即减仓 ${sellQty} 股` : `立即检查仓位`
    return {
      tag,
      tone: 'neg',
      text: base > 0
        ? `账户风控触发：先把仓位降到“底仓(${base}股)”附近`
        : `账户风控触发：建议先把风险仓位降下来（底仓未设置）`,
      copy: sellQty > 0
        ? `${r.stock_name}：立即减仓 ${sellQty} 股（风控触发，目标底仓${base}）`
        : `${r.stock_name}：账户风控触发，立即检查并降风险`
    }
  }

  // 2) 跌破保护线/需要退出类（你 pack 里 actionTitle 会写“减仓/退出”）
  const isExit = /减仓|退出|破位|跌破|防套/.test(t + reason)
  if(isExit){
    // 策略：不动底仓，先把“非底仓部分”减掉
    const sellable = Math.max(0, pos - base)
    const sellQty = roundLotDown(sellable)
    return {
      tag: sellQty > 0 ? `立即减仓 ${sellQty} 股` : `立即风险确认`,
      tone: 'warn',
      text: base > 0
        ? `破位/风险：先减掉非底仓，保留底仓(${base}股)`
        : `破位/风险：底仓未设置，优先减仓降低回撤`,
      copy: sellQty > 0
        ? `${r.stock_name}：立即卖出 ${sellQty} 股（破位风险，保留底仓${base}）`
        : `${r.stock_name}：破位风险，立即确认是否需要退出`
    }
  }

  // 3) 其他 need（比如“系统下跌：减仓防守/砍最弱”）
  const isSystem = /系统下跌|板块转弱|防守|砍最弱/.test(t + reason)
  if(isSystem){
    // 给一个保守的“先降一档”建议：减掉浮动仓的一半（不报条件价）
    const floatS = core > base ? (core - base) : Math.max(0, pos - base)
    const sellQty = roundLotDown(floatS * 0.5)
    return {
      tag: sellQty > 0 ? `立即减仓 ${sellQty} 股` : `立即防守`,
      tone: 'warn',
      text: `系统/板块转弱：先减一档，降低回撤暴露`,
      copy: sellQty > 0
        ? `${r.stock_name}：立即减仓 ${sellQty} 股（系统转弱先防守）`
        : `${r.stock_name}：系统转弱，立即进入防守模式`
    }
  }

  // 不属于“立刻做”的，不收录
  return null
}

/**
 * ✅ 即时操作列表：只从 need 组里筛选出“现在就该做”的
 * （你也可以扩展：watch 里某些也进入 instant）
 */
const instantList = computed(()=>{
  const list = Array.isArray(props.holdings) ? props.holdings : []
  const needList = list.filter(r => r.actionGroup === 'need' && Number(r.position || 0) > 0)

  const out = []
  for(const r of needList){
    const op = buildInstantOp(r)
    if(!op) continue
    out.push({
      ...r,
      _instantTag: op.tag,
      _instantTone: op.tone,     // neg/warn/mid/pos
      _instantText: op.text,
      _instantCopy: op.copy
    })
  }

  // 排序：更危险的在前
  const rank = { neg:0, warn:1, mid:2, pos:3 }
  out.sort((a,b)=> (rank[a._instantTone] ?? 9) - (rank[b._instantTone] ?? 9))
  return out
})

// ✅ 回撤文案（如果你已有就不用加）
const ddText = computed(()=> `${(Number(accountDdPct.value||0)*100).toFixed(2)}%`)

function riskOf(r){
  return getRiskStyle(r.stock_code) // 'SAFE'|'FAST'
}

function onRiskChange(r, ev){
  const checked = !!ev?.target?.checked
  // checked=true -> FAST（激进）；false -> SAFE（稳健，默认）
  setRiskStyle(r.stock_code, checked ? 'FAST' : 'SAFE')
}

const props = defineProps({
  holdings: { type: Array, default: ()=>[] }
})
defineEmits(['openDetail'])

const openMap = reactive({
  need: true,
  watch: true,
  hold: true,
  none: false
})

function toggleGroup(k){
  openMap[k] = !openMap[k]
}

function badgeCls(k){
  if(k==='need') return 'need'
  if(k==='watch') return 'watch'
  if(k==='hold') return 'hold'
  return 'none'
}

function actionTone(g){
  if(g==='need') return 'neg'
  if(g==='watch') return 'warn'
  if(g==='hold') return 'pos'
  return 'mid'
}

function fmtPct(v){
  const n = Number(v)
  if(!Number.isFinite(n)) return '--'
  return (n*100).toFixed(2) + '%'
}

function modeOf(r){
  return getStrategyMode(r.stock_code) // 'LONG'|'SHORT'
}

function onModeChange(r, ev){
  const checked = !!ev?.target?.checked
  // checked=true -> SHORT；false -> LONG（默认）
  setStrategyMode(r.stock_code, checked ? 'SHORT' : 'LONG')
}
function fmtPrice(v){
  const n = Number(v)
  if(!Number.isFinite(n) || n <= 0) return '--'
  return n.toFixed(2)
}

// 成本颜色：按持仓盈亏（pnlPct）
function costCls(r){
  const p = Number(r?.pnlPct)
  if(!Number.isFinite(p)) return 'mid'
  return p >= 0 ? 'pos' : 'neg'
}

// 现价颜色：优先按当日涨跌 changePct；没有就按“现价相对成本”兜底
function priceCls(r){
  const chg = Number(r?.changePct)
  if(Number.isFinite(chg) && chg !== 0){
    return chg > 0 ? 'pos' : 'neg'
  }
  const cp = Number(r?.currentPrice)
  const cost = Number(r?.cost_price)
  if(Number.isFinite(cp) && Number.isFinite(cost) && cost > 0 && cp !== cost){
    return cp > cost ? 'pos' : 'neg'
  }
  return 'mid'
}
// 盈亏百分比
function fmtPnlPct(v){
  const n = Number(v)
  if(!Number.isFinite(n)) return '--'
  const p = n * 100
  const sign = p > 0 ? '+' : ''
  return sign + p.toFixed(2) + '%'
}
function taText(a){
  if(!a) return ''
  if(typeof a === 'string') return a
  return a.text || a.label || a.message || a.level || '关注'
}

function taTitle(a){
  if(!a) return ''
  if(typeof a === 'string') return a
  const t = a.text || a.label || a.message || ''
  const v = (a.todayTurn ?? a.today ?? a.turn ?? null)
  const m = (a.mult ?? a.ratio ?? null)
  const extra = [
    v!=null ? `今日:${Number(v).toFixed(2)}%` : '',
    m!=null ? `倍数:${Number(m).toFixed(2)}x` : ''
  ].filter(Boolean).join(' ')
  return [t, extra].filter(Boolean).join(' | ')
}

function taCls(a){
  const level = (typeof a === 'object' ? (a.level || a.tone) : '') || ''
  const L = String(level).toUpperCase()
  if(L.includes('HIGH') || L.includes('NEG') || L==='RED') return 'high'
  if(L.includes('MID')  || L.includes('WARN')|| L==='YELLOW') return 'mid'
  return 'low'
}

// 现价涨跌幅：优先用 changePct；没有就用“现价相对成本”兜底
function fmtChgPct(r){
  const chg = Number(r?.changePct)
  if(Number.isFinite(chg)){
    const sign = chg > 0 ? '+' : ''
    return sign + chg.toFixed(2) + '%'
  }
  const cp = Number(r?.currentPrice)
  const cost = Number(r?.cost_price)
  if(Number.isFinite(cp) && Number.isFinite(cost) && cost > 0){
    const p = (cp / cost - 1) * 100
    const sign = p > 0 ? '+' : ''
    return sign + p.toFixed(2) + '%'
  }
  return '--'
}

const groups = computed(()=>{
  const list = Array.isArray(props.holdings) ? props.holdings : []

  const need  = list.filter(r => r.actionGroup === 'need')
  const watch = list.filter(r => r.actionGroup === 'watch')
  const hold  = list.filter(r => r.actionGroup === 'hold')
  const none  = list.filter(r => !['need','watch','hold'].includes(r.actionGroup))

  return [
    { key:'need',  title:'需要处理', list: need  },
    { key:'watch', title:'观察',     list: watch },
    { key:'hold',  title:'持有',     list: hold  },
    { key:'none',  title:'其他',     list: none  }
  ]
})
function posBox(row){
  if(!row) return null

  const pos  = Math.max(0, Number(row.position || 0))
  const base = Math.max(0, Number(row.base_shares ?? 0))
  const core = Math.max(0, Number(row.core_shares ?? 0))

  // ✅ 优先从 tPlan.shares 取本次买卖股数（这才是你策略最终算出来的）
  const sellQty = Math.max(0, Number(row?.tPlan?.shares?.sellQty ?? 0))
  const buyQty  = Math.max(0, Number(row?.tPlan?.shares?.buyQty  ?? 0))

  const afterSell = Math.max(0, pos - sellQty)
  const afterBuy  = Math.max(0, pos + buyQty)
  const floatS = Math.max(0, core - base)

  // ✅ 风险提示（极简）
  let riskText = '正常'
  let riskClass = 'ok'
  if(core <= 0 || core < base){
    riskText = '未设置锚点/底仓（请先保存一次）'
    riskClass = 'warn'
  }else if(afterSell < base){
    riskText = '触底仓风险'
    riskClass = 'stop'
  }else if(afterBuy > core){
    riskText = '超过锚点（等于加仓）'
    riskClass = 'warn'
  }

  return { pos, base, core, float: floatS, sellQty, buyQty, afterSell, afterBuy, riskText, riskClass }
}

function orderPack(row){
  const pack = row?.pack || row?.decisionPack || row || {};
  const t = row?.tPlan || pack?.tPlan || pack?.t_plan || pack?.t || {};

  // 1) 取你已经算出的上下沿 + 股数（优先用 r.tPlan.band + steps 的信息）
  const upper = Number(t?.band?.hi ?? t.sellPrice ?? t.upper ?? pack.tSellPrice);
  const lower = Number(t?.band?.lo ?? t.buyPrice  ?? t.lower ?? pack.tBuyPrice);

  // 你现在 tPlan.steps 里是文本（例如“靠近上沿31.26，卖600股”）
  // 所以卖/买股数优先从 pack 上找，没有就从 steps 文本里兜底解析
  let sellN = Number(t?.shares?.sellQty ?? 0);
let buyN  = Number(t?.shares?.buyQty  ?? 0);

  // ✅兜底：从 steps 文本里抓“卖xxx股 / 买xxx股”
  const steps = Array.isArray(t.steps) ? t.steps.join(' ') : '';
  if(!sellN){
    const m = steps.match(/卖\s*([0-9]+)\s*股/);
    if(m) sellN = Number(m[1]);
  }
  if(!buyN){
    const m = steps.match(/买\s*([0-9]+)\s*股/);
    if(m) buyN = Number(m[1]);
  }

  // 2) A股整手：100股一手（强制修正）
  const lot = 100;
  const roundLot = (x)=> Math.max(0, Math.round(Number(x||0)/lot)*lot);

  sellN = roundLot(sellN);

  // ✅关键：如果“卖600/买0”，自动对称回补
  if((!buyN || buyN <= 0) && sellN > 0) buyN = sellN;
  buyN = roundLot(buyN);

  // 3) 防守模式：后续你把 turnoverRisk 填上即可；现在先不影响正常出单
  const risk = pack.turnoverRisk || row.turnoverRisk || 'NORMAL'; // 'NORMAL' | 'HIGH'
  const isHighRisk = (risk === 'HIGH');

  const modeText  = isHighRisk ? '防守：只卖不买' : '正常：上下沿挂单';
  const modeClass = isHighRisk ? 'defend' : 'normal';

  const orders = [];

  // 4) 锚点未保存提醒（直接动作）
  const base = Number(row?.base_shares ?? pack?.baseShares ?? 0);
  const core = Number(row?.core_shares ?? pack?.coreShares ?? 0);
  if(base + core <= 0){
    orders.push({
      side:'BUY',
      text:`先保存 core/base 股数（否则回补可能不准）`,
      copy:`先保存 core/base 股数`
    });
  }

  // 5) 生成“直接下单句子”
  if(Number.isFinite(upper) && sellN > 0){
    orders.push({
      side:'SELL',
      text:`到价 ≥ ${upper.toFixed(2)} 直接卖出 ${sellN} 股`,
      copy:`卖：${upper.toFixed(2)} / ${sellN}股`
    });
  }

  if(!isHighRisk && Number.isFinite(lower) && buyN > 0){
    orders.push({
      side:'BUY',
      text:`到价 ≤ ${lower.toFixed(2)} 直接买入 ${buyN} 股（回补）`,
      copy:`买：${lower.toFixed(2)} / ${buyN}股`
    });
  }else if(isHighRisk){
    orders.push({
      side:'BUY',
      text:`今日高换手风险：不挂回补买单`,
      copy:`提示：高换手风险，今日不回补`
    });
  }

  return { modeText, modeClass, orders };
}

function copyText(s){
  if(!s) return;
  navigator.clipboard?.writeText(s);
}


</script>
