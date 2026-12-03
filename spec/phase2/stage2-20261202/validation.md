# Stage 2 · 验收与交接

状态为 `planning`，依赖 Stage 1 返修和 owner 复验。预定单阶段演示命令在所列测试创建后可运行。

```sh
npm test -- tests/pi-session.test.ts
npm run typecheck && npm run test:coverage
```

## 验收清单

- [ ] 给定人工指定的邀请用例与观察目标，真实 SDK 以确定性提供商在允许的阶段发起一次合法只读观察，执行结果回给模型，并能按 run/session/case 查到持久事件与会话结果。
- [ ] 在 `plan` 或未授予 `browser` 能力时看不到浏览器工具，禁止调用不能触达 handler。非法参数返回 `INVALID_PARAMS`。
- [ ] 分别触及回合及工具调用上限，后续工作未派发；取消传递到在途调用并返回 `cancelled`，未完成项可读回。
- [ ] Pi SDK 接线检查确认只开放明确授权的项目工具，执行路径复用 executor。记录模型 id、计数及可得费用，检查凭据值未落盘。
- [ ] 原生拒绝与领域事件分别可核对；Pi transcript 可重开且无额外资源入口；按实际请求和派发验证批量预算。

## 实测与评审

待实现后贴首红、转绿、三条门槛命令摘要及覆盖率，记录实际 SDK 绑定复核结果。人工真实模型使用 `deepseek-flash`；凭据环境变量名待 owner。Phase 2 最终真实模型验收在 [Stage 3](../stage3-20261202/validation.md)。

## 交接产出

向 Stage 3 交付一个角色／用例会话的调用方式、终态及未完成项、预算计数规则和 `sessions/<sessionId>.json` 的复核方法。当前为预期交接。
