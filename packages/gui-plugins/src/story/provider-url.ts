import type { ConfigWriteScope, GatewayProtocolDto } from "@opencode/client/opentrope"

export interface OfficialBuiltinProviderSpec {
  readonly id: string
  readonly label: string
  readonly protocol: GatewayProtocolDto
  readonly officialBaseURL: string
  readonly samplePath: string
}

/**
 * Official built-in providers whose native adapter and catalog are preserved when overriding
 * `baseURL` and gateway `headers`. Path normalization follows protocol standards only (never
 * vendor-specific domain hardcoding).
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

const OFFICIAL_PROVIDER_INDEX = new Map<string, OfficialBuiltinProviderSpec>(
  OFFICIAL_BUILTIN_PROVIDERS.map((entry) => [entry.id, entry]),
)

const VENDOR_LOCKED_HOST_PATTERNS: readonly RegExp[] = [
  /^https?:\/\/console\.opencode\.ai(?:\/|$)/i,
  /^https?:\/\/opencode\.ai\/(?:console|zen)(?:\/|$)/i,
  /^https?:\/\/opencode\.ai\/inference(?:\/(?!go(?:\/|$))|$)/i,
]

const GOOGLE_VERSION_SUFFIX_RE = /\/v\d+(?:alpha|beta)?$/i

const ANTHROPIC_VERSION_SUFFIX_RE = /\/v\d+$/i

const VERSIONED_PATH_SUFFIX_RE = /\/v\d+(?:alpha|beta)?$|\/api\/(?:coding\/)?paas\/v\d+$/i

const SECRET_HEADER_NAME_RE =
  /^(authorization|proxy-authorization|x-api-key|api-key|x-goog-api-key|cf-aig-authorization|x-gateway-token|x-auth-token)$/i

const EMBEDDED_ENV_TOKEN_RE = /\{env:[A-Za-z0-9_]+\}/g

const PROTOCOL_SAMPLE_PATHS: Readonly<Record<GatewayProtocolDto, string>> = {
  google: "/models/{model}:streamGenerateContent",
  anthropic: "/messages",
  "openai-responses": "/responses",
  "openai-compatible": "/chat/completions",
}

export type NormalizedProviderUrlPreview =
  | {
      readonly ok: true
      readonly protocol: GatewayProtocolDto
      readonly effectiveBaseURL: string
      readonly probeEndpoint: string
      readonly sampleRequestUrl: string
      readonly suffixAppended: boolean
    }
  | {
      readonly ok: false
      readonly error: string
    }

export function getOfficialProviderSpec(providerId: string): OfficialBuiltinProviderSpec | undefined {
  return OFFICIAL_PROVIDER_INDEX.get(providerId.trim().toLowerCase())
}

export function resolveProviderProtocol(providerId: string, explicit?: GatewayProtocolDto): GatewayProtocolDto {
  if (explicit) return explicit

  const official = getOfficialProviderSpec(providerId)

  if (official) return official.protocol

  const normalized = providerId.trim().toLowerCase()

  if (normalized === "google" || normalized === "gemini") return "google"

  if (normalized === "anthropic") return "anthropic"

  if (normalized === "openai") return "openai-responses"

  return "openai-compatible"
}

/**
 * Pure protocol-standard URL normalization preview for Desktop `/hub`:
 * - `google` appends `/v1beta` idempotently when no `/v<N>(alpha|beta)?` suffix is present.
 * - `anthropic` appends `/v1` idempotently when no `/v<N>` suffix is present.
 * - All other providers (`openai`, `deepseek`, `xai`, `openrouter`, custom OpenAI-compatible)
 *   are preserved verbatim (only trimming trailing slashes).
 * Zero vendor or gateway domain hardcoding.
 */
export function previewNormalizedProviderBaseURL(
  providerId: string,
  rawBaseURL: string,
  explicitProtocol?: GatewayProtocolDto,
): NormalizedProviderUrlPreview {
  const trimmed = rawBaseURL.trim()

  if (!trimmed) return { ok: false, error: "Base URL must not be empty." }

  const parsed = URL.parse(trimmed)

  if (!parsed) return { ok: false, error: `Invalid URL: ${trimmed}` }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: `Unsupported protocol "${parsed.protocol}": expected http: or https:` }
  }

  if (VENDOR_LOCKED_HOST_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return { ok: false, error: "Blocked vendor-locked endpoint in OpenTrope." }
  }

  const protocol = resolveProviderProtocol(providerId, explicitProtocol)
  const cleanPath = parsed.pathname.replace(/\/+$/, "")
  const baseNoQuery = `${parsed.origin}${cleanPath}`
  const suffix = parsed.search

  let normalizedPath = cleanPath
  let suffixAppended = false

  if (protocol === "google") {
    if (!GOOGLE_VERSION_SUFFIX_RE.test(cleanPath)) {
      normalizedPath = `${cleanPath}/v1beta`
      suffixAppended = true
    }
  } else if (protocol === "anthropic") {
    if (!ANTHROPIC_VERSION_SUFFIX_RE.test(cleanPath)) {
      normalizedPath = `${cleanPath}/v1`
      suffixAppended = true
    }
  }

  const effectiveBaseURL = `${parsed.origin}${normalizedPath}${suffix}`
  const effectiveWithoutQuery = `${parsed.origin}${normalizedPath}`

  const probeEndpoint =
    protocol === "google" || protocol === "anthropic" || VERSIONED_PATH_SUFFIX_RE.test(normalizedPath)
      ? `${effectiveWithoutQuery}/models`
      : `${baseNoQuery}/models`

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

export function isSecretGatewayHeaderName(name: string): boolean {
  return SECRET_HEADER_NAME_RE.test(name.trim())
}

/**
 * Checks whether a gateway header value is safe to persist into project JSON.
 * Allows `{env:VAR}` and prefixed templates like `Bearer {env:MY_TOKEN}` while rejecting raw secrets.
 */
export function isSafeProjectHeaderValue(name: string, value: string): boolean {
  if (!isSecretGatewayHeaderName(name)) return true

  const trimmed = value.trim()

  if (!trimmed) return true

  const hasEnvToken = EMBEDDED_ENV_TOKEN_RE.test(trimmed)
  EMBEDDED_ENV_TOKEN_RE.lastIndex = 0

  if (!hasEnvToken) return false

  const remainder = trimmed.replace(EMBEDDED_ENV_TOKEN_RE, "").trim()

  return remainder === "" || /^(bearer|basic|token|apikey)$/i.test(remainder)
}

export function canSaveGatewayHeader(
  name: string,
  value: string,
  scope: ConfigWriteScope,
  storeAsSecret: boolean,
): boolean {
  if (scope === "global" && storeAsSecret) return true

  return isSafeProjectHeaderValue(name, value)
}
