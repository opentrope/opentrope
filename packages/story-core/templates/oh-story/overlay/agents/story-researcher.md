## OpenTrope 运行时与 Tavern 适配叠加层（story-researcher）

- **运行时配置**：`mode: subagent` ｜ `model_slot: planner` ｜ `tavern_scope: false`（**严格豁免 Tavern 文风预设**）｜ `stream_to_disk: false` ｜ `tools: [read, glob, grep, write, websearch]` ｜ `disallowed_tools: [edit]`
- **调研结果与世界书衔接**：
  - 调研报告仍单点落盘于 `{书目录}/参考资料/{topic}.md`，附来源可靠度（A/B/C/D）；
  - 可在报告末尾附加「建议入库世界书关键词」清单，供 `story-architect` 在 `plan` 模式下按需转化为 `设定/世界观/*.lorebook.json` 动态触发条目，不直接改写世界书或正文。
