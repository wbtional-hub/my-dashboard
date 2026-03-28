<template>
  <div class="factor-form">
    <div v-for="(conf, key) in meta" :key="key" class="row">
      <label :for="'fac-' + key">
        <div class="lbl">
          <b>{{ conf.label || key }}</b>
          <small v-if="conf.hint" class="hint">{{ conf.hint }}</small>
        </div>
      </label>

      <!-- 数值参数 -->
      <div v-if="isNumber(conf)" class="ctrl">
        <input
          :id="'fac-' + key"
          type="number"
          :min="conf.min"
          :max="conf.max"
          :step="conf.step ?? 1"
          v-model.number="localRule[key]"
          @change="emitChange"
        />
        <span class="range" v-if="isFinite(conf.min) || isFinite(conf.max)">
          <i>{{ isFinite(conf.min) ? conf.min : '—' }}</i> ~
          <i>{{ isFinite(conf.max) ? conf.max : '—' }}</i>
        </span>
      </div>

      <!-- 布尔开关 -->
      <div v-else class="ctrl">
        <label class="switch">
          <input type="checkbox" v-model="localRule[key]" @change="emitChange" />
          <span class="slider"></span>
        </label>
      </div>
    </div>
  </div>
</template>

<script setup>
import { reactive, watch, toRefs } from 'vue'

const props = defineProps({
  meta: { type: Object, default: () => ({}) },
  rule: { type: Object, default: () => ({}) },
  defaults: { type: Object, default: () => ({}) } // 服务端 DEFAULT_PARAMS（可选）
})
const emit = defineEmits(['update:rule'])

const localRule = reactive({})

// 初始化 / 同步：用 defaults 补齐，再用传入的 rule 覆盖
const hydrate = () => {
  const base = { ...(props.defaults || {}) }
  for (const k of Object.keys(props.meta || {})) {
    if (!(k in base)) {
      // 根据 meta 推断默认：数值用 min/0，布尔默认 false
      const m = props.meta[k] || {}
      base[k] = (Number.isFinite(m.min) || Number.isFinite(m.max) || Number.isFinite(m.step)) ? (Number.isFinite(m.min) ? m.min : 0) : false
    }
  }
  const merged = { ...base, ...(props.rule || {}) }
  Object.keys(localRule).forEach(k => delete localRule[k])
  Object.assign(localRule, merged)
  emit('update:rule', { ...localRule })
}

// 判定是否为“数值因子”（看 meta 是否给出 min/max/step）
function isNumber(m) {
  return Number.isFinite(m?.min) || Number.isFinite(m?.max) || Number.isFinite(m?.step)
}
function emitChange() {
  emit('update:rule', { ...localRule })
}

watch(() => props.rule, hydrate, { deep: true, immediate: true })
watch(() => props.meta, hydrate, { deep: true })
watch(() => props.defaults, hydrate, { deep: true })
</script>

<style scoped>
.factor-form { display: grid; gap: 10px; }
.row {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  gap: 8px;
  border-bottom: 1px dashed #e2e8f0;
  padding-bottom: 8px;
}
.lbl { display: flex; flex-direction: column; gap: 2px; }
.lbl b { color: #0f172a; font-weight: 700; font-size: 13px; }
.hint { color: #64748b; font-size: 11px; }
.ctrl input[type="number"] {
  width: 140px; padding: 6px 8px; border: 1px solid #e2e8f0; border-radius: 8px;
}
.range { color:#94a3b8; font-size: 11px; margin-left: 6px; }
.switch { position: relative; display: inline-block; width: 44px; height: 24px; }
.switch input { opacity: 0; width: 0; height: 0; }
.slider {
  position: absolute; cursor: pointer; inset: 0; background: #e5e7eb; border-radius: 999px; transition: .2s;
}
.slider:before {
  content: ""; position: absolute; height: 18px; width: 18px; left: 3px; top: 3px; background: white; border-radius: 50%; transition: .2s; box-shadow: 0 1px 2px rgba(0,0,0,.1)
}
input:checked + .slider { background: #111827; }
input:checked + .slider:before { transform: translateX(20px); }
</style>
