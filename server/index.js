// server/index.js
console.log('BOOT_FROM:', __filename);
console.log('CWD:', process.cwd());
console.log('NODE_ENV:', process.env.NODE_ENV);

const path        = require('path');
const config      = require('./config');
const express     = require('express');
const http        = require('http');
const { Server }  = require('socket.io');
const cors        = require('cors');
const morgan      = require('morgan');
const helmet      = require('helmet');
const compression = require('compression');
const session     = require('express-session');

// 路由模块
const heatRouter       = require('./routes/heat');
const sectorsRouter    = require('./routes/sectors');
const stocksRouter     = require('./routes/stocks');
const quotesRouter     = require('./routes/quotes');
const positionsRouter  = require('./routes/positions');  // 包含 /api/positions/:code/* 与 /api/positions/:code/lots
const lotsRouter       = require('./routes/lots');        // 新增：仅负责 /api/lots/:lotId/sell
const settingsRouter   = require('./routes/settings');
const decisionRouter   = require('./routes/decision');
const bollingerRouter  = require('./routes/bollinger');
const indicatorsRouter = require('./routes/indicators');
const stocksSetRouter  = require('./routes/stocksSet');
const authRouter       = require('./routes/auth');
const tradesRouter     = require('./routes/trades');
const quantRouter      = require('./routes/quantBacktest');
const quantRoutes      = require('./routes/quant');
const etfRoutes        = require('./routes/etf');
const studyRouter      = require('./routes/study');
const { startScheduler } = require('./scheduler');
const backtestRouter   = require('./routes/backtest');
const factorsRouter    = require('./routes/factors');
const paramsRouter     = require('./routes/params');
const strategyLog = require('./routes/strategyLog');
const reviewRouter     = require('./routes/review');
const accountProfileRouter = require('./routes/accountProfile');
const actionsRouter    = require('./routes/actions');


// 打印关键配置
console.log('🗄 数据库配置：', config.db);
console.log('⏱ 抓取间隔（ms）：', config.fetchIntervalMs);
console.log('📈 监控股票列表：', config.stocks);
console.log('📊 板块配置：', config.sectors);

const app = express();
app.set('etag', false);

/* ---------- 安全/日志/压缩 ---------- */
app.use(helmet({
  contentSecurityPolicy: { useDefaults: true, directives: { upgradeInsecureRequests: null } },
  hsts: false,
  crossOriginEmbedderPolicy: false,
}));
app.use(morgan('combined'));
const _compressionFilter = compression.filter;
app.use(compression({
  filter(req, res) {
    if ((req.headers.accept && req.headers.accept.includes('text/event-stream')) ||
        (req.path && req.path.includes('/api/heat/backtest/stream'))) {
      return false;
    }
    return _compressionFilter(req, res);
  }
}));

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: false }));

/* ---------- CORS ---------- */
const ALLOW_ORIGINS = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3006',
  'http://127.0.0.1:3006',
  'http://124.220.158.213:3006',
]);
const corsOptions = {
  origin(origin, cb) {
    if (!origin) return cb(null, true);
    cb(null, ALLOW_ORIGINS.has(origin));
  },
  credentials: true,
  methods: ['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'],
  allowedHeaders: ['Content-Type','Authorization','X-User-Id','X-Requested-With','Accept'],
  exposedHeaders: ['Content-Disposition'],
  maxAge: 86400,
  optionsSuccessStatus: 204
};
app.use(cors(corsOptions));
app.options(/.*/, cors(corsOptions));

/* ---------- Session ---------- */
app.use(session({
  name: 'mdash.sid',
  secret: process.env.SESSION_SECRET || 'CHANGE_ME_STRONG_SECRET',
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: false, maxAge: 5 * 60 * 1000 }
}));

/* ---------- 路由 ---------- */
app.use('/api/sectors',    sectorsRouter);
app.use('/api/stocks',     stocksRouter);
app.use('/api/quotes',     quotesRouter);
app.use('/api/positions',  positionsRouter);  // ✅ 只挂一次
app.use('/api/lots',       lotsRouter);       // ✅ 新增，专管 /api/lots/:lotId/sell
app.use('/api/settings',   settingsRouter);
app.use('/api/decision',   decisionRouter);
app.use('/api/bollinger',  bollingerRouter);
app.use('/api/indicators', indicatorsRouter);
app.use('/api/stocksSet',  stocksSetRouter);
app.use('/api/auth',       authRouter);
app.use('/api/trades',     tradesRouter);
app.use('/api/heat',       heatRouter);
app.use('/api/quant',      quantRouter);
app.use('/api/quant',      quantRoutes);
app.use('/api/quant/strategies', require('./routes/strategies'));
app.use('/api/etf',        etfRoutes);
app.use('/api',            require('./routes/spend'));
app.use('/api/heat/backtest', backtestRouter);
app.use('/api/factors',    factorsRouter);
app.use('/api/params',     paramsRouter);
app.use('/api/positionCockpit', require('./routes/positionCockpit'));
app.use('/api/review',     reviewRouter);
app.use('/api/account-profile', accountProfileRouter);
app.use('/api/actions',    actionsRouter);
app.use('/api', strategyLog);

/* ---------- 学习分析路由 ---------- */
const STUDY_OPEN_PREFIXES = ['/dicts','/auth/status','/auth/login','/auth/logout'];
app.use('/api/study', (req, res, next) => {
  console.log('[study gate]', req.method, 'baseUrl=', req.baseUrl, 'path=', req.path);
  console.log('[study gate] originalUrl=', req.originalUrl);
  const p = req.path.replace(/\/+$/, '');
  const isOpen = STUDY_OPEN_PREFIXES.some(pre => p === pre || p.startsWith(pre + '/'));
  if (isOpen) return next();
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  if (req.session && req.session.studyUserId) return next();
  return res.status(200).json({ authorized: false });
}, studyRouter);

/* ---------- 健康/兜底 ---------- */
app.get('/health', (_, res) => res.send('OK'));
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API route not found', path: req.originalUrl });
});

/* ---------- 静态资源（生产） ---------- */
if (process.env.NODE_ENV === 'production') {
  const clientDist = path.resolve(__dirname, '../client/dist');
  app.use(express.static(clientDist, { maxAge: '1d', index: false }));
  app.get(/^\/(?!api\/).*/, (req, res) => {
    res.sendFile(path.resolve(clientDist, 'index.html'));
  });
}

/* ---------- HTTP + WS ---------- */
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin(origin, cb) { if (!origin) return cb(null, true); cb(null, ALLOW_ORIGINS.has(origin)); },
    credentials: true,
    methods: ['GET','POST'],
    allowedHeaders: ['Content-Type','Authorization','X-User-Id','X-Requested-With','Accept']
  }
});
io.on('connection', socket => {
  console.log('🔌 WS 客户端连接：', socket.id);
  socket.on('disconnect', () => console.log('❎ WS 客户端断开：', socket.id));
});
startScheduler(io);

const PORT = process.env.PORT || config.port || 3006;
server.listen(PORT, () => console.log(`🚀 服务已启动，端口 ${PORT}`));

const shutdown = () => { console.log('🛑 正在关闭服务...'); server.close(() => process.exit(0)); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
