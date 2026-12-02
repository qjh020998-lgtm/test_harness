# 首期任务 · 开发工具层

对应[路线图阶段 1](../roadmap.md#开发阶段)。首期交付一个能通过固定样例验证的工具执行器和第一批工具；Pi 会话接入在下一阶段完成。

## Stage 拆分与状态

| Stage | 工作单元 | 开工依赖 | 验收与交接 | 状态与规格 |
|---|---|---|---|---|
| `stage1-20261201` | domain、工具协议、注册表、执行入口与内存测试适配器 | [技术设计的工具契约](../techstack.md#工具契约) | 同一只读工具可注册、调用和取消；错误有明确结果；事件按 `callId` 配对。向 Stage 2、3 交付公共契约。 | `accepted` · [需求](stage1-20261201/requirement.md) · [计划](stage1-20261201/plan.md) · [验收](stage1-20261201/validation.md) |
| `stage2-20261201` | Git 差异、知识查询、邀请权限 PR 与规则样例 | [Stage 1 交接](stage1-20261201/validation.md#交接产出) | 固定提交可追溯变更，规则带来源，未知条目返回缺口。向 Stage 4 交付工具和版本化样例。 | `accepted` · [需求](stage2-20261201/requirement.md) · [计划](stage2-20261201/plan.md) · [验收](stage2-20261201/validation.md) |
| `stage3-20261201` | 浏览器工具、角色隔离、示例站点与证据 | [Stage 1 交接](stage1-20261201/validation.md#交接产出) | 管理员与普通成员的行为分别可验证；过期 ref 和越界导航受控；失败关联截图和步骤。向 Stage 4 交付工具、站点和证据格式。 | `accepted` · [需求](stage3-20261201/requirement.md) · [计划](stage3-20261201/plan.md) · [验收](stage3-20261201/validation.md) |
| `stage4-20261201` | 用例工具与无模型串联演示 | [Stage 2 交接](stage2-20261201/validation.md#交接产出)、[Stage 3 交接](stage3-20261201/validation.md#交接产出) | 在新上下文回放候选脚本，产出用例结果、事件和证据。向 Phase 2 交付 Pi 接入的契约样本。 | `accepted` · [需求](stage4-20261201/requirement.md) · [计划](stage4-20261201/plan.md) · [验收](stage4-20261201/validation.md) |

Stage 1 验收后，Stage 2 和 Stage 3 可并行开发。Stage 2 负责 `src/tools/changes/`、`src/tools/knowledge/` 及各自的数据样例。Stage 3 负责 `src/tools/browser/`、示例站点、角色数据和证据。Stage 4 在两边验收后接入 `src/tools/cases/` 并完成离线串联。需要调整公共工具契约时，由 Stage 1 负责人协调。

## 开发状态与 TDD

`planning` → `ready` → `developing` → `reviewing` → `accepted`

- `planning` 阶段编写和评审规格。当前四个 Stage 均已验收通过（`accepted`，2026-12-02），阶段一（工具层）已完成。
- `ready` 要求本 Stage 规格已评审，且上游已交接实际接口、复核方式和遗留事项。每个实施条目进入 `developing` 前，须确认对应测试文件能运行并出现预期失败。
- 执行 Agent 先读 [TDD 技能](../../.agents/skills/test-driven-development/SKILL.md)及[测试编写指南](../../.agents/skills/test-driven-development/writing-good-tests.md)。每个行为先写测试，用 `npm test -- tests/<模块>.test.ts` 运行并保存红灯输出；再写最小实现，重跑确认绿灯后重构，重构后复跑。
- 进入 `reviewing` 前按[完成前验证技能](../../.agents/skills/verification-before-completion/SKILL.md)运行 `npm test`、`npm run typecheck` 和 `npm run test:coverage`。覆盖率门槛为行、语句、函数各 ≥ 90%，分支 ≥ 85%。交接保留首次红灯和转绿的原始输出、全套测试摘要、`All files` 行和覆盖率四项。涉及错误或取消时，附对应测试名和断言输出。
- `accepted` 要求本 Stage 验收清单通过，在 `validation.md` 记录命令、实测和交接产出，并更新此索引的状态。

目录创建与交接规则见 [SDD 目录约定](../techstack.md#sdd-目录约定)。
