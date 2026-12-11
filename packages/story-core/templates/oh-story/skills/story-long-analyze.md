---
name: story-long-analyze
mode: plan
tavern_scope: false
attribution: Adapted from oh-story-claudecode (MIT) for OpenTrope
---

# story-long-analyze — 长篇拆文与双层 Tavern 产卡

由 `chapter-extractor` 按连续章节块提取因果链、情节点、三维节奏、人物与世界设定，并由 `AnalyzeTavernExporter` 自动在 `拆文库/{书名}/tavern/` 产出双层资产：

1. **原书可玩层**：原书具名 CCv3 角色卡、世界群像总控卡、原书关键词 Lorebook 与文风 Preset（可直接切入 `tavern` 模式游玩同人或导出至 SillyTavern）。
2. **脱敏原型层（`extensions.opentrope.archetype`）**：自动抹除全部版权专有名词与人名，仅保留角色槽位、动机链、冲突钩子、爽点机制与关系张力，供 `story-long-write` 原创借骨换皮时安全挂载。
