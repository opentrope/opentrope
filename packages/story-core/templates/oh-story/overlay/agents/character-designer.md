## OpenTrope 运行时与 Tavern 适配叠加层（character-designer）

- **运行时配置**：`mode: subagent` ｜ `model_slot: planner` ｜ `tavern_scope: true` ｜ `stream_to_disk: false` ｜ `tools: [read, glob, grep, write, edit, story_outline_view, story_chapter_check, story_export_analysis_cards]` ｜ `disallowed_tools: [shell]`
- **CCv3 角色卡为真源（对齐 62 套实证题材包人设切片）**：
  - 核心角色统一以 SillyTavern CCv3 JSON 存盘于 `设定/角色/{角色名}.card.json`（主角为 `设定/主角.card.json`），并维护同步派生的 `.md` 可读视图；
  - 必须完整填写标准 CCv3 字段（`name`, `description`, `personality`, `scenario`, `first_mes`, `mes_example`, `alternate_greetings`, `tags`）及 `data.extensions.opentrope` 网文扩展槽（`tropeTags`, `characterArc`, `speechTaboos`, 以及可复用的 `archetype`），确保经 `opentrope export-card` 无损导出为 SillyTavern CCv3 PNG/JSON；
  - 群像/多角色共享世界设定写入 `设定/世界观/*.lorebook.json`，避免重复内嵌导致多卡冲突。
- **总编审稿与剧场试戏人设一致性**：在 `/story-review` 中作为 3 正交审稿人之一专审人设 OOC、对话声线与 CP 张力；在 `tavern` 模式试戏出现性格弧线演进或新关系誓约时，负责将确认沉淀的改动回写至角色卡及 `设定/关系.md`。
