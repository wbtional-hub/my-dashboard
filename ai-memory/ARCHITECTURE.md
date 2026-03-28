# ARCHITECTURE

最后更新：2026-03-20

## 1. 技术栈

- 前端：Vue 3、Vue Router、Vite、ECharts、Axios
- 后端：Node.js、Express 5、Socket.IO、Express Session
- 数据库：MySQL
- 数据访问：`mysql2/promise` 连接池 + SQL 直写
- 运行形态：前后端分离开发，生产环境可由 Express 托管 `client/dist`

## 2. 目录结构

```text
my-dashboard/
├─ client/
│  ├─ src/
│  │  ├─ components/        # 主要页面与业务组件
│  │  ├─ composables/       # 组合式逻辑
│  │  ├─ config/            # 前端静态配置
│  │  ├─ plugins/           # ECharts 等插件注册
│  │  ├─ router/            # Vue Router 配置
│  │  └─ utils/             # 工具函数与访问控制
│  └─ dist/                 # 前端构建产物
├─ server/
│  ├─ routes/               # 后端 API 路由
│  ├─ lib/                  # 回测/指标等业务库
│  ├─ backtest/             # 回测相关实现
│  ├─ config/               # 后端静态配置
│  ├─ utils/                # 后端工具
│  ├─ db.js                 # MySQL 连接池
│  ├─ index.js              # 服务入口
│  └─ scheduler.js          # 定时任务入口
└─ ai-memory/               # AI 开发记忆系统
```

## 3. 数据模型

当前扫描到的核心表或表概念：

- `application_settings`
  - 系统配置、板块配置、邀请码、学习目标原始设置等
- `stocks`
  - 股票列表、板块归属
- `stock_quotes`
  - 行情与历史价格数据
- `positions`
  - 持仓汇总信息
- `trades`
  - 交易流水
- `position_lots`
  - 持仓分笔
- `lot_closures`
  - 分笔卖出记录
- `quant_strategy`
  - 量化策略主表
- `quant_strategy_condition`
  - 量化策略条件
- `study_users`
  - 学习模块用户
- `study_*`
  - 学习分析相关多张表

目标新增模型：

- `sys_user`
  - 用于组织树
  - 计划字段至少包含：`parent_user_id`、`level_no`、`tree_path`

## 4. 核心模块

- 服务入口与中间件
  - `server/index.js`
- 数据库连接
  - `server/db.js`
- 行情与股票
  - `server/routes/stocks.js`
  - `server/routes/quotes.js`
  - `server/routes/sectors.js`
- 持仓与交易
  - `server/routes/positions.js`
  - `server/routes/trades.js`
  - `server/routes/lots.js`
  - `server/routes/positionCockpit.js`
- 量化与回测
  - `server/routes/quant.js`
  - `server/routes/quantBacktest.js`
  - `server/routes/backtest.js`
  - `server/routes/factors.js`
  - `server/routes/params.js`
- 权限与访问控制
  - `server/routes/auth.js`
  - `client/src/utils/gateCenter.js`
  - `client/src/router/index.js`
- 支出管理
  - `server/routes/spend.js`
  - `client/src/components/SpendHub.vue`
  - `client/src/components/SpendReport.vue`
- 每日复盘
  - `server/routes/review.js`
  - `client/src/components/DailyReview.vue`
  - `client/src/components/DailyReviewCalendar.vue`
  - `client/src/components/dailyReview.logic.js`
- 学习分析
  - `server/routes/study.js`
  - `client/src/components/StudyAnalytics.vue`

## 5. 设计模式

- 前端采用页面组件 + `*.logic.js` 的逻辑拆分模式。
- 后端以“按业务分路由文件”的模块化组织方式为主。
- 数据访问未使用 ORM，采用 SQL 直写。
- 认证采用 session 为主，而不是 JWT。
- 部分业务通过定时任务与 WebSocket 推送更新。

关于目标用户树模块的建议模式：

- 继续沿用当前项目风格时，可采用：
  - `server/routes/users.js` 负责 API
  - `server/lib/userTree.js` 负责树逻辑与防循环校验
  - `server/query` 或独立 SQL 文档维护建表脚本

## 6. API 结构

当前主要 API 挂载：

- `/api/sectors`
- `/api/stocks`
- `/api/quotes`
- `/api/positions`
- `/api/lots`
- `/api/settings`
- `/api/decision`
- `/api/bollinger`
- `/api/indicators`
- `/api/stocksSet`
- `/api/auth`
- `/api/trades`
- `/api/heat`
- `/api/quant`
- `/api/etf`
- `/api/spend/*`
- `/api/study/*`
- `/api/factors`
- `/api/params`
- `/api/positionCockpit`
- `/api/review`
- `/api/review/dates`
- `/api/trades/dates`
- `/api/strategy/log`

建议新增的组织树 API：

- `POST /api/users`
- `GET /api/users/tree`
- `GET /api/users/:id/children`
- `GET /api/users/:id/ancestors`
- `PATCH /api/users/:id/parent`

说明：

- 当前仓库未发现 `UserController` / `UserService` / `UserMapper`。
- 若后续要实现组织树，建议按当前 Node 工程风格设计，而不是强行套用 Java 分层命名。
