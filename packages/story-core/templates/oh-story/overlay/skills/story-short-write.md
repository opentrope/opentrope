## OpenTrope 运行时与 Tavern 适配叠加层（story-short-write）

- **严格坚持极速三单文件减负原则与长短篇物理分离（`tavern_scope: false`）**：
  - 短篇书目只维护 `设定.md`、`小节大纲.md`、`正文.md` 三个平面文件，物理隔离长篇卷纲与细纲规则；
  - **严禁创建** `tavern/`、`追踪/state.db`、`设定/预设/` 或 `*.card.json`，不挂载 Tavern Preset、World Info 或动态变量树，保持最高成稿速度；
  - 写作完成后直接调用原生注册工具 `story_chapter_check`（`mode: "short"`）与 `story_ai_patterns`（`mode: "short"`，加载短篇专属 `ai-patterns-short` 规则集，放行直写情绪与短篇爽虐钩子）执行竖屏短段、标点与去味检测，无需外部 Node 脚本；
  - 全部 **24 套短篇实证流派风格包**（v2.1 样板原型与共现组合）位于 `templates/oh-story/upstream/story-short-write/references/genre-styles/`，由 `TemplateLoader.loadGenrePack("short", genre)` 直接加载。
