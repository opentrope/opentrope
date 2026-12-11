---
name: story-import
mode: plan
tavern_scope: false
attribution: Adapted from oh-story-claudecode (MIT) for OpenTrope
---

# story-import — 已有小说与 SillyTavern 聊天逆向导入

支持两类源资产逆向还原为标准 OpenTrope 书目工程：

1. **已有长/短篇手稿导入**：按篇幅自动分流至长篇工程或短篇三单文件（短篇支持可选产卡开关）。
2. **SillyTavern 聊天记录导入（`.jsonl` / `.txt` + 可选 `.png`/`.json` 角色卡与世界书）**：
   - 无损解析 `.jsonl` 元数据、`swipes`、`swipe_id` 与楼层变量（未附带角色卡时自动从聊天记录反推生成 CCv3 角色卡与世界书）；
   - 将楼层历史与最新变量快照灌入 `设定/` 与 `追踪/`，切入 `tavern` Tab 即可从最新一楼无缝续聊；
   - 提供双档正文转化：**档 1「文学化重铸成章」（默认）**聚合楼层、扩写玩家简短指令、统一视角并反推卷纲/细纲；**档 2「原味清洗分章」**纯正则去噪分章、零改写原句。
