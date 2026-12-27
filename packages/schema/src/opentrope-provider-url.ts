export * as OpenTropeProviderUrl from "./opentrope-provider-url.js"

import type { GatewayProtocol } from "./config/opentrope.js"

export type ProviderUrlWriteScope = "global" | "project"

export interface OfficialBuiltinProviderSpec {
  readonly id: string
  readonly label: string
  readonly protocol: GatewayProtocol
  readonly officialBaseURL: string
  readonly samplePath: string
}

/**
 * Upstream OpenCode vendor-locked provider IDs stripped from OpenTrope.
 * Users bring their own API keys, self-hosted relays, or Coding Plans.
 */
export const STRIPPED_VENDOR_PROVIDERS: ReadonlySet<string> = new Set([
  "opencode",
  "opencode-zen",
])

export const VENDOR_LOCKED_HOST_PATTERNS: readonly RegExp[] = [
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
    super(
      `Blocked vendor-locked OpenCode endpoint in OpenTrope: ${url}. Configure an open provider or custom baseURL instead.`,
    )
    this.name = "VendorLockedEndpointError"
    this.url = url
  }
}

/**
 * Protocol inference table for built-in official providers whose native adapter and model catalog
 * are preserved when overriding `baseURL` or gateway headers.
 */
export const BUILTIN_PROVIDER_PROTOCOLS: Readonly<Record<string, GatewayProtocol>> = {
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

/**
 * Primary official built-in providers surfaced first in UI override pickers.
 * Path normalization follows universal protocol rules only (never vendor hostname hardcoding).
 */
export const OFFICIAL_BUILTIN_PROVIDERS: readonly OfficialBuiltinProviderSpec[] = [
  {
    id: "google",
    label: "Google Gemini",
    protocol: "google",
    officialBaseURL: "https://generativelanguage.googleapis.com/v1beta",
    samplePath: "/models/{model}:streamGenerateContent",
  },
  {
    id: "openai",
    label: "OpenAI",
    protocol: "openai-responses",
    officialBaseURL: "https://api.openai.com/v1",
    samplePath: "/responses",
  },
  {
    id: "anthropic",
    label: "Anthropic Claude",
    protocol: "anthropic",
    officialBaseURL: "https://api.anthropic.com/v1",
    samplePath: "/messages",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    protocol: "openai-compatible",
    officialBaseURL: "https://api.deepseek.com/v1",
    samplePath: "/chat/completions",
  },
  {
    id: "xai",
    label: "xAI (Grok)",
    protocol: "openai-compatible",
    officialBaseURL: "https://api.x.ai/v1",
    samplePath: "/chat/completions",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    protocol: "openai-compatible",
    officialBaseURL: "https://openrouter.ai/api/v1",
    samplePath: "/chat/completions",
  },
]

export const PROTOCOL_SAMPLE_PATHS: Readonly<Record<GatewayProtocol, string>> = {
  google: "/models/{model}:streamGenerateContent",
  anthropic: "/messages",
  "openai-responses": "/responses",
  "openai-compatible": "/chat/completions",
}

export const SECRET_GATEWAY_HEADER_RE =
  /^(authorization|proxy-authorization|x-api-key|api-key|x-goog-api-key|cf-aig-authorization|x-gateway-token|x-auth-token)$/i

const GOOGLE_VERSION_SUFFIX_RE = /\/v\d+(?:alpha|beta)?$/i
const ANTHROPIC_VERSION_SUFFIX_RE = /\/v\d+$/i
const ANTHROPIC_MESSAGES_SUFFIX_RE = /\/messages$/i
const ENV_SUBSTITUTION_RE = /^\{env:[A-Za-z0-9_]+\}$/
const EMBEDDED_ENV_RE = /\{env:([A-Za-z0-9_]+)\}/g
const SAFE_HEADER_ENV_REMAINDER_RE = /^(?:bearer|basic|token|apikey|api-key)?[:\s-]*$/i

export type NormalizedProviderUrlPreview =
  | {
      readonly ok: true
      readonly protocol: GatewayProtocol
      readonly effectiveBaseURL: string
      readonly probeEndpoint: string
      readonly sampleRequestUrl: string
      readonly suffixAppended: boolean
    }
  | {
      readonly ok: false
      readonly error: string
    }

export function inferBuiltinProviderProtocol(providerId: string | undefined): GatewayProtocol | undefined {
  if (!providerId) return undefined
  return BUILTIN_PROVIDER_PROTOCOLS[providerId.trim().toLowerCase()]
}

export function getOfficialProviderSpec(providerId: string): OfficialBuiltinProviderSpec | undefined {
  const normalizedId = providerId.trim().toLowerCase()
  return OFFICIAL_BUILTIN_PROVIDERS.find((entry) => entry.id === normalizedId)
}

export function resolveProviderProtocol(providerId: string, explicit?: GatewayProtocol): GatewayProtocol {
  if (explicit) return explicit
  const official = getOfficialProviderSpec(providerId)
  if (official) return official.protocol
  const normalized = providerId.trim().toLowerCase()
  if (normalized === "gemini") return "google"
  return inferBuiltinProviderProtocol(normalized) ?? "openai-compatible"
}

export function normalizeBaseURL(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) throw new Error("baseURL must be a non-empty URL string")
  const parsed = URL.parse(trimmed)
  if (!parsed) throw new Error(`Invalid baseURL "${raw}": unable to parse URL`)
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
 * Universal protocol-level Base URL normalization for official providers and transparent gateways:
 * - `google`: preserves explicit version suffixes (`/v1`, `/v1beta`, `/v1alpha`) and appends `/v1beta` otherwise.
 * - `anthropic`: strips trailing `/messages` if present, then preserves explicit `/v<N>` suffixes and appends `/v1` otherwise.
 * - OpenAI-protocol providers (`openai`, `deepseek`, `xai`, `openrouter`, `groq`, `mistral`, etc.):
 *   preserves user path cleanly (trims trailing slashes only).
 * Zero vendor or gateway hostname hardcoding.
 */
export function normalizeOfficialProviderBaseURL(
  providerId: string,
  rawBaseURL: string,
  protocol?: GatewayProtocol,
): string {
  const normalized = normalizeBaseURL(rawBaseURL)
  const parsed = URL.parse(normalized)
  if (!parsed) return normalized
  const pathname = parsed.pathname.replace(/\/+$/, "")
  const effectiveProtocol = protocol ?? inferBuiltinProviderProtocol(providerId)

  if (effectiveProtocol === "google") {
    if (GOOGLE_VERSION_SUFFIX_RE.test(pathname)) return normalized
    return `${parsed.origin}${pathname}/v1beta${parsed.search}`
  }

  if (effectiveProtocol === "anthropic") {
    const stripped = pathname.replace(ANTHROPIC_MESSAGES_SUFFIX_RE, "")
    if (ANTHROPIC_VERSION_SUFFIX_RE.test(stripped)) return `${parsed.origin}${stripped}${parsed.search}`
    return `${parsed.origin}${stripped}/v1${parsed.search}`
  }

  return normalized
}

export function buildProbeEndpoint(baseURL: string, protocol: GatewayProtocol, providerId?: string): string {
  const normalized = normalizeOfficialProviderBaseURL(providerId ?? "", baseURL, protocol)
  const parsed = URL.parse(normalized)
  if (!parsed) return `${normalized.replace(/\/+$/, "")}/models`
  const pathname = parsed.pathname.replace(/\/+$/, "")
  if (protocol === "google" || protocol === "anthropic") {
    return `${parsed.origin}${pathname}/models${parsed.search}`
  }
  const stripped =
    protocol === "openai-responses" && pathname.endsWith("/responses")
      ? pathname.slice(0, -"/responses".length)
      : pathname
  const isOfficialBuiltin = inferBuiltinProviderProtocol(providerId) !== undefined
  if (!stripped && !isOfficialBuiltin) {
    return `${parsed.origin}/v1/models${parsed.search}`
  }
  return `${parsed.origin}${stripped}/models${parsed.search}`
}

/**
 * Non-throwing preview helper for UI surfaces (Desktop `/hub` and TUI) showing the exact normalized
 * `effectiveBaseURL`, `/models` `probeEndpoint`, and sample inference endpoint.
 */
export function previewNormalizedProviderBaseURL(
  providerId: string,
  rawBaseURL: string,
  explicitProtocol?: GatewayProtocol,
): NormalizedProviderUrlPreview {
  const trimmed = rawBaseURL.trim()
  if (!trimmed) return { ok: false, error: "Base URL must not be empty." }
  const parsed = URL.parse(trimmed)
  if (!parsed) return { ok: false, error: `Invalid URL: ${trimmed}` }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: `Unsupported protocol "${parsed.protocol}": expected http: or https:` }
  }
  if (isVendorLockedEndpoint(trimmed)) {
    return { ok: false, error: "Blocked vendor-locked endpoint in OpenTrope." }
  }

  const protocol = resolveProviderProtocol(providerId, explicitProtocol)
  const cleanPath = parsed.pathname.replace(/\/+$/, "")
  const effectiveBaseURL = normalizeOfficialProviderBaseURL(providerId, trimmed, protocol)
  const effectiveParsed = URL.parse(effectiveBaseURL)
  const effectiveWithoutQuery = effectiveParsed
    ? `${effectiveParsed.origin}${effectiveParsed.pathname.replace(/\/+$/, "")}`
    : effectiveBaseURL
  const probeEndpoint = buildProbeEndpoint(trimmed, protocol, providerId)

  const suffixAppended =
    protocol === "google"
      ? !GOOGLE_VERSION_SUFFIX_RE.test(cleanPath)
      : protocol === "anthropic"
        ? !ANTHROPIC_VERSION_SUFFIX_RE.test(cleanPath.replace(ANTHROPIC_MESSAGES_SUFFIX_RE, ""))
        : false

  const official = getOfficialProviderSpec(providerId)
  const samplePath = official?.samplePath ?? PROTOCOL_SAMPLE_PATHS[protocol]

  return {
    ok: true,
    protocol,
    effectiveBaseURL,
    probeEndpoint,
    sampleRequestUrl: `${effectiveWithoutQuery}${samplePath}`,
    suffixAppended,
  }
}

export function isEnvSubstitution(value: string, options?: { readonly allowEmbedded?: boolean }): boolean {
  const trimmed = value.trim()
  if (!trimmed) return false
  if (ENV_SUBSTITUTION_RE.test(trimmed)) return true
  if (!options?.allowEmbedded) return false
  EMBEDDED_ENV_RE.lastIndex = 0
  const matches = trimmed.match(EMBEDDED_ENV_RE)
  if (!matches || matches.length === 0) return false
  const withoutEnv = trimmed.replace(EMBEDDED_ENV_RE, "").trim()
  return withoutEnv === "" || SAFE_HEADER_ENV_REMAINDER_RE.test(withoutEnv)
}

export function isSecretGatewayHeaderName(name: string): boolean {
  return SECRET_GATEWAY_HEADER_RE.test(name.trim())
}

/**
 * Checks whether a gateway header value is safe to persist into JSON config files.
 * Allows `{env:VAR}` and prefixed templates like `Bearer {env:MY_TOKEN}` while rejecting raw secrets.
 */
export function isSafeProjectHeaderValue(name: string, value: string): boolean {
  if (!isSecretGatewayHeaderName(name)) return true
  const trimmed = value.trim()
  if (!trimmed) return true
  return isEnvSubstitution(trimmed, { allowEmbedded: true })
}

export function canSaveGatewayHeader(
  name: string,
  value: string,
  scope: ProviderUrlWriteScope,
  storeAsSecret: boolean,
): boolean {
  if (scope === "global" && storeAsSecret) return true
  return isSafeProjectHeaderValue(name, value)
}
