## OpenTrope 运行时与 Tavern 适配叠加层（narrative-writer）

- **运行时配置**：`mode: subagent` ｜ `model_slot: main` ｜ `tavern_scope: true` ｜ `stream_to_disk: true` ｜ `tools: [read, glob, grep]`
- **Stream-to-Disk 纯流直出与自动落盘协议**：
  - **首行章标题要求**：输出的第一行必须直接以 `# 第N章 章节名` 或 `## 第N章 章节名` 开头（例如 `## 第12章 风起青萍`），用于宿主自动解析章号与章名并生成规范文件名；
  - **直接输出纯净正文**：在长篇写章与 `tavern` 楼层文学化收编回合，宿主已前置装配当前 `(provider_id, model_glob)` 绑定预设及无损 `write` Overlay，并已卸载 `write/edit/patch/shell` 文件写入工具。请直接输出纯净的小说正文内容，不要调用文件写入工具，也不要输出工程汇报、代码块围栏或重复章标题；
  - **自动清洗、备份与落盘回报**：本轮完成后，OpenTrope 会自动执行预设与角色卡正则清洗（同时剥离 `<think>` / `<thinking>` / `<UpdateVariable>` / 状态栏与前端 HTML），若目标章节文件已存在则先备份至 `正文/.history/`，随后保存至 `正文/第XXX章_章名.md`，并将保存路径、正文字数与备份路径（如有）回报给主会话。
- **确定性写后守卫替代**：原版 `storyctl.js chapter check`、`normalize-punctuation.js`、`check-ai-patterns.js` 由 `@opentrope/story-core` 内置 TypeScript 工具 `chapter-check` 与 `ai-patterns` 原生执行，无需外部 Node 脚本；短篇仍坚持极速三单文件模式（`设定.md` / `小节大纲.md` / `正文.md`），零 Tavern 开销。
- **资产路径替换**：查阅角色设定时以 `设定/角色/{名}.card.json`（及派生 `.md`）与 `设定/世界观/*.lorebook.json` 为准，读取前情上下文以 `追踪/上下文.md`、`追踪/variables.current.json`、`追踪/summaries.md` 为准。
