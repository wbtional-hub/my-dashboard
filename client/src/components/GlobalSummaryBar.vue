<template>
  <section class="card gsb">
    <div class="gsb-head">
      <div class="left">
        <div class="h">全局总览</div>
        <div class="s">
          {{ onlyMyPosition ? '只看持仓' : '全量列表' }}
          <span v-if="loading"> · 加载中…</span>
          <span v-else> · {{ summary.count }} 只</span>
        </div>
        <div class="err" v-if="error">{{ error }}</div>
      </div>

      <div class="right">
        <div class="tag" :class="summary.totalPnl>=0?'pos':'neg'">
          {{ summary.totalPnl>=0 ? '整体偏强' : '整体承压' }}
        </div>

        <div class="tag" :class="riskCls()">
          {{ riskText() }}
        </div>

        <div class="tag warn" v-if="summary.needAction>0">
          需处理 {{ summary.needAction }} 只
        </div>

        <div class="tag tagBtn" @click="emit('resetHwm')">重置HWM</div>
      </div>
    </div>

    <div class="gsb-profile">
      <div class="gsb-profile__title">账户概览</div>
      <div class="gsb-profile__form">
        <div class="pillInput readonly">
          <span class="lab">总资金</span>
          <span class="val">{{ fmtMoney(vOf(accountTotalCapital)) }}</span>
        </div>
        <label class="pillInput">
          <span class="lab">现金</span>
          <input v-model="cashText" inputmode="decimal" @input="emit('set-cash', cashText)" />
        </label>
        <label class="pillInput danger">
          <span class="lab">融资</span>
          <input v-model="debtText" inputmode="decimal" @input="emit('set-debt', debtText)" />
        </label>
        <label class="pillInput">
          <span class="lab">建议仓位</span>
          <input v-model="suggestedPositionText" inputmode="decimal" @input="emit('set-suggested-position', suggestedPositionText)" />
        </label>
        <label class="pillInput">
          <span class="lab">实际仓位</span>
          <input v-model="actualPositionText" inputmode="decimal" @input="emit('set-actual-position', actualPositionText)" />
        </label>
        <button class="tag tagBtn primary" :disabled="accountProfileSaving" @click="emit('save-profile')">
          {{ accountProfileSaving ? '保存中...' : '保存账户概览' }}
        </button>
      </div>
    </div>

    <div class="gsb-grid">
      <div class="stat">
        <div class="k">总市值</div>
        <div class="v">{{ fmtMoney(summary.totalMV) }}</div>
      </div>

      <div class="stat">
        <div class="k">总成本</div>
        <div class="v">{{ fmtMoney(summary.totalCost) }}</div>
      </div>

      <div class="stat" :class="summary.totalPnl>=0?'pos':'neg'">
        <div class="k">总盈亏</div>
        <div class="v">{{ fmtMoney(summary.totalPnl) }}</div>
        <div class="sub">{{ fmtPct(summary.totalPnlPct) }}</div>
      </div>

      <div class="stat">
        <div class="k">集中度</div>
        <div class="v small">Top1 {{ fmtPct(summary.top1) }}</div>
        <div class="sub">Top3 {{ fmtPct(summary.top3) }}</div>
      </div>

      <div class="stat">
        <div class="k">板块集中</div>
        <div class="v small">板块Top1 {{ fmtPct(summary.sectorTop1) }}</div>
        <div class="sub">越高越要分散</div>
      </div>

      <div class="stat" :class="riskCls()">
        <div class="k">账户风控（HWM）</div>
        <div class="v small">{{ riskText() }}</div>
        <div class="sub">
          净值 {{ fmtMoney(vOf(accountEquity)) }} · HWM {{ fmtMoney(vOf(accountHwm)) }}
        </div>
      </div>
    </div>
  </section>
</template>

<script setup>
import { ref, toRefs, watch } from 'vue'

const props = defineProps({
  summary: { type: Object, required: true },
  loading: { type: Boolean, default: false },
  error: { type: String, default: '' },
  onlyMyPosition: { type: Boolean, default: true },
  accountEquity: { type: [Number, Object], default: 0 },
  accountHwm: { type: [Number, Object], default: 0 },
  accountDdPct: { type: [Number, Object], default: 0 },
  accountRisk: { type: [String, Object], default: 'GREEN' },
  accountCash: { type: [Number, Object], default: 0 },
  accountDebt: { type: [Number, Object], default: 0 },
  accountTotalCapital: { type: [Number, Object], default: 0 },
  accountSuggestedPosition: { type: [Number, Object], default: 0 },
  accountActualPosition: { type: [Number, Object], default: 0 },
  accountProfileSaving: { type: Boolean, default: false }
})

const emit = defineEmits([
  'set-cash',
  'set-debt',
  'set-suggested-position',
  'set-actual-position',
  'save-profile',
  'reset-hwm'
])

const {
  accountEquity,
  accountHwm,
  accountDdPct,
  accountRisk,
  accountCash,
  accountDebt,
  accountTotalCapital,
  accountSuggestedPosition,
  accountActualPosition
} = toRefs(props)

const cashText = ref('')
const debtText = ref('')
const suggestedPositionText = ref('')
const actualPositionText = ref('')

function vOf(x){
  return (x && typeof x === 'object' && 'value' in x) ? x.value : x
}
function syncText(target, value) {
  const n = Number(vOf(value))
  target.value = Number.isFinite(n) ? String(n) : ''
}

watch(accountCash, (v) => syncText(cashText, v), { immediate: true })
watch(accountDebt, (v) => syncText(debtText, v), { immediate: true })
watch(accountSuggestedPosition, (v) => syncText(suggestedPositionText, v), { immediate: true })
watch(accountActualPosition, (v) => syncText(actualPositionText, v), { immediate: true })

function riskCls(){
  const r = String(vOf(accountRisk) || 'GREEN')
  if(r === 'GREEN') return 'pos'
  if(r === 'YELLOW') return 'warn'
  return 'neg'
}

function riskText(){
  const r = String(vOf(accountRisk) || 'GREEN')
  return `HWM ${r} · 回撤 ${(Number(vOf(accountDdPct) || 0) * 100).toFixed(2)}%`
}

function fmtMoney(v){
  const n = Number(v)
  if(!Number.isFinite(n)) return '-'
  const a = Math.abs(n)
  if(a >= 1e8) return (n / 1e8).toFixed(2) + '亿'
  if(a >= 1e4) return (n / 1e4).toFixed(2) + '万'
  return n.toFixed(2)
}

function fmtPct(v){
  const n = Number(v)
  if(!Number.isFinite(n)) return '-'
  return (n * 100).toFixed(2) + '%'
}
</script>

<style scoped>
.gsb-profile{
  margin-bottom: 14px;
  padding: 12px 14px;
  border: 1px solid rgba(148, 163, 184, 0.18);
  border-radius: 16px;
  background: linear-gradient(180deg, rgba(248,250,252,.98), #fff);
}
.gsb-profile__title{
  font-size: 13px;
  font-weight: 900;
  color: #0f172a;
  margin-bottom: 10px;
}
.gsb-profile__form{
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}
.pillInput{
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.22);
  background: #fff;
}
.pillInput .lab{
  font-size: 12px;
  font-weight: 800;
  color: #64748b;
}
.pillInput .val{
  font-size: 13px;
  font-weight: 800;
  color: #0f172a;
}
.pillInput.readonly{
  background: #f8fafc;
}
.pillInput input{
  width: 88px;
  border: 0;
  outline: none;
  background: transparent;
  font-size: 13px;
  font-weight: 700;
  color: #0f172a;
}
.pillInput.danger{
  border-color: rgba(220, 38, 38, 0.16);
  background: #fff7f7;
}
.tagBtn{
  cursor: pointer;
  user-select: none;
}
.tagBtn.primary{
  border-color: rgba(22, 61, 116, 0.18);
  background: #edf4ff;
  color: #163d74;
}
</style>
