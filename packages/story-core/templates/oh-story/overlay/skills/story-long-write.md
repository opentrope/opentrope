## OpenTrope 运行时与 Tavern 适配叠加层（story-long-write）

1. **三模式与物理写入守卫**：
   - **立项 / 设定 / 卷纲 / 细纲**在 `plan` 模式推进：`正文/` 物理只读，角色真源写入 `设定/角色/{名}.card.json`（+ 派生 `.md`）与 `设定/主角.card.json`，世界观真源写入 `设定/世界观/{主题}.lorebook.json`（配置关键词与递归触发）；
   - 引用 `拆文库/{书名}/tavern/` 时，原创开书默认只挂载脱敏原型 `extensions.opentrope.archetype`，同人/续写才显式挂载原书具名卡。
2. **正文写作（Stream-to-Disk + 无损 Preset Overlay）**：
   - `write` 模式下卸载宿主文件工具，按当前模型 `(provider_id, model_glob)` 自动路由 `设定/预设/*.json` 并叠加无损 `write` Overlay（屏蔽第二人称/防抢话/互动选项/前端脚本），同时触发 Variable-to-WorldInfo 预扫描与 `{{xbgetvar::...}}` 宏替换；
   - 流式正文经双层正则与 `<thinking>` / `===【...】===` 剥离后确定性写入 `正文/第XXX章_章名.md`。
3. **内置 TypeScript 确定性工具替代原版 Node 脚本**：
   - 卷纲分段读取：直接调用原生工具 `story_outline_view`（`mode: "toc" | "unit" | "chapter" | "contract" | "check"`），严禁整读大卷纲；
   - 章节写后体检：直接调用原生工具 `story_chapter_check`（番茄/七猫/起点/晋江字数带、标点检查与可选自动修复、重复标题检测、竖屏短段节奏与落盘完整性校验）；
   - AI 腔与毒句式检测：直接调用原生工具 `story_ai_patterns`（完整整合 `banned-words.md` 与 `deslop-guide.md` 规则）。
4. **状态追踪与 `tavern` 飞轮联动**：
   - 原版 `追踪/_tracking-state.json` 与 `tracking_commit.js` 升级为 `@opentrope/story-state` SQLite CoW 变量树（`追踪/state.db` + 自动派生 `追踪/variables.current.json`、`追踪/上下文.md`、`追踪/summaries.md`），写章后由独立 `logistics` 模型槽异步结算变量 Patch 与分层剧情总结；
   - 任何卡文或高张力对手戏均可从当前章节快照 CoW `fork` 至 `tavern` 模式试戏，再一键 `distill` 提炼细纲、`polish` 润色收编或 `merge` 变量回 `main`。
