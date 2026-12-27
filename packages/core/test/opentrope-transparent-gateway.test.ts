import { afterEach, describe, expect, test } from "bun:test"
import { Document, Event, Info } from "@opencode/schema/config"
import { Effect, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Bus } from "@opencode/core/bus"
import { Config } from "@opencode/core/config"
import { ConfigProviderPlugin } from "@opencode/core/config/plugin/provider"
import { Credential } from "@opencode/core/credential"
import { Integration } from "@opencode/core/integration"
import { Model } from "@opencode/core/model"
import { ModelResolver } from "@opencode/core/model-resolver"
import { Plugin } from "@opencode/core/plugin"
import { PluginHost } from "@opencode/core/plugin/host"
import { OpenAIPlugin } from "@opencode/core/plugin/provider/openai"
import { OpenRouterPlugin } from "@opencode/core/plugin/provider/openrouter"
import { XAIPlugin } from "@opencode/core/plugin/provider/xai"
import { Provider } from "@opencode/core/provider"
import {
  buildProbeEndpoint,
  createConfigStoreCredentialHooks,
  getOpenTropeSettings,
  isEnvSubstitution,
  listConfiguredProviders,
  probeProviderEndpoint,
  updateOpenTropeSettings,
  upsertConfiguredProvider,
} from "../src/opentrope/config-store.js"
import {
  inferBuiltinProviderProtocol,
  normalizeOfficialProviderBaseURL,
  resolveGatewayProvider,
} from "../src/opentrope/gateway.js"
import { buildOpenCodeLanguageModel, normalizeProtocolBaseURL } from "../src/opentrope/llm-adapter.js"
import { withEnv } from "./fixture/env.js"
import { drain } from "./lib/clock.js"
import { testEffect } from "./lib/effect.js"
import { PluginTestLayer } from "./plugin/fixture.js"

const it = testEffect(PluginTestLayer)
const decodeConfig = Schema.decodeUnknownSync(Info)

const tempDirs: string[] = []
const prevConfigEnv = process.env.OPENTROPE_CONFIG_DIR

function setupIsolatedDirs(): { readonly globalDir: string; readonly projectDir: string } {
  const globalDir = fs.mkdtempSync(path.join(os.tmpdir(), "ot-tgw-global-"))
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "ot-tgw-proj-"))
  tempDirs.push(globalDir, projectDir)
  process.env.OPENTROPE_CONFIG_DIR = globalDir
  return { globalDir, projectDir }
}

afterEach(() => {
  if (prevConfigEnv === undefined) delete process.env.OPENTROPE_CONFIG_DIR
  else process.env.OPENTROPE_CONFIG_DIR = prevConfigEnv
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe("Universal protocol Base URL normalization (zero vendor hardcoding)", () => {
  test("infers built-in protocols and normalizes google, anthropic, and OpenAI-protocol proxies idempotently", () => {
    expect(inferBuiltinProviderProtocol("google")).toBe("google")
    expect(inferBuiltinProviderProtocol("anthropic")).toBe("anthropic")
    expect(inferBuiltinProviderProtocol("openai")).toBe("openai-compatible")
    expect(inferBuiltinProviderProtocol("deepseek")).toBe("openai-compatible")
    expect(inferBuiltinProviderProtocol("xai")).toBe("openai-compatible")
    expect(inferBuiltinProviderProtocol("openrouter")).toBe("openai-compatible")
    expect(inferBuiltinProviderProtocol("my-custom-relay")).toBeUndefined()

    // Google: appends /v1beta unless already ending with /v1beta or /v1alpha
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
    expect(normalizeOfficialProviderBaseURL("google", "https://proxy.example.com/gemini/v1")).toBe(
      "https://proxy.example.com/gemini/v1",
    )
    expect(normalizeOfficialProviderBaseURL("google", "https://proxy.example.com/v1/tenant/gw/studio")).toBe(
      "https://proxy.example.com/v1/tenant/gw/studio/v1beta",
    )
    expect(normalizeOfficialProviderBaseURL("google", "https://proxy.example.com/gemini?region=tokyo")).toBe(
      "https://proxy.example.com/gemini/v1beta?region=tokyo",
    )

    // Anthropic: appends /v1 unless already ending with /v1 (and strips trailing /messages)
    expect(normalizeOfficialProviderBaseURL("anthropic", "https://proxy.example.com/claude")).toBe(
      "https://proxy.example.com/claude/v1",
    )
    expect(normalizeOfficialProviderBaseURL("anthropic", "https://proxy.example.com/claude/v1")).toBe(
      "https://proxy.example.com/claude/v1",
    )
    expect(normalizeOfficialProviderBaseURL("anthropic", "https://proxy.example.com/claude/v1/")).toBe(
      "https://proxy.example.com/claude/v1",
    )
    expect(normalizeOfficialProviderBaseURL("anthropic", "https://proxy.example.com/claude/v1/messages")).toBe(
      "https://proxy.example.com/claude/v1",
    )
    expect(normalizeOfficialProviderBaseURL("anthropic", "https://proxy.example.com/v1/tenant/gw/claude")).toBe(
      "https://proxy.example.com/v1/tenant/gw/claude/v1",
    )

    // OpenAI-protocol official providers preserve user path cleanly (trailing slashes trimmed only)
    expect(normalizeOfficialProviderBaseURL("openai", "https://proxy.example.com/openai/")).toBe(
      "https://proxy.example.com/openai",
    )
    expect(normalizeOfficialProviderBaseURL("openai", "https://proxy.example.com/v1/")).toBe(
      "https://proxy.example.com/v1",
    )
    expect(normalizeOfficialProviderBaseURL("deepseek", "https://proxy.example.com/deepseek///")).toBe(
      "https://proxy.example.com/deepseek",
    )
    expect(normalizeOfficialProviderBaseURL("xai", "https://proxy.example.com/grok/")).toBe(
      "https://proxy.example.com/grok",
    )
    expect(normalizeOfficialProviderBaseURL("openrouter", "https://proxy.example.com/openrouter/")).toBe(
      "https://proxy.example.com/openrouter",
    )

    // llm-adapter normalizeProtocolBaseURL & buildOpenCodeLanguageModel use identical universal suffix rules
    expect(normalizeProtocolBaseURL("https://proxy.example.com/gemini", "google")).toBe(
      "https://proxy.example.com/gemini/v1beta",
    )
    expect(normalizeProtocolBaseURL("https://proxy.example.com/gemini/v1beta", "google")).toBe(
      "https://proxy.example.com/gemini/v1beta",
    )
    expect(normalizeProtocolBaseURL("https://proxy.example.com/claude", "anthropic")).toBe(
      "https://proxy.example.com/claude/v1",
    )
    expect(normalizeProtocolBaseURL("https://proxy.example.com/claude/v1", "anthropic")).toBe(
      "https://proxy.example.com/claude/v1",
    )
    const builtGoogle = buildOpenCodeLanguageModel("google", "gemini-2.5-pro", {
      baseURL: "https://proxy.example.com/gemini",
      apiKey: "test-key",
    })
    expect(builtGoogle.api.baseURL).toBe("https://proxy.example.com/gemini/v1beta")
  })

  test("buildProbeEndpoint matches runtime URL structure for google, anthropic, and openai", () => {
    expect(buildProbeEndpoint("https://proxy.example.com/gemini", "google", "google")).toBe(
      "https://proxy.example.com/gemini/v1beta/models",
    )
    expect(buildProbeEndpoint("https://proxy.example.com/gemini/v1beta", "google", "google")).toBe(
      "https://proxy.example.com/gemini/v1beta/models",
    )
    expect(buildProbeEndpoint("https://proxy.example.com/gemini/v1alpha", "google", "google")).toBe(
      "https://proxy.example.com/gemini/v1alpha/models",
    )
    expect(buildProbeEndpoint("https://proxy.example.com/claude", "anthropic", "anthropic")).toBe(
      "https://proxy.example.com/claude/v1/models",
    )
    expect(buildProbeEndpoint("https://proxy.example.com/claude/v1", "anthropic", "anthropic")).toBe(
      "https://proxy.example.com/claude/v1/models",
    )
    expect(buildProbeEndpoint("https://proxy.example.com/openai", "openai-compatible", "openai")).toBe(
      "https://proxy.example.com/openai/models",
    )
    expect(buildProbeEndpoint("https://proxy.example.com/v1", "openai-compatible", "openai")).toBe(
      "https://proxy.example.com/v1/models",
    )
    expect(buildProbeEndpoint("https://proxy.example.com/deepseek", "openai-compatible", "deepseek")).toBe(
      "https://proxy.example.com/deepseek/models",
    )
    // Custom bare-origin OpenAI-compatible relay keeps /v1/models fallback
    expect(buildProbeEndpoint("https://relay.example.com", "openai-compatible")).toBe(
      "https://relay.example.com/v1/models",
    )
  })
})

describe("OpenTropeConfigStore — built-in overrides, secret headers, probe, and desktop_html_sandbox", () => {
  test("builtinOverride writes only baseURL/headers (never protocol/package/models) and reset removes empty entry", async () => {
    const { globalDir, projectDir } = setupIsolatedDirs()
    const globalJsonc = path.join(globalDir, "opentrope.jsonc")
    fs.writeFileSync(globalJsonc, '{\n  // Keep user comment\n  "model": "google/gemini-2.5-pro"\n}\n', "utf-8")

    const afterSave = await upsertConfiguredProvider({
      dir: projectDir,
      scope: "global",
      id: "google",
      builtinOverride: true,
      baseURL: "https://proxy.example.com/gemini",
      headers: {
        "x-proxy-region": "tokyo",
        "cf-aig-authorization": "Bearer {env:MY_GATEWAY_TOKEN}",
      },
    })

    const savedJson = JSON.parse(fs.readFileSync(globalJsonc, "utf-8").replace(/^\s*\/\/.*$/gm, "")) as {
      providers?: Record<string, Record<string, unknown>>
    }
    expect(savedJson.providers?.google).toEqual({
      baseURL: "https://proxy.example.com/gemini/v1beta",
      headers: {
        "x-proxy-region": "tokyo",
        "cf-aig-authorization": "Bearer {env:MY_GATEWAY_TOKEN}",
      },
    })
    expect(savedJson.providers?.google?.protocol).toBeUndefined()
    expect(savedJson.providers?.google?.package).toBeUndefined()
    expect(savedJson.providers?.google?.models).toBeUndefined()

    const googleEntry = afterSave.providers.find((p) => p.id === "google" && p.scope === "global")
    expect(googleEntry?.isBuiltinOverride).toBe(true)
    expect(googleEntry?.protocol).toBe("google")
    expect(googleEntry?.effectiveBaseURL).toBe("https://proxy.example.com/gemini/v1beta")

    // Hand-edited raw baseURL without /v1beta still reports normalized effectiveBaseURL
    fs.writeFileSync(
      globalJsonc,
      '{\n  // Keep user comment\n  "providers": { "google": { "baseURL": "https://raw.example.com/gemini" } }\n}\n',
      "utf-8",
    )
    const reparsed = await listConfiguredProviders({ dir: projectDir })
    const rawGoogle = reparsed.providers.find((p) => p.id === "google")
    expect(rawGoogle?.isBuiltinOverride).toBe(true)
    expect(rawGoogle?.baseURL).toBe("https://raw.example.com/gemini")
    expect(rawGoogle?.effectiveBaseURL).toBe("https://raw.example.com/gemini/v1beta")

    // Reset to official default removes empty providers.google cleanly while preserving comments
    const afterReset = await upsertConfiguredProvider({
      dir: projectDir,
      scope: "global",
      id: "google",
      builtinOverride: true,
      clearBaseURL: true,
      clearHeaders: true,
      clearSecretHeaders: true,
    })
    expect(afterReset.providers.find((p) => p.id === "google")).toBeUndefined()
    const resetText = fs.readFileSync(globalJsonc, "utf-8")
    expect(resetText).toContain("// Keep user comment")
    expect(resetText).not.toContain('"google"')
  })

  test("rejects plaintext secret headers (including cf-aig-authorization & x-goog-api-key) while allowing embedded {env:VAR}", async () => {
    const { projectDir } = setupIsolatedDirs()

    expect(isEnvSubstitution("{env:MY_TOKEN}")).toBe(true)
    expect(isEnvSubstitution("Bearer {env:MY_TOKEN}", { allowEmbedded: true })).toBe(true)
    expect(isEnvSubstitution("Token {env:MY_TOKEN}", { allowEmbedded: true })).toBe(true)
    expect(isEnvSubstitution("Bearer sk-raw-secret", { allowEmbedded: true })).toBe(false)
    expect(isEnvSubstitution("Bearer sk-raw-{env:MY_TOKEN}", { allowEmbedded: true })).toBe(false)

    for (const [headerName, badVal] of [
      ["cf-aig-authorization", "Bearer raw-gateway-secret"],
      ["x-goog-api-key", "AIzaSy-raw-secret"],
      ["x-gateway-token", "gw-raw-secret"],
      ["Authorization", "Bearer raw-auth-secret"],
    ] as const) {
      await expect(
        upsertConfiguredProvider({
          dir: projectDir,
          scope: "global",
          id: "google",
          builtinOverride: true,
          baseURL: "https://proxy.example.com/gemini",
          headers: { [headerName]: badVal },
        }),
      ).rejects.toThrow(/plaintext secret/i)
    }

    const okRes = await upsertConfiguredProvider({
      dir: projectDir,
      scope: "project",
      id: "anthropic",
      builtinOverride: true,
      baseURL: "https://proxy.example.com/claude",
      headers: {
        "cf-aig-authorization": "Bearer {env:MY_TOKEN}",
        "x-goog-api-key": "{env:MY_GOOG_KEY}",
      },
    })
    const entry = okRes.providers.find((p) => p.id === "anthropic" && p.scope === "project")
    expect(entry?.effectiveBaseURL).toBe("https://proxy.example.com/claude/v1")
    expect(entry?.headers?.["cf-aig-authorization"]).toBe("Bearer {env:MY_TOKEN}")
  })

  it.effect("round-trips secretHeaders in Credential.Service without leaking values in JSON or DTO, and probes with them", () =>
    Effect.gen(function* () {
      const { globalDir, projectDir } = setupIsolatedDirs()
      const credentials = yield* Credential.Service
      const integrations = yield* Integration.Service
      const hooks = createConfigStoreCredentialHooks(credentials)

      // Save google API key in credential store (like DialogIntegration does)
      yield* credentials.create({
        integrationID: Integration.ID.make("google"),
        label: "my-google",
        value: Credential.Key.make({ type: "key", key: "google-secret-key-999" }),
        activate: true,
      })

      // Save baseURL + secretHeaders via config store
      const saved = yield* Effect.promise(() =>
        upsertConfiguredProvider(
          {
            dir: projectDir,
            scope: "global",
            id: "google",
            builtinOverride: true,
            baseURL: "https://proxy.example.com/gemini",
            secretHeaders: {
              "cf-aig-authorization": "Bearer super-secret-gw-token-888",
            },
          },
          { credentials: hooks },
        ),
      )

      const globalText = fs.readFileSync(path.join(globalDir, "opentrope.jsonc"), "utf-8")
      expect(globalText).not.toContain("super-secret-gw-token-888")
      expect(globalText).not.toContain("cf-aig-authorization")

      const dto = saved.providers.find((p) => p.id === "google")
      expect(dto?.isBuiltinOverride).toBe(true)
      expect(dto?.effectiveBaseURL).toBe("https://proxy.example.com/gemini/v1beta")
      expect(dto?.secretHeaderNames).toEqual(["cf-aig-authorization"])
      expect(JSON.stringify(dto)).not.toContain("super-secret-gw-token-888")

      // Credential-store gateway headers must never pollute user-facing integrations.list()
      const listedIntegrations = yield* integrations.list()
      expect(listedIntegrations.some((item) => String(item.id).startsWith("opentrope-gateway-headers:"))).toBe(false)

      // Adding a second secret header merges cleanly with the first
      const merged = yield* Effect.promise(() =>
        upsertConfiguredProvider(
          {
            dir: projectDir,
            scope: "global",
            id: "google",
            builtinOverride: true,
            secretHeaders: { "x-gateway-token": "second-secret-777" },
          },
          { credentials: hooks },
        ),
      )
      expect(merged.providers.find((p) => p.id === "google")?.secretHeaderNames).toEqual([
        "cf-aig-authorization",
        "x-gateway-token",
      ])

      // Probe inherits stored API key + stored secret headers + normalized /v1beta/models endpoint
      let capturedUrl = ""
      let capturedHeaders: Record<string, string> = {}
      const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
        capturedUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
        capturedHeaders = (init?.headers as Record<string, string>) ?? {}
        return Response.json({
          models: [{ name: "models/gemini-2.5-pro", displayName: "Gemini 2.5 Pro" }],
        })
      }) as typeof globalThis.fetch

      const probeOk = yield* Effect.promise(() =>
        probeProviderEndpoint(
          {
            dir: projectDir,
            providerId: "google",
            baseURL: "https://proxy.example.com/gemini",
          },
          mockFetch,
          { credentials: hooks },
        ),
      )
      expect(probeOk.ok).toBe(true)
      expect(probeOk.endpointUrl).toBe("https://proxy.example.com/gemini/v1beta/models")
      expect(capturedUrl).toBe("https://proxy.example.com/gemini/v1beta/models")
      expect(capturedHeaders["x-goog-api-key"]).toBe("google-secret-key-999")
      expect(capturedHeaders["cf-aig-authorization"]).toBe("Bearer super-secret-gw-token-888")
      expect(capturedHeaders["x-gateway-token"]).toBe("second-secret-777")
      expect(probeOk.models).toEqual([{ id: "gemini-2.5-pro", name: "Gemini 2.5 Pro" }])

      // Failed probe redacts BOTH API key and secret gateway headers
      const failFetch = Object.assign(
        async () =>
          new Response(
            JSON.stringify({
              error: {
                message: "Rejected key google-secret-key-999 with header Bearer super-secret-gw-token-888",
              },
            }),
            { status: 401, statusText: "Unauthorized" },
          ),
        { preconnect: globalThis.fetch.preconnect },
      ) as typeof globalThis.fetch

      const probeFail = yield* Effect.promise(() =>
        probeProviderEndpoint(
          {
            dir: projectDir,
            providerId: "google",
            baseURL: "https://proxy.example.com/gemini",
          },
          failFetch,
          { credentials: hooks },
        ),
      )
      expect(probeFail.ok).toBe(false)
      expect(probeFail.error).not.toContain("google-secret-key-999")
      expect(probeFail.error).not.toContain("super-secret-gw-token-888")

      // Reset clears both config and credential store secret headers
      const afterReset = yield* Effect.promise(() =>
        upsertConfiguredProvider(
          {
            dir: projectDir,
            scope: "global",
            id: "google",
            builtinOverride: true,
            clearBaseURL: true,
            clearHeaders: true,
            clearSecretHeaders: true,
          },
          { credentials: hooks },
        ),
      )
      expect(afterReset.providers.find((p) => p.id === "google")).toBeUndefined()
      expect(yield* Effect.promise(() => hooks.secretHeaders!.get("google"))).toBeUndefined()
    }),
  )

  test("reads and writes desktop_html_sandbox with false default and project-over-global precedence", async () => {
    const { projectDir } = setupIsolatedDirs()

    const initial = await getOpenTropeSettings({ dir: projectDir })
    expect(initial.effective.desktop_html_sandbox).toBe(false)
    expect(initial.globalSettings.desktop_html_sandbox).toBeUndefined()
    expect(initial.projectSettings.desktop_html_sandbox).toBeUndefined()

    const afterGlobal = await updateOpenTropeSettings({
      dir: projectDir,
      scope: "global",
      desktop_html_sandbox: true,
    })
    expect(afterGlobal.globalSettings.desktop_html_sandbox).toBe(true)
    expect(afterGlobal.effective.desktop_html_sandbox).toBe(true)

    const afterProjectFalse = await updateOpenTropeSettings({
      dir: projectDir,
      scope: "project",
      desktop_html_sandbox: false,
    })
    expect(afterProjectFalse.globalSettings.desktop_html_sandbox).toBe(true)
    expect(afterProjectFalse.projectSettings.desktop_html_sandbox).toBe(false)
    expect(afterProjectFalse.effective.desktop_html_sandbox).toBe(false)

    const afterProjectTrue = await updateOpenTropeSettings({
      dir: projectDir,
      scope: "project",
      desktop_html_sandbox: true,
    })
    expect(afterProjectTrue.effective.desktop_html_sandbox).toBe(true)
  })
})

describe("Core runtime integration — ConfigProviderPlugin, OpenAI/xAI transport, OpenRouter headers, and DeepSeek template collision", () => {
  it.effect(
    "normalizes built-in baseURL, merges credential secretHeaders, preserves native packages, avoids keyless activation, and avoids deepseek template collision",
    () =>
      Effect.gen(function* () {
        const providers = yield* Provider.Service
        const models = yield* Model.Service
        const credentials = yield* Credential.Service
        const integrations = yield* Integration.Service
        const plugin = yield* Plugin.Service

        // Seed built-in catalog providers (google, anthropic, deepseek) with auto activation & native packages
        yield* integrations.transform((editor) => {
          for (const id of ["google", "anthropic", "deepseek"] as const) {
            editor.method.update({ integrationID: Integration.ID.make(id), method: { type: "key" } })
          }
        })
        yield* providers.transform((editor) => {
          editor.update(Provider.ID.make("google"), (p) => {
            p.integrationID = Integration.ID.make("google")
            p.activation = "auto"
            p.package = "@opencode/ai/providers/google"
          })
          editor.models.update(Provider.ID.make("google"), Model.ID.make("gemini-2.5-pro"), () => {})

          editor.update(Provider.ID.anthropic, (p) => {
            p.integrationID = Integration.ID.make("anthropic")
            p.activation = "auto"
            p.package = "@opencode/ai/providers/anthropic"
          })
          editor.models.update(Provider.ID.anthropic, Model.ID.make("claude-sonnet-4-5"), () => {})

          editor.update(Provider.ID.make("deepseek"), (p) => {
            p.integrationID = Integration.ID.make("deepseek")
            p.activation = "auto"
            p.package = "@opencode/ai/providers/deepseek"
          })
          editor.models.update(Provider.ID.make("deepseek"), Model.ID.make("deepseek-chat"), () => {})
        })

        // Store secret gateway header for google in credential store
        const hooks = createConfigStoreCredentialHooks(credentials)
        yield* Effect.promise(() =>
          hooks.secretHeaders!.set("google", { "cf-aig-authorization": "Bearer runtime-secret-hdr" }),
        )

        const host = yield* PluginHost.make(plugin, "test")
        yield* ConfigProviderPlugin.Plugin.effect(host).pipe(
          Effect.provide(
            Config.testLayer([
              new Document({
                type: "document",
                info: decodeConfig({
                  providers: {
                    google: {
                      baseURL: "https://proxy.example.com/gemini",
                      headers: { "x-custom-tag": "story" },
                    },
                    anthropic: {
                      baseURL: "https://proxy.example.com/claude",
                    },
                    // Only headers on catalog deepseek -> must NOT inject template defaultBaseURL
                    deepseek: {
                      headers: { "x-trace": "ds-1" },
                    },
                  },
                }),
              }),
            ]),
          ),
        )
        yield* drain

        // 1. Keyless activation guard: none of the three have credentials yet, so providers.available must NOT include them
        const availableBefore = yield* providers.available()
        expect(availableBefore.map((p) => p.id)).not.toContain(Provider.ID.make("google"))
        expect(availableBefore.map((p) => p.id)).not.toContain(Provider.ID.anthropic)
        expect(availableBefore.map((p) => p.id)).not.toContain(Provider.ID.make("deepseek"))

        // 2. Add credentials -> providers become available with native packages, normalized baseURLs, and merged secret headers!
        yield* credentials.create({
          integrationID: Integration.ID.make("google"),
          value: Credential.Key.make({ type: "key", key: "g-key" }),
        })
        yield* credentials.create({
          integrationID: Integration.ID.make("anthropic"),
          value: Credential.Key.make({ type: "key", key: "a-key" }),
        })
        yield* credentials.create({
          integrationID: Integration.ID.make("deepseek"),
          value: Credential.Key.make({ type: "key", key: "d-key" }),
        })
        yield* drain

        const googleProv = yield* providers.get(Provider.ID.make("google"))
        expect(googleProv?.package).toBe("@opencode/ai/providers/google")
        expect(googleProv?.settings?.baseURL).toBe("https://proxy.example.com/gemini/v1beta")
        expect(googleProv?.headers).toEqual({
          "x-custom-tag": "story",
          "cf-aig-authorization": "Bearer runtime-secret-hdr",
        })

        const anthropicProv = yield* providers.get(Provider.ID.anthropic)
        expect(anthropicProv?.package).toBe("@opencode/ai/providers/anthropic")
        expect(anthropicProv?.settings?.baseURL).toBe("https://proxy.example.com/claude/v1")

        // DeepSeek catalog provider kept native package and did NOT get template defaultBaseURL injected
        const deepseekProv = yield* providers.get(Provider.ID.make("deepseek"))
        expect(deepseekProv?.package).toBe("@opencode/ai/providers/deepseek")
        expect(deepseekProv?.settings?.baseURL).toBeUndefined()
        expect(deepseekProv?.headers).toEqual({ "x-trace": "ds-1" })

        // ModelResolver binds normalized URL + merged secret headers on catalog model
        const googleModel = yield* models.get(Provider.ID.make("google"), Model.ID.make("gemini-2.5-pro"))
        expect(googleModel).toBeDefined()
        const resolved = yield* ModelResolver.fromCatalogModel(
          googleModel!,
          Credential.Key.make({ type: "key", key: "g-key" }),
        )
        expect(resolved.api.baseURL).toBe("https://proxy.example.com/gemini/v1beta")
        expect(resolved.options?.http?.headers).toMatchObject({
          "x-custom-tag": "story",
          "cf-aig-authorization": "Bearer runtime-secret-hdr",
        })

        // Updating secretHeaders in credential store dynamically reloads provider headers
        yield* Effect.promise(() =>
          hooks.secretHeaders!.set("google", { "cf-aig-authorization": "Bearer rotated-secret" }),
        )
        yield* drain
        expect((yield* providers.get(Provider.ID.make("google")))?.headers?.["cf-aig-authorization"]).toBe(
          "Bearer rotated-secret",
        )
      }),
  )

  it.effect("defaults OpenAI and xAI transport to http when a custom baseURL is configured", () =>
    Effect.gen(function* () {
      const providers = yield* Provider.Service
      const plugin = yield* Plugin.Service
      const config = yield* Config.Test
      const bus = yield* Bus.Service

      yield* providers.transform((editor) => {
        editor.update(Provider.ID.openai, (p) => {
          p.package = "@opencode/ai/providers/openai"
          p.activation = "enabled"
        })
        editor.update(Provider.ID.make("xai"), (p) => {
          p.package = "@opencode/ai/providers/xai"
          p.activation = "enabled"
        })
      })

      yield* config.setEntries([
        new Document({
          type: "document",
          info: decodeConfig({
            providers: {
              openai: { baseURL: "https://proxy.example.com/openai" },
              xai: { baseURL: "https://proxy.example.com/grok" },
            },
          }),
        }),
      ])

      yield* OpenAIPlugin.effect(yield* PluginHost.make(plugin, "test"))
      yield* XAIPlugin.effect(yield* PluginHost.make(plugin, "test"))
      yield* ConfigProviderPlugin.Plugin.effect(yield* PluginHost.make(plugin, "test"))
      yield* drain

      expect((yield* providers.get(Provider.ID.openai))?.settings?.transport).toBe("http")
      expect((yield* providers.get(Provider.ID.make("xai")))?.settings?.transport).toBe("http")

      // Explicit transport: "websocket" is still respected
      yield* config.setEntries([
        new Document({
          type: "document",
          info: decodeConfig({
            providers: {
              openai: {
                baseURL: "https://proxy.example.com/openai",
                settings: { transport: "websocket" },
              },
            },
          }),
        }),
      ])
      yield* bus.publish(Event.Updated, {})
      yield* drain
      expect((yield* providers.get(Provider.ID.openai))?.settings?.transport).toBe("websocket")
    }),
  )

  it.effect("forwards provider and credential-store headers on OpenRouter /models/user discovery", () =>
    withEnv({ OPENROUTER_API_KEY: undefined }, () =>
      Effect.gen(function* () {
        const providers = yield* Provider.Service
        const integrations = yield* Integration.Service
        const credentials = yield* Credential.Service
        const plugin = yield* Plugin.Service

        yield* integrations.transform((editor) => {
          editor.method.update({ integrationID: Integration.ID.make("openrouter"), method: { type: "key" } })
        })
        yield* providers.transform((editor) => {
          editor.update(Provider.ID.openrouter, (p) => {
            p.package = "@opencode/ai/providers/openrouter"
            p.integrationID = Integration.ID.make("openrouter")
          })
          editor.models.update(Provider.ID.openrouter, Model.ID.make("anthropic/claude-sonnet-4-6"), () => {})
        })
        yield* credentials.create({
          integrationID: Integration.ID.make("openrouter"),
          value: Credential.Key.make({ type: "key", key: "or-user-key" }),
        })
        const hooks = createConfigStoreCredentialHooks(credentials)
        yield* Effect.promise(() =>
          hooks.secretHeaders!.set("openrouter", { "cf-aig-authorization": "Bearer or-gw-token" }),
        )

        const requests: HttpClientRequest.HttpClientRequest[] = []
        const http = HttpClient.make((request) =>
          Effect.sync(() => {
            requests.push(request)
            return HttpClientResponse.fromWeb(
              request,
              Response.json({ data: [{ id: "anthropic/claude-sonnet-4-6" }] }),
            )
          }),
        )

        const config = Config.Service.of({
          ...(yield* Config.Service),
          entries: () =>
            Effect.succeed([
              new Document({
                type: "document",
                info: decodeConfig({
                  providers: {
                    openrouter: {
                      baseURL: "https://proxy.example.com/openrouter",
                      headers: { "x-tenant": "novels" },
                    },
                  },
                }),
              }),
            ]),
        })

        yield* OpenRouterPlugin.effect(yield* PluginHost.make(plugin, "test")).pipe(
          Effect.provideService(HttpClient.HttpClient, http),
          Effect.provideService(Config.Service, config),
        )
        yield* drain

        expect(requests).toHaveLength(1)
        expect(requests[0]?.url).toBe("https://proxy.example.com/openrouter/models/user?output_modalities=all")
        expect(requests[0]?.headers).toMatchObject({
          authorization: "Bearer or-user-key",
          "cf-aig-authorization": "Bearer or-gw-token",
          "x-tenant": "novels",
        })
      }),
    ),
  )

  test("resolveGatewayProvider respects applyImplicitTemplate: false without breaking default template resolution", () => {
    const withImplicit = resolveGatewayProvider("deepseek", { headers: { "x-a": "1" } })
    expect(withImplicit.template).toBe("deepseek")
    expect(withImplicit.baseURL).toBe("https://api.deepseek.com/v1")

    const withoutImplicit = resolveGatewayProvider(
      "deepseek",
      { headers: { "x-a": "1" } },
      { applyImplicitTemplate: false },
    )
    expect(withoutImplicit.template).toBeUndefined()
    expect(withoutImplicit.baseURL).toBeUndefined()
  })
})
