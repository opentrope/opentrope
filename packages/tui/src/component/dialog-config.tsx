import {
  createOpenTropeClient,
  type BuildPresetModeDto,
  type OpenTropeSettingsDto,
  type SettlementModeDto,
} from "@opencode/core/opentrope/contract"
import { createMemo, createSignal, onMount, useContext } from "solid-js"
import { useConfig, useNewDesigns } from "../config"
import { useRichMedia } from "../config/flag"
import { ClientContext } from "../context/client"
import { DataContext } from "../context/data"
import { Keymap } from "../context/keymap"
import { LocationContext } from "../context/location"
import { useThemes } from "../context/theme"
import { DialogOpenTropeConfig } from "../feature-plugins/story/dialog-opentrope-config"
import { DialogPresetStudio } from "../feature-plugins/story/dialog-preset-studio"
import { translateSettingMeta, translateSettingValue } from "../feature-plugins/story/i18n"
import { setTuiLocaleExplicit } from "../feature-plugins/story/state"
import { useDialog, type DialogContext } from "../ui/dialog"
import { DialogSelect, DialogSelectChoice } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import { DialogThemeList } from "./dialog-theme-list"

type Setting = {
  title: string
  category: string
  path: string[]
  /** Shown below the list while the setting is selected, under the "new-designs" experiment. */
  description: string
  default: unknown
  /** The default under the `rich_media` flag, when it differs. */
  richMediaDefault?: unknown
  values?: readonly unknown[]
  labels?: readonly string[]
  step?: number
  min?: number
  max?: number
  format?: (value: unknown) => string
  keywords?: readonly string[]
  /** Under the "new-designs" experiment, enter opens this picker instead of cycling. ←/→ still cycle. */
  open?: (dialog: DialogContext, helpers: { readonly dispatchCommand: (id: string) => boolean }) => void
}

export const settings: Setting[] = [
  {
    title: "Theme",
    category: "Appearance",
    path: ["theme", "name"],
    description: "Color theme used across the interface",
    default: "opencode",
    keywords: ["color scheme", "colors"],
    open: (dialog) =>
      dialog.replace(() => (
        <DialogThemeList onClose={() => dialog.replace(() => <DialogConfig current="theme.name" />)} />
      )),
  },
  {
    title: "Color mode",
    category: "Appearance",
    path: ["theme", "mode"],
    description: "Dark or light variant, or follow the system",
    default: "system",
    values: ["system", "dark", "light"],
    keywords: ["dark mode", "light mode", "system theme"],
  },
  {
    title: "Language",
    category: "Appearance",
    path: ["locale"],
    description: "Display language across OpenTrope panels and settings",
    default: "en",
    values: ["en", "zh"],
    labels: ["English", "简体中文"],
    keywords: ["locale", "language", "i18n", "english", "chinese", "中文", "语言"],
  },
  {
    title: "Animations",
    category: "Appearance",
    path: ["animations"],
    description: "Whether spinners and transitions animate",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["motion", "effects"],
  },
  {
    title: "Sidebar",
    category: "Session",
    path: ["session", "sidebar"],
    description: "Whether the sidebar shows when there is room",
    default: "auto",
    values: ["hide", "auto"],
    keywords: ["side panel"],
  },
  {
    title: "Scrollbar",
    category: "Session",
    path: ["session", "scrollbar"],
    description: "Whether a scrollbar is shown next to the chat",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["scroll bar"],
  },
  {
    title: "Scroll on send",
    category: "Session",
    path: ["session", "submit_scroll"],
    description: "Whether sending a prompt jumps to the latest message",
    default: "bottom",
    values: ["bottom", "keep"],
    labels: ["jump to latest", "keep position"],
    keywords: ["submit", "scroll position", "jump to latest", "follow"],
  },
  {
    title: "Thinking",
    category: "Session",
    path: ["session", "thinking"],
    description: "Whether model thinking is shown in the chat",
    default: "hide",
    values: ["hide", "show"],
    keywords: ["reasoning", "chain of thought"],
  },
  {
    title: "Markdown",
    category: "Session",
    path: ["session", "markdown"],
    description: "Whether chat markdown is rendered or shown as source",
    default: "rendered",
    values: ["source", "rendered"],
    keywords: ["syntax", "concealment", "rendering"],
  },
  {
    title: "Tool grouping",
    category: "Session",
    path: ["session", "grouping"],
    description: "Whether consecutive reads and searches are grouped",
    default: "auto",
    values: ["none", "auto"],
    keywords: ["transcript", "messages", "reads", "searches"],
  },
  {
    title: "Verbosity",
    category: "Session",
    path: ["session", "verbosity"],
    description: "How much tool activity is shown in the chat",
    default: "low",
    values: ["low", "medium", "high"],
    keywords: ["detail", "activity", "summary", "transcript"],
  },
  {
    title: "Transcript images",
    category: "Session",
    path: ["session", "image_preview"],
    description: "Whether images are shown in the chat",
    default: false,
    richMediaDefault: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["attachments", "images", "tool output"],
  },
  {
    title: "TPS",
    category: "Session",
    path: ["session", "tps"],
    description: "Whether tokens per second are shown for responses",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["tokens per second", "throughput"],
  },
  {
    title: "New session location",
    category: "Session",
    path: ["session", "new_location"],
    description: "Directory new sessions start in",
    default: "launch",
    values: ["launch", "inherit"],
    labels: ["launch directory", "active session"],
    keywords: ["directory", "cwd", "inherit"],
  },
  {
    title: "Permissions",
    category: "Session",
    path: ["session", "permissions"],
    description: "Whether permission requests ask you or auto accept",
    default: "prompt",
    values: ["prompt", "autoaccept"],
    labels: ["prompt", "auto accept"],
    keywords: ["approve", "accept", "permission requests"],
  },
  {
    title: "Mode",
    category: "Tabs",
    path: ["tabs", "mode"],
    description: "Whether sessions open in tabs",
    default: "auto",
    values: ["off", "on", "auto"],
  },
  {
    title: "Scope",
    category: "Tabs",
    path: ["tabs", "scope"],
    description: "Whether tabs are per directory or shared everywhere",
    default: "cwd",
    values: ["cwd", "global"],
    labels: ["current directory", "global"],
  },
  {
    title: "Layout",
    category: "Tabs",
    path: ["tabs", "layout"],
    description: "Whether tabs run along the top or down the side",
    default: "horizontal",
    values: ["horizontal", "vertical"],
    keywords: ["sidebar", "orientation", "left"],
  },
  {
    title: "Indicators",
    category: "Tabs",
    path: ["tabs", "indicators"],
    description: "Whether tabs show status icons or always numbers",
    default: "status",
    values: ["status", "numbers"],
    labels: ["status icons", "always show numbers"],
    keywords: ["tab numbers", "number mode", "status icons"],
  },
  {
    title: "Layout",
    category: "Diffs",
    path: ["diffs", "view"],
    description: "Whether diffs are side by side or in one column",
    default: "auto",
    values: ["auto", "split", "unified"],
    keywords: ["diff layout", "split diff", "unified diff"],
  },
  {
    title: "Wrapping",
    category: "Diffs",
    path: ["diffs", "wrap"],
    description: "Whether long lines in diffs wrap",
    default: "word",
    values: ["none", "word"],
    keywords: ["diff wrap", "word wrap", "line wrap"],
  },
  {
    title: "File tree",
    category: "Diffs",
    path: ["diffs", "tree"],
    description: "Whether a file tree is shown next to diffs",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["diff files"],
  },
  {
    title: "Single patch",
    category: "Diffs",
    path: ["diffs", "single"],
    description: "Whether diffs show one file at a time",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["one file", "selected file"],
  },
  {
    title: "Scroll speed",
    category: "Input",
    path: ["scroll", "speed"],
    description: "How far each scroll step moves",
    default: 3,
    step: 0.25,
    min: 0.25,
    max: 10,
    format: (value) => Number(value).toFixed(2),
    keywords: ["scrolling"],
  },
  {
    title: "Acceleration",
    category: "Input",
    path: ["scroll", "acceleration"],
    description: "Whether scrolling speeds up the faster you scroll",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["scroll acceleration"],
  },
  {
    title: "Mouse",
    category: "Input",
    path: ["mouse"],
    description: "Whether the interface responds to the mouse",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["mouse capture"],
  },
  {
    title: "Editor context",
    category: "Input",
    path: ["prompt", "editor"],
    description: "Whether your editor's selection is added to prompts",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["file context", "prompt context", "editor selection"],
  },
  {
    title: "Large pastes",
    category: "Input",
    path: ["prompt", "paste"],
    description: "Whether large pastes are summarized or shown in full",
    default: "compact",
    values: ["compact", "full"],
    keywords: ["paste summary", "clipboard", "pasted content"],
  },
  {
    title: "Image previews",
    category: "Input",
    path: ["prompt", "image_preview"],
    description: "Whether attached images are previewed in the prompt",
    default: false,
    richMediaDefault: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["attachments", "clipboard", "images", "prompt"],
  },
  {
    title: "Shortcut hints",
    category: "Input",
    path: ["prompt", "hints"],
    description: "Whether agent and command shortcuts are shown under the prompt",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["footer hints", "keybind hints", "tab agents", "ctrl+p commands", "prompt"],
  },
  {
    title: "Leader timeout",
    category: "Input",
    path: ["leader", "timeout"],
    description: "How long the leader key waits for the next key",
    default: 2000,
    step: 250,
    min: 250,
    max: 10000,
    format: (value) => `${value} ms`,
    keywords: ["leader key", "shortcut timeout"],
  },
  {
    title: "Notifications",
    category: "Alerts",
    path: ["attention", "notifications"],
    description: "Whether to notify when a session needs attention",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["system notifications", "desktop notifications", "alerts"],
  },
  {
    title: "Sounds",
    category: "Alerts",
    path: ["attention", "sound"],
    description: "Whether a sound plays when a session needs attention",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["audio", "sound effects", "alerts"],
  },
  {
    title: "Volume",
    category: "Alerts",
    path: ["attention", "volume"],
    description: "Volume of alert sounds",
    default: 0.4,
    step: 0.1,
    min: 0,
    max: 1,
    format: (value) => `${Math.round(Number(value) * 100)}%`,
    keywords: ["sound volume", "audio volume"],
  },
  {
    title: "Release highlights",
    category: "Alerts",
    path: ["highlights"],
    description: "Whether release highlights are shown after an update",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["what's new", "changelog", "release notes"],
  },
  {
    title: "Window title",
    category: "Terminal",
    path: ["terminal", "title"],
    description: "Whether the window title shows the current session",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["terminal title", "tab title"],
  },
  {
    title: "Copy behavior",
    category: "Terminal",
    path: ["terminal", "copy"],
    description: "Whether selecting text copies it",
    default: process.platform === "win32" ? "manual" : "select",
    values: ["manual", "select"],
    keywords: ["selection", "clipboard"],
  },
  {
    title: "Build preset",
    category: "OpenTrope",
    path: ["opentrope", "build_preset"],
    description: "Whether engineering Build mode mounts creative style/presets (off by default)",
    default: "off",
    values: ["off", "light", "full"],
    keywords: ["opentrope", "build", "preset", "style"],
  },
  {
    title: "Settlement",
    category: "OpenTrope",
    path: ["opentrope", "settlement"],
    description: "How story variables settle after each turn (auto, inline-only, or off)",
    default: "auto",
    values: ["auto", "inline-only", "off"],
    keywords: ["opentrope", "settlement", "variables", "mvu", "结算", "变量"],
  },
  {
    title: "Subscription logins (exp.)",
    category: "OpenTrope",
    path: ["opentrope", "experimental", "subscription_logins"],
    description: "Enable experimental third-party subscription OAuth flows (ToS risk)",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["opentrope", "oauth", "copilot", "claude", "grok", "go"],
  },
  {
    title: "Show advanced commands",
    category: "OpenTrope",
    path: ["show_advanced_commands"],
    description: "Show advanced upstream coding commands (/mcps, /terminal, /worktrees, /usage, /pair) in palette and slash list",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["opentrope", "advanced", "commands", "mcp", "terminal", "worktrees", "usage", "pair", "高级命令"],
  },
  {
    title: "Providers & Models Hub",
    category: "OpenTrope",
    path: ["opentrope", "config_hub"],
    description: "Manage signed-in integrations, custom gateways, model slots, and preset bindings",
    default: "",
    format: () => "open →",
    keywords: ["opentrope", "providers", "hub", "slots", "preset bindings", "gateway", "渠道", "模型"],
    open: (dialog, helpers) => {
      if (helpers.dispatchCommand("opentrope.config.open")) return
      dialog.replace(() => <DialogOpenTropeConfig />)
    },
  },
  {
    title: "Preset Studio",
    category: "OpenTrope",
    path: ["opentrope", "preset_studio"],
    description: "Manage 4-mode preset blocks, regex scripts, worldbooks, and style guide sections",
    default: "",
    format: () => "open →",
    keywords: ["opentrope", "preset studio", "overlays", "style guide", "预设工坊"],
    open: (dialog, helpers) => {
      if (helpers.dispatchCommand("opentrope.studio.open")) return
      dialog.replace(() => <DialogPresetStudio />)
    },
  },
  {
    title: "Developer tools",
    category: "Debug",
    path: ["debug", "devtools"],
    description: "Whether the developer tools bar is shown",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["debug bar", "developer tools"],
  },
]

export function settingID(setting: Setting) {
  return setting.path.join(".")
}

export function DialogConfig(props: { current?: string }) {
  const config = useConfig()
  const newDesigns = useNewDesigns()
  const richMedia = useRichMedia()
  const dialog = useDialog()
  const keymap = Keymap.use()
  const keymapCommands = Keymap.useCommands()
  const toast = useToast()
  const themes = useThemes()
  const clientCtx = useContext(ClientContext)
  const locationCtx = useContext(LocationContext)
  const dataCtx = useContext(DataContext)
  const effectiveDir = locationCtx?.current?.directory ?? locationCtx?.ref?.directory ?? dataCtx?.location.default().directory
  const otClient = clientCtx?.url
    ? createOpenTropeClient({
        baseUrl: clientCtx.url,
        headers: clientCtx.headers,
        defaultDir: effectiveDir,
      })
    : undefined
  const [otSettings, setOtSettings] = createSignal<OpenTropeSettingsDto>({
    build_preset: "off",
    locale: "en",
    settlement: "auto",
    experimental: { subscription_logins: false },
  })
  onMount(() => {
    if (!otClient) return
    void otClient
      .getConfigSettings({ dir: effectiveDir })
      .then((res) => setOtSettings(res.effective))
      .catch(() => {})
  })
  const current = Math.max(
    0,
    settings.findIndex((setting) => settingID(setting) === props.current),
  )
  const [selected, setSelected] = createSignal(current)
  const [saving, setSaving] = createSignal(false)

  const value = (setting: Setting) => {
    if (setting.path[0] === "opentrope") {
      if (setting.path[1] === "build_preset") return otSettings().build_preset
      if (setting.path[1] === "settlement") return otSettings().settlement
      if (setting.path[1] === "experimental" && setting.path[2] === "subscription_logins") {
        return otSettings().experimental.subscription_logins
      }
      return setting.default
    }
    const current = setting.path.reduce<unknown>((result, key) => {
      if (!result || typeof result !== "object") return undefined
      return (result as Record<string, unknown>)[key]
    }, config.data)
    // The theme context resolves aliases and missing themes, so it names what is actually shown.
    if (setting.path.join(".") === "theme.name") return themes.selected
    return current ?? (richMedia() && "richMediaDefault" in setting ? setting.richMediaDefault : setting.default)
  }
  const values = (setting: Setting) =>
    setting.path.join(".") === "theme.name"
      ? Object.keys(themes.all()).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
      : setting.values
  const locale = () => config.data.locale
  const isZh = () => locale() === "zh"
  const display = (setting: Setting) => {
    const current = value(setting)
    const id = settingID(setting)
    if (setting.format) {
      return translateSettingValue(id, current, setting.format(current), locale())
    }
    const index = setting.values?.indexOf(current)
    const fallback = index === undefined || index < 0 ? String(current) : (setting.labels?.[index] ?? String(current))
    return translateSettingValue(id, current, fallback, locale())
  }
  const options = createMemo(() =>
    settings.map((setting, index) => {
      const meta = translateSettingMeta(
        {
          id: settingID(setting),
          title: setting.title,
          category: setting.category,
          description: setting.description,
          keywords: setting.keywords,
        },
        locale(),
      )
      return {
        title: meta.title,
        category: meta.category,
        searchText: meta.searchText,
        footer: newDesigns() ? (
          <DialogSelectChoice value={display(setting)} active={selected() === index} open={setting.open !== undefined} />
        ) : (
          display(setting)
        ),
        footerOverhang: newDesigns() ? 2 : undefined,
        detail: newDesigns() ? meta.description : undefined,
        value: index,
      }
    }),
  )

  async function change(direction: number, index = selected()) {
    if (saving()) return
    const setting = settings[index]
    const current = value(setting)
    const choices = values(setting)
    if (!choices && setting.step === undefined) return
    const next = choices
      ? choices[(choices.indexOf(current) + direction + choices.length) % choices.length]
      : Math.min(setting.max!, Math.max(setting.min!, Number(current) + direction * setting.step!))
    if (next === current) return
    setSaving(true)

    if (setting.path[0] === "opentrope") {
      if (!otClient) {
        toast.show({
          variant: "error",
          message: isZh() ? "OpenTrope 服务端暂不可用" : "OpenTrope server endpoint is unavailable",
        })
        setSaving(false)
        return
      }
      const req =
        setting.path[1] === "build_preset"
          ? { dir: effectiveDir, scope: "global" as const, build_preset: next as BuildPresetModeDto }
          : setting.path[1] === "settlement"
            ? { dir: effectiveDir, scope: "global" as const, settlement: next as SettlementModeDto }
            : {
                dir: effectiveDir,
                scope: "global" as const,
                experimental: { subscription_logins: Boolean(next) },
              }
      await otClient
        .updateConfigSettings(req)
        .then((res) => {
          setOtSettings(res.effective)
          if (dataCtx) {
            const ref = locationCtx?.ref ?? dataCtx.location.default()
            void dataCtx.location.config.sync(ref)
          }
        })
        .catch(toast.error)
        .finally(() => setSaving(false))
      return
    }

    await config
      .update((draft) => {
        const parent = setting.path.slice(0, -1).reduce<Record<string, unknown>>((result, key) => {
          if (!result[key] || typeof result[key] !== "object") result[key] = {}
          return result[key] as Record<string, unknown>
        }, draft)
        parent[setting.path.at(-1)!] = next
      })
      .then(() => {
        if (setting.path[0] === "locale") {
          setTuiLocaleExplicit(true)
        }
      })
      .catch(toast.error)
      .finally(() => setSaving(false))
  }

  const dispatchCommand = (id: string) => {
    if (!keymapCommands().some((command) => command.id === id)) return false
    keymap.dispatch(id)
    return true
  }

  return (
    <DialogSelect
      title={isZh() ? "设置" : "Settings"}
      searchInTitle
      titlePlaceholder={isZh() ? "搜索设置项" : "Search settings"}
      options={options()}
      // Under new designs the opening setting is focused without the current-item marker; changing a value keeps the
      // selection where it is.
      current={newDesigns() ? undefined : current}
      focusTarget={newDesigns() ? current : undefined}
      preserveSelection={newDesigns()}
      filterThreshold={0.7}
      onMove={(option) => setSelected(option.value)}
      onSelect={(option) => {
        const setting = settings[option.value]
        if ((newDesigns() || (!setting.values && setting.step === undefined)) && setting.open) {
          return setting.open(dialog, { dispatchCommand })
        }
        void change(1, option.value)
      }}
      footerHints={newDesigns() ? [] : [{ title: isZh() ? "切换" : "change", label: "←/→" }]}
      bindings={[
        {
          bind: "left",
          title: "Previous value",
          group: "Settings",
          run: () => void change(-1),
        },
        {
          bind: "right",
          title: "Next value",
          group: "Settings",
          run: () => void change(1),
        },
      ]}
    />
  )
}
