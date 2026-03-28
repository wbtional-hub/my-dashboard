# TASKS

最后更新：2026-03-28

## 最新处理

### 任务名称
修复 server 启动阶段 `lotAdvice` 模块缺失兼容性问题

说明：
已按最小改动方式为 `positions` 与 `actionBoard` 增加 `lotAdvice` 兼容加载层。当前工作区已确认不再被 `Cannot find module '../lib/lotAdvice'` 阻塞，后续待继续确认 NSSM 实际运行目录与数据库可达性。

涉及文件：
- `server/lib/lotAdviceCompat.js`
- `server/routes/positions.js`
- `server/lib/actionBoard.js`
- `ai-memory/progress.md`

## 高优先级任务

### 任务名称
初始化 AI 开发记忆系统

说明：
已在项目根目录建立 `ai-memory/` 并生成基础文档，后续需在每次重要开发后同步更新。

涉及文件：
- `ai-memory/DEV_MEMORY.md`
- `ai-memory/ARCHITECTURE.md`
- `ai-memory/TASKS.md`
- `ai-memory/DECISIONS.md`
- `ai-memory/PROMPTS.md`

### 任务名称
每日复盘与股感训练模块 V1 联调

说明：
后端路由、数据库 SQL、前端页面已经新增完成，下一步需要执行建表并验证保存/回显/复制链路。

涉及文件：
- `server/routes/review.js`
- `server/sql/daily_review.sql`
- `client/src/components/DailyReview.vue`
- `client/src/components/dailyReview.logic.js`
- `client/src/components/dailyReview.css`
- `client/src/router/index.js`

### 任务名称
设计 `sys_user` 表结构

说明：
当前仓库尚未发现组织树用户表，需要先定义字段、索引、主键、唯一约束及软删除策略。

涉及文件：
- `server/query`
- `server/db.js`
- `ai-memory/DEV_MEMORY.md`
- `ai-memory/ARCHITECTURE.md`

### 任务名称
实现用户树核心 API

说明：
需要支持创建用户自动计算层级、查询整棵树、查询下级、查询上级链、防循环关系。

涉及文件：
- `server/index.js`
- `server/routes/`
- `server/lib/`

## 中优先级任务

### 任务名称
抽离组织树业务逻辑

说明：
当前后端多数逻辑直接放在 route 中，树逻辑复杂度较高，建议抽离到独立 `lib` 模块。

涉及文件：
- `server/routes/`
- `server/lib/`

### 任务名称
每日复盘模块接入 AI 真分析接口

说明：
当前已支持生成结构化 prompt 与结果占位，后续可接真实 AI 接口返回分析结果。

涉及文件：
- `server/routes/review.js`
- `client/src/components/DailyReview.vue`
- `client/src/components/dailyReview.logic.js`

### 任务名称
新增组织树前端管理页

说明：
在前端提供组织树可视化、增改父级、查看上下级链路等界面或调试面板。

涉及文件：
- `client/src/router/index.js`
- `client/src/components/`

### 任务名称
补充数据库变更说明

说明：
当前项目未发现标准迁移体系，至少需要补充 SQL 脚本与执行说明。

涉及文件：
- `server/query`
- `README.md`

## 低优先级任务

### 任务名称
为记忆系统增加更新规范

说明：
定义何时更新 `DEV_MEMORY.md`、何时记录决策、如何维护任务优先级，减少后续记忆漂移。

涉及文件：
- `ai-memory/DEV_MEMORY.md`
- `ai-memory/DECISIONS.md`
- `ai-memory/PROMPTS.md`

### 任务名称
为组织树补充自动化测试

说明：
在组织树模块落地后增加循环校验、层级计算、祖先链查询等测试。

涉及文件：
- `server/routes/`
- `server/lib/`
- 测试目录（待创建）

### 任务名称
清理示例与实际工程术语差异

说明：
后续文档中应统一使用当前工程术语，避免把 Express 路由误写成 Controller/Service/Mapper。

涉及文件：
- `ai-memory/ARCHITECTURE.md`
- `ai-memory/DEV_MEMORY.md`
