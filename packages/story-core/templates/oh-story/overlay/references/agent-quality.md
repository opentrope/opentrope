## OpenTrope 质量守卫与 ScopeGate 补充（agent-quality）

1. **ScopeGate 客观隔离与长短篇物理分轨**：
   - 创作类子代理（`story-architect`、`narrative-writer`、`character-designer`）挂载 Tavern Preset + Lorebook + 变量树；
   - 客观类子代理（`consistency-checker`、`chapter-extractor`、`story-explorer`、`story-researcher`）严格豁免 Tavern 文风预设，防止文风提示词污染事实审计与结构化提取；
   - 长篇与短篇规则与阈值物理分离（`long-quality.md` vs `short-quality.md` / `short-deslop.md`），严禁跨篇幅误判；`/story-review`（只诊不改）与 `/story-deslop`（文字精修·默认改稿）职责解耦。
2. **原生 TypeScript 确定性检查替代外部脚本**：
   - `story_outline_view`：分段读取卷纲并执行 `mode: "check", strict: true` 作用域契约检查；
   - `story_chapter_check`：检查平台字数带（番茄/七猫/起点/晋江/短篇）、标点规范与自动修复、重复章标题、竖屏短段节奏、退化拦截与落盘校验；
   - `story_ai_patterns`：按 `mode: "long" | "short"` 加载分流词库，基于 `banned-words.md`、`signal-index.md` 与 `deslop-guide.md` 检出 Tier 1/Tier 2 AI 腔、平静比喻腔、跨行面板异常与退化信号；
   - `story_export_analysis_cards`：校验并导出双层拆文 CCv3 角色卡、Lorebook 与脱敏原型层。
