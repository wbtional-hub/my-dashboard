# DEV_MEMORY

最后更新：2026-03-20

## 1. 当前开发阶段

项目当前处于“现有行情/仓位/学习分析系统持续迭代，并已新增每日复盘与股感训练模块 V1，用户树形组织模块尚未启动”的阶段。

- 现有主线功能已经覆盖行情、持仓、交易、策略回测、支出管理、学习分析等模块。
- 目标中的“金字塔组织架构（`sys_user`）”尚未在当前仓库中落地。
- 本次已初始化 AI 开发记忆系统，后续可在每次开发前读取本文件并在开发后更新。

## 2. 已完成功能

- 前端已搭建 Vue 3 + Vite 单页应用，包含多个业务页面：
  - 大盘/热度看板
  - 个股行情与指标
  - 持仓管理
  - 仓位驾驶舱
  - 参数回测/量化策略
  - 支出管理
  - 学习分析
- 后端已搭建 Express + MySQL API 服务。
- 已存在数据库访问层基础能力：
  - `server/db.js` 使用 `mysql2/promise` 连接池
  - 各路由模块直接执行 SQL
- 已完成的用户访问控制能力：
  - 邀请码访问：`server/routes/auth.js`
  - 学习模块独立 session 认证：`server/routes/study.js`
- 已完成的持仓交易主线能力：
  - `positions` 汇总读取与保存
  - `trades` 买卖记录
  - `lots` 分笔卖出
  - `positionCockpit` 汇总看板
- 已完成的量化/分析类能力：
  - 热度排行
  - 指标、布林线、决策建议
  - 参数/策略回测
  - ETF 列表与分类
- 已完成的支出与学习模块：
  - 支出账本、分类、报表、导入导出
  - 学习考试、分数线、目标、预测等接口
- 已完成每日复盘模块 V1：
  - 新增单页复盘页面
  - 新增分笔持仓快照接口
  - 支持当天复盘保存与回显
  - 同一天只保留一条复盘主记录，保存时按日期覆盖更新
  - 支持简版系统自动分析
  - 支持复制复盘摘要与 AI 提示词
  - 已升级为日历驱动入口
  - 支持按月加载“已复盘日期”和“有买入日期”状态点
  - 支持点击日期切换复盘内容

## 3. 未完成功能

以下内容在当前工程中未发现已实现代码：

- `sys_user` 表及其树形组织字段：
  - `parent_user_id`
  - `level_no`
  - `tree_path`
- 用户树形组织相关 API
- 用户树形组织 Service / Mapper / Entity 分层
- 防循环父子关系校验
- 下级查询、上级链查询、整棵组织树查询
- 创建用户时自动计算层级和路径

## 4. 当前任务

当前任务为初始化 AI 记忆系统，并基于当前代码扫描结果记录项目实际状态。

当前新增进展：

- 已新增 `server/routes/review.js`
- 已新增 `client/src/components/DailyReview.vue`
- 已新增 `client/src/components/dailyReview.logic.js`
- 已新增 `client/src/components/dailyReview.css`
- 已新增 `client/src/components/DailyReviewCalendar.vue`
- 已新增复盘模块 SQL：`server/sql/daily_review.sql`
- 已在前端路由与导航中接入“每日复盘”入口

补充结论：

- 未发现 `sys_user` 表相关 SQL 或字段引用。
- 未发现 `UserController`、`UserService`、`UserMapper`、`User` 实体等 Java/MyBatis 风格结构。
- 当前项目实际为 Node.js + Express + MySQL + Vue 3 架构。

## 5. 下一步任务

- 设计并落地 `sys_user` 表结构。
- 明确组织树模块采用的实现方式：
  - 保持当前 Express + SQL 直写风格
  - 或新增 service/repository 抽象层
- 新增用户树 API：
  - 创建用户并自动计算 `level_no`、`tree_path`
  - 查询整棵组织树
  - 查询直属/全部下级
  - 查询上级链
  - 防循环关系校验
- 规划前端管理界面或调试接口。
- 为树关系补充测试用例或最少可验证脚本。

## 6. 最近修改文件

按文件时间扫描，最近有改动的业务文件包括：

- `client/src/components/positionCockpit.logic.js`
- `client/src/components/positionCockpit.strategy.js`
- `server/routes/strategyLog.js`
- `client/src/components/PositionCockpit.vue`
- `client/src/components/positionCockpit.css`
- `client/src/components/HoldingsActionList.vue`
- `server/index.js`
- `client/src/components/MyPosition.vue`
- `server/routes/trades.js`
- `client/src/components/myPosition.logic.js`
- `server/routes/positions.js`
- `server/routes/positionCockpit.js`
- `server/routes/review.js`
- `server/sql/daily_review.sql`
- `client/src/components/DailyReview.vue`
- `client/src/components/dailyReview.logic.js`
- `client/src/components/dailyReview.css`
- `client/src/components/DailyReviewCalendar.vue`
- `client/src/router/index.js`
- `client/src/App.vue`

## 7. 风险点

- 风险 1：需求示例与当前工程技术栈不一致。
  - 示例偏向 Java Controller/Service/Mapper 分层。
  - 当前工程是 Express 路由直接操作 MySQL。
- 风险 2：当前仓库中没有 `sys_user` 现成实现，后续属于新增模块而非补全模块。
- 风险 3：尚未发现数据库迁移体系，新增表结构可能需要手工 SQL 管理。
- 风险 4：后端路由文件较多，部分业务逻辑直接写在路由里，扩展复杂树逻辑时可维护性会下降。
- 风险 5：目前缺少自动化测试脚本，树形结构、防循环、层级回溯等逻辑容易产生回归问题。
- 风险 6：前端构建依赖 Rollup 可选二进制包，当前环境可能因缺少 `@rollup/rollup-linux-x64-gnu` 导致 `npm run build` 失败。

## 用户树模块扫描结果

目标模块：金字塔组织架构（`sys_user`）

- 数据库字段：未知，当前仓库未发现 `sys_user` / `parent_user_id` / `level_no` / `tree_path`
- 实体类：未知，当前仓库未发现对应实体层
- Service 逻辑：未知，当前仓库未发现对应服务层
- Controller 接口：未知，当前仓库未发现对应控制器层

功能完成度判断：

- 创建用户自动计算层级：未完成
- 查询组织树：未完成
- 查询下级：未完成
- 查询上级链：未完成
- 防循环关系：未完成
