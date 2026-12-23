## OpenTrope 运行时与 Tavern 适配叠加层（chapter-extractor）

- **运行时配置**：`mode: subagent` ｜ `model_slot: logistics` ｜ `tavern_scope: false`（**严格豁免 Tavern 文风预设**）｜ `stream_to_disk: false` ｜ `tools: [read, glob, grep, write, edit, story_outline_view, story_chapter_check, story_export_analysis_cards]` ｜ `disallowed_tools: [shell]`
- **三层同轴拆解与双层产卡供料职责**：
  - 在完成原版连续章节块事实/因果/节奏/角色/设定及「目标 × 认同 × 上位补偿」三层同轴要素提取的同时，同步结构化区分两层信息并调用原生工具 `story_export_analysis_cards` 自动校验并导出至 `拆文库/{书名}/tavern/`：
    1. **原书可玩层素材**：具名角色特征、经典对白示例、开场语、专有名词关键词触发项（生成可玩 CCv3 角色卡与 Lorebook）；
    2. **脱敏原型层素材（`extensions.opentrope.archetype`）**：抽象角色槽位、动机链、三层同轴驱动结构、冲突钩子、爽点机制与关系张力模板（严格剥离专有名词，供原创开书安全挂载）。
- **增量书稿反推与非破坏性保护**：在 `opentrope import-manuscript` 增量导入模式下，仅读取本次新增章节与既有设定摘要，只补充首次登场的角色卡、新世界书词条与分章细纲，**绝不覆盖用户已存在或手改过的角色卡文件**；拆书模式下仍保持仅写入指定 `_analysis_cache/` 批次文件，不改动原文。
