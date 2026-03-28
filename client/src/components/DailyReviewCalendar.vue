<template>
  <section class="card review-calendar-card">
    <div class="calendar-head">
      <div>
        <h2>复盘日历</h2>
        <p>蓝色代表已复盘，红色代表买入，绿色代表卖出，橙色代表待执行动作，点击日期可切换查看与填写。</p>
      </div>
      <div class="calendar-nav">
        <button class="btn icon-btn" @click="$emit('prev-month')" aria-label="上个月">‹</button>
        <div class="calendar-month">{{ monthLabel }}</div>
        <button class="btn icon-btn" @click="$emit('next-month')" aria-label="下个月">›</button>
      </div>
    </div>

    <div class="calendar-weekdays">
      <div v-for="item in weekdays" :key="item" class="calendar-weekday">{{ item }}</div>
    </div>

    <div class="calendar-grid">
      <button
        v-for="cell in calendarDays"
        :key="cell.key"
        type="button"
        class="calendar-cell"
        :class="{
          empty: !cell.date,
          today: cell.isToday,
          selected: cell.isSelected,
          muted: !cell.inMonth,
          'has-action-urgent': cell.actionStrength === 'urgent'
        }"
        :disabled="!cell.date"
        :title="cell.tooltip"
        @click="cell.date && $emit('select-date', cell.date)"
      >
        <span class="calendar-day-number">{{ cell.label }}</span>
        <span v-if="cell.hasAction && cell.actionStrength === 'urgent'" class="calendar-corner-alert" aria-hidden="true"></span>
        <span v-if="cell.date" class="calendar-dots">
          <i v-if="cell.hasReview" class="dot review"></i>
          <i v-if="cell.hasBuy" class="dot trade"></i>
          <i v-if="cell.hasSell" class="dot sell"></i>
          <i
            v-if="cell.hasAction"
            class="dot action"
            :class="{
              medium: cell.actionLevel === 'medium',
              high: cell.actionLevel === 'high',
              urgent: cell.actionStrength === 'urgent'
            }"
          ></i>
        </span>
      </button>
    </div>

    <div class="calendar-legend">
      <span class="legend-item"><i class="dot review"></i> 已复盘</span>
      <span class="legend-item"><i class="dot trade"></i> 有买入</span>
      <span class="legend-item"><i class="dot sell"></i> 有卖出</span>
      <span class="legend-item"><i class="dot action medium"></i> 动作提醒</span>
      <span class="legend-item"><i class="dot action high"></i> 重要动作</span>
      <span class="legend-item"><i class="dot action urgent"></i> 紧急动作</span>
    </div>

    <div class="calendar-month-summary">
      <span>本月已复盘 {{ monthSummary?.reviewCount || 0 }} 天</span>
      <span>本月买入 {{ monthSummary?.buyCount || 0 }} 天</span>
      <span>本月卖出 {{ monthSummary?.sellCount || 0 }} 天</span>
      <span>本月动作提醒 {{ monthSummary?.actionCount || 0 }} 天</span>
      <span v-if="monthSummary?.highActionCount">高优先级 {{ monthSummary.highActionCount }} 天</span>
    </div>
  </section>
</template>

<script setup>
defineProps({
  monthLabel: { type: String, required: true },
  weekdays: { type: Array, required: true },
  calendarDays: { type: Array, required: true },
  monthSummary: { type: Object, default: () => ({ reviewCount: 0, buyCount: 0, sellCount: 0 }) }
})

defineEmits(['prev-month', 'next-month', 'select-date'])
</script>
