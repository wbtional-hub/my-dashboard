<!-- src/components/StrategyPicker.vue -->
<template>
  <div v-if="show" class="sp-backdrop" @click.self="onClose">
    <div class="sp-modal">
    <!-- Loading 遮罩（筛选时覆盖整个弹窗） -->
    <div class="sp-loading" v-if="loading" role="alert" aria-live="polite">
    <div class="sp-progress"><div class="bar"></div></div>
    <div class="sp-loader"></div>
    <div class="sp-text">正在根据策略筛选…</div>
    </div>
      <div class="sp-head">
        <h3>选择选股策略</h3>
        <button class="sp-close" @click="onClose">✕</button>
      </div>

      <div class="sp-body">
        <div class="sp-left">
          <div
            v-for="st in strategies"
            :key="st.id"
            :class="['sp-item', st.id===picked ? 'active':'']"
            @click="pick(st.id)"
          >
            <div class="sp-name">{{ st.name }}</div>
            <div class="sp-note">{{ st.note }}</div>
          </div>
        </div>

        <div class="sp-right" v-if="current">
          <h4>参数</h4>
          <!-- 根据不同策略渲染简单的参数控件 -->
          <div v-if="current.id==='ma_trend'" class="sp-field">
            <label>最小均量(20)</label>
            <input type="number" v-model.number="form.minAvgVol20" />
          </div>
          <div v-if="current.id==='ma_trend'" class="sp-field two">
            <label>BIAS20范围(%)</label>
            <input type="number" v-model.number="form.biasBand[0]" />
            <input type="number" v-model.number="form.biasBand[1]" />
          </div>

          <div v-if="current.id==='bb_squeeze_break'" class="sp-field">
            <label>带宽上限(如 0.08)</label>
            <input type="number" step="0.01" v-model.number="form.widthMax" />
          </div>
          <div v-if="current.id==='bb_squeeze_break'" class="sp-field">
            <label>pctB阈值(靠近上轨)</label>
            <input type="number" step="0.05" v-model.number="form.pctBNearHigh" />
          </div>

          <div v-if="current.id==='rsi_revert'" class="sp-field two">
            <label>RSI最大</label>
            <input type="number" v-model.number="form.rsiMax" />
            <label>pctB最大</label>
            <input type="number" step="0.05" v-model.number="form.pctBMax" />
          </div>

          <div v-if="current.id==='atr_moderate'" class="sp-field two">
            <label>ATR%区间</label>
            <input type="number" step="0.1" v-model.number="form.range[0]" />
            <input type="number" step="0.1" v-model.number="form.range[1]" />
          </div>

          <div v-if="current.id==='ma320_etf'" class="sp-field two">
            <label>BIAS320范围(%)</label>
            <input type="number" v-model.number="form.biasBand[0]" />
            <input type="number" v-model.number="form.biasBand[1]" />
          </div>

          <div class="sp-actions">
            <button class="sp-btn" :disabled="loading" @click="confirm">
              {{ loading ? '筛选中…' : '开始筛选' }}
            </button>
            <p v-if="explain" class="sp-explain">{{ explain }}</p>
          </div>
        </div>
      </div>

      <div class="sp-foot">
        <small>说明：本地并发请求历史数据进行快速打分；如候选过多，将自动截断至 300 只。</small>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive, toRefs, watch, ref } from 'vue'
import { STRATEGIES } from '@/utils/strategies'

const props = defineProps({
  show: { type: Boolean, default: false },
  strategies: { type: Array, default: () => STRATEGIES },
  loading: { type: Boolean, default: false }
})
const emit = defineEmits(['close','confirm'])

const picked = ref(STRATEGIES[0].id)
const current = computed(()=> props.strategies.find(s=>s.id===picked.value))

const form = reactive({})
watch(current, (st)=>{
  if (!st) return
  // 克隆默认参数
  Object.keys(form).forEach(k=> delete form[k])
  if (st.params){
    for (const k of Object.keys(st.params)){
      const v = Array.isArray(st.params[k]) ? [...st.params[k]] : st.params[k]
      form[k] = v
    }
  }
},{ immediate:true })

function pick(id){ picked.value = id }
function onClose(){
  if (props.loading) return; // 筛选中不可关闭
  emit('close')
}
function confirm(){
  emit('confirm', { strategyId: picked.value, params: JSON.parse(JSON.stringify(form)) })
}
/* ------------ 说明生成 -------------- */
const explain = computed(()=>{
  const st = current.value
  if (!st) return ''
  switch (st.id) {
    case 'rsi_revert':          return explainRSI(form)
    case 'ma_trend':            return explainMA(form)
    case 'bb_squeeze_break':    return explainBB(form)
    case 'atr_moderate':        return explainATR(form)
    case 'ma320_etf':           return explainMA320(form)
    default: return ''
  }
})

function explainRSI(f){
  const r = Number(f.rsiMax ?? 30)
  const p = Number(f.pctBMax ?? 0.20)
  let rTxt = r<=25 ? '极限超卖(非常激进)' :
             r<=30 ? '深度超卖(偏激进)' :
             r<=35 ? '轻度超卖(稳健覆盖广)' :
                     '宽松超卖(噪音多)'
  let pTxt = p<=0.05 ? '贴近下轨(极严)' :
             p<=0.10 ? '靠近下轨(严格)' :
             p<=0.20 ? '中下轨(适中)' :
                       '接近中轨(宽松)'
  const style = (r<=30 && p<=0.10) ? '强势抄底/激进' :
                (r<=35 && p<=0.20) ? '稳健回撤买点' :
                                     '保守等待确认'
  return `【${style}】RSI≤${r}（${rTxt}），pctB≤${p}（${pTxt}）。建议结合放量与止损。`
}

function explainMA(f){
  const v = Number(f.minAvgVol20 ?? 0)
  const [lo = -6, hi = 6] = Array.isArray(f.biasBand) ? f.biasBand : [-6, 6]
  const width = hi - lo
  const center = (hi + lo) / 2
  const vTxt = v>=1e7 ? '高流动性' : v>=3e6 ? '中等流动性' : '偏低流动性'
  const wTxt = width<=8 ? '严格' : width<=14 ? '适中' : '宽松'
  const cTxt = Math.abs(center)<=1 ? '居中' : center>1 ? '偏上(偏强)' : '偏下(偏弱)'
  const style = (wTxt==='严格' && Math.abs(center)<=1) ? '趋势纯度优先'
               : (wTxt==='适中') ? '均衡型' : '覆盖更广'
  return `【${style}】20日均量≥${v}（${vTxt}），BIAS20范围 ${lo}%～${hi}%（${wTxt}，${cTxt}）。用于顺势跟随，弱化震荡票。`
}

function explainBB(f){
  const w = Number(f.widthMax ?? 0.08)
  const h = Number(f.pctBNearHigh ?? 0.85)
  const wTxt = w<=0.06 ? '强收敛' : w<=0.08 ? '中等收敛' : w<=0.12 ? '偏宽' : '非典型收敛'
  const hTxt = h>=0.95 ? '极近上轨' : h>=0.90 ? '靠近上轨' : h>=0.80 ? '上半区' : '条件偏宽'
  const style = (w<=0.06 && h>=0.90) ? '突破倾向强（激进）'
               : (w<=0.08 && h>=0.85) ? '均衡型'
               : '保守/噪音多'
  return `【${style}】带宽≤${w}（${wTxt}），pctB≥${h}（${hTxt}）。关注放量阳线确认，失败要快止损。`
}

function explainATR(f){
  const [lo = 1.5, hi = 4] = Array.isArray(f.range) ? f.range : [1.5, 4]
  const band = hi<=2 ? '极稳' : hi<=4 ? '温和' : hi<=6 ? '活跃' : '剧烈'
  const risk = hi<=2 ? '可能错过爆发' : hi<=6 ? '效率与风险较均衡' : '容易被震出'
  return `【${band}波动】ATR%区间 ${lo}–${hi}。${risk}。`
}

function explainMA320(f){
  const [lo = -4, hi = 4] = Array.isArray(f.biasBand) ? f.biasBand : [-4, 4]
  const width = hi - lo
  const center = (hi + lo) / 2
  const wTxt = width<=4 ? '极严格' : width<=8 ? '适中' : '宽松'
  const cTxt = Math.abs(center)<=1 ? '贴均值' : center>1 ? '偏强' : '偏弱'
  return `【ETF长线】BIAS320范围 ${lo}%～${hi}%（${wTxt}，${cTxt}）。更适合定投/波段，追求回撤受控。`
}
</script>

<style scoped>
.sp-backdrop{ position:fixed; inset:0; background:rgba(0,0,0,.35); display:flex; align-items:center; justify-content:center; z-index:1200; }
.sp-modal{ width:min(920px, 92vw); background:#fff; border-radius:12px; box-shadow:0 10px 30px rgba(0,0,0,.2); overflow:hidden; }
.sp-head{ display:flex; align-items:center; justify-content:space-between; padding:12px 16px; border-bottom:1px solid #eee; }
.sp-close{ border:none; background:transparent; font-size:18px; cursor:pointer; }
.sp-body{ display:flex; min-height:360px; }
.sp-left{ width:40%; border-right:1px solid #f0f0f0; padding:10px; overflow:auto; }
.sp-right{ flex:1; padding:14px 16px; }
.sp-item{ padding:10px 12px; border-radius:8px; cursor:pointer; margin-bottom:8px; border:1px solid transparent; }
.sp-item:hover{ background:#fafafa; }
.sp-item.active{ border-color:#2d8cf0; background:#f5fbff; }
.sp-name{ font-weight:600; }
.sp-note{ font-size:12px; color:#666; margin-top:4px; line-height:1.45; }
.sp-field{ display:flex; gap:8px; align-items:center; margin:8px 0; }
.sp-field.two input{ width:100px; }
.sp-field input{ flex: none; padding:6px 8px; border:1px solid #ddd; border-radius:6px; }
.sp-actions{ margin-top:16px; }
.sp-btn{ padding:8px 14px; border:none; border-radius:8px; background:#2d8cf0; color:#fff; cursor:pointer; }
.sp-foot{ padding:10px 16px; border-top:1px solid #eee; background:#fafafa; color:#666; font-size:12px; }
@media (max-width: 768px){
  .sp-body{ flex-direction:column; }
  .sp-left{ width:100%; border-right:none; border-bottom:1px solid #f0f0f0; }
}
/* 放到 StrategyPicker.vue 的 <style scoped> 里 */
.sp-explain{
  margin-top:8px;
  font-size:12px;
  color:#4b5563;
  line-height:1.5;
}
</style>
