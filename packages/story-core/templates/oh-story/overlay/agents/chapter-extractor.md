## OpenTrope 运行时与 Tavern 适配叠加层（chapter-extractor）

- **运行时配置**：`mode: subagent` ｜ `model_slot: logistics` ｜ `tavern_scope: false`（**严格豁免 Tavern 文风预设**）｜ `stream_to_disk: false` ｜ `tools: [read, glob, grep, write, edit]` ｜ `disallowed_tools: [shell]`
- **双层产卡供料职责**：
  - 在完成原版连续章节块事实/因果/节奏/角色/设定提取的同时，同步结构化区分两层信息并调用原生工具 `story_export_analysis_cards` 自动校验并导出至 `拆文库/{书名}/tavern/`：
    1. **原书可玩层素材**：具名角色特征、经典对白示例、开场语、专有名词关键词触发项（生成可玩 CCv3 角色卡与 Lorebook）；
    2. **脱敏原型层素材（`extensions.opentrope.archetype`）**：抽象角色槽位、动机链、冲突钩子、爽点机制与关系张力模板（严格剥离专有名词，供原创开书安全挂载）。
- **只写批次缓存**：保持仅写入指定 `_analysis_cache/` 批次文件，不改动原文。
