import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { ModelResolver } from "../src/model-resolver.js"
import { Provider } from "../src/provider.js"
import { ProviderPlugins } from "../src/plugin/provider.js"
import { PluginInternal } from "../src/plugin/internal.js"
import {
  buildGatewayRuntimeModel,
  getProviderTemplate,
  isVendorLockedEndpoint,
  listProviderTemplates,
  normalizeBaseURL,
  PROTOCOL_PACKAGES,
  PROVIDER_TEMPLATES,
  resolveGatewayProvider,
  resolveMappedModelID,
  STRIPPED_VENDOR_PROVIDERS,
  VendorLockedEndpointError,
} from "../src/opentrope/gateway.js"

describe("OpenTrope Gateway — vendor-locked stripping", () => {
  test("strips OpencodePlugin and vendor-locked builtin packages", () => {
    const pluginIds = ProviderPlugins.map((plugin) => plugin.id)
    expect(pluginIds).not.toContain("opencode.provider.opencode")
    expect(pluginIds).toContain("opentrope.gateway")
    expect(PluginInternal.guarded.has("opencode.provider.opencode")).toBe(false)

    for (const pkg of Provider.builtinPackages) {
      expect(pkg.startsWith("@opencode/ai/providers/opencode/")).toBe(false)
    }
    expect(STRIPPED_VENDOR_PROVIDERS.has("opencode")).toBe(true)
    expect(STRIPPED_VENDOR_PROVIDERS.has("opencode-go")).toBe(false)
    expect(STRIPPED_VENDOR_PROVIDERS.has("opencode-zen")).toBe(true)
  })

  test("detects and rejects vendor-locked OpenCode Console / Zen / non-Go Inference URLs while allowing Go", () => {
    expect(isVendorLockedEndpoint("https://opencode.ai/console")).toBe(true)
    expect(isVendorLockedEndpoint("https://console.opencode.ai/api/v2/config")).toBe(true)
    expect(isVendorLockedEndpoint("https://opencode.ai/inference/openai/v1")).toBe(true)
    expect(isVendorLockedEndpoint("https://opencode.ai/inference")).toBe(true)
    expect(isVendorLockedEndpoint("https://opencode.ai/inference/go/openai/v1")).toBe(false)
    expect(isVendorLockedEndpoint("https://opencode.ai/inference/go/anthropic/v1")).toBe(false)
    expect(isVendorLockedEndpoint("https://opencode.ai/zen/v1")).toBe(true)
    expect(isVendorLockedEndpoint("https://relay.example.com/v1")).toBe(false)

    expect(() => normalizeBaseURL("https://opencode.ai/inference/openai/v1")).toThrow(VendorLockedEndpointError)
    expect(() => normalizeBaseURL("https://opencode.ai/inference/go/openai/v1")).not.toThrow()
    expect(() => resolveGatewayProvider("opencode", {})).toThrow(VendorLockedEndpointError)
    expect(() => resolveGatewayProvider("opencode-go", {})).not.toThrow()
    expect(() =>
      resolveGatewayProvider("my-relay", { baseURL: "https://opencode.ai/inference/anthropic/v1" }),
    ).toThrow(VendorLockedEndpointError)
  })
})

describe("OpenTrope Gateway — built-in quick templates", () => {
  test("provides all 7 built-in open gateway & Coding Plan templates", () => {
    const ids = listProviderTemplates().map((item) => item.id)
    expect(ids).toEqual([
      "newapi",
      "oneapi",
      "deepseek",
      "siliconflow",
      "volcengine-ark",
      "zhipu-coding-plan",
      "bailian-coding-plan",
    ])
    expect(getProviderTemplate("volcano")?.id).toBe("volcengine-ark")
    expect(getProviderTemplate("ark")?.id).toBe("volcengine-ark")
    expect(getProviderTemplate("zhipu")?.id).toBe("zhipu-coding-plan")
    expect(getProviderTemplate("bailian")?.id).toBe("bailian-coding-plan")
    expect(PROVIDER_TEMPLATES["zhipu-coding-plan"]?.defaultBaseURL).toContain("open.bigmodel.cn")
    expect(PROVIDER_TEMPLATES["bailian-coding-plan"]?.defaultBaseURL).toContain("dashscope.aliyuncs.com")
    for (const tpl of listProviderTemplates()) {
      expect(/[\u4e00-\u9fff]/.test(tpl.name)).toBe(false)
      expect(/[\u4e00-\u9fff]/.test(tpl.description)).toBe(false)
    }
  })

  test("allows overriding template baseURL, protocol, headers, and modelMap", () => {
    const resolved = resolveGatewayProvider("my-newapi", {
      template: "newapi",
      protocol: "anthropic",
      baseURL: "https://relay.example.com/anthropic/v1///",
      headers: { "X-Gateway-Tenant": "story-lab" },
      modelMap: {
        "claude-writer": "claude-sonnet-4-5-20250929",
      },
    })

    expect(resolved.template).toBe("newapi")
    expect(resolved.protocol).toBe("anthropic")
    expect(resolved.package).toBe(PROTOCOL_PACKAGES.anthropic)
    expect(resolved.baseURL).toBe("https://relay.example.com/anthropic/v1")
    expect(resolved.headers).toEqual({ "X-Gateway-Tenant": "story-lab" })
    expect(resolved.env).toEqual(["NEWAPI_API_KEY", "OPENAI_API_KEY"])
    expect(resolveMappedModelID("claude-writer", resolved.modelMap)).toBe("claude-sonnet-4-5-20250929")
    expect(resolveMappedModelID("unmapped-id", resolved.modelMap)).toBe("unmapped-id")
  })
})

describe("OpenTrope Gateway — universal Base URL, headers & modelID mapping across protocols", () => {
  test("OpenAI Compatible protocol honors custom baseURL, custom headers, and modelMap", async () => {
    const runtimeModel = buildGatewayRuntimeModel({
      providerID: "custom-newapi",
      localModelID: "story-glm",
      config: {
        template: "newapi",
        protocol: "openai-compatible",
        baseURL: "https://my-newapi.example.org/v1/",
        apiKey: "sk-test-openai-compat",
        headers: { "X-OpenTrope-Channel": "novel-main" },
        modelMap: { "story-glm": "glm-4.7-turbo" },
      },
    })

    const built = await Effect.runPromise(ModelResolver.fromCatalogModel(runtimeModel))
    expect(String(built.provider)).toBe("custom-newapi")
    expect(String(built.id)).toBe("glm-4.7-turbo")
    expect(built.api.baseURL).toBe("https://my-newapi.example.org/v1")
    expect(built.options?.http?.headers).toEqual({ "X-OpenTrope-Channel": "novel-main" })
  })

  test("Anthropic Messages protocol honors custom baseURL, custom headers, and modelMap", async () => {
    const runtimeModel = buildGatewayRuntimeModel({
      providerID: "claude-relay",
      localModelID: "sonnet-main",
      config: {
        protocol: "anthropic",
        baseURL: "https://anthropic-proxy.example.org/v1",
        apiKey: "sk-ant-test",
        headers: { "X-Proxy-Region": "tokyo" },
        modelMap: { "sonnet-main": "claude-sonnet-4-5-20250929" },
      },
    })

    const built = await Effect.runPromise(ModelResolver.fromCatalogModel(runtimeModel))
    expect(String(built.provider)).toBe("claude-relay")
    expect(String(built.id)).toBe("claude-sonnet-4-5-20250929")
    expect(built.api.baseURL).toBe("https://anthropic-proxy.example.org/v1")
    expect(built.options?.http?.headers).toEqual({ "X-Proxy-Region": "tokyo" })
  })

  test("Google Gemini protocol honors custom baseURL, custom headers, and modelMap", async () => {
    const runtimeModel = buildGatewayRuntimeModel({
      providerID: "gemini-relay",
      localModelID: "gemini-writer",
      config: {
        protocol: "google",
        baseURL: "https://gemini-gateway.example.org/v1beta/",
        apiKey: "gemini-test-key",
        headers: { "X-Gemini-Route": "tier-a" },
        modelMap: { "gemini-writer": "gemini-2.5-pro-preview" },
      },
    })

    const built = await Effect.runPromise(ModelResolver.fromCatalogModel(runtimeModel))
    expect(String(built.provider)).toBe("gemini-relay")
    expect(String(built.id)).toBe("gemini-2.5-pro-preview")
    expect(built.api.baseURL).toBe("https://gemini-gateway.example.org/v1beta")
    expect(built.options?.http?.headers).toEqual({ "X-Gemini-Route": "tier-a" })
  })
})
