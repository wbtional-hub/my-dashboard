<template>
  <div class="position-lots" data-position-lots="visible">
    <div class="pl-debug" v-if="debugText">{{ debugText }}</div>

    <div v-if="isLoading" class="pl-empty">
      <em>正在加载分笔持仓...</em>
    </div>

    <div v-else-if="loadFailed" class="pl-empty">
      <em>分笔持仓加载失败，请稍后重试</em>
    </div>

    <div v-else-if="!resolvedGroups.length" class="pl-empty">
      <em>{{ emptyText }}</em>
    </div>

    <div v-else class="pl-group-list">
      <section v-for="item in resolvedGroups" :key="item.stock_code" class="pl-panel">
        <div class="pl-head">
          <div class="pl-title-pack">
            <div class="pl-stock">{{ item.stock_name || item.stock_code }}</div>
            <div class="pl-code">{{ item.stock_code }}</div>
          </div>
          <div class="pl-stat">
            <span class="pl-pill">持仓 {{ Number(item.position || 0).toLocaleString() }} 股</span>
            <span class="pl-pill">现价 {{ formatPrice(item.current_price, priceDigits) }}</span>
            <span v-if="readonly" class="pl-pill muted">只读复盘</span>
          </div>
        </div>

        <div class="pl-table" :class="{ readonly }">
          <div class="pl-row head">
            <div>股票名称</div>
            <div>开仓时间</div>
            <div>成本价</div>
            <div>剩余股数</div>
            <div>当前价格</div>
            <div>盈亏率</div>
            <div>智能建议</div>
            <div>建议标签</div>
            <div>建议依据</div>
            <div>纪律评分</div>
            <div v-if="!readonly">操作</div>
          </div>

          <div v-for="lot in item.lots || []" :key="lot.lot_id" class="pl-row">
            <div class="pl-name">{{ item.stock_name || item.stock_code }}</div>
            <div class="pl-time">{{ lot.open_time || '-' }}</div>
            <div class="pl-price">{{ formatPrice(lot.avg_cost, priceDigits) }}</div>
            <div class="pl-qty">
              {{ Number(lot.qty_remaining || 0).toLocaleString() }}
              <span class="pl-qty-total">/ {{ Number(lot.qty_opened || 0).toLocaleString() }}</span>
            </div>
            <div class="pl-price">{{ formatPrice(resolveCurrentPrice(item, lot), priceDigits) }}</div>
            <div class="pl-pnl">
              <span class="pl-pnl-badge" :class="adviceFor(item, lot).meta.profitPct >= 0 ? 'pos' : 'neg'">
                {{ formatPercent(adviceFor(item, lot).meta.profitPct) }}
              </span>
            </div>
            <div
              class="pl-advice"
              :style="{
                '--advice-color': adviceFor(item, lot).color,
                '--advice-bg': adviceFor(item, lot).bgColor
              }"
            >
              <div class="pl-advice-title">智能建议</div>
              <div class="pl-advice-tag">{{ adviceFor(item, lot).tag }}</div>
              <div class="pl-advice-message">{{ adviceFor(item, lot).message }}</div>
            </div>
            <div class="pl-basis pl-tags">
              <div v-for="tag in lot.adviceTags || adviceFor(item, lot).adviceTags || []" :key="tag" class="pl-basis-tag">{{ tag }}</div>
            </div>
            <div class="pl-basis">
              <div v-for="tag in lot.adviceBasisTags || buildAdviceTags(item, lot)" :key="tag" class="pl-basis-tag">{{ tag }}</div>
            </div>
            <div class="pl-discipline">
              <div class="pl-discipline-score">{{ Number(lot.disciplineScore || 0) }}</div>
              <div class="pl-discipline-text">{{ lot.disciplineText || '当前暂无纪律评分说明' }}</div>
            </div>
            <div v-if="!readonly" class="pl-act">
              <div class="pl-sell-inline">
                <input
                  :value="sellDrafts[lot.lot_id]?.qty ?? ''"
                  class="pl-sell-qty"
                  type="number"
                  min="1"
                  :max="lot.qty_remaining"
                  :placeholder="lot.qty_remaining"
                  @input="setSellDraft(lot.lot_id, 'qty', $event.target.value)"
                />
                <input
                  :value="sellDrafts[lot.lot_id]?.price ?? ''"
                  class="pl-sell-price"
                  type="number"
                  step="0.001"
                  :placeholder="resolveCurrentPrice(item, lot) || 0"
                  @input="setSellDraft(lot.lot_id, 'price', $event.target.value)"
                />
                <button class="pl-btn-mini" :disabled="!canSell(item, lot)" @click="$emit('sell-lot', buildSellPayload(item, lot))">
                  卖出
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue'
import {
  ensureSharedPositionLots,
  formatPercent,
  formatPrice,
  getLotActionAdvice,
  normalizePositionLotGroups
} from './positionLots.shared'

const props = defineProps({
  groups: { type: Array, default: null },
  readonly: { type: Boolean, default: false },
  emptyText: { type: String, default: '暂无分笔记录（买入后会自动生成分笔）' },
  priceDigits: { type: Number, default: 2 }
})

defineEmits(['sell-lot'])

const sellDrafts = reactive({})
const internalGroups = ref([])
const isLoading = ref(false)
const loadFailed = ref(false)
const debugText = ref('')

const resolvedGroups = computed(() => {
  if (Array.isArray(props.groups)) return props.groups
  return internalGroups.value
})

function resolveCurrentPrice(item, lot) {
  return Number(lot?.current_price || item?.current_price || 0)
}

function adviceFor(item, lot) {
  return lot?.advice || getLotActionAdvice(lot, resolveCurrentPrice(item, lot))
}

function buildAdviceTags(item, lot) {
  const advice = adviceFor(item, lot)
  return [
    `当前盈亏 ${formatPercent(advice.meta.profitPct)}`,
    ...(advice.meta.maxProfitPct !== null ? [`最高盈利 ${formatPercent(advice.meta.maxProfitPct)}`] : []),
    ...(advice.meta.drawdownFromPeak !== null ? [`回撤 ${formatPercent(advice.meta.drawdownFromPeak)}`] : []),
    `剩余仓位 ${formatPercent(advice.meta.remainingRatio * 100, 0)}`
  ]
}

function setSellDraft(lotId, field, value) {
  if (!sellDrafts[lotId]) sellDrafts[lotId] = { qty: '', price: '' }
  sellDrafts[lotId][field] = value
}

function getSellDraft(lotId) {
  return sellDrafts[lotId] || { qty: '', price: '' }
}

function canSell(item, lot) {
  const draft = getSellDraft(lot.lot_id)
  const qty = Number(draft.qty || 0)
  const price = Number(draft.price || 0) || resolveCurrentPrice(item, lot)
  return qty > 0 && qty <= Number(lot.qty_remaining || 0) && price > 0
}

function buildSellPayload(item, lot) {
  const draft = getSellDraft(lot.lot_id)
  return {
    stock_code: item.stock_code,
    stock_name: item.stock_name,
    lot_id: lot.lot_id,
    qty: Number(draft.qty || 0),
    price: Number(draft.price || 0) || resolveCurrentPrice(item, lot)
  }
}

watch(
  resolvedGroups,
  (groups) => {
    const groupCount = groups?.length || 0
    const lotCount = (groups || []).reduce((sum, item) => sum + (item.lots?.length || 0), 0)
    debugText.value = `PositionLots 可见验证: ${groupCount} 只股票 / ${lotCount} 条 lot`
    console.debug('[PositionLots] render groups:', groupCount, 'lots:', lotCount, 'readonly:', props.readonly, 'hasPropGroups:', Array.isArray(props.groups))
    for (const item of groups || []) {
      for (const lot of item.lots || []) {
        if (!sellDrafts[lot.lot_id]) {
          sellDrafts[lot.lot_id] = {
            qty: lot.qty_remaining || '',
            price: resolveCurrentPrice(item, lot) || ''
          }
        } else {
          if (!sellDrafts[lot.lot_id].qty) sellDrafts[lot.lot_id].qty = lot.qty_remaining || ''
          if (!sellDrafts[lot.lot_id].price) sellDrafts[lot.lot_id].price = resolveCurrentPrice(item, lot) || ''
        }
      }
    }
  },
  { immediate: true, deep: true }
)

async function loadInternalGroups() {
  if (Array.isArray(props.groups)) return
  isLoading.value = true
  loadFailed.value = false
  try {
    console.debug('[PositionLots] mounted without groups, autoload shared lots')
    internalGroups.value = normalizePositionLotGroups(await ensureSharedPositionLots())
    console.debug('[PositionLots] autoload success groups:', internalGroups.value.length)
  } catch (error) {
    console.error('PositionLots load failed:', error)
    loadFailed.value = true
  } finally {
    isLoading.value = false
  }
}

onMounted(async () => {
  console.debug('[PositionLots] mounted, prop groups array:', Array.isArray(props.groups), 'readonly:', props.readonly)
  await loadInternalGroups()
})
</script>

<style scoped>
.position-lots {
  display: grid;
  gap: 12px;
  width: 100%;
  min-height: 120px;
}

.pl-debug {
  font-size: 12px;
  color: rgba(18, 32, 51, 0.56);
}

.pl-group-list {
  display: grid;
  gap: 14px;
}

.pl-panel {
  padding: 16px;
  border: 1px solid rgba(148, 163, 184, 0.18);
  border-radius: 12px;
  background: #f7f9fc;
}

.pl-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.pl-title-pack {
  min-width: 0;
}

.pl-stock {
  font-size: 16px;
  font-weight: 900;
  color: #122033;
}

.pl-code {
  margin-top: 4px;
  font-size: 12px;
  color: rgba(18, 32, 51, 0.56);
}

.pl-stat {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.pl-pill {
  display: inline-flex;
  align-items: center;
  min-height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 800;
  color: #244168;
  background: rgba(237, 244, 255, 0.92);
  border: 1px solid rgba(53, 104, 212, 0.12);
}

.pl-pill.muted {
  color: rgba(18, 32, 51, 0.66);
  background: rgba(248, 250, 252, 0.95);
  border-color: rgba(148, 163, 184, 0.16);
}

.pl-table {
  width: 100%;
}

.pl-row {
  display: grid;
  grid-template-columns: 140px 150px 96px 118px 96px 88px minmax(210px, 1fr) minmax(160px, 0.8fr) minmax(220px, 1fr) minmax(180px, 0.9fr) 168px;
  gap: 10px;
  align-items: stretch;
  padding: 10px 0;
  border-bottom: 1px dashed rgba(148, 163, 184, 0.24);
}

.pl-table.readonly .pl-row {
  grid-template-columns: 140px 150px 96px 118px 96px 88px minmax(210px, 1fr) minmax(160px, 0.8fr) minmax(220px, 1fr) minmax(180px, 0.9fr);
}

.pl-row.head {
  font-size: 12px;
  font-weight: 800;
  color: rgba(18, 32, 51, 0.64);
  border-bottom-style: solid;
  align-items: center;
}

.pl-row:last-child {
  border-bottom: 0;
}

.pl-name,
.pl-time,
.pl-price,
.pl-qty,
.pl-pnl {
  display: flex;
  align-items: center;
  color: #122033;
  white-space: nowrap;
}

.pl-qty-total {
  margin-left: 6px;
  color: rgba(18, 32, 51, 0.48);
  font-size: 12px;
}

.pl-pnl-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 30px;
  min-width: 78px;
  padding: 0 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 800;
}

.pl-pnl-badge.pos {
  color: #b42318;
  background: #fff1f0;
}

.pl-pnl-badge.neg {
  color: #047857;
  background: #ecfdf5;
}

.pl-advice {
  --advice-color: #0f766e;
  --advice-bg: #e6fffb;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 14px;
  border: 1px solid color-mix(in srgb, var(--advice-color) 18%, #ffffff);
  background: linear-gradient(180deg, var(--advice-bg) 0%, #ffffff 100%);
}

.pl-advice-title {
  font-size: 11px;
  font-weight: 900;
  color: color-mix(in srgb, var(--advice-color) 72%, #1f2937);
}

.pl-advice-tag {
  display: inline-flex;
  align-items: center;
  width: fit-content;
  min-height: 28px;
  padding: 0 10px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--advice-color) 14%, #ffffff);
  color: var(--advice-color);
  font-size: 12px;
  font-weight: 800;
}

.pl-advice-message {
  color: #243242;
  line-height: 1.5;
  font-size: 13px;
}

.pl-basis {
  display: flex;
  flex-wrap: wrap;
  align-content: flex-start;
  gap: 8px;
}

.pl-basis-tag {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  background: rgba(248, 250, 252, 0.88);
  border: 1px solid rgba(148, 163, 184, 0.18);
  color: #516072;
  font-size: 12px;
}

.pl-discipline {
  display: grid;
  align-content: start;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.82);
  border: 1px solid rgba(148, 163, 184, 0.18);
}

.pl-discipline-score {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: fit-content;
  min-width: 58px;
  min-height: 32px;
  padding: 0 10px;
  border-radius: 999px;
  background: #edf4ff;
  color: #163d74;
  font-size: 14px;
  font-weight: 900;
}

.pl-discipline-text {
  font-size: 12px;
  line-height: 1.6;
  color: #526173;
}

.pl-act {
  display: flex;
  align-items: center;
}

.pl-sell-inline {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.pl-sell-qty,
.pl-sell-price {
  width: 76px;
  min-height: 36px;
  padding: 0 10px;
  border: 1px solid rgba(148, 163, 184, 0.34);
  border-radius: 12px;
  background: #fff;
}

.pl-btn-mini {
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid rgba(15, 23, 42, 0.14);
  border-radius: 12px;
  background: #f8fafc;
  cursor: pointer;
}

.pl-btn-mini:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.pl-empty {
  padding: 18px 14px;
  border: 1px dashed rgba(148, 163, 184, 0.32);
  border-radius: 12px;
  color: rgba(18, 32, 51, 0.56);
  text-align: center;
  background: rgba(248, 250, 252, 0.74);
}

@media (max-width: 992px) {
  .pl-head {
    align-items: flex-start;
    flex-direction: column;
  }

  .pl-row.head {
    display: none;
  }

  .pl-row,
  .pl-table.readonly .pl-row {
    grid-template-columns: 1fr;
    gap: 8px;
    padding: 12px;
    margin: 10px 0;
    border: 1px solid rgba(148, 163, 184, 0.18);
    border-radius: 16px;
    background: #fff;
  }

  .pl-row > div {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    white-space: normal;
  }

  .pl-row > div::before {
    flex: 0 0 auto;
    color: rgba(18, 32, 51, 0.54);
    font-size: 12px;
    content: '';
  }

  .pl-name::before { content: '股票名称'; }
  .pl-time::before { content: '开仓时间'; }
  .pl-price::before { content: '价格'; }
  .pl-qty::before { content: '剩余股数'; }
  .pl-pnl::before { content: '盈亏率'; }
  .pl-advice::before { content: '智能建议'; }
  .pl-tags::before { content: '建议标签'; }
  .pl-basis::before { content: '建议依据'; }
  .pl-discipline::before { content: '纪律评分'; }
  .pl-act::before { content: '操作'; }

  .pl-advice,
  .pl-basis {
    display: grid;
    justify-content: stretch;
  }

  .pl-sell-qty,
  .pl-sell-price {
    width: calc(50% - 3px);
  }
}
</style>
