export * as OpenTropeGateway from "./gateway.js"

import type { GatewayProtocol } from "@opencode/schema/config/opentrope"
import { Model } from "../model.js"
import { Provider } from "../provider.js"
import { mergeHeaders, mergeOverlay } from "../aisdk-native.js"

/**
 * Upstream OpenCode vendor-locked provider IDs stripped from OpenTrope.
 * Users bring their own API keys, self-hosted relays, or Coding Plans.
 */
export const STRIPPED_VENDOR_PROVIDERS: ReadonlySet<string> = new Set([
  "opencode",
  "opencode-zen",
])

const VENDOR_LOCKED_HOST_PATTERNS: readonly RegExp[] = [
  /^https?:\/\/console\.opencode\.ai(?:\/|$)/i,
  /^https?:\/\/opencode\.ai\/(?:console|zen)(?:\/|$)/i,
  /^https?:\/\/opencode\.ai\/inference(?:\/(?!go(?:\/|$))|$)/i,
]

export function isVendorLockedEndpoint(url: string | undefined): boolean {
  if (!url) return false
  const trimmed = url.trim()
  return VENDOR_LOCKED_HOST_PATTERNS.some((pattern) => pattern.test(trimmed))
}

export class VendorLockedEndpointError extends Error {
  readonly url: string
  constructor(url: string) {
    super(`Blocked vendor-locked OpenCode endpoint in OpenTrope: ${url}. Configure an open provider or custom baseURL instead.`)
    this.name = "VendorLockedEndpointError"
    this.url = url
  }
}

export const PROTOCOL_PACKAGES: Readonly<Record<GatewayProtocol, string>> = {
  "openai-compatible": "@opencode/ai/providers/openai-compatible",
  "openai-responses": "@opencode/ai/providers/openai-compatible/responses",
  anthropic: "@opencode/ai/providers/anthropic-compatible",
  google: "@opencode/ai/providers/google",
}

const BUILTIN_PROVIDER_PROTOCOLS: Readonly<Record<string, GatewayProtocol>> = {
  google: "google",
  anthropic: "anthropic",
  openai: "openai-compatible",
  deepseek: "openai-compatible",
  xai: "openai-compatible",
  openrouter: "openai-compatible",
  groq: "openai-compatible",
  mistral: "openai-compatible",
  togetherai: "openai-compatible",
  fireworks: "openai-compatible",
  cerebras: "openai-compatible",
  deepinfra: "openai-compatible",
  cohere: "openai-compatible",
  moonshot: "openai-compatible",
  minimax: "openai-compatible",
  alibaba: "openai-compatible",
  volcengine: "openai-compatible",
  zai: "openai-compatible",
  "zai-coding-plan": "openai-compatible",
  venice: "openai-compatible",
  siliconflow: "openai-compatible",
}

const BUILTIN_PROVIDER_ENV_VARS: Readonly<Record<string, readonly string[]>> = {
  google: ["GOOGLE_GENERATIVE_AI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"],
  anthropic: ["ANTHROPIC_API_KEY"],
  openai: ["OPENAI_API_KEY"],
  deepseek: ["DEEPSEEK_API_KEY"],
  xai: ["XAI_API_KEY"],
  openrouter: ["OPENROUTER_API_KEY"],
  groq: ["GROQ_API_KEY"],
  mistral: ["MISTRAL_API_KEY"],
  togetherai: ["TOGETHER_API_KEY"],
  fireworks: ["FIREWORKS_API_KEY"],
  cerebras: ["CEREBRAS_API_KEY"],
  deepinfra: ["DEEPINFRA_API_KEY"],
  cohere: ["COHERE_API_KEY"],
  siliconflow: ["SILICONFLOW_API_KEY"],
}

export const GATEWAY_HEADERS_CREDENTIAL_PREFIX = "opentrope-gateway-headers:"

export function gatewayHeadersIntegrationID(providerId: string): string {
  return `${GATEWAY_HEADERS_CREDENTIAL_PREFIX}${providerId.trim()}`
}

export function isGatewayHeadersIntegrationID(integrationID: string): boolean {
  return integrationID.startsWith(GATEWAY_HEADERS_CREDENTIAL_PREFIX)
}

export function providerIdFromGatewayHeadersIntegrationID(integrationID: string): string | undefined {
  if (!integrationID.startsWith(GATEWAY_HEADERS_CREDENTIAL_PREFIX)) return undefined
  const rest = integrationID.slice(GATEWAY_HEADERS_CREDENTIAL_PREFIX.length).trim()
  return rest || undefined
}

export function inferBuiltinProviderProtocol(providerId: string | undefined): GatewayProtocol | undefined {
  if (!providerId) return undefined
  return BUILTIN_PROVIDER_PROTOCOLS[providerId.trim().toLowerCase()]
}

export function getBuiltinProviderEnvVars(providerId: string | undefined): readonly string[] {
  if (!providerId) return []
  return BUILTIN_PROVIDER_ENV_VARS[providerId.trim().toLowerCase()] ?? []
}

export interface GatewayTemplateModel {
  readonly id: string
  readonly name: string
  readonly modelID?: string
  readonly family?: string
  readonly contextLimit?: number
  readonly outputLimit?: number
}

export interface ProviderGatewayTemplate {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly protocol: GatewayProtocol
  readonly defaultBaseURL: string
  readonly env: readonly string[]
  readonly defaultHeaders?: Readonly<Record<string, string>>
  readonly models: readonly GatewayTemplateModel[]
  readonly aliases?: readonly string[]
}

export const PROVIDER_TEMPLATES: Readonly<Record<string, ProviderGatewayTemplate>> = {
  newapi: {
    id: "newapi",
    name: "NewAPI Relay Gateway",
    description: "Self-hosted or third-party NewAPI multi-model relay gateway (OpenAI / Anthropic / Gemini compatible)",
    protocol: "openai-compatible",
    defaultBaseURL: "http://127.0.0.1:3000/v1",
    env: ["NEWAPI_API_KEY", "OPENAI_API_KEY"],
    models: [
      { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5 (via NewAPI)", contextLimit: 200_000, outputLimit: 16_384 },
      { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro (via NewAPI)", family: "gemini", contextLimit: 1_000_000, outputLimit: 65_536 },
      { id: "deepseek-chat", name: "DeepSeek Chat (via NewAPI)", family: "deepseek", contextLimit: 128_000, outputLimit: 8_192 },
    ],
  },
  oneapi: {
    id: "oneapi",
    name: "OneAPI Relay Gateway",
    description: "OneAPI unified LLM relay gateway with custom baseURL & model ID mapping",
    protocol: "openai-compatible",
    defaultBaseURL: "http://127.0.0.1:3000/v1",
    env: ["ONEAPI_API_KEY", "OPENAI_API_KEY"],
    models: [
      { id: "gpt-4.1", name: "GPT-4.1 (via OneAPI)", contextLimit: 1_000_000, outputLimit: 32_768 },
      { id: "deepseek-chat", name: "DeepSeek Chat (via OneAPI)", family: "deepseek", contextLimit: 128_000, outputLimit: 8_192 },
    ],
  },
  deepseek: {
    id: "deepseek",
    name: "DeepSeek",
    description: "DeepSeek official API (OpenAI-compatible)",
    protocol: "openai-compatible",
    defaultBaseURL: "https://api.deepseek.com/v1",
    env: ["DEEPSEEK_API_KEY"],
    models: [
      { id: "deepseek-chat", name: "DeepSeek Chat (V3)", family: "deepseek", contextLimit: 128_000, outputLimit: 8_192 },
      { id: "deepseek-reasoner", name: "DeepSeek Reasoner (R1)", family: "deepseek", contextLimit: 128_000, outputLimit: 32_768 },
    ],
  },
  siliconflow: {
    id: "siliconflow",
    name: "SiliconFlow",
    description: "SiliconFlow hosted open-weight models (DeepSeek, Qwen, GLM)",
    protocol: "openai-compatible",
    defaultBaseURL: "https://api.siliconflow.cn/v1",
    env: ["SILICONFLOW_API_KEY"],
    models: [
      { id: "deepseek-ai/DeepSeek-V3", name: "DeepSeek-V3 (SiliconFlow)", family: "deepseek", contextLimit: 128_000, outputLimit: 8_192 },
      { id: "deepseek-ai/DeepSeek-R1", name: "DeepSeek-R1 (SiliconFlow)", family: "deepseek", contextLimit: 128_000, outputLimit: 16_384 },
      { id: "Qwen/Qwen2.5-72B-Instruct", name: "Qwen2.5-72B-Instruct (SiliconFlow)", contextLimit: 128_000, outputLimit: 8_192 },
    ],
  },
  "volcengine-ark": {
    id: "volcengine-ark",
    name: "Volcano Engine Ark",
    description: "Volcano Engine Ark inference endpoints (Doubao / DeepSeek via Ark)",
    protocol: "openai-compatible",
    defaultBaseURL: "https://ark.cn-beijing.volces.com/api/v3",
    env: ["ARK_API_KEY", "VOLCENGINE_API_KEY"],
    aliases: ["volcano", "ark", "volcengine"],
    models: [
      { id: "doubao-1-5-pro-32k", name: "Doubao 1.5 Pro 32K", contextLimit: 32_768, outputLimit: 8_192 },
      { id: "deepseek-v3", name: "DeepSeek V3 (Ark)", family: "deepseek", contextLimit: 128_000, outputLimit: 16_384 },
      { id: "deepseek-r1", name: "DeepSeek R1 (Ark)", family: "deepseek", contextLimit: 128_000, outputLimit: 16_384 },
    ],
  },
  "zhipu-coding-plan": {
    id: "zhipu-coding-plan",
    name: "Zhipu GLM Coding Plan",
    description: "Zhipu BigModel GLM Coding Plan endpoint (OpenAI-compatible; supports Anthropic override)",
    protocol: "openai-compatible",
    defaultBaseURL: "https://open.bigmodel.cn/api/coding/paas/v4",
    env: ["ZHIPU_API_KEY", "ZAI_API_KEY"],
    aliases: ["zhipu", "glm-coding-plan", "bigmodel-coding-plan"],
    models: [
      { id: "glm-4.7", name: "GLM-4.7 (Coding Plan)", contextLimit: 200_000, outputLimit: 16_384 },
      { id: "glm-4.6", name: "GLM-4.6 (Coding Plan)", contextLimit: 200_000, outputLimit: 16_384 },
      { id: "glm-4.5-air", name: "GLM-4.5-Air (Coding Plan)", contextLimit: 128_000, outputLimit: 16_384 },
    ],
  },
  "bailian-coding-plan": {
    id: "bailian-coding-plan",
    name: "Qwen / Bailian Coding Plan",
    description: "Alibaba Cloud Bailian / DashScope Qwen Coding Plan endpoint",
    protocol: "openai-compatible",
    defaultBaseURL: "https://coding.dashscope.aliyuncs.com/v1",
    env: ["DASHSCOPE_API_KEY", "BAILIAN_API_KEY"],
    aliases: ["bailian", "qwen-coding-plan", "dashscope-coding-plan"],
    models: [
      { id: "qwen3-coder-plus", name: "Qwen3 Coder Plus (Bailian)", contextLimit: 256_000, outputLimit: 16_384 },
      { id: "qwen3-max", name: "Qwen3 Max (Bailian)", contextLimit: 256_000, outputLimit: 16_384 },
      { id: "qwq-plus", name: "QwQ Plus (Bailian)", contextLimit: 128_000, outputLimit: 16_384 },
    ],
  },
}

const TEMPLATE_ALIAS_INDEX: ReadonlyMap<string, ProviderGatewayTemplate> = (() => {
  const index = new Map<string, ProviderGatewayTemplate>()
  for (const template of Object.values(PROVIDER_TEMPLATES)) {
    index.set(template.id.toLowerCase(), template)
    for (const alias of template.aliases ?? []) {
      index.set(alias.toLowerCase(), template)
    }
  }
  return index
})()

export function getProviderTemplate(id: string | undefined): ProviderGatewayTemplate | undefined {
  if (!id) return undefined
  return TEMPLATE_ALIAS_INDEX.get(id.trim().toLowerCase())
}

export function listProviderTemplates(): readonly ProviderGatewayTemplate[] {
  return Object.values(PROVIDER_TEMPLATES)
}

export function normalizeBaseURL(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) throw new Error("baseURL must be a non-empty URL string")
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch (cause) {
    throw new Error(`Invalid baseURL "${raw}": ${cause instanceof Error ? cause.message : String(cause)}`)
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Invalid baseURL protocol "${parsed.protocol}" in "${raw}": expected http: or https:`)
  }
  if (isVendorLockedEndpoint(trimmed)) {
    throw new VendorLockedEndpointError(trimmed)
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/, "")
  return `${parsed.origin}${normalizedPath}${parsed.search}`
}

/**
 * Universal protocol-level Base URL normalization for official providers & transparent gateways:
 * - `google`: appends `/v1beta` unless the pathname already ends with `/v1beta` or `/v1alpha`
 * - `anthropic`: strips trailing `/messages` if present, then appends `/v1` unless pathname already ends with `/v1`
 * - OpenAI-protocol providers (`openai`, `deepseek`, `xai`, `openrouter`, etc.): preserves user path cleanly (trims trailing slashes only)
 */
export function normalizeOfficialProviderBaseURL(
  providerId: string,
  rawBaseURL: string,
  protocol?: GatewayProtocol,
): string {
  const normalized = normalizeBaseURL(rawBaseURL)
  const parsed = new URL(normalized)
  const pathname = parsed.pathname.replace(/\/+$/, "")
  const effectiveProtocol = protocol ?? inferBuiltinProviderProtocol(providerId)

  if (effectiveProtocol === "google") {
    if (/\/v1(?:alpha|beta)$/i.test(pathname)) return normalized
    return `${parsed.origin}${pathname}/v1beta${parsed.search}`
  }

  if (effectiveProtocol === "anthropic") {
    const stripped = pathname.endsWith("/messages") ? pathname.slice(0, -"/messages".length) : pathname
    if (/\/v1$/i.test(stripped)) return `${parsed.origin}${stripped}${parsed.search}`
    return `${parsed.origin}${stripped}/v1${parsed.search}`
  }

  return normalized
}

export function resolveMappedModelID(
  localModelID: string,
  modelMap?: Readonly<Record<string, string>>,
  explicitModelID?: string,
): string {
  if (explicitModelID && explicitModelID.trim().length > 0) return explicitModelID.trim()
  if (modelMap && Object.hasOwn(modelMap, localModelID)) {
    const mapped = modelMap[localModelID]
    if (typeof mapped === "string" && mapped.trim().length > 0) return mapped.trim()
  }
  return localModelID
}

export interface GatewayProviderConfig {
  readonly name?: string
  readonly template?: string
  readonly protocol?: GatewayProtocol
  readonly package?: string
  readonly baseURL?: string
  readonly apiKey?: string
  readonly env?: readonly string[]
  readonly headers?: Readonly<Record<string, string>>
  readonly settings?: Readonly<Record<string, unknown>>
  readonly body?: Readonly<Record<string, unknown>>
  readonly modelMap?: Readonly<Record<string, string>>
}

export interface ResolvedGatewayProvider {
  readonly id: string
  readonly name: string
  readonly template?: string
  readonly protocol: GatewayProtocol
  readonly package: string
  readonly baseURL?: string
  readonly apiKey?: string
  readonly env: readonly string[]
  readonly headers?: Record<string, string>
  readonly settings: Record<string, unknown>
  readonly body?: Record<string, unknown>
  readonly modelMap: Record<string, string>
  readonly templateModels: readonly GatewayTemplateModel[]
}

export function inferProtocolFromPackage(pkg: string | undefined): GatewayProtocol | undefined {
  if (!pkg) return undefined
  if (pkg.includes("anthropic")) return "anthropic"
  if (pkg.includes("google") || pkg.includes("gemini")) return "google"
  if (pkg.includes("responses")) return "openai-responses"
  if (pkg.includes("openai")) return "openai-compatible"
  return undefined
}

export function resolveGatewayProvider(
  providerID: string,
  config: GatewayProviderConfig = {},
  options?: { readonly applyImplicitTemplate?: boolean },
): ResolvedGatewayProvider {
  if (STRIPPED_VENDOR_PROVIDERS.has(providerID.toLowerCase())) {
    throw new VendorLockedEndpointError(`provider:${providerID}`)
  }

  const applyImplicitTemplate = options?.applyImplicitTemplate ?? true
  const template = config.template
    ? getProviderTemplate(config.template)
    : applyImplicitTemplate
      ? getProviderTemplate(providerID)
      : undefined
  const protocol: GatewayProtocol =
    config.protocol ??
    inferProtocolFromPackage(config.package) ??
    template?.protocol ??
    inferBuiltinProviderProtocol(providerID) ??
    "openai-compatible"

  const pkg = config.package ?? PROTOCOL_PACKAGES[protocol]
  const rawBaseURL =
    config.baseURL ??
    (typeof config.settings?.baseURL === "string" ? config.settings.baseURL : undefined) ??
    template?.defaultBaseURL
  const baseURL = rawBaseURL ? normalizeOfficialProviderBaseURL(providerID, rawBaseURL, protocol) : undefined

  const apiKey =
    config.apiKey ?? (typeof config.settings?.apiKey === "string" ? config.settings.apiKey : undefined)

  const headers = mergeHeaders(template?.defaultHeaders, config.headers)
  const settings: Record<string, unknown> = {
    ...(config.settings ?? {}),
    ...(baseURL !== undefined ? { baseURL } : {}),
    ...(apiKey !== undefined ? { apiKey } : {}),
  }
  const body = mergeOverlay(undefined, config.body)
  const env = config.env && config.env.length > 0 ? [...config.env] : [...(template?.env ?? [])]
  const modelMap = { ...(config.modelMap ?? {}) }

  return {
    id: providerID,
    name: config.name ?? template?.name ?? providerID,
    ...(template ? { template: template.id } : {}),
    protocol,
    package: pkg,
    ...(baseURL !== undefined ? { baseURL } : {}),
    ...(apiKey !== undefined ? { apiKey } : {}),
    env,
    ...(headers !== undefined ? { headers } : {}),
    settings,
    ...(body !== undefined ? { body } : {}),
    modelMap,
    templateModels: template?.models ?? [],
  }
}

export function buildGatewayRuntimeModel(input: {
  readonly providerID: string
  readonly localModelID: string
  readonly explicitModelID?: string
  readonly config?: GatewayProviderConfig
  readonly modelHeaders?: Readonly<Record<string, string>>
  readonly modelSettings?: Readonly<Record<string, unknown>>
}): Model.RuntimeInfo {
  const gateway = resolveGatewayProvider(input.providerID, input.config)
  const providerID = Provider.ID.make(gateway.id)
  const localID = Model.ID.make(input.localModelID)
  const remoteModelID = resolveMappedModelID(input.localModelID, gateway.modelMap, input.explicitModelID)
  const baseModel = Model.Info.default(providerID, localID)
  const mergedSettings = mergeOverlay(gateway.settings, input.modelSettings) ?? {}
  if (typeof mergedSettings.baseURL === "string") {
    mergedSettings.baseURL = normalizeOfficialProviderBaseURL(gateway.id, mergedSettings.baseURL, gateway.protocol)
  }
  const mergedHeaders = mergeHeaders(gateway.headers, input.modelHeaders)
  return {
    ...baseModel,
    modelID: Model.ID.make(remoteModelID),
    package: gateway.package,
    settings: mergedSettings as Provider.Settings,
    ...(mergedHeaders !== undefined ? { headers: mergedHeaders } : {}),
    ...(gateway.body !== undefined ? { body: gateway.body } : {}),
  }
}
