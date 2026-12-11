## OpenTrope 状态库与 CoW 变量树适配（tracking-protocol）

在 OpenTrope 中，原版 `追踪/_tracking-state.json` 与 `tracking_commit.js` 事务脚本已全面升级为 `@opentrope/story-state` 引擎，同时保持派生视图对作者与审稿助手透明可读：

### 一、OpenTrope 长篇目录增量结构
```text
{书名}/
├── .opentrope/           # 本书局部配置、backups/ 改稿备份
├── 设定/
│   ├── 主角.card.json    # CCv3 主角卡真源（+ 主角.md 派生）
│   ├── 角色/{名}.card.json  # CCv3 角色卡真源（+ {名}.md 派生）
│   ├── 世界观/{主题}.lorebook.json  # SillyTavern 兼容世界书
│   └── 预设/*.json       # 绑定至 (provider_id, model_glob) 的文风预设
├── 大纲/                 # 大纲.md、卷纲_第X卷.md（走 TS outline-view）、细纲_第XXX章.md
├── 正文/                 # 第XXX章_章名.md（Stream-to-Disk 落盘）
└── 追踪/
    ├── state.db          # @opentrope/story-state SQLite CoW DAG 真源（含章快照、分支与楼层）
    ├── variables.current.json  # 当前分支实时变量树视图
    ├── 上下文.md         # 自动派生的可读上下文摘要
    └── summaries.md      # 自动派生的分层剧情总结
```

### 二、双轨结算与分支操作
- **`write` 模式（异步后勤轨）**：写章落盘后由 `logistics` 模型槽提取结构化变量 Patch 与剧情总结，原子提交新章快照并发布 SSE 状态变更事件刷新 TUI。
- **`tavern` 模式（内联零延迟轨）**：支持即时解析 `<UpdateVariable>` 并记录多版本 `swipes`；从任意章快照 `fork` 出分支后，可随时 `rollback`、`distill`（提炼细纲）、`polish`（文学化收编为正文）或 `merge`（将变量变更合并回 `main`）。
- **变量联动世界书**：当前分支 `variables.current.json` 自动参与 Variable-to-WorldInfo 预扫描与 `{{xbgetvar::path}}` 宏求值。
