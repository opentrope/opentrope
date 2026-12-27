import type {
  ConfigWriteScope,
  ConfiguredProviderEntryDto,
  ConfiguredProviderModelDto,
  GatewayProtocolDto,
  ModelSlotsDto,
  OverlayProfileMode,
  PresetBindingConfigDto,
  UpdateConfigSlotsRequest,
  UpsertConfigProviderRequest,
} from "@opencode/client/opentrope"
import type { ConnectionInfo, IntegrationInfo, ModelInfo, ProviderInfo } from "@opencode/client/promise"
import {
  BUILTIN_PROVIDER_PROTOCOLS,
  getOfficialProviderSpec,
  inferBuiltinProviderProtocol,
  isSafeProjectHeaderValue,
  OFFICIAL_BUILTIN_PROVIDERS,
  previewNormalizedProviderBaseURL,
  resolveProviderProtocol,
} from "./provider-url"

export type HubTab = "providers" | "slots" | "bindings"

export type HubAddPath = "none" | "integration" | "override" | "gateway"

export type GatewayKeyStrategy = "credential" | "env" | "none"

export type HubSlotName = "main" | "planner" | "logistics"

export type IntegrationConnectMethod = Exclude<IntegrationInfo["methods"][number], { readonly type: "env" }>

export type IntegrationCredentialAccount = Extract<ConnectionInfo, { readonly type: "credential" }>

export interface HeaderDraftRow {
  readonly name: string
  readonly value: string
  readonly secret: boolean
  readonly stored?: boolean
}

export interface GatewayModelDraftRow {
  readonly id: string
  readonly name: string
  readonly modelID: string
}

export interface OfficialProviderOption {
  readonly id: string
  readonly label: string
  readonly protocol: GatewayProtocolDto
  readonly officialBaseURL?: string
  readonly connected: boolean
  readonly hasOverride: boolean
}

export interface HubModelOption {
  readonly key: string
  readonly providerID: string
  readonly providerName: string
  readonly modelID: string
  readonly modelName: string
  readonly searchText: string
}

export interface HubModelGroup {
  readonly providerID: string
  readonly providerName: string
  readonly items: readonly HubModelOption[]
}

export interface SessionSlotStatus {
  readonly mode: OverlayProfileMode
  readonly activeSlot: HubSlotName
  readonly sessionModelKey: string | undefined
  readonly slotModelKey: string | undefined
  readonly isExplicitOverride: boolean
  readonly matchedBinding: PresetBindingConfigDto | undefined
}

export const MAX_PROBED_MODELS = 30

const ENV_REF_RE = /^\{env:[A-Za-z0-9_]+\}$/

const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

const BUILTIN_PROVIDER_LABELS = {
  google: "Google Gemini",
  openai: "OpenAI",
  anthropic: "Anthropic Claude",
  deepseek: "DeepSeek",
  xai: "xAI (Grok)",
  openrouter: "OpenRouter",
  groq: "Groq",
  mistral: "Mistral",
  togetherai: "Together AI",
  fireworks: "Fireworks AI",
  cerebras: "Cerebras",
  deepinfra: "DeepInfra",
  cohere: "Cohere",
  moonshot: "Moonshot (Kimi)",
  minimax: "MiniMax",
  alibaba: "Alibaba Cloud (Qwen)",
  volcengine: "Volcengine (Ark)",
  zai: "Zhipu (Z.AI)",
  "zai-coding-plan": "Zhipu Coding Plan",
  venice: "Venice AI",
  siliconflow: "SiliconFlow",
} as const satisfies Record<string, string>

const INTEGRATION_PRIORITY = {
  openai: 0,
  anthropic: 1,
  google: 2,
  deepseek: 3,
  newapi: 4,
  oneapi: 5,
  siliconflow: 6,
  "volcengine-ark": 7,
  "zhipu-coding-plan": 8,
  "bailian-coding-plan": 9,
  openrouter: 10,
  "opencode-go": 11,
  "claude-agent": 12,
  "github-copilot": 13,
  xai: 14,
  gitlab: 15,
} as const satisfies Record<string, number>

function lookupBuiltinLabel(id: string): string | undefined {
  for (const [key, label] of Object.entries(BUILTIN_PROVIDER_LABELS)) {
    if (key === id) return label
  }

  return undefined
}

function lookupIntegrationPriority(id: string): number {
  for (const [key, rank] of Object.entries(INTEGRATION_PRIORITY)) {
    if (key === id) return rank
  }

  return 99
}

export function isNonMcpIntegration(integration: IntegrationInfo): boolean {
  return integration.metadata?.source !== "mcp"
}

export function sortIntegrationsForHub(integrations: readonly IntegrationInfo[]): readonly IntegrationInfo[] {
  return integrations
    .filter(isNonMcpIntegration)
    .toSorted(
      (a, b) =>
        lookupIntegrationPriority(a.id) - lookupIntegrationPriority(b.id) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    )
}

export function connectMethodsForIntegration(integration: IntegrationInfo): readonly IntegrationConnectMethod[] {
  return integration.methods
    .filter((method): method is IntegrationConnectMethod => method.type !== "env")
    .toSorted((a, b) => Number(a.type === "key") - Number(b.type === "key"))
}

export function credentialConnectionsForIntegration(
  integration: IntegrationInfo,
): readonly IntegrationCredentialAccount[] {
  return integration.connections.filter(
    (connection): connection is IntegrationCredentialAccount => connection.type === "credential",
  )
}

export function isExperimentalSubscriptionOAuth(integrationID: string, method: IntegrationConnectMethod): boolean {
  if (method.type !== "oauth") return false

  if (
    integrationID === "github-copilot" ||
    integrationID === "claude-agent" ||
    integrationID === "opencode-go" ||
    integrationID === "xai" ||
    integrationID === "gitlab"
  ) {
    return true
  }

  if (integrationID === "openai" && method.id !== "siwc" && !method.label.toLowerCase().includes("chatgpt")) {
    return true
  }

  return false
}

export function isOfficialOverrideEntry(entry: ConfiguredProviderEntryDto): boolean {
  if (entry.isBuiltinOverride === true) return true

  return inferBuiltinProviderProtocol(entry.id) !== undefined && !entry.template && entry.models.length === 0
}

/**
 * Expands the selectable official provider override list beyond the primary 6 to include:
 * 1. All primary official built-in providers
 * 2. All connected non-MCP integrations
 * 3. All protocol-inferable built-in providers from BUILTIN_PROVIDER_PROTOCOLS
 * 4. Any existing built-in override entries already in config
 */
export function buildOfficialProviderOptions(
  integrations: readonly IntegrationInfo[],
  configuredProviders: readonly ConfiguredProviderEntryDto[],
): readonly OfficialProviderOption[] {
  const seen = new Set<string>()
  const result: OfficialProviderOption[] = []

  const integrationById = new Map<string, IntegrationInfo>(
    integrations.flatMap((entry) => (isNonMcpIntegration(entry) ? [[entry.id.toLowerCase(), entry] as const] : [])),
  )

  const overrideIds = new Set<string>(
    configuredProviders.flatMap((entry) => (isOfficialOverrideEntry(entry) ? [entry.id.toLowerCase()] : [])),
  )

  const pushOption = (id: string, fallbackLabel: string, explicitProtocol?: GatewayProtocolDto) => {
    const key = id.trim().toLowerCase()

    if (!key || seen.has(key)) return

    seen.add(key)

    const matched = integrationById.get(key)
    const spec = getOfficialProviderSpec(key)

    result.push({
      id: matched?.id ?? spec?.id ?? key,
      label: matched?.name ?? spec?.label ?? lookupBuiltinLabel(key) ?? fallbackLabel,
      protocol: resolveProviderProtocol(key, explicitProtocol ?? spec?.protocol),
      officialBaseURL: spec?.officialBaseURL,
      connected: Boolean(matched && matched.connections.length > 0),
      hasOverride: overrideIds.has(key),
    })
  }

  for (const primary of OFFICIAL_BUILTIN_PROVIDERS) {
    pushOption(primary.id, primary.label, primary.protocol)
  }

  for (const integration of sortIntegrationsForHub(integrations)) {
    if (integration.connections.length > 0) {
      pushOption(integration.id, integration.name)
    }
  }

  for (const [id, protocol] of Object.entries(BUILTIN_PROVIDER_PROTOCOLS)) {
    pushOption(id, lookupBuiltinLabel(id) ?? id, protocol)
  }

  for (const entry of configuredProviders) {
    if (isOfficialOverrideEntry(entry)) {
      pushOption(entry.id, entry.name ?? entry.id, entry.protocol)
    }
  }

  return result
}

/**
 * Secret gateway headers are stored in the secure global credential store (never written to JSON),
 * so they are allowed in either global or project scope. Non-secret headers written into JSON
 * must satisfy project-safe header validation (rejecting plaintext secrets).
 */
export function canSaveOfficialGatewayHeader(name: string, value: string, storeAsSecret: boolean): boolean {
  if (storeAsSecret) return true

  return isSafeProjectHeaderValue(name, value)
}

export function buildHeaderDraftRows(existing: ConfiguredProviderEntryDto | undefined): readonly HeaderDraftRow[] {
  if (!existing) return []

  const rows: HeaderDraftRow[] = []

  if (existing.headers) {
    for (const [name, value] of Object.entries(existing.headers)) {
      rows.push({ name, value, secret: false, stored: false })
    }
  }

  if (existing.secretHeaderNames) {
    for (const name of existing.secretHeaderNames) {
      if (!rows.some((row) => row.name.toLowerCase() === name.toLowerCase())) {
        rows.push({ name, value: "", secret: true, stored: true })
      }
    }
  }

  return rows
}

export type OfficialOverridePayloadResult =
  | { readonly ok: true; readonly payload: UpsertConfigProviderRequest }
  | { readonly ok: false; readonly errorCode: "invalid_url" | "plaintext_header"; readonly message?: string }

/**
 * Builds an official provider endpoint override payload:
 * - Saves the RAW user-entered Base URL (NOT the pre-normalized URL), while validating with the shared preview helper.
 * - Preserves already-stored secret headers cleanly: blank inputs on stored secret rows are NEVER treated as deletion,
 *   and `clearSecretHeaders: true` is ONLY emitted when `clearStoredSecretHeaders` is explicitly true.
 * - Allows newly entered secret headers in either global or project scope (stored in global credential store).
 */
export function buildOfficialOverridePayload(input: {
  readonly dir?: string
  readonly scope: ConfigWriteScope
  readonly providerId: string
  readonly protocol?: GatewayProtocolDto
  readonly rawBaseURL: string
  readonly headers: readonly HeaderDraftRow[]
  readonly clearStoredSecretHeaders?: boolean
}): OfficialOverridePayloadResult {
  const trimmedBaseURL = input.rawBaseURL.trim()

  if (trimmedBaseURL) {
    const preview = previewNormalizedProviderBaseURL(input.providerId, trimmedBaseURL, input.protocol)

    if (!preview.ok) {
      return { ok: false, errorCode: "invalid_url", message: preview.error }
    }
  }

  const plainHeaders: Record<string, string> = {}
  const secretHeaders: Record<string, string> = {}

  for (const row of input.headers) {
    const cleanName = row.name.trim()
    const cleanValue = row.value.trim()

    if (!cleanName) continue

    if (row.secret) {
      if (cleanValue) secretHeaders[cleanName] = cleanValue

      continue
    }

    if (!cleanValue) continue

    if (!canSaveOfficialGatewayHeader(cleanName, cleanValue, false)) {
      return { ok: false, errorCode: "plaintext_header" }
    }

    plainHeaders[cleanName] = cleanValue
  }

  const hasPlainHeaders = Object.keys(plainHeaders).length > 0
  const hasNewSecretHeaders = Object.keys(secretHeaders).length > 0

  const payload: UpsertConfigProviderRequest = {
    dir: input.dir,
    scope: input.scope,
    id: input.providerId.trim(),
    builtinOverride: true,
    baseURL: trimmedBaseURL || undefined,
    clearBaseURL: !trimmedBaseURL,
    headers: hasPlainHeaders ? plainHeaders : undefined,
    clearHeaders: !hasPlainHeaders,
    secretHeaders: hasNewSecretHeaders ? secretHeaders : undefined,
    clearSecretHeaders: input.clearStoredSecretHeaders === true ? true : undefined,
  }

  return { ok: true, payload }
}

export type GatewayKeyValidationResult =
  | {
      readonly ok: true
      readonly apiKeyForConfig: string | undefined
      readonly secretForCredentialStore: string | undefined
    }
  | { readonly ok: false; readonly errorCode: "env_required" | "plaintext_rejected" }

/**
 * Validates custom gateway API key input by chosen storage strategy:
 * - `credential`: secret is sent to credential store only, NEVER written into opentrope.json.
 * - `env`: accepts `{env:VAR}` or bare `VAR_NAME` (normalized to `{env:VAR_NAME}`), rejecting plaintext keys.
 * - `none`: omits key (for local gateways like Ollama / vLLM or retaining existing key).
 */
export function validateGatewayKeyInput(strategy: GatewayKeyStrategy, rawValue: string): GatewayKeyValidationResult {
  const trimmed = rawValue.trim()

  if (strategy === "none") {
    return { ok: true, apiKeyForConfig: undefined, secretForCredentialStore: undefined }
  }

  if (strategy === "credential") {
    return {
      ok: true,
      apiKeyForConfig: undefined,
      secretForCredentialStore: trimmed || undefined,
    }
  }

  if (!trimmed) {
    return { ok: false, errorCode: "env_required" }
  }

  if (ENV_REF_RE.test(trimmed)) {
    return { ok: true, apiKeyForConfig: trimmed, secretForCredentialStore: undefined }
  }

  if (ENV_NAME_RE.test(trimmed)) {
    return { ok: true, apiKeyForConfig: `{env:${trimmed}}`, secretForCredentialStore: undefined }
  }

  return { ok: false, errorCode: "plaintext_rejected" }
}

export function capProbedModels(
  models: readonly ConfiguredProviderModelDto[],
  limit = MAX_PROBED_MODELS,
): readonly GatewayModelDraftRow[] {
  const seen = new Set<string>()
  const out: GatewayModelDraftRow[] = []

  for (const model of models) {
    if (out.length >= limit) break

    const id = model.id.trim()

    if (!id || seen.has(id)) continue

    seen.add(id)
    out.push({
      id,
      name: model.name?.trim() ?? "",
      modelID: model.modelID?.trim() ?? "",
    })
  }

  return out
}

export function gatewayModelsFromConfigured(
  models: readonly ConfiguredProviderModelDto[],
): readonly GatewayModelDraftRow[] {
  return models.map((model) => ({
    id: model.id,
    name: model.name ?? "",
    modelID: model.modelID ?? "",
  }))
}

export function buildCustomGatewayPayload(input: {
  readonly dir?: string
  readonly scope: ConfigWriteScope
  readonly id: string
  readonly name: string
  readonly template?: string
  readonly protocol: GatewayProtocolDto
  readonly baseURL: string
  readonly apiKeyForConfig?: string
  readonly clearApiKey?: boolean
  readonly models: readonly GatewayModelDraftRow[]
  readonly replaceModels?: boolean
}): UpsertConfigProviderRequest {
  const cleanId = input.id.trim()
  const cleanName = input.name.trim() || cleanId
  const cleanTemplate = input.template?.trim() || undefined
  const cleanBaseURL = input.baseURL.trim() || undefined

  const normalizedModels: ConfiguredProviderModelDto[] = input.models.flatMap((row) => {
    const id = row.id.trim()

    if (!id) return []

    const name = row.name.trim()
    const modelID = row.modelID.trim()

    return [
      {
        id,
        name: name && name !== id ? name : undefined,
        modelID: modelID || undefined,
      },
    ]
  })

  return {
    dir: input.dir,
    scope: input.scope,
    id: cleanId,
    name: cleanName,
    template: cleanTemplate,
    protocol: input.protocol,
    baseURL: cleanBaseURL,
    apiKey: input.apiKeyForConfig,
    clearApiKey: input.clearApiKey ? true : undefined,
    models: normalizedModels,
    replaceModels: input.replaceModels === true ? true : undefined,
  }
}

/**
 * Builds slot update payload preserving empty string `""` for cleared slots (NEVER `undefined`,
 * which JSON serialization drops and leaves stale values untouched on disk).
 */
export function buildSlotUpdatePayload(input: {
  readonly dir?: string
  readonly scope: ConfigWriteScope
  readonly main: string
  readonly planner: string
  readonly logistics: string
}): UpdateConfigSlotsRequest {
  return {
    dir: input.dir,
    scope: input.scope,
    models: {
      main: input.main.trim(),
      planner: input.planner.trim(),
      logistics: input.logistics.trim(),
    },
  }
}

function emptySlotPatch(slot: HubSlotName): ModelSlotsDto {
  if (slot === "main") return { main: "" }

  if (slot === "planner") return { planner: "" }

  return { logistics: "" }
}

export function buildSingleSlotClearPayload(input: {
  readonly dir?: string
  readonly scope: ConfigWriteScope
  readonly slot: HubSlotName
}): UpdateConfigSlotsRequest {
  return {
    dir: input.dir,
    scope: input.scope,
    models: emptySlotPatch(input.slot),
  }
}

export function buildModelPickerGroups(
  models: readonly ModelInfo[],
  providers: readonly ProviderInfo[],
  searchQuery = "",
): readonly HubModelGroup[] {
  const providerNames = new Map<string, string>(providers.map((provider) => [provider.id, provider.name]))
  const query = searchQuery.trim().toLowerCase()
  const grouped = new Map<string, HubModelOption[]>()

  for (const model of models) {
    if (model.status === "deprecated") continue

    const key = `${model.providerID}/${model.id}`
    const providerName = providerNames.get(model.providerID) ?? model.providerID
    const searchText = `${model.name} ${model.id} ${providerName} ${model.providerID} ${key}`.toLowerCase()

    if (query && !searchText.includes(query)) continue

    const entry: HubModelOption = {
      key,
      providerID: model.providerID,
      providerName,
      modelID: model.id,
      modelName: model.name,
      searchText,
    }

    const bucket = grouped.get(model.providerID)

    if (bucket) {
      bucket.push(entry)
    } else {
      grouped.set(model.providerID, [entry])
    }
  }

  return [...grouped.entries()]
    .map(([providerID, items]) => ({
      providerID,
      providerName: providerNames.get(providerID) ?? providerID,
      items: items.toSorted((a, b) => a.modelName.localeCompare(b.modelName) || a.modelID.localeCompare(b.modelID)),
    }))
    .toSorted(
      (a, b) =>
        lookupIntegrationPriority(a.providerID) - lookupIntegrationPriority(b.providerID) ||
        a.providerName.localeCompare(b.providerName),
    )
}

export function slotForAgentMode(mode: OverlayProfileMode): HubSlotName {
  if (mode === "plan") return "planner"

  return "main"
}

function globMatch(pattern: string, value: string): boolean {
  const escaped = pattern
    .trim()
    .toLowerCase()
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".")

  return new RegExp(`^${escaped}$`, "u").test(value.trim().toLowerCase())
}

function specificityScore(pattern: string): number {
  const trimmed = pattern.trim()

  if (trimmed === "*") return 0

  let score = 0

  for (const ch of trimmed) {
    if (ch === "*") score += 1
    else if (ch === "?") score += 2
    else score += 10
  }

  if (!trimmed.includes("*") && !trimmed.includes("?")) score += 1000

  return score
}

export function matchPresetBindingRule(
  bindings: readonly PresetBindingConfigDto[] | undefined,
  providerID: string,
  modelID: string,
): PresetBindingConfigDto | undefined {
  if (!bindings || bindings.length === 0) return undefined

  let best:
    | {
        readonly binding: PresetBindingConfigDto
        readonly providerScore: number
        readonly modelScore: number
        readonly priority: number
        readonly index: number
      }
    | undefined

  for (let index = 0; index < bindings.length; index++) {
    const binding = bindings[index]

    if (!binding || binding.enabled === false) continue

    if (!globMatch(binding.provider_id, providerID)) continue

    if (!globMatch(binding.model_glob, modelID)) continue

    const providerScore = specificityScore(binding.provider_id)
    const modelScore = specificityScore(binding.model_glob)
    const priority = binding.priority ?? 0

    if (
      !best ||
      providerScore > best.providerScore ||
      (providerScore === best.providerScore && modelScore > best.modelScore) ||
      (providerScore === best.providerScore && modelScore === best.modelScore && priority > best.priority) ||
      (providerScore === best.providerScore &&
        modelScore === best.modelScore &&
        priority === best.priority &&
        index > best.index)
    ) {
      best = { binding, providerScore, modelScore, priority, index }
    }
  }

  return best?.binding
}

export function computeSessionSlotStatus(input: {
  readonly mode: OverlayProfileMode
  readonly sessionModel: { readonly providerID: string; readonly modelID: string } | undefined
  readonly effectiveSlots: ModelSlotsDto | undefined
  readonly bindings: readonly PresetBindingConfigDto[] | undefined
}): SessionSlotStatus {
  const activeSlot = slotForAgentMode(input.mode)
  const sessionModelKey = input.sessionModel ? `${input.sessionModel.providerID}/${input.sessionModel.modelID}` : undefined
  const slotModelKey = input.effectiveSlots?.[activeSlot]

  const isExplicitOverride =
    input.mode !== "build" &&
    Boolean(sessionModelKey) &&
    Boolean(slotModelKey) &&
    sessionModelKey !== slotModelKey

  const matchedBinding = input.sessionModel
    ? matchPresetBindingRule(input.bindings, input.sessionModel.providerID, input.sessionModel.modelID)
    : undefined

  return {
    mode: input.mode,
    activeSlot,
    sessionModelKey,
    slotModelKey,
    isExplicitOverride,
    matchedBinding,
  }
}
