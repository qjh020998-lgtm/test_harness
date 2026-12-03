# Stage 1 · run、会话标识与运行记录

对应 [Phase 2 索引](../README.md#stage-拆分与状态)的第一个工作单元，上位基线为[技术设计的工具契约](../../techstack.md#工具契约)与[会话、恢复与审计](../../techstack.md#会话恢复与审计)。

## 上游交接

依据 [Phase 1 Stage 4 交接产出](../../phase1/stage4-20261201/validation.md#交接产出)接入。该交接目前只有一句概述，实际契约以 `origin/main`（`0237d08`）代码为准：

- 工具名：`changes.diff`、`knowledge.map-paths`、`knowledge.lookup`、`cases.read-reviewed`、`cases.save-candidate`、`cases.replay`、`browser.navigate` / `snapshot` / `click` / `fill` / `select` / `assert` / `screenshot`。
- `RunContext` 已含 `runId`、`sessionId`、`caseId?`、`phase`、`capabilities`（`src/domain/context.ts`）。
- 统一执行入口已校验参数、阶段、能力与取消，并按 `callId` 发出 `tool.call.started` / `tool.call.finished`（`src/tools/executor.ts`）。
- 产物已按 run/session/case 分层：证据在 `<runDir>/evidence/<runId>/<sessionId>/<caseId>/`，候选脚本与结果在 `<runDir>/candidates|results/`。
- 事件仅存内存（`src/harness/event-log.ts`），`runs/` 已在 `.gitignore` 中。Phase 1 已能写浏览器证据及用例产物，尚无统一 run 存储。

遗留缺口（本 Stage 承接）：没有 run manifest、没有检查点、`runId` 由调用方硬编码、事件不落盘、run 目录没有统一的打开与读取入口。

## 范围

做什么：

- 生成 `runId` / `sessionId` / `caseId`，标识可读、可注入时钟与随机源以便测试复现，并固定到 `RunContext`。
- 建立 run 目录与 manifest：记录 PR 标识、base/head SHA 与 mergeBase、知识版本、配置摘要、工具与阶段清单、开始时间。
- 把工具调用事件追加到 `runs/<runId>/events.jsonl`，保留现有字段与 `callId` 配对语义，可读回并复用 `pairCallEvents`。
- 由调用方在每次工具调用事件后写检查点（最后 `callId`、调用配对完成的用例、未确认写调用、时间），提供从事件重算检查点的纯函数。工具调用配对无法判定业务用例通过。
- 提供输入版本核对：manifest 与本次输入的 SHA／知识版本／配置摘要不一致时返回明确结果，由调用方决定开新 run。

不做什么：

- 不接入 Pi、不写模型会话循环（Stage 2）。
- 不实现恢复动作与副作用查证（Stage 3），本 Stage 只保证检查点可读、可核对。
- 不改工具 handler、不扩展 `src/domain/tool.ts` 的错误码，不改已验收的事件字段。
- 不改 `spec/phase1/**`、`spec/roadmap.md`、`spec/techstack.md`。

## 实现约束

- 新增模块 3 个（`src/domain/run.ts`、`src/harness/run-store.ts`、`src/harness/checkpoint.ts`），不再新增其他模块；修改 `src/harness/offline-runtime.ts` 一处（透传 `emit`）。
- 不新增运行时依赖；只新增测试文件。
- manifest 与检查点的读写是纯函数 + `node:fs` 顺序写，无队列、无缓存层、无 schema 库；校验复用 `src/domain/schema.ts` 的 `validate`。
- 配置摘要只对显式字段排序后取 SHA-256，不含凭据与绝对路径。

## 验收演示

最小输入是固定的 PR 提交、知识版本、显式配置与带 run/session/case 标识的工具调用。演示供 owner 复核持久记录，交付给 Stage 2 接会话审计、Stage 3 核对中断前的输入与调用。

在 `tests/run-store.test.ts` 与 `tests/checkpoint.test.ts` 中走一次完整 run：打开 run → 两次工具调用（含一次失败）→ 中断（不再写结束事件）→ 从磁盘读回 manifest、事件与最后检查点，报告 `lastCallId`、未配对 `callId` 与未完成用例。

## 待评审决策项

| ID | 决策 | 选项与最小代价 | 推荐 | 结论（2026-12-02 owner 批准） | 理由 |
|---|---|---|---|---|---|
| D1 | run/session/case 标识生成规则 | 纯自增（断言简单，但跨进程会重号）／时间戳 + 短随机（可读、跨进程不冲突，需注入时钟与随机源） | 可读前缀 + 时间 + 短随机，`now` 与 `random` 作为参数注入 | 采纳推荐：`run-<UTC 时间>-<6 位短随机>`，`session-`、`case-` 用同一规则；`now` 与 `random` 作为参数注入，测试固定两者即可复现同一 id。 | 便于按时间排序定位，且测试可固定时钟复现同一 id。 |
| D2 | 检查点粒度与内容 | 每个用例结束写一次（写盘少，但一例多步中断时信息丢失）／每次工具调用结束写一次（写盘与事件同级，信息最全） | 每次工具调用结束后覆盖写一条完整检查点：最后 `callId`、已完成 `caseId`、未确认写调用、时间 | 采纳推荐：每次工具调用事件后覆盖写 `checkpoint.json`，恢复以原 manifest、可信事件和业务意图为依据，检查点仅提供定位提示。 | 读取验证形状与作用域，坏文件回退到可信事件。 |
| D3 | manifest 输入版本字段与不一致判定 | 只记 base/head SHA（简单，但配置漂移无法发现）／SHA + 知识版本 + 配置摘要（多一个纯函数，可定位漂移） | 记 PR 标识、base/head SHA、mergeBase、知识版本、配置摘要；任一不一致即返回 `input-changed`，由调用方开新 run | 采纳推荐：字段为 PR 标识、base/head SHA、mergeBase、知识版本、配置摘要；不一致时返回差异字段（`baseSha` / `headSha` / `mergeBase` / `knowledgeVersion` / `configDigest`），由调用方开新 run。 | SHA 与知识版本定位代码与规则，摘要防止配置漂移被误复用。 |
| D4 | 事件落盘方式与文件切分 | 每会话一个 JSONL（便于按会话查，但配对要跨文件）／单文件 `events.jsonl` 追加（配对最直接，文件随 run 增长） | 单文件 `runs/<runId>/events.jsonl` 逐行追加并立即落盘；末行解析失败视为该事件未完成并保留未配对证据 | 采纳推荐：单文件 `events.jsonl` 逐行追加；末行不完整时不抛错，返回 `incompleteLine: true` 并保留未配对 `callId`。 | 未配对只做查证线索；坏尾原样保留，新的查证证据独立写入。 |
| D5 | run 产物目录位置与是否 gitignore | 放进仓库内 `runs/`（已 gitignore，路径短）／系统用户数据目录（仓库干净，但路径不可见、跨机不一致） | `<项目工作区>/runs/<runId>/`，沿用现有 `.gitignore` 的 `runs/`，不入库 | 采纳推荐：产物只写 `<项目工作区>/runs/<runId>/`，沿用 `.gitignore` 的 `runs/`，不入库。 | 证据、候选与结果已按该布局写入，与技术设计的目标目录一致。 |

以上五项结论由 owner 于 2026-12-02 批准，实现按结论执行；需要变更时先改本节，实现侧不反向改规格。

## 待评审的其他点

- `caseId` 是否必须对应已审核用例 ID，还是允许运行时临时用例 ID（推荐：允许，与业务 `caseId` 同字段并用前缀区分来源）。
- 结论（2026-12-02 owner 批准）：采纳推荐，允许运行时临时 `caseId`，按 D1 的 `case-<UTC 时间>-<短随机>` 生成；已审核用例沿用业务 `caseId`。

## 原生审计返修条件

Stage 1 当前验收不通过。项目持久化保留不可变的业务输入和可读审计。Pi transcript 由 Stage 2 使用原生 SessionManager 管理。

- 创建与恢复先校验 runId 和目录范围，已有 manifest 先读并核对，漂移必须新开 run。保留原输入与旧事件。
- 事件读取返回可信前缀与损坏状态，校验 scope 和结束记录；坏尾原样保留，后续查证另存。
- checkpoint 是可重算提示。验证其形状、版本和 scope。缺失、过期或损坏时回退可信事件与意图；项目用例结果由业务断言和证据确认。
- [返修计划](plan.md#返修步骤)与[验收](validation.md#原生审计复核)给出回归入口和证据。
