// server/scheduler.js

const { upsertStockQuote } = require('./stockService');
const { fetchIntervalMs: intervalMs, holidays, getStocks } = require('./config');

// —— 交易时段常量 —— 同前
const MORNING_START   = 9 * 60 + 30;
const MORNING_END     = 11 * 60 + 32;
const AFTERNOON_START = 13 * 60;
const AFTERNOON_END   = 15 * 60 + 2; // 修正为 15:02

let timerId = null;
let isRunning = false;

/** 是否在交易时段内 */
function isTradingTime() {
  const now = new Date();
  const m = now.getHours() * 60 + now.getMinutes();
  return (m >= MORNING_START && m <= MORNING_END)
      || (m >= AFTERNOON_START && m <= AFTERNOON_END);
}

/** 是否交易日（排除周末和节假日） */
function isTradingDay(date = new Date()) {
  const weekday = date.getDay(); // 0=周日,6=周六
  if (weekday === 0 || weekday === 6) return false;

  const todayStr = date.toISOString().slice(0, 10);
  if (holidays.includes(todayStr)) return false;

  return true;
}

/**
 * 拉取、写库，然后通过 io 广播
 * @param {import('socket.io').Server} io
 */
async function fetchAndBroadcast(io) {
  const now = new Date();
  if (!isTradingDay(now) || !isTradingTime() || isRunning) {
    return;
  }
  isRunning = true;

  // —— 动态从数据库获取最新股票列表 —— 
  let codes;
  try {
    codes = await getStocks();
  } catch (err) {
    console.error('⚠️ 无法获取股票列表：', err);
    isRunning = false;
    return;
  }
function todayYMD(tz = 'Asia/Taipei') {
  const parts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const y = parts.find(p => p.type === 'year').value;
  const m = parts.find(p => p.type === 'month').value;
  const d = parts.find(p => p.type === 'day').value;
  return `${y}-${m}-${d}`;
}
  // 去重
  const uniqueCodes = Array.from(new Set(codes));
  const today = todayYMD();

  console.log(`[${now.toLocaleTimeString()}] 开始抓取：${uniqueCodes.join(',')}`);

  const failed = [];
  for (const code of uniqueCodes) {
    try {
      const data = await upsertStockQuote(code, today);
      if (data) {
        io.emit('price-update', data);
        console.log(`✔ ${code} 完成`);
      } else {
        console.warn(`⚠ ${code} 无新数据，已跳过`);
      }
    } catch (err) {
      console.error(`✖ ${code} 拉取或入库失败：`, err.message);
      failed.push(code);
    }
  }

  if (failed.length) {
    console.error(`[${now.toLocaleTimeString()}] 以下股票失败：${failed.join(',')}`);
  }

  isRunning = false;
}

/** 启动调度器 */
function startScheduler(io) {
  // 立即执行一次
  fetchAndBroadcast(io).catch(console.error);

  // 然后按间隔循环
  (function loop() {
    timerId = setTimeout(async () => {
      await fetchAndBroadcast(io).catch(console.error);
      loop();
    }, intervalMs);
  })();

  console.log(`调度器已启动，间隔 ${intervalMs}ms`);
}

/** 停止调度器 */
function stopScheduler() {
  if (timerId) {
    clearTimeout(timerId);
    timerId = null;
    console.log('[Scheduler] 已停止');
  }
}

module.exports = { startScheduler, stopScheduler };
