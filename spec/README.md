# TestAgent — Spec 目录

> SDD 文档入口。**先写规格 → 评审 → 再实现**；代码在 src/，规格只在本目录。
> 2026-11-30 创建；同日 v1 重写：范围收敛为“个人版 Stably”，删除 demo 期实现记录。
> 当前状态：规格评审中，代码未开始。

## 文档索引

| 文档 | 作用 | 状态 |
|---|---|---|
| [mission.md](mission.md) | 为什么做、服务谁、场景边界、成功判据 | v1 待评审 |
| [techstack.md](techstack.md) | 技术决策、Agent 设计、测试策略、数据布局 | v1 待评审 |
| [roadmap.md](roadmap.md) | MVR 阶段、门禁、风险、四周计划 | v1 待评审 |
| [phase1/README.md](phase1/README.md) | 第一阶段 stage 拆分与状态板 | planning |

## 一句话产品

**给一个人的网站配一个持续负责的 QA 系统**：变更后 5 分钟内验证 3–5 条关键旅程；Agent 只负责写测试和诊断失败；回放永远是确定性 Playwright。

## 三条不变的原则

1. **Agent 不在热路径**：绿跑 0 模型调用；Agent 只在“没有测试”和“测试失败”时出现。
2. **不是每次探索都变测试**：契约层（3–5 条关键旅程）与巡检层（软报告）分开。
3. **先证明后写码**：断言必须先在真实浏览器里验证；补丁必须复跑通过；不自动合并。

## 目录纪律

- spec/ 只放 Markdown 规格：不放开代码、脚本、截图、运行产物。
- 代码在 src/；学习资料在 learning/；运行产物在 runs/；本地状态在 .testagent/。
- 每次实现前先改对应规格；实现与规格不一致时，先改规格再改代码。
- learning/ 是学习资料，不属于规格，不受“只放 Markdown 规格”的约束，但也不放运行产物。

## 执行层约定

阶段一开始启用 phase/stage 三件套：

    spec/
      mission.md / techstack.md / roadmap.md
      phase1/
        README.md                # stage 拆分、状态板、衔接规则
        stageN-YYYYMMDD/
          plan.md                # 实现计划
          requirement.md         # 范围、上下文、待评审决策
          validation.md          # 验收清单 + 评审记录 + 交接产出

- stage 状态机：planning → developing → reviewing → done；不通过进入 rework。
- 每个 stage 必须引用上游 validation.md 的“交接产出”，不擅自扩范围。
- 一个 stage ≈ 1–2 天工作量，结束时必须留下可运行、可验证的增量。

## 评审入口

1. 先读 mission.md，确认场景边界与 MVR 成功判据。
2. 再读 techstack.md，确认 Agent 边界、测试策略与待决策项。
3. 最后读 roadmap.md 与 phase1/README.md，确认第一刀切在哪里。
