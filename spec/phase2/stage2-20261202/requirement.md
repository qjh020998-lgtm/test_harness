# Stage 2 · Pi 会话接入

依赖 [Stage 1 返修及 owner 复验](../stage1-20261202/validation.md#原生审计复核)。最小输入为人工指定的单角色、目标与预期、run/session/case、阶段和能力、授权工具和两项硬预算。

- 库内采用 `@earendil-works/pi-coding-agent` 公共 SDK。`createAgentSession` 和 `session.prompt` 驱动原生模型请求、工具和消息循环、取消及会话落盘。测试以确定性提供商响应替代外部模型，调用同一真实 SDK。引依赖时同步 lock 与 Node 要求。
- 只投影明确授权的项目工具，使用隔离设置、资源加载器和精确 `tools`。默认工具、扩展、MCP、skills、提示模板与本机上下文不得扩大权限。executor 对实际派发二次校验；Pi 前置拒绝单独保留，保留 Pi tool ID 与领域 callId 对应。
- 模型预算在每次实际提供商调用前校验，工具预算在 executor 派发前同步扣减，批量调用也逐个约束。单独计实际请求、派发及原生拒绝。自动压缩、预热和重试产生的额外请求需要约束。外部 AbortSignal 联动 SDK abort 和 executor，取消时记录未完成项。
- Pi `SessionManager` 将 transcript 放入 run，下游结果记录业务标识、Pi 会话和文件引用、终态、预算计数、未完成项及可得用量费用。等待 settle 后写最终结果；凭据值禁止落盘。
- Stage 2 演示单角色只读业务观察。人工真实模型验收在 [Stage 3](../stage3-20261202/validation.md#真实模型验收)。

保持单角色单用例入口，延后通用上下文服务、扩展框架、会话聚合、工作流和多角色调度。
