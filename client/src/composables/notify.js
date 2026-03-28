// 简单全局通知：notices 是响应式队列；notify(type,text,ms) 即可弹
import { reactive } from 'vue'

export const notices = reactive([])
/**
 * @param {'success'|'error'|'info'} type
 * @param {string} text
 * @param {number} timeout
 */
export function notify (type, text, timeout = 2200) {
  const id = Date.now() + Math.random()
  notices.push({ id, type, text })
  setTimeout(() => {
    const i = notices.findIndex(n => n.id === id)
    if (i >= 0) notices.splice(i, 1)
  }, timeout)
}
