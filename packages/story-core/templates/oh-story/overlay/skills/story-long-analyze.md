## OpenTrope 运行时与 Tavern 适配叠加层（story-long-analyze）

- **三层同轴拆解 + 双层拆文产卡（原生工具 `story_export_analysis_cards`）**：
  - 在完整保留上游黄金三章量化体检、连续章节块提取、**「目标 × 认同 × 上位补偿」三层同轴诊断**、长篇剧情详略体系及剧情/情绪/节奏/角色/设定分析的基础上，调用原生工具 `story_export_analysis_cards` 将结构化拆文结果校验并导出至 `拆文库/{书名}/tavern/`，一次产出双层 Tavern 资产：
    1. **原书可玩层**：具名 CCv3 角色卡（`*.card.json`）、世界群像总控卡、原书专有名词 Lorebook（`*.lorebook.json`）与文风参考预设——可直接进入 OpenTrope `tavern` 模式游玩同人或通过 `opentrope export-card` 导回 SillyTavern；
    2. **脱敏原型层（`extensions.opentrope.archetype`）**：自动剥离全部专有名词与人名，沉淀可复用的角色槽位、动机链、三层同轴驱动原型、冲突钩子、爽点机制与关系张力图谱，供 `story-long-write` 原创借骨换皮时安全挂载。
- **客观隔离**：`chapter-extractor` 严格豁免 Tavern 文风预设（`tavern_scope: false`），确保拆文提取证据导向、不带审美滤镜。
