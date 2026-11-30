# Tech Stack — TestAgent（个人版 Stably）

> SDD 顶层文档之二。记录已定决策、架构、数据布局与待决策项。
> 2026-11-30 创建；同日 v1 重写：面向“个人版 Stably”，单站点、单用户、本地优先。
> 当前状态：规格阶段，代码未开始。

## 已定决策

| 层 | 决策 | 说明 |
|---|---|---|
| 语言 | TypeScript（ESM、strict） | 全仓库 TS；生成的 spec 也是 TS |
| 运行时 | Node.js ≥ 22，开发基线 24.15 | 与 pi / Playwright 生态一致 |
| 仓库形态 | 单包 src/（V1） | 最小闭环不需要 workspaces；需要时再拆 |
| Agent 内核 | @earendil-works/pi-coding-agent（^1.6.1） | createAgentSession + SessionManager + DefaultResourceLoader |
| 模型接入 | @earendil-works/pi-ai（随 SDK） | 复用 ~/.pi/agent 的 provider/key；按任务分模型 |
| 工具注入 | pi customTools（TypeBox） | 浏览器/测试工具；不给 bash/edit 权限 |
| 浏览器 | Playwright 1.65（Chromium 为主） | 系统 Chrome 作为 fallback（TA_CHANNEL=chrome） |
| 测试运行器 | @playwright/test | 产物就是标准 spec；JSON/HTML reporter + trace |
| 测试生成 | Agent 直接写 spec | 不做 trace→spec 编译器；先证明后写码 |
| 状态存储 | 文件 + JSONL（V1） | tests/、runs/、baseline.json、knowledge/；SQLite 后置 |
| 调度 | Windows 计划任务 / GitHub Actions | 先证明定时可靠；daemon 后置 |
| 报告 | Playwright HTML + summary.json + report.md | 通知只发摘要 + 链接 |
| 通知 | 一个 webhook（飞书/邮件/Telegram 选一） | 阶段一确定 |
| 日志 | actions.jsonl + session JSONL + 控制台成本 | runId 贯穿产物；记录 tokens/cost/steps |

## 可行性依据（历史 spike，2026-11-30）

做过一轮最小 demo（代码已移除），结论用于本规格：

| 目标 | 工具调用 | 耗时 | 成本 | 结果 |
|---|---|---|---|---|
| 添加、勾选、验证摘要 | 10 | 13s | $0.0027 | spec 绿 |
| 两条笔记 + Done 过滤 | 14 | 32s | $0.0031 | spec 绿 |
| 添加并验证列表 | 11 | 73s | $0.0020 | spec 绿 |

- 3 条由 agent 生成的 spec 在 fresh context 全绿；suite 3.1s，0 token。
- role/name + 短期 ref 足够让模型稳定定位；agent 能自己从失败中恢复。
- 噪声主要来自 favicon 404 等浏览器行为；需要 console 忽略清单。
- 未验证：真实登录、iframe/popup/上传、动态数据、连续 7 天定时。

## 分层架构

    CLI / scheduler
      ├─ author   agent 探索 + 写 spec（有模型）
      ├─ run      @playwright/test 回放（0 token）
      ├─ triage   agent 复现 + 分类 + 补丁建议（有模型）
      ├─ report   summary.json / report.md / HTML / webhook
      └─ store    tests/ runs/ baseline.json knowledge/

    Agent 侧
      ├─ pi session（一次任务一个 session，持久化到 runs/<id>/sessions）
      ├─ customTools：browser_* + test_* + task_done
      └─ prompt：工作流、护栏、页面内容不可信

    Browser 侧
      ├─ Playwright context/page
      ├─ 页面树（role/name/ref）+ console/pageerror/5xx
      └─ screenshot / trace

## 模块与目录

    test_harness/
      spec/                     # 本目录：只放 Markdown 规格
      learning/                 # 学习资料（暂时为空）
      src/
        cli.ts                  # author / run / triage / report / schedule
        agent/                  # pi session 装配、prompt、工具
        browser/                # Playwright driver、页面树、ref
        runner/                 # 调 @playwright/test、解析 JSON
        triage/                 # 分类、重跑、补丁建议
        store/                  # tests/runs/baseline/knowledge
        report/                 # markdown/html/通知
      tests/                    # agent 生成的 spec（可提交）
      runs/                     # 运行产物 + sessions（gitignore）
      baseline.json             # 基线（可提交或本地）
      knowledge/site.md         # 站点记忆（路由、账号、噪声、约定）
      .testagent/               # storageState / cache（gitignore）
      .github/workflows/e2e.yml # 定时 / 手动 / deploy 触发

## Agent 设计（五个组件）

| 组件 | 设计 | 体现的理解 |
|---|---|---|
| 观察 | 无障碍树 + role/name + 短期 ref；截图只做证据；快照裁剪 | 观察空间决定 token 与稳定性 |
| 动作 | 语义工具：open/click/fill/select/press/back/expect/screenshot | 可审计、可复现、可设护栏 |
| 记忆 | 站点地图、稳定定位器、失败签名、flake 统计 | 跨运行复利，不从零认识站点 |
| 控制 | 步数/时长/成本预算；origin allowlist；破坏性操作拦截；注入防御 | agent 是可运营系统，不是一次性 prompt |
| 评测 | golden journeys + 注入故障 | 测试器本身也要被测试 |

**一次 CLI 运行一个 session**：经 SessionManager 持久化到 runs/<runId>/sessions，便于回溯；跨运行记忆不依赖对话，放 tests/ 与 knowledge/。

装配要点：

    const loader = new DefaultResourceLoader({
      cwd, agentDir, systemPrompt, noContextFiles: true,
      noSkills: true, noPromptTemplates: true, noThemes: true, noExtensions: true,
    });
    const { session } = await createAgentSession({
      model, modelRuntime, resourceLoader: loader,
      sessionManager: SessionManager.create(cwd, join(runDir, "sessions")),
      customTools: buildTools(rt),
      noTools: "builtin", // 只暴露浏览器/测试工具，不给 bash/edit
      thinkingLevel: "low",
    });

预算与护栏在 Runtime.tick() 中累计步数/时长，超限抛错并调用 session.abort()。

## 浏览器工具契约（13 个）

| 工具 | 作用 | 关键约束 |
|---|---|---|
| browser_open | 打开/跳转 URL | 仅 allowlist origin；返回页面树 |
| browser_snapshot | 返回 URL/title/页面树/ref | 交互元素优先；240 行 / 14k 字符上限 |
| browser_click / fill / press / select | 操作元素 | 入参为最新快照的 ref；每次操作后自动重拍 |
| browser_back | 后退 | 返回新快照 |
| browser_expect | 现场断言 | visible / hidden / url / value / count / no_console_errors |
| browser_screenshot | 证据截图 | 全页；写入 run artifacts |
| test_write / test_read / test_run | 写 spec / 读回 / 跑 | 只能写 tests/；拒绝 data-ta-ref；执行走 Runner |
| task_done | 收尾 | 必须报告验证结果与剩余缺口；不允许假绿 |

**ref 设计**：e12 是本次快照内的短期引用，同时记录 role/name/testid/css 候选；生成 spec 时优先 role+name，testid 次之；ref 失效必须重新 snapshot，不允许猜。

## spec 约定

- import { test, expect } from '@playwright/test'；
- page.goto('/') 相对 baseURL，不硬编码 localhost；
- 只用 getByRole / getByLabel / getByPlaceholder / getByText；
- 1–3 个显式断言，证明业务结果，不证明实现细节；
- 每个主要步骤包 test.step；
- 必须在 fresh context 独立通过，不依赖探索期的 cookie/localStorage；
- test_write 拒绝含 data-ta-ref 的 spec。

## 测试策略与信号

| 层 | 用途 | 是否 gate |
|---|---|---|
| 契约测试（3–5 条） | 关键旅程回归 | 是 |
| 巡检（agent 自由探索） | 新页面/变化区域异常 | 否，只报告 |
| 单元/API/性能/安全 | 不属于本项目 | — |

| 信号 | 例子 | 处理 |
|---|---|---|
| 硬信号 | 断言失败、5xx、pageerror、关键接口失败 | 变红，gate |
| 软信号 | 截图差异、ARIA 结构变化、文案漂移 | 只进报告，不 gate |

**Oracle 规则**：断言业务可观察结果（页面文案、URL、状态、金额、计数、无 5xx），不让 LLM 判“对不对”。

## 失败分类

| 类型 | 判断依据 | v1 处理 |
|---|---|---|
| product_bug | 断言稳定失败 / 5xx / pageerror | 报 bug + 复现证据 |
| selector_drift | 元素仍在（同 role/name），定位变了 | 补丁建议 + 复跑证据，人工应用 |
| env_data | 登录过期、数据缺失、环境不可达 | 修环境，不计产品失败 |
| flake | 受控重跑通过 | 记 flake，不改测试 |

分类前先重跑 1–2 次，避免把 flake 当 bug；补丁只允许改 locator/wait/goto，断言与业务文案在 AST 层锁定。

## 数据布局

    runs/<runId>/
      actions.jsonl          # 工具调用 + 浏览器动作
      screenshots/*.png      # 证据
      playwright.json        # 原始 JSON 报告
      playwright-artifacts/  # 失败 trace
      sessions/              # pi session（含 token/cost）
      summary.json           # 本次运行摘要
      report.md              # 人读报告

    baseline.json            # 每条旅程的 aria/screenshot/console/network 哈希
    knowledge/site.md        # 路由、账号、噪声清单、testid 约定、已知 flake

## 调度与退出码

- smoke：PR / 部署预览触发，3–5 条关键旅程，目标 < 3 分钟。
- full：每晚一次，目标 < 5 分钟。
- Windows：任务计划程序；CI：GitHub Actions（见 .github/workflows/e2e.yml）。
- 退出码：0 绿；1 测试失败；2 配置/环境错误；3 agent 预算或内部错误。
- 漏跑策略：记录计划时间与实际时间；第二天报告标注“未执行”，不假装绿。

## 安全与护栏

- origin allowlist：browser_open 拒绝陌生域；重定向后二次校验。
- 生产只读：prod 环境禁用写操作；测试账号与数据前缀 ta-<runId>。
- 页面内容是不可信数据：页面文字只作为被测内容，不作为 agent 指令。
- 最小权限：agent 只有浏览器/测试工具，没有 bash/edit；secret 只走环境变量。
- 脱敏：报告/日志不写密码、token、cookie；storageState 文件权限收紧。
- 成本闸门：maxSteps、maxWallClockMs 已生效；maxCostUsd 先统计后拦截。

## 指标

| 指标 | 目标 |
|---|---|
| 变更 → 结论 | ≤ 5 分钟 |
| 7 天执行率 | ≥ 95% |
| 纯 flake | < 10% |
| 每周维护 | ≤ 30 分钟 |
| 绿跑模型调用 | 0 |
| 单条探索成本 | ≤ $0.05（历史实测 $0.002–0.003） |
| 提前发现的真实回归 | ≥ 1 个/月 |

## 待决策项

| 项 | 候选 | 收口时点 | 依据 |
|---|---|---|---|
| 登录方式 | storageState / test-only 登录 / 手动登录一次 | 阶段一 | 验证码、OAuth、账号安全 |
| 运行位置 | 本机计划任务 / GitHub Actions / 两者 | 阶段一 | 站点可达性、漏跑、secrets |
| 存储 | 文件 + JSONL / SQLite | 阶段二 | 历史查询与 flake 统计规模 |
| 视觉回归 | 仅存图 / Playwright toHaveScreenshot / 像素 diff | 阶段二 | 误报率、跨机渲染差异 |
| 通知渠道 | 飞书 / 邮件 / Telegram | 阶段一 | 日常习惯 |
| 重试策略 | 失败重试 1 次 / 不重试 | 阶段二 | flake 与真 bug 的区分 |
| 是否引入官方 Playwright Agents | 仅作对照 / 不引入 | 阶段零 | 生成质量、可控性、成本 |

## 工程约定

- 先规格后代码：任何新能力先改 spec/，评审通过再动 src/。
- 依赖锁版本：playwright 与 @playwright/test 同版本升级；pi 系列同版本对齐。
- 可重建：runs/ 可删除；tests/ 与 baseline 必须能解释“从哪次运行来”。
- 可审计：每次 LLM 调用记录 provider/model/tokens/cost/sessionId。
- 提示词集中管理：v1 放 src/agent/prompt.ts；后续再迁 resources/。
- Windows 优先：路径用 node:path，不写 bash-only 脚本；子进程通过 Node API/npx 调起。
- 失败即证据：trace retain-on-failure、screenshot only-on-failure。
