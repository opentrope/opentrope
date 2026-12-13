<p align="center">
  <a href="https://github.com/opentrope/opentrope">
    <picture>
      <source srcset=".github/assets/logo-dark.svg" media="(prefers-color-scheme: dark)">
      <source srcset=".github/assets/logo-light.svg" media="(prefers-color-scheme: light)">
      <img src=".github/assets/logo-light.svg" alt="OpenTrope 标识" width="120">
    </picture>
  </a>
</p>
<h1 align="center">OpenTrope（开梗）</h1>
<p align="center">跑在终端里的开源 AI 写作与互动角色扮演 Agent。</p>
<p align="center">
  <a href="https://www.npmjs.com/package/opentrope"><img alt="npm" src="https://img.shields.io/npm/v/opentrope?style=flat-square" /></a>
  <a href="https://github.com/opentrope/opentrope/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/opentrope/opentrope/ci.yml?branch=main&style=flat-square&label=ci" /></a>
  <a href="./LICENSE"><img alt="License: AGPL-3.0-only" src="https://img.shields.io/badge/license-AGPL--3.0--only-blue?style=flat-square" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> |
  <a href="README.zh.md">简体中文</a>
</p>

> [!WARNING]
> **Alpha 阶段软件。** OpenTrope 目前处于早期 Alpha（`0.1.0-alpha.x`），命令、配置项和磁盘格式都可能在版本之间变化，且不保证提供迁移。请备份好你的书稿，风险自负。

---

OpenCode 写 **Code**，OpenTrope 写 **Trope**：核心梗、人设母题与长篇叙事。它是 [OpenCode](#致谢) 的分支，重新打造来服务两类通常分散在不同工具里的写作：

- **网文生产**：立项、排纲、正文写作、审稿与去 AI 味。
- **互动角色扮演**：兼容 SillyTavern（酒馆）的角色卡、世界书与预设，并提供可分支的剧情状态。

OpenTrope 以 **AGPL-3.0-only** 协议开源。

## 安装

```bash
npm i -g opentrope      # 或：bun add -g opentrope / pnpm add -g opentrope
```

安装后会得到两个命令：`opentrope` 和简写别名 `otr`。预编译的原生二进制以可选依赖的形式提供，覆盖 macOS（arm64、x64）、Linux（x64、arm64）和 Windows（x64）。

```bash
opentrope --version
otr                     # 在当前目录启动交互式 TUI
```

## 快速上手

```bash
# 1. 创建书目工程（默认长篇完整骨架；--mode short 为三文件精简结构）
opentrope init "我的小说" --genre 玄幻

# 2. 导入酒馆资产
opentrope import-card ./character.png            # CCv2 / CCv3 的 .png 或 .json，包括卡内世界书
opentrope import-preset ./preset.json --provider my-relay --model-glob "*claude*"
opentrope import-chat ./chat.jsonl --mode literary_recast

# 3. 在 TUI 中写作、排纲或扮演
otr

# 4. 把角色导回酒馆
opentrope export-card "艾丽丝" --format png --out ./alice.png
```

运行 `opentrope <命令> --help` 查看全部参数。

## 功能

### 三大主模式

| 模式     | 作用                                                                                                                               |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `plan`   | 立项、角色、世界观、卷纲与细纲。正文章节保持只读。                                                                                 |
| `write`  | 采用 Stream-to-Disk 生成的正文写作：正文直接流式写入章节文件，创作回合不夹带工具调用。也负责日更、回炉重写、多视角审稿和去 AI 味。 |
| `tavern` | 从任意章节快照以写时复制分支进行角色扮演与试戏。满意的片段可以收编回细纲、正文或主线变量。                                         |

### 酒馆兼容

- **角色卡**：CCv2 / CCv3 的 PNG 与 JSON 导入导出，支持多开局路线（`alternate_greetings`），多卡导入时自动对共享的世界书条目去重。OpenTrope 专属数据存放在 `data.extensions.opentrope`，导出的卡在酒馆中照常可用。
- **World Info / 世界书**：关键词触发、递归、插入顺序、深度与位置语义。
- **Chat Completion 预设**：PromptManager 式拼装、正则脚本与宏。可以按 `(提供商, 模型通配符)` 绑定预设，各模式的差异通过不改动原预设 JSON 的叠加层记录。
- **聊天导入**：把酒馆导出的 `.jsonl` / `.txt` 聊天记录转换为书目工程，可以文学化重铸成章（`literary_recast`），也可以只做清洗分章（`clean_split`）。
- **沙箱**：卡内脚本绝不联网拉取远程代码，受支持的动态逻辑在离线 QuickJS（WASM）沙箱中执行。

### 剧情状态：MVU 变量树与分支

- 统一的动态变量树（MVU 风格：`[initvar]` 加 RFC 6902 JSON Patch 更新），追踪时间地点、角色状态、人物关系、伏笔与读者信息差。
- 按章节或楼层生成写时复制快照与分支，可以回滚、开新周目，再合并回主线。
- 分层剧情总结与双轨结算：模型输出的内联变量更新直接应用，其余变化交给低成本的后勤模型异步提取。

### oh-story 写作工作流

内置改编自 oh-story 的 `/story-*` 技能与子 Agent，包括 `/story`、`/story-long-write`、`/story-short-write`、`/story-long-analyze`、`/story-short-analyze`、`/story-long-scan`、`/story-short-scan`、`/story-import`、`/story-review`、`/story-deslop`、`/story-cover` 和 `/story-publish`。

### 自带模型

- 支持任意 OpenAI 兼容、OpenAI Responses、Anthropic 或 Google 协议的端点，可自定义 `baseURL`、请求头与模型 ID 映射。内置常见中转站与服务商的快捷模板（NewAPI、OneAPI、DeepSeek、硅基流动、火山方舟、智谱与百炼 Coding Plan）。
- 模型统一以 `providerID/modelID` 的形式引用。
- 三档路由槽：`main`（正文与扮演）、`planner`（架构与人设）和 `logistics`（变量提取、总结、一致性检查）。槽位未配置时依次回退（`logistics` → `planner` → `main` → `model`）。

```jsonc
// ~/.config/opentrope/opentrope.jsonc（全局）或 ./opentrope.jsonc（项目级）
{
  "providers": {
    "my-relay": {
      "protocol": "openai-compatible",
      "baseURL": "https://relay.example.com/v1",
      "apiKey": "{env:MY_RELAY_API_KEY}",
      "models": { "claude-sonnet-4-5": {}, "deepseek-chat": {} },
    },
  },
  "model": "my-relay/claude-sonnet-4-5",
  "opentrope": {
    "mode": "write",
    "models": {
      "main": "my-relay/claude-sonnet-4-5",
      "planner": "my-relay/claude-sonnet-4-5",
      "logistics": "my-relay/deepseek-chat",
    },
  },
}
```

> [!TIP]
> API 密钥请放在环境变量里（`{env:NAME}`），不要直接写进可能被提交的配置文件。

### 与 OpenCode 相互隔离

OpenTrope 使用自己的配置文件（`opentrope.json` / `opentrope.jsonc`、`.opentrope/`）和自己的 XDG 目录（`~/.config/opentrope`、`~/.local/share/opentrope`、`~/.cache/opentrope`、`~/.local/state/opentrope`），不会读写本机已有 OpenCode 的 `opencode.json` 或数据。每个目录都可以用 `OPENTROPE_CONFIG_DIR`、`OPENTROPE_DATA_DIR`、`OPENTROPE_CACHE_DIR` 和 `OPENTROPE_STATE_DIR` 覆盖。

## 链接

- 源码与问题反馈：https://github.com/opentrope/opentrope
- 官网与文档：https://opentrope.com/zh/

## 参与贡献

欢迎贡献。仓库结构、分支模型和约定见 [AGENTS.md](./AGENTS.md)。社区规范（贡献指南、行为准则、安全策略）继承自组织仓库 [opentrope/.github](https://github.com/opentrope/.github)。

安全问题请按组织安全策略私下报告，不要发在公开 Issue 里。

## 致谢

OpenTrope 建立在以下项目之上。完整的许可证文本与版权声明见 [NOTICE](./NOTICE)。

| 项目                                                     | 协议     | OpenTrope 如何使用                                                                               |
| -------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------ |
| OpenCode（`anomalyco/opencode`）                         | MIT      | Agent 运行时、TUI、服务端与插件底座。OpenTrope 是它的分支，上游包保留原有的 `@opencode/*` 名称。 |
| oh-story-claudecode（`zenstory-ai/oh-story-claudecode`） | MIT      | 网文写作方法论、技能、流派包与子 Agent 分工，改编为内置工作流。                                  |
| SillyTavern（`SillyTavern/SillyTavern`）                 | AGPL-3.0 | 角色卡、World Info、预设与正则的行为逻辑，移植到 `packages/tavern-compat`。                      |

OpenTrope 是独立的社区项目，与 OpenCode、oh-story、SillyTavern 团队没有隶属或背书关系。

## 许可证

[GNU Affero 通用公共许可证 v3.0（仅此版本）](./LICENSE)（`AGPL-3.0-only`）。如果你把修改后的版本作为网络服务运行，AGPL 要求你向该服务的用户提供对应源码。
