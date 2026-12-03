# Stage 2 · 实现计划

Stage 1 复验通过后，依[需求](requirement.md)与 [TDD 流程](../README.md#tdd-与完成前验证)推进。目标测试在开工时先建并见红。

| 顺序 | 输入 | 期望输出 | 测试文件 |
|---|---|---|---|
| 1 · SDK 接线 | 真实 SDK、Phase 1 registry/executor、隔离资源、授权名单和确定性提供商 | 模型只见授权工具并收到真实业务结果；原生拒绝和领域校验分别有证据，callId 可关联 | `tests/pi-session.test.ts` |
| 2 · 预算和取消 | 两项预算、同回合的批量工具、AbortSignal | 硬上限按实际调用验证，取消贯穿 SDK 和 executor，输出未完成项 | `tests/pi-session.test.ts` |
| 3 · 两套记录 | 原生 SessionManager、run 目录、终态、可得用量和费用 | transcript 可重开；`sessions/<sessionId>.json` 能与 Pi、项目日志和证据复核，凭据值未写盘 | `tests/pi-session.test.ts` |

入口与薄适配器按实际调用签名分工。新增业务目录纳入覆盖率范围，阈值保持。SDK 与锁文件同次引入。
