# Stage 2 · 实现计划

按[需求](requirement.md)和 [TDD 流程](../README.md#tdd-与完成前验证)先红后绿。下列测试是开工后创建的目标入口，当前无运行结果。

| 顺序 | 输入 | 期望输出 | 测试文件 |
|---|---|---|---|
| 1 · 会话入口 `src/sessions/port.ts` | 人工提供的单用例、已有 registry/executor、假模型执行入口、阶段和能力、两项硬上限、AbortSignal | 只读业务观察结果与工具事件；禁止项不触发 handler；合法调用和 `INVALID_PARAMS` 回给模型；超限后不再派发；取消和失败保留未完成项 | `tests/pi-session.test.ts` |
| 2 · 收尾记录 | Stage 1 run 目录、会话终态与计数、可选用量及费用 | `sessions/<sessionId>.json` 可读回，与同一 sessionId 的工具事件交叉复核；无凭据值 | `tests/pi-session.test.ts` |
| 3 · SDK 绑定 `src/adapters/pi/client.ts` | owner 指定的模型 id 与凭据变量名，SDK custom tools 与同一会话入口 | SDK 自带工具未启用，项目工具接线、取消和预算限制均通过会话入口；SDK 与 lock 同次引入 | `tests/pi-session.test.ts`（绑定接线用假传输）；真实调用见[验收记录](validation.md#实测与评审) |

`src/sessions/**` 加入覆盖率 include，四项阈值及现有范围保留。Pi 适配器验证接线，阶段权限与会话结束判定留在受覆盖的会话入口。交接以 Stage 3 实际需要的调用签名、预算终态和记录路径为准。
