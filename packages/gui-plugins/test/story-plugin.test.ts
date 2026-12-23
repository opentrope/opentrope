import { describe, expect, test } from "bun:test"
import storyDefinition from "../src/story/index"
import { resolveStoryLocale, STORY_MESSAGES_EN, STORY_MESSAGES_ZH, translateStory } from "../src/story/i18n"
import {
  canSaveGatewayHeader,
  isSafeProjectHeaderValue,
  OFFICIAL_BUILTIN_PROVIDERS,
  previewNormalizedProviderBaseURL,
} from "../src/story/provider-url"

describe("story Desktop /hub universal provider URL normalization preview", () => {
  test("appends /v1beta idempotently for google across arbitrary proxy roots (zero vendor hardcoding)", () => {
    const root = previewNormalizedProviderBaseURL("google", "https://proxy.example.org/my-gemini/")

    expect(root.ok).toBe(true)

    if (root.ok) {
      expect(root.effectiveBaseURL).toBe("https://proxy.example.org/my-gemini/v1beta")
      expect(root.probeEndpoint).toBe("https://proxy.example.org/my-gemini/v1beta/models")
      expect(root.suffixAppended).toBe(true)
    }

    const alreadyVersioned = previewNormalizedProviderBaseURL("google", "https://proxy.example.org/my-gemini/v1beta/")

    expect(alreadyVersioned.ok).toBe(true)

    if (alreadyVersioned.ok) {
      expect(alreadyVersioned.effectiveBaseURL).toBe("https://proxy.example.org/my-gemini/v1beta")
      expect(alreadyVersioned.suffixAppended).toBe(false)
    }

    const alphaVersioned = previewNormalizedProviderBaseURL("google", "https://proxy.example.org/g/v1alpha")

    expect(alphaVersioned.ok).toBe(true)

    if (alphaVersioned.ok) {
      expect(alphaVersioned.effectiveBaseURL).toBe("https://proxy.example.org/g/v1alpha")
      expect(alphaVersioned.suffixAppended).toBe(false)
    }
  })

  test("appends /v1 idempotently for anthropic across arbitrary proxy roots", () => {
    const root = previewNormalizedProviderBaseURL("anthropic", "https://relay.custom.net/claude")

    expect(root.ok).toBe(true)

    if (root.ok) {
      expect(root.effectiveBaseURL).toBe("https://relay.custom.net/claude/v1")
      expect(root.probeEndpoint).toBe("https://relay.custom.net/claude/v1/models")
      expect(root.suffixAppended).toBe(true)
    }

    const alreadyV1 = previewNormalizedProviderBaseURL("anthropic", "https://relay.custom.net/claude/v1/")

    expect(alreadyV1.ok).toBe(true)

    if (alreadyV1.ok) {
      expect(alreadyV1.effectiveBaseURL).toBe("https://relay.custom.net/claude/v1")
      expect(alreadyV1.suffixAppended).toBe(false)
    }
  })

  test("preserves openai, deepseek, xai, and openrouter baseURLs verbatim (trimming trailing slashes only)", () => {
    for (const provider of ["openai", "deepseek", "xai", "openrouter"]) {
      const result = previewNormalizedProviderBaseURL(provider, `https://gw.example.com/edge/${provider}///`)

      expect(result.ok).toBe(true)

      if (result.ok) {
        expect(result.effectiveBaseURL).toBe(`https://gw.example.com/edge/${provider}`)
        expect(result.suffixAppended).toBe(false)
      }
    }
  })

  test("rejects invalid protocols and vendor-locked endpoints", () => {
    expect(previewNormalizedProviderBaseURL("openai", "ftp://example.com/v1").ok).toBe(false)
    expect(previewNormalizedProviderBaseURL("openai", "https://console.opencode.ai/v1").ok).toBe(false)
    expect(previewNormalizedProviderBaseURL("openai", "https://opencode.ai/zen/v1").ok).toBe(false)
    expect(OFFICIAL_BUILTIN_PROVIDERS.map((entry) => entry.id)).toEqual([
      "google",
      "openai",
      "anthropic",
      "deepseek",
      "xai",
      "openrouter",
    ])
  })

  test("validates gateway header secret rules for project vs global scope", () => {
    expect(isSafeProjectHeaderValue("x-gateway-token", "Bearer {env:MY_GATEWAY_TOKEN}")).toBe(true)
    expect(isSafeProjectHeaderValue("cf-aig-authorization", "Bearer {env:AIG_TOKEN}")).toBe(true)
    expect(isSafeProjectHeaderValue("x-gateway-token", "Bearer sk-raw-secret-123")).toBe(false)
    expect(canSaveGatewayHeader("x-gateway-token", "Bearer sk-raw-secret-123", "project", false)).toBe(false)
    expect(canSaveGatewayHeader("x-gateway-token", "Bearer sk-raw-secret-123", "global", true)).toBe(true)
  })
})

describe("story EN/ZH i18n parity & plugin definition", () => {
  test("every English key has a non-empty Simplified Chinese translation with identical placeholders", () => {
    const enEntries = Object.entries(STORY_MESSAGES_EN)
    const zhMap = new Map(Object.entries(STORY_MESSAGES_ZH))

    expect([...zhMap.keys()].sort()).toEqual(enEntries.map(([key]) => key).sort())

    const placeholderRe = /\{\{\s*([^}]+?)\s*\}\}/g

    for (const [key, enVal] of enEntries) {
      const zhVal = zhMap.get(key)

      expect(zhVal).toBeDefined()
      expect(enVal.trim().length).toBeGreaterThan(0)
      expect((zhVal ?? "").trim().length).toBeGreaterThan(0)

      const enPlaceholders = [...enVal.matchAll(placeholderRe)].map((match) => match[1]).sort()
      const zhPlaceholders = [...(zhVal ?? "").matchAll(placeholderRe)].map((match) => match[1]).sort()

      expect(zhPlaceholders).toEqual(enPlaceholders)
    }
  })

  test("resolves locales and interpolates parameters cleanly", () => {
    expect(resolveStoryLocale(undefined)).toBe("en")
    expect(resolveStoryLocale("en-US")).toBe("en")
    expect(resolveStoryLocale("zh-CN")).toBe("zh")
    expect(translateStory("en", "mode.switched", { mode: "Tavern" })).toBe("Switched mode to Tavern")
    expect(translateStory("zh", "mode.switched", { mode: "酒馆" })).toBe("已切换至 酒馆 模式")
  })

  test("declares EN and lazy ZH i18n catalogs on StoryPlugin definition", () => {
    expect(storyDefinition.i18n).toBeDefined()
    expect(storyDefinition.i18n?.en).toEqual(STORY_MESSAGES_EN)
    expect(storyDefinition.i18n?.zh).toBeDefined()
  })
})
