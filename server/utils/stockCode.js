// server/utils/stockCode.js

/**
 * 去掉前缀 sh/sz 并强制小写
 */
function normalizeCode(raw = '') {
  return String(raw).trim().toLowerCase().replace(/^(sh|sz)/, '')
}

/**
 * 给 6 位数字代码自动补前缀
 *  - 5xxxx 系 ETF（沪市） → sh
 *  - 6xxxx 主板（沪市） → sh
 *  - 其余（0xxxx,3xxxx,2xxxx 等深市） → sz
 *  - 已经带前缀的，原样返回
 */
function addPrefix(raw = '') {
  const code = String(raw).trim().toLowerCase()
  // 如果已经有前缀，直接返回
  if (/^(sh|sz)\d{6}$/.test(code)) {
    return code
  }
  // 6 位数字，按首位决定
  if (/^\d{6}$/.test(code)) {
    const first = code[0]
    if (first === '5' || first === '6') {
      return 'sh' + code
    } else {
      return 'sz' + code
    }
  }
  // 其它情况直接原样
  return code
}

module.exports = { normalizeCode, addPrefix }
