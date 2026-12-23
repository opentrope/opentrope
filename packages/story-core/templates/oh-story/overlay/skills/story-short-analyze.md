## OpenTrope 运行时与 Tavern 适配叠加层（story-short-analyze）

- 默认保持轻量短篇拆解流程（故事核、**「目标 × 认同 × 上位补偿」三层同轴诊断**、五段节奏、32%–44% 付费卡点、竖屏网感指标与写作手法，对照 24 套短篇实证题材包），不强制产卡；
- 提供可选产卡开关（`exportTavern: true`）：作者明确开启时，调用原生工具 `story_export_analysis_cards` 额外导出对应短篇角色卡、世界书与脱敏冲突原型至 `拆文库/{篇名}/tavern/`，方便在 `tavern` 模式下快速试演衍生设定。
