import axios from 'axios'

let overlayEl = null
let styleEl = null
let inFlight = null

// 会话通过缓存（避免同一会话重复弹窗）
const SS_INVITE_OK = 'invite_ok'
const SS_INVITE_TIME = 'invite_ok_time'
const SS_STUDY_OK = 'study_ok'
const SS_STUDY_TIME = 'study_ok_time'

function markSession(keyOK, keyTime) {
  try {
    sessionStorage.setItem(keyOK, '1')
    sessionStorage.setItem(keyTime, String(Date.now()))
  } catch {}
}
function sessionIsOK(keyOK) {
  try { return sessionStorage.getItem(keyOK) === '1' } catch { return false }
}

function onEsc(e){ if (e.key === 'Escape') cleanup(false) }
function onPop(){ cleanup(false) }
function onOverlayClick(e){ if (e.target === overlayEl) cleanup(false) }

// ✅ 关键修复：先取 resolver，再清理，再调用 resolver
function cleanup(ok = false) {
  const el = overlayEl
  const resolver = el?._resolve

  try { el?.remove(); styleEl?.remove() } catch {}
  try {
    window.removeEventListener('keydown', onEsc)
    window.removeEventListener('popstate', onPop)
    el?.removeEventListener('click', onOverlayClick)
  } catch {}

  overlayEl = null
  styleEl = null

  if (typeof resolver === 'function') {
    try { resolver(ok) } catch {}
  }
}

function ensureStyle() {
  if (styleEl) return
  styleEl = document.createElement('style')
  styleEl.textContent = `
    .gc-overlay{position:fixed;inset:0;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;z-index:9999}
    .gc-modal{width:min(92vw,420px);background:#fff;border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.2);overflow:hidden;font-family:system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial}
    .gc-hd{display:flex;align-items:center;justify-content:space-between;padding:14px 16px;border-bottom:1px solid #f0f0f0}
    .gc-title{font-size:16px;font-weight:700}
    .gc-close{border:none;background:transparent;font-size:22px;line-height:1;cursor:pointer}
    .gc-bd{padding:16px;display:grid;gap:8px}
    .gc-input{width:100%;padding:10px 12px;font-size:14px;border:1px solid #dcdcdc;border-radius:8px;outline:none}
    .gc-input:focus{border-color:#2d8cf0;box-shadow:0 0 0 3px rgba(45,140,240,.12)}
    .gc-err{margin-top:8px;color:#d93025;font-size:13px;min-height:18px}
    .gc-ft{display:flex;justify-content:flex-end;gap:10px;padding:0 16px 16px}
    .gc-btn{padding:8px 14px;border-radius:8px;border:1px solid #e5e5e5;background:#f7f7f7;cursor:pointer}
    .gc-btn.primary{background:#2d8cf0;color:#fff;border-color:#2d8cf0}
    .gc-btn[disabled]{opacity:.6;cursor:not-allowed}
  `
  document.head.appendChild(styleEl)
}

function createBase(titleText){
  ensureStyle()
  overlayEl = document.createElement('div')
  overlayEl.className = 'gc-overlay'
  const modal = document.createElement('div'); modal.className='gc-modal'
  const hd = document.createElement('div'); hd.className='gc-hd'
  const title = document.createElement('div'); title.className='gc-title'; title.textContent = titleText
  const close = document.createElement('button'); close.className='gc-close'; close.textContent='×'
  const bd = document.createElement('div'); bd.className='gc-bd'
  const err = document.createElement('div'); err.className='gc-err'
  const ft = document.createElement('div'); ft.className='gc-ft'
  const btnCancel=document.createElement('button'); btnCancel.className='gc-btn'; btnCancel.textContent='取消'
  const btnOK=document.createElement('button'); btnOK.className='gc-btn primary'; btnOK.textContent='确定'

  hd.append(title, close); ft.append(btnCancel, btnOK); modal.append(hd, bd, err, ft); overlayEl.append(modal); document.body.appendChild(overlayEl)

  // 事件
  const closeAll = ok => cleanup(ok)
  close.onclick = () => closeAll(false)
  btnCancel.onclick = () => closeAll(false)
  overlayEl.addEventListener('click', onOverlayClick)
  window.addEventListener('keydown', onEsc)
  window.addEventListener('popstate', onPop)

  return { bd, err, btnOK, focus: (el)=> setTimeout(()=>el?.focus(),0), closeAll }
}

// ✅ 并发健壮：已有弹窗时不覆盖旧 resolver，合并回调
function chainResolve(existingEl, nextResolve) {
  const prev = existingEl?._resolve
  if (typeof prev === 'function') {
    existingEl._resolve = (ok) => { try { prev(ok) } catch {} ; try { nextResolve(ok) } catch {} }
  } else {
    existingEl._resolve = nextResolve
  }
}

async function showInviteModal() {
  if (overlayEl) {
    return new Promise(resolve => { chainResolve(overlayEl, resolve) })
  }
  return new Promise((resolve) => {
    const { bd, err, btnOK, focus, closeAll } = createBase('请输入邀请码')
    const input = document.createElement('input'); input.type='password'; input.placeholder='输入邀请码'; input.className='gc-input'
    bd.appendChild(input)
    chainResolve(overlayEl, resolve)

    const submit = async () => {
      const code = String(input.value || '').trim()
      if (!code) { focus(input); return }
      btnOK.disabled = true; err.textContent = ''
      try {
        await axios.post('/api/auth/invite', { code }, { withCredentials: true })
        window.dispatchEvent(new CustomEvent('gate:ok', { detail: { mode: 'invite' } }))
        closeAll(true)
      } catch (e) {
        err.textContent = e?.response?.data?.error || '邀请码错误'
        btnOK.disabled = false
        focus(input)
      }
    }
    btnOK.onclick = submit
    input.addEventListener('keydown', (e)=>{ if (e.key==='Enter') submit() })
    focus(input)
  })
}

async function showStudyLoginModal() {
  if (overlayEl) {
    return new Promise(resolve => { chainResolve(overlayEl, resolve) })
  }
  return new Promise((resolve) => {
    const { bd, err, btnOK, focus, closeAll } = createBase('学习账号登录')
    const userI = document.createElement('input'); userI.className='gc-input'; userI.placeholder='用户名'
    const passI = document.createElement('input'); passI.className='gc-input'; passI.placeholder='密码'; passI.type='password'
    bd.append(userI, passI)
    chainResolve(overlayEl, resolve)

    const submit = async () => {
      const username = userI.value.trim(), password = passI.value
      if (!username || !password) { err.textContent = '请输入用户名和密码'; return }
      btnOK.disabled = true; err.textContent = ''
      try {
        await axios.post('/api/study/auth/login', { username, password }, { withCredentials: true })
        await axios.get('/api/study/auth/status', { withCredentials: true })
        window.dispatchEvent(new CustomEvent('gate:ok', { detail: { mode: 'study' } }))
        closeAll(true)
      } catch (e) {
        err.textContent = e?.response?.data?.error || '登录失败'
        btnOK.disabled = false
        focus(userI)
      }
    }
    btnOK.onclick = submit
    passI.addEventListener('keydown', (e)=>{ if (e.key==='Enter') submit() })
    focus(userI)
  })
}

/**
 * 统一入口
 * mode:
 *  - 'invite'   仅校验邀请码
 *  - 'study'    仅校验学习登录
 *  - 'auto'     根据路径自动判断（/study 用 study）
 */
export async function ensureAccess(mode='auto', meta={}, path=window.location.pathname) {
  if (inFlight) return inFlight

  inFlight = (async () => {
    let m = mode
    if (mode === 'auto') {
      if (path.startsWith('/study')) m = 'study'
      else if (meta?.requiresInvite) m = 'invite'
      else return true
    }

    if (m === 'invite') {
      if (sessionIsOK(SS_INVITE_OK)) return true
      try {
        const { data } = await axios.get('/api/auth/status', { withCredentials: true })
        if (data?.authorized) { markSession(SS_INVITE_OK, SS_INVITE_TIME); return true }
      } catch {}
      const ok = await showInviteModal()
      if (ok) markSession(SS_INVITE_OK, SS_INVITE_TIME)
      return !!ok
    }

    if (m === 'study') {
      if (sessionIsOK(SS_STUDY_OK)) return true
      try {
        const { data } = await axios.get('/api/study/auth/status', { withCredentials: true })
        if (data?.authorized) { markSession(SS_STUDY_OK, SS_STUDY_TIME); return true }
      } catch {}
      const ok = await showStudyLoginModal()
      if (ok) markSession(SS_STUDY_OK, SS_STUDY_TIME)
      return !!ok
    }

    return true
  })()

  try { return await inFlight } finally { inFlight = null }
}

export function killGateOverlay(){
  try {
    document.querySelectorAll('.gc-overlay').forEach(n=>n.remove())
    styleEl?.remove()
  } catch {}
  overlayEl = null
  styleEl = null
}
