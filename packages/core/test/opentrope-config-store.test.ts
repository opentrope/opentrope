import { afterEach, describe, expect, test } from "bun:test"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import {
  OpenTropeGatewayPlugin,
  deleteConfiguredPresetBinding,
  deleteConfiguredProvider,
  getConfiguredSlots,
  getOpenTropeSettings,
  listConfiguredPresetBindings,
  listConfiguredProviders,
  migratePlaintextProviderKeys,
  probeProviderEndpoint,
  resolveConfigFilePath,
  updateConfiguredSlots,
  updateOpenTropeSettings,
  upsertConfiguredPresetBinding,
  upsertConfiguredProvider,
} from "../src/opentrope.js"
import { Effect } from "effect"
import { host } from "./plugin/host.js"

const tempDirs: string[] = []
const prevConfigEnv = process.env.OPENTROPE_CONFIG_DIR

function setupIsolatedDirs(): { readonly globalDir: string; readonly projectDir: string } {
  const globalDir = fs.mkdtempSync(path.join(os.tmpdir(), "ot-cfg-global-"))
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "ot-cfg-proj-"))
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

describe("OpenTropeConfigStore — JSONC preservation, secret boundaries, probe, slots & settings", () => {
  test("preserves JSONC comments, rejects plaintext secrets in both global and project scope, and migrates legacy keys", async () => {
    const { globalDir, projectDir } = setupIsolatedDirs()
    const globalJsonc = path.join(globalDir, "opentrope.jsonc")
    fs.writeFileSync(
      globalJsonc,
      `{\n  // Global user comment must survive writes\n  "model": "deepseek/deepseek-chat"\n}\n`,
      "utf-8",
    )

    expect(resolveConfigFilePath("global", projectDir)).toBe(globalJsonc)

    // Global scope MUST also reject plaintext apiKey (keys live in credential store or {env:VAR})
    await expect(
      upsertConfiguredProvider({
        dir: projectDir,
        scope: "global",
        id: "custom-relay",
        template: "newapi",
        protocol: "openai-compatible",
        baseURL: "https://relay.example.com/v1",
        apiKey: "sk-global-test-secret-1234",
      }),
    ).rejects.toThrow(/\{env:VAR_NAME\}/)

    const afterGlobal = await upsertConfiguredProvider({
      dir: projectDir,
      scope: "global",
      id: "custom-relay",
      template: "newapi",
      protocol: "openai-compatible",
      baseURL: "https://relay.example.com/v1",
      apiKey: "{env:GLOBAL_RELAY_KEY}",
      models: [{ id: "glm-5", name: "GLM-5 Relay" }],
    })
    const savedGlobalText = fs.readFileSync(globalJsonc, "utf-8")
    expect(savedGlobalText).toContain("// Global user comment must survive writes")
    expect(savedGlobalText).toContain('"custom-relay"')
    expect(afterGlobal.providers.some((p) => p.id === "custom-relay" && p.scope === "global" && p.hasApiKey)).toBe(true)

    // Legacy plaintext key detection and migration
    fs.writeFileSync(
      globalJsonc,
      `{\n  // Global user comment must survive writes\n  "providers": {\n    "legacy-relay": { "protocol": "openai-compatible", "baseURL": "https://legacy.example.com/v1", "apiKey": "sk-legacy-plain-9999" }\n  }\n}\n`,
      "utf-8",
    )
    const detected = await listConfiguredProviders({ dir: projectDir })
    expect(detected.plaintextKeyProviders?.map((p) => p.id)).toEqual(["legacy-relay"])
    const storedCreds: Array<{ providerId: string; apiKey: string }> = []
    const migrated = await migratePlaintextProviderKeys(
      { dir: projectDir, mode: "credential" },
      {
        storeCredential: async (input) => {
          storedCreds.push({ providerId: input.providerId, apiKey: input.apiKey })
        },
      },
    )
    expect(storedCreds).toEqual([{ providerId: "legacy-relay", apiKey: "sk-legacy-plain-9999" }])
    expect(migrated.migrated.length).toBe(1)
    expect(migrated.providers.plaintextKeyProviders).toBeUndefined()
    expect(fs.readFileSync(globalJsonc, "utf-8")).not.toContain("sk-legacy-plain-9999")
    expect(fs.readFileSync(globalJsonc, "utf-8")).toContain("// Global user comment must survive writes")

    // Project scope MUST reject plaintext apiKey & secret headers
    await expect(
      upsertConfiguredProvider({
        dir: projectDir,
        scope: "project",
        id: "proj-relay",
        protocol: "openai-compatible",
        baseURL: "https://proj.example.com/v1",
        apiKey: "sk-plaintext-leak",
      }),
    ).rejects.toThrow(/\{env:VAR_NAME\}/)

    // Project scope accepts {env:VAR_NAME} references
    const afterProj = await upsertConfiguredProvider({
      dir: projectDir,
      scope: "project",
      id: "proj-relay",
      protocol: "anthropic",
      baseURL: "https://proj.example.com",
      apiKey: "{env:PROJ_RELAY_KEY}",
      models: [{ id: "claude-sonnet-4-5" }],
    })
    expect(afterProj.providers.find((p) => p.id === "proj-relay")?.apiKeyHint).toBe("{env:PROJ_RELAY_KEY}")

    const afterDelete = await deleteConfiguredProvider({
      dir: projectDir,
      scope: "global",
      id: "legacy-relay",
    })
    expect(afterDelete.providers.some((p) => p.id === "legacy-relay")).toBe(false)
    expect(fs.readFileSync(globalJsonc, "utf-8")).toContain("// Global user comment must survive writes")
  })

  test("probes OpenAI-compatible & Google endpoints, parses models, and redacts API secrets on failure", async () => {
    const seenUrls: string[] = []
    const mockFetch: typeof globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
      seenUrls.push(url)
      if (url.endsWith("/v1/models")) {
        expect((init?.headers as Record<string, string>)?.Authorization).toBe("Bearer secret-token-9999")
        return Response.json({
          data: [{ id: "deepseek-chat" }, { id: "glm-5" }],
        })
      }
      if (url.includes("/v1beta/models")) {
        return new Response(
          JSON.stringify({ error: { message: "Unauthorized key secret-token-9999" } }),
          { status: 401, statusText: "Unauthorized" },
        )
      }
      return new Response("Not found", { status: 404 })
    }) as typeof globalThis.fetch

    const okProbe = await probeProviderEndpoint(
      {
        protocol: "openai-compatible",
        baseURL: "https://relay.example.com",
        apiKey: "secret-token-9999",
      },
      mockFetch,
    )
    expect(okProbe.ok).toBe(true)
    expect(okProbe.endpointUrl).toBe("https://relay.example.com/v1/models")
    expect(okProbe.models.map((m) => m.id)).toEqual(["deepseek-chat", "glm-5"])

    const failProbe = await probeProviderEndpoint(
      {
        protocol: "google",
        baseURL: "https://gemini.example.com",
        apiKey: "secret-token-9999",
      },
      mockFetch,
    )
    expect(failProbe.ok).toBe(false)
    expect(failProbe.error).not.toContain("secret-token-9999")
    expect(failProbe.error).toContain("***")
    expect(seenUrls.length).toBe(2)
  })

  test("manages 3-tier slots, preset bindings, settings, and attaches Form fields in OpenTropeGatewayPlugin", async () => {
    const { projectDir } = setupIsolatedDirs()
    const presetDir = path.join(projectDir, "设定", "预设")
    fs.mkdirSync(presetDir, { recursive: true })
    const presetFile = path.join(presetDir, "demo.preset.json")
    fs.writeFileSync(presetFile, JSON.stringify({ name: "DemoPreset", prompts: [] }), "utf-8")

    const slotsRes = await updateConfiguredSlots({
      dir: projectDir,
      scope: "global",
      models: { main: "deepseek/deepseek-chat", planner: "deepseek/deepseek-reasoner" },
    })
    expect(slotsRes.effectiveSlots.main).toBe("deepseek/deepseek-chat")
    expect(slotsRes.preview.find((r) => r.agentId === "write")?.modelKey).toBe("deepseek/deepseek-chat")
    expect(slotsRes.preview.find((r) => r.agentId === "consistency-checker")?.resolvedFrom).toBe("planner")

    const projectSlotRes = await getConfiguredSlots({ dir: projectDir })
    expect(projectSlotRes.effectiveSlots.planner).toBe("deepseek/deepseek-reasoner")

    const addedBinding = await upsertConfiguredPresetBinding({
      dir: projectDir,
      scope: "project",
      binding: { provider_id: "deepseek", model_glob: "*chat*", preset: presetFile },
    })
    expect(addedBinding.bindings.length).toBe(1)
    expect(addedBinding.availablePresets.length).toBe(1)

    const afterRemoveBinding = await deleteConfiguredPresetBinding({ dir: projectDir, scope: "project", index: 0 })
    expect(afterRemoveBinding.bindings.length).toBe(0)

    const updatedSettings = await updateOpenTropeSettings({
      dir: projectDir,
      scope: "global",
      build_preset: "light",
      locale: "zh",
      settlement: "inline-only",
      experimental: { subscription_logins: true },
    })
    expect(updatedSettings.effective).toEqual({
      build_preset: "light",
      locale: "zh",
      settlement: "inline-only",
      desktop_html_sandbox: false,
      experimental: { subscription_logins: true },
    })
    expect((await getOpenTropeSettings({ dir: projectDir })).effective.build_preset).toBe("light")
    expect((await getOpenTropeSettings({ dir: projectDir })).effective.settlement).toBe("inline-only")
    expect((await listConfiguredProviders({ dir: projectDir })).templates.length).toBe(7)
    expect((await listConfiguredPresetBindings({ dir: projectDir })).bindings.length).toBe(0)

    // Verify OpenTropeGatewayPlugin attaches baseURL + protocol Form fields on template key methods
    const methods: Array<{ integrationID: string; type: string; hasForm: boolean }> = []
    const base = host()
    await Effect.runPromise(
      Effect.scoped(
        OpenTropeGatewayPlugin.effect(
          host({
            integration: {
              ...base.integration,
              connection: {
                ...base.integration.connection,
                active: () => Effect.succeed(undefined),
                resolve: () => Effect.succeed(undefined),
                status: () => Effect.succeed(undefined),
              },
              transform: (cb) => {
                cb({
                  list: () => [],
                  get: () => undefined,
                  update: () => {},
                  remove: () => {},
                  method: {
                    list: () => [],
                    update: (input) => {
                      if (input.method.type === "key") {
                        methods.push({
                          integrationID: String(input.integrationID),
                          type: input.method.type,
                          hasForm: Boolean(input.method.form && input.method.form.length >= 2),
                        })
                      }
                    },
                    remove: () => {},
                  },
                })
                return Effect.succeed({ dispose: Effect.void })
              },
            },
            provider: {
              ...base.provider,
              transform: () => Effect.succeed({ dispose: Effect.void }),
            },
          }),
        ),
      ),
    )
    expect(methods.length).toBe(7)
    expect(methods.every((m) => m.hasForm)).toBe(true)
  })

  test("supports replaceModels: true for per-model deletion, modelID mapping updates, and modelMap round-trips", async () => {
    const { globalDir, projectDir } = setupIsolatedDirs()
    const globalJsonc = path.join(globalDir, "opentrope.jsonc")
    fs.writeFileSync(
      globalJsonc,
      JSON.stringify(
        {
          providers: {
            "custom-gw": {
              protocol: "openai-compatible",
              baseURL: "https://relay.example.com/v1",
              models: {
                "writer-main": {
                  name: "Writer Main",
                  modelID: "upstream-old-v1",
                  limit: { context: 128000, output: 8192 },
                },
                "planner-aux": {
                  name: "Planner Aux",
                  modelID: "upstream-planner",
                },
              },
              modelMap: {
                "legacy-alias": "upstream-legacy",
              },
            },
          },
        },
        null,
        2,
      ) + "\n",
      "utf-8",
    )

    // GET round-trips both model.modelID and modelMap
    const initial = await listConfiguredProviders({ dir: projectDir })
    const initialGw = initial.providers.find((p) => p.id === "custom-gw" && p.scope === "global")
    expect(initialGw?.models).toEqual([
      { id: "writer-main", name: "Writer Main", modelID: "upstream-old-v1" },
      { id: "planner-aux", name: "Planner Aux", modelID: "upstream-planner" },
    ])
    expect(initialGw?.modelMap).toEqual({ "legacy-alias": "upstream-legacy" })

    // replaceModels: true deletes "planner-aux", updates "writer-main" modelID, preserves limit, and updates modelMap
    const replaced = await upsertConfiguredProvider({
      dir: projectDir,
      scope: "global",
      id: "custom-gw",
      protocol: "openai-compatible",
      baseURL: "https://relay.example.com/v1",
      replaceModels: true,
      models: [{ id: "writer-main", name: "Writer Main", modelID: "upstream-new-v2" }],
      modelMap: { "fast-alias": "upstream-fast-v2" },
    })
    const afterReplace = replaced.providers.find((p) => p.id === "custom-gw" && p.scope === "global")
    expect(afterReplace?.models).toEqual([{ id: "writer-main", name: "Writer Main", modelID: "upstream-new-v2" }])
    expect(afterReplace?.modelMap).toEqual({ "fast-alias": "upstream-fast-v2" })

    const diskAfterReplace = JSON.parse(fs.readFileSync(globalJsonc, "utf-8")) as {
      providers: Record<string, { models?: Record<string, Record<string, unknown>>; modelMap?: Record<string, string> }>
    }
    expect(diskAfterReplace.providers["custom-gw"]?.models?.["planner-aux"]).toBeUndefined()
    expect(diskAfterReplace.providers["custom-gw"]?.models?.["writer-main"]?.modelID).toBe("upstream-new-v2")
    expect(diskAfterReplace.providers["custom-gw"]?.models?.["writer-main"]?.limit).toEqual({
      context: 128000,
      output: 8192,
    })

    // Clearing modelID on an existing model removes modelID cleanly
    const clearedMapping = await upsertConfiguredProvider({
      dir: projectDir,
      scope: "global",
      id: "custom-gw",
      protocol: "openai-compatible",
      baseURL: "https://relay.example.com/v1",
      replaceModels: true,
      models: [{ id: "writer-main", name: "Writer Main" }],
      modelMap: {},
    })
    const afterClearMap = clearedMapping.providers.find((p) => p.id === "custom-gw" && p.scope === "global")
    expect(afterClearMap?.models).toEqual([{ id: "writer-main", name: "Writer Main" }])
    expect(afterClearMap?.modelMap).toBeUndefined()

    // replaceModels: true with empty models removes the models section completely
    const emptied = await upsertConfiguredProvider({
      dir: projectDir,
      scope: "global",
      id: "custom-gw",
      protocol: "openai-compatible",
      baseURL: "https://relay.example.com/v1",
      replaceModels: true,
      models: [],
    })
    const afterEmpty = emptied.providers.find((p) => p.id === "custom-gw" && p.scope === "global")
    expect(afterEmpty?.models).toEqual([])
    const diskAfterEmpty = JSON.parse(fs.readFileSync(globalJsonc, "utf-8")) as {
      providers: Record<string, { models?: Record<string, unknown> }>
    }
    expect(diskAfterEmpty.providers["custom-gw"]?.models).toBeUndefined()
  })
})
