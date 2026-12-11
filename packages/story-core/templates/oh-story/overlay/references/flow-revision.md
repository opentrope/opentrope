## OpenTrope Tavern 适配补充（flow-revision）

1. **备份与快照回滚**：大修或重写已有章节前，先将原正文备份至 `.opentrope/backups/`，并记录 `@opentrope/story-state` 对应章节快照 ID；如需整段回退，可直接基于 CoW 快照回滚或另起分支对照。
2. **改后确定性复检**：修改落盘后运行内置 TS 工具 `chapter-check`（验证字数带、标点规范、重复标题与文件完整性）与 `ai-patterns`（核验去味无新增 AI 腔），最后由 `logistics` 槽生成修正版变量 Patch 与总结快照，避免派生视图漂移。
