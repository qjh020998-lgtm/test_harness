# AGENTS.md · 工程规则（可执行版）

本项目是 TypeScript ESM 单包（Node ≥ 22，`type: module`，strict）。以下规则优先于个人习惯，违反任意一条即视为「未完成」。

## 1. TDD 铁律

- 固定顺序：**写测试 → 运行并看到它失败 → 写最小实现 → 运行看到通过 → 再重构**。
- 「看到它失败」指失败原因符合预期：断言不成立、导出缺失、行为未实现，而不是测试文件本身写错。
- 先写实现、后补测试的改动一律删除重来；不得先跑通再补「红灯录像」。
- 测试放 `tests/`，命名 `tests/<被测模块>.test.ts`；被测代码放 `src/domain/`、`src/tools/`、`src/harness/`。
- 交付时必须附：首次失败的关键输出（含失败的测试名与断言/解析错误行）+ 转绿后的输出。
- 规则细节读 `.agents/skills/test-driven-development/SKILL.md`；声称完成前按 `.agents/skills/verification-before-completion/SKILL.md` 复验。

## 2. 覆盖率门槛

- 计入范围：`src/domain/**`、`src/tools/**`、`src/harness/**`；`src/cli/**`、`**/*.d.ts` 不计入。
- 硬阈值（写在 `vitest.config.ts`，不得下移）：行 ≥ 90%、函数 ≥ 90%、语句 ≥ 90%、分支 ≥ 85%。
- `npm run test:coverage` **退出码非 0 = 未完成**，不得进入 `reviewing`，不得请求合并。
- 提交前必须两条都通过：

  ```sh
  npm run typecheck && npm run test:coverage
  ```

- 达标手段只能是补测试或删死代码；不得调低阈值、放宽 `exclude`/`include`、删受管源码。

## 3. 验收证据格式

- 只接受**原始终端输出**，用代码块贴出，不许改写、省略关键数字：
  - `npm test` 的 `Test Files` / `Tests` 摘要行；
  - `npm run test:coverage` 的覆盖率表（`All files` 行）与 `Coverage summary` 四项。
- 禁止只写「已通过 / 已自测 / 应该没问题」。没有输出就没有完成。
- 涉及错误路径或取消的改动，额外贴对应测试名与断言输出（例如 `INVALID_PARAMS`、`TOOL_ALREADY_REGISTERED`）。

## 4. plan 约束（规划侧遵守）

- `spec/phase1/stageN-*/plan.md` 的每条实现步骤必须给出三件套：**输入 → 期望输出 → 测试文件（具体路径）**。
- 缺测试入口（没有测试文件路径，或该文件无法运行）的条目不进入 `developing`，先补规格再排期。
- 实现只能跟随规格：需求变化先由 owner 改 `spec/`，实现侧不得反向改规格来自证通过。

## 5. 红线

- 不许为了让测试通过而修改测试断言；怀疑断言错时先举证，再单独说明。
- 不许留 `skip` / `only` / `todo`（`it`、`test`、`describe` 均含），不许空断言或只为覆盖率的假测试。
- 不许降低阈值、扩大 `exclude`、注释掉受管代码来「达标」。
- `spec/` **只读**，一个字都不改；`node_modules/`、`coverage/` 不入库。
- 不 push、不合并 `main`；提交信息用 `chore:` / `feat:` / `fix:` / `docs:` 前缀。

## 6. 常用命令

| 目的 | 命令 |
|---|---|
| 单次测试 | `npm test` |
| 监听模式 | `npm run test:watch` |
| 覆盖率门槛 | `npm run test:coverage` |
| 类型检查 | `npm run typecheck` |
