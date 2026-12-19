## OpenTrope 运行时与 Tavern 适配叠加层（story-import）

- **双源资产导入（小说手稿 + SillyTavern `.jsonl`/`.txt` 聊天记录）**：
  1. **已有小说手稿逆向导入（推荐优先使用 `opentrope import-manuscript`）**：
     - 对纯文本 `.txt` 或 Markdown `.md` 小说草稿（单文件或按自然文件名排序的章节目录），优先使用命令行 `opentrope import-manuscript <file|dir> [--dir <workspace>] [--title <书名>] [--split-regex <正则>] [--protagonist <主角名>] [--deterministic] [--json]`：
       - **本地确定性分章**：始终先在本地识别 `第N章`（阿拉伯/中文数字）、Markdown `#`/`##` 标题或自定义 `--split-regex`，自动按 `long` 模式初始化缺失工作区，落盘 `正文/第XXX章_标题.md` 并在 `@opentrope/story-state` SQLite 中为每章提交独立快照（替代原版 `_tracking-state.json`）；
       - **自动反推设定（`chapter-extractor` / `logistics` 槽）**：当工作区或全局已配置模型且未传 `--deterministic` 时，自动调用 `chapter-extractor` 通过既有的 CCv3 卡/世界书投影管线生成 `设定/角色/*.card.json`、`设定/主角.card.json`、`设定/世界观/*.lorebook.json`、含分章大纲的 `大纲/大纲.md` 与 `大纲/细纲_第XXX章.md`，以及初始变量树（同步至 `追踪/variables.current.json`）；
       - 传 `--deterministic` 可跳过模型调用，仅做本地分章与快照提交；短篇仍坚持极速 3 文件落盘。
  2. **SillyTavern 聊天记录导入（`opentrope import-chat` / `SillyTavernChatImporter`）**：
     - 无损解析 `.jsonl` 元数据、多版本 `swipes`、`swipe_id` 与楼层内变量，以及 `.txt` 对话导出；
     - 支持附带 `.png`/`.json` CCv3 角色卡与 Lorebook，缺失角色卡时自动反推生成标准 CCv3 卡与世界书；
     - 楼层与最新变量快照直接写入 `@opentrope/story-state`，切入 `tavern` 模式即可无缝续演；
     - 提供双档正文转化：**档 1 `literary_recast`（默认文学化重铸）**聚合楼层、扩写简短指令并反推卷纲/细纲；**档 2 `clean_split`（原味清洗分章）**纯正则去噪分章、零改写原句。
- **卷纲校验替代**：导入后卷纲分段校验与读取使用 `@opentrope/story-core` 内置 `outline-view` TypeScript 工具。
