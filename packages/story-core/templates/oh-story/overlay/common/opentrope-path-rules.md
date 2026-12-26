# OpenTrope Tavern 适配路径与工具映射总表

> 本文件作为 OpenTrope 叠加层（`overlay/`）的统一路径与运行时约定，在加载时叠加于 `upstream/` 原版 `oh-story-claudecode`（MIT）方法论之上；**原版 `upstream/` 文件永不直接修改**，以便通过 `bun run sync:oh-story` 持续跟进上游更新。

## 一、目录与真源资产映射

| 原版 oh-story 路径 / 工具 | OpenTrope 原生真源与替代实现 | 说明 |
|---|---|---|
| `设定/角色/{名}.md` | `设定/角色/{名}.card.json`（CCv3 真源）+ 自动派生 `设定/角色/{名}.md`；主角卡 `设定/主角.card.json` | 支持标准 CCv3 字段 + `data.extensions.opentrope` 网文扩展槽，可无损导入/导出 SillyTavern PNG/JSON |
| `设定/世界观/{主题}.md` | `设定/世界观/{主题}.lorebook.json`（SillyTavern World Info 真源）+ 可选可读摘要 `.md` | 支持递归扫描、常量/关键词动态触发、变量预扫描（Variable-to-WorldInfo）与 `{{xbgetvar::...}}` 软链接 |
| 静态文风/系统提示词 | `设定/预设/*.json` + `opentrope.json` `(provider_id, model_glob)` 多厂商并发路由 + 无损 `write`/`tavern` Overlay | `write` 模式自动过滤第二人称强制/防抢话/互动选项/前端脚本，绝不修改原始预设文件 |
| `追踪/_tracking-state.json` + `tracking_commit.js` | `@opentrope/story-state` SQLite CoW 变量树（`追踪/state.db`）+ 自动派生 `追踪/variables.current.json`、`追踪/上下文.md`、`追踪/summaries.md` | 支持章级快照、Copy-on-Write 试戏分叉（Fork）、三向变量合并与双轨结算（`tavern` 内联 `<UpdateVariable>` / `write` 独立后勤槽异步结算） |
| `node .../outline_view.js` | `@opentrope/story-core` 内置 TS 工具 `outline-view`（`viewOutline` / `parseVolumeOutline` / `checkVolumeOutline`） | 同样强制严禁整读大卷纲，提供 `--toc`、`--unit`、`--chapter`、`--contract`、`--check --strict` 语义 |
| `node .../storyctl.js chapter check` | `@opentrope/story-core` 内置 TS 工具 `chapter-check`（`checkChapter` / `evaluatePlatformWordcount` / `normalizeChapterPunctuation`） | 确定性平台字数带（番茄/七猫/起点/晋江）、标点检查与可选自动修复、重复章标题检测、竖屏短段节奏体检与落盘完整性校验 |
| `node .../check-ai-patterns.js` | `@opentrope/story-core` 内置 TS 工具 `ai-patterns`（`detectAiPatterns`） | 内置 `banned-words.md` 与 `deslop-guide.md` 规则，返回带行号/列号/严重级/摘录的结构化 Findings |
| `.claude/agents/` 等多宿主部署 | OpenTrope 内置原生 7 子代理 + 13 个 `/story*` 写作技能 + 内置 `browser` 技能（`@opencode/plugin-browser`）+ 三档模型槽（`main` / `planner` / `logistics`） | 无需运行外部部署脚本，启动即用 |
| `/browser-cdp` + `agent-browser --cdp 9222` | OpenTrope 内置 `browser` 技能（Desktop `tools.browser.*` 内嵌 Chromium，免外部 CLI/端口）+ 无头 CLI/TUI 降级 `websearch` / Code Mode `fetch()` | `browser-cdp` 及纯 CDP 采集脚本已退役，不再依赖本机调试端口 |

## 二、作用域与模式门控（ScopeGate）

1. **`plan` 模式**：物理锁定 `正文/` 只读，仅允许操作 `设定/`、`大纲/` 与 `参考资料/`。
2. **`write` 模式**：长篇写章经 `Stream-to-Disk` 卸载宿主文件工具，纯流式输出文学正文，经双层正则与 `<thinking>`/`===【...】===` 清洗确定性落盘至 `正文/第XXX章_章名.md`，随后由 `logistics` 槽完成变量与总结结算。
3. **`tavern` 模式**：可从任意章节快照 CoW Fork 出试戏分支，推演剧情、Swipe 重生成、回退楼层，并一键提炼细纲（`distill`）、文学化收编为章节正文（`polish`）或将分支变量合并回主线（`merge`）。
4. **短篇极速减负**：`story-short-write` 严格保持三单文件（`设定.md`、`小节大纲.md`、`正文.md`），**零 `tavern/`、零 `追踪/state.db`、零 Tavern Preset 挂载**。
5. **客观类子代理豁免**：`consistency-checker`、`chapter-extractor`、`story-explorer`、`story-researcher` 严格豁免 Tavern 文风预设拼装，保持客观审计与提取精度。
