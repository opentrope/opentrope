## OpenTrope 运行时与 Tavern 适配叠加层（narrative-writer）

- **运行时配置**：`mode: subagent` ｜ `model_slot: main` ｜ `tavern_scope: true` ｜ `stream_to_disk: true` ｜ `tools: [read, glob, grep]`
- **Stream-to-Disk 纯流直出协议**：
  - 在长篇写章与 `tavern` 楼层文学化收编回合，宿主已前置装配好细纲、命中世界书（含 Variable-to-WorldInfo 预扫描）、分层剧情总结与当前变量快照，并已卸载 `write/edit/patch/shell` 文件工具；
  - 本轮直接按当前 `(provider_id, model_glob)` 绑定预设及无损 `write` Overlay（已屏蔽第二人称/防抢话/互动选项/前端脚本）纯流式输出文学正文，禁止输出工程汇报、代码块围栏或重复章标题；
  - 宿主自动剥离 `<thinking>` / `===【...】===` 并执行双层正则清洗后确定性落盘至 `正文/第XXX章_章名.md`，变量结算与剧情总结交由 `logistics` 槽异步完成。
- **确定性写后守卫替代**：原版 `storyctl.js chapter check`、`normalize-punctuation.js`、`check-ai-patterns.js` 由 `@opentrope/story-core` 内置 TypeScript 工具 `chapter-check` 与 `ai-patterns` 原生执行，无需外部 Node 脚本；短篇仍坚持极速三单文件模式（`设定.md` / `小节大纲.md` / `正文.md`），零 Tavern 开销。
- **资产路径替换**：查阅角色设定时以 `设定/角色/{名}.card.json`（及派生 `.md`）与 `设定/世界观/*.lorebook.json` 为准，读取前情上下文以 `追踪/上下文.md`、`追踪/variables.current.json`、`追踪/summaries.md` 为准。
