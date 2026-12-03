# Stage 3 · 实现计划

按[需求](requirement.md)及 [TDD 流程](../README.md#tdd-与完成前验证)推进。以下入口在 Stage 3 开工后创建。

| 顺序 | 输入 | 期望输出 | 测试文件 |
|---|---|---|---|
| 1 · 组合恢复入口 `src/harness/resume.ts` | 已有 manifest、事件、检查点，当前版本、角色和目标邮箱 | 版本漂移列出差异并要求新 run；版本一致从事件定位待查证邀请；缺失／损坏记录时返回未完成或进入只读查证，无重发路径 | `tests/resume.test.ts` |
| 2 · 双角色演示 | 示例站点 UI 登录；管理员邀请 POST 后、结束事件前注入中断；真实 SDK 加确定性提供商；普通成员独立上下文 | 管理员读回「待接受」，普通成员断言无邀请入口；同一 run 能追溯两角证据和原未配对调用；`invitePosts() === 1`。未确认变体保持未完成且 POST 数不因恢复增加 | `tests/phase2-acceptance.test.ts` |
| 3 · 真实模型复跑 | 同一场景、Stage 2 SDK 绑定、`deepseek-flash` 与 owner 指定的凭据环境变量名 | 模型参与两个角色验证与恢复查证，产物可复核且没有第二次邀请 | `tests/phase2-acceptance.test.ts` 验确定性同路径，另手动 `npm run demo:model`，结果写入[验收](validation.md#真实模型验收) |

复用 `compareManifest`、`readEvents`、`readCheckpoint` 和 `pairCallEvents`。以站点 POST 计数与读到的业务状态核对恢复效果。向 Phase 3 交付从人工用例到角色结果、证据和未覆盖项的读取路径。
