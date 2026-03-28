// server/db.js
require('dotenv').config();
const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host:     process.env.DB_HOST,
  port:     process.env.DB_PORT,
  user:     process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE,
  charset:  'utf8mb4',
  waitForConnections: true,
  connectionLimit:   10,
  queueLimit:        0
});

// 测试连接和库是否正确
(async () => {
  try {
    const [rows] = await pool.query('SELECT DATABASE() AS db');
    console.log('🗄  已连接数据库：', rows[0].db);
  } catch (err) {
    console.error('❌ 无法连接数据库：', err.message);
    process.exit(1);
  }
})();

module.exports = pool;
