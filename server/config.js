// server/config.js

const path   = require('path');
const dotenv = require('dotenv');
const pool   = require('./db'); // mysql2/promise 的连接池

// 1. 加载 .env
dotenv.config({ path: path.resolve(__dirname, '.env') });

// 2. 静态常量
const port            = parseInt(process.env.PORT, 10) || 3006;
const fetchIntervalMs = parseInt(process.env.FETCH_INTERVAL_MS, 10) || 30000;
const holidays        = [
  '2025-01-01',
  '2025-02-11','2025-02-12','2025-02-13','2025-02-14','2025-02-15','2025-02-16','2025-02-17',
  '2025-04-05',
  '2025-05-01','2025-05-02','2025-05-03',
  '2025-06-25','2025-06-26','2025-06-27',
  '2025-09-21','2025-09-22','2025-09-23',
  '2025-10-01','2025-10-02','2025-10-03','2025-10-04','2025-10-05','2025-10-06','2025-10-07'
];

// 3. 异步：从 stocks 表读取所有不同的板块，并按板块聚合代码
async function getSectors() {
  // 3.1 拿到所有不空的 sectors
  const [rows] = await pool.query(
    `SELECT DISTINCT sectors
       FROM stocks
      WHERE sectors IS NOT NULL AND sectors <> ''`
  );

  const map = {};
  // 3.2 对每个板块名再查它的股票代码
  for (const { sectors: name } of rows) {
    const [codes] = await pool.query(
      `SELECT stock_code
         FROM stocks
        WHERE sectors = ?`,
      [name]
    );
    map[name] = codes.map(r => r.stock_code);
  }

  // 3.3 格式化输出
  return Object.entries(map)
    .map(([name, codes]) => ({ name, codes }));
}

// 4. 异步：把所有板块的 codes 扁平合并，并去重
async function getStocks() {
  const sectors = await getSectors();
  const allCodes = sectors.flatMap(s => s.codes);
  return Array.from(new Set(allCodes));
}

// 5. 导出
module.exports = {
  port,
  fetchIntervalMs,
  holidays,
  // 下面两个方法都要 async/await 调用
  getSectors,
  getStocks,
  // 同时保留 db 配置，给 mysql2/promise pool 使用
  db: {
    host:     process.env.DB_HOST     || 'localhost',
    port:     parseInt(process.env.DB_PORT, 10) || 3388,
    user:     process.env.DB_USER     || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_DATABASE || 'my-dashboard'
  }
};
// // server/config.js
// const path   = require('path');
// const dotenv = require('dotenv');

// // 加载 .env 文件
// dotenv.config({ path: path.resolve(__dirname, '.env') });

// // —— 1. 板块配置 ——
// // 默认板块：config/sectors.json
// const defaultSectors = require(path.resolve(__dirname, 'config/sectors.json'));

// // —— 辅助：自动补市场前缀 ——
// // 规则：
// //  - 已带 sh/ sz 前缀的，原样返回  
// //  - 纯数字代码：6 开头自动补 sh，其它（0/3/…) 自动补 sz  
// //  - 其余格式，trim 后原样返回
// function normalizeCode(raw) {
//   const code = (raw || '').trim().toLowerCase();
//   if (!code) return null;
//   if (/^(sh|sz)/.test(code)) {
//     return code;
//   }
//   if (/^\d+$/.test(code)) {
//     return code.startsWith('6') ? `sh${code}` : `sz${code}`;
//   }
//   return code;
// }

// // —— 辅助：解析逗号分隔字符串为数组，并自动补前缀
// function parseList(str = '') {
//   return str
//     .split(',')
//     .map(normalizeCode)
//     .filter(Boolean);
// }

// // —— 辅助：解析环境变量中的板块设置，格式 "板块A:code1,code2;板块B:code3,code4"
// function parseSectorsEnv(str = '') {
//   return str
//     .split(';')
//     .map(item => {
//       const [name, codes] = item.split(':');
//       return {
//         name:  (name  || '').trim(),
//         codes: parseList(codes || '')
//       };
//     })
//     .filter(sec => sec.name && sec.codes.length);
// }

// // —— 最终板块列表 —— 环境变量覆盖，否则取默认 JSON
// const sectors = process.env.SECTOR_CONFIG
//   ? parseSectorsEnv(process.env.SECTOR_CONFIG)
//   : defaultSectors;

// // —— 股票列表 ——
// // 优先 ENV，格式 "600519,000001,…"（或直接写 "sh600519,sz000001,…"）
// // 否则扁平化所有板块 codes
// const stocks = process.env.STOCK_CODES
//   ? parseList(process.env.STOCK_CODES)
//   : sectors.flatMap(sec => sec.codes);

// // —— 节假日列表 —— YYYY-MM-DD 格式
// const holidays = [
//   '2025-01-01',
//   '2025-02-11','2025-02-12','2025-02-13','2025-02-14','2025-02-15','2025-02-16','2025-02-17',
//   '2025-04-05',
//   '2025-05-01','2025-05-02','2025-05-03',
//   '2025-06-25','2025-06-26','2025-06-27',
//   '2025-09-21','2025-09-22','2025-09-23',
//   '2025-10-01','2025-10-02','2025-10-03','2025-10-04','2025-10-05','2025-10-06','2025-10-07'
// ];

// // —— 导出所有配置 —— 
// module.exports = {
//   // （可选）在 index.js 里读取：config.port  
//   port:             parseInt(process.env.PORT,           10) || 3006,

//   // 数据库连接
//   db: {
//     host:     process.env.DB_HOST     || 'localhost',
//     port:     parseInt(process.env.DB_PORT, 10) || 3388,
//     user:     process.env.DB_USER     || 'root',
//     password: process.env.DB_PASSWORD || '',
//     database: process.env.DB_DATABASE || 'my-dashboard'
//   },

//   // 抓取间隔（毫秒）
//   fetchIntervalMs: parseInt(process.env.FETCH_INTERVAL_MS, 10) || 30000,

//   // 板块、股票、节假日
//   sectors,
//   stocks,
//   holidays
// };