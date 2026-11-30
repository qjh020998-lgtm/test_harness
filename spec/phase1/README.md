# Phase 1 — MVR-1 可用闭环

> 对应 spec/roadmap.md 阶段零 + 阶段一。
> 本目录是执行层：phase 拆分 stage，stage 是最小开发单元。
> 状态：planning；未开工。

## Stage 拆分（初始规划）

| stage | 内容 | 对应 roadmap | 状态 |
|---|---|---|---|
| stage1-20261130 | 垂直切片：1 条旅程、author/run/report、证据产物 | 阶段零 | planning |
| stage2-20261130 | 3 条旅程 + 登录 storageState + 定时 + 通知 | 阶段一 | 未排期 |
| stage3-20261201 | 历史 + 失败标签 + flake 初版 | 阶段一 / 二 | 未排期 |
| stage4-20261202 | 硬信号基线 + 分类 + 周报 | 阶段二 | 未排期 |

> 拆分原则：一个 stage ≈ 1–2 天；每个 stage 结束必须留下可运行、可验证的增量；上游未定的决策不得在下游擅自定案。

## 状态板

| stage | 状态 | 验收日期 | 交接产出 | 备注 |
|---|---|---|---|---|
| stage1-20261130 | planning | — | — | 等待规格评审通过 |
| stage2-20261130 | 未排期 | — | — | — |
| stage3-20261201 | 未排期 | — | — | — |
| stage4-20261202 | 未排期 | — | — | — |

## 衔接规则

1. **开工前**：requirement.md 写明“上游交接”——引用上一个 done stage 的 validation.md 交接产出。
2. **开发中**：只改 plan.md 列出的文件；范围外问题记入 validation.md 遗留问题。
3. **验收时**：人工评审意见逐条记录在 validation.md；决策回写 requirement.md。
4. **收尾时**：更新本文件状态板；在 validation.md 写交接产出；遗留问题进入下一个 stage 的 requirement.md。

## 阶段一门禁（MVR-1）

- 连续 7 天无人值守，执行率 ≥ 95%；
- 3–5 条契约旅程，fresh context 全绿；
- 绿跑 0 模型调用，全量 ≤ 5 分钟；
- 每周维护 ≤ 30 分钟；
- 注入 1 个按钮失效，24 小时内被发现。
