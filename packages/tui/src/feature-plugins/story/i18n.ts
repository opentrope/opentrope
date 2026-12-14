// Simplified Chinese render-time localization for OpenTrope TUI command palette,
// slash autocomplete, and Settings rows without mutating upstream strings.
// Unified Chinese terminology: 工作台, 预设工坊, 渠道与模型中心, 楼层与分支, 模式.

import type { StoryLocale } from "@opentrope/tui-story"

const COMMAND_GROUP_ZH: Readonly<Record<string, string>> = {
  Suggested: "推荐",
  Session: "会话",
  Agent: "模式与模型",
  Integration: "渠道集成",
  System: "系统",
  OpenTrope: "OpenTrope",
  Plugins: "插件",
  Prompt: "输入",
  Diff: "差异对比",
  Terminal: "终端",
  Stats: "统计",
  Settings: "设置",
}

const COMMAND_TITLE_ZH: Readonly<Record<string, string>> = {
  "command.palette.show": "打开命令面板",
  "session.list": "切换会话",
  "session.new": "新建会话",
  "session.clear": "清空当前会话",
  "open.menu": "打开最近会话或项目",
  "session.tab.next": "下一个标签页",
  "session.tab.previous": "上一个标签页",
  "session.tab.next_unread": "下一个未读标签页",
  "session.tab.previous_unread": "上一个未读标签页",
  "session.tab.close": "关闭当前标签页",
  "session.tab.reopen": "重新打开已关闭标签页",
  "session.rename": "重命名会话",
  "session.timeline": "跳转至历史消息",
  "session.find": "在会话中搜索",
  "session.fork": "分叉当前会话",
  "session.compact": "压缩会话上下文",
  "session.undo": "撤销上一条消息",
  "session.redo": "重做消息",
  "session.toggle.thinking": "切换思考过程显示",
  "session.toggle.scrollbar": "切换会话滚动条",
  "session.toggle.exploration_grouping": "切换工具调用分组",
  "session.verbosity.cycle": "切换消息详细程度",
  "session.messages_last_user": "跳转至上一条用户消息",
  "session.message.next": "下一条消息",
  "session.message.previous": "上一条消息",
  "session.message.user.next": "下一条用户消息",
  "session.message.user.previous": "上一条用户消息",
  "messages.copy": "复制上一条回复",
  "session.copy.id": "复制会话 ID",
  "session.copy": "复制会话记录",
  "session.export": "导出会话记录",
  "session.sidebar.toggle": "切换会话侧栏",
  "session.background": "将阻塞工具转入后台",
  "session.child.first": "切换子代理选择器",
  "session.media.view": "查看会话媒体",
  "session.queued_prompts": "管理排队提示词",
  "session.parent": "返回父会话",
  "session.cd": "切换工作目录",
  "session.move": "管理工作树 (Worktrees)",
  "session.aside": "发起旁白提问 (/btw)",
  "session.terminal": "切换终端面板",
  "terminal.toggle": "切换终端面板",
  "terminal.select": "选择终端",
  "terminal.close": "关闭终端面板",
  "model.list": "切换模型",
  "model.cycle_recent": "切换至下一个最近模型",
  "model.cycle_recent_reverse": "切换至上一个最近模型",
  "model.cycle_favorite": "切换至下一个收藏模型",
  "model.cycle_favorite_reverse": "切换至上一个收藏模型",
  "agent.list": "切换模式 / 代理",
  "agent.cycle": "轮换模式",
  "agent.cycle.reverse": "反向轮换模式",
  "variant.cycle": "切换思考档位",
  "variant.list": "选择模型思考档位",
  "provider.connect": "打开渠道与模型中心",
  "usage.show": "查看用量限额",
  "mcp.list": "管理 MCP 服务",
  "opentrope.highlights": "查看版本更新亮点",
  "opentrope.settings": "打开设置",
  "opentrope.status": "查看运行状态",
  "opentrope.update": "更新 OpenTrope",
  "opentrope.debug": "查看调试信息",
  "opentrope.about": "关于 OpenTrope",
  "server.pair": "配对网页端 / 移动设备",
  "service.restart": "重启后台服务",
  "location.reload": "重载配置",
  "theme.switch": "切换配色主题",
  "theme.switch_mode": "切换明暗外观模式",
  "theme.mode.lock": "锁定或解锁主题明暗",
  "help.show": "查看快捷键与帮助",
  "docs.open": "打开官方文档",
  "app.exit": "退出程序",
  "app.debug": "切换调试面板",
  "app.console": "切换开发者控制台",
  "terminal.suspend": "挂起终端",
  "terminal.title.toggle": "切换终端窗口标题",
  "app.toggle.animations": "切换界面动画",
  "app.toggle.file_context": "切换编辑器上下文",
  "app.toggle.diffwrap": "切换差异自动换行",
  "app.toggle.paste_summary": "切换长文本粘贴折叠",
  "prompt.editor": "在外部编辑器中撰写",
  "prompt.skills": "打开技能选择器",
  "prompt.stash": "暂存当前输入",
  "prompt.stash.pop": "取出最近暂存输入",
  "prompt.stash.list": "查看暂存输入列表",
  "diff.open": "打开差异对比视图",
  "plugins.list": "管理插件",
  "stats.open": "查看统计信息",
}

const SETTING_CATEGORY_ZH: Readonly<Record<string, string>> = {
  Appearance: "外观",
  Session: "会话",
  Tabs: "标签页",
  Diffs: "差异对比",
  Input: "输入",
  Alerts: "提醒",
  Terminal: "终端",
  OpenTrope: "OpenTrope",
  Debug: "调试",
}

const SETTING_META_ZH: Readonly<Record<string, { readonly title: string; readonly description: string }>> = {
  "theme.name": { title: "配色主题", description: "界面使用的颜色主题" },
  "theme.mode": { title: "明暗模式", description: "深色、浅色或跟随终端系统" },
  locale: { title: "界面语言", description: "切换 OpenTrope 界面、工作台与配置的显示语言" },
  animations: { title: "界面动画", description: "是否启用加载指示器与过渡动画" },
  "session.sidebar": { title: "会话侧栏", description: "宽度充足时是否自动显示会话侧栏" },
  "session.scrollbar": { title: "滚动条", description: "是否在对话区域旁显示滚动条" },
  "session.submit_scroll": { title: "发送后滚动", description: "发送消息后跳转至最新内容或保持当前位置" },
  "session.thinking": { title: "思考过程", description: "是否在对话中显示模型思考内容" },
  "session.markdown": { title: "Markdown 渲染", description: "对话内容以渲染样式或源码形式显示" },
  "session.grouping": { title: "工具调用分组", description: "是否自动合并连续的文件读取与搜索调用" },
  "session.verbosity": { title: "输出详细度", description: "控制对话中展示的工具执行细节量" },
  "session.image_preview": { title: "对话图片预览", description: "是否在对话记录中直接预览图片" },
  "session.tps": { title: "生成速度 (TPS)", description: "回复流式生成时是否显示每秒 token 数" },
  "session.new_location": { title: "新会话目录", description: "新建会话时使用的默认工作目录" },
  "session.permissions": { title: "操作权限", description: "工具执行权限是每次询问还是自动允许" },
  "tabs.mode": { title: "标签页模式", description: "是否使用多标签页管理会话" },
  "tabs.scope": { title: "标签页作用域", description: "按目录隔离标签页或全局共享" },
  "tabs.layout": { title: "标签页布局", description: "标签栏显示在顶部或左侧边栏" },
  "tabs.indicators": { title: "标签页指示器", description: "标签显示状态图标或始终显示编号" },
  "diffs.view": { title: "差异布局", description: "差异对比使用双栏、单栏或自动布局" },
  "diffs.wrap": { title: "差异自动换行", description: "差异视图中的长行是否自动换行" },
  "diffs.tree": { title: "差异文件树", description: "差异视图旁是否显示变更文件树" },
  "diffs.single": { title: "单文件差异", description: "是否一次仅展示当前选中文件的差异" },
  "scroll.speed": { title: "滚动速度", description: "每次滚轮滚动移动的行数" },
  "scroll.acceleration": { title: "滚动加速", description: "连续快速滚动时是否自动加速" },
  mouse: { title: "鼠标支持", description: "是否响应终端鼠标点击与滚轮事件" },
  "prompt.editor": { title: "编辑器选区上下文", description: "是否将外部编辑器选中内容附加到提示词" },
  "prompt.paste": { title: "长文本粘贴", description: "大段粘贴文本显示为折叠摘要或完整内容" },
  "prompt.image_preview": { title: "输入框图片预览", description: "是否在输入框上方预览附件图片" },
  "prompt.hints": { title: "底部快捷键提示", description: "是否在输入框下方显示模式与命令快捷键提示" },
  "leader.timeout": { title: "引导键超时", description: "按下引导键（ctrl+x）后等待下一按键的时间" },
  "attention.notifications": { title: "桌面通知", description: "会话需要关注或完成时发送系统通知" },
  "attention.sound": { title: "提示音效", description: "会话需要关注时播放提示音" },
  "attention.volume": { title: "提示音量", description: "提醒音效的播放音量" },
  highlights: { title: "更新亮点提示", description: "版本更新后是否自动展示更新亮点" },
  "terminal.title": { title: "终端窗口标题", description: "是否同步更新终端标题栏为当前会话名" },
  "terminal.copy": { title: "选中复制行为", description: "选中文本后自动复制或手动复制" },
  "opentrope.build_preset": {
    title: "Build 模式预设",
    description: "工程向 Build 模式是否挂载写作预设与文风（默认关闭）",
  },
  "opentrope.settlement": {
    title: "变量结算模式",
    description: "每轮创作后动态变量的结算方式（自动 / 仅内联标签 / 关闭）",
  },
  "opentrope.experimental.subscription_logins": {
    title: "订阅登录（实验）",
    description: "启用第三方订阅 OAuth 登录（存在封号 / ToS 风险）",
  },
  show_advanced_commands: {
    title: "显示高级命令",
    description: "在命令面板和斜杠列表中显示上游高级开发命令（/mcps、/terminal、/worktrees 等）",
  },
  "opentrope.config_hub": {
    title: "渠道与模型中心",
    description: "管理已登录集成、自定义网关、模型槽位与预设绑定",
  },
  "opentrope.preset_studio": {
    title: "预设工坊",
    description: "管理 4 档无损预设开关、正则脚本、世界书路线与文风章节",
  },
  "debug.devtools": { title: "开发者工具栏", description: "是否显示底部开发者调试栏" },
}

const VALUE_LABEL_ZH: Readonly<Record<string, string>> = {
  off: "关闭",
  on: "开启",
  auto: "自动",
  system: "跟随系统",
  dark: "深色",
  light: "浅色",
  hide: "隐藏",
  show: "显示",
  none: "无",
  source: "源码",
  rendered: "渲染",
  low: "简洁",
  medium: "标准",
  high: "详细",
  "jump to latest": "跳转最新",
  "keep position": "保持位置",
  "launch directory": "启动目录",
  "active session": "当前会话目录",
  prompt: "每次询问",
  "auto accept": "自动允许",
  "current directory": "当前目录",
  global: "全局",
  horizontal: "顶部横排",
  vertical: "左侧竖排",
  "status icons": "状态图标",
  "always show numbers": "始终显示编号",
  split: "双栏并排",
  unified: "单栏统一",
  word: "按词换行",
  compact: "折叠摘要",
  full: "完整",
  manual: "手动复制",
  select: "选中即复制",
  "inline-only": "仅内联标签",
  "open →": "打开 →",
}

export function translateCommandGroup(group: string | undefined, locale: StoryLocale): string | undefined {
  if (!group || locale !== "zh") return group
  return COMMAND_GROUP_ZH[group] ?? group
}

export function translateCommandTitle(
  id: string | undefined,
  fallbackTitle: string | undefined,
  locale: StoryLocale,
): string {
  const base = fallbackTitle ?? id ?? ""
  if (locale !== "zh" || !id) return base
  return COMMAND_TITLE_ZH[id] ?? base
}

export function translateSlashDescription(
  id: string | undefined,
  description: string | undefined,
  title: string | undefined,
  locale: StoryLocale,
): string | undefined {
  if (locale !== "zh") return description ?? title
  if (id && COMMAND_TITLE_ZH[id]) return COMMAND_TITLE_ZH[id]
  return description ?? title
}

export function translateSettingMeta(
  setting: {
    readonly id: string
    readonly title: string
    readonly category: string
    readonly description: string
    readonly keywords?: readonly string[]
  },
  locale: StoryLocale,
): {
  readonly title: string
  readonly category: string
  readonly description: string
  readonly searchText: string
} {
  if (locale !== "zh") {
    return {
      title: setting.title,
      category: setting.category,
      description: setting.description,
      searchText: setting.keywords?.join(" ") ?? "",
    }
  }
  const meta = SETTING_META_ZH[setting.id]
  const category = SETTING_CATEGORY_ZH[setting.category] ?? setting.category
  const title = meta?.title ?? setting.title
  const description = meta?.description ?? setting.description
  const searchParts = [setting.title, setting.category, ...(setting.keywords ?? [])]
  return {
    title,
    category,
    description,
    searchText: searchParts.join(" "),
  }
}

export function translateSettingValue(
  settingId: string,
  rawValue: unknown,
  fallbackLabel: string,
  locale: StoryLocale,
): string {
  if (locale !== "zh") return fallbackLabel
  if (settingId === "locale") return fallbackLabel
  if (settingId === "opentrope.build_preset") {
    if (rawValue === "off") return "关闭"
    if (rawValue === "light") return "轻量"
    if (rawValue === "full") return "完整"
  }
  return VALUE_LABEL_ZH[fallbackLabel] ?? fallbackLabel
}
