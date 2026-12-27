import type {
  ConfigWriteScope,
  ConfiguredProviderEntryDto,
  GatewayProtocolDto,
  GatewayTemplateSummaryDto,
  ProbeProviderResponse,
} from "@opencode/client/opentrope"
import type { IntegrationInfo, ModelInfo, ProviderInfo } from "@opencode/client/promise"
import { usePlugin, type DialogHandle, type SelectOption } from "@opencode/plugin/gui"
import { createMemo, createSignal, For, Match, onMount, Show, Switch } from "solid-js"
import { createStore } from "solid-js/store"
import { HubIntegrationPanel } from "./hub-integration-panel"
import {
  buildCustomGatewayPayload,
  buildHeaderDraftRows,
  buildModelPickerGroups,
  buildOfficialOverridePayload,
  buildOfficialProviderOptions,
  buildSingleSlotClearPayload,
  buildSlotUpdatePayload,
  canSaveOfficialGatewayHeader,
  capProbedModels,
  computeSessionSlotStatus,
  gatewayModelsFromConfigured,
  isNonMcpIntegration,
  isOfficialOverrideEntry,
  MAX_PROBED_MODELS,
  sortIntegrationsForHub,
  validateGatewayKeyInput,
  type GatewayKeyStrategy,
  type GatewayModelDraftRow,
  type HeaderDraftRow,
  type HubAddPath,
  type HubSlotName,
  type HubTab,
} from "./hub-state"
import { StoryPresetBindingsPanel } from "./preset-bindings-panel"
import {
  getOfficialProviderSpec,
  isSecretGatewayHeaderName,
  previewNormalizedProviderBaseURL,
} from "./provider-url"
import { useStoryRuntime } from "./runtime"

const PROTOCOL_OPTIONS: ReadonlyArray<{ readonly value: GatewayProtocolDto; readonly label: string }> = [
  { value: "openai-compatible", label: "OpenAI Compatible (/chat/completions)" },
  { value: "openai-responses", label: "OpenAI Responses (/responses)" },
  { value: "anthropic", label: "Anthropic (/v1/messages)" },
  { value: "google", label: "Google Gemini (/v1beta)" },
]

const SLOT_NAMES: readonly HubSlotName[] = ["main", "planner", "logistics"]

export default function StoryHubDialog(props: { readonly dialog: DialogHandle }) {
  const ctx = usePlugin()
  const runtime = useStoryRuntime()
  const ui = ctx.ui

  const [tab, setTab] = createSignal<HubTab>("providers")
  const [busy, setBusy] = createSignal(false)
  const [providerScope, setProviderScope] = createSignal<ConfigWriteScope>("global")
  const [addPath, setAddPath] = createSignal<HubAddPath>("none")
  const [selectedIntegrationId, setSelectedIntegrationId] = createSignal<string | undefined>(undefined)

  // Path B: Official built-in provider proxy override form state
  const [officialForm, setOfficialForm] = createStore<{
    providerId: string
    scope: ConfigWriteScope
    baseURL: string
    headers: HeaderDraftRow[]
    newHeaderName: string
    newHeaderValue: string
    newHeaderSecret: boolean
    probeResult: ProbeProviderResponse | undefined
  }>({
    providerId: "google",
    scope: "global",
    baseURL: "",
    headers: [],
    newHeaderName: "",
    newHeaderValue: "",
    newHeaderSecret: true,
    probeResult: undefined,
  })

  // Path C: Custom gateway form state
  const [gatewayForm, setGatewayForm] = createStore<{
    scope: ConfigWriteScope
    id: string
    name: string
    template: string
    protocol: GatewayProtocolDto
    baseURL: string
    keyStrategy: GatewayKeyStrategy
    apiKeyInput: string
    models: GatewayModelDraftRow[]
    newModelId: string
    newModelName: string
    newModelUpstreamId: string
    probeResult: ProbeProviderResponse | undefined
  }>({
    scope: "global",
    id: "",
    name: "",
    template: "",
    protocol: "openai-compatible",
    baseURL: "",
    keyStrategy: "credential",
    apiKeyInput: "",
    models: [],
    newModelId: "",
    newModelName: "",
    newModelUpstreamId: "",
    probeResult: undefined,
  })

  // Tab 2: 3-tier model slots form state
  const [slotsForm, setSlotsForm] = createStore<{
    scope: ConfigWriteScope
    main: string
    planner: string
    logistics: string
  }>({
    scope: "global",
    main: "",
    planner: "",
    logistics: "",
  })

  const locationRef = createMemo(() => {
    const server = runtime.activeServer()

    if (!server) return undefined

    const dir = runtime.activeDirectory()

    return dir ? { directory: dir } : server.data.location.default()
  })

  const hostIntegrations = createMemo<readonly IntegrationInfo[]>(() => {
    const server = runtime.activeServer()
    const ref = locationRef()

    if (!server || !ref) return []

    return sortIntegrationsForHub(server.data.location.integration.list(ref) ?? [])
  })

  const hostProviders = createMemo<readonly ProviderInfo[]>(() => {
    const server = runtime.activeServer()
    const ref = locationRef()

    if (!server || !ref) return []

    return server.data.location.provider.list(ref) ?? []
  })

  const hostModels = createMemo<readonly ModelInfo[]>(() => {
    const server = runtime.activeServer()
    const ref = locationRef()

    if (!server || !ref) return []

    return server.data.location.model.list(ref) ?? []
  })

  const signedInIntegrations = createMemo(() =>
    hostIntegrations().filter((integration) => isNonMcpIntegration(integration) && integration.connections.length > 0),
  )

  const configuredProviders = createMemo(() => runtime.data.providers?.providers ?? [])

  const officialProviderOptions = createMemo(() =>
    buildOfficialProviderOptions(hostIntegrations(), configuredProviders()),
  )

  const officialOverrides = createMemo(() => configuredProviders().filter(isOfficialOverrideEntry))

  const customGateways = createMemo(() => configuredProviders().filter((entry) => !isOfficialOverrideEntry(entry)))

  const plaintextNotices = createMemo(() => runtime.data.providers?.plaintextKeyProviders ?? [])

  const selectedOfficialOption = createMemo(() =>
    officialProviderOptions().find((entry) => entry.id.toLowerCase() === officialForm.providerId.toLowerCase()),
  )

  const officialSpec = createMemo(() => getOfficialProviderSpec(officialForm.providerId))

  const officialPreview = createMemo(() => {
    if (!officialForm.baseURL.trim()) return undefined

    return previewNormalizedProviderBaseURL(
      officialForm.providerId,
      officialForm.baseURL,
      selectedOfficialOption()?.protocol ?? officialSpec()?.protocol,
    )
  })

  const officialPreviewValid = createMemo(() => {
    const current = officialPreview()

    return current?.ok ? current : undefined
  })

  const officialPreviewError = createMemo(() => {
    const current = officialPreview()

    return current && !current.ok ? current.error : undefined
  })

  const hasStoredSecretHeaders = createMemo(() => officialForm.headers.some((row) => row.secret && row.stored))

  const gatewayPreview = createMemo(() => {
    if (!gatewayForm.baseURL.trim()) return undefined

    return previewNormalizedProviderBaseURL(
      gatewayForm.id.trim() || "custom",
      gatewayForm.baseURL,
      gatewayForm.protocol,
    )
  })

  const gatewayPreviewValid = createMemo(() => {
    const current = gatewayPreview()

    return current?.ok ? current : undefined
  })

  const gatewayPreviewError = createMemo(() => {
    const current = gatewayPreview()

    return current && !current.ok ? current.error : undefined
  })

  const modelPickerGroups = createMemo(() => buildModelPickerGroups(hostModels(), hostProviders()))

  const currentSessionModel = createMemo(() => {
    const composerModel = ctx.screen.current()?.composer.model()

    if (composerModel) return { providerID: composerModel.providerID, modelID: composerModel.modelID }

    const session = ctx.sessions.current()
    const durableModel = session ? session.server.data.session.get(session.id)?.model : undefined

    if (!durableModel) return undefined

    return { providerID: durableModel.providerID, modelID: durableModel.id }
  })

  const sessionSlotStatus = createMemo(() =>
    computeSessionSlotStatus({
      mode: runtime.activeMode(),
      sessionModel: currentSessionModel(),
      effectiveSlots: runtime.data.slots?.effectiveSlots,
      bindings: runtime.data.presetBindings?.bindings.map((entry) => entry.binding),
    }),
  )

  const syncOfficialSelection = (providerId: string, scope: ConfigWriteScope) => {
    const existing = configuredProviders().find(
      (entry) => entry.id.toLowerCase() === providerId.toLowerCase() && entry.scope === scope,
    )

    setOfficialForm({
      providerId,
      scope,
      baseURL: existing?.baseURL ?? "",
      headers: [...buildHeaderDraftRows(existing)],
      newHeaderName: "",
      newHeaderValue: "",
      probeResult: undefined,
    })
  }

  const syncSlotsSelection = (scope: ConfigWriteScope) => {
    const source = scope === "project" ? runtime.data.slots?.projectSlots : runtime.data.slots?.globalSlots

    setSlotsForm({
      scope,
      main: source?.main ?? "",
      planner: source?.planner ?? "",
      logistics: source?.logistics ?? "",
    })
  }

  const refreshHub = async () => {
    await runtime.refreshConfig()
    const server = runtime.activeServer()
    const ref = locationRef()

    if (server && ref) {
      await Promise.all([
        server.data.location.integration.sync(ref),
        server.data.location.provider.sync(ref),
        server.data.location.model.sync(ref),
      ]).catch(() => undefined)
    }
  }

  onMount(() => {
    void refreshHub().then(() => {
      syncOfficialSelection(officialForm.providerId, officialForm.scope)
      syncSlotsSelection(slotsForm.scope)
    })
  })

  const showError = (cause: Error | string | number | boolean | null | undefined) => {
    ctx.toast.show({
      variant: "error",
      title: runtime.t("common.requestFailed"),
      description: cause instanceof Error ? cause.message : String(cause),
    })
  }

  const handleProviderScopeChange = (nextScope: ConfigWriteScope) => {
    setProviderScope(nextScope)
    syncOfficialSelection(officialForm.providerId, nextScope)
    setGatewayForm("scope", nextScope)
  }

  const openPathA = (integrationId?: string) => {
    setSelectedIntegrationId(integrationId)
    setAddPath("integration")
  }

  const openPathB = (providerId?: string, scope?: ConfigWriteScope) => {
    const targetScope = scope ?? providerScope()
    const targetId = providerId ?? officialForm.providerId

    setProviderScope(targetScope)
    syncOfficialSelection(targetId, targetScope)
    setAddPath("override")
  }

  const openPathC = () => {
    setGatewayForm({
      scope: providerScope(),
      id: "",
      name: "",
      template: "",
      protocol: "openai-compatible",
      baseURL: "",
      keyStrategy: "credential",
      apiKeyInput: "",
      models: [],
      newModelId: "",
      newModelName: "",
      newModelUpstreamId: "",
      probeResult: undefined,
    })
    setAddPath("gateway")
  }

  // --- Official Provider Proxy Override actions ---

  const addOfficialHeader = () => {
    const name = officialForm.newHeaderName.trim()
    const value = officialForm.newHeaderValue.trim()

    if (!name || !value) return

    const useSecret = officialForm.newHeaderSecret

    if (!canSaveOfficialGatewayHeader(name, value, useSecret)) {
      ctx.toast.show({
        variant: "error",
        title: runtime.t("common.requestFailed"),
        description: runtime.t("hub.official.headerProjectPlaintextError"),
      })

      return
    }

    const filtered = officialForm.headers.filter((row) => row.name.toLowerCase() !== name.toLowerCase())

    setOfficialForm({
      headers: [...filtered, { name, value, secret: useSecret, stored: false }],
      newHeaderName: "",
      newHeaderValue: "",
    })
  }

  const removeOfficialHeader = (name: string) => {
    setOfficialForm(
      "headers",
      officialForm.headers.filter((row) => row.name !== name),
    )
  }

  const clearStoredSecretHeaders = async () => {
    const api = runtime.client()

    if (!api) return

    const confirmed = await ctx.dialogs.confirm({
      title: runtime.t("hub.official.headerClearStoredConfirm", { provider: officialForm.providerId }),
      confirm: runtime.t("hub.official.headerClearStored"),
      danger: true,
    })

    if (!confirmed) return

    setBusy(true)

    await api
      .upsertConfigProvider({
        dir: runtime.activeDirectory(),
        scope: officialForm.scope,
        id: officialForm.providerId,
        builtinOverride: true,
        clearSecretHeaders: true,
      })
      .then(async () => {
        await runtime.syncHostConfig()
        syncOfficialSelection(officialForm.providerId, officialForm.scope)
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.official.headerCleared", { provider: officialForm.providerId }),
        })
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  const saveOfficialOverride = async () => {
    const api = runtime.client()

    if (!api) return

    const built = buildOfficialOverridePayload({
      dir: runtime.activeDirectory(),
      scope: officialForm.scope,
      providerId: officialForm.providerId,
      protocol: selectedOfficialOption()?.protocol ?? officialSpec()?.protocol,
      rawBaseURL: officialForm.baseURL,
      headers: officialForm.headers,
    })

    if (!built.ok) {
      ctx.toast.show({
        variant: "error",
        title: runtime.t("common.requestFailed"),
        description:
          built.errorCode === "plaintext_header"
            ? runtime.t("hub.official.headerProjectPlaintextError")
            : built.message,
      })

      return
    }

    setBusy(true)

    await api
      .upsertConfigProvider(built.payload)
      .then(async () => {
        await runtime.syncHostConfig()
        syncOfficialSelection(officialForm.providerId, officialForm.scope)
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.official.saved", { provider: officialForm.providerId }),
        })
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  const probeOfficialOverride = async (target?: {
    readonly providerId: string
    readonly protocol?: GatewayProtocolDto
    readonly baseURL?: string
    readonly headers?: Readonly<Record<string, string>>
    readonly toastOnly?: boolean
  }) => {
    const api = runtime.client()

    if (!api) return

    const providerId = target?.providerId ?? officialForm.providerId
    const protocol = target?.protocol ?? selectedOfficialOption()?.protocol ?? officialSpec()?.protocol
    const preview = officialPreview()

    const targetBase =
      target?.baseURL ?? (preview?.ok ? preview.effectiveBaseURL : officialSpec()?.officialBaseURL)

    if (!targetBase) return

    const headers: Record<string, string> = {}

    if (target?.headers) {
      Object.assign(headers, target.headers)
    } else {
      for (const row of officialForm.headers) {
        if (row.value.trim()) headers[row.name] = row.value.trim()
      }
    }

    setBusy(true)

    await api
      .probeConfigProvider({
        dir: runtime.activeDirectory(),
        providerId,
        protocol,
        baseURL: targetBase,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
      })
      .then((res) => {
        if (target?.toastOnly) {
          ctx.toast.show({
            variant: res.ok ? "success" : "error",
            title: res.ok
              ? runtime.t("hub.official.probeOk", { latency: res.latencyMs, count: res.models.length })
              : runtime.t("hub.official.probeFail", { error: res.error ?? "Unknown error" }),
            description: res.endpointUrl,
          })

          return
        }

        setOfficialForm("probeResult", res)
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  const resetOfficialOverride = async (providerId = officialForm.providerId, scope = officialForm.scope) => {
    const api = runtime.client()

    if (!api) return

    setBusy(true)

    await api
      .upsertConfigProvider({
        dir: runtime.activeDirectory(),
        scope,
        id: providerId,
        builtinOverride: true,
        clearBaseURL: true,
        clearHeaders: true,
        clearSecretHeaders: true,
      })
      .then(async () => {
        await runtime.syncHostConfig()

        if (providerId === officialForm.providerId && scope === officialForm.scope) {
          setOfficialForm({ baseURL: "", headers: [], probeResult: undefined })
        }

        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.official.resetDone", { provider: providerId }),
        })
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  // --- Custom Base URL Gateway actions ---

  const applyGatewayTemplate = (tpl: GatewayTemplateSummaryDto) => {
    setGatewayForm({
      id: tpl.id,
      name: tpl.name,
      template: tpl.id,
      protocol: tpl.protocol,
      baseURL: tpl.defaultBaseURL,
      keyStrategy: tpl.env[0] ? "env" : "credential",
      apiKeyInput: tpl.env[0] ? `{env:${tpl.env[0]}}` : "",
      models: [...gatewayModelsFromConfigured(tpl.models)],
      probeResult: undefined,
    })
  }

  const editCustomGateway = (entry: ConfiguredProviderEntryDto) => {
    const hasEnvKey = Boolean(entry.apiKeyHint?.startsWith("{env:"))

    setProviderScope(entry.scope)
    setGatewayForm({
      scope: entry.scope,
      id: entry.id,
      name: entry.name ?? entry.id,
      template: entry.template ?? "",
      protocol: entry.protocol,
      baseURL: entry.baseURL ?? "",
      keyStrategy: hasEnvKey ? "env" : "credential",
      apiKeyInput: hasEnvKey ? (entry.apiKeyHint ?? "") : "",
      models: [...gatewayModelsFromConfigured(entry.models)],
      newModelId: "",
      newModelName: "",
      newModelUpstreamId: "",
      probeResult: undefined,
    })
    setAddPath("gateway")
  }

  const addGatewayModelRow = () => {
    const id = gatewayForm.newModelId.trim()

    if (!id) return

    const name = gatewayForm.newModelName.trim()
    const modelID = gatewayForm.newModelUpstreamId.trim()
    const existingIndex = gatewayForm.models.findIndex((row) => row.id === id)

    if (existingIndex >= 0) {
      setGatewayForm("models", existingIndex, { id, name, modelID })
    } else {
      setGatewayForm("models", [...gatewayForm.models, { id, name, modelID }])
    }

    setGatewayForm({ newModelId: "", newModelName: "", newModelUpstreamId: "" })
  }

  const updateGatewayModelRow = (index: number, field: "name" | "modelID", value: string) => {
    setGatewayForm("models", index, (row) => (field === "name" ? { ...row, name: value } : { ...row, modelID: value }))
  }

  const removeGatewayModelRow = (index: number) => {
    setGatewayForm(
      "models",
      gatewayForm.models.filter((_, i) => i !== index),
    )
  }

  const storeGatewayCredentialSecret = async (id: string, label: string, secret: string): Promise<boolean> => {
    const server = runtime.activeServer()

    if (!server) {
      ctx.toast.show({
        variant: "error",
        title: runtime.t("common.requestFailed"),
        description: runtime.t("hub.gateways.credentialUnavailable"),
      })

      return false
    }

    await server.client.credential.create({
      integrationID: id,
      label: label || id,
      value: { type: "key", key: secret },
      activate: true,
    })

    return true
  }

  const saveCustomGateway = async (overrideModels?: readonly GatewayModelDraftRow[]) => {
    const api = runtime.client()
    const cleanId = gatewayForm.id.trim()

    if (!api || !cleanId) return

    const keyValidation = validateGatewayKeyInput(gatewayForm.keyStrategy, gatewayForm.apiKeyInput)

    if (!keyValidation.ok) {
      ctx.toast.show({
        variant: "error",
        title: runtime.t("common.requestFailed"),
        description:
          keyValidation.errorCode === "plaintext_rejected"
            ? runtime.t("hub.gateways.apiKeyPlaintextRejected")
            : runtime.t("hub.gateways.apiKeyEnvRequired"),
      })

      return
    }

    const preview = gatewayPreview()

    if (gatewayForm.baseURL.trim() && preview && !preview.ok) {
      ctx.toast.show({
        variant: "error",
        title: runtime.t("common.requestFailed"),
        description: preview.error,
      })

      return
    }

    setBusy(true)

    await Promise.resolve()
      .then(async () => {
        if (keyValidation.secretForCredentialStore) {
          const ok = await storeGatewayCredentialSecret(
            cleanId,
            gatewayForm.name.trim() || cleanId,
            keyValidation.secretForCredentialStore,
          )

          if (!ok) return
        }

        const payload = buildCustomGatewayPayload({
          dir: runtime.activeDirectory(),
          scope: gatewayForm.scope,
          id: cleanId,
          name: gatewayForm.name,
          template: gatewayForm.template,
          protocol: gatewayForm.protocol,
          baseURL: gatewayForm.baseURL,
          apiKeyForConfig: keyValidation.apiKeyForConfig,
          models: overrideModels ?? gatewayForm.models,
          replaceModels: true,
        })

        await api.upsertConfigProvider(payload)

        if (gatewayForm.keyStrategy === "credential") {
          setGatewayForm("apiKeyInput", "")
        }

        await runtime.syncHostConfig()
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.gateways.saved", { id: cleanId }),
        })
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  const probeCustomGatewayForm = async () => {
    const api = runtime.client()

    if (!api || !gatewayForm.baseURL.trim()) return

    const keyValidation = validateGatewayKeyInput(gatewayForm.keyStrategy, gatewayForm.apiKeyInput)

    if (!keyValidation.ok) {
      ctx.toast.show({
        variant: "error",
        title: runtime.t("common.requestFailed"),
        description:
          keyValidation.errorCode === "plaintext_rejected"
            ? runtime.t("hub.gateways.apiKeyPlaintextRejected")
            : runtime.t("hub.gateways.apiKeyEnvRequired"),
      })

      return
    }

    setBusy(true)

    await api
      .probeConfigProvider({
        dir: runtime.activeDirectory(),
        providerId: gatewayForm.id.trim() || undefined,
        protocol: gatewayForm.protocol,
        baseURL: gatewayForm.baseURL.trim(),
        apiKey: keyValidation.secretForCredentialStore ?? keyValidation.apiKeyForConfig,
      })
      .then(async (res) => {
        setGatewayForm("probeResult", res)

        if (!res.ok) return

        if (res.models.length === 0) {
          ctx.toast.show({
            variant: "default",
            title: runtime.t("hub.gateways.probeZeroModels", { latency: res.latencyMs }),
          })

          return
        }

        const discovered = capProbedModels(res.models, MAX_PROBED_MODELS)
        setGatewayForm("models", [...discovered])

        const cleanId = gatewayForm.id.trim()

        if (!cleanId) return

        if (keyValidation.secretForCredentialStore) {
          const ok = await storeGatewayCredentialSecret(
            cleanId,
            gatewayForm.name.trim() || cleanId,
            keyValidation.secretForCredentialStore,
          )

          if (!ok) return

          setGatewayForm("apiKeyInput", "")
        }

        const payload = buildCustomGatewayPayload({
          dir: runtime.activeDirectory(),
          scope: gatewayForm.scope,
          id: cleanId,
          name: gatewayForm.name,
          template: gatewayForm.template,
          protocol: gatewayForm.protocol,
          baseURL: gatewayForm.baseURL,
          apiKeyForConfig: keyValidation.apiKeyForConfig,
          models: discovered,
          replaceModels: true,
        })

        await api.upsertConfigProvider(payload)
        await runtime.syncHostConfig()
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.gateways.probeSynced", {
            id: cleanId,
            count: discovered.length,
            latency: res.latencyMs,
          }),
        })
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  const probeAndSyncConfiguredGateway = async (entry: ConfiguredProviderEntryDto) => {
    const api = runtime.client()

    if (!api || !entry.baseURL) return

    setBusy(true)

    await api
      .probeConfigProvider({
        dir: runtime.activeDirectory(),
        providerId: entry.id,
        protocol: entry.protocol,
        baseURL: entry.baseURL,
      })
      .then(async (res) => {
        if (!res.ok) {
          ctx.toast.show({
            variant: "error",
            title: runtime.t("hub.official.probeFail", { error: res.error ?? "Unknown error" }),
          })

          return
        }

        if (res.models.length === 0) {
          ctx.toast.show({
            variant: "default",
            title: runtime.t("hub.gateways.probeZeroModels", { latency: res.latencyMs }),
          })

          return
        }

        const discovered = capProbedModels(res.models, MAX_PROBED_MODELS)

        await api.upsertConfigProvider({
          dir: runtime.activeDirectory(),
          scope: entry.scope,
          id: entry.id,
          protocol: entry.protocol,
          baseURL: entry.baseURL,
          models: discovered.map((row) => ({
            id: row.id,
            name: row.name || undefined,
            modelID: row.modelID || undefined,
          })),
        })
        await runtime.syncHostConfig()
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.gateways.probeSynced", {
            id: entry.id,
            count: discovered.length,
            latency: res.latencyMs,
          }),
        })
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  const deleteCustomGateway = async (entry: ConfiguredProviderEntryDto) => {
    const api = runtime.client()

    if (!api) return

    const confirmed = await ctx.dialogs.confirm({
      title: runtime.t("hub.gateways.deleteConfirm", {
        id: entry.id,
        scope: entry.scope === "global" ? runtime.t("common.scopeGlobal") : runtime.t("common.scopeProject"),
      }),
      confirm: runtime.t("common.delete"),
      danger: true,
    })

    if (!confirmed) return

    setBusy(true)

    await api
      .deleteConfigProvider({ dir: runtime.activeDirectory(), scope: entry.scope, id: entry.id })
      .then(async () => {
        await runtime.syncHostConfig()
        ctx.toast.show({ variant: "success", title: runtime.t("hub.gateways.deleted", { id: entry.id }) })
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  const migratePlaintextKeys = async (mode: "credential" | "env") => {
    const api = runtime.client()

    if (!api) return

    setBusy(true)

    await api
      .migrateConfigProviderKeys({ dir: runtime.activeDirectory(), mode })
      .then(async (res) => {
        const server = runtime.activeServer()

        if (mode === "credential" && server) {
          for (const item of res.migrated) {
            if (!item.migratedValue) continue

            await server.client.credential
              .create({
                integrationID: item.id,
                label: item.id,
                value: { type: "key", key: item.migratedValue },
                activate: true,
              })
              .catch(() => undefined)
          }
        }

        await runtime.syncHostConfig()
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.gateways.migrated", { count: res.migrated.length }),
        })
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  // --- Tab 2: Model Slots actions ---

  const saveSlots = async () => {
    const api = runtime.client()

    if (!api) return

    setBusy(true)

    await api
      .updateConfigSlots(
        buildSlotUpdatePayload({
          dir: runtime.activeDirectory(),
          scope: slotsForm.scope,
          main: slotsForm.main,
          planner: slotsForm.planner,
          logistics: slotsForm.logistics,
        }),
      )
      .then(async () => {
        await runtime.syncHostConfig()
        syncSlotsSelection(slotsForm.scope)
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.slots.saved", {
            scope: slotsForm.scope === "global" ? runtime.t("common.scopeGlobal") : runtime.t("common.scopeProject"),
          }),
        })
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  const clearSingleSlot = async (slot: HubSlotName) => {
    const api = runtime.client()

    if (!api) return

    setBusy(true)

    await api
      .updateConfigSlots(
        buildSingleSlotClearPayload({
          dir: runtime.activeDirectory(),
          scope: slotsForm.scope,
          slot,
        }),
      )
      .then(async () => {
        setSlotsForm(slot, "")
        await runtime.syncHostConfig()
        syncSlotsSelection(slotsForm.scope)
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.slots.cleared", {
            slot,
            scope: slotsForm.scope === "global" ? runtime.t("common.scopeGlobal") : runtime.t("common.scopeProject"),
          }),
        })
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  const openSlotModelPicker = async (slot: HubSlotName) => {
    const currentValue = slotsForm[slot].trim()
    const options: SelectOption<string>[] = []

    if (currentValue) {
      options.push({
        value: "__clear__",
        title: runtime.t("hub.slots.pickerClear"),
        description: runtime.t("hub.slots.pickerClearDesc"),
      })
    }

    for (const group of modelPickerGroups()) {
      for (const item of group.items) {
        options.push({
          value: item.key,
          title: item.modelName,
          description: item.key,
          group: group.providerName,
        })
      }
    }

    options.push({
      value: "__manual__",
      title: runtime.t("hub.slots.pickerManual"),
      description: runtime.t("hub.slots.pickerManualDesc"),
    })

    const picked = await ctx.dialogs.select({
      title: runtime.t("hub.slots.pickerTitle", { slot }),
      placeholder: runtime.t("hub.slots.pickerPlaceholder"),
      options,
      current: currentValue || undefined,
    })

    if (picked === undefined) return

    if (picked === "__clear__") {
      await clearSingleSlot(slot)

      return
    }

    if (picked === "__manual__") {
      const manual = await ctx.dialogs.prompt({
        title: runtime.t("hub.slots.pickerTitle", { slot }),
        placeholder: runtime.t("hub.slots.placeholder"),
        value: currentValue,
      })

      if (manual === undefined) return

      setSlotsForm(slot, manual.trim())
      await saveSlots()

      return
    }

    setSlotsForm(slot, picked)
    await saveSlots()
  }

  const scopeOptions = createMemo<ReadonlyArray<{ readonly value: ConfigWriteScope; readonly label: string }>>(() => [
    { value: "global", label: runtime.t("common.scopeGlobal") },
    { value: "project", label: runtime.t("common.scopeProject") },
  ])

  const keyStrategyOptions = createMemo<
    ReadonlyArray<{ readonly value: GatewayKeyStrategy; readonly label: string }>
  >(() => [
    { value: "credential", label: runtime.t("hub.gateways.keyStrategyCredential") },
    { value: "env", label: runtime.t("hub.gateways.keyStrategyEnv") },
    { value: "none", label: runtime.t("hub.gateways.keyStrategyNone") },
  ])

  const integrationModelCount = (integration: IntegrationInfo): number => {
    const providerIds = new Set(
      hostProviders().flatMap((provider) =>
        provider.id === integration.id || provider.integrationID === integration.id ? [provider.id] : [],
      ),
    )

    providerIds.add(integration.id)

    return hostModels().filter((model) => providerIds.has(model.providerID) && model.status !== "deprecated").length
  }

  const integrationOverrideSummary = (integrationId: string) => {
    const override =
      configuredProviders().find((entry) => entry.id === integrationId && entry.scope === "project") ??
      configuredProviders().find((entry) => entry.id === integrationId && entry.scope === "global")

    if (!override) return undefined

    const url = override.effectiveBaseURL ?? override.baseURL

    if (url) return { scope: override.scope, text: runtime.t("hub.integrations.proxyTag", { url }) }

    const headerCount = (override.secretHeaderNames?.length ?? 0) + Object.keys(override.headers ?? {}).length

    if (headerCount > 0) {
      return { scope: override.scope, text: runtime.t("hub.integrations.headersTag", { count: headerCount }) }
    }

    return undefined
  }

  const gatewayKeyStatusLabel = (entry: ConfiguredProviderEntryDto): string => {
    if (entry.hasPlaintextKey) return runtime.t("hub.gateways.keyStatusPlaintext")

    if (entry.apiKeyHint) return entry.apiKeyHint

    if (entry.hasApiKey) return runtime.t("hub.gateways.keyStatusConfigured")

    return runtime.t("hub.gateways.keyStatusCredential")
  }

  const slotLabelKey = (slot: HubSlotName) => {
    if (slot === "main") return "hub.slots.main" as const

    if (slot === "planner") return "hub.slots.planner" as const

    return "hub.slots.logistics" as const
  }

  return (
    <ui.Dialog
      title={runtime.t("hub.title")}
      description={runtime.t("hub.description")}
      size="x-large"
      footer={
        <div class="flex items-center gap-2">
          <ui.Button variant="ghost" icon="refresh" disabled={busy()} onClick={() => void refreshHub()}>
            {runtime.t("common.refresh")}
          </ui.Button>
          <ui.Button variant="neutral" onClick={() => props.dialog.close()}>
            {runtime.t("common.close")}
          </ui.Button>
        </div>
      }
    >
      <div class="flex flex-col gap-4">
        <div data-component="story-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            data-slot="story-tab"
            data-active={tab() === "providers" ? "true" : "false"}
            onClick={() => setTab("providers")}
          >
            {runtime.t("hub.tab.providers")}
          </button>
          <button
            type="button"
            role="tab"
            data-slot="story-tab"
            data-active={tab() === "slots" ? "true" : "false"}
            onClick={() => setTab("slots")}
          >
            {runtime.t("hub.tab.slots")}
          </button>
          <button
            type="button"
            role="tab"
            data-slot="story-tab"
            data-active={tab() === "bindings" ? "true" : "false"}
            onClick={() => setTab("bindings")}
          >
            {runtime.t("hub.tab.bindings")}
          </button>
        </div>

        <Switch>
          <Match when={tab() === "providers"}>
            <div class="flex flex-col gap-3">
              {/* 1. Plaintext-key security warning banner */}
              <Show when={plaintextNotices().length > 0}>
                <div data-slot="story-card">
                  <div class="text-12-regular text-v2-state-fg-warning">
                    {runtime.t("hub.gateways.plaintextWarning", { count: plaintextNotices().length })}
                  </div>
                  <div class="flex flex-wrap gap-2">
                    <ui.Button
                      size="small"
                      variant="contrast"
                      disabled={busy()}
                      onClick={() => void migratePlaintextKeys("credential")}
                    >
                      {runtime.t("hub.gateways.migrateCredential")}
                    </ui.Button>
                    <ui.Button
                      size="small"
                      variant="neutral"
                      disabled={busy()}
                      onClick={() => void migratePlaintextKeys("env")}
                    >
                      {runtime.t("hub.gateways.migrateEnv")}
                    </ui.Button>
                  </div>
                </div>
              </Show>

              {/* 2. Global / Project scope bar + 3-path "+ Add Provider / Gateway" toolbar */}
              <div data-slot="story-card">
                <div data-slot="story-row" class="flex-wrap">
                  <span class="font-medium">{runtime.t("hub.add.heading")}</span>
                  <div class="flex items-center gap-2">
                    <span class="text-12-regular text-v2-text-text-muted">{runtime.t("common.scope")}</span>
                    <ui.Select<ConfigWriteScope>
                      label={runtime.t("common.scope")}
                      options={scopeOptions()}
                      value={providerScope()}
                      onChange={handleProviderScopeChange}
                    />
                  </div>
                </div>

                <div class="flex flex-wrap items-center gap-2">
                  <ui.Button
                    size="small"
                    variant={addPath() === "integration" ? "contrast" : "neutral"}
                    icon="plus"
                    onClick={() => openPathA(undefined)}
                  >
                    {runtime.t("hub.add.pathIntegration")}
                  </ui.Button>
                  <ui.Button
                    size="small"
                    variant={addPath() === "override" ? "contrast" : "neutral"}
                    icon="sliders"
                    onClick={() => openPathB()}
                  >
                    {runtime.t("hub.add.pathOverride")}
                  </ui.Button>
                  <ui.Button
                    size="small"
                    variant={addPath() === "gateway" ? "contrast" : "neutral"}
                    icon="providers"
                    onClick={openPathC}
                  >
                    {runtime.t("hub.add.pathGateway")}
                  </ui.Button>
                  <Show when={addPath() !== "none"}>
                    <ui.Button size="small" variant="ghost" onClick={() => setAddPath("none")}>
                      {runtime.t("hub.add.hide")}
                    </ui.Button>
                  </Show>
                </div>
              </div>

              {/* 3A. Path A: Official Sign-In / API Key / OAuth Accounts */}
              <Show when={addPath() === "integration"}>
                <HubIntegrationPanel
                  selectedIntegrationId={selectedIntegrationId()}
                  onSelectIntegration={setSelectedIntegrationId}
                  onJumpToOverride={(id) => openPathB(id)}
                  onChanged={() => runtime.syncHostConfig({ reloadLocation: false })}
                />
              </Show>

              {/* 3B. Path B: Official Provider Proxy / Endpoint Override */}
              <Show when={addPath() === "override"}>
                <div data-slot="story-card">
                  <div class="font-medium">{runtime.t("hub.official.heading")}</div>
                  <div class="text-12-regular text-v2-text-text-muted">{runtime.t("hub.official.hint")}</div>

                  <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div data-slot="story-field">
                      <span data-slot="story-field-label">{runtime.t("hub.official.provider")}</span>
                      <ui.Select
                        label={runtime.t("hub.official.provider")}
                        options={officialProviderOptions().map((entry) => ({
                          value: entry.id,
                          label: `${entry.label} (${entry.id})${entry.connected ? " ✓" : ""}`,
                        }))}
                        value={officialForm.providerId}
                        onChange={(providerId) => syncOfficialSelection(providerId, officialForm.scope)}
                      />
                    </div>
                    <div data-slot="story-field">
                      <span data-slot="story-field-label">{runtime.t("common.scope")}</span>
                      <ui.Select<ConfigWriteScope>
                        label={runtime.t("common.scope")}
                        options={scopeOptions()}
                        value={officialForm.scope}
                        onChange={(scope) => {
                          setProviderScope(scope)
                          syncOfficialSelection(officialForm.providerId, scope)
                        }}
                      />
                    </div>
                  </div>

                  <div data-slot="story-field">
                    <span data-slot="story-field-label">{runtime.t("hub.official.baseUrl")}</span>
                    <ui.TextInput
                      label={runtime.t("hub.official.baseUrl")}
                      type="url"
                      placeholder={runtime.t("hub.official.baseUrlPlaceholder")}
                      value={officialForm.baseURL}
                      onInput={(value) => setOfficialForm({ baseURL: value, probeResult: undefined })}
                    />
                    <Show when={officialSpec()}>
                      {(spec) => (
                        <span class="text-12-regular text-v2-text-text-muted">
                          {runtime.t("hub.official.officialDefault", { url: spec().officialBaseURL })}
                        </span>
                      )}
                    </Show>
                  </div>

                  <Show when={officialPreviewError()}>
                    {(errorMessage) => (
                      <div class="text-12-regular text-v2-state-fg-danger" role="alert">
                        {errorMessage()}
                      </div>
                    )}
                  </Show>

                  <Show when={officialPreviewValid()}>
                    {(valid) => (
                      <div data-slot="story-card">
                        <div data-slot="story-row">
                          <span class="text-12-regular text-v2-text-text-muted">
                            {runtime.t("hub.official.previewNormalized")}
                          </span>
                          <span data-slot="story-mono" class="truncate">
                            {valid().effectiveBaseURL}
                          </span>
                        </div>
                        <div data-slot="story-row">
                          <span class="text-12-regular text-v2-text-text-muted">
                            {runtime.t("hub.official.previewProbe")}
                          </span>
                          <span data-slot="story-mono" class="truncate">
                            {valid().probeEndpoint}
                          </span>
                        </div>
                        <div data-slot="story-row">
                          <span class="text-12-regular text-v2-text-text-muted">
                            {runtime.t("hub.official.previewSample")}
                          </span>
                          <span data-slot="story-mono" class="truncate">
                            {valid().sampleRequestUrl}
                          </span>
                        </div>
                        <Show when={valid().suffixAppended}>
                          <span class="text-12-regular text-v2-text-text-accent">
                            {runtime.t("hub.official.previewSuffixNote")}
                          </span>
                        </Show>
                      </div>
                    )}
                  </Show>

                  <div class="flex flex-col gap-2 pt-1">
                    <div data-slot="story-row">
                      <span class="font-medium text-12-medium">{runtime.t("hub.official.headersHeading")}</span>
                      <Show when={hasStoredSecretHeaders()}>
                        <ui.Button
                          size="small"
                          variant="danger"
                          disabled={busy()}
                          onClick={() => void clearStoredSecretHeaders()}
                        >
                          {runtime.t("hub.official.headerClearStored")}
                        </ui.Button>
                      </Show>
                    </div>
                    <div class="text-12-regular text-v2-text-text-muted">
                      {runtime.t("hub.official.headerSecretHint")}
                    </div>

                    <For each={officialForm.headers}>
                      {(row) => (
                        <div data-slot="story-row">
                          <span data-slot="story-mono" class="truncate">
                            {row.name}:{" "}
                            {row.secret
                              ? row.stored && !row.value
                                ? runtime.t("hub.official.headerStoredNote")
                                : runtime.t("hub.official.headerPendingSecretNote")
                              : row.value}
                          </span>
                          <Show when={!row.stored}>
                            <ui.IconButton
                              icon="trash"
                              size="small"
                              label={runtime.t("common.delete")}
                              onClick={() => removeOfficialHeader(row.name)}
                            />
                          </Show>
                        </div>
                      )}
                    </For>

                    <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <ui.TextInput
                        label={runtime.t("hub.official.headerName")}
                        placeholder={runtime.t("hub.official.headerNamePlaceholder")}
                        value={officialForm.newHeaderName}
                        onInput={(value) => {
                          setOfficialForm({
                            newHeaderName: value,
                            newHeaderSecret: isSecretGatewayHeaderName(value) ? true : officialForm.newHeaderSecret,
                          })
                        }}
                      />
                      <ui.TextInput
                        label={runtime.t("hub.official.headerValue")}
                        placeholder={runtime.t("hub.official.headerValuePlaceholder")}
                        type={officialForm.newHeaderSecret ? "password" : "text"}
                        value={officialForm.newHeaderValue}
                        onInput={(value) => setOfficialForm("newHeaderValue", value)}
                      />
                    </div>

                    <div data-slot="story-row">
                      <ui.Switch
                        label={runtime.t("hub.official.headerSecret")}
                        checked={officialForm.newHeaderSecret}
                        onChange={(checked) => setOfficialForm("newHeaderSecret", checked)}
                      />
                      <ui.Button size="small" variant="neutral" icon="plus" onClick={addOfficialHeader}>
                        {runtime.t("hub.official.headerAdd")}
                      </ui.Button>
                    </div>
                  </div>

                  <Show when={officialForm.probeResult}>
                    {(result) => (
                      <div
                        class={
                          result().ok
                            ? "text-12-regular text-v2-state-fg-success"
                            : "text-12-regular text-v2-state-fg-danger"
                        }
                        role="status"
                      >
                        {result().ok
                          ? runtime.t("hub.official.probeOk", {
                              latency: result().latencyMs,
                              count: result().models.length,
                            })
                          : runtime.t("hub.official.probeFail", { error: result().error ?? "Unknown error" })}
                      </div>
                    )}
                  </Show>

                  <div class="flex flex-wrap items-center gap-2 pt-1">
                    <ui.Button variant="contrast" busy={busy()} onClick={() => void saveOfficialOverride()}>
                      {runtime.t("hub.official.save")}
                    </ui.Button>
                    <ui.Button variant="neutral" disabled={busy()} onClick={() => void probeOfficialOverride()}>
                      {runtime.t("hub.official.test")}
                    </ui.Button>
                    <ui.Button variant="danger" disabled={busy()} onClick={() => void resetOfficialOverride()}>
                      {runtime.t("hub.official.reset")}
                    </ui.Button>
                  </div>
                </div>
              </Show>

              {/* 3C. Path C: Custom Base URL Gateway */}
              <Show when={addPath() === "gateway"}>
                <div data-slot="story-card">
                  <div class="font-medium">{runtime.t("hub.gateways.heading")}</div>

                  <Show when={(runtime.data.providers?.templates.length ?? 0) > 0}>
                    <div class="flex flex-col gap-1.5">
                      <span data-slot="story-field-label">{runtime.t("hub.gateways.templates")}</span>
                      <div class="flex flex-wrap gap-1.5">
                        <For each={runtime.data.providers?.templates ?? []}>
                          {(tpl) => (
                            <ui.Button size="small" variant="neutral" onClick={() => applyGatewayTemplate(tpl)}>
                              {tpl.name}
                            </ui.Button>
                          )}
                        </For>
                      </div>
                    </div>
                  </Show>

                  <div class="grid grid-cols-1 md:grid-cols-3 gap-2">
                    <div data-slot="story-field">
                      <span data-slot="story-field-label">{runtime.t("common.scope")}</span>
                      <ui.Select<ConfigWriteScope>
                        label={runtime.t("common.scope")}
                        options={scopeOptions()}
                        value={gatewayForm.scope}
                        onChange={(scope) => {
                          setProviderScope(scope)
                          setGatewayForm("scope", scope)
                        }}
                      />
                    </div>
                    <div data-slot="story-field">
                      <span data-slot="story-field-label">{runtime.t("hub.gateways.id")}</span>
                      <ui.TextInput
                        label={runtime.t("hub.gateways.id")}
                        placeholder="newapi"
                        value={gatewayForm.id}
                        onInput={(value) => setGatewayForm("id", value)}
                      />
                    </div>
                    <div data-slot="story-field">
                      <span data-slot="story-field-label">{runtime.t("hub.gateways.name")}</span>
                      <ui.TextInput
                        label={runtime.t("hub.gateways.name")}
                        placeholder="My Gateway"
                        value={gatewayForm.name}
                        onInput={(value) => setGatewayForm("name", value)}
                      />
                    </div>
                  </div>

                  <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                    <div data-slot="story-field">
                      <span data-slot="story-field-label">{runtime.t("hub.gateways.protocol")}</span>
                      <ui.Select<GatewayProtocolDto>
                        label={runtime.t("hub.gateways.protocol")}
                        options={PROTOCOL_OPTIONS}
                        value={gatewayForm.protocol}
                        onChange={(protocol) => setGatewayForm("protocol", protocol)}
                      />
                    </div>
                    <div data-slot="story-field">
                      <span data-slot="story-field-label">{runtime.t("hub.gateways.baseUrl")}</span>
                      <ui.TextInput
                        label={runtime.t("hub.gateways.baseUrl")}
                        type="url"
                        placeholder="http://127.0.0.1:3000/v1"
                        value={gatewayForm.baseURL}
                        onInput={(value) => setGatewayForm({ baseURL: value, probeResult: undefined })}
                      />
                    </div>
                  </div>

                  <Show when={gatewayPreviewError()}>
                    {(errorMessage) => (
                      <div class="text-12-regular text-v2-state-fg-danger" role="alert">
                        {errorMessage()}
                      </div>
                    )}
                  </Show>

                  <Show when={gatewayPreviewValid()}>
                    {(valid) => (
                      <div class="text-12-regular text-v2-text-text-muted">
                        {runtime.t("hub.official.previewNormalized")}:{" "}
                        <span data-slot="story-mono">{valid().effectiveBaseURL}</span>
                      </div>
                    )}
                  </Show>

                  <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                    <div data-slot="story-field">
                      <span data-slot="story-field-label">{runtime.t("hub.gateways.keyStrategy")}</span>
                      <ui.Select<GatewayKeyStrategy>
                        label={runtime.t("hub.gateways.keyStrategy")}
                        options={keyStrategyOptions()}
                        value={gatewayForm.keyStrategy}
                        onChange={(strategy) => setGatewayForm({ keyStrategy: strategy, apiKeyInput: "" })}
                      />
                    </div>
                    <Show when={gatewayForm.keyStrategy !== "none"}>
                      <div data-slot="story-field">
                        <span data-slot="story-field-label">
                          {gatewayForm.keyStrategy === "credential"
                            ? runtime.t("hub.gateways.apiKeyCredential")
                            : runtime.t("hub.gateways.apiKeyEnv")}
                        </span>
                        <ui.TextInput
                          type={gatewayForm.keyStrategy === "credential" ? "password" : "text"}
                          label={
                            gatewayForm.keyStrategy === "credential"
                              ? runtime.t("hub.gateways.apiKeyCredential")
                              : runtime.t("hub.gateways.apiKeyEnv")
                          }
                          placeholder={
                            gatewayForm.keyStrategy === "credential"
                              ? runtime.t("hub.gateways.apiKeyCredentialPlaceholder")
                              : runtime.t("hub.gateways.apiKeyPlaceholder")
                          }
                          value={gatewayForm.apiKeyInput}
                          onInput={(value) => setGatewayForm("apiKeyInput", value)}
                        />
                      </div>
                    </Show>
                  </div>

                  {/* Per-model management (display name, key, upstream modelID mapping, individual remove) */}
                  <div class="flex flex-col gap-2 pt-1">
                    <span class="font-medium text-12-medium">{runtime.t("hub.gateways.modelsHeading")}</span>

                    <Show
                      when={gatewayForm.models.length > 0}
                      fallback={
                        <div class="text-12-regular text-v2-text-text-muted">{runtime.t("hub.gateways.modelsEmpty")}</div>
                      }
                    >
                      <div data-slot="story-scroll-list">
                        <For each={gatewayForm.models}>
                          {(model, index) => (
                            <div data-slot="story-model-row">
                              <span data-slot="story-mono" class="truncate">
                                {model.id}
                              </span>
                              <ui.TextInput
                                label={runtime.t("hub.gateways.modelName")}
                                placeholder={runtime.t("hub.gateways.modelNamePlaceholder")}
                                value={model.name}
                                onInput={(value) => updateGatewayModelRow(index(), "name", value)}
                              />
                              <ui.TextInput
                                label={runtime.t("hub.gateways.modelUpstreamId")}
                                placeholder={runtime.t("hub.gateways.modelUpstreamPlaceholder")}
                                value={model.modelID}
                                onInput={(value) => updateGatewayModelRow(index(), "modelID", value)}
                              />
                              <ui.IconButton
                                icon="trash"
                                size="small"
                                label={runtime.t("common.delete")}
                                onClick={() => removeGatewayModelRow(index())}
                              />
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>

                    <div data-slot="story-model-row">
                      <ui.TextInput
                        label={runtime.t("hub.gateways.modelId")}
                        placeholder={runtime.t("hub.gateways.modelIdPlaceholder")}
                        value={gatewayForm.newModelId}
                        onInput={(value) => setGatewayForm("newModelId", value)}
                        onSubmit={addGatewayModelRow}
                      />
                      <ui.TextInput
                        label={runtime.t("hub.gateways.modelName")}
                        placeholder={runtime.t("hub.gateways.modelNamePlaceholder")}
                        value={gatewayForm.newModelName}
                        onInput={(value) => setGatewayForm("newModelName", value)}
                        onSubmit={addGatewayModelRow}
                      />
                      <ui.TextInput
                        label={runtime.t("hub.gateways.modelUpstreamId")}
                        placeholder={runtime.t("hub.gateways.modelUpstreamPlaceholder")}
                        value={gatewayForm.newModelUpstreamId}
                        onInput={(value) => setGatewayForm("newModelUpstreamId", value)}
                        onSubmit={addGatewayModelRow}
                      />
                      <ui.Button size="small" variant="neutral" icon="plus" onClick={addGatewayModelRow}>
                        {runtime.t("hub.gateways.modelAdd")}
                      </ui.Button>
                    </div>
                  </div>

                  <Show when={gatewayForm.probeResult}>
                    {(result) => (
                      <div
                        class={
                          result().ok
                            ? "text-12-regular text-v2-state-fg-success"
                            : "text-12-regular text-v2-state-fg-danger"
                        }
                        role="status"
                      >
                        {result().ok
                          ? runtime.t("hub.official.probeOk", {
                              latency: result().latencyMs,
                              count: result().models.length,
                            })
                          : runtime.t("hub.official.probeFail", { error: result().error ?? "Unknown error" })}
                      </div>
                    )}
                  </Show>

                  <div class="flex flex-wrap gap-2">
                    <ui.Button
                      variant="contrast"
                      busy={busy()}
                      disabled={!gatewayForm.id.trim()}
                      onClick={() => void saveCustomGateway()}
                    >
                      {runtime.t("hub.gateways.save")}
                    </ui.Button>
                    <ui.Button
                      variant="neutral"
                      disabled={busy() || !gatewayForm.baseURL.trim()}
                      onClick={() => void probeCustomGatewayForm()}
                    >
                      {runtime.t("hub.gateways.probe")}
                    </ui.Button>
                  </div>
                </div>
              </Show>

              {/* 4A. Unified Configured List: Signed-in Integrations */}
              <div data-slot="story-card">
                <div class="font-medium">{runtime.t("hub.integrations.signedInHeading")}</div>
                <Show
                  when={signedInIntegrations().length > 0}
                  fallback={
                    <div class="text-12-regular text-v2-text-text-muted">
                      {runtime.t("hub.integrations.signedInEmpty")}
                    </div>
                  }
                >
                  <For each={signedInIntegrations()}>
                    {(integration) => {
                      const firstConn = () => integration.connections[0]
                      const needsAuth = () => Boolean(firstConn()?.status)

                      const connLabel = () => {
                        if (integration.connections.length > 1) {
                          return runtime.t("hub.integrations.connectionsCount", {
                            count: integration.connections.length,
                          })
                        }

                        const conn = firstConn()

                        if (!conn) return ""

                        return conn.type === "credential" ? conn.label : `$${conn.name}`
                      }

                      const overrideSummary = () => integrationOverrideSummary(integration.id)

                      return (
                        <div data-slot="story-row">
                          <div class="flex items-center gap-2 min-w-0">
                            <span data-slot="story-badge" data-tone={needsAuth() ? "warning" : "success"}>
                              {needsAuth() ? "!" : "✓"}
                            </span>
                            <div class="min-w-0 flex flex-col">
                              <div class="flex items-center gap-1.5 min-w-0">
                                <span class="font-medium truncate">{integration.name}</span>
                                <span data-slot="story-badge">
                                  {runtime.t("hub.integrations.modelsCount", {
                                    count: integrationModelCount(integration),
                                  })}
                                </span>
                                <Show when={needsAuth()}>
                                  <span data-slot="story-badge" data-tone="warning">
                                    {runtime.t("hub.integrations.needsSignIn")}
                                  </span>
                                </Show>
                              </div>
                              <span data-slot="story-mono" class="text-v2-text-text-muted truncate">
                                {connLabel()}
                                {overrideSummary() ? ` · ${overrideSummary()!.text}` : ""}
                              </span>
                            </div>
                          </div>
                          <div class="flex items-center gap-1 shrink-0">
                            <ui.Button
                              size="small"
                              variant="ghost"
                              onClick={() => openPathB(integration.id, overrideSummary()?.scope)}
                            >
                              {runtime.t("hub.integrations.proxyOverride")}
                            </ui.Button>
                            <ui.Button size="small" variant="neutral" onClick={() => openPathA(integration.id)}>
                              {runtime.t("hub.integrations.manageAccounts")}
                            </ui.Button>
                          </div>
                        </div>
                      )
                    }}
                  </For>
                </Show>
              </div>

              {/* 4B. Unified Configured List: Official Endpoint Overrides */}
              <div data-slot="story-card">
                <div class="font-medium">{runtime.t("hub.official.activeOverrides")}</div>
                <Show
                  when={officialOverrides().length > 0}
                  fallback={<div class="text-12-regular text-v2-text-text-muted">{runtime.t("hub.official.none")}</div>}
                >
                  <For each={officialOverrides()}>
                    {(entry) => {
                      const headerCount = () =>
                        (entry.secretHeaderNames?.length ?? 0) + Object.keys(entry.headers ?? {}).length

                      return (
                        <div data-slot="story-row">
                          <div class="min-w-0 flex flex-col">
                            <div class="flex items-center gap-1.5">
                              <span class="font-medium truncate">{entry.name ?? entry.id}</span>
                              <span data-slot="story-badge">
                                {entry.scope === "global"
                                  ? runtime.t("common.scopeGlobal")
                                  : runtime.t("common.scopeProject")}
                              </span>
                              <Show when={headerCount() > 0}>
                                <span data-slot="story-badge">
                                  {runtime.t("hub.integrations.headersTag", { count: headerCount() })}
                                </span>
                              </Show>
                            </div>
                            <span data-slot="story-mono" class="text-v2-text-text-muted truncate">
                              {entry.effectiveBaseURL ?? entry.baseURL ?? "—"}
                            </span>
                          </div>
                          <div class="flex items-center gap-1 shrink-0">
                            <ui.Button size="small" variant="ghost" onClick={() => openPathB(entry.id, entry.scope)}>
                              {runtime.t("common.edit")}
                            </ui.Button>
                            <ui.Button
                              size="small"
                              variant="ghost"
                              disabled={busy()}
                              onClick={() =>
                                void probeOfficialOverride({
                                  providerId: entry.id,
                                  protocol: entry.protocol,
                                  baseURL: entry.effectiveBaseURL ?? entry.baseURL,
                                  toastOnly: true,
                                })
                              }
                            >
                              {runtime.t("hub.official.test")}
                            </ui.Button>
                            <ui.Button
                              size="small"
                              variant="danger"
                              disabled={busy()}
                              onClick={() => void resetOfficialOverride(entry.id, entry.scope)}
                            >
                              {runtime.t("common.reset")}
                            </ui.Button>
                          </div>
                        </div>
                      )
                    }}
                  </For>
                </Show>
              </div>

              {/* 4C. Unified Configured List: Custom Gateways */}
              <div data-slot="story-card">
                <div class="font-medium">{runtime.t("hub.gateways.configured")}</div>
                <Show
                  when={customGateways().length > 0}
                  fallback={<div class="text-12-regular text-v2-text-text-muted">{runtime.t("hub.gateways.none")}</div>}
                >
                  <For each={customGateways()}>
                    {(entry) => (
                      <div data-slot="story-row">
                        <div class="min-w-0 flex flex-col">
                          <div class="flex items-center gap-1.5 flex-wrap">
                            <span class="font-medium truncate">
                              {entry.name && entry.name !== entry.id ? `${entry.name} (${entry.id})` : entry.id}
                            </span>
                            <span data-slot="story-badge">
                              {entry.scope === "global"
                                ? runtime.t("common.scopeGlobal")
                                : runtime.t("common.scopeProject")}
                            </span>
                            <span data-slot="story-badge">{entry.protocol}</span>
                            <span data-slot="story-badge" data-tone={entry.hasPlaintextKey ? "warning" : undefined}>
                              {gatewayKeyStatusLabel(entry)}
                            </span>
                            <span data-slot="story-badge">
                              {runtime.t("hub.integrations.modelsCount", { count: entry.models.length })}
                            </span>
                          </div>
                          <span data-slot="story-mono" class="text-v2-text-text-muted truncate">
                            {entry.effectiveBaseURL ?? entry.baseURL ?? "—"}
                          </span>
                        </div>
                        <div class="flex items-center gap-1 shrink-0">
                          <ui.Button
                            size="small"
                            variant="ghost"
                            disabled={busy() || !entry.baseURL}
                            onClick={() => void probeAndSyncConfiguredGateway(entry)}
                          >
                            {runtime.t("hub.gateways.probeAndSync")}
                          </ui.Button>
                          <ui.Button size="small" variant="ghost" onClick={() => editCustomGateway(entry)}>
                            {runtime.t("hub.gateways.manageModels")}
                          </ui.Button>
                          <ui.Button size="small" variant="ghost" onClick={() => editCustomGateway(entry)}>
                            {runtime.t("common.edit")}
                          </ui.Button>
                          <ui.IconButton
                            icon="trash"
                            size="small"
                            disabled={busy()}
                            label={runtime.t("common.delete")}
                            onClick={() => void deleteCustomGateway(entry)}
                          />
                        </div>
                      </div>
                    )}
                  </For>
                </Show>
              </div>
            </div>
          </Match>

          <Match when={tab() === "slots"}>
            <div class="flex flex-col gap-3">
              {/* 1. "Actually Used by This Session" & "Active Preset Binding" card */}
              <div data-slot="story-card">
                <div data-slot="story-row">
                  <span class="font-medium">{runtime.t("hub.slots.sessionHeading")}</span>
                  <span
                    data-slot="story-badge"
                    data-tone={sessionSlotStatus().isExplicitOverride ? "warning" : "accent"}
                    data-wide="true"
                  >
                    {sessionSlotStatus().mode === "build"
                      ? runtime.t("hub.slots.sessionBuildIsolated")
                      : sessionSlotStatus().isExplicitOverride
                        ? runtime.t("hub.slots.sessionOverride")
                        : runtime.t("hub.slots.sessionFollowing", { slot: sessionSlotStatus().activeSlot })}
                  </span>
                </div>

                <div data-slot="story-row">
                  <span class="text-12-regular text-v2-text-text-muted">{runtime.t("hub.slots.sessionModel")}</span>
                  <span data-slot="story-mono">
                    {sessionSlotStatus().sessionModelKey ?? runtime.t("hub.slots.unset")}
                  </span>
                </div>

                <div data-slot="story-row">
                  <span class="text-12-regular text-v2-text-text-muted">{runtime.t("hub.slots.sessionMode")}</span>
                  <span data-slot="story-mono">{runtime.t(`mode.${sessionSlotStatus().mode}`)}</span>
                </div>

                <div data-slot="story-row">
                  <span class="text-12-regular text-v2-text-text-muted">
                    {runtime.t("hub.slots.activePresetBinding")}
                  </span>
                  <Show
                    when={sessionSlotStatus().matchedBinding}
                    fallback={
                      <span class="text-12-regular text-v2-text-text-muted">
                        {runtime.t("hub.slots.activePresetNone")}
                      </span>
                    }
                  >
                    {(binding) => (
                      <span data-slot="story-mono" class="truncate text-v2-text-text-accent">
                        {runtime.t("hub.slots.activePresetMatched", {
                          provider: binding().provider_id,
                          model: binding().model_glob,
                          preset: binding().preset,
                        })}
                      </span>
                    )}
                  </Show>
                </div>
              </div>

              {/* 2. 3-Tier Slot Pickers (Searchable Picker + Clear + Manual Fallback) */}
              <div data-slot="story-card">
                <div data-slot="story-row">
                  <div class="flex flex-col">
                    <span class="font-medium">{runtime.t("hub.slots.heading")}</span>
                    <span class="text-12-regular text-v2-text-text-muted">{runtime.t("hub.slots.hint")}</span>
                  </div>
                  <ui.Select<ConfigWriteScope>
                    label={runtime.t("common.scope")}
                    options={scopeOptions()}
                    value={slotsForm.scope}
                    onChange={(scope) => syncSlotsSelection(scope)}
                  />
                </div>

                <div class="flex flex-col gap-2.5">
                  <For each={SLOT_NAMES}>
                    {(slot) => {
                      const effectiveModel = () => runtime.data.slots?.effectiveSlots[slot]

                      return (
                        <div data-slot="story-card">
                          <div data-slot="story-row">
                            <div class="flex flex-col min-w-0">
                              <span class="font-medium text-12-medium">{runtime.t(slotLabelKey(slot))}</span>
                              <span data-slot="story-mono" class="text-v2-text-text-muted truncate">
                                {runtime.t("hub.slots.effective", {
                                  model: effectiveModel() ?? runtime.t("hub.slots.unset"),
                                })}
                              </span>
                            </div>
                            <div class="flex items-center gap-1.5 shrink-0">
                              <ui.Button
                                size="small"
                                variant="neutral"
                                disabled={busy()}
                                onClick={() => void openSlotModelPicker(slot)}
                              >
                                {runtime.t("hub.slots.chooseModel")}
                              </ui.Button>
                              <Show when={slotsForm[slot].trim().length > 0}>
                                <ui.Button
                                  size="small"
                                  variant="ghost"
                                  disabled={busy()}
                                  onClick={() => void clearSingleSlot(slot)}
                                >
                                  {runtime.t("hub.slots.clear")}
                                </ui.Button>
                              </Show>
                            </div>
                          </div>

                          <ui.TextInput
                            label={runtime.t(slotLabelKey(slot))}
                            placeholder={runtime.t("hub.slots.placeholder")}
                            value={slotsForm[slot]}
                            onInput={(value) => setSlotsForm(slot, value)}
                          />
                        </div>
                      )
                    }}
                  </For>
                </div>

                <div>
                  <ui.Button variant="contrast" busy={busy()} onClick={() => void saveSlots()}>
                    {runtime.t("hub.slots.save")}
                  </ui.Button>
                </div>
              </div>

              {/* 3. Live Agent Resolution Preview */}
              <div data-slot="story-card">
                <div class="font-medium">{runtime.t("hub.slots.previewHeading")}</div>
                <table data-slot="story-table">
                  <thead>
                    <tr>
                      <th>{runtime.t("hub.slots.colAgent")}</th>
                      <th>{runtime.t("hub.slots.colRole")}</th>
                      <th>{runtime.t("hub.slots.colTier")}</th>
                      <th>{runtime.t("hub.slots.colResolved")}</th>
                      <th>{runtime.t("hub.slots.colSource")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={runtime.data.slots?.preview ?? []}>
                      {(row) => (
                        <tr>
                          <td data-slot="story-mono">{row.agentId}</td>
                          <td class="text-v2-text-text-muted">{row.role}</td>
                          <td>{row.requestedSlot}</td>
                          <td data-slot="story-mono">{row.modelKey || runtime.t("hub.slots.unset")}</td>
                          <td class="text-v2-text-text-muted">{row.resolvedFrom}</td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
            </div>
          </Match>

          <Match when={tab() === "bindings"}>
            <StoryPresetBindingsPanel />
          </Match>
        </Switch>
      </div>
    </ui.Dialog>
  )
}
