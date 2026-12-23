## OpenTrope Tavern 适配补充（flow-revision）

1. **备份与快照回滚**：大修或重写已有章节前，先将原正文备份至 `.opentrope/backups/`（替代上游 `.story/work/修订原稿/`；Stream-to-Disk 覆写亦自动留存 `正文/.history/`），并记录 `@opentrope/story-state` 对应章节快照 ID；如需整段回退，可直接基于 CoW 快照回滚或另起分支对照。
2. **改后确定性复检**：结合「四档详略」与删过程留结果自查落盘后，运行原生工具 `story_chapter_check`（`mode: "long"`，验证字数带、标点规范、重复标题、硬退化与文件完整性）与 `story_ai_patterns`（`mode: "long"`，核验无新增 AI 腔与平静比喻腔），最后由 `logistics` 槽生成修正版变量 Patch 与总结快照，避免派生视图漂移。
