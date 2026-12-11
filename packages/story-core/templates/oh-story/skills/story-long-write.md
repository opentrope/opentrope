---
name: story-long-write
mode: write
tavern_scope: true
attribution: Adapted from oh-story-claudecode (MIT) for OpenTrope
---

# story-long-write — OpenTrope 长篇连载规划与写作

支持三模式协同推进长篇网文工程：

1. **`plan` 模式（立项 / 定设定 / 卷纲 / 细纲）**：物理锁定 `正文/` 只读，通过 `story-architect` 与 `character-designer` 维护 `设定/角色/*.card.json`、`设定/世界观/*.lorebook.json` 与 `大纲/`。若引用 `拆文库/{书名}/tavern/`，原创开书默认仅挂载脱敏原型 `extensions.opentrope.archetype`，同人/续写才显式挂载原书具名卡。
2. **`write` 模式（正文落盘与迭代）**：通过 `Stream-to-Disk` 卸载宿主文件工具，加载当前模型 `(provider_id, model_glob)` 绑定预设及无损 `write` Overlay（自动屏蔽第二人称/防抢话/4选项/前端脚本），流式生成后经双层正则清洗与 `<thinking>`/`===【...】===` 剥离确定性写入 `正文/第XXX章_章名.md`，再交由独立后勤模型槽完成变量 Patch 与分层剧情总结结算。
3. **`tavern` 模式联动**：可从任意章节快照 Copy-on-Write Fork 出试戏分支推演剧情，再一键提炼为 `大纲/细纲_第XXX章.md`、润色收编为 `正文/第XXX章_章名.md` 或将分支变量合并回主线。
