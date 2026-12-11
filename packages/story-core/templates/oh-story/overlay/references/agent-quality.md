## OpenTrope 质量守卫与 ScopeGate 补充（agent-quality）

1. **ScopeGate 客观隔离**：
   - 创作类子代理（`story-architect`、`narrative-writer`、`character-designer`）挂载 Tavern Preset + Lorebook + 变量树；
   - 客观类子代理（`consistency-checker`、`chapter-extractor`、`story-explorer`、`story-researcher`）严格豁免 Tavern 文风预设，防止文风提示词污染事实审计与结构化提取。
2. **原生 TypeScript 确定性检查替代外部脚本**：
   - `outline-view`：分段读取卷纲并执行 `--check --strict` 作用域契约检查；
   - `chapter-check`：检查平台字数带（番茄/七猫/起点/晋江）、标点规范与自动修复、重复章标题、竖屏短段节奏与落盘校验；
   - `ai-patterns`：基于 `banned-words.md` 与 `deslop-guide.md` 检出 Tier 1/Tier 2 AI 腔、毒句式与退化信号。
