## OpenTrope 运行时与 Tavern 适配叠加层（story-import）

- **双源资产导入（多格式小说书稿 + SillyTavern `.jsonl`/`.txt` 聊天记录）**：
  1. **已有小说书稿逆向导入（推荐优先使用 `opentrope import-manuscript`）**：
     - 支持 **`.txt`、`.md`、`.epub`、`.docx`** 单文件或按自然文件名排序的章节目录，并内置 **UTF-8 / UTF-16 / `GBK` / `GB18030` 自动编码识别与无损转码**；
     - 优先使用命令行：`opentrope import-manuscript <file|dir> [--dir <workspace>] [--title <书名>] [--split-regex <正则>] [--encoding <auto|utf-8|gb18030>] [--append | --from-chapter <n>] [--protagonist <主角名>] [--deterministic] [--json]`：
       - **本地确定性分章与多格式解析**：自动解析 `.epub`（`META-INF/container.xml` → OPF `spine`）、`.docx`（`word/document.xml` 标题与段落）与纯文本/Markdown（`第N章` 阿拉伯/中文数字、`#`/`##` 标题或自定义 `--split-regex`），按 `long` 模式初始化缺失工作区，落盘 `正文/第XXX章_标题.md` 并在 `@opentrope/story-state` SQLite 中为每章提交独立快照（替代原版 `_tracking-state.json`）；
       - **幂等增量追加导入**：目标工作区已有章节时，默认按规范化章号 + 正文 SHA-256 跳过未变化的已导入章节，仅写入新增章节并提交新快照；传 `--append` 可顺延排在当前最大章号之后，传 `--from-chapter <n>` 可仅从指定章起导入；
       - **非破坏性增量 AI 反推（`chapter-extractor` / `logistics` 槽）**：当工作区或全局已配置模型且未传 `--deterministic` 时，仅将**本次新增章节**连同既有设定摘要送入 `chapter-extractor`，通过 CCv3 卡/世界书投影管线补充首次登场的 `设定/角色/*.card.json`、`设定/主角.card.json`、`设定/世界观/*.lorebook.json`、分章大纲与初始变量树（同步至 `追踪/variables.current.json`），**绝不覆盖用户已存在或手动修改过的角色卡文件**；
       - 传 `--deterministic` 可跳过模型调用，仅做本地分章与快照提交；短篇仍坚持极速 3 文件落盘（不建追踪库）。
  2. **SillyTavern 聊天记录导入（`opentrope import-chat` / `SillyTavernChatImporter`）**：
     - 无损解析 `.jsonl` 元数据、多版本 `swipes`、`swipe_id` 与楼层内变量，以及 `.txt` 对话导出；
     - 支持附带 `.png`/`.json` CCv3 角色卡与 Lorebook，缺失角色卡时自动反推生成标准 CCv3 卡与世界书；
     - 楼层与最新变量快照直接写入 `@opentrope/story-state`，切入 `tavern` 模式即可无缝续演；
     - 提供双档正文转化：**档 1 `literary_recast`（默认文学化重铸）**聚合楼层、扩写简短指令并反推卷纲/细纲；**档 2 `clean_split`（原味清洗分章）**纯正则去噪分章、零改写原句。
- **卷纲校验与体检替代**：导入后卷纲分段校验与读取直接调用原生工具 `story_outline_view`（`mode: "toc" | "unit" | "chapter" | "contract" | "check"`），字数与章节体检调用 `story_chapter_check`。
