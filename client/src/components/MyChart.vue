<!-- src/components/MyChart.vue -->
<template>
  <v-chart
    :option="option"
    autoresize
    style="width:100%;height:100%;"
  />
</template>

<script setup>
import { ref, onMounted } from 'vue'

const option = ref({
  title: { text: '示例折线图' },
  tooltip: { trigger: 'axis' },
  xAxis: { type: 'category', data: [] },
  yAxis: { type: 'value' },
  series: [{
    type: 'line',
    data: [],
    smooth: true,
    showSymbol: false
  }]
})

onMounted(() => {
  // 连接 WebSocket，接收实时数据
  const socket = new WebSocket('ws://localhost:3000/socket.io/?EIO=4&transport=websocket')
  socket.addEventListener('message', (event) => {
    try {
      const msg = JSON.parse(event.data)
      if (msg[0] === 'price-update' || msg.type === 'price-update') {
        // 如果你用 socket.io-client，解析方式会不同；这里只是示例
        option.value.xAxis.data.push(new Date().toLocaleTimeString())
        option.value.series[0].data.push(parseFloat(msg.data.price))
        // 只保留最近 20 点
        if (option.value.xAxis.data.length > 20) {
          option.value.xAxis.data.shift()
          option.value.series[0].data.shift()
        }
      }
    } catch (e) { /* 忽略 */ }
  })

  // 初始模拟数据
  setTimeout(() => {
    option.value.xAxis.data = ['一月','二月','三月','四月','五月']
    option.value.series[0].data = [820, 932, 901, 934, 1290]
  }, 500)
})
</script>

<style scoped>
:host { display:block; width:100%; height:100%; }
</style>
