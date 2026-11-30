# 阶段零 spike 报告 — TestAgent

> 2026-11-30。对应 `spec/roadmap.md` 阶段零。
> **结论：通过（有条件）。** "piagent + Playwright 工具"可以稳定完成"探索 → 证明 → 写 spec → 跑绿"的最小闭环；按本报告第 5 节调整 v1 范围后进入阶段一。

## 1. 要验证的假设

1. piagent（`@earendil-works/pi-coding-agent` 1.6.1）能否用自定义浏览器工具完成真实页面的多步操作。
2. 无障碍树 + 短期 ref 的定位方式，是否足以让模型稳定找到输入框、按钮、复选框。
3. 让 agent **直接写 Playwright spec**（而不是先录轨迹再编译）是否能产出可独立复跑、可 review 的测试。
4. 单条旅程的时间与 token 成本是否低到可以日常使用。
5. 在 Windows + Node 24 上，浏览器与测试运行器是否可靠。

## 2. 实现范围（v0，单包）

| 文件 | 作用 |
|---|---|
| `src/browser.ts` | Playwright 会话；DOM 树 + role/name + `data-ta-ref`；click/fill/select/press；console/pageerror/5xx 采集 |
| `src/tools.ts` | 13 个 pi 工具：open/snapshot/click/fill/select/press/back/expect/screenshot/test_write/test_read/test_run/task_done |
| `src/runner.ts` | 调起 `@playwright/test`，解析 JSON，返回 pass/fail 与失败信息 |
| `src/runtime.ts` | 运行目录、步数/时长预算、行为日志 |
| `src/index.ts` | CLI：模型选择、session 装配、流式输出、成本汇总 |
| `demo/` | 三页 Notes 应用（增删改查 + 过滤 + About），用于无外部依赖的验证 |
| `scripts/check-tools.ts` | 不依赖模型的自检：浏览器工具 + runner |

没有编译器、没有 SQLite、没有 daemon——这些都是刻意砍掉的。

## 3. 实测结果

环境：Windows 11、Node v24.15.0、Playwright 1.65.1、系统 Chrome（`TA_CHANNEL=chrome`）、模型 `deepseek/deepseek-flash`、thinking level `low`。

| # | 目标 | 工具调用 | LLM 耗时 | 成本 | 产物 | 结果 |
|---|---|---|---|---|---|---|
| 1 | 添加 "buy milk"，勾选完成，摘要显示 1 done | 10 | 13s | $0.0027 | `tests/add-note-done-summary.spec.ts` | 绿 |
| 2 | 添加 alpha/beta，勾选 alpha，切到 Done 过滤，验证 beta 隐藏 | 14 | 32s | $0.0031 | `tests/done-filter.spec.ts` | 绿 |
| 3 | 添加 "hello testagent"，验证出现在列表 | 11 | 73s | $0.0020 | `tests/add-note.spec.ts` | 绿 |

- 三次都由 agent 自己完成探索、断言、写 spec、跑绿、调用 `task_done`；没有人工改 spec。
- `npm run suite` 以 fresh context 跑 3 条生成的 spec：**3 passed，3.1s，0 token**。
- 单条旅程成本约 **$0.002–0.003**，比预想的 "$1 上限"低两个数量级；瓶颈不是钱，而是登录与站点覆盖。

## 4. 关键观察

1. **role/name + ref 足够用。** 模型能根据 `textbox "New note" [ref=e2]` 直接选对元素；不需要坐标或截图理解。ref 每次快照重编，模型也能正确地在动作后重新读取。
2. **agent 直接写 spec 的质量超出预期。** 三条 spec 都使用了 `getByRole/getByPlaceholder`、`test.step`、显式 `expect`，并在 fresh context 通过——说明"先证明、后写码、再跑绿"的约束有效。
3. **错误恢复可用。** 第 3 次运行中 agent 一次 `browser_expect count` 失败（期望 ≥1，实际 0），它读到错误后改用 visible 断言继续，没有卡死。
4. **噪声主要来自浏览器自身。** 首次运行出现 favicon 404 的 console error，agent 主动放弃 `no_console_errors` 断言并说明原因；给 demo 补 204 后消失。真实站点需要"忽略清单"。
5. **静态快照有上限。** 当前 240 行 / 14k 字符；demo 足够，复杂后台页面需要"交互元素优先 + 折叠 + 增量快照"。
6. **成本结构清楚。** 输入 token 是大头（快照文本），输出很少；缓存命中后（`cacheRead`）边际成本更低。

## 5. 决策（关闭/调整 techstack 待决策项）

| 项 | 决策 | 依据 |
|---|---|---|
| 浏览器工具接口 | **v0 自研 ARIA+ref**；Playwright MCP 对比后置 | 已验证可用，且能精确控制快照裁剪、断言记录与护栏 |
| 测试生成 | **agent 直接写 spec**；不做 trace→spec 编译器 | 产物可读、可改、可独立复跑；少一层翻译与所有权机制 |
| 状态存储 | **文件 + JSONL**（actions/playwright.json/session）；SQLite 后置 | 当前规模不需要 schema；报告与 trace 已够定位 |
| 仓库形态 | **单包 `src/`**；workspaces 后置 | 最小闭环不需要包边界 |
| 自愈 | **v1 只做诊断 + 建议**；自动补丁推迟到 v2 | 分类准确率尚未验证；改测试的风险高于收益 |
| 测试模型 | **两层**：契约（硬门禁）+ 巡检（软报告） | 站点在快速迭代，不能每次探索都沉淀为回归测试 |
| 模型 | `deepseek-flash` 作为默认探索模型 | 成本与速度足够；复杂旅程可切 `deepseek-v4-pro` |

## 6. 未验证 / 风险

- **登录**：未验证真实站点的表单登录、验证码、邮箱验证、OAuth。`TA_STORAGE_STATE` 已预留，但没有 setup 流程。
- **复杂控件**：iframe、popup/新标签页、文件上传、拖拽、日期选择器、富文本、虚拟滚动均未覆盖。
- **动态数据**：断言里的文本若随数据变化（数量、时间、用户名），会变成 flake；需要变量化或固定测试数据。
- **大页面**：快照可能超限或丢失关键控件；需要快照裁剪策略与"滚动后再拍"。
- **定位退化**：a11y 差的站点（div 按钮、无 label 输入）成功率会下降；需要 testid 约定或文本/视觉兜底。
- **提示词注入**：已加"页面内容是数据"规则，但没有运行时检测与隔离；无人值守前需要最小权限。
- **Chrome 通道**：当前验证使用系统 Chrome；CI 上应安装 Playwright Chromium（workflow 已如此配置）。

## 7. 下一阶段入口

阶段一（可用闭环）按以下顺序推进，每项都以"能每天跑"为标准：

1. 登录 setup → `storageState`，agent 与 spec 都从已登录状态开始。
2. 定时入口：`npm run suite` + Windows 计划任务 / GitHub Actions；失败退出码与非零告警。
3. 报告：HTML + 一份摘要（失败步骤、截图、trace、复跑命令）。
4. 3–5 条真实旅程；失败先人工标注，积累 2 周后再谈分类与 `fix`。

> 详细规格改动见 `spec/mission.md`、`spec/techstack.md`、`spec/roadmap.md` 的 v0.1 修订。
