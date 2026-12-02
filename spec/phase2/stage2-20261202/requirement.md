# Stage 2 · Pi 会话接入（最小）

对应 [Phase 2 索引](../README.md#stage-拆分与状态)。本 Stage 把已验收的工具注册表接到 Pi，只做最小会话链路：可见工具、阶段权限、最小上下文、预算与取消。

## 上游交接

开工前依据 [Stage 1 交接产出](../stage1-20261202/validation.md#交接产出)。Stage 1 尚未验收，先按预期依赖编写，开工前按实际交接更新：

- `RunManifest` / `SessionRecord` / `Checkpoint` 类型（预期在 `src/domain/run.ts`）。
- run store 的 `openRun`、`appendEvent`、`readEvents`、`readManifest`、`paths`（预期在 `src/harness/run-store.ts`）。
- 已有工具名与阶段／能力声明：`changes.*` 与 `knowledge.*` 全阶段只读，`cases.read-reviewed` 全阶段只读，`cases.save-candidate` 与 `cases.replay` 限 `explore` / `diagnose`，`browser.*` 限 `explore` / `diagnose` 且需 `browser` 能力。
- 统一执行入口 `createToolExecutor` 已负责参数、阶段、能力、取消校验与 `callId` 事件，本 Stage 不复制这些规则。

## 范围

做什么：

- 构建最小会话上下文：run/session/case 标识、阶段、已授予能力、本次目标、相关知识与用例引用、剩余预算、已完成项。
- 按阶段与能力过滤可见工具：模型只能看到当前阶段可执行且能力已授予的工具。
- 模型回合端口：模型返回的工具调用交给同一个 `ToolExecutor`，`callId`、结构化错误与事件语义保持一致；执行结果回灌给模型。
- 预算：按工具调用次数与模型回合数设硬上限，耗尽时返回明确会话结果与未执行项。
- 取消：外部 `AbortSignal` 中断会话与在途工具调用，结果是 `cancelled` 而不是「已完成」。
- 把模型标识、回合数、工具调用次数与可得的用量／费用写入 run 目录；凭据不入盘。

不做什么：

- 不做真实 PR 探索计划、知识选择与影响分析（阶段 3）。
- 不做多 agent、并行会话、UI、通用配置框架。
- 不做中断恢复与副作用查证（Stage 3）；本 Stage 只保证中断后 run 目录留有事件与检查点。
- 不改已验收工具 handler 与 `src/domain/tool.ts` 的错误码；预算耗尽与取消是会话级结果，不是工具错误。

## 实现约束

- 计划新增模块 3 个：`src/sessions/context.ts`、`src/sessions/budget.ts`、`src/sessions/port.ts`。
- 模型回合契约（`ModelTurnPort`、`ModelTurn`、`ToolCallRequestFromModel`）与**会话循环**放在 `src/sessions/port.ts`，纳入覆盖率 `include`；`src/adapters/pi/` 下只留真实绑定（例如 `client.ts`），不计入覆盖率。理由：端口契约与会话循环是受管逻辑，需要被测试与覆盖率约束；适配器只是请求／响应映射。
- D1 已定为 SDK 库内（见决策项结论），不需要 CLI 子进程，也不会因绑定代码出现第 4 个模块。
- 不新增运行时依赖，除非 D1、D2 已批准；批准后也只允许 1 个直接依赖（`@earendil-works/pi-coding-agent`），`package.json` 与 lock 文件同一次提交，引入时机为步骤 4。
- 会话循环是显式的 `while` + 纯函数状态推进，不引入状态机库、事件总线或插件系统；工具可见性直接复用 `registry.list()` 与 `ToolDefinition` 的 `phases` / `capabilities`。
- 模型端口是注入的接口，测试用替身实现；真实绑定只实现该接口，不改变上下文、预算与执行入口。

## 验收演示

在 `tests/pi-session.test.ts` 中用假模型端口跑三段：`plan` 阶段模型要求 `browser.click`（工具不可见，调用未发生）→ `explore` 阶段一次合法调用与一次 `INVALID_PARAMS`（错误原样回灌）→ 第二次回合前预算耗尽／外部取消，会话分别返回 `budget-exhausted` 与 `cancelled`，未执行项列入结果。真实模型绑定（步骤 4）只做端口契约与人工复跑，不写成自动用例。

## 待评审决策项

| ID | 决策 | 选项与最小代价 | 推荐 | 结论（2026-12-02 owner 批准） | 理由 |
|---|---|---|---|---|---|
| D1 | Pi 接入方式：SDK 库内还是 CLI 子进程 | SDK 库内：把现有 `defineTool` 的 schema 与 handler 声明为 Pi custom tool，同进程调用 executor；代价为 1 个运行时依赖与 schema 适配。CLI 子进程：`spawn` Pi CLI，自行实现工具调用桥接（stdin/stdout 或 MCP）与进程／超时管理；代价为桥接协议与生命周期代码，零库耦合 | SDK 库内 | **SDK 库内**。依赖名为 `@earendil-works/pi-coding-agent`（本机已装的全局版本 1.7.0 为参考，ESM + 类型齐全），作为唯一直接运行时依赖；引入时机为 Stage 2 步骤 4，与 `package.json`、`package-lock.json` 同一提交。本阶段规格写作期内不安装、不改 lock。真实绑定文件为 `src/adapters/pi/client.ts`，仅做请求／响应映射，不包含会话循环。 | 工具定义已含 JSON Schema 与 handler，同进程即可让模型调用落在同一个 executor，桥接代码与故障面最小。 |
| D2 | 模型选择、费用与凭据注入 | 凭据写配置（简单，易泄漏）／只从环境变量读取（少一个配置项，审计友好）；预算按 token（依赖 provider 计费字段）／按工具调用次数与模型回合（不依赖计费字段） | 凭据只读环境变量，run 产物只记模型 id 与变量名；硬预算按工具调用次数与模型回合，token 与费用可得时记录、缺失记 `null` | 采纳推荐：凭据只从环境变量读取，run 产物只记模型 id 与变量名；硬预算按工具调用次数与模型回合，token 与费用可得时记录、缺失记 `null`。 | 硬门槛不依赖 provider 计费字段，凭据不进 run 产物即可满足审计要求。 |
| D3 | 阶段权限在 Pi 侧的表达 | 可见但由 executor 拒绝 `PHASE_NOT_ALLOWED`（实现最省，但模型会反复试）／只注册允许的工具（模型看不到，executor 仍兜底） | 只注册允许的工具，executor 的阶段与能力校验保留为第二道防线 | 采纳推荐：只注册当前阶段允许且能力已授予的工具，executor 的阶段与能力校验作第二道防线。 | 模型看不到工具就不会尝试，减少无效回合；兜底校验防止绕过。 |

以上三项结论由 owner 于 2026-12-02 批准，实现按结论执行；本规格的模块与文件清单已按 D1 落定（端口在 `src/sessions/port.ts`，绑定在 `src/adapters/pi/client.ts`）。

## 待评审的其他点

- 模型与 provider 的具体型号由 owner 指定并写入项目配置，本 Stage 不在代码里固化默认模型。
- 结论（2026-12-02 owner 批准）：采纳推荐，不在代码里固化默认模型。模型 id 与凭据环境变量名由 owner 在步骤 4 开工前给出；未给出前不进入该步骤，也不得猜测模型名或查找密钥。
- 单会话可验证多个用例，本 Stage 只要求 `caseId` 可切换且事件保留最后一个 `caseId`；逐例隔离由 Stage 3 的演示覆盖。
