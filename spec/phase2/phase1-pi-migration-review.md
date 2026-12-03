# Phase 1 工具与 Phase 2 迁移审查

基线为 `origin/phase2@95602ad7b41697a2cc8d28814691d9ac78c0bd33`。项目目标是用人工给定的 PR 用例得到角色业务断言，并在邀请发出后中断时查清同一团队的邀请状态。建议保留 Phase 1 的业务工具契约，把模型调度交给 Pi，先修会破坏恢复证据的 Stage 1 边界，再接一个只读 SDK 会话。Pi 版本、源码与实测详见[报告一](pi-native-evidence.md)。

## 按实际调用者判断重合和去留

重合深度按能否替换现有调用入口及业务契约判断。静态源码和测试入口能证明调用关系及已覆盖的场景，无法推断线上调用频率。

| 项目代码与调用者 | 重合及兼容性 | 去留、优先级和验证 |
|---|---|---|
| `ToolDefinition/RunContext/registry`。离线串联 beforeEach 注册 Git、知识和 cases，`createBrowserRuntime` 给角色会话注册浏览器工具。业务 registry 拒绝同名重复，定义还带 phase、capability、kind 和版本。[定义](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/domain/tool.ts) · [registry](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/tools/registry.ts#L18-L45) · [调用者](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/tests/phase1-offline.test.ts#L178-L217) | **部分重合**。Pi 定义和 active/callable 集合服务于模型。模型名字用明确映射，如 `knowledge_lookup`，兼容提供商名字约束。Pi 无项目阶段/能力或同名业务版本错误契约。 | **P0 保留并投影**。导出授权子集并验证名称碰撞和未知项，模型输入不可决定业务 role、phase、scope 或 capability。以后按真实调用者再评估去重。 |
| `schema.ts/executor.ts`。浏览器运行、离线链和回放共用权限、输入、handler、输出与取消。结构化错误、EvidenceRef 等供调用者理解结果。[schema](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/domain/schema.ts) · [executor](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/tools/executor.ts#L145-L285) · [浏览器调用者](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/harness/browser-runtime.ts#L31-L56) · [回归](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/tests/tool-executor.test.ts) | **输入中度重合，执行契约低重合**。Pi 可能转换参数并更早拒绝，原始输入、错误码和审计不能假定一致。项目输出验证、handler 错误和证据有业务约束。 | **P0 保留**。桥接成功和领域错误，原生拒绝单独审计。验证 raw/coerced 边界、权限二次校验、输出非法、异常和取消。 |
| `event-log.ts/offline-runtime.ts`。内存事件配对被离线链、checkpoint 调用，offline runtime 主要装配内存工具及可选持久 emit。[配对](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/harness/event-log.ts#L7-L48) · [offline runtime](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/harness/offline-runtime.ts#L31-L54) · [调用证据](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/tests/phase1-offline.test.ts#L500-L526) | **部分重合**。Pi 有 tool_execution 和 transcript，业务事件有工具版本及 run/session/case。直接请求未知工具可返回 `UNKNOWN_TOOL`，而 Pi 原生拒绝尚未进入 executor。 | **P0 留业务审计**，与 Pi 记录通过两类 ID 关联。重开避免进程内 callId 自增引发重复。现有离线装配继续服务测试。 |
| `changes.diff`。离线串联读固定 base/head、merge-base、状态和路径，tests/changes.test.ts 验证 Git 语义。[readChangeSet](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/tools/changes/diff.ts#L174-L253) · [调用者](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/tests/phase1-offline.test.ts#L223-L251) | **低重合**。Pi shell 和文件工具可以获得 Git 文本，无法直接提供固定输入、rename 与结构化差异契约。 | **P2 留给 Phase 3 选测**。Stage 2 使用现成版本和人工用例，不启用 shell。 |
| `knowledge.map-paths/lookup`。离线链映射路径、读取管理员及成员规则，探针调用同一个 handler。[知识工具](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/tools/knowledge/lookup.ts#L89-L291) · [调用者](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/tests/phase1-offline.test.ts#L240-L269) | **低重合**。Pi skills、AGENTS.md 和提示模板承载语言上下文，业务工具维护版本、模块、角色、来源和缺口。 | **P0 保留**。只读探针用 lookup。人工场景也可直接给已知规则，路径映射留后续选测。 |
| `cases.read-reviewed/save-candidate/replay` 和 case model/store。离线串联读已审用例、写候选、通过新浏览器回放及核对证据。回放走 BrowserCallPort 与语义定位。[工具](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/tools/cases/tools.ts) · [存储](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/tools/cases/store.ts#L127-L283) · [回放](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/tools/cases/replay.ts#L163-L313) · [调用者](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/tests/phase1-offline.test.ts#L269-L500) | **低重合**。Pi 聊天分支没有已审资产与候选的流转、业务断言或 case 结果。 | **P1 保留**。Stage 3 用固定用例，禁模型在恢复阶段回放或写候选。验证候选与已审隔离、回放不作为写后恢复。 |
| `browser/tools/session/navigation-guard/evidence`、Playwright adapters、`browser-runtime`。`openRole` 和 replay 构造独立上下文并绑定 origin、snapshot/ref 和 evidence scope。[工具工厂](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/tools/browser/tools.ts#L135-L266) · [浏览器会话](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/tools/browser/session.ts#L85-L499) · [导航约束](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/tools/browser/navigation-guard.ts#L27-L67) · [证据](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/tools/browser/evidence.ts#L25-L90) · [Playwright](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/adapters/playwright/session.ts#L29-L81) · [调用者](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/tests/support/browser-harness.ts) | **几乎无重合**。Pi 的默认文件、命令与编辑工具没有应用身份、浏览器作用域、ref 生命周期、业务断言和证据语义。`kind:write` 包括 navigate/fill/select/click，粒度粗于业务写。 | **P0 保留**。恢复由主程序完成固定登录与进入页面，模型只使用观察工具。不同角色用独立 BrowserContext，覆盖 stale ref、导航限制、失败留证及关闭。 |
| `memory.read-text` 由 `createOfflineRuntime` 注册，executor 持久化演练消费它。[内存工具](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/tools/adapters/memory.ts#L21-L59) · [调用者](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/tests/checkpoint.test.ts#L250-L390) | **功能表面重合**。Pi read 面向真实文件，内存工具是可控夹具。 | **P2 留作夹具**，阶段工具集合无需给模型。 |

## 现有 Phase 2 代码与拟建路线

| 模块 | 现在的语义与风险 | 最小返修和验收 |
|---|---|---|
| `run.ts` 标识与 manifest | 三类 ID 可以注入时钟与随机数。manifest 记录 PR 两端、mergeBase、工具、阶段、知识和配置摘要。`compareManifest` 核对 SHA、知识、配置摘要，未独立比较工具版本。`SessionRecord` 只有标识、phase 与 startedAt，无实际读写者。[创建](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/domain/run.ts#L15-L215) · [比对及类型](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/domain/run.ts#L221-L303) | **P0** 保留项目标识。创建时冻结输入，同 run 重新打开前核对输入及关键工具版本。摘要只使用无敏感配置，扩展 SessionRecord 前核对调用者所需字段。 |
| `run-store.ts` | `openRun` 重写 manifest 但保留旧 events，实测同 run 新知识版本与旧事件混合。`readEvents` 只校验最低字段，遇坏行返回可信前缀，坏尾后追加实测不可见。路径由 runId join，缺读写 scope 检查。[初始化与写入](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/harness/run-store.ts#L60-L112) · [读取](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/harness/run-store.ts#L114-L175) | **P0** 区分创建和恢复读取，已有 manifest 先读核对，禁止覆盖。验证可接受 ID 与实际目录范围。校验事件 scope、时间及 finished 字段，坏尾保留原件并分开存查证事件；复验旧 run、不一致输入、坏尾、坏字段与恢复证据可见性。 |
| `checkpoint.ts` 和配对 | `readCheckpoint` 只解析 JSON 后断言类型，实测接受 `{}`。直接覆盖写可留坏文件。`completedCaseIds` 只看调用配对，错误、取消都可能计入。`pendingWriteCallIds` 仅从未配对调用与工具名清单派生；已出现 finished 的取消或后置错误也可能发生外部写。裸 callId 配对可能受跨会话或重启影响。[派生](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/harness/checkpoint.ts#L73-L153) · [读写](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/harness/checkpoint.ts#L155-L167) · [配对](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/src/harness/event-log.ts#L20-L48) | **P0** 旧格式按 shape/scope 校验后读取。缺失、过期或损坏时从可信事件与意图定位。若保留实时快照，验证同目录替换和失败窗口。业务完成由角色断言与证据记录。采用单写者、无通用日志平台。 |
| Pi transcript 与项目会话 | `SessionManager` 能恢复分支消息和模型选择；外部请求发出到消息落盘之间有故障窗口。站点是否受理邀请不能从聊天、取消、工具输出或没有结束事件推出。 | **P0** Pi 文件位于当前 run 下，业务结果保存相对引用、原生 sessionId 与业务 run/session/case 关联。先持久化明确邀请目标、调用标识与 scope。确认态来自只读查证；未知时保留未完成，禁回放及重发。 |
| 拟建会话循环和预算 | `src/sessions/port.ts`、`src/adapters/pi/client.ts` 与恢复入口只是规划。再做模型循环、工具 dispatch、聊天记录会复制 Pi 的消息、取消和存储语义。 | **P0** 一个项目入口完成授权、模型、资源与存储装配后调用 `session.prompt`。模型请求前扣预算，工具 dispatch 前同步预留配额，在 settle 后写项目结果。覆盖批量、超限、预取消、中途取消、原生拒绝及磁盘错误。 |

## 最小交付顺序

1. **Stage 1 返修。** 用现有 `tests/run-identity.test.ts`、`tests/run-store.test.ts`、`tests/checkpoint.test.ts` 验证输入不可变、坏尾隔离、shape/scope 与损坏回退。目前 Stage 1 **不通过**，测试绿保留为回归证据。
2. **Stage 2 只读 SDK 接入。** 输入人工角色、目标、预期和封闭工具集，原生 SDK 跑确定性提供商。保留 Phase 1 executor，独立断言模型可见工具、原生失败、项目失败及相关日志。以实际模型请求和执行派发次数验硬上限，另计原生拒绝。入口为 `tests/pi-session.test.ts`。
3. **Stage 3 单条邀请恢复。** 固定团队和本 run 唯一邮箱。等本地站点已受理业务 POST，且工具结束事件尚未写入时注入中断。恢复先核查原 manifest，用新管理员上下文只读查看同一团队和邮箱，待接受并有证据才能判已验证。普通成员独立查无入口。断言正常恢复及未知结果变体都保持 `invitePosts() === 1`。用 `tests/resume.test.ts`、`tests/phase2-acceptance.test.ts`，人工另跑 `npm run demo:model`，模型 `deepseek-flash`，凭据环境变量名待 owner。
4. **延后泛化。** 当前 MVP 只需一次真实写和只读查证。扩展框架、MCP、通用恢复与重试、多角色调度、自研会话循环与 transcript store、Pi Durable 待实际需求评估。保留历史工具与现有调用者。

## 基线复验

2026-12-03 在 `95602ad` 运行 `npm ci`、`npm run typecheck`、`npm test`、`npm run test:coverage`，退出码均为 0。此次为研究及规格更新，Stage 1 的历史红绿在[原验收记录](stage1-20261202/validation.md#实测与评审)。隔离探针及缺口复现见[报告一](pi-native-evidence.md#复现)。

~~~text
 Test Files  15 passed (15)
      Tests  216 passed (216)
~~~

~~~text
 % Coverage report from v8
-------------------|---------|----------|---------|---------|-------------------
File               | % Stmts | % Branch | % Funcs | % Lines | Uncovered Line #s
-------------------|---------|----------|---------|---------|-------------------
All files          |   96.27 |    91.68 |   99.54 |   97.11 |
~~~

~~~text
=============================== Coverage summary ===============================
Statements   : 96.27% ( 1008/1047 )
Branches     : 91.68% ( 551/601 )
Functions    : 99.54% ( 217/218 )
Lines        : 97.11% ( 944/972 )
================================================================================
~~~


## 分支复核

本次以最新抓取到的 `origin/phase2` 为基线。交付提交仅修改 `spec/phase2` 下两份报告、索引和 stage 规格。使用以下命令在本地实际 `phase2` 工作树核对基线关系、提交内容与历史代码。当前仓库规则保留远端提交由 owner 处理。

~~~powershell
git merge-base --is-ancestor 95602ad7b41697a2cc8d28814691d9ac78c0bd33 phase2
git log -1 --oneline phase2
git diff --name-only 95602ad7b41697a2cc8d28814691d9ac78c0bd33 phase2
git diff --exit-code 95602ad7b41697a2cc8d28814691d9ac78c0bd33 phase2 -- src tests spec/phase1 package.json package-lock.json
git rev-parse main origin/main
~~~
