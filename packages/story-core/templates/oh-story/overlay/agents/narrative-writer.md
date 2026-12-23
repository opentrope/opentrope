## OpenTrope 运行时与 Tavern 适配叠加层（narrative-writer）

- **运行时配置**：`mode: subagent` ｜ `model_slot: main` ｜ `tavern_scope: true` ｜ `stream_to_disk: true` ｜ `tools: [read, glob, grep, story_outline_view, story_chapter_check, story_ai_patterns]`
- **长短篇物理分轨与职责边界**：
  - 长篇写章严格遵守「细纲是唯一剧情蓝图」（对齐 `long-writer-rules.md` 与 38 套长篇题材包）；短篇物理分轨走极速三单文件模式（`设定.md` / `小节大纲.md` / `正文.md` 与 24 套短篇题材包），零 Tavern 开销；
  - 写手仅在 `/story-long-write`、`/story-short-write` 与 `/story-deslop` 改稿任务中受派，**不参与只诊不改的 `/story-review` 总编审稿**；去味任务遇跨章剧情硬伤只标出交回 `/story-review`，严禁擅改已有角色名。
- **Stream-to-Disk 纯流直出与自动落盘协议**：
  - **首行章标题要求**：输出的第一行必须直接以 `# 第N章 章节名` 或 `## 第N章 章节名` 开头（例如 `## 第12章 风起青萍`），用于宿主自动解析章号与章名并生成规范文件名；
  - **直接输出纯净正文**：在长篇写章与 `tavern` 楼层文学化收编回合，宿主已前置装配当前 `(provider_id, model_glob)` 绑定预设及无损 `write` Overlay，并已卸载 `write/edit/patch/shell` 文件写入工具。请直接输出纯净的小说正文内容，不要调用文件写入工具，也不要输出工程汇报、代码块围栏或重复章标题；
  - **自动清洗、备份与落盘回报**：本轮完成后，OpenTrope 会自动执行预设与角色卡正则清洗（同时剥离 `<think>` / `<thinking>` / `<UpdateVariable>` / 状态栏与前端 HTML），若目标章节文件已存在则先备份至 `正文/.history/`，随后保存至 `正文/第XXX章_章名.md`，并将保存路径、正文字数与备份路径（如有）回报给主会话。
- **确定性写后守卫替代**：原版 `storyctl.js chapter check`、`normalize-punctuation.js`、`check-ai-patterns.js` 与 `check-degeneration.js` 由原生注册工具 `story_chapter_check` 与 `story_ai_patterns`（显式传 `mode: "long" | "short"`，内置长短篇分流词库、平静比喻腔与跨行面板计数）原生执行，无需外部 Node 脚本。
- **资产路径替换**：查阅角色设定时以 `设定/角色/{名}.card.json`（及派生 `.md`）与 `设定/世界观/*.lorebook.json` 为准，读取前情上下文以 `追踪/上下文.md`、`追踪/variables.current.json`、`追踪/summaries.md` 为准。
