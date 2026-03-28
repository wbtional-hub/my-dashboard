# progress

最后更新：2026-03-28

## 本轮处理

- 只针对 `server` 启动失败执行最小修复，未扩功能、未重构、未改路由结构。
- 排查 `server/routes/positions.js -> server/lib/lotAdvice.js` 与 `server/lib/actionBoard.js -> server/lib/lotAdvice.js` 调用链。
- 确认源码中的 `server/lib/lotAdvice.js` 存在且导出 `getLotAdviceLite`、`buildLotActionReminder`，当前工作区可正常被 Node 加载。
- 新增 `server/lib/lotAdviceCompat.js`，在 `lotAdvice.js` 缺失时提供同签名兜底实现，避免服务因单文件缺失直接启动失败。
- 将 `positions.js` 和 `actionBoard.js` 的引用切换到兼容加载层。

## 验证结论

- 在当前工作区中，`lotAdvice` 模块和相关调用链可以正常加载，`Cannot find module '../lib/lotAdvice'` 未复现。
- `node index.js` 已越过 `lotAdvice` 加载阶段。
- 当前启动继续失败的实际阻塞点为数据库连接：`connect EPERM 127.0.0.1:3388`。

## 后续关注

- 需要在实际 NSSM 运行环境确认 `server/lib/lotAdvice.js` 是否存在于服务使用的目录。
- 在数据库端口/权限恢复后，再做一次完整服务启动验证。
