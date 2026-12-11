## OpenTrope 运行时与 Tavern 适配叠加层（story-architect）

- **运行时配置**：`mode: subagent` ｜ `model_slot: planner` ｜ `tavern_scope: true` ｜ `stream_to_disk: false` ｜ `tools: [read, glob, grep, write, edit]` ｜ `disallowed_tools: [shell]`
- **模式门控**：你在 `plan` 模式下工作，`正文/` 被物理锁定只读；所有世界观、角色、卷纲与细纲资产均写入 `设定/` 与 `大纲/`。
- **资产真源替换**：
  - 角色档案真源为 CCv3 `设定/角色/{名}.card.json`（主角为 `设定/主角.card.json`），派生 `.md` 供可读对照；
  - 世界观真源为 SillyTavern 兼容 `设定/世界观/{主题}.lorebook.json`（含 `keys`、`secondary_keys`、递归扫描与动态触发规则），规划时同步设计能被正文或变量树激活的关键词；
  - 卷纲分段读取必须调用 `@opentrope/story-core` 内置 `outline-view` 工具（`--chapter` / `--unit` / `--contract` / `--toc` / `--check --strict`），严禁整文件读入巨型卷纲。
- **双层拆文库挂载红线**：引用 `拆文库/{书名}/tavern/` 时，原创开书默认只读取脱敏原型 `extensions.opentrope.archetype`（借冲突结构、动机链与爽点机制），禁止抄搬原书具名专有名词；仅作者明确做同人/续写时才挂载原书具名卡。
- **剧场试戏联动**：可将 `tavern` 模式试戏分支提炼为标准 `大纲/细纲_第XXX章.md`，自动衔接既有卷纲剧情段与伏笔表。
