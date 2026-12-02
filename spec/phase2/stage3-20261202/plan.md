# Stage 3 · 实现计划

范围见[需求](requirement.md)，通过条件见[验收](validation.md)。按 [Phase 2 TDD 流程](../README.md#tdd-与完成前验证)逐项实现，先看到预期红灯再写最小实现。

## 步骤与判据

| 顺序 | 工作 | 输入 | 期望输出 | 测试文件 | 红 → 绿判据 |
|---|---|---|---|---|---|
| 1 | 在 `src/harness/resume.ts` 实现恢复计划（纯函数） | manifest、事件、最后检查点、当前输入摘要（SHA、知识版本、配置摘要） | 版本一致返回 `resume` 与待核对项；任一版本字段变化返回 `new-run-required` 并指出字段；无检查点时给出 `no-checkpoint` | `tests/resume.test.ts` | 红灯：`planResume` 未导出，或 SHA 变化后仍返回 `resume`。绿灯：三个版本字段各自变化都能单独定位；`completedCaseIds` 与事件一致；`unpairedCallIds` 只含缺结束事件的调用。 |
| 2 | 在 `src/harness/side-effect.ts` 实现副作用查证判定 | 未配对写调用、工具定义的 `kind`、查证结果（已存在／不存在／无法确认） | 已存在 → `confirmed` 且不进待执行项；不存在 → `retryable`；无法确认 → `unresolved` 并保留未完成 | `tests/side-effect.test.ts` | 红灯：已确认的邀请仍出现在待执行项，或无法确认时返回可重试。绿灯：`kind: 'read'` 的未配对调用不当作副作用；三种查证结果映射互斥；`unresolved` 计入未完成项。 |
| 3 | 串联恢复：读 run 目录 → 版本核对 → 未完成判定 → 查证 → 恢复计划 | Stage 1 的 run store 与检查点、Stage 2 的会话结果、示例站点 | 中断后可生成可复核的恢复报告，且不写入任何新邀请 | `tests/resume.test.ts`（追加一个 run 目录用例） | 红灯：恢复报告缺少未完成用例或未确认写调用。绿灯：恢复报告含 `runId`、检查点、未完成项与查证结论；恢复过程不写新事件，只读原 run。 |
| 4 | 编写双角色 + 中断恢复的可重复演示（回归层） | 邀请权限 PR 样例、邀请站点、已审核用例、Stage 2 模型端口替身 | 管理员邀请并中断 → 普通成员无邀请入口 → 恢复查证后标记已完成 → `invitePosts()` 等于 1 | `tests/phase2-acceptance.test.ts` | 红灯：中断后恢复直接重发邀请，`invitePosts()` 为 2；或普通成员在管理员上下文可见邀请入口。绿灯：`invitePosts()` 为 1，未完成项为空，事件全部配对，证据与断言按同一 `runId` 可复核。 |
| 5 | （D4 必做）真实模型验收演示 | Stage 2 步骤 4 的真实绑定、owner 提供的模型 id 与凭据环境变量、示例站点 | 同一 run 内模型完成两角色验证与恢复，产出模型 id、回合与工具调用数、若可得的费用、用时与 `invitePosts()` 结果 | 无默认自动测试；记录在 `validation.md` 人工评审（执行命令在 Stage 3 开工前由 owner 确认） | 不写成默认 `npm test` 的用例，避免网络与费用依赖；也不得用 `skip` 占位。红灯判据为演示产出缺失关键记录，绿灯为记录齐全且无重复邀请。 |

## 文件清单

新增：

- `src/harness/resume.ts`：`ResumeInput`、`planResume`、`resumeReport`、`inputMismatches`。
- `src/harness/side-effect.ts`：`SideEffectCandidate`、`classifySideEffect`、`verificationPlan`、`unfinishedItems`。
- `tests/resume.test.ts`、`tests/side-effect.test.ts`、`tests/phase2-acceptance.test.ts`。

修改：

- `src/harness/run-store.ts`：按需补充只读入口 `readManifest` / `readCheckpoint` 的复用（若 Stage 1 已提供则不重复实现）。
- 测试夹具：若示例站点需要「同一邮箱重复邀请被拒」的负例，只在 `tests/fixtures/invite-site/server.ts` 内调整，不改 `src/tools/**`。

不改：`src/tools/**` 的 handler 与契约、`src/domain/tool.ts` 的错误码、事件与检查点格式、`spec/phase1/**`。

## 约束复核

- 新增模块 2 个，未超限；演示不新增源码模块。
- 恢复与判定为纯函数，不写新事件、不直接操作浏览器；查证用现有浏览器工具。
- 副作用识别复用 `ToolDefinition.kind`，不新增工具元数据与注册表方法。
- 无新依赖、无工作流／状态机／补偿框架、无并行调度。
- D4 的真实模型演示复用 Stage 2 已引入的绑定与 owner 提供的凭据，不在本 Stage 新增代码模块或依赖。

## 收尾

验收后在[交接产出](validation.md#交接产出)记录恢复规则、未完成判定与查证顺序、双角色演示的复核步骤、run 产物读取入口与遗留问题，作为 [Phase 3](../../roadmap.md#开发阶段) 的输入。
