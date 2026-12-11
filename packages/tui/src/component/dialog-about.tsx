import { Global } from "@opencode/util/global"
import { createMemo, For } from "solid-js"
import { Keymap } from "../context/keymap"
import { useTuiApp } from "../context/runtime"
import { useTheme } from "../context/theme"
import { DialogHeader, DialogLayout, useDialog } from "../ui/dialog"

export function DialogAbout() {
  const theme = useTheme().surface("dialog")
  const dialog = useDialog()
  const app = useTuiApp()

  dialog.setSize("medium")

  const entries = createMemo(() => [
    { label: "Product", value: "OpenTrope" },
    { label: "Version", value: `${app.version} (${app.channel})` },
    { label: "Homepage", value: "https://opentrope.com" },
    { label: "Source", value: "https://github.com/opentrope/opentrope" },
    { label: "License", value: "AGPL-3.0-only" },
    { label: "Config", value: Global.Path.config },
    { label: "Auto-update", value: "Disabled (upstream OpenCode auto-update off)" },
  ])

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "return", title: "Close about", group: "Dialog", run: () => dialog.clear() },
      { bind: "escape", title: "Close about", group: "Dialog", run: () => dialog.clear() },
    ],
  }))

  return (
    <DialogLayout
      header={<DialogHeader title="About OpenTrope" description="AI-native creative writing & Tavern studio" />}
      footer={{ actions: { primary: [{ title: "ok", key: "enter", onTrigger: () => dialog.clear() }] } }}
    >
      <For each={entries()}>
        {(entry) => (
          <box flexDirection="row" gap={1}>
            <text flexShrink={0} fg={theme.text.muted}>
              {entry.label.padEnd(12)}
            </text>
            <text fg={theme.text.base} wrapMode="word">
              {entry.value}
            </text>
          </box>
        )}
      </For>
    </DialogLayout>
  )
}
