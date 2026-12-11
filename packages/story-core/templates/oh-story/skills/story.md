---
name: story
mode: plan
tavern_scope: true
attribution: Adapted from oh-story-claudecode (MIT) for OpenTrope
---

# story — OpenTrope 网文工具箱主路由

识别作者的写作、拆书、扫榜、导入、审查或剧场试戏意图，并自动路由至对应内置技能或工作模式：

| 作者意图 | 路由目标 | 默认模式 |
|---|---|---|
| 长篇开书 / 规划 / 卷纲 / 细纲 / 日更续写 | `story-long-write` | `plan` / `write` |
| 短篇极速创作（三单文件轻模式） | `story-short-write` | `write`（零 tavern 开销） |
| 长篇拆文 + 双层 `tavern/` 产卡 | `story-long-analyze` | `plan` |
| 短篇拆文（可选产卡开关） | `story-short-analyze` | `plan` |
| 导入小说或 SillyTavern `.jsonl`/`.txt` 聊天记录 | `story-import` | `plan` |
| 剧场 / RP 试戏推演与分叉周目 | `tavern` 模式 | `tavern` |
| 多视角对抗式审稿 | `story-review` | `write` |
| 三层去 AI 味 | `story-deslop` | `write` |
| 扫榜与选题决策 | `story-long-scan` / `story-short-scan` | `plan` |
| 封面 / 发布资料 / 环境初始化 | `story-cover` / `story-publish` / `story-setup` | `plan` |
| 查故事资料 / 外部考证 | `story-explorer` / `story-researcher` | 客观豁免 |
