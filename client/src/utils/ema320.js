// src/utils/ema320.js

/**
 * 计算 EMA 序列
 * @param {number[]} values    - 原始数据（如收盘价）
 * @param {number}   period    - 周期（320）
 * @returns {number[]}         - 与 values 等长的 EMA 序列
 */
export function calcEMA(values, period = 320) {
  if (!Array.isArray(values) || !values.length) return [];
  const k = 2 / (period + 1);
  const result = [ values[0] ];
  for (let i = 1; i < values.length; i++) {
    result[i] = values[i] * k + result[i - 1] * (1 - k);
  }
  return result;
}


export function generateCrossSignals(
  dates,
  prices,
  ema,
  stockCode
) {
  const signals = [];
  let mode = null;
  let accumPct = 0;

  const stockType = getStockType(stockCode);
  const { upThreshold, downThreshold } = adjustThresholds(stockType);  // 使用新的阈值

  console.log(`Adjusted Thresholds: upThreshold = ${upThreshold}, downThreshold = ${downThreshold}`);

  for (let i = 1; i < prices.length; i++) {
    const prevDiff = prices[i - 1] - ema[i - 1];
    const currDiff = prices[i] - ema[i];
    const price = prices[i];
    const level = ema[i];
    const dailyPct = (price - prices[i - 1]) / prices[i - 1];  // 计算涨跌幅

    // 上穿 / 下穿检测
    if (prevDiff <= 0 && currDiff > 0) {
      mode = 'up'; accumPct = 0;
    } else if (prevDiff >= 0 && currDiff < 0) {
      mode = 'down'; accumPct = 0;
    }

    // 生成买入信号
    if (mode === 'up') {
      if (dailyPct > 0) accumPct += dailyPct;
      if (accumPct >= upThreshold && price > level) {
        const priceChangeText = `(${fmtPct(dailyPct)})`;
        const priceChangeColor = dailyPct < 0 ? 'green' : 'red';

        signals.push({
          type: 'buy',
          coord: [dates[i], price],
          text: `买入 ${priceChangeText}`,
          color: '#f00303ff',
          priceChange: priceChangeText,
          priceChangeColor: priceChangeColor,
          stopLoss: +(price * 0.98).toFixed(2),
          takeProfit: +(price * 1.03).toFixed(2),
          arrowColor: 'red'
        });
        mode = null; accumPct = 0;
      }
    }

    // 生成卖出信号
    if (mode === 'down') {
      if (dailyPct < 0) accumPct += -dailyPct;
      if (accumPct >= downThreshold && price < level) {
        const priceChangeText = `(${fmtPct(dailyPct)})`;
        const priceChangeColor = dailyPct < 0 ? 'green' : 'red';

        signals.push({
          type: 'sell',
          coord: [dates[i], price],
          text: `卖出 ${priceChangeText}`,
          color: '#05b32bff',
          priceChange: priceChangeText,
          priceChangeColor: priceChangeColor,
          arrowColor: 'green'
        });
        mode = null; accumPct = 0;
      }
    }
  }

  return signals;
}


/**
 * 格式化涨跌幅百分比为字符串
 * @param {number} pct - 涨跌幅
 * @returns {string} 格式化后的字符串，例如 (+3.45%) 或 (-3.45%)
 */
function fmtPct(pct) {
  if (pct === null || !isFinite(pct)) return '--';
  return (pct >= 0 ? '+' : '') + (pct * 100).toFixed(2) + '%';
}


/**
 * 根据股票代码判断股票类型
 * @param {string} stockCode - 股票代码
 * @returns {string} 股票类型 ('ETF', 'Mainboard', 'Growth')
 */
export function getStockType(stockCode) {
  // 去掉 "sh" 或 "sz" 前缀
  const code = stockCode.replace(/^(sh|sz)/i, '');

  // ETF 股票：代码以 "510" 或 "159" 开头
  if (code.startsWith('510') || code.startsWith('159')) {
    return 'ETF';
  }

  // 创业板/科创板 股票：代码以 "300"（创业板）或 "688"（科创板）开头
  if (code.startsWith('300') || code.startsWith('688')) {
    return 'Growth';
  }

  // 主板股票：代码以 "6" 开头，且不是 ETF 或 创业板/科创板 股票
  if (code.startsWith('6')) {
    return 'Mainboard';
  }

  // 默认返回：主板
  return 'Mainboard';
}
function adjustThresholds(stockType) {
  let upThreshold = 0.015;
  let downThreshold = 0.005;

  if (stockType === 'ETF') {
    upThreshold = 0.015;
    downThreshold = 0.005;
  } else if (stockType === 'Mainboard') {
    upThreshold = 0.02;
    downThreshold = 0.01;
  } else if (stockType === 'Growth') {
    upThreshold = 0.025;
    downThreshold = 0.015;
  }

  return { upThreshold, downThreshold };
}

