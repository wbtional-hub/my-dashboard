// src/utils/stockSelector.js

import axios from 'axios';  // 用于获取数据
import { calcEMA, generateCrossSignals } from '@/utils/ema320.js';  // 导入EMA和信号生成的工具函数

// 布林带计算函数（60天，2σ）
async function calcBB(code, period = 60, k = 2) {
  const { data } = await axios.get(`/api/stocks/${code}/history`, { params: { limit: period } });
  const closes = data.map(item => item.current_price);
  const p = Math.min(period, closes.length);
  const mid = [], up = [], low = [];

  for (let i = 0; i < closes.length; i++) {
    if (i < p - 1) { 
      mid.push(null); up.push(null); low.push(null); 
    } else {
      const slice = closes.slice(i - p + 1, i + 1);
      const m = slice.reduce((a, b) => a + b, 0) / p;
      const variance = slice.reduce((a, b) => a + Math.pow(b - m, 2), 0) / p;
      const sd = Math.sqrt(variance);
      mid.push(m);
      up.push(m + k * sd);
      low.push(m - k * sd);
    }
  }

  return { upper: up, lower: low, middle: mid };
}

// EMA320 买入信号生成
function checkEMA320Signals(stock) {
  const ema320 = calcEMA(stock.historyPrices, 320);
  const crossSignals = generateCrossSignals(stock.dates, stock.historyPrices, ema320, stock.code);
  return crossSignals.some(sig => sig.type === 'buy');
}

// 价格趋势判断：近20日价格走势是否向上
function checkPriceTrend(stock) {
  const last20Prices = stock.historyPrices.slice(-20);
  const trend = (last20Prices[last20Prices.length - 1] - last20Prices[0]) / last20Prices[0];
  return trend > 0;
}

// 筛选股票的核心逻辑
export async function filterStocks(stocks) {
  const filteredStocks = [];
  let progress = 0;

  // 进度条更新函数
  const updateProgress = () => {
    progress += 10;
    if (progress > 100) progress = 100;
  };

  for (let i = 0; i < stocks.length; i++) {
    const stock = stocks[i];
    console.log("正在筛选股票：", stock.stock_name);

    // 布林带模型：当前价格是否在中轨以上
    const { upper, middle } = await calcBB(stock.code, 60, 2);
    if (stock.currentPrice <= middle) {
      console.log(`${stock.stock_name} 未通过布林带规则`);
      continue;
    }

    // 使用 EMA320 检查买入信号
    if (!checkEMA320Signals(stock)) {
      console.log(`${stock.stock_name} 未通过 EMA320 买入信号`);
      continue;  
    }

    // 近20日价格走势：趋势是否向上
    if (!checkPriceTrend(stock)) {
      console.log(`${stock.stock_name} 未通过价格趋势规则`);
      continue;  
    }

    // 满足所有条件的股票加入到结果中
    filteredStocks.push(stock);
    updateProgress();  // 更新进度条
  }

  console.log("筛选后的符合条件的股票：", filteredStocks);
  return filteredStocks;
}
