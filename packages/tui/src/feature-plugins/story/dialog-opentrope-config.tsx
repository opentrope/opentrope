import {
  createOpenTropeClient,
  type ConfigPresetBindingsResponse,
  type ConfigProvidersResponse,
  type ConfigSlotsResponse,
  type ConfigWriteScope,
  type ConfiguredProviderEntryDto,
  type GatewayProtocolDto,
  type OpenTropeClient,
} from "@opencode/core/opentrope/contract"
import { localizedProviderName, tr, type StoryLocale } from "@opentrope/tui-story"
import { createEffect, createMemo, createSignal, onMount, Show, useContext } from "solid-js"
import { useLocale } from "../../config"
import { ClientContext } from "../../context/client"
import { DataContext } from "../../context/data"
import { LocationContext } from "../../context/location"
import { useTheme } from "../../context/theme"
import { DialogFooter, DialogHeader, useDialog } from "../../ui/dialog"
import { DialogPrompt } from "../../ui/dialog-prompt"
import { DialogSelect, type DialogSelectOption } from "../../ui/dialog-select"
import { useToast } from "../../ui/toast"

export type OpenTropeConfigTab = "providers" | "slots" | "bindings"

const PROTOCOLS: readonly GatewayProtocolDto[] = [
  "openai-compatible",
  "openai-responses",
  "anthropic",
  "google",
]

function resolveDefaultDir(): string | undefined {
  const locationCtx = useContext(LocationContext)
  const dataCtx = useContext(DataContext)
  return locationCtx?.current?.directory ?? locationCtx?.ref?.directory ?? dataCtx?.location.default().directory
}

function buildClientFromContext(dir?: string): OpenTropeClient | undefined {
  const clientCtx = useContext(ClientContext)
  if (!clientCtx?.url) return undefined
  return createOpenTropeClient({
    baseUrl: clientCtx.url,
    headers: clientCtx.headers,
    defaultDir: dir,
  })
}

export function DialogOpenTropeConfig(props: {
  readonly initialTab?: OpenTropeConfigTab
  readonly dir?: string
  readonly locale?: StoryLocale
  readonly onUpdated?: () => void
}) {
  const dialog = useDialog()
  const toast = useToast()
  const theme = useTheme().surface("dialog")
  const hostLocale = useLocale()
  const locale = () => props.locale ?? hostLocale()
  const dataCtx = useContext(DataContext)
  const locationCtx = useContext(LocationContext)
  const effectiveDir = props.dir ?? resolveDefaultDir()
  const client = buildClientFromContext(effectiveDir)

  const [tab, setTab] = createSignal<OpenTropeConfigTab>(props.initialTab ?? "providers")
  const [providerScope, setProviderScope] = createSignal<ConfigWriteScope>("global")
  const [slotScope, setSlotScope] = createSignal<ConfigWriteScope>("global")
  const [bindingScope, setBindingScope] = createSignal<ConfigWriteScope>("project")

  const [providersState, setProvidersState] = createSignal<ConfigProvidersResponse | null>(null)
  const [slotsState, setSlotsState] = createSignal<ConfigSlotsResponse | null>(null)
  const [bindingsState, setBindingsState] = createSignal<ConfigPresetBindingsResponse | null>(null)
  const [busy, setBusy] = createSignal<string | null>(null)
  const [error, setError] = createSignal<string | null>(null)

  const syncHostConfig = () => {
    props.onUpdated?.()
    if (dataCtx) {
      const ref = locationCtx?.ref ?? dataCtx.location.default()
      void dataCtx.location.config.sync(ref)
    }
  }

  const refreshAll = async () => {
    if (!client) {
      setError("Server URL is unavailable; connect to a running OpenTrope server to edit configuration.")
      return
    }
    setBusy("Loading configuration…")
    setError(null)
    try {
      const [p, s, b] = await Promise.all([
        client.getConfigProviders({ dir: effectiveDir }),
        client.getConfigSlots({ dir: effectiveDir }),
        client.getConfigPresetBindings({ dir: effectiveDir }),
      ])
      setProvidersState(p)
      setSlotsState(s)
      setBindingsState(b)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(null)
    }
  }

  onMount(() => {
    dialog.setSize("xlarge")
    void refreshAll()
  })

  createEffect(() => {
    void tab()
  })

  const openProviderWizard = (seed?: {
    readonly id?: string
    readonly name?: string
    readonly template?: string
    readonly protocol?: GatewayProtocolDto
    readonly baseURL?: string
    readonly models?: readonly string[]
  }) => {
    if (!client) return
    const reopen = () =>
      dialog.replace(() => (
        <DialogOpenTropeConfig initialTab="providers" dir={effectiveDir} onUpdated={props.onUpdated} />
      ))

    const askModels = (
      id: string,
      protocol: GatewayProtocolDto,
      baseURL: string,
      apiKeyInput: string,
    ) => {
      dialog.replace(() => (
        <DialogPrompt
          title={`Models for "${id}" (comma-separated, optional)`}
          placeholder="e.g. deepseek-chat, glm-5, claude-sonnet-4-5"
          value={seed?.models?.join(", ") ?? ""}
          onCancel={reopen}
          onConfirm={(modelsRaw) => {
            const models = modelsRaw
              .split(",")
              .map((m) => m.trim())
              .filter(Boolean)
              .map((modelId) => ({ id: modelId }))
            void client
              .upsertConfigProvider({
                dir: effectiveDir,
                scope: providerScope(),
                id,
                ...(seed?.name ? { name: seed.name } : {}),
                ...(seed?.template ? { template: seed.template } : {}),
                protocol,
                baseURL,
                ...(apiKeyInput ? { apiKey: apiKeyInput } : {}),
                ...(models.length > 0 ? { models } : {}),
              })
              .then(() => {
                syncHostConfig()
                toast.show({ variant: "success", message: `Saved provider "${id}" (${providerScope()})` })
                reopen()
              })
              .catch((cause) => {
                toast.show({ variant: "error", message: cause instanceof Error ? cause.message : String(cause) })
                reopen()
              })
          }}
        />
      ))
    }

    const askApiKey = (id: string, protocol: GatewayProtocolDto, baseURL: string) => {
      dialog.replace(() => (
        <DialogPrompt
          title={
            providerScope() === "project"
              ? `API Key reference for "${id}" ({env:VAR_NAME} required in project scope)`
              : `API Key or {env:VAR_NAME} for "${id}"`
          }
          placeholder="{env:NEWAPI_API_KEY}"
          value=""
          onCancel={reopen}
          onConfirm={(apiKeyRaw) => askModels(id, protocol, baseURL, apiKeyRaw.trim())}
        />
      ))
    }

    const askProtocol = (id: string, baseURL: string) => {
      dialog.replace(() => (
        <DialogSelect
          title={`Select Protocol for "${id}"`}
          options={PROTOCOLS.map((proto) => ({
            title: proto,
            value: proto,
            footer: proto === (seed?.protocol ?? "openai-compatible") ? "default" : undefined,
            onSelect: () => askApiKey(id, proto, baseURL),
          }))}
          onCancel={reopen}
        />
      ))
    }

    const askBaseURL = (id: string) => {
      dialog.replace(() => (
        <DialogPrompt
          title={`Base URL for "${id}"`}
          placeholder="https://api.example.com/v1"
          value={seed?.baseURL ?? ""}
          onCancel={reopen}
          onConfirm={(urlRaw) => {
            const trimmed = urlRaw.trim()
            if (!trimmed) return reopen()
            askProtocol(id, trimmed)
          }}
        />
      ))
    }

    if (seed?.id) {
      askBaseURL(seed.id)
      return
    }

    dialog.replace(() => (
      <DialogPrompt
        title={`New Provider ID (${providerScope()} scope)`}
        placeholder="e.g. my-relay"
        onCancel={reopen}
        onConfirm={(idRaw) => {
          const clean = idRaw.trim()
          if (!clean) return reopen()
          askBaseURL(clean)
        }}
      />
    ))
  }

  const openProviderActions = (entry: ConfiguredProviderEntryDto) => {
    if (!client) return
    const reopen = () =>
      dialog.replace(() => (
        <DialogOpenTropeConfig initialTab="providers" dir={effectiveDir} onUpdated={props.onUpdated} />
      ))

    const actions: DialogSelectOption<string>[] = [
      {
        title: "Probe /models endpoint",
        value: "probe",
        description: entry.baseURL
          ? `Test live connectivity against ${entry.baseURL}`
          : "Configure a Base URL first",
        onSelect: () => {
          if (!entry.baseURL) return
          void client
            .probeConfigProvider({
              dir: effectiveDir,
              providerId: entry.id,
              protocol: entry.protocol,
              baseURL: entry.baseURL,
            })
            .then((res) => {
              if (!res.ok) {
                toast.show({ variant: "error", message: `Probe failed (${res.latencyMs}ms): ${res.error ?? "error"}` })
                reopen()
                return
              }
              toast.show({
                variant: "success",
                message: `Probe OK (${res.latencyMs}ms): ${res.models.length} model(s) discovered`,
              })
              if (res.models.length > 0) {
                void client
                  .upsertConfigProvider({
                    dir: effectiveDir,
                    scope: entry.scope,
                    id: entry.id,
                    protocol: entry.protocol,
                    baseURL: entry.baseURL,
                    models: res.models.slice(0, 30),
                  })
                  .then(() => {
                    syncHostConfig()
                    reopen()
                  })
                  .catch(() => reopen())
              } else {
                reopen()
              }
            })
            .catch((cause) => {
              toast.show({ variant: "error", message: cause instanceof Error ? cause.message : String(cause) })
              reopen()
            })
        },
      },
      {
        title: "Edit Base URL / Protocol / Key / Models",
        value: "edit",
        onSelect: () =>
          openProviderWizard({
            id: entry.id,
            name: entry.name,
            template: entry.template,
            protocol: entry.protocol,
            baseURL: entry.baseURL,
            models: entry.models.map((m) => m.id),
          }),
      },
      {
        title: `Delete "${entry.id}" from ${entry.scope} config`,
        value: "delete",
        onSelect: () => {
          void client
            .deleteConfigProvider({ dir: effectiveDir, scope: entry.scope, id: entry.id })
            .then(() => {
              syncHostConfig()
              toast.show({ variant: "info", message: `Removed "${entry.id}" from ${entry.scope} config` })
              reopen()
            })
            .catch((cause) => {
              toast.show({ variant: "error", message: cause instanceof Error ? cause.message : String(cause) })
              reopen()
            })
        },
      },
    ]

    dialog.replace(() => (
      <DialogSelect
        title={`Provider: ${entry.id} (${entry.scope})`}
        description={`${entry.protocol} · ${entry.baseURL ?? "(no baseURL)"} · ${entry.models.length} model(s)`}
        options={actions}
        onCancel={reopen}
      />
    ))
  }

  const editSlotValue = (slotName: "main" | "planner" | "logistics", currentValue: string | undefined) => {
    if (!client) return
    const reopen = () =>
      dialog.replace(() => <DialogOpenTropeConfig initialTab="slots" dir={effectiveDir} onUpdated={props.onUpdated} />)

    dialog.replace(() => (
      <DialogPrompt
        title={`Set ${slotName} slot (${slotScope()} scope) — providerID/modelID`}
        placeholder="e.g. deepseek/deepseek-chat (empty clears slot)"
        value={currentValue ?? ""}
        onCancel={reopen}
        onConfirm={(val) => {
          const clean = val.trim()
          void client
            .updateConfigSlots({
              dir: effectiveDir,
              scope: slotScope(),
              models: { [slotName]: clean },
            })
            .then(() => {
              syncHostConfig()
              toast.show({
                variant: "success",
                message: clean ? `Updated ${slotName} -> ${clean}` : `Cleared ${slotName} (${slotScope()})`,
              })
              reopen()
            })
            .catch((cause) => {
              toast.show({ variant: "error", message: cause instanceof Error ? cause.message : String(cause) })
              reopen()
            })
        }}
      />
    ))
  }

  const openAddBindingWizard = () => {
    if (!client) return
    const reopen = () =>
      dialog.replace(() => (
        <DialogOpenTropeConfig initialTab="bindings" dir={effectiveDir} onUpdated={props.onUpdated} />
      ))

    const askModelGlob = (presetPath: string, providerId: string) => {
      dialog.replace(() => (
        <DialogPrompt
          title="Model glob pattern (e.g. *claude*, *gemini*, *)"
          placeholder="*"
          value="*"
          onCancel={reopen}
          onConfirm={(globRaw) => {
            void client
              .upsertConfigPresetBinding({
                dir: effectiveDir,
                scope: bindingScope(),
                binding: {
                  provider_id: providerId.trim() || "*",
                  model_glob: globRaw.trim() || "*",
                  preset: presetPath,
                  enabled: true,
                },
              })
              .then(() => {
                syncHostConfig()
                toast.show({ variant: "success", message: `Bound preset (${bindingScope()})` })
                reopen()
              })
              .catch((cause) => {
                toast.show({ variant: "error", message: cause instanceof Error ? cause.message : String(cause) })
                reopen()
              })
          }}
        />
      ))
    }

    const askProvider = (presetPath: string) => {
      dialog.replace(() => (
        <DialogPrompt
          title="Provider ID or glob (e.g. deepseek, newapi, *)"
          placeholder="*"
          value="*"
          onCancel={reopen}
          onConfirm={(providerRaw) => askModelGlob(presetPath, providerRaw)}
        />
      ))
    }

    const available = bindingsState()?.availablePresets ?? []
    if (available.length > 0) {
      dialog.replace(() => (
        <DialogSelect
          title={`Select Preset (${bindingScope()} binding)`}
          options={[
            ...available.map((item) => ({
              title: `${item.name} (${item.scope})`,
              value: item.path,
              description: item.path,
              onSelect: () => askProvider(item.path),
            })),
            {
              title: "Enter custom preset path…",
              value: "__custom__",
              onSelect: () =>
                dialog.replace(() => (
                  <DialogPrompt
                    title={tr(locale(), "Preset path (e.g. default.preset.json)", "预设路径（如 设定/预设/default.preset.json）")}
                    placeholder={tr(locale(), "default.preset.json", "设定/预设/default.preset.json")}
                    onCancel={reopen}
                    onConfirm={(p) => {
                      if (p.trim()) askProvider(p.trim())
                      else reopen()
                    }}
                  />
                )),
            },
          ]}
          onCancel={reopen}
        />
      ))
      return
    }

    dialog.replace(() => (
      <DialogPrompt
        title={tr(locale(), "Preset path (e.g. default.preset.json)", "预设路径（如 设定/预设/default.preset.json）")}
        placeholder={tr(locale(), "default.preset.json", "设定/预设/default.preset.json")}
        onCancel={reopen}
        onConfirm={(p) => {
          if (p.trim()) askProvider(p.trim())
          else reopen()
        }}
      />
    ))
  }

  const options = createMemo<DialogSelectOption<string>[]>(() => {
    const items: DialogSelectOption<string>[] = []

    if (tab() === "providers") {
      items.push({
        title: `Scope: ${providerScope()}`,
        category: "Providers",
        value: "__scope_provider__",
        description: "Switch between global (API keys allowed) and project ({env:VAR} only)",
        footer: "toggle",
        onSelect: () => setProviderScope((s) => (s === "global" ? "project" : "global")),
      })
      items.push({
        title: "+ Add custom gateway provider",
        category: "Providers",
        value: "__add_custom__",
        description: "Configure Base URL, protocol (OpenAI/Responses/Anthropic/Google), {env:VAR}, models",
        onSelect: () => openProviderWizard(),
      })

      for (const entry of providersState()?.providers ?? []) {
        items.push({
          title: entry.id,
          category: `Configured (${entry.scope})`,
          value: `provider:${entry.scope}:${entry.id}`,
          description: `${entry.protocol} · ${entry.baseURL ?? "(default)"} · key: ${entry.apiKeyHint ?? (entry.hasApiKey ? "set" : "none")}`,
          footer: `${entry.models.length} model(s)`,
          onSelect: () => openProviderActions(entry),
        })
      }

      for (const tpl of providersState()?.templates ?? []) {
        const displayTplName = localizedProviderName(tpl.id, tpl.name, locale())
        items.push({
          title: `${tr(locale(), "Template", "模板")}: ${displayTplName}`,
          category: tr(locale(), "Quick Templates", "快捷模板"),
          value: `template:${tpl.id}`,
          description: `${tpl.protocol} · ${tpl.defaultBaseURL}`,
          onSelect: () =>
            openProviderWizard({
              id: tpl.id,
              name: displayTplName,
              template: tpl.id,
              protocol: tpl.protocol,
              baseURL: tpl.defaultBaseURL,
              models: tpl.models.map((m) => m.id),
            }),
        })
      }
      return items
    }

    if (tab() === "slots") {
      const slots = slotsState()
      const current = slotScope() === "project" ? slots?.projectSlots : slots?.globalSlots
      items.push({
        title: `Scope: ${slotScope()}`,
        category: "Model Slots",
        value: "__scope_slot__",
        description: "Choose whether edits target global or project opentrope.models",
        footer: "toggle",
        onSelect: () => setSlotScope((s) => (s === "global" ? "project" : "global")),
      })
      for (const name of ["main", "planner", "logistics"] as const) {
        items.push({
          title: `Slot · ${name}`,
          category: "Model Slots",
          value: `slot:${name}`,
          description: `Effective: ${slots?.effectiveSlots[name] ?? "(unset)"}`,
          footer: current?.[name] ?? "(unset)",
          onSelect: () => editSlotValue(name, current?.[name]),
        })
      }
      for (const row of slots?.preview ?? []) {
        items.push({
          title: `${row.agentId} (${row.role})`,
          category: "Resolved Preview",
          value: `preview:${row.agentId}`,
          description: `Slot: ${row.requestedSlot} (from ${row.resolvedFrom})`,
          footer: row.modelKey || "(unset)",
        })
      }
      return items
    }

    const bindings = bindingsState()
    items.push({
      title: `Scope: ${bindingScope()}`,
      category: "Preset Bindings",
      value: "__scope_binding__",
      description: "Project bindings usually stay in workspace opentrope.json",
      footer: "toggle",
      onSelect: () => setBindingScope((s) => (s === "project" ? "global" : "project")),
    })
    items.push({
      title: "+ Add preset binding rule",
      category: "Preset Bindings",
      value: "__add_binding__",
      description: `Browse ${bindings?.availablePresets.length ?? 0} available preset(s) or bind by path`,
      onSelect: openAddBindingWizard,
    })

    for (const item of bindings?.bindings ?? []) {
      items.push({
        title: `${item.binding.provider_id} / ${item.binding.model_glob} -> ${item.binding.preset}`,
        category: `Rules (${item.scope})`,
        value: `binding:${item.scope}:${item.index}`,
        description: item.binding.enabled === false ? "Disabled" : "Enabled",
        footer: item.scope,
        onSelect: () => {
          if (!client) return
          const reopen = () =>
            dialog.replace(() => (
              <DialogOpenTropeConfig initialTab="bindings" dir={effectiveDir} onUpdated={props.onUpdated} />
            ))
          dialog.replace(() => (
            <DialogSelect
              title="Preset Binding Action"
              description={`${item.binding.provider_id} / ${item.binding.model_glob} -> ${item.binding.preset}`}
              options={[
                {
                  title: item.binding.enabled === false ? "Enable rule" : "Disable rule",
                  value: "toggle",
                  onSelect: () => {
                    void client
                      .upsertConfigPresetBinding({
                        dir: effectiveDir,
                        scope: item.scope,
                        index: item.index,
                        binding: {
                          ...item.binding,
                          enabled: item.binding.enabled === false,
                        },
                      })
                      .then(() => {
                        syncHostConfig()
                        reopen()
                      })
                      .catch((cause) => {
                        toast.show({
                          variant: "error",
                          message: cause instanceof Error ? cause.message : String(cause),
                        })
                        reopen()
                      })
                  },
                },
                {
                  title: "Delete binding",
                  value: "delete",
                  onSelect: () => {
                    void client
                      .deleteConfigPresetBinding({ dir: effectiveDir, scope: item.scope, index: item.index })
                      .then(() => {
                        syncHostConfig()
                        reopen()
                      })
                      .catch((cause) => {
                        toast.show({
                          variant: "error",
                          message: cause instanceof Error ? cause.message : String(cause),
                        })
                        reopen()
                      })
                  },
                },
              ]}
              onCancel={reopen}
            />
          ))
        },
      })
    }

    for (const file of bindings?.availablePresets ?? []) {
      items.push({
        title: file.name,
        category: `Preset Files (${file.scope})`,
        value: `file:${file.scope}:${file.id}`,
        description: file.path,
        footer: file.scope,
      })
    }

    return items
  })

  const tabHeader = (
    <box flexDirection="row" gap={2} paddingBottom={1}>
      {(["providers", "slots", "bindings"] as const).map((t, idx) => (
        <box
          onMouseUp={() => setTab(t)}
          paddingLeft={1}
          paddingRight={1}
          backgroundColor={tab() === t ? theme.background.raised.high : undefined}
        >
          <text fg={tab() === t ? theme.text.base : theme.text.muted}>
            {`[${idx + 1}] ${
              t === "providers"
                ? tr(locale(), "Providers", "渠道与网关")
                : t === "slots"
                  ? tr(locale(), "Model Slots", "模型槽位")
                  : tr(locale(), "Preset Bindings", "预设绑定")
            }`}
          </text>
        </box>
      ))}
      <Show when={busy()}>
        <text fg={theme.text.muted}>{busy()!}</text>
      </Show>
      <Show when={error()}>
        <text fg={theme.text.feedback.error.base}>{error()!}</text>
      </Show>
    </box>
  )

  return (
    <DialogSelect
      title={tr(locale(), "OpenTrope Config Hub", "OpenTrope 配置中心")}
      titleView={
        <box flexDirection="column" gap={0}>
          <DialogHeader
            title={tr(locale(), "OpenTrope Config Hub", "OpenTrope 配置中心")}
            closeLabel={tr(locale(), "esc close", "esc 关闭")}
          />
          {tabHeader}
        </box>
      }
      options={options()}
      bindings={[
        {
          bind: "ctrl+1",
          title: "Providers tab",
          group: "OpenTrope Config",
          run: () => {
            setTab("providers")
          },
        },
        {
          bind: "ctrl+2",
          title: "Slots tab",
          group: "OpenTrope Config",
          run: () => {
            setTab("slots")
          },
        },
        {
          bind: "ctrl+3",
          title: "Bindings tab",
          group: "OpenTrope Config",
          run: () => {
            setTab("bindings")
          },
        },
        {
          bind: "tab",
          title: "Next tab",
          group: "OpenTrope Config",
          run: () => {
            setTab((cur) => (cur === "providers" ? "slots" : cur === "slots" ? "bindings" : "providers"))
          },
        },
        {
          bind: "ctrl+r",
          title: "Refresh",
          group: "OpenTrope Config",
          run: () => {
            void refreshAll()
          },
        },
      ]}
      footer={
        <DialogFooter
          actions={{
            secondary: [{ title: "switch tab", key: "ctrl+1/2/3/tab" }],
            primary: [{ title: "refresh", key: "ctrl+r" }],
          }}
        />
      }
    />
  )
}
