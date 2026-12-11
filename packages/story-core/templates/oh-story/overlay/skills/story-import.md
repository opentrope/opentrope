## OpenTrope 运行时与 Tavern 适配叠加层（story-import）

- **双源资产导入（小说手稿 + SillyTavern `.jsonl`/`.txt` 聊天记录）**：
  1. **已有小说手稿逆向导入**：长篇导入时自动把提取的角色/世界观同步生成为 CCv3 `设定/角色/*.card.json` 与 `设定/世界观/*.lorebook.json`，并写入 `@opentrope/story-state` SQLite 初始快照（替代原版 `_tracking-state.json`）；短篇仍坚持极速 3 文件落盘。
  2. **SillyTavern 聊天记录导入（`opentrope import-chat` / `SillyTavernChatImporter`）**：
     - 无损解析 `.jsonl` 元数据、多版本 `swipes`、`swipe_id` 与楼层内变量，以及 `.txt` 对话导出；
     - 支持附带 `.png`/`.json` CCv3 角色卡与 Lorebook，缺失角色卡时自动反推生成标准 CCv3 卡与世界书；
     - 楼层与最新变量快照直接写入 `@opentrope/story-state`，切入 `tavern` 模式即可无缝续演；
     - 提供双档正文转化：**档 1 `literary_recast`（默认文学化重铸）**聚合楼层、扩写简短指令并反推卷纲/细纲；**档 2 `clean_split`（原味清洗分章）**纯正则去噪分章、零改写原句。
- **卷纲校验替代**：导入后卷纲分段校验与读取使用 `@opentrope/story-core` 内置 `outline-view` TypeScript 工具。
