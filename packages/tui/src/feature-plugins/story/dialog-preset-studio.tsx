import {
  PresetStudio,
  tr,
  type StoryLocale,
  type SwitchPanelController,
} from "@opentrope/tui-story"
import { createMemo, onMount, Show } from "solid-js"
import { useLocale } from "../../config"
import { useTheme } from "../../context/theme"
import { DialogHeader, DialogLayout, useDialog } from "../../ui/dialog"
import { adaptHostThemeToStoryPalette } from "./state"

export function DialogPresetStudio(props: {
  readonly controller?: SwitchPanelController
  readonly dir?: string
  readonly presetId?: string
  readonly locale?: StoryLocale
}) {
  const dialog = useDialog()
  const hostTheme = useTheme()
  const hostLocale = useLocale()
  const locale = () => props.locale ?? hostLocale()

  onMount(() => {
    dialog.setSize("xlarge")
  })

  const storyPalette = createMemo(() => adaptHostThemeToStoryPalette(hostTheme))

  return (
    <DialogLayout
      header={<DialogHeader title={tr(locale(), "Preset Studio", "预设工坊")} />}
      footer={{
        actions: {
          primary: [
            { title: tr(locale(), "navigate", "移动"), key: "↑/↓" },
            { title: tr(locale(), "toggle", "切换"), key: "space" },
            { title: tr(locale(), "tabs", "切页"), key: "1-4/tab" },
          ],
          secondary: [
            { title: tr(locale(), "mode", "模式"), key: "m" },
            { title: tr(locale(), "greetings", "开场白"), key: "←/→" },
            { title: tr(locale(), "global", "全局默认"), key: "g" },
            { title: tr(locale(), "reset", "重置"), key: "r" },
            { title: tr(locale(), "close", "关闭"), key: "esc" },
          ],
        },
      }}
    >
      <Show
        when={props.controller}
        fallback={
          <box flexDirection="column" gap={1} paddingTop={1} paddingBottom={1}>
            <text fg={storyPalette().textPrimary}>
              {tr(
                locale(),
                "Preset Studio requires an active story workspace runtime.",
                "预设工坊需要在已加载的故事工作区运行环境中打开。",
              )}
            </text>
            <text fg={storyPalette().textMuted}>
              {tr(
                locale(),
                "Open a story project or import a preset first, then run /studio.",
                "请先进入故事项目或导入预设，再通过 /studio 打开预设工坊。",
              )}
            </text>
          </box>
        }
      >
        {(ctrl) => (
          <PresetStudio
            controller={ctrl()}
            theme={storyPalette()}
            locale={locale()}
            onClose={() => dialog.clear()}
          />
        )}
      </Show>
    </DialogLayout>
  )
}
