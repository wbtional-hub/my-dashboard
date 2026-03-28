// plugins/echarts.js
import * as echarts from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
// 把 ScatterChart 一起 import 进来
import {
  LineChart,
  BarChart,
  CandlestickChart,
  ScatterChart,
  GaugeChart          // ← 新增：仪表盘
} from 'echarts/charts'

import {
  TitleComponent,
  TooltipComponent,
  GridComponent,
  LegendComponent,
  DataZoomComponent,
  DatasetComponent,
  MarkLineComponent   // ← 新增：子弹图用到的参考线
} from 'echarts/components'
import VueECharts from 'vue-echarts'

echarts.use([
  CanvasRenderer,
  LineChart,
  BarChart,
  CandlestickChart,
  ScatterChart,
  GaugeChart,         // ← 必须
  TitleComponent,
  TooltipComponent,
  GridComponent,
  LegendComponent,
  DataZoomComponent,
  DatasetComponent,
  MarkLineComponent   // ← 建议加上
])

export function registerEcharts(app) {
  app.component('v-chart', VueECharts)
  app.provide('$echarts', echarts)
}
