import type {
  BuildPresetModeDto,
  ConfigWriteScope,
  ConfiguredProviderEntryDto,
  GatewayProtocolDto,
  GatewayTemplateSummaryDto,
  LocaleDto,
  ProbeProviderResponse,
  SettlementModeDto,
} from "@opencode/client/opentrope"
import { usePlugin, type DialogHandle } from "@opencode/plugin/gui"
import { createMemo, createSignal, For, Match, onMount, Show, Switch } from "solid-js"
import { createStore } from "solid-js/store"
import { STORY_LOCALE_OPTIONS } from "./i18n"
import {
  canSaveGatewayHeader,
  getOfficialProviderSpec,
  isSecretGatewayHeaderName,
  OFFICIAL_BUILTIN_PROVIDERS,
  previewNormalizedProviderBaseURL,
} from "./provider-url"
import { useStoryRuntime } from "./runtime"

type HubTab = "official" | "gateways" | "slots" | "general"

interface HeaderDraftRow {
  readonly name: string
  readonly value: string
  readonly secret: boolean
}

const PROTOCOL_OPTIONS: ReadonlyArray<{ readonly value: GatewayProtocolDto; readonly label: string }> = [
  { value: "openai-compatible", label: "OpenAI Compatible (/chat/completions)" },
  { value: "openai-responses", label: "OpenAI Responses (/responses)" },
  { value: "anthropic", label: "Anthropic (/v1/messages)" },
  { value: "google", label: "Google Gemini (/v1beta)" },
]

export default function StoryHubDialog(props: { readonly dialog: DialogHandle }) {
  const ctx = usePlugin()
  const runtime = useStoryRuntime()
  const ui = ctx.ui

  const [tab, setTab] = createSignal<HubTab>("official")
  const [busy, setBusy] = createSignal(false)

  // Official built-in provider proxy override form state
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

  // Custom gateway form state
  const [gatewayForm, setGatewayForm] = createStore<{
    scope: ConfigWriteScope
    id: string
    name: string
    template: string
    protocol: GatewayProtocolDto
    baseURL: string
    apiKey: string
    modelsText: string
    probeResult: ProbeProviderResponse | undefined
  }>({
    scope: "global",
    id: "",
    name: "",
    template: "",
    protocol: "openai-compatible",
    baseURL: "",
    apiKey: "",
    modelsText: "",
    probeResult: undefined,
  })

  // 3-tier model slots form state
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

  const [generalScope, setGeneralScope] = createSignal<ConfigWriteScope>("global")

  const syncOfficialSelection = (providerId: string, scope: ConfigWriteScope) => {
    const existing = runtime.data.providers?.providers.find(
      (entry) => entry.id === providerId && entry.scope === scope,
    )

    const nextHeaders: HeaderDraftRow[] = []

    if (existing?.headers) {
      for (const [name, value] of Object.entries(existing.headers)) {
        nextHeaders.push({ name, value, secret: false })
      }
    }

    if (existing?.secretHeaderNames) {
      for (const name of existing.secretHeaderNames) {
        if (!nextHeaders.some((row) => row.name.toLowerCase() === name.toLowerCase())) {
          nextHeaders.push({ name, value: "", secret: true })
        }
      }
    }

    setOfficialForm({
      providerId,
      scope,
      baseURL: existing?.baseURL ?? "",
      headers: nextHeaders,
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

  onMount(() => {
    void runtime.refreshConfig().then(() => {
      syncOfficialSelection(officialForm.providerId, officialForm.scope)
      syncSlotsSelection(slotsForm.scope)
    })
  })

  const officialSpec = createMemo(() => getOfficialProviderSpec(officialForm.providerId))

  const officialPreview = createMemo(() => {
    if (!officialForm.baseURL.trim()) return undefined

    return previewNormalizedProviderBaseURL(officialForm.providerId, officialForm.baseURL, officialSpec()?.protocol)
  })

  const officialPreviewValid = createMemo(() => {
    const current = officialPreview()

    return current?.ok ? current : undefined
  })

  const officialPreviewError = createMemo(() => {
    const current = officialPreview()

    return current && !current.ok ? current.error : undefined
  })

  const officialOverrides = createMemo(() => {
    const officialIds = new Set(OFFICIAL_BUILTIN_PROVIDERS.map((entry) => entry.id))

    return (runtime.data.providers?.providers ?? []).filter(
      (entry) => officialIds.has(entry.id) || entry.isBuiltinOverride === true,
    )
  })

  const customGateways = createMemo(() => {
    const officialIds = new Set(OFFICIAL_BUILTIN_PROVIDERS.map((entry) => entry.id))

    return (runtime.data.providers?.providers ?? []).filter(
      (entry) => !officialIds.has(entry.id) && entry.isBuiltinOverride !== true,
    )
  })

  const plaintextNotices = createMemo(() => runtime.data.providers?.plaintextKeyProviders ?? [])

  const addOfficialHeader = () => {
    const name = officialForm.newHeaderName.trim()
    const value = officialForm.newHeaderValue.trim()

    if (!name || !value) return

    const useSecret = officialForm.scope === "global" && officialForm.newHeaderSecret

    if (!canSaveGatewayHeader(name, value, officialForm.scope, useSecret)) {
      ctx.toast.show({
        variant: "error",
        title: runtime.t("common.requestFailed"),
        description: runtime.t("hub.official.headerProjectPlaintextError"),
      })

      return
    }

    const filtered = officialForm.headers.filter((row) => row.name.toLowerCase() !== name.toLowerCase())

    setOfficialForm({
      headers: [...filtered, { name, value, secret: useSecret }],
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

  const saveOfficialOverride = async () => {
    const api = runtime.client()

    if (!api) return
    const preview = officialPreview()

    if (officialForm.baseURL.trim() && preview && !preview.ok) {
      ctx.toast.show({ variant: "error", title: runtime.t("common.requestFailed"), description: preview.error })

      return
    }

    const plainHeaders: Record<string, string> = {}
    const secretHeaders: Record<string, string> = {}

    for (const row of officialForm.headers) {
      if (row.secret && officialForm.scope === "global") {
        if (row.value.trim()) secretHeaders[row.name] = row.value.trim()
      } else if (row.value.trim()) {
        if (!canSaveGatewayHeader(row.name, row.value, officialForm.scope, false)) {
          ctx.toast.show({
            variant: "error",
            title: runtime.t("common.requestFailed"),
            description: runtime.t("hub.official.headerProjectPlaintextError"),
          })

          return
        }

        plainHeaders[row.name] = row.value.trim()
      }
    }

    setBusy(true)

    await api
      .upsertConfigProvider({
        dir: runtime.activeDirectory(),
        scope: officialForm.scope,
        id: officialForm.providerId,
        builtinOverride: true,
        baseURL: preview?.ok ? preview.effectiveBaseURL : undefined,
        clearBaseURL: !officialForm.baseURL.trim(),
        headers: Object.keys(plainHeaders).length > 0 ? plainHeaders : undefined,
        clearHeaders: Object.keys(plainHeaders).length === 0,
        secretHeaders: Object.keys(secretHeaders).length > 0 ? secretHeaders : undefined,
        clearSecretHeaders: Object.keys(secretHeaders).length === 0,
      })
      .then(async () => {
        await runtime.refreshConfig()
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.official.saved", { provider: officialForm.providerId }),
        })
      })
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const probeOfficialOverride = async () => {
    const api = runtime.client()

    if (!api) return
    const preview = officialPreview()
    const targetBase = preview?.ok ? preview.effectiveBaseURL : officialSpec()?.officialBaseURL

    if (!targetBase) return
    const headers: Record<string, string> = {}

    for (const row of officialForm.headers) {
      if (row.value.trim()) headers[row.name] = row.value.trim()
    }

    setBusy(true)

    await api
      .probeConfigProvider({
        dir: runtime.activeDirectory(),
        providerId: officialForm.providerId,
        protocol: officialSpec()?.protocol,
        baseURL: targetBase,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
      })
      .then((res) => {
        setOfficialForm("probeResult", res)
      })
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const resetOfficialOverride = async () => {
    const api = runtime.client()

    if (!api) return
    setBusy(true)

    await api
      .upsertConfigProvider({
        dir: runtime.activeDirectory(),
        scope: officialForm.scope,
        id: officialForm.providerId,
        builtinOverride: true,
        clearBaseURL: true,
        clearHeaders: true,
        clearSecretHeaders: true,
      })
      .then(async () => {
        setOfficialForm({ baseURL: "", headers: [], probeResult: undefined })
        await runtime.refreshConfig()
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.official.resetDone", { provider: officialForm.providerId }),
        })
      })
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const applyGatewayTemplate = (tpl: GatewayTemplateSummaryDto) => {
    setGatewayForm({
      id: tpl.id,
      name: tpl.name,
      template: tpl.id,
      protocol: tpl.protocol,
      baseURL: tpl.defaultBaseURL,
      apiKey: tpl.env[0] ? `{env:${tpl.env[0]}}` : "",
      modelsText: tpl.models.map((model) => model.id).join(", "),
      probeResult: undefined,
    })
  }

  const editCustomGateway = (entry: ConfiguredProviderEntryDto) => {
    setGatewayForm({
      scope: entry.scope,
      id: entry.id,
      name: entry.name ?? entry.id,
      template: entry.template ?? "",
      protocol: entry.protocol,
      baseURL: entry.baseURL ?? "",
      apiKey: entry.apiKeyHint?.startsWith("{env:") ? entry.apiKeyHint : "",
      modelsText: entry.models.map((model) => model.id).join(", "),
      probeResult: undefined,
    })
  }

  const saveCustomGateway = async () => {
    const api = runtime.client()

    if (!api || !gatewayForm.id.trim()) return

    const models = gatewayForm.modelsText
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
      .map((id) => ({ id }))

    setBusy(true)

    await api
      .upsertConfigProvider({
        dir: runtime.activeDirectory(),
        scope: gatewayForm.scope,
        id: gatewayForm.id.trim(),
        name: gatewayForm.name.trim() || gatewayForm.id.trim(),
        template: gatewayForm.template.trim() || undefined,
        protocol: gatewayForm.protocol,
        baseURL: gatewayForm.baseURL.trim() || undefined,
        apiKey: gatewayForm.apiKey.trim() || undefined,
        models: models.length > 0 ? models : undefined,
      })
      .then(async () => {
        await runtime.refreshConfig()
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.gateways.saved", { id: gatewayForm.id.trim() }),
        })
      })
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const probeCustomGateway = async () => {
    const api = runtime.client()

    if (!api || !gatewayForm.baseURL.trim()) return
    setBusy(true)

    await api
      .probeConfigProvider({
        dir: runtime.activeDirectory(),
        providerId: gatewayForm.id.trim() || undefined,
        protocol: gatewayForm.protocol,
        baseURL: gatewayForm.baseURL.trim(),
        apiKey: gatewayForm.apiKey.trim() || undefined,
      })
      .then((res) => {
        setGatewayForm("probeResult", res)

        if (res.ok && res.models.length > 0 && !gatewayForm.modelsText.trim()) {
          setGatewayForm(
            "modelsText",
            res.models
              .slice(0, 12)
              .map((model) => model.id)
              .join(", "),
          )
        }
      })
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const deleteCustomGateway = async (entry: ConfiguredProviderEntryDto) => {
    const api = runtime.client()

    if (!api) return
    setBusy(true)

    await api
      .deleteConfigProvider({ dir: runtime.activeDirectory(), scope: entry.scope, id: entry.id })
      .then(async () => {
        await runtime.refreshConfig()
        ctx.toast.show({ variant: "success", title: runtime.t("hub.gateways.deleted", { id: entry.id }) })
      })
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const migratePlaintextKeys = async (mode: "credential" | "env") => {
    const api = runtime.client()

    if (!api) return
    setBusy(true)

    await api
      .migrateConfigProviderKeys({ dir: runtime.activeDirectory(), mode })
      .then(async (res) => {
        await runtime.refreshConfig()
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.gateways.migrated", { count: res.migrated.length }),
        })
      })
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const saveSlots = async () => {
    const api = runtime.client()

    if (!api) return
    setBusy(true)

    await api
      .updateConfigSlots({
        dir: runtime.activeDirectory(),
        scope: slotsForm.scope,
        models: {
          main: slotsForm.main.trim() || undefined,
          planner: slotsForm.planner.trim() || undefined,
          logistics: slotsForm.logistics.trim() || undefined,
        },
      })
      .then(async () => {
        await runtime.refreshConfig()
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.slots.saved", {
            scope: slotsForm.scope === "global" ? runtime.t("common.scopeGlobal") : runtime.t("common.scopeProject"),
          }),
        })
      })
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const updateGeneralSetting = async (patch: {
    readonly build_preset?: BuildPresetModeDto
    readonly settlement?: SettlementModeDto
  }) => {
    const api = runtime.client()

    if (!api) return
    setBusy(true)

    await api
      .updateConfigSettings({
        dir: runtime.activeDirectory(),
        scope: generalScope(),
        ...patch,
      })
      .then(async () => {
        await runtime.refreshConfig()
        ctx.toast.show({ variant: "success", title: runtime.t("common.saved") })
      })
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const scopeOptions = createMemo<ReadonlyArray<{ readonly value: ConfigWriteScope; readonly label: string }>>(() => [
    { value: "global", label: runtime.t("common.scopeGlobal") },
    { value: "project", label: runtime.t("common.scopeProject") },
  ])

  return (
    <ui.Dialog
      title={runtime.t("hub.title")}
      description={runtime.t("hub.description")}
      size="x-large"
      footer={
        <div class="flex items-center gap-2">
          <ui.Button variant="ghost" icon="refresh" disabled={busy()} onClick={() => void runtime.refreshConfig()}>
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
            data-active={tab() === "official" ? "true" : "false"}
            onClick={() => setTab("official")}
          >
            {runtime.t("hub.tab.official")}
          </button>
          <button
            type="button"
            role="tab"
            data-slot="story-tab"
            data-active={tab() === "gateways" ? "true" : "false"}
            onClick={() => setTab("gateways")}
          >
            {runtime.t("hub.tab.gateways")}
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
            data-active={tab() === "general" ? "true" : "false"}
            onClick={() => setTab("general")}
          >
            {runtime.t("hub.tab.general")}
          </button>
        </div>

        <Switch>
          <Match when={tab() === "official"}>
            <div class="flex flex-col gap-3">
              <div data-slot="story-card">
                <div class="font-medium">{runtime.t("hub.official.heading")}</div>
                <div class="text-12-regular text-v2-text-text-muted">{runtime.t("hub.official.hint")}</div>

                <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div data-slot="story-field">
                    <span data-slot="story-field-label">{runtime.t("hub.official.provider")}</span>
                    <ui.Select
                      label={runtime.t("hub.official.provider")}
                      options={OFFICIAL_BUILTIN_PROVIDERS.map((entry) => ({
                        value: entry.id,
                        label: `${entry.label} (${entry.id})`,
                      }))}
                      value={officialForm.providerId}
                      onChange={(providerId) => syncOfficialSelection(providerId, officialForm.scope)}
                    />
                  </div>
                  <div data-slot="story-field">
                    <span data-slot="story-field-label">{runtime.t("common.scope")}</span>
                    <ui.Select
                      label={runtime.t("common.scope")}
                      options={scopeOptions()}
                      value={officialForm.scope}
                      onChange={(scope) => syncOfficialSelection(officialForm.providerId, scope)}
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
                  <div class="font-medium text-12-medium">{runtime.t("hub.official.headersHeading")}</div>
                  <div class="text-12-regular text-v2-text-text-muted">{runtime.t("hub.official.headerSecretHint")}</div>

                  <For each={officialForm.headers}>
                    {(row) => (
                      <div data-slot="story-row">
                        <span data-slot="story-mono" class="truncate">
                          {row.name}: {row.secret ? "•••••••• (credential store)" : row.value}
                        </span>
                        <ui.IconButton
                          icon="trash"
                          size="small"
                          label={runtime.t("common.delete")}
                          onClick={() => removeOfficialHeader(row.name)}
                        />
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
                      type={officialForm.newHeaderSecret && officialForm.scope === "global" ? "password" : "text"}
                      value={officialForm.newHeaderValue}
                      onInput={(value) => setOfficialForm("newHeaderValue", value)}
                    />
                  </div>

                  <div data-slot="story-row">
                    <Show when={officialForm.scope === "global"} fallback={<span />}>
                      <ui.Switch
                        label={runtime.t("hub.official.headerSecret")}
                        checked={officialForm.newHeaderSecret}
                        onChange={(checked) => setOfficialForm("newHeaderSecret", checked)}
                      />
                    </Show>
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

              <div data-slot="story-card">
                <div class="font-medium">{runtime.t("hub.official.activeOverrides")}</div>
                <Show
                  when={officialOverrides().length > 0}
                  fallback={<div class="text-12-regular text-v2-text-text-muted">{runtime.t("hub.official.none")}</div>}
                >
                  <For each={officialOverrides()}>
                    {(entry) => (
                      <div data-slot="story-row">
                        <div class="min-w-0 flex flex-col">
                          <span class="font-medium truncate">
                            {entry.id} ({entry.scope})
                          </span>
                          <span data-slot="story-mono" class="text-v2-text-text-muted truncate">
                            {entry.effectiveBaseURL ?? entry.baseURL ?? "—"}
                          </span>
                        </div>
                        <ui.Button
                          size="small"
                          variant="ghost"
                          onClick={() => syncOfficialSelection(entry.id, entry.scope)}
                        >
                          {runtime.t("common.edit")}
                        </ui.Button>
                      </div>
                    )}
                  </For>
                </Show>
              </div>
            </div>
          </Match>

          <Match when={tab() === "gateways"}>
            <div class="flex flex-col gap-3">
              <Show when={plaintextNotices().length > 0}>
                <div data-slot="story-card">
                  <div class="text-12-regular text-v2-state-fg-warning">
                    {runtime.t("hub.gateways.plaintextWarning", { count: plaintextNotices().length })}
                  </div>
                  <div class="flex flex-wrap gap-2">
                    <ui.Button size="small" variant="contrast" disabled={busy()} onClick={() => void migratePlaintextKeys("credential")}>
                      {runtime.t("hub.gateways.migrateCredential")}
                    </ui.Button>
                    <ui.Button size="small" variant="neutral" disabled={busy()} onClick={() => void migratePlaintextKeys("env")}>
                      {runtime.t("hub.gateways.migrateEnv")}
                    </ui.Button>
                  </div>
                </div>
              </Show>

              <div data-slot="story-card">
                <div class="font-medium">{runtime.t("hub.gateways.templates")}</div>
                <div class="flex flex-wrap gap-2">
                  <For each={runtime.data.providers?.templates ?? []}>
                    {(tpl) => (
                      <ui.Button size="small" variant="neutral" onClick={() => applyGatewayTemplate(tpl)}>
                        {tpl.name}
                      </ui.Button>
                    )}
                  </For>
                </div>
              </div>

              <div data-slot="story-card">
                <div class="font-medium">{runtime.t("hub.gateways.heading")}</div>
                <div class="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <div data-slot="story-field">
                    <span data-slot="story-field-label">{runtime.t("common.scope")}</span>
                    <ui.Select
                      label={runtime.t("common.scope")}
                      options={scopeOptions()}
                      value={gatewayForm.scope}
                      onChange={(scope) => setGatewayForm("scope", scope)}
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
                    <ui.Select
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
                      onInput={(value) => setGatewayForm("baseURL", value)}
                    />
                  </div>
                </div>

                <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <div data-slot="story-field">
                    <span data-slot="story-field-label">{runtime.t("hub.gateways.apiKey")}</span>
                    <ui.TextInput
                      label={runtime.t("hub.gateways.apiKey")}
                      placeholder={runtime.t("hub.gateways.apiKeyPlaceholder")}
                      value={gatewayForm.apiKey}
                      onInput={(value) => setGatewayForm("apiKey", value)}
                    />
                  </div>
                  <div data-slot="story-field">
                    <span data-slot="story-field-label">{runtime.t("hub.gateways.models")}</span>
                    <ui.TextInput
                      label={runtime.t("hub.gateways.models")}
                      placeholder="claude-sonnet-4-5, gemini-2.5-pro"
                      value={gatewayForm.modelsText}
                      onInput={(value) => setGatewayForm("modelsText", value)}
                    />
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
                  <ui.Button variant="contrast" busy={busy()} onClick={() => void saveCustomGateway()}>
                    {runtime.t("hub.gateways.save")}
                  </ui.Button>
                  <ui.Button variant="neutral" disabled={busy()} onClick={() => void probeCustomGateway()}>
                    {runtime.t("hub.gateways.probe")}
                  </ui.Button>
                </div>
              </div>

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
                          <span class="font-medium truncate">
                            {entry.name ?? entry.id} ({entry.id} · {entry.scope})
                          </span>
                          <span data-slot="story-mono" class="text-v2-text-text-muted truncate">
                            {entry.protocol} · {entry.baseURL ?? "—"}
                          </span>
                        </div>
                        <div class="flex items-center gap-1">
                          <ui.Button size="small" variant="ghost" onClick={() => editCustomGateway(entry)}>
                            {runtime.t("common.edit")}
                          </ui.Button>
                          <ui.IconButton
                            icon="trash"
                            size="small"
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
              <div data-slot="story-card">
                <div data-slot="story-row">
                  <div class="flex flex-col">
                    <span class="font-medium">{runtime.t("hub.slots.heading")}</span>
                    <span class="text-12-regular text-v2-text-text-muted">{runtime.t("hub.slots.hint")}</span>
                  </div>
                  <ui.Select
                    label={runtime.t("common.scope")}
                    options={scopeOptions()}
                    value={slotsForm.scope}
                    onChange={(scope) => syncSlotsSelection(scope)}
                  />
                </div>

                <div class="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <div data-slot="story-field">
                    <span data-slot="story-field-label">{runtime.t("hub.slots.main")}</span>
                    <ui.TextInput
                      label={runtime.t("hub.slots.main")}
                      placeholder={runtime.t("hub.slots.placeholder")}
                      value={slotsForm.main}
                      onInput={(value) => setSlotsForm("main", value)}
                    />
                  </div>
                  <div data-slot="story-field">
                    <span data-slot="story-field-label">{runtime.t("hub.slots.planner")}</span>
                    <ui.TextInput
                      label={runtime.t("hub.slots.planner")}
                      placeholder={runtime.t("hub.slots.placeholder")}
                      value={slotsForm.planner}
                      onInput={(value) => setSlotsForm("planner", value)}
                    />
                  </div>
                  <div data-slot="story-field">
                    <span data-slot="story-field-label">{runtime.t("hub.slots.logistics")}</span>
                    <ui.TextInput
                      label={runtime.t("hub.slots.logistics")}
                      placeholder={runtime.t("hub.slots.placeholder")}
                      value={slotsForm.logistics}
                      onInput={(value) => setSlotsForm("logistics", value)}
                    />
                  </div>
                </div>

                <div>
                  <ui.Button variant="contrast" busy={busy()} onClick={() => void saveSlots()}>
                    {runtime.t("hub.slots.save")}
                  </ui.Button>
                </div>
              </div>

              <div data-slot="story-card">
                <div class="font-medium">{runtime.t("hub.slots.previewHeading")}</div>
                <table data-slot="story-table">
                  <thead>
                    <tr>
                      <th>{runtime.t("hub.slots.colAgent")}</th>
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

          <Match when={tab() === "general"}>
            <div class="flex flex-col gap-3">
              <div data-slot="story-card">
                <div data-slot="story-row">
                  <div class="flex flex-col">
                    <span class="font-medium">{runtime.t("settings.locale.title")}</span>
                    <span class="text-12-regular text-v2-text-text-muted">
                      {runtime.t("settings.locale.description")}
                    </span>
                  </div>
                  <ui.Select<LocaleDto>
                    label={runtime.t("settings.locale.title")}
                    options={STORY_LOCALE_OPTIONS}
                    value={runtime.locale()}
                    onChange={(next) => void runtime.setLocale(next)}
                  />
                </div>

                <div data-slot="story-row">
                  <span class="text-12-regular text-v2-text-text-muted">{runtime.t("common.scope")}</span>
                  <ui.Select
                    label={runtime.t("common.scope")}
                    options={scopeOptions()}
                    value={generalScope()}
                    onChange={(scope) => setGeneralScope(scope)}
                  />
                </div>

                <div data-slot="story-row">
                  <div class="flex flex-col">
                    <span class="font-medium">{runtime.t("settings.buildPreset.title")}</span>
                    <span class="text-12-regular text-v2-text-text-muted">
                      {runtime.t("settings.buildPreset.description")}
                    </span>
                  </div>
                  <ui.Select<BuildPresetModeDto>
                    label={runtime.t("settings.buildPreset.title")}
                    options={[
                      { value: "off", label: runtime.t("settings.buildPreset.off") },
                      { value: "light", label: runtime.t("settings.buildPreset.light") },
                      { value: "full", label: runtime.t("settings.buildPreset.full") },
                    ]}
                    value={runtime.data.settings?.effective.build_preset ?? "off"}
                    onChange={(build_preset) => void updateGeneralSetting({ build_preset })}
                  />
                </div>

                <div data-slot="story-row">
                  <div class="flex flex-col">
                    <span class="font-medium">{runtime.t("settings.settlement.title")}</span>
                    <span class="text-12-regular text-v2-text-text-muted">
                      {runtime.t("settings.settlement.description")}
                    </span>
                  </div>
                  <ui.Select<SettlementModeDto>
                    label={runtime.t("settings.settlement.title")}
                    options={[
                      { value: "auto", label: runtime.t("settings.settlement.auto") },
                      { value: "inline-only", label: runtime.t("settings.settlement.inlineOnly") },
                      { value: "off", label: runtime.t("settings.settlement.off") },
                    ]}
                    value={runtime.data.settings?.effective.settlement ?? "auto"}
                    onChange={(settlement) => void updateGeneralSetting({ settlement })}
                  />
                </div>
              </div>

              <div data-slot="story-card">
                <div class="flex items-center gap-1.5 font-medium">
                  <ui.Icon name="shield-lock" size="small" />
                  <span>{runtime.t("settings.section.sandbox")}</span>
                </div>
                <div class="text-12-regular text-v2-text-text-muted">{runtime.t("settings.sandbox.securityNotice")}</div>

                <div data-slot="story-row">
                  <div class="flex flex-col">
                    <span>{runtime.t("settings.sandbox.globalTitle")}</span>
                    <span class="text-12-regular text-v2-text-text-muted">
                      {runtime.t("settings.sandbox.globalDescription")}
                    </span>
                  </div>
                  <ui.Switch
                    label={runtime.t("settings.sandbox.globalTitle")}
                    hideLabel
                    checked={runtime.data.settings?.globalSettings.desktop_html_sandbox === true}
                    onChange={(checked) => void runtime.setSandboxEnabled(checked, "global")}
                  />
                </div>

                <Show when={runtime.activeDirectory()}>
                  <div data-slot="story-row">
                    <div class="flex flex-col">
                      <span>{runtime.t("settings.sandbox.projectTitle")}</span>
                      <span class="text-12-regular text-v2-text-text-muted">
                        {runtime.t("settings.sandbox.projectDescription")}
                      </span>
                    </div>
                    <ui.Switch
                      label={runtime.t("settings.sandbox.projectTitle")}
                      hideLabel
                      checked={
                        runtime.data.settings?.projectSettings.desktop_html_sandbox ??
                        runtime.data.settings?.effective.desktop_html_sandbox === true
                      }
                      onChange={(checked) => void runtime.setSandboxEnabled(checked, "project")}
                    />
                  </div>
                </Show>
              </div>
            </div>
          </Match>
        </Switch>
      </div>
    </ui.Dialog>
  )
}
