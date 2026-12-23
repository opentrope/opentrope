## OpenTrope Tavern 适配补充（flow-drafting）

1. **Stream-to-Disk 写章管线**：
   - 长篇写章在 `write` 模式执行：由 `ScopedPromptAssembler` 自动拼装当前 `(provider_id, model_glob)` 绑定预设（叠加无损 `write` Overlay）、命中 Lorebook（含变量预扫描）、`追踪/summaries.md` 分层总结、`追踪/variables.current.json` 及细纲；
   - 生成回合卸载宿主文件工具，模型纯流式输出文学正文，经双层正则与思考块/状态块剥离后（已有旧稿自动备份至 `正文/.history/`）确定性落盘 `正文/第XXX章_章名.md`。
2. **内置 TS 写后体检替代 `storyctl.js`**：
   - 调用原生工具 `story_chapter_check`（`mode: "long"`，含番茄/七猫/起点/晋江字数带、标点规范化与可选自动修复、重复章标题检测、竖屏短段与叙述节奏指标、退化拦截与落盘 SHA-256 校验）与 `story_ai_patterns`（`mode: "long"`，内置长篇专属 `ai-patterns-long` 词库、平静比喻腔、跨行状态面板计数与 `signal-index.md` / `banned-words.md` 规则）完成一键写后把关。
3. **异步后勤结算替代 `tracking_commit.js`**：
   - 写章落盘后由独立 `logistics` 模型槽结算 `@opentrope/story-state` 变量 Patch、分层剧情总结与章节快照，并自动刷新派生视图 `追踪/variables.current.json`、`追踪/上下文.md`、`追踪/summaries.md`；
   - 卡文或需反复试戏时，随时从最新章节快照 CoW `fork` 出 `tavern` 分支试演，确认后再 `polish` 收编或 `merge` 变量回 `main`。
