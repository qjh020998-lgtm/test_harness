# Stage 1 · 验收与交接

按[需求](requirement.md)与[实现计划](plan.md)，用内存工具和真实 run 目录验证标识、manifest、事件落盘与检查点。

## 原生审计复核

**2026-12-03 结论：验收不通过，返修后由 owner 复验。** 探针复现同 run 重开覆盖输入、读取接受空检查点、坏尾隐藏新追加事件。检查点还会将配对的失败或取消用例列入 `completedCaseIds`。历史测试结果保留。Stage 2 和 Stage 3 只能规划。[返修步骤](plan.md#返修步骤) · [原始探针观察](../pi-native-evidence.md#真实-sdk-探针)

## 历史验收清单

- [x] `runId` / `sessionId` / `caseId` 由同一入口生成，注入时钟与随机源后可复现。
- [x] 一次 run 从建 run 到执行到落盘可追溯：`events.jsonl` 每行都带 runId、sessionId、caseId（有则）与 `callId`。
- [x] run manifest 记录 PR 标识、base/head SHA、mergeBase、知识版本与配置摘要，可读回并校验。
- [x] manifest 与本次输入的 SHA、知识版本或配置摘要不一致时返回明确结果，不静默复用。
- [x] 中断后能从磁盘读出最后检查点：最后 `callId`、已完成用例、未确认写调用。
- [x] 末行被截断的 `events.jsonl` 不会让读取失败，未配对 `callId` 出现在结果中。
- [x] `npm run typecheck` 与 `npm run test:coverage` 通过，覆盖率门槛未下移。

## 实测与评审

实现日期 2026-12-02，分支 `phase2`，按 plan 的 5 个步骤逐项 TDD（每步先写测试、看到预期红灯，再写最小实现转绿）。

### 固定输入

- 时钟：`Date.UTC(2026, 11, 2, 10, 15, 30)`（=`FIXED_NOW`）；随机源：`() => 'a1b2c3'`，因此 id 固定为
  `run-20261202T101530Z-a1b2c3`、`session-20261202T101530Z-a1b2c3`、`case-20261202T101530Z-a1b2c3`。
- 样例 SHA：`baseSha=1×40`、`headSha=2×40`、`mergeBase=3×40`；知识版本 `1.0.0`；配置
  `{ model: 'test-model', budget: { toolCalls: 20, modelTurns: 8 } }`。
- 每个测试用 `mkdtemp` 建立临时 `<workspace>/runs`，不动仓库内被跟踪路径。

### 红灯（首次失败，节选原始输出）

步骤 1 · 标识（`npm test -- tests/run-identity.test.ts`）：

```
 FAIL  tests/run-identity.test.ts [ tests/run-identity.test.ts ]
Error: Cannot find module '../src/domain/run.js' imported from D:/orca/workspaces/test_harness/phase2/tests/run-identity.test.ts
 ❯ tests/run-identity.test.ts:3:1

 Test Files  1 failed (1)
      Tests  no tests
```

步骤 1 · manifest 与配置摘要（同一文件追加用例后）：

```
 FAIL  tests/run-identity.test.ts > 配置摘要 > 数组顺序参与摘要，空配置也有稳定摘要
TypeError: configDigest is not a function
 ❯ tests/run-identity.test.ts:147:12

 Test Files  1 failed (1)
      Tests  7 failed | 5 passed (12)
```

步骤 1 · 输入版本核对：

```
 FAIL  tests/run-identity.test.ts > 输入版本核对 > 多处变化按固定字段顺序列出
TypeError: compareManifest is not a function
 ❯ tests/run-identity.test.ts:213:25

 Test Files  1 failed (1)
      Tests  5 failed | 12 passed (17)
```

步骤 2 · run 目录（`npm test -- tests/run-store.test.ts`）：

```
 FAIL  tests/run-store.test.ts [ tests/run-store.test.ts ]
Error: Cannot find module '../src/harness/run-store.js' imported from D:/orca/workspaces/test_harness/phase2/tests/run-store.test.ts
 ❯ tests/run-store.test.ts:7:1

 Test Files  1 failed (1)
      Tests  no tests
```

步骤 3 · 检查点（`npm test -- tests/checkpoint.test.ts`）：

```
 FAIL  tests/checkpoint.test.ts [ tests/checkpoint.test.ts ]
Error: Cannot find module '../src/harness/checkpoint.js' imported from D:/orca/workspaces/test_harness/phase2/tests/checkpoint.test.ts
 ❯ tests/checkpoint.test.ts:6:1

 Test Files  1 failed (1)
      Tests  no tests
```

步骤 4 · `offline-runtime` 透传 `emit`：

```
 FAIL  tests/run-store.test.ts > 离线执行与 run 目录串联 > 外部 emit 收到 started / finished，事件与检查点同时落到 run 目录
AssertionError: expected [] to deeply equal [ 'tool.call.started', …(1) ]

- Expected
+ Received

- [
-   "tool.call.started",
-   "tool.call.finished",
- ]
+ []

 Test Files  1 failed (1)
      Tests  1 failed | 8 passed (9)
```

步骤 5 · 中断演练（截断末行）：

```
 FAIL  tests/checkpoint.test.ts > 中断演练 > 两次调用含一次失败后中断，末行截断不抛错，检查点与未配对调用仍可核对
SyntaxError: Expected ',' or '}' after property value in JSON at position 76 (line 1 column 77)
 ❯ src/harness/run-store.ts:102:29

 Test Files  1 failed (1)
      Tests  1 failed | 10 passed (11)
```

补充（重开 run 不清空事件，重构阶段先写用例）：

```
 FAIL  tests/run-store.test.ts > run 目录与 manifest > 重开已有 run 不会清空已写事件
AssertionError: expected [] to have a length of 1 but got +0

 Test Files  1 failed (1)
      Tests  1 failed | 12 passed (13)
```

### 绿灯

```
$ npm test

 Test Files  15 passed (15)
      Tests  216 passed (216)
```

```
$ npm run typecheck
(无输出，退出码 0)
```

```
$ npm run test:coverage

 All files          |   96.27 |    91.68 |   99.54 |   97.11 |
 domain            |     100 |    98.57 |     100 |     100 |
  run.ts           |     100 |       96 |     100 |     100 |
 harness           |   97.74 |    93.75 |     100 |   98.4 |
  checkpoint.ts    |    97.5 |    91.66 |     100 |     100 |
  run-store.ts     |   96.15 |    93.54 |     100 |    96 |

=============================== Coverage summary ===============================
Statements   : 96.27% ( 1008/1047 )
Branches     : 91.68% ( 551/601 )
Functions    : 99.54% ( 217/218 )
Lines        : 97.11% ( 944/972 )
================================================================================
```

`npm run test:coverage` 退出码 0；`vitest.config.ts` 的阈值（行/函数/语句 ≥ 90%、分支 ≥ 85%）与 `include`/`exclude` 未改动。

### 遗留问题

- 新增代码里仍有未覆盖的防御分支：`run.ts` 摘要排序的同键分支（不可达）、`checkpoint.ts` 的 `?? []` 回退、`run-store.ts` 的「manifest 是合法 JSON 但不是对象」与「读取抛非 ENOENT 错误」两条路径。阈值已达标，未为它们补测试，判断为低风险错误路径。
- 检查点每次调用事件后覆盖写一次（含 `started`），因此中断时 `lastCallId` 指向未完成调用；这条语义由中断演练用例固定，Stage 3 的恢复侧按此实现。
- 写调用判定由调用方传入 `writeTools` 工具名清单（`checkpointFromEvents`），本 Stage 不引入工具元数据；Stage 3 需要与 `ToolDefinition.kind` 对齐时在恢复侧做映射。
- manifest 未做 `runId` 的路径安全检查（`runId` 来自本 Stage 的生成器或调用方传入）；若下游允许外部输入 runId，需在 Stage 3 之前补校验。

## 人工评审记录

| 评审人 | 日期 | 结论 | 意见 |
|---|---|---|---|
|  |  |  |  |

## 交接产出

历史已实现接口（本次验收不通过）：run 目录布局、manifest 字段与校验入口、事件与检查点读取入口、复核命令如下。

### run 目录布局

`createRunStore({ runsRoot })` 的 `runsRoot` 是 `<项目工作区>/runs`（已在 `.gitignore`，不入库）。`openRun(manifest)` 建立并使用：

```
runs/<runId>/
  manifest.json      # 输入版本 + 执行契约，一次写入，可读回校验
  events.jsonl       # 工具调用事件，一行一条，同步追加
  checkpoint.json    # 最后一次调用后的检查点，覆盖写（首次调用后出现）
  sessions/          # 会话记录（Stage 2 写入）
  evidence/          # 浏览器证据，沿用 evidence/<runId>/<sessionId>/<caseId>/
  candidates/        # 候选脚本（Phase 1 已有）
  results/           # 回放结果（Phase 1 已有）
```

`openRun` 重开已有 run 时会重写 manifest，保留已写事件并补建缺失的事件文件。

### manifest 字段与校验入口

`src/domain/run.ts`：

- `RunManifest`：`version`（当前 `'1'`）、`runId`、`pr{baseRef,headRef,baseSha,headSha,mergeBase}`、`knowledgeVersion`、`configDigest`、`tools[{name,version}]`、`phases`（工具阶段并集，按 `plan` / `explore` / `diagnose` 排序）、`startedAt`。
- `createRunManifest(input)` → `{ manifest, issues }`；`issues` 来自 `manifestIssues()`（`domain/schema.ts` 的 `validate` + 空值检查，路径如 `$.pr.baseSha`）。
- `configDigest(config)`：键排序后 SHA-256，只覆盖显式传入的配置字段，不含凭据与路径。
- `compareManifest(manifest, { pr, knowledgeVersion, config })` → `ManifestDifference[]`（`field` / `recorded` / `current`，固定顺序 `baseSha`→`headSha`→`mergeBase`→`knowledgeVersion`→`configDigest`）；空数组表示可复用同一 run。
- 标识：`newRunId` / `newSessionId` / `newCaseId`，可传入 `{ now, random }` 复现同一 id；运行时临时用例用 `case-*` 前缀。

`src/harness/run-store.ts` 的 `readManifest(runId)` 对正常、缺失或解析／校验失败分别返回 `{ status: 'ok', manifest }` / `{ status: 'missing' }` / `{ status: 'invalid', issues }`；其他文件系统错误仍会抛出。

### 事件与检查点读取入口

`src/harness/run-store.ts`：

- `createRunStore({ runsRoot })` → `paths(runId)`、`openRun(manifest)`、`appendEvent(event)`、`readEvents(runId)`、`readManifest(runId)`。
- `readEvents` 返回 `{ events, incompleteLine }`：末行没有换行符、末行 JSON 不完整、或出现不认识的 JSON 时停止读取并置 `incompleteLine: true`，已写完的事件照常返回；配对照旧用 `src/harness/event-log.ts` 的 `pairCallEvents`，未配对 `callId` 即中断证据。
- 事件写入是同步追加（`appendFileSync`），因此在同步 `emit` 回调里直接落盘不会乱序。

`src/harness/checkpoint.ts`：

- `createCheckpoint(input)` → `{ checkpoint, issues }`（去重保序）；`checkpointFromEvents({ runId, sessionId, phase, at, events, writeTools })` 从事件重算，得到 `lastCallId`（最后一次事件）、`caseId`（最后一次事件的用例）、`completedCaseIds`（该用例全部 `callId` 均配对）、`pendingWriteCallIds`（`writeTools` 命中且未配对的 `callId`）。
- `writeCheckpoint(file, checkpoint)` 覆盖写、`readCheckpoint(file)` 返回最后一条或 `undefined`。

接线方式（Step 4 用例已固定）：`createOfflineRuntime({ emit })` 的 `emit` 里依次 `store.appendEvent(event)` 与 `writeCheckpoint(paths.checkpoint, checkpointFromEvents({ ...events, writeTools }).checkpoint)`；`createOfflineRuntime` 的 `emit` 只是透传，`runtime.events` 内存记录仍在。

### 复核命令

```sh
npm test -- tests/run-identity.test.ts tests/run-store.test.ts tests/checkpoint.test.ts
npm run typecheck && npm run test:coverage
```

中断演练的复核点（`tests/checkpoint.test.ts` 的「中断演练」用例）：两次调用（一次成功、一次 `INVALID_PARAMS`）写入 4 条事件 → 写调用只写 `started` 并写检查点 → 追加半行 `finished` → `readEvents()` 返回 `incompleteLine: true`、5 条事件（
`call-1, call-1, call-2, call-2, call-3`）；`pairCallEvents` 的 `unpaired` 为 `['call-3']`；`readCheckpoint()` 得到
`lastCallId: 'call-3'`、`completedCaseIds: ['case-1']`、`pendingWriteCallIds: ['call-3']`；未完成用例为 `['case-2']`。

### 遗留问题（交给 Stage 2 / Stage 3）

- `SessionRecord` 类型已在 `src/domain/run.ts` 预留，尚无调用者；`sessions/` 目录已由 `openRun` 建立。Stage 2 计划写每会话一份结果。
- `completedCaseIds` 代表事件配对情况，不能作为用例结论。当前检查点直接覆盖写，损坏时可能丢失上一条；重开 run 会重写 manifest。Stage 3 恢复先读原 manifest、日志和检查点，遇到不确定的写只读查证或报告未完成。
- `run-store` 没有写 `checkpoint.json` 的封装方法（写入在 `checkpoint.ts`），Stage 3 若需要一次读取「manifest + events + checkpoint」，建议在恢复侧组合，不扩展 run store。
- 真实 PR 的 SHA 解析、知识版本获取尚未接入，本 Stage 只接收调用方传入的显式值。
