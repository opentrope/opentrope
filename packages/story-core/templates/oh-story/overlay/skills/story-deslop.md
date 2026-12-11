## OpenTrope 运行时与 Tavern 适配叠加层（story-deslop）

- **备份与安全改稿**：改稿前自动备份原稿至 `.opentrope/backups/`（替代旧版临时路径），保留作者文风与已定剧情结果。
- **内置 TypeScript 确定性检测替代**：
  - 直接调用 `@opentrope/story-core` 的 `ai-patterns`（内置 `banned-words.md` + `deslop-guide.md` 全部 Tier 1/Tier 2 句式与密度规则）与 `chapter-check`（标点规范化、段落节奏与重复标题检查），替代外部 `check-ai-patterns.js` / `normalize-punctuation.js`；
  - 兼容书目录 `.deslop-whitelist` 与文首 `<!-- 去味:跳过 -->` 豁免标记。
