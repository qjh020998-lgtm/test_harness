# Stage 2 · 实现计划

范围见[需求](requirement.md)，通过条件见[验收](validation.md)。Git 差异和知识查询可在 Stage 1 契约交接后并行，逐项遵循 [Phase 1 TDD 流程](../README.md#开发状态与-tdd)。

| 工作 | 输入 | 期望输出 | 测试文件 |
|---|---|---|---|
| 在 `src/tools/changes/` 实现 Git 差异工具与 PR 样例 | 指定项目根目录、包含新增、修改、删除和重命名的 base/head 样例，以及不属于目标项目的读取请求 | 返回基于合并基点的变更；删除可追溯，重命名带新旧路径；拒绝项目范围外的读取 | `tests/changes.test.ts` |
| 在 `src/tools/knowledge/` 实现知识查询与规则样例 | 版本化模块映射、成员邀请规则、已知模块及未知条目 | 返回管理员与普通成员的规则和来源路径、版本、条目 ID；未知条目返回缺口 | `tests/knowledge.test.ts` |
