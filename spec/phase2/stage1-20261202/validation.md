# Stage 1 · 验收与交接

按[需求](requirement.md)与[实现计划](plan.md)，用内存工具和真实 run 目录验证标识、manifest、事件落盘与检查点。

## 原生审计复核

**2026-12-03 结论：验收不通过，返修后由 owner 复验。** 探针复现同 run 重开覆盖输入、读取接受空检查点、坏尾隐藏新追加事件。检查点还会将配对的失败或取消用例列入 `completedCaseIds`。历史测试结果保留。Stage 2 和 Stage 3 只能规划。[返修步骤](plan.md#返修步骤) · [原始探针观察](../pi-native-evidence.md#真实-sdk-探针)

上述四项缺陷与 runId 范围缺口已在分支 `stage1-phase2` 返修完成（提交 `2f4f1bd`、`fa83482`、`79d1a75`、`b9e92f5`），状态转为 `reviewing`，等待 owner 复验，未写 `accepted`。返修实测见[下文](#返修实测)。

## 返修实测

日期 2026-12-03，分支 `stage1-phase2`（基线 `472f4f0`）。只改 `src/domain/run.ts`、`src/harness/run-store.ts`、`src/harness/checkpoint.ts` 与三个测试文件，未新增源码模块、未加依赖、未改 `vitest.config.ts` 与事件字段。每条按 TDD 先写测试看到红灯，再写最小实现转绿。

### 修复与对应测试

| 缺陷（探针） | 最终行为 | 测试文件与测试名 |
|---|---|---|
| manifest 冻结（`manifestVersion=2.0.0`） | 已有 `manifest.json` 只读：同输入返回 `reused`，SHA／知识版本／配置摘要漂移返回 `input-changed` 与差异字段，已落盘 manifest 与旧事件都不改写；坏 manifest 返回 `invalid-manifest` 且不覆盖 | `tests/run-store.test.ts` > 已有 manifest 冻结，拒绝漂移写入 > 「相同输入重开返回 reused，不重写 manifest，保留旧事件」「知识版本、SHA 或配置摘要漂移时返回差异字段并保留已落盘 manifest」「已落盘 manifest 损坏时拒绝覆盖并返回 issues」「run 目录存在但 manifest 缺失时按新建处理并保留已有事件」；`tests/run-identity.test.ts` > manifest 与 manifest 的核对 > 「同一输入无差异，漂移只列变化字段」 |
| 事件读取（`tornHidesNewEvent=true`） | 读取返回 `events`（有效且 runId 匹配）、`trustedPrefixCount`、`recoveredEvents`、`damagedLines`（坏行原文）、`outOfScopeEvents`、`incompleteLine`；坏行与坏尾原样保留，坏尾后的追加写入 `events.recovered.jsonl`，坏行之后的有效事件仍可读 | `tests/run-store.test.ts` > 坏尾、坏行与事件作用域 > 「坏尾原样保留，之后的查证事件独立落盘并可读」「中间坏行不挡住其后的有效事件，坏行原文保留」「runId 不一致的事件不作本 run 可信记录，单独列出」「恢复文件里的坏行同样保留，并标出来源文件」「恢复文件末尾也不完整时拒绝继续追加」「manifest 损坏时拒绝追加事件」；不完整的事件文件 > 「中间出现坏行时保留坏行，其后的完整事件仍可读」 |
| checkpoint 校验（`checkpointAccepts={}`） | `readCheckpoint(file, scope)` 拒绝 `{}`、版本不符、runId／sessionId 不符与损坏 JSON，分别返回 `invalid`／`out-of-scope`／`missing`；`resumeFromEvents` 在缺失、损坏、越界或过期时回退可信事件，检查点只作定位提示，未知写仍待查证 | `tests/checkpoint.test.ts` > 检查点读取校验 > 「形状无效的 {} 不被当成有效检查点」「版本不符时拒绝为 invalid」「runId 或 sessionId 与 scope 不符时拒绝为 out-of-scope」「文件缺失返回 missing，损坏 JSON 返回 invalid」「scope 一致时返回 ok 与读回的检查点」；恢复回退到可信事件与明确业务意图 > 「检查点缺失时按可信事件重算，取消用例不算完成」「检查点损坏时不把任何用例当成完成」「过期检查点只作提示被拒绝，未知写仍待查证」「超出作用域的检查点回退到可信事件」「一致的检查点只作定位提示，状态仍由事件重算」 |
| 配对不等于业务成功 | 只有结束事件 `status: 'ok'` 且无 `errorCode` 的调用才用于用例配对判定；`completedCaseIds` 改名为 `pairedCaseIds` 并新增 `pairedCallIds`／`pendingCallIds`／`failedCallIds`／`cancelledCallIds`；恢复结果用 `verifiedCaseIds` 单独表示业务确认，`unfinishedCaseIds` 列出待查证用例 | `tests/checkpoint.test.ts` > 配对不等于业务成功 > 「失败与取消的调用仍算配对，但用例不算配对完成」「一个用例里只要有一次失败就不算配对完成」「取消的写调用仍列为待查证写调用」「runId 不符的事件被剔除并单独列出」；中断演练 > 「两次调用含一次失败后中断，末行截断不抛错，检查点与未配对调用仍可核对」 |
| runId 与目录范围 | `runIdIssue(runId)` 共用校验：拒绝空串、`../x`、`a/b`、`a\b`、`..`、`.`、空格与不规则名字；`openRun`／`appendEvent`／`readEvents`／`readManifest` 全部返回 `invalid-run-id` 且不建目录、不拼出 `runs/` 之外的路径 | `tests/run-identity.test.ts` > runId 与目录范围校验 > 「接受生成器产出的 id 与普通目录名」「拒绝越界与非法 id 并给出明确原因」；`tests/run-store.test.ts` > runId 与目录范围校验 > 「读取入口拒绝越界 runId，返回 invalid-run-id 且不建目录」「打开与追加入口同样拒绝越界 runId，且不拼出 runs 之外的路径」「appendEvent 在 manifest 缺失时拒绝，不创建孤立 run 目录」 |

### 红灯（返修期间的原始终端输出，节选）

1 · manifest 冻结与 runId 范围（`npx vitest run tests/run-identity.test.ts tests/run-store.test.ts`）：

```
 FAIL  tests/run-identity.test.ts > runId 与目录范围校验 > 接受生成器产出的 id 与普通目录名
 FAIL  tests/run-identity.test.ts > runId 与目录范围校验 > 拒绝越界与非法 id 并给出明确原因
 FAIL  tests/run-store.test.ts > 已有 manifest 冻结，拒绝漂移写入 > 知识版本、SHA 或配置摘要漂移时返回差异字段并保留已落盘 manifest
 FAIL  tests/run-store.test.ts > 已有 manifest 冻结，拒绝漂移写入 > 候选 manifest 结构不合法时不建 run 目录
 FAIL  tests/run-store.test.ts > runId 与目录范围校验 > 读取入口拒绝越界 runId，返回 invalid-run-id 且不建目录
AssertionError: expected [ Array(2) ] to include undefined
 ❯ tests/run-store.test.ts:406:54

Error: ENOENT: no such file or directory, open '...\runs\run-20261202T101530Z-a1b2c3\events.jsonl'
 ❯ Object.appendEvent src/harness/run-store.ts:112:7

 Test Files  2 failed (2)
      Tests  11 failed | 30 passed (41)
```

2 · 事件读取（`npx vitest run tests/run-store.test.ts`）：

```
 FAIL  tests/run-store.test.ts > 坏尾、坏行与事件作用域 > 坏尾原样保留，之后的查证事件独立落盘并可读
AssertionError: expected undefined to be 'recovered-events' // Object.is equality

 FAIL  tests/run-store.test.ts > 坏尾、坏行与事件作用域 > 中间坏行不挡住其后的有效事件，坏行原文保留
AssertionError: expected [ 'call-1' ] to deeply equal [ 'call-1', 'call-2' ]

 FAIL  tests/run-store.test.ts > 坏尾、坏行与事件作用域 > runId 不一致的事件不作本 run 可信记录，单独列出
AssertionError: expected [ 'call-1', 'call-9' ] to deeply equal [ 'call-1' ]

 Test Files  1 failed (1)
      Tests  5 failed | 22 passed (27)
```

3 · checkpoint 校验（`npx vitest run tests/checkpoint.test.ts`）：

```
 FAIL  tests/checkpoint.test.ts > 检查点读取校验 > 形状无效的 {} 不被当成有效检查点
AssertionError: expected undefined to be 'invalid' // Object.is equality

 FAIL  tests/checkpoint.test.ts > 检查点读取校验 > 版本不符时拒绝为 invalid
AssertionError: expected undefined to be 'invalid' // Object.is equality

 FAIL  tests/checkpoint.test.ts > 检查点读取校验 > runId 或 sessionId 与 scope 不符时拒绝为 out-of-scope
AssertionError: expected undefined to be 'out-of-scope' // Object.is equality

 Test Files  1 failed (1)
      Tests  5 failed | 11 passed (16)
```

4 · 配对与业务成功（同一文件）：

```
 FAIL  tests/checkpoint.test.ts > 配对不等于业务成功 > 失败与取消的调用仍算配对，但用例不算配对完成
AssertionError: expected undefined to deeply equal []

 FAIL  tests/checkpoint.test.ts > 配对不等于业务成功 > 一个用例里只要有一次失败就不算配对完成
AssertionError: expected [ 'case-1' ] to deeply equal []

 FAIL  tests/checkpoint.test.ts > 配对不等于业务成功 > 取消的写调用仍列为待查证写调用
AssertionError: expected [] to deeply equal [ 'call-1' ]

 FAIL  tests/checkpoint.test.ts > 恢复回退到可信事件与明确业务意图 > 检查点缺失时按可信事件重算，取消用例不算完成
TypeError: resumeFromEvents is not a function

 Test Files  1 failed (1)
      Tests  9 failed | 16 passed (25)
```

### 绿灯（返修后原始终端输出）

```
$ npm test

 Test Files  15 passed (15)
      Tests  251 passed (251)
```

```
$ npm run typecheck
(无输出，退出码 0)
```

```
$ npm run test:coverage

 All files          |   96.69 |    92.23 |   99.59 |   97.44 |
 domain            |     100 |     98.8 |     100 |     100 |
  run.ts           |     100 |    97.43 |     100 |     100 |
 harness           |   98.81 |    93.98 |     100 |   99.15 |
  checkpoint.ts    |   98.07 |    93.97 |     100 |   98.88 |
  run-store.ts     |   99.07 |    93.4 |     100 |   99.04 |

=============================== Coverage summary ===============================
Statements   : 96.69% ( 1142/1181 )
Branches     : 92.23% ( 677/734 )
Functions    : 99.59% ( 244/245 )
Lines        : 97.44% ( 1069/1097 )
================================================================================
```

`npm run test:coverage` 退出码 0；`vitest.config.ts` 的阈值（行/函数/语句 ≥ 90%、分支 ≥ 85%）与 `include`／`exclude` 未改动。

### 返修后仍遗留

- 未覆盖的防御分支只剩「读取抛非 ENOENT 错误」与 `run.ts` 摘要排序的同键比较（不可达）；阈值已达标，未补测试，判断为低风险错误路径。
- `appendEvent` 每次追加前会读一次主事件文件判断坏尾，没有缓存层；MVP 规模可接受，事件文件变大后需要重新评估。
- 配置摘要与 SHA 仍由调用方传入，真实 PR 解析、知识版本获取不在本 Stage。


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

返修后的接口（分支 `stage1-phase2`，待 owner 复验）：run 目录布局、manifest 字段与校验入口、事件与检查点读取入口、复核命令如下。

### run 目录布局

`createRunStore({ runsRoot })` 的 `runsRoot` 是 `<项目工作区>/runs`（已在 `.gitignore`，不入库）。`openRun(manifest)` 返回 `RunPaths`（`paths` 字段）并使用：

```
runs/<runId>/
  manifest.json            # 输入版本 + 执行契约；首次创建写入，之后只读
  events.jsonl             # 工具调用事件，一行一条，同步追加
  events.recovered.jsonl   # 坏尾之后另行追加的查证事件（主日志末尾缺换行时出现）
  checkpoint.json          # 最后一次调用后的检查点，覆盖写（首次调用后出现）
  sessions/                # 会话记录（Stage 2 写入）
  evidence/                # 浏览器证据，沿用 evidence/<runId>/<sessionId>/<caseId>/
  candidates/              # 候选脚本（Phase 1 已有）
  results/                 # 回放结果（Phase 1 已有）
```

`openRun` 不再改写已有 manifest：同一输入返回 `reused`（只补建缺失目录与空事件文件），漂移返回 `input-changed`，已落盘 manifest 损坏返回 `invalid-manifest`。旧事件始终保留。

### manifest、runId 与校验入口

`src/domain/run.ts`：

- `RunManifest`：`version`（当前 `'1'`）、`runId`、`pr{baseRef,headRef,baseSha,headSha,mergeBase}`、`knowledgeVersion`、`configDigest`、`tools[{name,version}]`、`phases`（工具阶段并集，按 `plan` / `explore` / `diagnose` 排序）、`startedAt`。
- `createRunManifest(input)` → `{ manifest, issues }`；`issues` 来自 `manifestIssues()`（`domain/schema.ts` 的 `validate` + 空值检查，路径如 `$.pr.baseSha`）。
- `configDigest(config)`：键排序后 SHA-256，只覆盖显式传入的配置字段，不含凭据与路径。
- `compareManifest(manifest, { pr, knowledgeVersion, config })` 与 `compareManifestInputs(recorded, current)` → `ManifestDifference[]`（`field` / `recorded` / `current`，固定顺序 `baseSha`→`headSha`→`mergeBase`→`knowledgeVersion`→`configDigest`）；空数组表示可复用同一 run。
- `runIdIssue(runId)`：合法 id 是 `runs/` 下的单段名字（`^[A-Za-z0-9][A-Za-z0-9._-]*$`），拒绝 `not-a-string` / `empty` / `path-separator`（`../x`、`a/b`、`a\b`）/ `relative-path`（`.`、`..`）/ `not-a-name`。
- 标识：`newRunId` / `newSessionId` / `newCaseId`，可传入 `{ now, random }` 复现同一 id；运行时临时用例用 `case-*` 前缀。

`src/harness/run-store.ts`：

- `createRunStore({ runsRoot })` → `openRun(manifest)`、`appendEvent(event)`、`readEvents(runId)`、`readManifest(runId)`；不再对外提供不校验的 `paths(runId)`，路径只从结果里取。
- `readManifest(runId)` 返回 `{ status: 'ok', manifest }` / `{ status: 'missing' }` / `{ status: 'invalid', issues }` / `{ status: 'invalid-run-id', issue }`；其他文件系统错误仍会抛出。
- `openRun(manifest)` 返回 `created` / `reused` / `input-changed`（带 `differences`）/ `invalid-manifest`（`source: 'candidate' | 'recorded'`）/ `invalid-run-id`；拒绝路径不写盘、不建目录。

### 事件与检查点读取入口

`src/harness/run-store.ts`：

- `appendEvent(event)` 返回 `appended`（`file: 'events' | 'recovered-events'`）/ `damaged-tail` / `manifest-missing` / `manifest-invalid` / `invalid-run-id`。写入是同步追加（`appendFileSync`），在同步 `emit` 回调里直接落盘不会乱序；主日志末尾缺换行时不改写它，改写入 `events.recovered.jsonl`。
- `readEvents(runId)` 返回 `{ status, events, recoveredEvents, trustedPrefixCount, damagedLines, outOfScopeEvents, incompleteLine }`：
  - `events` 只含有效且 `runId` 与本 run 一致的调用事件（先主日志、后恢复日志）；
  - `trustedPrefixCount` 是主日志第一个坏行之前的事件条数；
  - `damagedLines` 保留坏行原文与文件名／行号，文件不改写；
  - `outOfScopeEvents` 单独列出 `runId` 不符的事件，不混入可信记录；
  - `incompleteLine` 标记文件末尾不完整（缺换行或末行坏）。
  - 配对照旧用 `src/harness/event-log.ts` 的 `pairCallEvents`，未配对 `callId` 即中断证据。

`src/harness/checkpoint.ts`：

- `Checkpoint` 字段：`version`（当前 `'2'`）、`runId`、`sessionId`、`caseId?`、`phase`、`at`、`lastCallId?`、`pairedCallIds`、`pairedCaseIds`、`pendingCallIds`、`failedCallIds`、`cancelledCallIds`、`pendingWriteCallIds`。`pairedCaseIds` 只表示该用例的调用都配对且以 `ok` 结束，**不代表业务用例通过**。
- `createCheckpoint(input)` → `{ checkpoint, issues }`（去重保序）；`checkpointFromEvents({ runId, sessionId, phase, at, events, writeTools })` 从可信事件重算并返回 `outOfScopeCallIds`（runId 不符的调用）。失败、取消与未知结束状态都不把用例算成完成；未知写（未配对或结束非 `ok` 的写调用）列入 `pendingWriteCallIds`。
- `writeCheckpoint(file, checkpoint)` 覆盖写；`readCheckpoint(file, scope?)` 返回 `ok` / `missing` / `invalid`（形状或版本，含 `{}`）/ `out-of-scope`（`runId` 或 `sessionId` 不符），不再直接返回任意 JSON。
- `resumeFromEvents({ runId, sessionId, phase, at, events, writeTools, checkpoint, verifiedCaseIds, intendedCaseIds? })`：检查点缺失、损坏、越界或过期（`lastCallId` 不在可信事件里、`at` 早于最后事件）时 `hint: 'recomputed'` 并给出 `hintIssues`；只有一致时才 `hint: 'checkpoint'`。`verifiedCaseIds` 只来自明确业务意图，`unfinishedCaseIds` 列出其余待查证用例；状态本身始终由可信事件重算。

接线方式（Step 4 用例已固定）：`createOfflineRuntime({ emit })` 的 `emit` 里依次 `store.appendEvent(event)` 与 `writeCheckpoint(paths.checkpoint, checkpointFromEvents({ ...events, writeTools }).checkpoint)`；`createOfflineRuntime` 的 `emit` 只是透传，`runtime.events` 内存记录仍在。

### 复核命令

```sh
npm test -- tests/run-identity.test.ts tests/run-store.test.ts tests/checkpoint.test.ts
npm run typecheck && npm run test:coverage
```

中断演练的复核点（`tests/checkpoint.test.ts` 的「中断演练」用例）：两次调用（一次成功、一次 `INVALID_PARAMS`）写入 4 条事件 → 写调用只写 `started` 并写检查点 → 追加半行 `finished` → `readEvents()` 返回 `incompleteLine: true`、`damagedLines` 含那一行、5 条可信事件（`call-1, call-1, call-2, call-2, call-3`）；`pairCallEvents` 的 `unpaired` 为 `['call-3']`；`readCheckpoint(paths.checkpoint, { runId, sessionId })` 得到 `lastCallId: 'call-3'`、`pairedCaseIds: []`（case-1 有失败调用）、`failedCallIds: ['call-2']`、`pendingWriteCallIds: ['call-3']`；未完成用例为 `['case-1', 'case-2']`。

### 遗留问题（交给 Stage 2 / Stage 3）

- `SessionRecord` 类型已在 `src/domain/run.ts` 预留，尚无调用者；`sessions/` 目录已由 `openRun` 建立。Stage 2 计划写每会话一份结果。
- `pairedCaseIds` 代表调用配对与结束状态，不能作为用例结论；业务结论走 `resumeFromEvents` 的 `verifiedCaseIds`（需由断言与证据给出）。检查点损坏或过期时回退可信事件，Stage 3 恢复先读原 manifest、可信事件与检查点提示，遇到不确定的写只读查证或报告未完成。
- `appendEvent` 每次追加前读一次主事件文件判断坏尾，没有缓存层；事件文件很大时需要重新评估。
- `run-store` 没有写 `checkpoint.json` 的封装方法（写入在 `checkpoint.ts`），Stage 3 若需要一次读取「manifest + events + checkpoint」，建议在恢复侧组合，不扩展 run store。
- 真实 PR 的 SHA 解析、知识版本获取尚未接入，本 Stage 只接收调用方传入的显式值。
