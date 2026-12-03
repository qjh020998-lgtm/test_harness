# 第二期任务 · Pi 与会话管理

对应[路线图阶段 2](../roadmap.md#开发阶段)：将同一注册表接入 Pi，实现 run/session/case 标识、阶段权限、上下文构建、预算、事件与检查点，先用人工给定的用例跑通。

本 phase 的验收演示来自路线图：同一 run 验证两个角色，结果可追溯且会话隔离；点击邀请后模拟中断，恢复能核对状态或报告未完成，不能发出第二次邀请。本 phase 只做最小可用链路，影响分析、知识计划与端到端 CLI 留给阶段 3、4。

## 原生 Pi 审计

- [Pi 原生能力、发布归属与 SDK 实测](pi-native-evidence.md)
- [Phase 1 工具去留、持久化缺口与迁移路线](phase1-pi-migration-review.md)

Stage 1 验收不通过；返修已完成在 `stage1-phase2`，等 owner 复验期间状态为 `reviewing`，复验前 Stage 2、3 保持 `planning`。本期采用 Pi 原生模型、工具循环、取消及聊天持久化，项目负责业务工具、授权、审计和写后查证。

## Stage 拆分与状态

| Stage | 工作单元 | 开工依赖 | 验收与交接 | 状态与规格 |
|---|---|---|---|---|
| `stage1-20261202` | run/session/case 标识、run 目录、输入版本固定、事件落盘与检查点 | [Phase 1 Stage 4 交接产出](../phase1/stage4-20261201/validation.md#交接产出) | 一次 run 从创建到落盘可追溯；恢复时核对原 manifest，可信事件保留作用域，坏尾及坏检查点有可复核的回退。向 Stage 2 交付 run 产物布局、事件与检查点读取方式。 | **验收不通过，待返修 → reviewing（待复验）** · [需求](stage1-20261202/requirement.md) · [计划](stage1-20261202/plan.md) · [验收](stage1-20261202/validation.md) |
| `stage2-20261202` | Pi 会话接入（最小）：工具暴露、阶段权限、最小上下文、预算与取消 | [Stage 1 交接](stage1-20261202/validation.md#交接产出) | Pi 会话只看到当前阶段允许的工具；模型的工具调用走同一个 executor；预算耗尽与取消有明确结果。向 Stage 3 交付会话端口、可见工具规则与预算结果格式。 | `planning` · [需求](stage2-20261202/requirement.md) · [计划](stage2-20261202/plan.md) · [验收](stage2-20261202/validation.md) |
| `stage3-20261202` | 中断恢复与双角色验收演示 | [Stage 2 交接](stage2-20261202/validation.md#交接产出) | 同一 run 内管理员与普通成员分别验证邀请流程；模拟中断后恢复先查证现状，能报告未完成且绝不重复发出邀请；结果可追溯（事件 + 证据 + 断言）。向 Phase 3 交付运行记录与恢复规则。 | `planning` · [需求](stage3-20261202/requirement.md) · [计划](stage3-20261202/plan.md) · [验收](stage3-20261202/validation.md) |

Stage 按上表顺序串行开发。Stage 1 返修后由 owner 复核磁盘上的 run，Stage 2 交付 Stage 3 能调用的单角色单用例会话，Stage 3 向开发者与 Phase 3 交付真实模型参与的双角色验证与恢复记录。最小输入、演示入口及工具调用证据见 [MVP 评审](mvp-review.md)。

## 开发状态与准入

`planning` → `ready` → `developing` → `reviewing` → `accepted`

- `planning`：编写与评审规格。当前 Stage 2、Stage 3 为 `planning`。
- `ready`：本 Stage 规格已评审（owner 2026-12-02 批准全部决策项），且上游 `validation.md` 的「交接产出」已写明实际接口、复核方式和遗留事项。上游未验收时只能写预期依赖，不得进入 `developing`。
- `developing`：每个实现条目先确认测试文件可运行并出现预期红灯，再写最小实现转绿。测试文件路径必须已在 `plan.md` 中列明。
- `reviewing`：按[完成前验证技能](../../.agents/skills/verification-before-completion/SKILL.md)运行 `npm test`、`npm run typecheck`、`npm run test:coverage`，并在 `validation.md` 贴原始输出。
- `accepted`：验收清单全部勾选，`validation.md` 记录命令、实测、人工评审与「交接产出」，本索引状态同步更新。

## 分支约定

- 工作分支为 `phase2`，从 `origin/main`（Phase 1 合并后 `0237d08`）建立。`main`、`phase1`、`stage1`～`stage4` 均为只读历史分支，不在其中提交。
- Phase 2 三个 MVP 在 `phase2` 按验收依赖串行交接，共用事件格式与 run 目录。
- 合并方向与 Phase 1 相同：`stageN` → `phase2` → `main`，通过 PR 由 owner 合并。不直接提交或推送 `main`，不自行合并。
- 提交信息使用 `chore:` / `feat:` / `fix:` / `docs:` 前缀，本 phase 的规格提交为 `docs(phase2): ...`。

## 衔接规则

- 上游交接只以已验收 Stage 的 `validation.md`「交接产出」为准。开工前必须按实际代码核对，交接描述与代码不一致时以代码为准，并在本 Stage 的 `requirement.md` 写明差异。
- Stage 交付的公共契约（run 产物布局、事件与检查点格式、会话端口、预算结果）变更时，先在对应 Stage 的 `requirement.md` 记录，再通知下游 Stage；下游不得反向修改已验收 Stage 的规格来自证通过。
- Phase 2 收尾时在 [Stage 3 的交接产出](stage3-20261202/validation.md#交接产出) 写明：run 产物读取方式、会话与恢复规则、双角色演示的复核步骤，供 [Phase 3](../roadmap.md#开发阶段) 做影响分析与知识计划。
- `spec/` 只读旧内容：本 phase 不修改 `spec/phase1/**`、`spec/roadmap.md`、`spec/techstack.md`。索引更新只落在本文件与 `spec/README.md`。

## TDD 与完成前验证

执行 Agent 先读 [TDD 技能](../../.agents/skills/test-driven-development/SKILL.md)与[测试编写指南](../../.agents/skills/test-driven-development/writing-good-tests.md)。

- 顺序固定：写测试 → 运行并看到预期失败（断言不成立、导出缺失或行为未实现）→ 写最小实现 → 转绿 → 重构后复跑。
- 单文件红灯/绿灯：`npm test -- tests/<模块>.test.ts`。交付保留首次红灯的关键输出与转绿后的输出。
- 提交前两条都必须通过：

  ```sh
  npm run typecheck && npm run test:coverage
  ```

- 覆盖率门槛沿用 `vitest.config.ts`，不得下移：行、语句、函数各 ≥ 90%，分支 ≥ 85%；计入 `src/domain/**`、`src/tools/**`、`src/harness/**`，并新增 `src/sessions/**`。`src/adapters/**`（Pi 与 Playwright 绑定）与 `src/cli/**` 不计入，真实绑定靠复核手册中的人工复跑覆盖。
- 验收证据只接受原始终端输出：`npm test` 的 `Test Files` / `Tests` 摘要、`npm run test:coverage` 的 `All files` 行与 Coverage summary 四项。错误与取消路径另附测试名与断言输出。
- 不允许 `skip` / `only` / `todo`、空断言或只为覆盖率的假测试；不得降低阈值。新增源码目录只允许把对应目录加入 `include`（`src/sessions/**`），不得放宽 `exclude` 来达标。

## 实现约束（评审时逐条检查）

- 每个 Stage 新增模块 ≤ 3 个；超出必须在 `requirement.md` 写明理由并请 owner 确认。
- 以纯函数 + 现有 `executor` / `registry` / `event-log` 组合实现；禁止 DI 容器、事件总线、插件系统、状态机或工作流库、ORM、装饰器元编程。
- 不新增运行时依赖。Stage 2 按已定 SDK 库内接入决策同步更新依赖、锁文件与 Node 版本要求。
- 不做多 agent 编排、UI、并行调度、通用可配置框架。一个能力一个模块，参数显式传递。
- 数据结构沿用 `src/domain/` 现有类型与校验风格（`schema.ts` 的最小 JSON Schema 子集、`ToolError` 结构化错误），事件继续用现有 JSONL 字段与 `callId` 配对语义。
- 产物只写入 run 目录；`spec/` 下只放 Markdown，禁止代码、截图与脚本。

## 待评审决策汇总

逐项细节与最小代价对比见各 Stage 的 `requirement.md`。以下「结论」列包含 2026-12-02 owner 决策及本次原生审计返修，以现行规格为准；需要变更时先改对应 `requirement.md`，实现侧不反向改规格。

| Stage | 决策 | 推荐 | 结论（含原生审计修订） |
|---|---|---|---|
| Stage 1 · D1 | run/session/case 标识生成规则 | 可读前缀 + 时间 + 短随机，时钟与随机源可注入 | 采纳推荐（`now` / `random` 注入，固定后同一 id 可复现） |
| Stage 1 · D2 | 检查点粒度与内容 | 每次工具调用结束后写入一条完整检查点 | 采纳推荐（检查点从可信事件派生，失效时回退） |
| Stage 1 · D3 | manifest 输入版本字段与不一致判定 | base/head SHA + mergeBase + 知识版本 + 配置摘要，任一变化即新 run | 采纳推荐（读取原 manifest 后核对并拒绝覆盖，不一致开新 run） |
| Stage 1 · D4 | 事件落盘方式与文件切分 | 单文件 `events.jsonl` 追加；末行不完整视为未完成事件 | 可信前缀保留，坏尾原样保存，后续查证独立写入 |
| Stage 1 · D5 | run 产物目录位置与 gitignore | `<项目工作区>/runs/<runId>/`，沿用已 gitignore 的 `runs/` | 采纳推荐（只写 run 目录，不入库） |
| Stage 2 · D1 | Pi 接入方式 | SDK 库内（工具声明与 executor 同进程） | **SDK 库内**，依赖 `@earendil-works/pi-coding-agent`，在 Stage 2 SDK 绑定步骤与 `package.json`、lock 同一提交引入；会话入口在 `src/sessions/port.ts`，真实绑定在 `src/adapters/pi/client.ts` |
| Stage 2 · D2 | 模型、费用与凭据注入 | 凭据只读环境变量；硬预算按实际执行派发与模型请求计数；费用可得则记录 | 采纳推荐（凭据不入盘，只记模型 id 与变量名，缺失记 `null`） |
| Stage 2 · D3 | 阶段权限在 Pi 侧的表达 | 只注册允许的工具，executor 校验作第二道防线 | 采纳推荐 |
| Stage 3 · D1 | 测试身份登录方式 | 沿用示例站点 UI 登录，每角色独立浏览器上下文 | 采纳推荐 |
| Stage 3 · D2 | 模拟中断的注入方式 | 编排层故障点（abort 或停止会话循环），保留已写事件 | 采纳推荐（支持「副作用已发出但结束事件未写」） |
| Stage 3 · D3 | 恢复时的查证顺序 | 强制先核对版本、再查证现状，未确认不得重发 | 保留硬约束；本 MVP 在恢复时只读查证，未确认就报告未完成 |
| Stage 3 · D4 | 验收演示是否必须调用真实模型 | 不必须：演示用会话端口测试替身，真实模型复跑为可选人工步骤 | **必须调用真实模型**（owner 推翻原推荐）：手动 `npm run demo:model`，模型 `deepseek-flash`，凭据环境变量名待 owner；默认回归使用真实 SDK 和确定性提供商 |

## 目录规范

规格目录、命名与建目录时机见 [SDD 目录约定](../techstack.md#sdd-目录约定)；本 phase 的索引与 Stage 三件套格式沿用 [首期工具层](../phase1/README.md)。运行产物目录安排见[技术设计的会话、恢复与审计](../techstack.md#会话恢复与审计)。
