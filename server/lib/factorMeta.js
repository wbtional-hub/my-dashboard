// server/lib/factorMeta.js
const fs = require('fs');
const path = require('path');

function safeJSON(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch { return {}; }
}

const FACTOR_META = safeJSON(path.resolve(__dirname, '../config/factorsMeta.json'));

module.exports = { FACTOR_META };
