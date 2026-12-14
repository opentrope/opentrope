/** @jsxImportSource @opentui/solid */
import {
  createOpenTropeClient,
  type ConfigPresetBindingsResponse,
  type ConfigSettingsResponse,
  type ConfigSlotsResponse,
  type StoryStateSnapshotResponse,
} from "@opencode/core/opentrope/contract"
import { matchPresetBinding, slotForAgent } from "@opencode/core/opentrope/slots"
import { tr, type StoryLocale, type StorySyncStatus } from "@opentrope/tui-story"
import { createMemo, createSignal, For, Match, onMount, Show, Switch, useContext } from "solid-js"
import { useLocale } from "../../config"
import { ClientContext } from "../../context/client"
import { DataContext } from "../../context/data"
import { useOptionalLocal } from "../../context/local"
import { LocationContext } from "../../context/location"
import { useTheme } from "../../context/theme"
import { DialogHeader, DialogLayout, useDialog } from "../../ui/dialog"
import { extractOpenTropeConfig, getStorySyncError, getStorySyncStatus } from "./state"

function formatModeLabel(mode: string, locale: StoryLocale): string {
  if (mode === "plan") return tr(locale, "plan (Outline & worldbuilding · prose read-only)", "plan（策划排纲 · 正文只读）")
  if (mode === "write") return tr(locale, "write (Manuscript prose)", "write（正文落盘）")
  if (mode === "tavern") return tr(locale, "tavern (Branch roleplay theater)", "tavern（剧场推演）")
  if (mode === "build") return tr(locale, "build (Engineering · preset-free)", "build（工程模式 · 无预设）")
  return mode
}

function formatSyncLabel(status: StorySyncStatus, locale: StoryLocale): string {
  if (status === "connected") return tr(locale, "Connected (live SSE)", "已连接（实时同步）")
  if (status === "connecting") return tr(locale, "Connecting…", "正在连接…")
  if (status === "reconnecting") return tr(locale, "Reconnecting…", "断线重连中…")
  if (status === "offline") return tr(locale, "Offline (disk snapshot fallback)", "离线（已回退本地快照）")
  return tr(locale, "Idle", "空闲")
}

function formatSettlementLabel(mode: string, locale: StoryLocale): string {
  if (mode === "inline-only") return tr(locale, "inline-only (extract inline tags only)", "inline-only（仅内联标签结算）")
  if (mode === "off") return tr(locale, "off (variable settlement disabled)", "off（已关闭变量结算）")
  return tr(locale, "auto (inline tags + logistics fallback)", "auto（自动结算）")
}

export function DialogOpenTropeStatus(props: { readonly dir?: string; readonly locale?: StoryLocale } = {}) {
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  const hostLocale = useLocale()
  const locale = () => props.locale ?? hostLocale()
  const clientCtx = useContext(ClientContext)
  const dataCtx = useContext(DataContext)
  const locationCtx = useContext(LocationContext)
  const local = useOptionalLocal()

  const effectiveDir =
    props.dir ??
    locationCtx?.current?.directory ??
    locationCtx?.ref?.directory ??
    dataCtx?.location.default().directory

  const [slotsRes, setSlotsRes] = createSignal<ConfigSlotsResponse | null>(null)
  const [bindingsRes, setBindingsRes] = createSignal<ConfigPresetBindingsResponse | null>(null)
  const [settingsRes, setSettingsRes] = createSignal<ConfigSettingsResponse | null>(null)
  const [stateRes, setStateRes] = createSignal<StoryStateSnapshotResponse | null>(null)
  const [loading, setLoading] = createSignal(false)

  onMount(() => {
    dialog.setSize("large")
    if (dataCtx) {
      const ref = locationCtx?.ref ?? dataCtx.location.default()
      void dataCtx.location.sync(ref)
    }
    if (!clientCtx?.url) return
    const otClient = createOpenTropeClient({
      baseUrl: clientCtx.url,
      headers: clientCtx.headers,
      defaultDir: effectiveDir,
    })
    setLoading(true)
    void Promise.allSettled([
      otClient.getConfigSlots({ dir: effectiveDir }),
      otClient.getConfigPresetBindings({ dir: effectiveDir }),
      otClient.getConfigSettings({ dir: effectiveDir }),
      otClient.getState({ dir: effectiveDir }),
    ]).then(([slots, bindings, settings, state]) => {
      if (slots.status === "fulfilled") setSlotsRes(slots.value)
      if (bindings.status === "fulfilled") setBindingsRes(bindings.value)
      if (settings.status === "fulfilled") setSettingsRes(settings.value)
      if (state.status === "fulfilled") setStateRes(state.value)
      setLoading(false)
    })
  })

  const configDocs = createMemo(() => {
    if (!dataCtx) return undefined
    const ref = locationCtx?.ref ?? dataCtx.location.default()
    return dataCtx.location.config.list(ref)
  })
  const extractedConfig = createMemo(() => extractOpenTropeConfig(configDocs()))

  const currentMode = createMemo(() => local?.agent.current()?.id ?? stateRes()?.mode ?? extractedConfig().defaultMode ?? "write")
  const currentModel = createMemo(() => local?.model.current())
  const explicitOverride = createMemo(() => local?.model.isExplicitOverride() ?? false)
  const activeSlotName = createMemo(() => slotForAgent(currentMode()))

  const matchedBinding = createMemo(() => {
    const model = currentModel()
    if (!model) return undefined
    const fromServer = bindingsRes()?.bindings.map((item) => item.binding)
    const fromConfig = extractedConfig().presetBindings.map((item) => ({
      provider_id: item.provider_id,
      model_glob: item.model_glob,
      preset: item.preset,
      priority: item.priority,
      enabled: item.enabled,
    }))
    const source = fromServer && fromServer.length > 0 ? fromServer : fromConfig
    return matchPresetBinding(source, model.providerID, model.modelID)
  })

  const settlementMode = createMemo(
    () => settingsRes()?.effective.settlement ?? stateRes()?.settlement ?? extractedConfig().settlement ?? "auto",
  )

  const syncStatus = () => getStorySyncStatus()
  const syncError = () => getStorySyncError()

  const syncColor = () => {
    const status = syncStatus()
    if (status === "connected") return theme.text.feedback.success.base
    if (status === "offline") return theme.text.feedback.error.base
    if (status === "reconnecting" || status === "connecting") return theme.text.feedback.warning.base
    return theme.text.muted
  }

  const mcp = createMemo(() => dataCtx?.location.mcp.server.list() ?? [])
  const mcpColor = (status: string) => {
    if (status === "connected") return theme.text.feedback.success.base
    if (status === "failed") return theme.text.feedback.error.base
    if (status === "needs_auth") return theme.text.feedback.warning.base
    return theme.text.muted
  }

  const unsetLabel = () => tr(locale(), "(unset)", "（未设置）")

  return (
    <DialogLayout
      header={
        <DialogHeader
          title={tr(locale(), "OpenTrope Status", "OpenTrope 运行状态")}
          closeLabel={tr(locale(), "esc close", "esc 关闭")}
        />
      }
    >
      <box flexDirection="column" gap={1}>
        <box flexDirection="column">
          <text fg={theme.text.muted}>{tr(locale(), "Mode", "当前模式")}</text>
          <text fg={theme.text.base}>
            <b>{formatModeLabel(currentMode(), locale())}</b>
          </text>
        </box>

        <box flexDirection="column">
          <text fg={theme.text.muted}>
            {tr(locale(), "Model Slots & Session Model", "模型槽位与当前会话模型")}
            {loading() ? ` · ${tr(locale(), "loading…", "加载中…")}` : ""}
          </text>
          <text fg={theme.text.base}>
            {`${tr(locale(), "Session model", "当前会话实际模型")}: `}
            <b>{currentModel() ? `${currentModel()!.providerID}/${currentModel()!.modelID}` : unsetLabel()}</b>{" "}
            <span style={{ fg: explicitOverride() ? theme.text.feedback.warning.base : theme.text.muted }}>
              {explicitOverride()
                ? tr(locale(), "(session override)", "（会话临时覆盖）")
                : currentMode() === "build"
                  ? tr(locale(), "(build mode)", "（工程模式）")
                  : tr(locale(), `(following ${activeSlotName()} slot)`, `（跟随 ${activeSlotName()} 槽位）`)}
            </span>
          </text>
          <text fg={theme.text.muted}>
            {`main: ${slotsRes()?.effectiveSlots.main ?? unsetLabel()} · planner: ${slotsRes()?.effectiveSlots.planner ?? unsetLabel()} · logistics: ${slotsRes()?.effectiveSlots.logistics ?? unsetLabel()}`}
          </text>
        </box>

        <box flexDirection="column">
          <text fg={theme.text.muted}>{tr(locale(), "Active Preset & Binding", "生效预设与匹配绑定")}</text>
          <text fg={theme.text.base}>
            {`${tr(locale(), "Preset", "当前预设")}: `}
            <b>
              {stateRes()?.activePreset?.presetName ??
                matchedBinding()?.preset ??
                tr(locale(), "(none)", "（无）")}
            </b>
          </text>
          <text fg={theme.text.muted}>
            {matchedBinding()
              ? `${tr(locale(), "Matched rule", "匹配规则")}: ${matchedBinding()!.provider_id} / ${matchedBinding()!.model_glob} → ${matchedBinding()!.preset}`
              : stateRes()?.activePreset?.providerId
                ? `${tr(locale(), "Matched rule", "匹配规则")}: ${stateRes()!.activePreset!.providerId} / ${stateRes()!.activePreset!.modelGlob ?? "*"}`
                : tr(locale(), "Matched rule: (no binding rule matched)", "匹配规则：（无匹配绑定规则）")}
          </text>
        </box>

        <box flexDirection="column">
          <text fg={theme.text.muted}>{tr(locale(), "Story Sync & Settlement", "故事同步状态与变量结算")}</text>
          <text fg={theme.text.base}>
            <span style={{ fg: syncColor() }}>● </span>
            {formatSyncLabel(syncStatus(), locale())}
            <Show when={syncError()}>
              {(err) => <span style={{ fg: theme.text.feedback.error.base }}>{` · ${err()}`}</span>}
            </Show>
          </text>
          <text fg={theme.text.muted}>
            {`${tr(locale(), "Settlement", "变量结算模式")}: ${formatSettlementLabel(settlementMode(), locale())}`}
          </text>
        </box>

        <box flexDirection="column">
          <text fg={theme.text.muted}>{tr(locale(), "MCP Servers", "MCP 服务")}</text>
          <Show
            when={mcp().length > 0}
            fallback={<text fg={theme.text.muted}>{tr(locale(), "No MCP servers configured", "未配置 MCP 服务")}</text>}
          >
            <box flexDirection="column">
              <text fg={theme.text.base}>
                {tr(
                  locale(),
                  `${mcp().length} MCP server${mcp().length === 1 ? "" : "s"}`,
                  `共 ${mcp().length} 个 MCP 服务`,
                )}
              </text>
              <For each={mcp()}>
                {(item) => (
                  <box flexDirection="row" gap={1}>
                    <text flexShrink={0} style={{ fg: mcpColor(item.status.status) }}>
                      •
                    </text>
                    <text fg={theme.text.base} wrapMode="word">
                      <b>{item.name}</b>{" "}
                      <span style={{ fg: theme.text.muted }}>
                        <Switch fallback={item.status.status}>
                          <Match when={item.status.status === "connected"}>
                            {tr(locale(), "Connected", "已连接")}
                          </Match>
                          <Match when={item.status.status === "failed" && item.status}>{(val) => val().error}</Match>
                          <Match when={item.status.status === "disabled"}>
                            {tr(locale(), "Disabled in configuration", "已在配置中禁用")}
                          </Match>
                          <Match when={item.status.status === "needs_auth" && item.status}>
                            {(val) =>
                              tr(
                                locale(),
                                `Needs authentication: ${val().error}`,
                                `需要认证：${val().error}`,
                              )
                            }
                          </Match>
                        </Switch>
                      </span>
                    </text>
                  </box>
                )}
              </For>
            </box>
          </Show>
        </box>
      </box>
    </DialogLayout>
  )
}
