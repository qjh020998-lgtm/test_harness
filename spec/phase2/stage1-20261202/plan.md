# Stage 1 · 实现计划

范围见[需求](requirement.md)，通过条件见[验收](validation.md)。原生审计后的当前工作见[返修步骤](#返修步骤)。按 [Phase 2 TDD 流程](../README.md#tdd-与完成前验证)逐项推进：每条先写测试并看到预期红灯，再写最小实现转绿。

## 历史实施步骤与判据

| 顺序 | 工作 | 输入 | 期望输出 | 测试文件 | 红 → 绿判据 |
|---|---|---|---|---|---|
| 1 | 在 `src/domain/run.ts` 实现标识生成、`RunManifest` 与输入版本核对（纯函数） | 固定 `now`、固定随机源、PR 标识与 base/head/mergeBase、知识版本、配置字段 | `newRunId` / `newSessionId` / `newCaseId` 输出稳定可读 id；manifest 校验问题与版本差异列表为空或有明确条目 | `tests/run-identity.test.ts` | 红灯：导入 `src/domain/run.ts` 失败，或 `createRunManifest` 未返回 `{ manifest, issues }`。绿灯：同一注入源生成同一 id；缺 base SHA 或知识版本时 issues 指出字段路径；SHA／知识版本／摘要任一变化时 `compareManifest` 返回该字段。 |
| 2 | 在 `src/harness/run-store.ts` 实现 run 目录、manifest 落盘与 `events.jsonl` 追加／读回 | run manifest、两条工具调用事件（含一条失败） | `runs/<runId>/` 下出现 `manifest.json`、`events.jsonl`，读回事件与写入顺序一致 | `tests/run-store.test.ts` | 红灯：`createRunStore` 未导出，或目录里没有 `manifest.json`／`events.jsonl`。绿灯：目录含 `sessions/`、`evidence/`、`candidates/`、`results/`；行数等于 emit 次数；`readEvents()` 与 `pairCallEvents` 配对结果一致；manifest 读回与写入相等。 |
| 3 | 在 `src/harness/checkpoint.ts` 实现检查点构造、写入与从事件重算 | 已落盘事件序列、完成的 `caseId`、未确认的写调用 | 每次调用后覆盖写 `checkpoint.json`；中断后仍能读出最后一条 | `tests/checkpoint.test.ts` | 红灯：中断（不再写结束事件）后 `readCheckpoint()` 返回 `undefined`。绿灯：`lastCallId` 等于最后一次调用；`completedCaseIds` 去重保序；`pendingWriteCallIds` 只含 `kind: 'write'` 且未配对的 `callId`；`checkpointFromEvents` 与落盘检查点一致。 |
| 4 | 在 `src/harness/offline-runtime.ts` 透传 `emit`，串起「执行 → 事件落盘 → 检查点」 | 已注册的内存工具、`RunContext`、run store | 一次 run 的执行可直接产出可复核的事件与检查点，无需改工具 | `tests/run-store.test.ts` | 红灯：`createOfflineRuntime({ emit })` 忽略外部 `emit`，磁盘上无事件。绿灯：构造参数传入的 `emit` 按调用顺序收到 `started`/`finished`，两份接收方内容一致。 |
| 5 | 中断演练：截断 `events.jsonl` 末行并重读 | 人为截断的 JSONL、已有检查点 | 末行被视为未完成事件，`unpaired` 指出 `callId`，检查点仍可读 | `tests/checkpoint.test.ts` | 红灯：截断行导致读取抛错，或 `unpaired` 为空。绿灯：读取不抛错，返回已完成事件与 `incompleteLine: true` 标记，`unpaired` 包含该 `callId`。 |

## 文件清单

新增：

- `src/domain/run.ts`：`RunManifest`、`SessionRecord`、`Checkpoint` 类型，`newRunId` / `newSessionId` / `newCaseId`，`createRunManifest`、`manifestIssues`、`compareManifest`、`configDigest`。
- `src/harness/run-store.ts`：`createRunStore({ runsRoot })` → `openRun`、`appendEvent`、`readEvents`、`readManifest`、`paths`。
- `src/harness/checkpoint.ts`：`createCheckpoint`、`checkpointFromEvents`、`writeCheckpoint`、`readCheckpoint`。
- `tests/run-identity.test.ts`、`tests/run-store.test.ts`、`tests/checkpoint.test.ts`。

修改：

- `src/harness/offline-runtime.ts`：`OfflineRuntimeOptions` 增加可选 `emit`，与 `browser-runtime.ts` 对齐（只透传，不改执行语义）。

不改：`.gitignore`（已含 `runs/`）、`src/domain/tool.ts`（不扩展错误码）、`src/harness/event-log.ts`（落盘由 run store 承担，内存配对语义不变）、`spec/phase1/**`。

## 约束复核

- 新增模块 3 个，未超限。
- 无新增依赖；无 DI、总线、状态机库、ORM。
- 事件继续用 `tool.call.started` / `tool.call.finished` 与 `callId` 配对；run manifest 只用 `domain/schema.ts` 的 `validate` 校验。
- 产物只写入 `runs/<runId>/`。

## 收尾

此 stage 的独立产出是可读回的 manifest、事件与检查点。复核联调在测试中组装外部 `emit`，Stage 2 沿用这条接线。

验收后在[交接产出](validation.md#交接产出)记录 run 目录布局、manifest 字段、事件与检查点读取入口及遗留问题，供 [Stage 2](../stage2-20261202/requirement.md) 接入。

## 返修步骤

| 输入 | 期望输出 | 测试文件 |
|---|---|---|
| 已有 run 和相同或漂移的输入，以及受支持或越界的 ID | 相同输入可读回原记录，漂移或越界拒绝，无覆盖 | `tests/run-identity.test.ts`、`tests/run-store.test.ts` |
| 完好前缀、外部作用域事件、截断末行和后续恢复证据 | 可信前缀与损坏标志可核对，原坏尾保留，后续证据独立可读 | `tests/run-store.test.ts`、`tests/checkpoint.test.ts` |
| 缺失、过期或形状无效的 checkpoint，可信事件里包含取消 | 安全回退，未知写仍待查证，配对不提升为成功 | `tests/checkpoint.test.ts` |
