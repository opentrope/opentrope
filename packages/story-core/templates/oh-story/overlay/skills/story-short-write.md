## OpenTrope 运行时与 Tavern 适配叠加层（story-short-write）

- **严格坚持极速三单文件减负原则（`tavern_scope: false`）**：
  - 短篇书目只维护 `设定.md`、`小节大纲.md`、`正文.md` 三个平面文件；
  - **严禁创建** `tavern/`、`追踪/state.db`、`设定/预设/` 或 `*.card.json`，不挂载 Tavern Preset、World Info 或动态变量树，保持最高成稿速度；
  - 写作完成后直接使用 `@opentrope/story-core` 内置 TypeScript 工具 `chapter-check`（`mode: "short"`）与 `ai-patterns`（`mode: "short"`）执行竖屏短段、标点与去味检测，无需外部 Node 脚本；
  - 14 套短篇流派风格包全部位于 `templates/oh-story/upstream/story-short-write/references/genre-styles/`，由 `TemplateLoader.loadGenrePack("short", genre)` 直接加载。
