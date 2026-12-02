# Stage 2 · 实现计划

范围见[需求](requirement.md)，通过条件见[验收](validation.md)。按 [Phase 2 TDD 流程](../README.md#tdd-与完成前验证)逐项实现，每条先看到预期红灯。

步骤 1～3 不依赖外部服务，可在模型 id 与凭据未定时先行；步骤 4 需要 owner 给出的模型 id 与凭据环境变量名，并在同一次提交引入 `@earendil-works/pi-coding-agent`。

## 模块与覆盖率

新增模块 3 个，均计入覆盖率 `include`：`src/sessions/context.ts`、`src/sessions/budget.ts`、`src/sessions/port.ts`（`ModelTurnPort` 与会话循环）。真实绑定在 `src/adapters/pi/client.ts`，与 Playwright 绑定一样不计入覆盖率（`src/adapters/**` 维持排除），靠端口契约测试与 `validation.md` 的人工复跑覆盖。

## 步骤与判据

| 顺序 | 工作 | 输入 | 期望输出 | 测试文件 | 红 → 绿判据 |
|---|---|---|---|---|---|
| 1 | 在 `src/sessions/context.ts` 实现会话上下文与可见工具过滤（纯函数） | run/session/case 标识、阶段、能力、目标、知识引用、预算快照、已完成项、已注册工具列表 | `plan` 阶段看不到 `browser.*` 与 `cases.save-candidate`；缺 `browser` 能力时看不到浏览器工具；上下文缺字段时返回问题列表 | `tests/session-context.test.ts` | 红灯：`buildSessionContext` / `visibleTools` 未导出，或过滤后仍含 `browser.click`。绿灯：三个阶段的可见工具集合与需求中的阶段表一致；`capabilities` 少一项即隐藏对应工具；未知阶段返回问题而不是默认全量。 |
| 2 | 在 `src/sessions/budget.ts` 实现预算计数与取消组合 | 上限（工具调用次数、模型回合数）、每次调用的扣减、外部 `AbortSignal` | 第 N+1 次调用返回 `budget-exhausted` 且不进入 executor；取消立即可见且不再扣减 | `tests/session-budget.test.ts` | 红灯：预算耗尽后仍返回 `ok`，或 `abort` 后结果为 `completed`。绿灯：`remaining` 单调递减不为负；耗尽原因区分 `tool-calls` / `model-turns`；已 `abort` 的守卫不扣减、直接返回 `cancelled`。 |
| 3 | 在 `src/sessions/port.ts` 实现模型回合端口与会话循环 | 假模型端口（固定工具调用序列）、已过滤的可见工具、统一 `ToolExecutor`、预算守卫、取消信号 | 每次模型工具调用产生 `started` / `finished` 事件与同一 `callId`；`INVALID_PARAMS`、`PHASE_NOT_ALLOWED` 原样回灌；会话返回 `completed` / `budget-exhausted` / `cancelled` / `failed` 与未执行项 | `tests/pi-session.test.ts` | 红灯：假端口返回工具调用后循环未执行，或事件里没有该工具调用。绿灯：工具调用次数与事件配对数相等；执行器错误以工具结果形式回到下一回合；预算耗尽后不再调用 executor；`abort` 后结果为 `cancelled` 且未执行项完整。 |
| 4 | 实现真实 Pi 绑定并引入已批准的依赖 | owner 批准的 SDK 库内方式、模型 id、环境变量中的凭据 | `src/adapters/pi/client.ts` 实现步骤 3 的 `ModelTurnPort`；模型工具调用仍走统一 `ToolExecutor` | `tests/pi-session.test.ts`（端口契约用假传输）；真实模型复跑记在 `validation.md` 的人工记录 | 红灯：绑定未实现端口契约，或工具调用绕开 executor 直接调用 handler。绿灯：端口契约测试通过；绑定层只做请求／响应映射，上下文、预算、可见工具来自步骤 1～3。真实模型验证不写成自动测试，避免网络与费用依赖，也不得用 `skip` 占位。依赖 `@earendil-works/pi-coding-agent` 在本步与 `package.json`、`package-lock.json` 同一提交引入，不提前安装。 |
| 5 | 在 run store 增加会话记录 | 会话结果、模型 id、回合数与工具调用次数、可得用量／费用、凭据变量名（不含值） | run 目录出现会话记录，可读回并与事件计数一致；凭据值不入盘 | `tests/run-store.test.ts`（在 Stage 1 文件内追加用例） | 红灯：会话结束后 run 目录没有会话记录，或记录里出现凭据值。绿灯：`appendSessionRecord` 按追加写入；`readSessionRecords` 读回字段完整；序列化结果不包含环境变量值。 |

## 文件清单

新增：

- `src/sessions/context.ts`：`SessionContext`、`buildSessionContext`、`visibleTools`、`sessionContextIssues`。
- `src/sessions/budget.ts`：`createBudget`、`consumeToolCall`、`consumeModelTurn`、`budgetState`、`createCancelGuard`。
- `src/sessions/port.ts`：`ModelTurnPort`、`ModelTurn`、`ToolCallRequestFromModel`、`runModelSession`。
- `src/adapters/pi/client.ts`（步骤 4）：真实绑定，只实现 `ModelTurnPort`，不计入覆盖率。
- `tests/session-context.test.ts`、`tests/session-budget.test.ts`、`tests/pi-session.test.ts`。

修改：

- `src/harness/run-store.ts`：增加 `appendSessionRecord` / `readSessionRecords`（会话记录与事件同 run 目录）。
- `src/domain/run.ts`：`SessionRecord` 增加模型 id、回合数、工具调用次数与可选用量／费用字段（只加字段，不改已有字段语义）。
- `vitest.config.ts`：把 `src/sessions/**` 加入覆盖率 `include`，四项阈值不变（`src/adapters/**` 维持不计入）。
- `package.json`、`package-lock.json`：步骤 4 引入 `@earendil-works/pi-coding-agent` 时同步修改，只允许这 1 个直接依赖。

不改：`src/tools/**` 的 handler、`src/tools/executor.ts`、`src/tools/registry.ts`、`src/domain/tool.ts` 的错误码、`spec/phase1/**`。

## 约束复核

- 新增模块 3 个（端口与会话循环合在 `src/sessions/port.ts`）；D1 已定为 SDK 库内，不需要 CLI 子进程或第 4 个模块。
- 无 DI 容器、事件总线、插件系统、状态机库；会话循环是显式循环加纯函数。
- 工具可见性复用 `registry.list()`，不新增注册表方法。
- 覆盖率只把新增的 `src/sessions/**` 纳入 `include`；Pi 绑定在 `src/adapters/**`，不借覆盖率门槛删减上下文与预算的测试。
- 模型与凭据不进入源码与 run 产物，只记录 id 与变量名。

## 收尾

验收后在[交接产出](validation.md#交接产出)记录会话上下文与可见工具规则、`src/sessions/port.ts` 的端口契约、预算结果格式、会话记录位置与遗留问题，供 [Stage 3](../stage3-20261202/requirement.md) 接中断恢复。
