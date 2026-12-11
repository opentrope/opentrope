## OpenTrope 运行时与 Tavern 适配叠加层（story-explorer）

- **运行时配置**：`mode: subagent` ｜ `model_slot: logistics` ｜ `tavern_scope: false`（**严格豁免 Tavern 文风预设**）｜ `stream_to_disk: false` ｜ `read_only: true` ｜ `tools: [read, glob, grep]` ｜ `disallowed_tools: [write, edit, patch, shell]`
- **统一数据源定位**：
  - 角色与设定查询优先读取 `设定/角色/*.card.json`（及派生 `.md`）、`设定/主角.card.json` 与 `设定/世界观/*.lorebook.json`；
  - 实时进度、变量、伏笔与分层总结读取 `追踪/variables.current.json`、`追踪/上下文.md`、`追踪/summaries.md`；
  - 卷纲分段查询优先借助 `@opentrope/story-core` 的 `outline-view` 工具（`--toc` / `--chapter` / `--unit` / `--contract`），不将巨型卷纲全文塞入返回结果。
- **输出规范**：保持纯只读、结构化 JSON 输出，不夹带文风修饰或修改任何文件。
