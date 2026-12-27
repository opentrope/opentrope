import { describe, expect, test } from "bun:test"
import {
  BUILTIN_PROVIDER_PROTOCOLS,
  OFFICIAL_BUILTIN_PROVIDERS,
  STRIPPED_VENDOR_PROVIDERS,
  VendorLockedEndpointError,
  buildProbeEndpoint,
  canSaveGatewayHeader,
  getOfficialProviderSpec,
  inferBuiltinProviderProtocol,
  isEnvSubstitution,
  isSafeProjectHeaderValue,
  isSecretGatewayHeaderName,
  isVendorLockedEndpoint,
  normalizeBaseURL,
  normalizeOfficialProviderBaseURL,
  previewNormalizedProviderBaseURL,
  resolveProviderProtocol,
} from "../src/opentrope-contract.js"

describe("OpenTrope shared official provider URL normalization (@opencode/schema)", () => {
  test("exports builtin protocol table and featured official providers without vendor hardcoding", () => {
    expect(OFFICIAL_BUILTIN_PROVIDERS.map((entry) => entry.id)).toEqual([
      "google",
      "openai",
      "anthropic",
      "deepseek",
      "xai",
      "openrouter",
    ])
    expect(getOfficialProviderSpec("Google")?.protocol).toBe("google")
    expect(getOfficialProviderSpec("openai")?.protocol).toBe("openai-responses")
    expect(resolveProviderProtocol("openai")).toBe("openai-responses")
    expect(resolveProviderProtocol("gemini")).toBe("google")
    expect(resolveProviderProtocol("groq")).toBe("openai-compatible")

    for (const id of [
      "groq",
      "mistral",
      "siliconflow",
      "moonshot",
      "togetherai",
      "fireworks",
      "deepseek",
      "xai",
      "openrouter",
      "openai",
    ]) {
      expect(BUILTIN_PROVIDER_PROTOCOLS[id]).toBe("openai-compatible")
      expect(inferBuiltinProviderProtocol(id)).toBe("openai-compatible")
    }
    expect(inferBuiltinProviderProtocol("google")).toBe("google")
    expect(inferBuiltinProviderProtocol("anthropic")).toBe("anthropic")
    expect(inferBuiltinProviderProtocol("my-custom-relay")).toBeUndefined()
  })

  test("normalizes Google URLs across /v1, /v1beta, /v1alpha, and arbitrary proxy roots", () => {
    expect(normalizeOfficialProviderBaseURL("google", "https://proxy.example.com/gemini")).toBe(
      "https://proxy.example.com/gemini/v1beta",
    )
    expect(normalizeOfficialProviderBaseURL("google", "https://proxy.example.com/gemini///")).toBe(
      "https://proxy.example.com/gemini/v1beta",
    )
    expect(normalizeOfficialProviderBaseURL("google", "https://proxy.example.com/gemini/v1beta")).toBe(
      "https://proxy.example.com/gemini/v1beta",
    )
    expect(normalizeOfficialProviderBaseURL("google", "https://proxy.example.com/gemini/v1beta/")).toBe(
      "https://proxy.example.com/gemini/v1beta",
    )
    expect(normalizeOfficialProviderBaseURL("google", "https://proxy.example.com/gemini/v1alpha")).toBe(
      "https://proxy.example.com/gemini/v1alpha",
    )
    expect(normalizeOfficialProviderBaseURL("google", "https://generativelanguage.googleapis.com/v1")).toBe(
      "https://generativelanguage.googleapis.com/v1",
    )
    expect(normalizeOfficialProviderBaseURL("google", "https://proxy.example.com/gemini/v1/")).toBe(
      "https://proxy.example.com/gemini/v1",
    )
    expect(normalizeOfficialProviderBaseURL("google", "https://proxy.example.com/v1/tenant/gw/studio")).toBe(
      "https://proxy.example.com/v1/tenant/gw/studio/v1beta",
    )
    expect(normalizeOfficialProviderBaseURL("google", "https://proxy.example.com/gemini?region=tokyo")).toBe(
      "https://proxy.example.com/gemini/v1beta?region=tokyo",
    )

    const previewV1 = previewNormalizedProviderBaseURL("google", "https://proxy.example.org/gemini/v1")
    expect(previewV1.ok).toBe(true)
    if (previewV1.ok) {
      expect(previewV1.effectiveBaseURL).toBe("https://proxy.example.org/gemini/v1")
      expect(previewV1.probeEndpoint).toBe("https://proxy.example.org/gemini/v1/models")
      expect(previewV1.sampleRequestUrl).toBe(
        "https://proxy.example.org/gemini/v1/models/{model}:streamGenerateContent",
      )
      expect(previewV1.suffixAppended).toBe(false)
    }

    const previewRoot = previewNormalizedProviderBaseURL("google", "https://proxy.example.org/custom-root/")
    expect(previewRoot.ok).toBe(true)
    if (previewRoot.ok) {
      expect(previewRoot.effectiveBaseURL).toBe("https://proxy.example.org/custom-root/v1beta")
      expect(previewRoot.probeEndpoint).toBe("https://proxy.example.org/custom-root/v1beta/models")
      expect(previewRoot.suffixAppended).toBe(true)
    }
  })

  test("normalizes Anthropic URLs by stripping trailing /messages and ensuring /v1", () => {
    expect(normalizeOfficialProviderBaseURL("anthropic", "https://proxy.example.com/claude")).toBe(
      "https://proxy.example.com/claude/v1",
    )
    expect(normalizeOfficialProviderBaseURL("anthropic", "https://proxy.example.com/claude/v1/")).toBe(
      "https://proxy.example.com/claude/v1",
    )
    expect(normalizeOfficialProviderBaseURL("anthropic", "https://proxy.example.com/claude/v1/messages")).toBe(
      "https://proxy.example.com/claude/v1",
    )
    expect(normalizeOfficialProviderBaseURL("anthropic", "https://proxy.example.com/claude/messages")).toBe(
      "https://proxy.example.com/claude/v1",
    )
    expect(normalizeOfficialProviderBaseURL("anthropic", "https://proxy.example.com/v1/tenant/gw/claude")).toBe(
      "https://proxy.example.com/v1/tenant/gw/claude/v1",
    )

    const previewMessages = previewNormalizedProviderBaseURL("anthropic", "https://relay.example.net/claude/v1/messages")
    expect(previewMessages.ok).toBe(true)
    if (previewMessages.ok) {
      expect(previewMessages.effectiveBaseURL).toBe("https://relay.example.net/claude/v1")
      expect(previewMessages.probeEndpoint).toBe("https://relay.example.net/claude/v1/models")
      expect(previewMessages.sampleRequestUrl).toBe("https://relay.example.net/claude/v1/messages")
      expect(previewMessages.suffixAppended).toBe(false)
    }

    const previewNoVersion = previewNormalizedProviderBaseURL("anthropic", "https://relay.example.net/claude/messages")
    expect(previewNoVersion.ok).toBe(true)
    if (previewNoVersion.ok) {
      expect(previewNoVersion.effectiveBaseURL).toBe("https://relay.example.net/claude/v1")
      expect(previewNoVersion.suffixAppended).toBe(true)
    }
  })

  test("preserves OpenAI-family URLs verbatim and builds matching probe endpoints", () => {
    for (const provider of ["openai", "deepseek", "xai", "openrouter", "groq", "mistral", "siliconflow", "moonshot"]) {
      const normalized = normalizeOfficialProviderBaseURL(provider, `https://gw.example.com/edge/${provider}///`)
      expect(normalized).toBe(`https://gw.example.com/edge/${provider}`)

      const preview = previewNormalizedProviderBaseURL(provider, `https://gw.example.com/edge/${provider}///`)
      expect(preview.ok).toBe(true)
      if (preview.ok) {
        expect(preview.effectiveBaseURL).toBe(`https://gw.example.com/edge/${provider}`)
        expect(preview.probeEndpoint).toBe(`https://gw.example.com/edge/${provider}/models`)
        expect(preview.suffixAppended).toBe(false)
      }
    }

    expect(buildProbeEndpoint("https://relay.example.com", "openai-compatible")).toBe(
      "https://relay.example.com/v1/models",
    )
    expect(buildProbeEndpoint("https://proxy.example.com/v1/responses", "openai-responses", "openai")).toBe(
      "https://proxy.example.com/v1/models",
    )
  })

  test("rejects vendor-locked OpenCode endpoints and invalid URLs while permitting OpenCode Go", () => {
    expect(STRIPPED_VENDOR_PROVIDERS.has("opencode")).toBe(true)
    expect(STRIPPED_VENDOR_PROVIDERS.has("opencode-zen")).toBe(true)
    expect(STRIPPED_VENDOR_PROVIDERS.has("opencode-go")).toBe(false)

    expect(isVendorLockedEndpoint("https://console.opencode.ai/api")).toBe(true)
    expect(isVendorLockedEndpoint("https://opencode.ai/zen/v1")).toBe(true)
    expect(isVendorLockedEndpoint("https://opencode.ai/console")).toBe(true)
    expect(isVendorLockedEndpoint("https://opencode.ai/inference/openai/v1")).toBe(true)
    expect(isVendorLockedEndpoint("https://opencode.ai/inference/go/openai/v1")).toBe(false)

    expect(() => normalizeBaseURL("https://console.opencode.ai/v1")).toThrow(VendorLockedEndpointError)
    expect(() => normalizeBaseURL("ftp://proxy.example.com/v1")).toThrow(/protocol/i)
    expect(() => normalizeBaseURL("")).toThrow(/non-empty/i)

    expect(previewNormalizedProviderBaseURL("openai", "https://console.opencode.ai/v1").ok).toBe(false)
    expect(previewNormalizedProviderBaseURL("openai", "ftp://proxy.example.com/v1").ok).toBe(false)
    expect(previewNormalizedProviderBaseURL("openai", "").ok).toBe(false)
    expect(previewNormalizedProviderBaseURL("openai", "https://opencode.ai/inference/go/openai/v1").ok).toBe(true)
  })

  test("validates secret gateway headers and env substitution rules consistently", () => {
    for (const secretName of [
      "Authorization",
      "Proxy-Authorization",
      "x-api-key",
      "api-key",
      "x-goog-api-key",
      "cf-aig-authorization",
      "x-gateway-token",
      "x-auth-token",
    ]) {
      expect(isSecretGatewayHeaderName(secretName)).toBe(true)
      expect(isSafeProjectHeaderValue(secretName, "Bearer sk-raw-secret")).toBe(false)
      expect(isSafeProjectHeaderValue(secretName, "Bearer {env:MY_GATEWAY_TOKEN}")).toBe(true)
      expect(isSafeProjectHeaderValue(secretName, "{env:MY_GATEWAY_TOKEN}")).toBe(true)
      expect(canSaveGatewayHeader(secretName, "Bearer sk-raw-secret", "project", false)).toBe(false)
      expect(canSaveGatewayHeader(secretName, "Bearer sk-raw-secret", "project", true)).toBe(false)
      expect(canSaveGatewayHeader(secretName, "Bearer sk-raw-secret", "global", true)).toBe(true)
    }

    expect(isSecretGatewayHeaderName("x-custom-region")).toBe(false)
    expect(isSafeProjectHeaderValue("x-custom-region", "tokyo")).toBe(true)
    expect(isEnvSubstitution("{env:TOKEN_1}")).toBe(true)
    expect(isEnvSubstitution("Bearer {env:TOKEN_1}", { allowEmbedded: true })).toBe(true)
    expect(isEnvSubstitution("Bearer sk-raw-{env:TOKEN_1}", { allowEmbedded: true })).toBe(false)
  })
})
