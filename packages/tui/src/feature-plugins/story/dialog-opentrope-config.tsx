/** @jsxImportSource @opentui/solid */
import {
  createOpenTropeClient,
  type ConfigPresetBindingsResponse,
  type ConfigProvidersResponse,
  type ConfigSlotsResponse,
  type ConfigWriteScope,
  type ConfiguredProviderEntryDto,
  type ConfiguredProviderModelDto,
  type GatewayProtocolDto,
  type OpenTropeClient,
} from "@opencode/core/opentrope/contract"
import { matchPresetBinding, slotForAgent } from "@opencode/core/opentrope/slots"
import { localizedProviderName, tr, type StoryLocale } from "@opentrope/tui-story"
import { createEffect, createMemo, createSignal, onMount, Show, useContext } from "solid-js"
import { DialogIntegration } from "../../component/dialog-integration"
import { useLocale } from "../../config"
import { ClientContext } from "../../context/client"
import { DataContext } from "../../context/data"
import { useOptionalLocal } from "../../context/local"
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

const ENV_REF_RE = /^\{env:[A-Za-z0-9_]+\}$/
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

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

function scopeLabel(scope: ConfigWriteScope, locale: StoryLocale): string {
  return scope === "global" ? tr(locale, "global", "全局") : tr(locale, "project", "项目")
}

function protocolDescription(protocol: GatewayProtocolDto, locale: StoryLocale): string {
  if (protocol === "openai-compatible") return tr(locale, "OpenAI Chat Completions (/v1/chat/completions)", "OpenAI 兼容接口（/v1/chat/completions）")
  if (protocol === "openai-responses") return tr(locale, "OpenAI Responses API (/v1/responses)", "OpenAI Responses 接口（/v1/responses）")
  if (protocol === "anthropic") return tr(locale, "Anthropic Messages API (/v1/messages)", "Anthropic Messages 接口（/v1/messages）")
  return tr(locale, "Google Gemini API (/v1beta)", "Google Gemini 接口（/v1beta）")
}

function slotDisplayName(slotName: "main" | "planner" | "logistics", locale: StoryLocale): string {
  if (slotName === "main") return tr(locale, "Slot · main (Write / Tavern)", "槽位 · main（正文 / 剧场主写）")
  if (slotName === "planner") return tr(locale, "Slot · planner (Plan / Design)", "槽位 · planner（策划 / 排纲设计）")
  return tr(locale, "Slot · logistics (Extraction / Summary)", "槽位 · logistics（提炼 / 摘要 / 结算）")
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
  const clientCtx = useContext(ClientContext)
  const dataCtx = useContext(DataContext)
  const locationCtx = useContext(LocationContext)
  const local = useOptionalLocal()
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

  const reopen = (targetTab: OpenTropeConfigTab) =>
    dialog.replace(() => (
      <DialogOpenTropeConfig
        initialTab={targetTab}
        dir={effectiveDir}
        locale={props.locale}
        onUpdated={props.onUpdated}
      />
    ))

  const syncHostConfig = () => {
    props.onUpdated?.()
    if (dataCtx) {
      const ref = locationCtx?.ref ?? dataCtx.location.default()
      dataCtx.location.config.invalidate(ref)
      dataCtx.location.agent.invalidate(ref)
      dataCtx.location.provider.invalidate(ref)
      dataCtx.location.model.invalidate(ref)
      dataCtx.location.integration.invalidate(ref)
      void dataCtx.location.sync(ref)
    }
  }

  const refreshAll = async () => {
    if (!client) {
      setError(
        tr(
          locale(),
          "Server URL is unavailable; connect to a running OpenTrope server to edit configuration.",
          "服务端地址不可用，请连接运行中的 OpenTrope 服务后再修改配置。",
        ),
      )
      return
    }
    setBusy(tr(locale(), "Loading configuration…", "正在加载配置…"))
    setError(null)
    const result = await Promise.all([
      client.getConfigProviders({ dir: effectiveDir }),
      client.getConfigSlots({ dir: effectiveDir }),
      client.getConfigPresetBindings({ dir: effectiveDir }),
    ]).then(
      ([p, s, b]) => ({ ok: true as const, p, s, b }),
      (cause) => ({ ok: false as const, message: cause instanceof Error ? cause.message : String(cause) }),
    )
    setBusy(null)
    if (!result.ok) {
      setError(result.message)
      return
    }
    setProvidersState(result.p)
    setSlotsState(result.s)
    setBindingsState(result.b)
  }

  onMount(() => {
    dialog.setSize("xlarge")
    if (dataCtx) {
      const ref = locationCtx?.ref ?? dataCtx.location.default()
      void dataCtx.location.sync(ref)
    }
    void refreshAll()
  })

  createEffect(() => {
    void tab()
  })

  const openPlaintextMigrationDialog = () => {
    if (!client) return
    const notices = providersState()?.plaintextKeyProviders ?? []
    const summary = notices.map((n) => `${n.id} (${scopeLabel(n.scope, locale())})`).join(", ")

    const runMigration = (mode: "credential" | "env") => {
      void client
        .migrateConfigProviderKeys({ dir: effectiveDir, mode })
        .then(async (res) => {
          if (mode === "credential" && clientCtx?.api?.credential?.create) {
            for (const item of res.migrated) {
              if (!item.migratedValue) continue
              await clientCtx.api.credential
                .create({
                  integrationID: item.id,
                  label: item.id,
                  value: { type: "key", key: item.migratedValue },
                  activate: true,
                })
                .catch(() => {})
            }
          }
          syncHostConfig()
          toast.show({
            variant: "success",
            message:
              mode === "credential"
                ? tr(
                    locale(),
                    `Migrated ${res.migrated.length} key(s) to the credential store and stripped plaintext from opentrope.json`,
                    `已将 ${res.migrated.length} 个密钥迁移至凭证库，并从 opentrope.json 移除明文`,
                  )
                : tr(
                    locale(),
                    `Replaced ${res.migrated.length} key(s) with {env:VAR} references in opentrope.json`,
                    `已将 ${res.migrated.length} 个密钥替换为 opentrope.json 中的 {env:VAR} 引用`,
                  ),
          })
          reopen("providers")
        })
        .catch((cause) => {
          toast.show({ variant: "error", message: cause instanceof Error ? cause.message : String(cause) })
          reopen("providers")
        })
    }

    dialog.replace(() => (
      <DialogSelect
        title={tr(locale(), "Migrate Legacy Plaintext API Keys", "迁移旧版明文 API 密钥")}
        description={tr(
          locale(),
          `Found plaintext key(s) in opentrope.json: ${summary}. Choose how to secure them:`,
          `在 opentrope.json 中检测到明文密钥：${summary}。请选择迁移方式：`,
        )}
        renderFilter={false}
        options={[
          {
            value: "credential",
            title: tr(locale(), "Move keys to credential store (recommended)", "迁移至加密凭证库（推荐）"),
            description: tr(
              locale(),
              "Stores secrets in the local credential store and removes plaintext apiKey fields from JSON",
              "将密钥存入本地凭证库，并清除配置文件中的明文 apiKey 字段",
            ),
            onSelect: () => runMigration("credential"),
          },
          {
            value: "env",
            title: tr(locale(), "Replace with {env:VAR_NAME} references", "替换为 {env:VAR_NAME} 环境变量引用"),
            description: tr(
              locale(),
              "Replaces plaintext values with {env:<PROVIDER>_API_KEY} placeholders in opentrope.json",
              "将明文替换为 {env:<渠道>_API_KEY} 占位符，适合版本控制与项目级配置",
            ),
            onSelect: () => runMigration("env"),
          },
        ]}
        onCancel={() => reopen("providers")}
      />
    ))
  }

  const openCustomGatewayWizard = (seed?: {
    readonly id?: string
    readonly name?: string
    readonly template?: string
    readonly protocol?: GatewayProtocolDto
    readonly baseURL?: string
    readonly models?: readonly string[]
  }) => {
    if (!client) return

    const saveGateway = (input: {
      readonly id: string
      readonly protocol: GatewayProtocolDto
      readonly baseURL: string
      readonly envKeyRef?: string
      readonly models: readonly ConfiguredProviderModelDto[]
      readonly probedCount?: number
    }) => {
      void client
        .upsertConfigProvider({
          dir: effectiveDir,
          scope: providerScope(),
          id: input.id,
          ...(seed?.name ? { name: seed.name } : {}),
          ...(seed?.template ? { template: seed.template } : {}),
          protocol: input.protocol,
          baseURL: input.baseURL,
          ...(input.envKeyRef ? { apiKey: input.envKeyRef } : {}),
          ...(input.models.length > 0 ? { models: input.models } : {}),
        })
        .then(() => {
          syncHostConfig()
          toast.show({
            variant: "success",
            message:
              input.probedCount && input.probedCount > 0
                ? tr(
                    locale(),
                    `Saved gateway "${input.id}" (${scopeLabel(providerScope(), locale())}) · auto-filled ${input.probedCount} model(s)`,
                    `已保存网关「${input.id}」（${scopeLabel(providerScope(), locale())}）· 自动探测填充 ${input.probedCount} 个模型`,
                  )
                : tr(
                    locale(),
                    `Saved gateway "${input.id}" (${scopeLabel(providerScope(), locale())})`,
                    `已保存网关「${input.id}」（${scopeLabel(providerScope(), locale())}）`,
                  ),
          })
          reopen("providers")
        })
        .catch((cause) => {
          toast.show({ variant: "error", message: cause instanceof Error ? cause.message : String(cause) })
          reopen("providers")
        })
    }

    const askManualModels = (input: {
      readonly id: string
      readonly protocol: GatewayProtocolDto
      readonly baseURL: string
      readonly envKeyRef?: string
      readonly probeNote?: string
    }) => {
      dialog.replace(() => (
        <DialogPrompt
          title={tr(
            locale(),
            `Models for "${input.id}" (comma-separated, optional)`,
            `输入「${input.id}」的模型 ID（逗号分隔，可留空）`,
          )}
          placeholder="e.g. deepseek-chat, glm-5, claude-sonnet-4-5"
          value={seed?.models?.join(", ") ?? ""}
          description={
            input.probeNote
              ? () => <text fg={theme.text.muted}>{input.probeNote}</text>
              : undefined
          }
          onCancel={() => reopen("providers")}
          onConfirm={(modelsRaw) => {
            const models = modelsRaw
              .split(",")
              .map((m) => m.trim())
              .filter(Boolean)
              .map((modelId) => ({ id: modelId }))
            saveGateway({
              id: input.id,
              protocol: input.protocol,
              baseURL: input.baseURL,
              envKeyRef: input.envKeyRef,
              models,
            })
          }}
        />
      ))
    }

    const probeAndSave = (input: {
      readonly id: string
      readonly protocol: GatewayProtocolDto
      readonly baseURL: string
      readonly envKeyRef?: string
      readonly transientSecret?: string
    }) => {
      toast.show({
        variant: "info",
        message: tr(locale(), `Probing /models for "${input.id}"…`, `正在探测「${input.id}」的 /models 列表…`),
        duration: 2000,
      })
      void client
        .probeConfigProvider({
          dir: effectiveDir,
          providerId: input.id,
          protocol: input.protocol,
          baseURL: input.baseURL,
          ...(input.transientSecret ? { apiKey: input.transientSecret } : input.envKeyRef ? { apiKey: input.envKeyRef } : {}),
        })
        .then((res) => {
          if (res.ok && res.models.length > 0) {
            const discovered = res.models.slice(0, 30)
            saveGateway({
              id: input.id,
              protocol: input.protocol,
              baseURL: input.baseURL,
              envKeyRef: input.envKeyRef,
              models: discovered,
              probedCount: discovered.length,
            })
            return
          }
          const note = res.ok
            ? tr(
                locale(),
                `Probe connected (${res.latencyMs}ms) but returned 0 models. Enter model IDs manually:`,
                `探测连接成功（${res.latencyMs}ms），但未返回模型列表，可手动填写：`,
              )
            : tr(
                locale(),
                `Probe failed (${res.latencyMs}ms): ${res.error ?? "error"}. You can still enter model IDs manually:`,
                `自动探测失败（${res.latencyMs}ms）：${res.error ?? "未知错误"}。您仍可手动填写模型 ID：`,
              )
          askManualModels({
            id: input.id,
            protocol: input.protocol,
            baseURL: input.baseURL,
            envKeyRef: input.envKeyRef,
            probeNote: note,
          })
        })
        .catch((cause) => {
          const msg = cause instanceof Error ? cause.message : String(cause)
          askManualModels({
            id: input.id,
            protocol: input.protocol,
            baseURL: input.baseURL,
            envKeyRef: input.envKeyRef,
            probeNote: tr(
              locale(),
              `Probe failed: ${msg}. Enter model IDs manually:`,
              `自动探测失败：${msg}。可手动填写模型 ID：`,
            ),
          })
        })
    }

    const askKeyStrategy = (id: string, protocol: GatewayProtocolDto, baseURL: string) => {
      dialog.replace(() => (
        <DialogSelect
          title={tr(locale(), `API Key Storage for "${id}"`, `为「${id}」选择 API 密钥存放方式`)}
          description={tr(
            locale(),
            "Plaintext keys are never written to opentrope.json. Store in credential store or reference {env:VAR_NAME}.",
            "明文密钥绝不会写入 opentrope.json；请存入加密凭证库或使用 {env:VAR_NAME} 引用。",
          )}
          renderFilter={false}
          options={[
            {
              value: "credential",
              title: tr(locale(), "Save API key to credential store (recommended)", "保存 API 密钥至凭证库（推荐）"),
              description: tr(
                locale(),
                "Encrypts/stores the key in OpenTrope's credential store and probes /models automatically",
                "将密钥存入 OpenTrope 凭证库，并自动探测 /models 列表",
              ),
              onSelect: () => {
                dialog.replace(() => (
                  <DialogPrompt
                    title={tr(locale(), `API Key for "${id}" (saved to credential store)`, `输入「${id}」的 API 密钥（存入凭证库）`)}
                    placeholder="sk-..."
                    onCancel={() => reopen("providers")}
                    onConfirm={(keyRaw) => {
                      const secret = keyRaw.trim()
                      if (!secret) {
                        probeAndSave({ id, protocol, baseURL })
                        return
                      }
                      if (!clientCtx?.api?.credential?.create) {
                        toast.show({
                          variant: "warning",
                          message: tr(
                            locale(),
                            "Credential store endpoint is unavailable; please use {env:VAR_NAME} instead.",
                            "当前无法访问凭证库接口，请改用 {env:VAR_NAME} 环境变量引用。",
                          ),
                        })
                        askKeyStrategy(id, protocol, baseURL)
                        return
                      }
                      void clientCtx.api.credential
                        .create({
                          integrationID: id,
                          label: seed?.name ?? id,
                          value: { type: "key", key: secret },
                          activate: true,
                        })
                        .then(() => {
                          probeAndSave({ id, protocol, baseURL, transientSecret: secret })
                        })
                        .catch((cause) => {
                          toast.show({
                            variant: "error",
                            message: cause instanceof Error ? cause.message : String(cause),
                          })
                          reopen("providers")
                        })
                    }}
                  />
                ))
              },
            },
            {
              value: "env",
              title: tr(locale(), "Reference environment variable {env:VAR_NAME}", "使用环境变量引用 {env:VAR_NAME}"),
              description: tr(
                locale(),
                "Safe for global and project opentrope.json; reads secret from process.env",
                "适用于全局与项目级 opentrope.json，从环境变量安全读取密钥",
              ),
              onSelect: () => {
                const suggestedEnv = `${id.replace(/[^A-Za-z0-9]+/g, "_").toUpperCase()}_API_KEY`
                dialog.replace(() => (
                  <DialogPrompt
                    title={tr(locale(), `Environment variable for "${id}"`, `输入「${id}」的环境变量名或 {env:VAR}`)}
                    placeholder={`{env:${suggestedEnv}}`}
                    value={`{env:${suggestedEnv}}`}
                    onCancel={() => reopen("providers")}
                    onConfirm={(raw) => {
                      const trimmed = raw.trim()
                      if (!trimmed) {
                        probeAndSave({ id, protocol, baseURL })
                        return
                      }
                      const normalized = ENV_REF_RE.test(trimmed)
                        ? trimmed
                        : ENV_NAME_RE.test(trimmed)
                          ? `{env:${trimmed}}`
                          : undefined
                      if (!normalized) {
                        toast.show({
                          variant: "warning",
                          message: tr(
                            locale(),
                            "Plaintext keys cannot be saved to opentrope.json. Enter {env:VAR_NAME} or choose Credential Store.",
                            "配置文件禁止写入明文密钥。请输入 {env:VAR_NAME} 或改选「保存至凭证库」。",
                          ),
                        })
                        askKeyStrategy(id, protocol, baseURL)
                        return
                      }
                      probeAndSave({ id, protocol, baseURL, envKeyRef: normalized })
                    }}
                  />
                ))
              },
            },
            {
              value: "skip",
              title: tr(locale(), "No key / keep existing key", "暂不设置 / 保留现有密钥"),
              description: tr(
                locale(),
                "Useful for local gateways (Ollama, vLLM) or editing an existing gateway",
                "适合本地网关（Ollama、vLLM）或仅修改地址与模型",
              ),
              onSelect: () => probeAndSave({ id, protocol, baseURL }),
            },
          ]}
          onCancel={() => reopen("providers")}
        />
      ))
    }

    const askProtocol = (id: string, baseURL: string) => {
      dialog.replace(() => (
        <DialogSelect
          title={tr(locale(), `Select Protocol for "${id}"`, `选择「${id}」的接口协议`)}
          renderFilter={false}
          options={PROTOCOLS.map((proto) => ({
            title: proto,
            value: proto,
            description: protocolDescription(proto, locale()),
            footer: proto === (seed?.protocol ?? "openai-compatible") ? tr(locale(), "default", "默认") : undefined,
            onSelect: () => askKeyStrategy(id, proto, baseURL),
          }))}
          onCancel={() => reopen("providers")}
        />
      ))
    }

    const askBaseURL = (id: string) => {
      dialog.replace(() => (
        <DialogPrompt
          title={tr(locale(), `Base URL for "${id}"`, `输入「${id}」的 Base URL`)}
          placeholder="https://api.example.com/v1"
          value={seed?.baseURL ?? ""}
          onCancel={() => reopen("providers")}
          onConfirm={(urlRaw) => {
            const trimmed = urlRaw.trim()
            if (!trimmed) {
              reopen("providers")
              return
            }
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
        title={tr(
          locale(),
          `New Custom Gateway ID (${scopeLabel(providerScope(), locale())} scope)`,
          `新建自定义网关 ID（${scopeLabel(providerScope(), locale())}配置）`,
        )}
        placeholder="e.g. my-relay"
        onCancel={() => reopen("providers")}
        onConfirm={(idRaw) => {
          const clean = idRaw.trim()
          if (!clean) {
            reopen("providers")
            return
          }
          askBaseURL(clean)
        }}
      />
    ))
  }

  const openAddProviderChoice = () => {
    dialog.replace(() => (
      <DialogSelect
        title={tr(locale(), "Add Provider or Gateway", "添加渠道或自定义网关")}
        renderFilter={false}
        options={[
          {
            value: "integration",
            title: tr(locale(), "Official sign-in / API key (integrations)", "官方登录 / API 密钥（内置集成渠道）"),
            description: tr(
              locale(),
              "OpenAI, Anthropic, Google, DeepSeek, NewAPI, OneAPI, SiliconFlow, etc. Stored securely in credential store.",
              "支持 OpenAI、Anthropic、Google、DeepSeek、NewAPI、OneAPI、硅基流动等，密钥存入加密凭证库。",
            ),
            onSelect: () => {
              dialog.replace(() => (
                <DialogIntegration
                  onConnected={() => {
                    syncHostConfig()
                    reopen("providers")
                  }}
                />
              ))
            },
          },
          {
            value: "custom",
            title: tr(locale(), "Custom Base URL gateway", "自定义 Base URL 网关"),
            description: tr(
              locale(),
              "Any OpenAI / Responses / Anthropic / Google relay with credential store or {env:VAR} + auto /models probe",
              "配置任意 OpenAI / Responses / Anthropic / Google 中转网关，支持凭证库或 {env:VAR} 并自动探测 /models",
            ),
            onSelect: () => openCustomGatewayWizard(),
          },
        ]}
        onCancel={() => reopen("providers")}
      />
    ))
  }

  const openProviderActions = (entry: ConfiguredProviderEntryDto) => {
    if (!client) return

    const actions: DialogSelectOption<string>[] = [
      {
        title: tr(locale(), "Probe /models endpoint", "探测 /models 接口并自动填充模型"),
        value: "probe",
        description: entry.baseURL
          ? tr(locale(), `Test live connectivity against ${entry.baseURL}`, `向 ${entry.baseURL} 发起实时探测（最多填充 30 个模型）`)
          : tr(locale(), "Configure a Base URL first", "请先配置 Base URL"),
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
                toast.show({
                  variant: "error",
                  message: tr(
                    locale(),
                    `Probe failed (${res.latencyMs}ms): ${res.error ?? "error"}`,
                    `探测失败（${res.latencyMs}ms）：${res.error ?? "未知错误"}`,
                  ),
                })
                reopen("providers")
                return
              }
              toast.show({
                variant: "success",
                message: tr(
                  locale(),
                  `Probe OK (${res.latencyMs}ms): ${res.models.length} model(s) discovered`,
                  `探测成功（${res.latencyMs}ms）：发现 ${res.models.length} 个模型`,
                ),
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
                    reopen("providers")
                  })
                  .catch(() => reopen("providers"))
                return
              }
              reopen("providers")
            })
            .catch((cause) => {
              toast.show({ variant: "error", message: cause instanceof Error ? cause.message : String(cause) })
              reopen("providers")
            })
        },
      },
      {
        title: tr(locale(), "Edit Base URL / Protocol / Key / Models", "编辑 Base URL / 协议 / 密钥 / 模型"),
        value: "edit",
        onSelect: () =>
          openCustomGatewayWizard({
            id: entry.id,
            name: entry.name,
            template: entry.template,
            protocol: entry.protocol,
            baseURL: entry.baseURL,
            models: entry.models.map((m) => m.id),
          }),
      },
      {
        title: tr(
          locale(),
          `Delete "${entry.id}" from ${entry.scope} config`,
          `从${scopeLabel(entry.scope, locale())}配置中删除「${entry.id}」`,
        ),
        value: "delete",
        onSelect: () => {
          void client
            .deleteConfigProvider({ dir: effectiveDir, scope: entry.scope, id: entry.id })
            .then(() => {
              syncHostConfig()
              toast.show({
                variant: "info",
                message: tr(
                  locale(),
                  `Removed "${entry.id}" from ${entry.scope} config`,
                  `已从${scopeLabel(entry.scope, locale())}配置移除「${entry.id}」`,
                ),
              })
              reopen("providers")
            })
            .catch((cause) => {
              toast.show({ variant: "error", message: cause instanceof Error ? cause.message : String(cause) })
              reopen("providers")
            })
        },
      },
    ]

    dialog.replace(() => (
      <DialogSelect
        title={tr(
          locale(),
          `Gateway: ${entry.id} (${entry.scope})`,
          `自定义网关：${entry.id}（${scopeLabel(entry.scope, locale())}）`,
        )}
        description={tr(
          locale(),
          `${entry.protocol} · ${entry.baseURL ?? "(no baseURL)"} · ${entry.models.length} model(s)`,
          `${entry.protocol} · ${entry.baseURL ?? "（未设 Base URL）"} · ${entry.models.length} 个模型`,
        )}
        options={actions}
        onCancel={() => reopen("providers")}
      />
    ))
  }

  const editSlotValue = (slotName: "main" | "planner" | "logistics", currentValue: string | undefined) => {
    if (!client) return

    const saveSlot = (cleanValue: string) => {
      void client
        .updateConfigSlots({
          dir: effectiveDir,
          scope: slotScope(),
          models: { [slotName]: cleanValue },
        })
        .then(() => {
          syncHostConfig()
          toast.show({
            variant: "success",
            message: cleanValue
              ? tr(
                  locale(),
                  `Updated ${slotName} slot -> ${cleanValue}`,
                  `已更新 ${slotName} 槽位 → ${cleanValue}`,
                )
              : tr(
                  locale(),
                  `Cleared ${slotName} slot (${slotScope()})`,
                  `已清空 ${slotName} 槽位（${scopeLabel(slotScope(), locale())}）`,
                ),
          })
          reopen("slots")
        })
        .catch((cause) => {
          toast.show({ variant: "error", message: cause instanceof Error ? cause.message : String(cause) })
          reopen("slots")
        })
    }

    const openManualPrompt = () => {
      dialog.replace(() => (
        <DialogPrompt
          title={tr(
            locale(),
            `Set ${slotName} slot (${slotScope()} scope) — providerID/modelID`,
            `手动设置 ${slotName} 槽位（${scopeLabel(slotScope(), locale())}）— providerID/modelID`,
          )}
          placeholder={tr(
            locale(),
            "e.g. deepseek/deepseek-chat (empty clears slot)",
            "如 deepseek/deepseek-chat（留空则清除该槽位）",
          )}
          value={currentValue ?? ""}
          onCancel={() => reopen("slots")}
          onConfirm={(val) => saveSlot(val.trim())}
        />
      ))
    }

    const ref = locationCtx?.ref ?? dataCtx?.location.default()
    const availableModels = (ref ? dataCtx?.location.model.list(ref) : undefined)?.filter(
      (model) => model.status !== "deprecated",
    ) ?? []
    const providerMap = new Map(
      ((ref ? dataCtx?.location.provider.list(ref) : undefined) ?? []).map((p) => [p.id, p.name]),
    )

    const pickerOptions: DialogSelectOption<string>[] = []
    if (currentValue) {
      pickerOptions.push({
        value: "__clear__",
        title: tr(locale(), "Clear slot override", "清空此槽位覆盖"),
        category: tr(locale(), "Actions", "操作"),
        description: tr(locale(), "Fall back to parent slot or default model", "回退至上级槽位或默认模型"),
        onSelect: () => saveSlot(""),
      })
    }

    for (const model of availableModels) {
      const key = `${model.providerID}/${model.id}`
      const rawProvName = providerMap.get(model.providerID) ?? model.providerID
      const provName = localizedProviderName(model.providerID, rawProvName, locale())
      pickerOptions.push({
        value: key,
        title: model.name,
        category: provName,
        description: key,
        searchText: `${model.providerID} ${model.id} ${provName}`,
        footer: currentValue === key ? tr(locale(), "configured", "已选") : undefined,
        onSelect: () => saveSlot(key),
      })
    }

    pickerOptions.push({
      value: "__manual__",
      title: tr(locale(), "Enter custom providerID/modelID…", "手动输入 providerID/modelID…"),
      category: tr(locale(), "Custom", "自定义"),
      description: tr(
        locale(),
        availableModels.length === 0
          ? "No models discovered yet; type providerID/modelID manually"
          : "Type a model ID not listed above",
        availableModels.length === 0
          ? "暂未发现可用模型，请手动输入 providerID/modelID"
          : "手动输入未出现在列表中的模型 ID",
      ),
      onSelect: openManualPrompt,
    })

    dialog.replace(() => (
      <DialogSelect<string>
        title={tr(
          locale(),
          `Choose Model for ${slotName} slot (${slotScope()})`,
          `选择 ${slotName} 槽位模型（${scopeLabel(slotScope(), locale())}）`,
        )}
        searchInTitle
        titlePlaceholder={tr(locale(), "Search available models", "搜索可用模型")}
        options={pickerOptions}
        current={currentValue}
        onCancel={() => reopen("slots")}
      />
    ))
  }

  const openAddBindingWizard = () => {
    if (!client) return

    const askModelGlob = (presetPath: string, providerId: string) => {
      dialog.replace(() => (
        <DialogPrompt
          title={tr(
            locale(),
            "Model glob pattern (e.g. *claude*, *gemini*, *)",
            "模型匹配通配符（如 *claude*、*gemini*、*）",
          )}
          placeholder="*"
          value="*"
          onCancel={() => reopen("bindings")}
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
                toast.show({
                  variant: "success",
                  message: tr(
                    locale(),
                    `Bound preset (${bindingScope()})`,
                    `已添加预设绑定（${scopeLabel(bindingScope(), locale())}）`,
                  ),
                })
                reopen("bindings")
              })
              .catch((cause) => {
                toast.show({ variant: "error", message: cause instanceof Error ? cause.message : String(cause) })
                reopen("bindings")
              })
          }}
        />
      ))
    }

    const askProvider = (presetPath: string) => {
      dialog.replace(() => (
        <DialogPrompt
          title={tr(
            locale(),
            "Provider ID or glob (e.g. deepseek, newapi, *)",
            "渠道 ID 或通配符（如 deepseek、newapi、*）",
          )}
          placeholder="*"
          value="*"
          onCancel={() => reopen("bindings")}
          onConfirm={(providerRaw) => askModelGlob(presetPath, providerRaw)}
        />
      ))
    }

    const available = bindingsState()?.availablePresets ?? []
    if (available.length > 0) {
      dialog.replace(() => (
        <DialogSelect
          title={tr(
            locale(),
            `Select Preset (${bindingScope()} binding)`,
            `选择预设（${scopeLabel(bindingScope(), locale())}绑定）`,
          )}
          options={[
            ...available.map((item) => ({
              title: `${item.name} (${scopeLabel(item.scope, locale())})`,
              value: item.path,
              description: item.path,
              onSelect: () => askProvider(item.path),
            })),
            {
              title: tr(locale(), "Enter custom preset path…", "手动输入预设文件路径…"),
              value: "__custom__",
              onSelect: () =>
                dialog.replace(() => (
                  <DialogPrompt
                    title={tr(locale(), "Preset path (e.g. default.preset.json)", "预设路径（如 设定/预设/default.preset.json）")}
                    placeholder={tr(locale(), "default.preset.json", "设定/预设/default.preset.json")}
                    onCancel={() => reopen("bindings")}
                    onConfirm={(p) => {
                      if (p.trim()) askProvider(p.trim())
                      else reopen("bindings")
                    }}
                  />
                )),
            },
          ]}
          onCancel={() => reopen("bindings")}
        />
      ))
      return
    }

    dialog.replace(() => (
      <DialogPrompt
        title={tr(locale(), "Preset path (e.g. default.preset.json)", "预设路径（如 设定/预设/default.preset.json）")}
        placeholder={tr(locale(), "default.preset.json", "设定/预设/default.preset.json")}
        onCancel={() => reopen("bindings")}
        onConfirm={(p) => {
          if (p.trim()) askProvider(p.trim())
          else reopen("bindings")
        }}
      />
    ))
  }

  const options = createMemo<DialogSelectOption<string>[]>(() => {
    const items: DialogSelectOption<string>[] = []
    const loc = locale()
    const ref = locationCtx?.ref ?? dataCtx?.location.default()

    if (tab() === "providers") {
      const plaintextNotices = providersState()?.plaintextKeyProviders ?? []
      if (plaintextNotices.length > 0) {
        items.push({
          title: tr(
            loc,
            `⚠ Migrate ${plaintextNotices.length} legacy plaintext API key(s) out of opentrope.json`,
            `⚠ 发现 ${plaintextNotices.length} 个旧版明文 API 密钥，点击立即安全迁移`,
          ),
          category: tr(loc, "Security Notice", "安全提示"),
          value: "__migrate_plaintext__",
          description: plaintextNotices.map((n) => `${n.id} (${scopeLabel(n.scope, loc)})`).join(", "),
          footer: tr(loc, "migrate →", "去迁移 →"),
          footerColor: theme.text.feedback.warning.base,
          onSelect: openPlaintextMigrationDialog,
        })
      }

      items.push({
        title: `${tr(loc, "Write Scope", "写入作用域")}: ${scopeLabel(providerScope(), loc)}`,
        category: tr(loc, "Actions", "操作"),
        value: "__scope_provider__",
        description: tr(
          loc,
          "Target global (~/.config/opentrope) or project opentrope.json for custom gateways; keys stay out of JSON",
          "切换自定义网关写入全局或项目配置；API 密钥不以明文写入 JSON",
        ),
        footer: tr(loc, "toggle", "切换"),
        onSelect: () => setProviderScope((s) => (s === "global" ? "project" : "global")),
      })

      items.push({
        title: tr(loc, "+ Add provider / gateway", "+ 添加渠道或自定义网关"),
        category: tr(loc, "Actions", "操作"),
        value: "__add_provider__",
        description: tr(
          loc,
          "Official sign-in / API key (integrations) or custom Base URL gateway with /models probe",
          "官方登录 / API 密钥（内置集成），或自定义 Base URL 网关并自动探测 /models",
        ),
        onSelect: openAddProviderChoice,
      })

      const integrations = (ref ? dataCtx?.location.integration.list(ref) : undefined) ?? []
      const connectedIntegrations = integrations.filter(
        (integration) => integration.metadata?.source !== "mcp" && integration.connections.length > 0,
      )
      const allModels = (ref ? dataCtx?.location.model.list(ref) : undefined) ?? []
      const allProviders = (ref ? dataCtx?.location.provider.list(ref) : undefined) ?? []

      for (const integration of connectedIntegrations) {
        const providerIds = new Set(
          allProviders
            .filter((p) => p.id === integration.id || p.integrationID === integration.id)
            .map((p) => p.id),
        )
        providerIds.add(integration.id)
        const modelCount = allModels.filter((m) => providerIds.has(m.providerID) && m.status !== "deprecated").length
        const firstConn = integration.connections[0]
        const connLabel =
          integration.connections.length > 1
            ? tr(loc, `${integration.connections.length} connections`, `${integration.connections.length} 个连接`)
            : firstConn?.type === "credential"
              ? firstConn.label
              : firstConn
                ? `$${firstConn.name}`
                : ""
        const statusNeedsAuth = Boolean(firstConn?.status)
        items.push({
          title: localizedProviderName(integration.id, integration.name, loc),
          category: tr(loc, "Signed-in Integrations", "已登录集成渠道"),
          value: `integration:${integration.id}`,
          description: statusNeedsAuth
            ? tr(loc, `${connLabel} · sign in required`, `${connLabel} · 需要重新登录`)
            : connLabel || tr(loc, "Connected via credential store", "已通过凭证库连接"),
          footer: tr(loc, `${modelCount} model(s)`, `${modelCount} 个模型`),
          footerColor: statusNeedsAuth ? theme.text.feedback.warning.base : undefined,
          gutter: () => (
            <text fg={statusNeedsAuth ? theme.text.feedback.warning.base : theme.text.feedback.success.base}>
              {statusNeedsAuth ? "!" : "✓"}
            </text>
          ),
          onSelect: () => {
            dialog.replace(() => (
              <DialogIntegration
                integrationID={integration.id}
                autoConnect
                onConnected={() => {
                  syncHostConfig()
                  reopen("providers")
                }}
              />
            ))
          },
        })
      }

      for (const entry of providersState()?.providers ?? []) {
        const keyStatus = entry.hasPlaintextKey
          ? tr(loc, "plaintext (migrate!)", "明文（请迁移！）")
          : entry.apiKeyHint
            ? entry.apiKeyHint
            : entry.hasApiKey
              ? tr(loc, "configured", "已配置")
              : tr(loc, "credential store / none", "凭证库 / 无")
        items.push({
          title: entry.name && entry.name !== entry.id ? `${entry.id} (${entry.name})` : entry.id,
          category: tr(
            loc,
            `Custom Gateways (${entry.scope})`,
            `自定义网关（${scopeLabel(entry.scope, loc)}）`,
          ),
          value: `provider:${entry.scope}:${entry.id}`,
          description: `${entry.protocol} · ${entry.baseURL ?? tr(loc, "(default)", "（默认）")} · ${tr(loc, "key", "密钥")}: ${keyStatus}`,
          footer: tr(loc, `${entry.models.length} model(s)`, `${entry.models.length} 个模型`),
          footerColor: entry.hasPlaintextKey ? theme.text.feedback.warning.base : undefined,
          onSelect: () => openProviderActions(entry),
        })
      }

      return items
    }

    if (tab() === "slots") {
      const slots = slotsState()
      const current = slotScope() === "project" ? slots?.projectSlots : slots?.globalSlots
      const sessionModel = local?.model.current()
      const activeAgentId = local?.agent.current()?.id ?? "write"
      const activeSlot = slotForAgent(activeAgentId)
      const isOverride = local?.model.isExplicitOverride() ?? false
      const matchedBinding = sessionModel
        ? matchPresetBinding(
            bindingsState()?.bindings.map((b) => b.binding),
            sessionModel.providerID,
            sessionModel.modelID,
          )
        : undefined
      const unsetText = tr(loc, "(unset)", "（未设置）")

      items.push({
        title: `${tr(loc, "Actually used by this session", "当前会话实际使用模型")}: ${
          sessionModel ? `${sessionModel.providerID}/${sessionModel.modelID}` : unsetText
        }`,
        category: tr(loc, "Current Session", "当前会话状态"),
        value: "__session_actual__",
        description: `${tr(loc, "Mode", "模式")}: ${activeAgentId} · ${
          isOverride
            ? tr(loc, "Explicit session override", "会话临时覆盖")
            : tr(loc, `Following ${activeSlot} slot`, `跟随 ${activeSlot} 槽位`)
        }`,
        footer: isOverride ? tr(loc, "override", "临时覆盖") : activeSlot,
        footerColor: isOverride ? theme.text.feedback.warning.base : undefined,
      })

      items.push({
        title: `${tr(loc, "Active preset binding", "当前匹配预设绑定")}: ${
          matchedBinding ? matchedBinding.preset : tr(loc, "(none)", "（无）")
        }`,
        category: tr(loc, "Current Session", "当前会话状态"),
        value: "__session_preset__",
        description: matchedBinding
          ? `${tr(loc, "Matched rule", "匹配规则")}: ${matchedBinding.provider_id} / ${matchedBinding.model_glob}`
          : tr(loc, "No preset binding rule matches the active session model", "当前会话模型未命中预设绑定规则"),
        footer: matchedBinding ? tr(loc, "matched", "已命中") : tr(loc, "none", "未命中"),
      })

      items.push({
        title: `${tr(loc, "Write Scope", "写入作用域")}: ${scopeLabel(slotScope(), loc)}`,
        category: tr(loc, "Model Slots", "模型槽位"),
        value: "__scope_slot__",
        description: tr(
          loc,
          "Choose whether slot edits target global or project opentrope.models",
          "选择槽位修改写入全局配置还是当前项目的 opentrope.models",
        ),
        footer: tr(loc, "toggle", "切换"),
        onSelect: () => setSlotScope((s) => (s === "global" ? "project" : "global")),
      })

      for (const name of ["main", "planner", "logistics"] as const) {
        const effVal = slots?.effectiveSlots[name]
        const slotMatchedPreset =
          effVal && effVal.includes("/")
            ? matchPresetBinding(
                bindingsState()?.bindings.map((b) => b.binding),
                effVal.slice(0, effVal.indexOf("/")),
                effVal.slice(effVal.indexOf("/") + 1),
              )
            : undefined
        const effectiveDesc = `${tr(loc, "Configured", "生效槽位")}: ${effVal ?? unsetText}`
        const sessionNote =
          name === activeSlot && sessionModel
            ? ` · ${tr(loc, "Session", "当前会话")}: ${sessionModel.providerID}/${sessionModel.modelID}`
            : ""
        const presetNote = slotMatchedPreset
          ? ` · ${tr(loc, "Preset", "预设")}: ${slotMatchedPreset.preset}`
          : ""
        items.push({
          title: slotDisplayName(name, loc),
          category: tr(loc, "Model Slots", "模型槽位"),
          value: `slot:${name}`,
          description: `${effectiveDesc}${sessionNote}${presetNote}`,
          footer: current?.[name] ?? unsetText,
          onSelect: () => editSlotValue(name, current?.[name]),
        })
      }

      for (const row of slots?.preview ?? []) {
        items.push({
          title: `${row.agentId} (${row.role})`,
          category: tr(loc, "Resolved Agent Preview", "各角色生效预览"),
          value: `preview:${row.agentId}`,
          description: tr(
            loc,
            `Requested slot: ${row.requestedSlot} (resolved from ${row.resolvedFrom})`,
            `目标槽位：${row.requestedSlot}（来源：${row.resolvedFrom}）`,
          ),
          footer: row.modelKey || unsetText,
        })
      }
      return items
    }

    const bindings = bindingsState()
    items.push({
      title: `${tr(loc, "Write Scope", "写入作用域")}: ${scopeLabel(bindingScope(), loc)}`,
      category: tr(loc, "Preset Bindings", "预设绑定"),
      value: "__scope_binding__",
      description: tr(
        loc,
        "Project bindings usually stay in workspace opentrope.json",
        "项目级预设绑定通常保存在当前工作区的 opentrope.json 中",
      ),
      footer: tr(loc, "toggle", "切换"),
      onSelect: () => setBindingScope((s) => (s === "project" ? "global" : "project")),
    })
    items.push({
      title: tr(loc, "+ Add preset binding rule", "+ 添加预设绑定规则"),
      category: tr(loc, "Preset Bindings", "预设绑定"),
      value: "__add_binding__",
      description: tr(
        loc,
        `Browse ${bindings?.availablePresets.length ?? 0} available preset(s) or bind by path`,
        `浏览 ${bindings?.availablePresets.length ?? 0} 个可用预设或按路径绑定`,
      ),
      onSelect: openAddBindingWizard,
    })

    for (const item of bindings?.bindings ?? []) {
      items.push({
        title: `${item.binding.provider_id} / ${item.binding.model_glob} -> ${item.binding.preset}`,
        category: tr(loc, `Rules (${item.scope})`, `绑定规则（${scopeLabel(item.scope, loc)}）`),
        value: `binding:${item.scope}:${item.index}`,
        description:
          item.binding.enabled === false ? tr(loc, "Disabled", "已禁用") : tr(loc, "Enabled", "已启用"),
        footer: scopeLabel(item.scope, loc),
        onSelect: () => {
          if (!client) return
          dialog.replace(() => (
            <DialogSelect
              title={tr(locale(), "Preset Binding Action", "预设绑定操作")}
              description={`${item.binding.provider_id} / ${item.binding.model_glob} -> ${item.binding.preset}`}
              renderFilter={false}
              options={[
                {
                  title:
                    item.binding.enabled === false
                      ? tr(locale(), "Enable rule", "启用规则")
                      : tr(locale(), "Disable rule", "禁用规则"),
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
                        reopen("bindings")
                      })
                      .catch((cause) => {
                        toast.show({
                          variant: "error",
                          message: cause instanceof Error ? cause.message : String(cause),
                        })
                        reopen("bindings")
                      })
                  },
                },
                {
                  title: tr(locale(), "Delete binding", "删除此绑定规则"),
                  value: "delete",
                  onSelect: () => {
                    void client
                      .deleteConfigPresetBinding({ dir: effectiveDir, scope: item.scope, index: item.index })
                      .then(() => {
                        syncHostConfig()
                        reopen("bindings")
                      })
                      .catch((cause) => {
                        toast.show({
                          variant: "error",
                          message: cause instanceof Error ? cause.message : String(cause),
                        })
                        reopen("bindings")
                      })
                  },
                },
              ]}
              onCancel={() => reopen("bindings")}
            />
          ))
        },
      })
    }

    for (const file of bindings?.availablePresets ?? []) {
      items.push({
        title: file.name,
        category: tr(loc, `Preset Files (${file.scope})`, `可用预设文件（${scopeLabel(file.scope, loc)}）`),
        value: `file:${file.scope}:${file.id}`,
        description: file.path,
        footer: scopeLabel(file.scope, loc),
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
      title={tr(locale(), "Providers & Models Hub", "渠道与模型中心")}
      placeholder={tr(locale(), "Search providers, slots, or bindings", "搜索渠道、槽位或预设绑定")}
      titleView={
        <box flexDirection="column" gap={0}>
          <DialogHeader
            title={tr(locale(), "Providers & Models Hub", "渠道与模型中心")}
            closeLabel={tr(locale(), "esc close", "esc 关闭")}
          />
          {tabHeader}
        </box>
      }
      options={options()}
      bindings={[
        {
          bind: "ctrl+1",
          title: tr(locale(), "Providers tab", "渠道与网关标签"),
          group: "OpenTrope",
          run: () => setTab("providers"),
        },
        {
          bind: "ctrl+2",
          title: tr(locale(), "Slots tab", "模型槽位标签"),
          group: "OpenTrope",
          run: () => setTab("slots"),
        },
        {
          bind: "ctrl+3",
          title: tr(locale(), "Bindings tab", "预设绑定标签"),
          group: "OpenTrope",
          run: () => setTab("bindings"),
        },
        {
          bind: "tab",
          title: tr(locale(), "Next tab", "下一标签页"),
          group: "OpenTrope",
          run: () => {
            setTab((cur) => (cur === "providers" ? "slots" : cur === "slots" ? "bindings" : "providers"))
          },
        },
        {
          bind: "ctrl+r",
          title: tr(locale(), "Refresh", "刷新"),
          group: "OpenTrope",
          run: () => {
            void refreshAll()
          },
        },
      ]}
      footer={
        <DialogFooter
          actions={{
            secondary: [{ title: tr(locale(), "switch tab", "切换标签"), key: "ctrl+1/2/3/tab" }],
            primary: [{ title: tr(locale(), "refresh", "刷新"), key: "ctrl+r" }],
          }}
        />
      }
    />
  )
}
