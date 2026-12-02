# Stage 1 · 验收与交接

按[需求](requirement.md)与[实现计划](plan.md)，用内存工具和真实 run 目录验证标识、manifest、事件落盘与检查点。

## 验收清单

- [ ] `runId` / `sessionId` / `caseId` 由同一入口生成，注入时钟与随机源后可复现。
- [ ] 一次 run 从建 run 到执行到落盘可追溯：`events.jsonl` 每行都带 runId、sessionId、caseId（有则）与 `callId`。
- [ ] run manifest 记录 PR 标识、base/head SHA、mergeBase、知识版本与配置摘要，可读回并校验。
- [ ] manifest 与本次输入的 SHA、知识版本或配置摘要不一致时返回明确结果，不静默复用。
- [ ] 中断后能从磁盘读出最后检查点：最后 `callId`、已完成用例、未确认写调用。
- [ ] 末行被截断的 `events.jsonl` 不会让读取失败，未配对 `callId` 出现在结果中。
- [ ] `npm run typecheck` 与 `npm run test:coverage` 通过，覆盖率门槛未下移。

## 实测与评审

待实现后记录完整运行命令、固定输入（时钟、随机源、样例 SHA）、各项实测结果、首次红灯与转绿原始输出、`All files` 行与 Coverage summary 四项、遗留问题。

## 人工评审记录

| 评审人 | 日期 | 结论 | 意见 |
|---|---|---|---|
|  |  |  |  |

## 交接产出

验收后填写：run 目录布局与文件职责、manifest 字段与校验入口、事件与检查点读取方式、只读样例与复核命令、遗留问题，供 [Stage 2](../stage2-20261202/requirement.md) 与 [Stage 3](../stage3-20261202/requirement.md) 使用。
