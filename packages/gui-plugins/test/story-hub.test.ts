import { describe, expect, test } from "bun:test"
import type { ConfiguredProviderEntryDto, ConfiguredProviderModelDto } from "@opencode/client/opentrope"
import type { IntegrationInfo, ModelInfo, ProviderInfo } from "@opencode/client/promise"
import { Schema } from "effect"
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
  isExperimentalSubscriptionOAuth,
  matchPresetBindingRule,
  MAX_PROBED_MODELS,
  validateGatewayKeyInput,
} from "../src/story/hub-state"
import { STORY_MESSAGES_EN, STORY_MESSAGES_ZH } from "../src/story/i18n"

function makeIntegration(input: {
  readonly id: string
  readonly name: string
  readonly connected?: boolean
  readonly source?: string
}): IntegrationInfo {
  return {
    id: input.id,
    name: input.name,
    metadata: input.source ? { source: input.source } : undefined,
    methods: [{ type: "key", label: "API Key" }],
    connections: input.connected ? [{ type: "credential", id: `cred_${input.id}`, label: "Default", method: "key" }] : [],
  }
}

function makeModel(input: {
  readonly id: string
  readonly name: string
  readonly providerID: string
  readonly status?: "alpha" | "beta" | "deprecated" | "active"
}): ModelInfo {
  return {
    id: input.id,
    modelID: input.id,
    providerID: input.providerID,
    name: input.name,
    status: input.status ?? "active",
    capabilities: {
      tools: true,
      temperature: true,
      input: ["text"],
      output: ["text"],
    },
    cost: [],
    limit: { context: 128_000, output: 8_192 },
    time: { released: 0 },
    variants: [],
    enabled: true,
  }
}

function makeProvider(id: string, name: string): ProviderInfo {
  return {
    id,
    name,
    activation: "enabled",
    package: "@ai-sdk/openai-compatible",
  }
}

describe("Desktop /hub slot clear payloads", () => {
  test("sends explicit empty string '' (never undefined) so cleared slots survive JSON serialization", () => {
    const bulk = buildSlotUpdatePayload({
      dir: "/workspace/book",
      scope: "global",
      main: "openai/gpt-5",
      planner: "   ",
      logistics: "",
    })

    expect(bulk.models).toEqual({
      main: "openai/gpt-5",
      planner: "",
      logistics: "",
    })

    const decodeSlotsJson = Schema.decodeUnknownSync(
      Schema.fromJsonString(Schema.Struct({ models: Schema.Record(Schema.String, Schema.String) })),
    )

    const serialized = decodeSlotsJson(JSON.stringify(bulk))

    expect(Object.hasOwn(serialized.models, "planner")).toBe(true)
    expect(Object.hasOwn(serialized.models, "logistics")).toBe(true)
    expect(serialized.models.planner).toBe("")
    expect(serialized.models.logistics).toBe("")

    const single = buildSingleSlotClearPayload({
      dir: "/workspace/book",
      scope: "project",
      slot: "planner",
    })

    expect(single.models).toEqual({ planner: "" })

    const serializedSingle = decodeSlotsJson(JSON.stringify(single))

    expect(Object.hasOwn(serializedSingle.models, "planner")).toBe(true)
    expect(serializedSingle.models.planner).toBe("")
  })
})

describe("Desktop /hub official proxy override payload & secret header preservation", () => {
  test("saves raw user Base URL (not pre-normalized) and preserves stored secret headers without implicit clear", () => {
    const existing: ConfiguredProviderEntryDto = {
      id: "google",
      scope: "project",
      protocol: "google",
      isBuiltinOverride: true,
      baseURL: "https://proxy.example.org/my-gemini",
      effectiveBaseURL: "https://proxy.example.org/my-gemini/v1beta",
      hasApiKey: false,
      headers: { "x-custom-tag": "novel-1" },
      secretHeaderNames: ["cf-aig-authorization"],
      models: [],
    }

    const draftRows = buildHeaderDraftRows(existing)

    expect(draftRows).toEqual([
      { name: "x-custom-tag", value: "novel-1", secret: false, stored: false },
      { name: "cf-aig-authorization", value: "", secret: true, stored: true },
    ])

    // Re-saving with stored secret row having empty input MUST NOT clear stored secret headers
    const reSaved = buildOfficialOverridePayload({
      dir: "/workspace/book",
      scope: "project",
      providerId: "google",
      protocol: "google",
      rawBaseURL: "  https://proxy.example.org/my-gemini  ",
      headers: draftRows,
    })

    expect(reSaved.ok).toBe(true)

    if (reSaved.ok) {
      expect(reSaved.payload.baseURL).toBe("https://proxy.example.org/my-gemini")
      expect(reSaved.payload.clearBaseURL).toBe(false)
      expect(reSaved.payload.headers).toEqual({ "x-custom-tag": "novel-1" })
      expect(reSaved.payload.secretHeaders).toBeUndefined()
      expect(reSaved.payload.clearSecretHeaders).toBeUndefined()
    }
  })

  test("allows new secret headers in project scope (credential store) and clears only when explicitly requested", () => {
    expect(canSaveOfficialGatewayHeader("cf-aig-authorization", "Bearer raw-secret-token", true)).toBe(true)
    expect(canSaveOfficialGatewayHeader("cf-aig-authorization", "Bearer raw-secret-token", false)).toBe(false)
    expect(canSaveOfficialGatewayHeader("cf-aig-authorization", "Bearer {env:AIG_TOKEN}", false)).toBe(true)

    const withNewSecret = buildOfficialOverridePayload({
      scope: "project",
      providerId: "anthropic",
      protocol: "anthropic",
      rawBaseURL: "https://relay.example.net/claude",
      headers: [
        { name: "cf-aig-authorization", value: "", secret: true, stored: true },
        { name: "x-gateway-token", value: "top-secret-value", secret: true, stored: false },
      ],
    })

    expect(withNewSecret.ok).toBe(true)

    if (withNewSecret.ok) {
      expect(withNewSecret.payload.baseURL).toBe("https://relay.example.net/claude")
      expect(withNewSecret.payload.secretHeaders).toEqual({ "x-gateway-token": "top-secret-value" })
      expect(withNewSecret.payload.clearSecretHeaders).toBeUndefined()
    }

    const explicitClear = buildOfficialOverridePayload({
      scope: "global",
      providerId: "anthropic",
      protocol: "anthropic",
      rawBaseURL: "https://relay.example.net/claude",
      headers: [],
      clearStoredSecretHeaders: true,
    })

    expect(explicitClear.ok).toBe(true)

    if (explicitClear.ok) {
      expect(explicitClear.payload.clearSecretHeaders).toBe(true)
    }

    const rejectedPlaintext = buildOfficialOverridePayload({
      scope: "project",
      providerId: "openai",
      protocol: "openai-responses",
      rawBaseURL: "https://relay.example.net/openai",
      headers: [{ name: "authorization", value: "Bearer sk-raw-leak-1234", secret: false }],
    })

    expect(rejectedPlaintext).toEqual({ ok: false, errorCode: "plaintext_header" })
  })
})

describe("Desktop /hub custom gateway key strategies & plaintext guard", () => {
  test("validates credential, env, and none strategies and blocks plaintext secrets in env mode", () => {
    expect(validateGatewayKeyInput("credential", "sk-live-secret-999")).toEqual({
      ok: true,
      apiKeyForConfig: undefined,
      secretForCredentialStore: "sk-live-secret-999",
    })

    expect(validateGatewayKeyInput("credential", "   ")).toEqual({
      ok: true,
      apiKeyForConfig: undefined,
      secretForCredentialStore: undefined,
    })

    expect(validateGatewayKeyInput("env", "{env:NEWAPI_API_KEY}")).toEqual({
      ok: true,
      apiKeyForConfig: "{env:NEWAPI_API_KEY}",
      secretForCredentialStore: undefined,
    })

    expect(validateGatewayKeyInput("env", "MY_CUSTOM_KEY")).toEqual({
      ok: true,
      apiKeyForConfig: "{env:MY_CUSTOM_KEY}",
      secretForCredentialStore: undefined,
    })

    expect(validateGatewayKeyInput("env", "sk-raw-plaintext-key-123456")).toEqual({
      ok: false,
      errorCode: "plaintext_rejected",
    })

    expect(validateGatewayKeyInput("env", "   ")).toEqual({
      ok: false,
      errorCode: "env_required",
    })

    expect(validateGatewayKeyInput("none", "ignored")).toEqual({
      ok: true,
      apiKeyForConfig: undefined,
      secretForCredentialStore: undefined,
    })
  })
})

describe("Desktop /hub expanded official provider list", () => {
  test("includes primary 6, connected non-MCP integrations, and all protocol-inferable built-in providers", () => {
    const integrations: readonly IntegrationInfo[] = [
      makeIntegration({ id: "google", name: "Google Gemini", connected: true }),
      makeIntegration({ id: "newapi", name: "NewAPI Relay", connected: true }),
      makeIntegration({ id: "bailian-coding-plan", name: "Bailian Coding Plan", connected: true }),
      makeIntegration({ id: "disconnected-custom", name: "Not Connected", connected: false }),
      makeIntegration({ id: "mcp-filesystem", name: "MCP Filesystem", connected: true, source: "mcp" }),
    ]

    const options = buildOfficialProviderOptions(integrations, [])
    const ids = options.map((entry) => entry.id)

    // Primary 6 first
    expect(ids.slice(0, 6)).toEqual(["google", "openai", "anthropic", "deepseek", "xai", "openrouter"])

    // Connected non-MCP integrations included
    expect(ids).toContain("newapi")
    expect(ids).toContain("bailian-coding-plan")

    // Expanded protocol-inferable built-in providers included beyond the fixed 6
    expect(ids).toContain("groq")
    expect(ids).toContain("mistral")
    expect(ids).toContain("siliconflow")
    expect(ids).toContain("moonshot")
    expect(ids).toContain("volcengine")
    expect(ids).toContain("zai")

    // Disconnected non-builtin & MCP integrations excluded
    expect(ids).not.toContain("disconnected-custom")
    expect(ids).not.toContain("mcp-filesystem")

    // No duplicates
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe("Desktop /hub per-model management, modelID mapping, and 30-model probe cap", () => {
  test("builds replaceModels: true payload with modelID mappings and omitted deleted models", () => {
    const payload = buildCustomGatewayPayload({
      dir: "/workspace/book",
      scope: "global",
      id: "newapi",
      name: "NewAPI",
      protocol: "openai-compatible",
      baseURL: "https://relay.example.com/v1",
      apiKeyForConfig: "{env:NEWAPI_API_KEY}",
      models: [
        { id: "claude-writer", name: "Claude Writer", modelID: "claude-sonnet-4-5-20250929" },
        { id: "deepseek-chat", name: "deepseek-chat", modelID: "" },
        { id: "   ", name: "Ignored", modelID: "" },
      ],
      replaceModels: true,
    })

    expect(payload.replaceModels).toBe(true)
    expect(payload.models).toEqual([
      { id: "claude-writer", name: "Claude Writer", modelID: "claude-sonnet-4-5-20250929" },
      { id: "deepseek-chat", name: undefined, modelID: undefined },
    ])

    // Deleting all models still sends replaceModels: true with []
    const emptied = buildCustomGatewayPayload({
      scope: "global",
      id: "newapi",
      name: "NewAPI",
      protocol: "openai-compatible",
      baseURL: "https://relay.example.com/v1",
      models: [],
      replaceModels: true,
    })

    expect(emptied.replaceModels).toBe(true)
    expect(emptied.models).toEqual([])
  })

  test("caps probed models at 30 deduplicated entries", () => {
    const raw: ConfiguredProviderModelDto[] = Array.from({ length: 45 }, (_, idx) => ({
      id: `model-${idx + 1}`,
      name: `Model ${idx + 1}`,
    }))

    raw.unshift({ id: "model-1", name: "Duplicate First" })

    const capped = capProbedModels(raw)

    expect(capped).toHaveLength(MAX_PROBED_MODELS)
    expect(capped[0]?.id).toBe("model-1")
    expect(capped[29]?.id).toBe("model-30")
  })
})

describe("Desktop /hub searchable model picker, session slot status, and experimental OAuth badges", () => {
  test("filters deprecated models and groups active models by provider name", () => {
    const providers = [makeProvider("anthropic", "Anthropic"), makeProvider("openai", "OpenAI")]

    const models = [
      makeModel({ id: "gpt-5", name: "GPT-5", providerID: "openai", status: "active" }),
      makeModel({ id: "gpt-3", name: "GPT-3 Legacy", providerID: "openai", status: "deprecated" }),
      makeModel({ id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5", providerID: "anthropic", status: "active" }),
    ]

    const groups = buildModelPickerGroups(models, providers)

    expect(groups.map((group) => group.providerName)).toEqual(["OpenAI", "Anthropic"])
    expect(groups[0]?.items.map((item) => item.key)).toEqual(["openai/gpt-5"])
    expect(groups[1]?.items.map((item) => item.key)).toEqual(["anthropic/claude-sonnet-4-5"])

    const searched = buildModelPickerGroups(models, providers, "sonnet")

    expect(searched).toHaveLength(1)
    expect(searched[0]?.items.map((item) => item.key)).toEqual(["anthropic/claude-sonnet-4-5"])
  })

  test("computes session override status and matches highest-specificity preset binding", () => {
    const bindings = [
      { provider_id: "*", model_glob: "*", preset: "global-default.preset.json", priority: 10, enabled: true },
      { provider_id: "anthropic", model_glob: "*sonnet*", preset: "claude-novel.preset.json", priority: 50, enabled: true },
      { provider_id: "anthropic", model_glob: "*sonnet*", preset: "disabled.preset.json", priority: 999, enabled: false },
    ]

    expect(matchPresetBindingRule(bindings, "anthropic", "claude-sonnet-4-5")?.preset).toBe("claude-novel.preset.json")

    const following = computeSessionSlotStatus({
      mode: "write",
      sessionModel: { providerID: "anthropic", modelID: "claude-sonnet-4-5" },
      effectiveSlots: { main: "anthropic/claude-sonnet-4-5", planner: "openai/gpt-5" },
      bindings,
    })

    expect(following.activeSlot).toBe("main")
    expect(following.isExplicitOverride).toBe(false)
    expect(following.matchedBinding?.preset).toBe("claude-novel.preset.json")

    const overridden = computeSessionSlotStatus({
      mode: "plan",
      sessionModel: { providerID: "anthropic", modelID: "claude-sonnet-4-5" },
      effectiveSlots: { main: "anthropic/claude-sonnet-4-5", planner: "openai/gpt-5" },
      bindings,
    })

    expect(overridden.activeSlot).toBe("planner")
    expect(overridden.isExplicitOverride).toBe(true)
  })

  test("marks experimental subscription OAuth methods with ToS risk classification", () => {
    expect(
      isExperimentalSubscriptionOAuth("github-copilot", { type: "oauth", id: "device", label: "GitHub Copilot" }),
    ).toBe(true)
    expect(
      isExperimentalSubscriptionOAuth("opencode-go", { type: "oauth", id: "go", label: "OpenCode Go" }),
    ).toBe(true)
    expect(isExperimentalSubscriptionOAuth("openai", { type: "oauth", id: "siwc", label: "Sign in with ChatGPT" })).toBe(
      false,
    )
    expect(isExperimentalSubscriptionOAuth("openai", { type: "key", label: "API Key" })).toBe(false)
  })

  test("maintains 100% EN/ZH i18n key and placeholder parity across all story hub keys", () => {
    const enEntries = Object.entries(STORY_MESSAGES_EN)
    const zhEntries = new Map(Object.entries(STORY_MESSAGES_ZH))

    expect([...zhEntries.keys()].toSorted()).toEqual(enEntries.map(([key]) => key).toSorted())

    const placeholderRe = /\{\{\s*([^}]+?)\s*\}\}/g

    for (const [key, enVal] of enEntries) {
      const zhVal = zhEntries.get(key)

      expect(zhVal).toBeDefined()
      expect(enVal.trim().length).toBeGreaterThan(0)
      expect((zhVal ?? "").trim().length).toBeGreaterThan(0)

      const enPlaceholders = [...enVal.matchAll(placeholderRe)].map((match) => match[1]).toSorted()
      const zhPlaceholders = [...(zhVal ?? "").matchAll(placeholderRe)].map((match) => match[1]).toSorted()

      expect(zhPlaceholders).toEqual(enPlaceholders)
    }
  })
})
