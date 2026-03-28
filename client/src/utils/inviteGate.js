// client/src/utils/inviteGate.js
import axios from 'axios'

/**
 * 可绕过邀请码校验的路径（前缀匹配）
 * 默认包含 /study，你可以在项目启动时用 setInviteBypass() 追加/覆盖
 */
let BYPASS_PREFIXES = ['/study']

/** 单例：当前是否已经有一个弹窗在显示，和一个正在进行的校验 Promise */
let overlayEl = null
let styleEl = null
let inFlight = null

/** 会话缓存 key：本次浏览器会话是否已经通过校验 */
const SS_OK_KEY = 'invite_ok'           // '1' 表示已通过
const SS_TIME_KEY = 'invite_ok_time'    // 记录时间戳（可选）

/**
 * 外部可调用：设置可绕过的路径前缀数组
 * 例：setInviteBypass(['/study','/public'])
 */
export function setInviteBypass(prefixes = []) {
  if (Array.isArray(prefixes)) {
    BYPASS_PREFIXES = prefixes
  }
}

/** 工具：是否命中绕过路径 */
function shouldBypass() {
  try {
    const path = window.location.pathname || ''
    return BYPASS_PREFIXES.some(p => path === p || path.startsWith(p + '/'))
  } catch {
    return false
  }
}

/** 工具：会话缓存是否已通过（你也可以加过期判定） */
function sessionInvitedOk() {
  try {
    return sessionStorage.getItem(SS_OK_KEY) === '1'
  } catch {
    return false
  }
}
function markSessionOk() {
  try {
    sessionStorage.setItem(SS_OK_KEY, '1')
    sessionStorage.setItem(SS_TIME_KEY, String(Date.now()))
  } catch {}
}

/**
 * 对外主方法：确认是否需要邀请码
 * - 命中 bypass 路由：直接 true
 * - 会话缓存已通过：直接 true
 * - 后端 /api/auth/status authorized：true
 * - 否则弹窗并校验 /api/auth/invite
 */
export async function ensureInvite () {
  // 1) 路由绕过
  if (shouldBypass()) {
    killInviteOverlay()
    return true
  }

  // 2) 会话已通过
  if (sessionInvitedOk()) return true

  // 3) 正在校验的并发调用复用同一个 Promise
  if (inFlight) return inFlight

  inFlight = (async () => {
    // 3.1 询问后端是否已授权/已绑定（你的后端返回 authorized）
    try {
      //const { data } = await axios.get('/api/auth/status')
      const { data } = await axios.get('/api/auth/status', { withCredentials: true })
      if (data?.authorized) {
        markSessionOk()
        return true
      }
    } catch (_) {
      // 网络错误不影响后续弹窗
    }

    // 3.2 弹窗校验
    const ok = await showInviteModal()
    if (ok) {
      markSessionOk()
      return true
    }
    return false
  })()

  try {
    const ret = await inFlight
    return ret
  } finally {
    // 不论成功失败，都释放 inFlight，防止下次被挂死
    inFlight = null
  }
}

/** 弹窗实现（带 Esc / 点击遮罩 / 路由切换自动关闭） */
function showInviteModal () {
  // 若已存在 overlay，直接聚焦输入并返回一个新的 Promise 等待提交结果
  if (overlayEl) {
    const input = overlayEl.querySelector('input[data-ivt-input="1"]')
    input?.focus()
    return new Promise(resolve => {
      overlayEl._resolve = resolve
    })
  }

  return new Promise((resolve) => {
    // ---------- 样式 ----------
    styleEl = document.createElement('style')
    styleEl.setAttribute('data-ivt-style', '1')
    styleEl.textContent = `
      .ivt-overlay{position:fixed;inset:0;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;z-index:9999}
      .ivt-modal{width:min(92vw,420px);background:#fff;border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.2);overflow:hidden;font-family:system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial}
      .ivt-hd{display:flex;align-items:center;justify-content:space-between;padding:14px 16px;border-bottom:1px solid #f0f0f0}
      .ivt-title{font-size:16px;font-weight:700}
      .ivt-close{border:none;background:transparent;font-size:22px;line-height:1;cursor:pointer}
      .ivt-bd{padding:16px}
      .ivt-input{width:100%;padding:10px 12px;font-size:14px;border:1px solid #dcdcdc;border-radius:8px;outline:none}
      .ivt-input:focus{border-color:#2d8cf0;box-shadow:0 0 0 3px rgba(45,140,240,.12)}
      .ivt-err{margin-top:8px;color:#d93025;font-size:13px;min-height:18px}
      .ivt-ft{display:flex;justify-content:flex-end;gap:10px;padding:0 16px 16px}
      .ivt-btn{padding:8px 14px;border-radius:8px;border:1px solid #e5e5e5;background:#f7f7f7;cursor:pointer}
      .ivt-btn.primary{background:#2d8cf0;color:#fff;border-color:#2d8cf0}
      .ivt-btn[disabled]{opacity:.6;cursor:not-allowed}
    `
    document.head.appendChild(styleEl)

    // ---------- 结构 ----------
    overlayEl = el('div', 'ivt-overlay'); overlayEl.setAttribute('data-ivt-overlay','1')
    const modal   = el('div', 'ivt-modal')
    const hd      = el('div', 'ivt-hd')
    const title   = el('div', 'ivt-title', '请输入邀请码')
    const close   = el('button', 'ivt-close', '×')
    const bd      = el('div', 'ivt-bd')
    const input   = el('input', 'ivt-input'); input.type = 'password'; input.placeholder = '输入邀请码'; input.autofocus = true; input.setAttribute('data-ivt-input','1')
    const err     = el('div', 'ivt-err')
    const ft      = el('div', 'ivt-ft')
    const btnCancel = el('button', 'ivt-btn', '取消')
    const btnOK     = el('button', 'ivt-btn primary', '确定')

    hd.append(title, close)
    bd.append(input, err)
    ft.append(btnCancel, btnOK)
    modal.append(hd, bd, ft)
    overlayEl.append(modal)
    document.body.appendChild(overlayEl)

    // ---------- 事件 ----------
    const cleanup = (ok = false) => {
      try {
        overlayEl?.remove()
        styleEl?.remove()
      } catch {}
      overlayEl = null
      styleEl = null
      // 如果有等待 resolve 的并发调用，统一给结果
      try { resolve(ok) } catch {}
      try {
        // 还有额外等待的调用（overlayEl._resolve）也一并通知
        overlayEl?._resolve?.(ok)
      } catch {}
      // 移除监听
      window.removeEventListener('keydown', onEsc)
      window.removeEventListener('popstate', onPopState)
    }

    const submit = async () => {
      const code = String(input.value || '').trim()
      if (!code) { input.focus(); return }
      btnOK.disabled = true; err.textContent = ''
      try {
        //await axios.post('/api/auth/invite', { code })
        await axios.post('/api/auth/invite', { code }, { withCredentials: true })
        cleanup(true)
      } catch (e) {
        err.textContent = e?.response?.data?.error || '邀请码错误'
        btnOK.disabled = false
      }
    }

    const onEsc = (e) => { if (e.key === 'Escape') cleanup(false) }
    const onOverlayClick = (e) => { if (e.target === overlayEl) cleanup(false) }
    const onPopState = () => cleanup(false) // 路由切换时清理

    close.onclick = () => cleanup(false)
    btnCancel.onclick = () => cleanup(false)
    btnOK.onclick = submit
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit() })
    overlayEl.addEventListener('click', onOverlayClick)
    window.addEventListener('keydown', onEsc)
    window.addEventListener('popstate', onPopState)

    setTimeout(() => input.focus(), 0)
  })
}

/** 外部可调用：强制移除（路由 afterEach 兜底使用） */
export function killInviteOverlay() {
  try {
    document.querySelectorAll('[data-ivt-overlay="1"]').forEach(n => n.remove())
    document.querySelectorAll('style[data-ivt-style="1"]').forEach(n => n.remove())
  } catch {}
  overlayEl = null
  styleEl = null
}

/** 小工具：创建元素 */
function el(tag, cls, text) {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text != null) n.textContent = text
  return n
}
