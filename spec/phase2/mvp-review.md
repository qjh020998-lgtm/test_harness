# Phase 2 · MVP 评审与调用盘点

本文保留此前评审及当时复验记录。当前 Stage 1 不通过结论、Stage 2 原生 SDK 路线与 Stage 3 真实模型入口以[现行索引](README.md)及原生审计为准。

评审基线为开发分支及其 upstream 当时共同指向的 `bb93ab0`。使命要求从 PR、预览站点、角色与业务规则出发，给出带理由和证据的行为验证。Phase 1 的邀请样例已证明工具链可以连接差异、规则、角色断言与证据。Phase 2 对准其中一个问题：平台能否用 Pi 执行人工给定的用例，并在真实写入后中断时把结果查清。直接／关联／外围选测仍归 Phase 3，面向任意 PR 的端到端任务与产品价值对照仍归 Phase 4。参见[使命](../mission.md)、[路线图](../roadmap.md)和 [Phase 1 交接](../phase1/stage4-20261201/validation.md#交接产出)。

## 三个独立演示

| Stage | 最小输入 | 使用者与产物 | 复核 |
|---|---|---|---|
| 1 · 持久 run | 固定 PR 版本、知识与配置，两次工具调用及一个中断记录 | owner 读回 manifest、事件与检查点；Stage 2 复用写入接线，Stage 3 核对中断前记录 | `npm test -- tests/run-identity.test.ts tests/run-store.test.ts tests/checkpoint.test.ts`；待 owner 验收 |
| 2 · 单角色 Pi 会话 | 人工给定一条观察任务、角色、授予能力、回合及调用上限 | Stage 3 调用同一会话入口；替身演示输出一次业务观察、持久事件和会话终态 | 规划入口 `npm test -- tests/pi-session.test.ts`；SDK 绑定由 owner 提供模型输入 |
| 3 · 双角色与恢复 | 固定邀请样例、两个角色、唯一测试邮箱、写后中断点 | 开发者和 Phase 3 可以复核管理员「待接受」、成员无入口、未确认项和 POST 数 | 规划入口 `npm test -- tests/resume.test.ts tests/phase2-acceptance.test.ts`；另须完成真实模型演示 |

## 工具与会话模块

下表的「当前调用证据」指源码调用关系和本分支测试入口。离线串联使用示例站点和 Playwright，夹具和替身用来覆盖特定路径。当前分支没有 Pi 会话运行记录或使用遥测，无法据此推断真实使用频次。

运行复核覆盖了本地 Git 样例、Playwright 角色隔离和 Stage 1 的磁盘读写。Stage 1 的中断由测试写入未配对事件和截断末行构造，尚未演练「浏览器实际提交后进程中断」；Stage 3 用本地邀请站点的实际写入计数检验该点，并复跑真实模型演示。

| 工具或模块 | 当前调用证据 | 目标使用者与去留 |
|---|---|---|
| `changes.diff` | [离线串联](../../tests/phase1-offline.test.ts)读取固定 base/head；[差异测试](../../tests/changes.test.ts)覆盖 Git 状态和错误 | Phase 3 从提交变更开始选测；Phase 2 使用固定输入，避免提前引入分析 |
| `knowledge.map-paths`、`knowledge.lookup` | 离线串联用前者把路径映射到模块，用后者取管理员与普通成员规则；另有[独立测试](../../tests/knowledge.test.ts) | Phase 3 分别使用路径映射与规则证据；Stage 2 接收调用者给出的必要业务预期 |
| `cases.read-reviewed` | 离线串联读取邀请的两条角色用例；[用例测试](../../tests/cases.test.ts)覆盖筛选和缺口 | Phase 3 选择已有用例；Stage 3 可直接用两个固定用例 |
| `cases.save-candidate`、`cases.replay` | 离线串联确实保存候选并用新上下文回放；回放实现本身调用浏览器工具并写结果 | 保留 Phase 1 已验证的独立回归链路，面向 Phase 4 候选与 Phase 5 回归；从 Phase 2 模型的工具暴露范围移除，以免恢复时通过回放重复写入 |
| `browser.navigate`、`browser.snapshot` | [浏览器助手](../../tests/support/browser-harness.ts)及离线串联进入登录／成员页、获取当前 ref；[浏览器测试](../../tests/browser.test.ts)覆盖跨来源和陈旧 ref | Stage 2 观察、Stage 3 登录与成员列表查证；保留导航约束 |
| `browser.select`、`browser.fill`、`browser.click` | 浏览器助手选择身份并登录，离线串联填邮箱和提交邀请；[回放](../../src/tools/cases/replay.ts)也会派发这些动作 | Stage 3 登录及首次提交需要；恢复的模型只得到观察工具，由调用方在隔离上下文内完成登录及进入目标页面 |
| `browser.assert`、`browser.screenshot` | 离线串联断言待接受和入口缺失，保存截图；[证据测试](../../tests/browser-evidence.test.ts)复核文件路径 | Stage 3 留业务结论与可复核证据；截图用于佐证 |
| registry、executor、事件配对 | [执行器测试](../../tests/tool-executor.test.ts)覆盖阶段、能力、参数、取消；离线串联复用公共入口 | Stage 2 接同一入口，保留双层授权与原始事件配对 |
| 浏览器会话、Playwright 适配、导航 guard、证据存储及 browser runtime | 浏览器助手和离线串联使用独立上下文，运行覆盖身份隔离、导航拒绝、断言失败留证 | Stage 3 复用，保留隔离与失败路径 |
| `memory.read-text`、offline runtime | [Stage 1 中断测试](../../tests/checkpoint.test.ts)和执行器测试使用内存工具及 `emit` 装配；无部署入口 | 保留确定性夹具；Pi 不注册内存示例工具 |
| run 标识、manifest、run store、checkpoint | [标识](../../tests/run-identity.test.ts)、[落盘](../../tests/run-store.test.ts)和[检查点](../../tests/checkpoint.test.ts)测试；实际接线在测试调用方 | Stage 2 复用持久事件，Stage 3 验版本与定位未确认写。保留持久审计接口和历史格式 |
| `SessionRecord`、`sessions/`、Pi 与恢复 | 前两者是预留类型／目录，无业务读取者；Pi 会话与恢复源码尚不存在 | Stage 2 每个会话写一份结果；Stage 3 组合现有读取和配对逻辑。延后聚合接口、切换用例、通用恢复与重试 |

## 评审决定

- 已实现的工具和 Stage 1 契约保留。两个离线装配有相似的 registry／executor 接线，但分别供内存和浏览器夹具使用；现有调用者依赖两种装配的返回值。Pi 直接复用 executor 与注册表，不再增加一套工具路由。
- Stage 2 将独立上下文、预算、端口推进与会话聚合设计收敛到一个单用例入口和每会话一份记录。保留模型回合／工具次数硬上限、取消传播、授权注册及 executor 兜底。实际 SDK 适配可行性待该 Stage 验收。
- Stage 3 将读盘、版本比较和调用配对组合一次。保留邀请专用的只读恢复和站点 POST 计数，暂缓通用副作用分类和自动重试。历史上未配对的调用不会为通过验收而补写结束事件。
- Stage 1 的工具事件不含可用于重放的请求参数。恢复使用明确记录的目标团队和测试邮箱；检查点的调用配对不等于业务成功。损坏检查点、事件坏尾、取消后副作用和 manifest 被覆盖的风险见 [Stage 1 交接](stage1-20261202/validation.md#交接产出)。Stage 3 查证前读原产物，遇到证据不足保留未完成。

## 本次复验

`npm run typecheck` 退出码为 0。`npm test` 原始摘要和 `npm run test:coverage` 原始覆盖率节选如下。Stage 1 独立复核另运行 3 个文件、41 个测试，全数通过。此次只改评审与规格，Stage 1 的历史红绿输出保存在其[验收记录](stage1-20261202/validation.md#实测与评审)。

```text
 Test Files  15 passed (15)
      Tests  216 passed (216)
```

```text
File               | % Stmts | % Branch | % Funcs | % Lines | Uncovered Line #s
All files          |   96.27 |    91.68 |   99.54 |   97.11 |

=============================== Coverage summary ===============================
Statements   : 96.27% ( 1008/1047 )
Branches     : 91.68% ( 551/601 )
Functions    : 99.54% ( 217/218 )
Lines        : 97.11% ( 944/972 )
================================================================================
```
