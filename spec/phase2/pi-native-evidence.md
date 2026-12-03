# Pi 原生能力审计与接入验证

基线为 2026-12-03 从 origin 拉取的 phase2 提交 **95602ad7b41697a2cc8d28814691d9ac78c0bd33**。选择 Pi 的模型、工具循环和聊天持久化，保留 Phase 1 executor 作为项目工具统一入口。**Stage 1 验收不通过，Stage 2、3 仍为 planning。** 现有 run 记录能读写，但实测重开和坏尾影响恢复证据。业务去留及最小返修见[报告二](phase1-pi-migration-review.md)。

## 官方来源与发布核对

[教程入口](https://dg-ai-notes.pages.dev/)指向 [earendil-works/pi](https://github.com/earendil-works/pi)。项目 [package.json](https://github.com/qjh020998-lgtm/test_harness/blob/95602ad7b41697a2cc8d28814691d9ac78c0bd33/package.json) 声明 harness 0.0.0，锁文件没有 Pi，Stage 2 所写的 SDK 是计划依赖。当日 npm 的三个 `latest` 都是 **1.7.0**。探针和阅读锁定 [v1.7.0 源码](https://github.com/earendil-works/pi/tree/fb0fe823539f6d04850f6e34748c01f01f212e1f)，当日上游 HEAD 为 `4fcd17e92adaf1595e206768dbbd2904b1147595`。

| npm 包 | 源码声明 | 下载 tarball 的 SHA-512 |
|---|---|---|
| [@earendil-works/pi-ai](https://www.npmjs.com/package/@earendil-works/pi-ai/v/1.7.0) | [packages/ai](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/package.json#L1-L13) | `88aaf23255189e2c166d4ed8534b92ed6d3e70677d73aa09e8fcd12ce9fc8f8fb59e31b873e050ab570d6b072dc7f9e90ea19e3b1f0c13b1a4825e8ae9aacfbb` |
| [@earendil-works/pi-agent-core](https://www.npmjs.com/package/@earendil-works/pi-agent-core/v/1.7.0) | [packages/agent](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/package.json#L1-L17) | `a4bb3fc1301cad49ca0c82cf1e39dded1883652a2d02127deb92f055cf31dfb4de585fa4faf28f326016e99d53f17310b8809b218bac8e44fb2b49668e0430ae` |
| [@earendil-works/pi-coding-agent](https://www.npmjs.com/package/@earendil-works/pi-coding-agent/v/1.7.0) | [packages/coding-agent](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/package.json#L1-L24) | `a2945e940d68a95fe8f9c07220231853cee8887b8809e0a48211ccaac66c0f00f3f45eaaa3c1c58681f827fc1992bead05e168afbaf2392c049a966cbac62b6c` |

三个条目均未提供 `gitHead`。读取 npm SLSA 声明，`subject.digest.sha512` 逐一与下载包相等，`resolvedDependencies.gitCommit` 均为 **fb0fe823539f6d04850f6e34748c01f01f212e1f**，对应 `refs/tags/v1.7.0` 和同一 [GitHub Actions 构建](https://github.com/earendil-works/pi/actions/runs/46035071239/attempts/1)。上游从已打包的 tarball 执行发布。此次验证了 registry 声明、包摘要与 tag 的对应，未独立验证 Sigstore 签名链或重建 tarball。[发布脚本](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/scripts/publish.mjs#L34-L64)

三包从 `@mariozechner/pi-ai`、`@mariozechner/pi-agent-core`、`@mariozechner/pi-coding-agent` 迁为 `@earendil-works/*`，仓库由 `badlogic/pi-mono` 迁至 `earendil-works/pi`。旧 coding-agent 的 npm 查询仍返回 0.73.1 和 `gitHead=781152fc24841dc54b22284514604048ebe5e2c9`。三包 1.7.0 要求 Node ≥22.19.0，本项目当前声明 ≥22。正式引依赖时需对齐运行环境。本机探针用 Node 24.15.0、npm 12.2.2。[官方迁移公告](https://pi.dev/changelog/2026/5/7/pi-has-a-new-home) · [旧 npm 包](https://www.npmjs.com/package/@mariozechner/pi-coding-agent/v/0.73.1) · [SDK engines](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/package.json#L94-L96)

## 模块证据矩阵

| 模块 | 原生行为、固定源码及实测范围 | 项目取舍 |
|---|---|---|
| 模型目录、凭据与请求 | `ModelRuntime.create/getModel/setRuntimeApiKey/streamSimple` 装配目录和凭据，准备提供商请求。虚拟模型可以解析后转发，`completeSimple` 等待最终消息。发布包离线解析出 DeepSeek 目录项，付费连接待人工演示。[模型查询](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/model-runtime.ts#L454-L456) · [运行时凭据](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/model-runtime.ts#L622-L636) · [模型请求](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/model-runtime.ts#L749-L789) | **直接复用**提供商、流和助手用量，**薄桥接**凭据变量及调用前预算。可得费用引用 SDK，未知用 null。 |
| Agent 与循环 | `runAgentLoop/runAgentLoopContinue` 推进消息、回合、工具与续答，Agent 默认 parallel；循环支持依工具行为或配置顺序执行。实测一个工具回合自动续答。[runLoop](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L111-L329) · [工具调度](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L518-L680) · [Agent 默认值](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent.ts#L237-L265) | **直接复用**原生循环。浏览器动作验证顺序执行或每批只允许一个有副作用的动作。 |
| 工具声明与暴露 | SDK 默认使用 settings 或 read、bash、edit、write，并可能启用扩展和 custom tools。`tools` 普通精确名称列表与 `customTools` 可裁剪工具，`noTools:"builtin"` 仍可启用自定义及扩展工具。MCP 有单独的保留规则。实测模型只见授权项，尝试未授权项时 Pi 拒绝。[SDK 选项](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/sdk.ts#L59-L103) · [allowlist 计算](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/sdk.ts#L278-L294) · [active/callable](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L1571-L1684) | **薄桥接**精确名映射，过滤阶段、能力及用例，禁用额外资源。执行时 executor 二次校验。重开时重新装配相同权限。 |
| 校验、执行和结果 | `prepareToolCall` 先检查信号、名字和参数，然后执行 before hook。pi-schema 可做输入类型转换。`executePreparedToolCall` 传递工具 ID、信号与进度回调，捕获异常并回传 `isError`。实测缺参先由 Pi 拒绝，正常结果与 handler 异常经过真实 executor。[原生校验](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/src/utils/validation.ts#L1-L69) · [准备](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L708-L780) · [执行和收尾](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L824-L934) · [SDK ToolDefinition](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/types.ts#L605-L667) | **薄桥接**schema、信号、模型可见 content 和 ID 关联。**业务自留**输出验证、分阶段授权、结构化错误和证据。Pi 前置拒绝留 Pi 记录。 |
| 流、事件与取消 | `AssistantMessageEventStream` 有 start、delta、块结束和 done/error。partial 累积更新。模型流转换为消息和回合事件。SDK `abort()` 联动 Agent，并等待 idle；循环结束后 SDK 还有 settle。实测领域 started 之后显式取消，CANCELLED 落盘，后续模型请求为零。[流事件](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/src/types.ts#L836-L882) · [流消费](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/agent/src/agent-loop.ts#L390-L510) · [subscribe/dispose](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L1453-L1504) · [abort](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L2616-L2634) | **直接复用**事件流和取消，**薄桥接**外部信号、终态及业务未完成项。 |
| 模型上下文 | SDK 从 SessionManager 读消息，配置 `convertToLlm` 和 `transformContext`，prompt 支持 sections。提供商接收正规化 transcript，工具声明进入系统消息的 `toolsAdded`，可再应用 delta。实测在提供商上下文检查模型工具集。[SDK agent 装配](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/sdk.ts#L399-L435) · [normalizeContext](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/src/utils/transcript.ts#L6-L60) · [buildSystemPromptSections](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/system-prompt.ts#L128-L204) | **直接复用**消息和上下文机制。**业务自留**角色、目标、场景预期、证据和知识引用。 |
| 会话落盘、打开与恢复 | `SessionManager.create/open/inMemory` 支持文件和内存，`buildSessionContext` 选分支并投影聊天。首次落盘可推迟至有 assistant 消息。SDK 监听 `message_end` 保存。实测五份文件均能新建真实 SDK 并找回原工具 ID。[投影](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/session-manager.ts#L579-L667) · [写入](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/session-manager.ts#L1184-L1245) · [创建打开](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/session-manager.ts#L1777-L1831) · [SDK 落盘](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/agent-session.ts#L1216-L1260) | **直接复用** Pi transcript。**业务自留** manifest、角色结果、呼叫审计、目标和写后查证。 |
| 资源、内置工具、扩展 | 默认 `createAgentSession` 自建并 reload loader，涉及项目及用户设置、包资源、扩展、skills、prompt templates、themes、上下文文件。`noExtensions` 等仍允许显式输入。扩展可注册工具、改上下文及拦截 `tool_call/tool_result`。探针用空设置、隔离路径和禁用选项，其他组合属静态审查。[默认装配](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/sdk.ts#L191-L205) · [loader 选项](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/resource-loader.ts#L308-L350) · [reload](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/resource-loader.ts#L549-L703) · [内置工具工厂](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/tools/index.ts#L118-L186) · [扩展 hooks](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/coding-agent/src/core/extensions/types.ts#L1675-L1721) | **直接复用**资源配置。**延后**扩展框架、MCP、codemode、RPC 和插件。 |
| 持久执行 | monorepo 另有 `@earendil-works/pi-durable`，支持存储、任务和重启策略，带外部副作用的工具仍需自身幂等性。此项为静态对照。[恢复](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/durable/README.md#L115-L139) · [外部作用](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/durable/README.md#L366-L428) | **延后**，当前 MVP 有独立业务断言和 POST 计数，可用原生 SDK 及查证路径完成。 |

## 真实 SDK 探针

临时目录运行发布版三包和本仓库编译后的真实 Phase 1 executor、registry、知识工具及 Stage 1 run store/checkpoint。只用 Pi 自带 faux provider 替代外部响应。`session.prompt` → Pi Provider 参数声明 → Pi 校验与调用 → `knowledge_lookup` 桥接真实 `knowledge.lookup` → executor 事件与结果 → Pi toolResult → 下一次提供商请求。提供商校验规则 id `members.invite.admin-allowed`、版本 `1.0.0`、角色 `admin` 和相同的 `ref.entryId`。[业务处理与夹具](../../src/tools/knowledge/lookup.ts#L161) · [规则样例](../../src/tools/knowledge/samples/invite-permissions.v1.ts#L13)

| 场景 | 观察 |
|---|---|
| 合法查询 | `pi-ok` 对应 `domain-1`，提供商实收规则，`isError=false`，后续请求 1 次。 |
| 未授权名字 | `knowledge.map-paths` 在项目 registry 内，未暴露。Pi 返回 `Tool knowledge_map_paths not found`，executor 调用为零。 |
| 缺参 | 原生拒绝 `{}` 并指出 `moduleId: missing`。无领域事件，无 `INVALID_PARAMS`。 |
| handler 异常 | 探针专用工具进入真正 executor，落盘领域码 `HANDLER_FAILED`，Pi 工具错误回到模型。 |
| 取消 | 领域 started 时调用 `session.abort()`，信号在 handler 前生效，落盘 `CANCELLED`，后续模型请求为零。 |
| 各自落盘 | 五份 Pi transcript 用 `SessionManager.open` 建新 SDK 实例并读回原工具 ID。三个进入 executor 的调用共 6 个项目事件，检查点也把含失败及取消的 case 列作 `completedCaseIds`。 |
| Stage 1 边界 | 重开可更新知识版本且保留旧事件。`readCheckpoint` 接受 `{}`。事件坏尾后追加，新事件对原读取器不可见。 |

原终端输出节选。`nextModel` 是工具处理后的后续模型请求数。

~~~text
bridge pi-ok domain-1 members.invite.admin-allowed
ok visible=knowledge_lookup events=agent_start>turn_start>message_start>message_end>message_start>message_end>message_start>message_update>message_end>tool_execution_start>tool_execution_end>message_start>message_end>turn_end>turn_start>message_start>message_update>message_end>turn_end>agent_end>agent_settled isError=false nextModel=1 toolText=members.invite.admin-allowed
ok reopen=system,user,assistant,toolResult,assistant
unlisted visible=knowledge_lookup events=agent_start>turn_start>message_start>message_end>message_start>message_end>message_start>message_update>message_end>tool_execution_start>tool_execution_end>message_start>message_end>turn_end>turn_start>message_start>message_update>message_end>turn_end>agent_end>agent_settled isError=true nextModel=1 toolText=Tool knowledge_map_paths not found
invalid visible=knowledge_lookup events=agent_start>turn_start>message_start>message_end>message_start>message_end>message_start>message_update>message_end>tool_execution_start>tool_execution_end>message_start>message_end>turn_end>turn_start>message_start>message_update>message_end>turn_end>agent_end>agent_settled isError=true nextModel=1 toolText=Validation failed for tool "knowledge_lookup": - moduleId: missing Received arguments: {}
bridge pi-exception domain-2 HANDLER_FAILED
bridge pi-cancel domain-3 CANCELLED
cancel visible=knowledge_lookup events=agent_start>turn_start>message_start>message_end>message_start>message_end>message_start>message_update>message_end>tool_execution_start>tool_execution_end>message_start>message_end>turn_end>turn_start>message_start>message_end>turn_end>agent_end>agent_settled isError=true nextModel=0 toolText=CANCELLED
disk {"events":6,"incompleteLine":false,"lastCallId":"domain-3","completedCaseIds":["case-20261203T060000Z-abcdef"],"pendingWriteCallIds":[]}
stage1 edges manifestVersion=2.0.0 oldEvents=6 checkpointAccepts={} tornHidesNewEvent=true
~~~

探针用单一项目 scope 验证关联与读写，未演练正在执行的浏览器 POST、进程断电、模型生成期间取消或付费模型。旧测试的 Playwright 邀请验证和本探针独立。预算约束与写后恢复还需实现测试。探针初次导入发现发布 SDK 不导出 `AuthStorage`，改用公共 `ModelRuntime.setRuntimeApiKey`。模型声明断言已按 1.7.0 的 transcript 结构修正。两点说明应以发布包 API 与固定 SHA 为准。

## 返修清单

| Stage | 必修项与验收 |
|---|---|
| Stage 1 · P0 | 冻结已有 manifest，拒绝版本漂移写入。校验读回事件和 scope，保存坏尾并避免静默追加。旧检查点只作提示，与事件/明确目标对照。用现有三个测试文件逐条补红灯，保留旧测记录和本次不通过结论。 |
| Stage 2 · P0 | 一次 `createAgentSession + session.prompt`，通过真实 SDK 和确定性提供商验收。保留 Pi 请求、原生拒绝及领域事件的不同计数，工具预算在 await 前扣减。模型硬上限以实际请求入口为准，`turn_start` 只作观察。约束 cache warming、压缩和重试，防止额外未计模型请求。覆盖超预算批次、取消、错误转回与原始/转换参数的差异。 |
| Stage 2 · P0 | 隔离 resource loader、设置与 transcript，精确投影授权工具；不可让自带工具、插件、MCP 或宽匹配进入模型。将 `SessionManager` 放到 run 目录，项目结果只存关联、终态及使用量。在 `tests/pi-session.test.ts` 同时断言模型所见、真实 executor 和磁盘产物。 |
| Stage 3 · P0 | 先校验 manifest/明确业务意图，再由隔离管理员上下文只读查证同一团队与邮箱。恢复入口禁提交和回放，成员另开上下文。POST 后、结束事件前真实注入中断，检查 `invitePosts() === 1`，缺证保持未完成。 |
| Stage 3 · P1 | 保留人工 `npm run demo:model`，指定 `deepseek-flash`，环境变量名待 owner。发布包离线查到 `provider=deepseek, api=openai-completions, contextWindow=1000000`。手动记录回合、调用、用量或费用、断言和 POST，不纳入默认测试。[Pi 模型目录](https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/ai/catalog/providers/deepseek.ts#L1-L43) · [DeepSeek 官方模型](https://api-docs.deepseek.com/quick_start/pricing/) |

## 复现

从项目根执行，先将下方脚本保存为临时目录的 `probe.mjs`。安装与产物均在临时目录。

~~~powershell
git rev-parse HEAD
node --version
npm --version
npm ci
$d = Join-Path ([IO.Path]::GetTempPath()) ('pi-phase2-repro-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $d | Out-Null
npm exec --no -- tsc --noEmit false --rewriteRelativeImportExtensions --outDir (Join-Path $d 'harness')
Push-Location $d
npm install --ignore-scripts --no-audit --no-fund --save-exact @earendil-works/pi-ai@1.7.0 @earendil-works/pi-agent-core@1.7.0 @earendil-works/pi-coding-agent@1.7.0
npm pkg set type=module
npm ls @earendil-works/pi-ai @earendil-works/pi-agent-core @earendil-works/pi-coding-agent
node probe.mjs
Pop-Location
~~~

在同一临时目录核对发布来源。

~~~powershell
Push-Location $d
git ls-remote https://github.com/earendil-works/pi.git refs/tags/v1.7.0
foreach ($name in 'pi-ai','pi-agent-core','pi-coding-agent') {
  $meta = Invoke-RestMethod "https://registry.npmjs.org/@earendil-works%2f$name/1.7.0"
  $file = "$name.tgz"
  Invoke-WebRequest -UseBasicParsing $meta.dist.tarball -OutFile $file
  $actual = (Get-FileHash $file -Algorithm SHA512).Hash.ToLowerInvariant()
  $bundle = (Invoke-RestMethod $meta.dist.attestations.url).attestations |
    Where-Object { $_.predicateType -eq 'https://slsa.dev/provenance/v1' }
  $statement = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($bundle.bundle.dsseEnvelope.payload)) | ConvertFrom-Json
  if ($actual -ne $statement.subject[0].digest.sha512) { throw "Digest mismatch for $name" }
  "$name $actual $($statement.predicate.buildDefinition.resolvedDependencies[0].digest.gitCommit)"
}
Pop-Location
~~~

<details>
<summary>完整临时探针 probe.mjs</summary>

~~~js
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent';
import { fauxAssistantMessage, fauxToolCall, registerFauxProvider } from '@earendil-works/pi-ai/compat';
import { createKnowledgeTools } from './harness/src/tools/knowledge/lookup.js';
import { createToolExecutor } from './harness/src/tools/executor.js';
import { createToolRegistry } from './harness/src/tools/registry.js';
import { createRunStore } from './harness/src/harness/run-store.js';
import { createRunManifest } from './harness/src/domain/run.js';
import { checkpointFromEvents, readCheckpoint, writeCheckpoint } from './harness/src/harness/checkpoint.js';

const root = mkdtempSync(join(tmpdir(), 'pi-phase2-audit-'));
const cwd = join(root, 'project');
const agentDir = join(root, 'config');
mkdirSync(cwd);
mkdirSync(agentDir);
const settings = SettingsManager.inMemory();
settings.setCompactionEnabled(false);
settings.setRetryEnabled(false);
settings.setCacheWarmingMode('off');
const resources = new DefaultResourceLoader({
  cwd, agentDir, settingsManager: settings,
  noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true,
  noContextFiles: true,
});
await resources.reload();
const faux = registerFauxProvider();
const model = faux.getModel();
const modelRuntime = await ModelRuntime.create({ authPath: join(agentDir, 'auth.json'), modelsPath: join(agentDir, 'models.json') });
await modelRuntime.setRuntimeApiKey(model.provider, 'faux-key');
modelRuntime.registerProvider(model.provider, { baseUrl: model.baseUrl, api: model.api, models: [model] });
const makeSession = (manager, customTools, tools) => createAgentSession({
  cwd, agentDir, model, modelRuntime, settingsManager: settings,
  resourceLoader: resources, sessionManager: manager, customTools, tools,
});
const store = createRunStore({ runsRoot: join(root, 'runs') });
const context = {
  runId: 'run-20261203T060000Z-abcdef', sessionId: 'session-20261203T060000Z-abcdef',
  caseId: 'case-20261203T060000Z-abcdef', phase: 'plan', capabilities: ['read:project'],
};
const registry = createToolRegistry();
const { lookup, mapPaths } = createKnowledgeTools();
for (const tool of [lookup, mapPaths, { ...lookup, name: 'probe.throw', handler: async () => { throw Error('probe-handler'); } }]) {
  assert(registry.register(tool).ok);
}
const sha = '95602ad7b41697a2cc8d28814691d9ac78c0bd33';
const { manifest, issues } = createRunManifest({
  runId: context.runId, pr: { baseRef: 'base', headRef: 'head', baseSha: sha, headSha: sha, mergeBase: sha },
  knowledgeVersion: '1.0.0', config: {}, tools: registry.list(), startedAt: Date.now(),
});
assert.deepEqual(issues, []);
const paths = store.openRun(manifest);
let live, cancel;
let callNumber = 0;
const executor = createToolExecutor({
  registry, nextCallId: () => 'domain-' + ++callNumber,
  emit(event) {
    store.appendEvent(event);
    const { events } = store.readEvents(context.runId);
    const { checkpoint } = checkpointFromEvents({ ...context, events, at: event.at, writeTools: [] });
    writeCheckpoint(paths.checkpoint, checkpoint);
    if (cancel && event.type === 'tool.call.started') void live.abort();
  },
});
const expose = (domain, name) => ({
  name, label: name, description: domain.description, parameters: domain.inputSchema,
  async execute(id, args, signal) {
    const result = await executor.execute({ tool: domain.name, input: args, context, signal });
    console.log('bridge', id, result.callId, result.status === 'ok' ? result.output.rules[0].id : result.error.code);
    if (result.status === 'error') throw Error(result.error.code);
    return { content: [{ type: 'text', text: JSON.stringify(result.output) }], details: { callId: result.callId } };
  },
});
const exposed = [expose(lookup, 'knowledge_lookup'), expose(registry.get('probe.throw'), 'probe_throw')];
async function run(name, args, expected, opts = {}) {
  cancel = opts.cancel;
  const manager = SessionManager.create(cwd, paths.sessions);
  const { session } = await makeSession(manager, exposed, [name === 'probe_throw' ? name : 'knowledge_lookup']);
  live = session;
  const id = 'pi-' + opts.id;
  let providerResults = 0;
  const eventTypes = [];
  session.subscribe((event) => {
    if (eventTypes.at(-1) !== event.type) eventTypes.push(event.type);
  });
  faux.setResponses([
    (transcript) => {
      assert.deepEqual((transcript.messages[0].toolsAdded ?? []).map(tool => tool.name), session.getActiveToolNames());
      assert.deepEqual(session.getActiveToolNames(), [name === 'probe_throw' ? name : 'knowledge_lookup']);
      return fauxAssistantMessage(fauxToolCall(name, args, { id }), { stopReason: 'toolUse' });
    },
    (transcript) => {
      providerResults++;
      const result = transcript.messages.findLast(message => message.role === 'toolResult');
      assert.equal(result.toolCallId, id);
      assert.equal(result.isError, !opts.ok);
      const content = result.content.map(block => block.text).join('');
      assert.match(content, expected);
      if (opts.ok) {
        const { rules: [rule], knowledgeVersion } = JSON.parse(content);
        assert.equal(knowledgeVersion, '1.0.0');
        assert.equal(rule.ref.entryId, 'members.invite.admin-allowed');
        assert.equal(rule.role, 'admin');
      }
      return fauxAssistantMessage('done');
    },
  ]);
  await session.prompt('Check published invitation rule.');
  if (opts.cancel) assert.equal(providerResults, 0);
  else assert.equal(providerResults, 1, session.messages.at(-1)?.errorMessage);
  const result = session.messages.find(message => message.role === 'toolResult');
  assert.equal(result?.toolCallId, id);
  assert.equal(result.isError, !opts.ok);
  assert.match(result.content.map(block => block.text).join(''), expected);
  console.log(opts.id, 'visible=' + session.getActiveToolNames().join(','), 'events=' + eventTypes.join('>'), 'isError=' + result.isError, 'nextModel=' + providerResults, 'toolText=' + (opts.ok ? JSON.parse(result.content[0].text).rules[0].id : result.content[0].text.replace(/\s+/g, ' ')));
  const file = manager.getSessionFile();
  assert(!readFileSync(file, 'utf8').includes('faux-key'));
  const newManager = SessionManager.open(file);
  const restored = newManager.buildSessionContext();
  assert.equal(restored.messages.find(message => message.role === 'toolResult')?.toolCallId, id);
  session.dispose();
  const reopened = (await makeSession(newManager, exposed, session.getActiveToolNames())).session;
  assert.equal(reopened.messages.find(message => message.role === 'toolResult')?.toolCallId, id);
  reopened.dispose();
  console.log(opts.id, 'reopen=' + restored.messages.map(message => message.role).join(','));
}
try {
  await run('knowledge_lookup', { moduleId: 'members', role: 'admin' }, /members.invite.admin-allowed/, { ok: true, id: 'ok' });
  await run('knowledge_map_paths', { paths: [] }, /not found|not active/i, { id: 'unlisted' });
  await run('knowledge_lookup', {}, /moduleId/i, { id: 'invalid' });
  await run('probe_throw', { moduleId: 'members' }, /HANDLER_FAILED/, { id: 'exception' });
  await run('knowledge_lookup', { moduleId: 'members' }, /CANCELLED|abort/i, { cancel: true, id: 'cancel' });
  const read = store.readEvents(context.runId);
  assert.deepEqual(read.events.map(event => [event.callId, event.errorCode ?? event.type]), [
    ['domain-1', 'tool.call.started'], ['domain-1', 'tool.call.finished'],
    ['domain-2', 'tool.call.started'], ['domain-2', 'HANDLER_FAILED'],
    ['domain-3', 'tool.call.started'], ['domain-3', 'CANCELLED'],
  ]);
  assert(!read.incompleteLine);
  assert.equal(store.readManifest(context.runId).status, 'ok');
  const checkpoint = readCheckpoint(paths.checkpoint);
  assert.equal(checkpoint.lastCallId, 'domain-3');
  console.log('disk', JSON.stringify({ events: read.events.length, incompleteLine: read.incompleteLine, lastCallId: checkpoint.lastCallId, completedCaseIds: checkpoint.completedCaseIds, pendingWriteCallIds: checkpoint.pendingWriteCallIds }));
  const changed = { ...manifest, knowledgeVersion: '2.0.0' };
  store.openRun(changed);
  assert.equal(store.readManifest(context.runId).manifest.knowledgeVersion, '2.0.0');
  assert.equal(store.readEvents(context.runId).events.length, 6);
  writeFileSync(paths.checkpoint, '{}');
  assert.deepEqual(readCheckpoint(paths.checkpoint), {});
  appendFileSync(paths.events, '{"type":');
  store.appendEvent({ ...read.events[0], callId: 'domain-after-torn' });
  const torn = store.readEvents(context.runId);
  assert.deepEqual([torn.events.length, torn.incompleteLine], [6, true]);
  console.log('stage1 edges', 'manifestVersion=2.0.0 oldEvents=6 checkpointAccepts={} tornHidesNewEvent=true');
} finally {
  faux.unregister();
  console.log('artifacts', root);
}
~~~

</details>
