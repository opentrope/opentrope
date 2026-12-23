## OpenTrope 运行时与 Tavern 适配叠加层（story-deslop）

- **与 `/story-review` 职责解耦（文字精修·默认改稿）**：
  - 聚焦表达、场景用笔与单场 AI 局部因果断层，清理 AI 腔、平静比喻腔、三层同义复述与水分，整理标点与竖屏节奏，**保护已定剧情、角色名与结局**；遇大纲/跨章设定级硬伤只标注建议转 `/story-review` 或写作 skill；
  - 改稿前自动备份原稿至 `.opentrope/backups/`（替代上游 `.story/work/去味原稿/`）。
- **内置 TypeScript 确定性检测替代（长短篇物理分流）**：
  - 直接调用原生注册工具 `story_ai_patterns`（显式传入 `mode: "long"` 或 `mode: "short"`，内置长短篇分流词库 `ai-patterns-long` / `ai-patterns-short`、平静比喻腔、跨行状态面板计数、`banned-words.md` / `signal-index.md` 与退化规则）与 `story_chapter_check`（`fixPunctuation: true` 完成标点规范化、段落节奏与重复标题检查），替代外部 `check-ai-patterns.js` / `check-degeneration.js` / `normalize-punctuation.js`；
  - 兼容书目录 `.deslop-whitelist` 与文首 `<!-- 去味:跳过 -->` 豁免标记（`blocking` 级硬退化永不豁免）。
