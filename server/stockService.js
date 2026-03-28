// server/stockService.js

const axios  = require('axios');
const iconv  = require('iconv-lite');
const pool   = require('./db');
const config = require('./config');

// ===== 工具：日期与数据清洗 =====
function todayYMD(tz = 'Asia/Taipei') {
  const parts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const y = parts.find(p => p.type === 'year').value;
  const m = parts.find(p => p.type === 'month').value;
  const d = parts.find(p => p.type === 'day').value;
  return `${y}-${m}-${d}`;
}

// 小数/整数 转 null
const toDecOrNull = v => (v === '' || v == null ? null : Number(v));
const toIntOrNull = v => (v === '' || v == null ? null : parseInt(v, 10));

// 与表结构一致的数值列清单
const NUMERIC_KEYS = new Set([
  'market_id',
  'current_price','previous_close','open_price',
  'volume','external_volume','internal_volume',
  'bid1_price','bid1_volume','bid2_price','bid2_volume','bid3_price','bid3_volume',
  'bid4_price','bid4_volume','bid5_price','bid5_volume',
  'ask1_price','ask1_volume','ask2_price','ask2_volume','ask3_price','ask3_volume',
  'ask4_price','ask4_volume','ask5_price','ask5_volume',
  'change_amount','change_percent','day_high','day_low',
  'total_volume','total_value','turnover_rate',
  'pe_ratio','pb_ratio','high_price','low_price','amplitude',
  'market_cap_free','market_cap_total','upper_limit_price','lower_limit_price'
]);

function sanitizeRow(row) {
  // record_date 兜底（若外部未传或为空）
  if (!row.record_date || !String(row.record_date).trim()) {
    row.record_date = todayYMD(); // 台北当天
  }
  // 数值字段清洗：''/null → null，并数值化
  for (const key of Object.keys(row)) {
    if (!NUMERIC_KEYS.has(key)) continue;
    if (key.endsWith('_volume') || key === 'market_id' || key === 'total_volume') {
      row[key] = toIntOrNull(row[key]);
    } else {
      row[key] = toDecOrNull(row[key]);
    }
  }
  return row;
}
// ===============================

async function upsertStockQuote(code, recordDate) {
  let row = null; // 先声明，避免 TDZ
  try {
    // 1) 拉取并解码
    const url   = `http://qt.gtimg.cn/q=${code}`;
    const resp  = await axios.get(url, { responseType: 'arraybuffer' });
    const gbk   = iconv.decode(resp.data, 'gbk');
    const raw   = (gbk.split('"')[1] || '').trim();
    const sp    = raw.split('~');

    if (sp.length <= 3) {
      console.warn(`⚠️ 接口返回格式异常，跳过 ${code}`);
      return null;
    }

    // 2) 获取最新板块配置
    let sectorsArr = [];
    try {
      sectorsArr = await config.getSectors();
    } catch (e) {
      console.error('⚠️ 获取板块配置失败：', e);
    }

    // 3) sector 匹配
    let sector = '';
    for (const { name, codes } of sectorsArr) {
      if (codes.includes(code)) { sector = name; break; }
    }
    if (!sector) sector = '未分类'; // sector 为 NOT NULL，给默认

    // 4) tabel_name 查询（根据 sector 到 application_settings 取 setting_value）
    let tabelName = '';
    try {
      const [[r]] = await pool.query(
        `SELECT DISTINCT setting_value
           FROM application_settings
          WHERE setting_name = ?`,
        [sector]
      );
      tabelName = r ? r.setting_value : '';
    } catch (e) {
      console.error('⚠️ 获取 tabel_name 失败：', e);
    }

    // 5) 构造写库对象（不要 update_time）
    row = {
      record_date:       recordDate,  // 允许外部传入，sanitize 时兜底
      stock_code:        sp[2],
      sector,
      stock_name:        sp[1],
      market_id:         sp[0],
      current_price:     sp[3],
      previous_close:    sp[4],
      open_price:        sp[5],
      volume:            sp[6],
      external_volume:   sp[7],
      internal_volume:   sp[8],
      bid1_price:        sp[9],
      bid1_volume:       sp[10],
      bid2_price:        sp[11],
      bid2_volume:       sp[12],
      bid3_price:        sp[13],
      bid3_volume:       sp[14],
      bid4_price:        sp[15],
      bid4_volume:       sp[16],
      bid5_price:        sp[17],
      bid5_volume:       sp[18],
      ask1_price:        sp[19],
      ask1_volume:       sp[20],
      ask2_price:        sp[21],
      ask2_volume:       sp[22],
      ask3_price:        sp[23],
      ask3_volume:       sp[24],
      ask4_price:        sp[25],
      ask4_volume:       sp[26],
      ask5_price:        sp[27],
      ask5_volume:       sp[28],
      trades:            sp[29],
      update_time_str:   sp[30],
      change_amount:     sp[31],
      change_percent:    sp[32],
      day_high:          sp[33],
      day_low:           sp[34],
      last_trade_summary:sp[35],
      total_volume:      sp[36],
      total_value:       sp[37],
      turnover_rate:     sp[38],
      pe_ratio:          sp[39],
      reserved_field_40: sp[40],
      high_price:        sp[41],
      low_price:         sp[42],
      amplitude:         sp[43],
      market_cap_free:   sp[44],
      market_cap_total:  sp[45],
      pb_ratio:          sp[46],
      upper_limit_price: sp[47],
      lower_limit_price: sp[48],
      tabel_name:        tabelName
    };

    // 6) 入库前清洗（空串→NULL、数值化、日期兜底）
    sanitizeRow(row);

    // 7) 是否已存在（按 record_date + stock_code）
    const [exists] = await pool.query(
      'SELECT 1 FROM stock_quotes WHERE record_date = ? AND stock_code = ?',
      [row.record_date, row.stock_code]
    );

    // 8) 执行 INSERT / UPDATE
    const cols = Object.keys(row);
    const vals = cols.map(k => row[k]);

    if (exists.length > 0) {
      // 不更新 tabel_name
      const updateCols = cols.filter(c => c !== 'tabel_name');
      const setClause  = updateCols.map(c => `\`${c}\` = ?`).join(', ');
      const updVals    = updateCols.map(c => row[c]);

      await pool.execute(
        `UPDATE stock_quotes SET ${setClause}
          WHERE record_date = ? AND stock_code = ?`,
        [...updVals, row.record_date, row.stock_code]
      );
      console.log(`🔄 [${code}] UPDATE 完成`);
    } else {
      const colClause   = cols.map(c => `\`${c}\``).join(', ');
      const placeholder = cols.map(() => '?').join(', ');
      await pool.execute(
        `INSERT INTO stock_quotes (${colClause}) VALUES (${placeholder})`,
        vals
      );
      console.log(`✨ [${code}] INSERT 完成`);
    }

    return row;
  } catch (err) {
    console.error(`✖ [${code}] 拉取或入库失败：`, err.message);
    return null;
  }
}

module.exports = { upsertStockQuote };
