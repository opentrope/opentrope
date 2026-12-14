/** @jsxImportSource @opentui/solid */
import { tr, type PrimaryMode, type StoryLocale } from "@opentrope/tui-story"
import { useLocale } from "../../config"
import { useOptionalLocal } from "../../context/local"
import { DialogSelect, type DialogSelectOption } from "../../ui/dialog-select"
import { useDialog } from "../../ui/dialog"

export type SelectableMode = PrimaryMode | "build"

export function DialogModePicker(props: {
  readonly currentMode?: string
  readonly locale?: StoryLocale
  readonly onSelect: (mode: SelectableMode) => void
}) {
  const dialog = useDialog()
  const hostLocale = useLocale()
  const local = useOptionalLocal()
  const locale = () => props.locale ?? hostLocale()
  const activeMode = () => local?.agent.current()?.id ?? props.currentMode

  const options = (): DialogSelectOption<SelectableMode>[] => [
    {
      value: "plan",
      title: tr(locale(), "Plan — Outline & worldbuilding", "Plan · 策划排纲"),
      description: tr(
        locale(),
        "Edit 设定/**, 大纲/**, .opentrope/**; manuscript prose under 正文/** is read-only",
        "可编辑设定与大纲；正文/ 目录物理只读保护",
      ),
      footer: activeMode() === "plan" ? tr(locale(), "active", "当前") : undefined,
      onSelect: () => {
        props.onSelect("plan")
        dialog.clear()
      },
    },
    {
      value: "write",
      title: tr(locale(), "Write — Manuscript prose", "Write · 正文落盘"),
      description: tr(
        locale(),
        "Draft and edit chapters under 正文/** with live variable & summary tracking",
        "撰写与润色正文/ 章节，同步追踪动态变量与分层摘要",
      ),
      footer: activeMode() === "write" ? tr(locale(), "active", "当前") : undefined,
      onSelect: () => {
        props.onSelect("write")
        dialog.clear()
      },
    },
    {
      value: "tavern",
      title: tr(locale(), "Tavern — Branch roleplay theater", "Tavern · 剧场推演"),
      description: tr(
        locale(),
        "Interactive CoW branch roleplay with swipes & lorebooks without mutating 正文/**",
        "独立分支试戏与多开重骰，不直接修改正文/ 书稿",
      ),
      footer: activeMode() === "tavern" ? tr(locale(), "active", "当前") : undefined,
      onSelect: () => {
        props.onSelect("tavern")
        dialog.clear()
      },
    },
    {
      value: "build",
      title: tr(locale(), "Build — Engineering (preset-free)", "Build · 工程模式（无预设）"),
      description: tr(
        locale(),
        "Coding and tool workflows isolated from creative story presets",
        "代码开发与工具任务，默认隔离创作预设与文风",
      ),
      footer: activeMode() === "build" ? tr(locale(), "active", "当前") : undefined,
      onSelect: () => {
        props.onSelect("build")
        dialog.clear()
      },
    },
  ]

  return (
    <DialogSelect<SelectableMode>
      title={tr(locale(), "Switch Mode", "切换模式")}
      description={tr(
        locale(),
        "Choose a writing mode (Shift+Tab cycles plan / write / tavern)",
        "选择当前创作模式（Shift+Tab 可在 plan / write / tavern 间轮换）",
      )}
      options={options()}
      current={activeMode() as SelectableMode | undefined}
      renderFilter={false}
    />
  )
}
