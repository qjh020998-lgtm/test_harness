# TestAgent — Spec 目录

> SDD（规格驱动开发）文档入口。**先写规格 → 评审 → 再实现**；代码在 `src/`（v0）/ `packages/`（v1），不出现在本目录。
> 创建：2026-11-30。当前状态：**阶段零已完成**（最小 agent 已实现并实测），v0.1 规格待评审；下一步进入阶段一。

## 文档索引

| 文档 | 作用 | 状态 |
|---|---|---|
| [mission.md](mission.md) | 为什么做、为谁做、不做什么、成功判据 | v0.1 待评审 |
| [techstack.md](techstack.md) | 已定技术决策、v0 实现、v1 目标、待决策项 | v0.1 待评审 |
| [roadmap.md](roadmap.md) | 阶段拆分、门禁、里程碑依赖、风险 | v0.1 待评审 |
| [phase0/spike-report.md](phase0/spike-report.md) | 阶段零实测数据、结论、未验证项 | 已通过（有条件） |

## 一句话产品

用 piagent + Playwright 做一个**驻场式 AI QA**：探索你的网站 → 写成确定性 Playwright 测试 → 定时/发版自动回放 → 失败分类并给出可评审的诊断建议。

## 目录纪律

- `spec/` 内**只允许 Markdown 规格文档**：不放开代码、脚本、截图、备份、运行产物。
- 代码在 `src/`（v0）；运行产物在 `runs/`；本地状态在 `.testagent/`；临时备份在项目根 `.backup/`。
- 每次实现前先改对应规格；实现与规格不一致时，以"先改规格再改代码"的方式收口。

## 执行层约定（phase / stage）

沿用 walian_platform 的 SDD 执行方式，阶段一开始启用：

```
spec/
  mission.md / techstack.md / roadmap.md   ← 顶层文档（本目录）
  phaseN/
    README.md                ← stage 拆分、状态板、衔接规则
    stageN-YYYYMMDD/
      plan.md                ← 本 stage 的实现计划（步骤、顺序、产出）
      requirement.md         ← 范围、上下文、上游交接、待评审决策
      validation.md          ← 验收清单 + 人工评审记录 + 交接产出
```

- stage 状态机：`planning → developing → reviewing → done`；验收不通过进入 `rework`。
- 每个 stage 必须在上游 `validation.md` 的"交接产出"基础上开工，不擅自扩大范围。
- 一个 stage ≈ 1–2 天工作量，结束时必须留下可运行、可验证的增量。

## 当前进度

- 阶段零（2026-11-30）：通过（有条件）。3 条旅程由 agent 生成 spec 并跑绿，成本 $0.002–0.003/条。
- 代码：`src/`（单包最小实现）、`demo/`、`tests/`、`scripts/check-tools.ts`。
- 未验证：真实登录、iframe/popup/上传、动态数据、连续 7 天定时运行。

## 评审入口

1. 先读 `mission.md`，确认产品边界与成功判据。
2. 再读 `techstack.md` 的"已定决策 / 待决策项"，确认 v0 边界与后置项。
3. 最后读 `roadmap.md`，确认阶段门禁与第一刀切在哪里。
