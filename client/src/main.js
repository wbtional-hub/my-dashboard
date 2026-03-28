// client/src/main.js
import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import { registerEcharts } from './plugins/echarts'
import axios from 'axios'
import './utils/toast.css'
import './utils/toast.js'


const app = createApp(App)

// —— 统一设置 API 根路径 ——
// CHANGED: 开发走 Vite 代理 '/api'，生产同域
const apiBase = ''
axios.defaults.baseURL = apiBase
//axios.defaults.timeout = 15000
// axios 默认不超时；如需禁用显式设置为 0
axios.defaults.timeout = 0
axios.defaults.withCredentials = true        // NEW: 携带 session cookie

// 开发期日志
if (import.meta.env.DEV) {
  console.log('[APP] axios baseURL =', axios.defaults.baseURL)
  axios.interceptors.response.use(
    (res) => res,
    (err) => {
      const url = err?.config?.url
      const status = err?.response?.status
      const data = err?.response?.data
      console.error('[API ERROR]', url, status, data)
      return Promise.reject(err)
    }
  )
}

app.provide('http', axios)
app.use(router)
registerEcharts(app)

// 全局指令：节流 resize
app.directive('debounce-resize', {
  mounted(el, binding) {
    let timer = null
    const handler = () => { clearTimeout(timer); timer = setTimeout(binding.value, 200) }
    window.addEventListener('resize', handler)
    el._onResize = handler
  },
  unmounted(el) { window.removeEventListener('resize', el._onResize) }
})

app.mount('#app')
