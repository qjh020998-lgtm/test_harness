# Stage 1 · 实现计划

工作范围见[需求](requirement.md)，通过条件见[验收](validation.md)。按 [Phase 1 TDD 流程](../README.md#开发状态与-tdd)逐项实现。

| 顺序 | 工作 | 输入 | 期望输出 | 测试文件 |
|---|---|---|---|---|
| 1 | 定义 domain 类型、工具协议与注册表 | 带版本、schema 和权限声明的只读工具，随后提交同名注册项 | 可按名称查到已注册工具；重复注册返回结构化错误，原注册项仍可用 | `tests/tool-registry.test.ts` |
| 2 | 实现统一执行入口与内存测试适配器 | 只读样例工具，有效参数、错误参数、阶段权限不足或取消信号 | 有效调用返回符合契约的结果；错误参数、权限不足和取消分别得到明确结果 | `tests/tool-executor.test.ts` |
| 3 | 记录调用事件 | 带 run、session、case 标识的成功调用和取消调用 | 每次调用的开始与结束事件按 `callId` 配对，保留上下文标识 | `tests/tool-executor.test.ts` |

验收后在[交接产出](validation.md#交接产出)记录实际接口、运行方式和遗留问题，供 Stage 2 和 Stage 3 接入。
