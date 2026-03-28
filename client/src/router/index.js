// client/src/router/index.js
import { createRouter, createWebHistory } from 'vue-router'
import { ensureAccess, killGateOverlay } from '@/utils/gateCenter'  // ✅ 改这里
import HeatBoard from '@/components/HeatBoard.vue'

const BigScreen     = () => import('../components/BigScreen.vue')
const StockHistory  = () => import('../components/StockHistory.vue')
const MyPosition    = () => import('../components/MyPosition.vue')
const Settings      = () => import('../components/SettingsPage.vue')
const AddStock      = () => import('../components/AddStock.vue')
const ParamBacktest = () => import('../components/ParamBacktest.vue')
const SpendHub      = () => import('../components/SpendHub.vue')
const PositionCockpit = () => import('../components/PositionCockpit.vue')
const DailyReview   = () => import('../components/DailyReview.vue')


const Study = () => import('@/components/StudyAnalytics.vue') // 按你的真实路径修改：若文件在 src/StudyAnalytics.vue 就写 '@/StudyAnalytics.vue'

const routes = [
  { path: '/',              name: 'Home',         component: BigScreen,     },
  { path: '/cockpit', name: 'PositionCockpit', component: PositionCockpit, meta: { requiresInvite: true } },
  { path: '/bigscreen',     name: 'BigScreen',    component: BigScreen },
  { path: '/stockHistory',  name: 'StockHistory', component: StockHistory,   },

  { path: '/positions',     name: 'MyPosition',   component: MyPosition,    meta: { requiresInvite: true } },
  { path: '/review',        name: 'DailyReview',  component: DailyReview,   meta: { requiresInvite: true } },
  { path: '/settings',      name: 'Settings',     component: Settings,      meta: { requiresInvite: true } },
  { path: '/addStock',      name: 'AddStock',     component: AddStock,      meta: { requiresInvite: true } },
  { path: '/backtest',      name: 'ParamBacktest' },
  { path: '/spend',         name: 'SpendHub',     component: SpendHub,      meta: { requiresInvite: true } },
  {
    path: '/spendReport',        // 新增：纯统计（像微信）
    name: 'SpendReport',
    component: () => import('../components/SpendReport.vue'),
    meta: { requiresAuth: true } // 若你的项目需要登录，保留
  },

  // 分数管理（学习中心）
  { 
    path: '/study',         
    name: 'Study',        
    component: Study,         
    meta: { bypassGlobalAuth: true } 
  },
  { path: '/:pathMatch(.*)*', component: { template: '<div style="padding:16px">404 Not Found</div>' } },
   { path: '/heat', name: 'HeatBoard', component: HeatBoard },
]

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 })
})

// ✅ 统一守卫
router.beforeEach(async (to, _from, next) => {
  try {
    if (to.path.startsWith('/study')) {
      const ok = await ensureAccess('study', to.meta, to.path)
      ok ? next() : next(false)
    } else if (to.meta?.requiresInvite) {
      const ok = await ensureAccess('invite', to.meta, to.path)
      ok ? next() : next(false)
    } else {
      next()
    }
  } catch (e) {
    console.error('[guard] error', e)
    next(false)
  }
})

// ✅ 兜底清理（避免遮罩残留导致“点了没反应”）
router.afterEach(() => {
  try { killGateOverlay() } catch {}
})
// ✅ 异步组件加载失败时给出明确提示（比如拿到的是 HTML/404）
router.onError((err) => {
  console.error('[router] async component load failed:', err)
  if (err instanceof SyntaxError || /Unexpected token|Invalid|Unexpected end/.test(String(err))) {
    console.warn('[router] 请检查：StudyAnalytics.vue 路径是否正确、文件是否含 BOM；同时在 Network 面板确认该 chunk Content-Type 应为 application/javascript 而不是 text/html')
  }
})

export default router
