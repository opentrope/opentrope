import { describe, expect, test } from "bun:test"
import { Effect, Option } from "effect"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { AssistantMessage, SystemPart, TextPart, UserMessage } from "@opencode/ai/effect"
import { Config } from "../src/config.js"
import { ConfigDiscovery } from "../src/config/discovery.js"
import { ConfigNormalize } from "../src/config/normalize.js"
import {
  matchPresetBinding,
  mergeOpenTropeConfig,
  resolveModelSlot,
  resolveSlotForAgent,
} from "../src/opentrope/slots.js"
import {
  applyCreativeTurnToSessionContext,
  createOpenTropeHookBus,
  PRIMARY_MODE_SPECS,
  resolvePrimaryMode,
  type MutableSessionHookView,
} from "../src/opentrope/hooks.js"

describe("OpenTrope Config Loading & Discovery", () => {
  test("uses isolated opentrope.json(c) active config names and separates legacy opencode names", () => {
    expect(ConfigDiscovery.names).toEqual(["opentrope.json", "opentrope.jsonc"])
    expect(ConfigDiscovery.legacyNames).toEqual(["opencode.json", "opencode.jsonc"])
  })

  test("parses opentrope.jsonc with 3-tier model slots, preset bindings, and custom gateway providers", () => {
    const raw = `{
      // OpenTrope project configuration
      "model": "deepseek/deepseek-chat",
      "providers": {
        "my-relay": {
          "template": "newapi",
          "baseURL": "https://relay.example.com/v1",
          "headers": { "X-Client": "opentrope" },
          "modelMap": { "claude-main": "claude-sonnet-4-5-20250929" }
        }
      },
      "opentrope": {
        "mode": "write",
        "models": {
          "main": "my-relay/claude-main",
          "planner": "deepseek/deepseek-reasoner",
          "logistics": "siliconflow/Qwen/Qwen2.5-72B-Instruct"
        },
        "preset_bindings": [
          {
            "provider_id": "my-relay",
            "model_glob": "*claude*",
            "preset": "设定/预设/claude-novel.preset.json",
            "overlay": {
              "write": { "anti_impersonation": false, "choice_buttons": false },
              "tavern": { "anti_impersonation": true }
            }
          },
          {
            "provider_id": "my-relay",
            "model_glob": "*gemini*",
            "preset": "设定/预设/gemini-theater.preset.json"
          }
        ],
        "stream_to_disk": {
          "enabled": true,
          "strip_host_tools": true,
          "clamp_tool_turn_temperature": 0.6,
          "strip_prefill_on_tool_turns": true
        }
      }
    }`

    const parsed = Config.parseInline(raw)
    expect(Option.isSome(parsed)).toBe(true)
    const doc = Option.getOrThrow(parsed)

    expect(doc.info.opentrope?.mode).toBe("write")
    expect(String(doc.info.opentrope?.models?.main?.providerID)).toBe("my-relay")
    expect(String(doc.info.opentrope?.models?.main?.model)).toBe("claude-main")
    expect(String(doc.info.opentrope?.models?.planner?.providerID)).toBe("deepseek")
    expect(String(doc.info.opentrope?.models?.planner?.model)).toBe("deepseek-reasoner")
    expect(String(doc.info.opentrope?.models?.logistics?.providerID)).toBe("siliconflow")
    expect(String(doc.info.opentrope?.models?.logistics?.model)).toBe("Qwen/Qwen2.5-72B-Instruct")
    expect(doc.info.opentrope?.preset_bindings?.length).toBe(2)
    expect(doc.info.opentrope?.stream_to_disk?.clamp_tool_turn_temperature).toBe(0.6)
    expect(doc.info.providers?.["my-relay"]?.template).toBe("newapi")
    expect(doc.info.providers?.["my-relay"]?.baseURL).toBe("https://relay.example.com/v1")
    expect(doc.info.providers?.["my-relay"]?.modelMap).toEqual({
      "claude-main": "claude-sonnet-4-5-20250929",
    })
  })

  test("normalizes legacy opencode.json fallback cleanly alongside opentrope overrides", () => {
    const legacy = ConfigNormalize.normalize({ model: "deepseek/deepseek-chat" })
    expect(legacy.type).toBe("normalized")
    const legacyDoc = Option.getOrThrow(Config.parseInline(JSON.stringify({ model: "deepseek/deepseek-chat" })))
    const otDoc = Option.getOrThrow(
      Config.parseInline(
        JSON.stringify({
          opentrope: {
            mode: "tavern",
            models: { main: "zhipu-coding-plan/glm-4.7" },
          },
        }),
      ),
    )
    const merged = mergeOpenTropeConfig([legacyDoc, otDoc])
    expect(merged.mode).toBe("tavern")
    expect(merged.models.main).toEqual({ providerID: "zhipu-coding-plan", model: "glm-4.7" })
    expect(merged.stream_to_disk.enabled).toBe(true)
  })

  test("discovers ONLY .opentrope/ and opentrope.json(c) from disk and ignores .opencode/ and opencode.json", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "opentrope-disc-"))
    try {
      await fs.mkdir(path.join(tmpRoot, ".opencode"), { recursive: true })
      await fs.mkdir(path.join(tmpRoot, ".opentrope"), { recursive: true })
      await fs.writeFile(path.join(tmpRoot, "opencode.json"), "{}")
      await fs.writeFile(path.join(tmpRoot, "opentrope.jsonc"), "{}")

      const { FSUtil } = await import("@opencode/util/fs-util")
      const { Global } = await import("@opencode/util/global")
      const { Location } = await import("../src/location.js")
      const { Project } = await import("../src/project.js")
      const { Workspace } = await import("../src/workspace.js")
      const { AbsolutePath } = await import("../src/schema.js")
      const { NodeServices } = await import("@effect/platform-node")
      const { Layer } = await import("effect")

      const globalLayer = Global.layerWith({
        home: tmpRoot,
        config: path.join(tmpRoot, ".global-config"),
        data: path.join(tmpRoot, ".global-data"),
        cache: path.join(tmpRoot, ".global-cache"),
        state: path.join(tmpRoot, ".global-state"),
        tmp: path.join(tmpRoot, ".global-tmp"),
      })
      const locationLayer = Layer.succeed(Location.Service, {
        directory: AbsolutePath.make(tmpRoot),
        workspaceID: Workspace.ID.make("wrk_test"),
        project: {
          id: Project.ID.make("proj_test"),
          directory: AbsolutePath.make(tmpRoot),
          canonical: AbsolutePath.make(tmpRoot),
        },
      })
      const envLayer = Layer.mergeAll(
        NodeServices.layer,
        FSUtil.layer.pipe(Layer.provide(NodeServices.layer)),
        globalLayer,
        locationLayer,
      )

      const sources = await Effect.runPromise(
        ConfigDiscovery.discover({ global: false, system: false }).pipe(Effect.provide(envLayer)),
      )

      const directBasenames = sources.direct.filter((p) => p.startsWith(tmpRoot)).map((p) => path.basename(p))
      expect(directBasenames).toEqual(["opentrope.json", "opentrope.jsonc"])
      expect(directBasenames).not.toContain("opencode.json")

      const projectDirs = sources.project
        .filter((item) => item.present && item.path.startsWith(tmpRoot))
        .map((item) => path.basename(item.path))
      expect(projectDirs).toEqual([".opentrope"])
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true })
    }
  })
})

describe("OpenTrope 3-tier Model Slots & Preset Bindings", () => {
  test("resolves main, planner, and logistics slots with fallback chains", () => {
    const fullConfig = {
      model: { providerID: "deepseek", model: "deepseek-chat" },
      opentrope: {
        models: {
          main: { providerID: "newapi", model: "claude-sonnet-4-5" },
          planner: { providerID: "deepseek", model: "deepseek-reasoner" },
          logistics: { providerID: "siliconflow", model: "Qwen/Qwen2.5-72B-Instruct" },
        },
      },
    }

    expect(resolveModelSlot(fullConfig, "main")?.selection).toEqual({
      providerID: "newapi",
      model: "claude-sonnet-4-5",
    })
    expect(resolveModelSlot(fullConfig, "planner")?.selection).toEqual({
      providerID: "deepseek",
      model: "deepseek-reasoner",
    })
    expect(resolveModelSlot(fullConfig, "logistics")?.selection).toEqual({
      providerID: "siliconflow",
      model: "Qwen/Qwen2.5-72B-Instruct",
    })

    // Agent-to-slot routing
    expect(resolveSlotForAgent(fullConfig, "narrative-writer")?.resolvedFrom).toBe("main")
    expect(resolveSlotForAgent(fullConfig, "story-architect")?.resolvedFrom).toBe("planner")
    expect(resolveSlotForAgent(fullConfig, "consistency-checker")?.resolvedFrom).toBe("logistics")

    // Fallback: logistics falls back to planner -> main -> default_model
    const mainOnly = {
      model: { providerID: "deepseek", model: "deepseek-chat" },
      opentrope: { models: { main: { providerID: "newapi", model: "gemini-2.5-pro" } } },
    }
    const logisticsFallback = resolveModelSlot(mainOnly, "logistics")
    expect(logisticsFallback?.resolvedFrom).toBe("main")
    expect(logisticsFallback?.selection.model).toBe("gemini-2.5-pro")

    // Fallback to top-level config.model when no slot configured
    const defaultOnly = { model: { providerID: "deepseek", model: "deepseek-chat" } }
    expect(resolveModelSlot(defaultOnly, "planner")?.resolvedFrom).toBe("default_model")
  })

  test("matches concurrent (provider_id, model_glob) preset bindings by specificity and priority", () => {
    const bindings = [
      { provider_id: "*", model_glob: "*", preset: "generic.preset.json" },
      { provider_id: "newapi", model_glob: "*gemini*", preset: "gemini-2.0-temp.preset.json" },
      { provider_id: "newapi", model_glob: "*glm*", preset: "glm-0.98-temp.preset.json" },
      { provider_id: "newapi", model_glob: "*claude*", preset: "claude-prose.preset.json" },
      { provider_id: "newapi", model_glob: "gemini-2.5-pro", preset: "gemini-2.5-exact.preset.json" },
      { provider_id: "newapi", model_glob: "*deepseek*", preset: "disabled.preset.json", enabled: false },
    ]

    expect(matchPresetBinding(bindings, "newapi", "gemini-2.5-flash")?.preset).toBe("gemini-2.0-temp.preset.json")
    expect(matchPresetBinding(bindings, "newapi", "gemini-2.5-pro")?.preset).toBe("gemini-2.5-exact.preset.json")
    expect(matchPresetBinding(bindings, "newapi", "glm-4.7")?.preset).toBe("glm-0.98-temp.preset.json")
    expect(matchPresetBinding(bindings, "newapi", "anthropic/claude-sonnet-4-5")?.preset).toBe(
      "claude-prose.preset.json",
    )
    // Disabled binding falls through to wildcard
    expect(matchPresetBinding(bindings, "newapi", "deepseek-v3")?.preset).toBe("generic.preset.json")
  })
})

describe("OpenTrope Primary Modes & Stream-to-Disk Hook Seams", () => {
  test("defines plan / write / tavern primary modes with 正文/ read-only protection on plan", () => {
    expect(resolvePrimaryMode("plan")?.readOnlyGlobs).toContain("正文/**")
    expect(resolvePrimaryMode("plan")?.writableGlobs).toContain("设定/**")
    expect(resolvePrimaryMode("write")?.supportsStreamToDisk).toBe(true)
    expect(resolvePrimaryMode("tavern")?.usesCowBranch).toBe(true)
    expect(PRIMARY_MODE_SPECS.tavern.readOnlyGlobs).toContain("正文/**")
  })

  test("unmounts host write/edit/patch tools in Stream-to-Disk mode and converges tool-calling turns", async () => {
    const bus = createOpenTropeHookBus()
    const unregister = bus.register("test-story-core", {
      beforeCreativeGeneration: (ctx) =>
        ctx.agentID === "narrative-writer"
          ? {
              streamToDisk: true,
              unmountHostTools: true,
              system: ["Assembled novel preset prompt"],
              samplingOverrides: { temperature: 1.85, topP: 0.95 },
            }
          : { streamToDisk: false },
    })

    const creativeCtx: MutableSessionHookView = {
      system: [SystemPart.make("default")],
      messages: [
        UserMessage.make({ role: "user", content: [TextPart.make("Write chapter 1")] }),
        AssistantMessage.make({ role: "assistant", content: [TextPart.make("第一章 雨夜\n")] }),
      ],
      tools: {
        read: { description: "read", input: {} },
        write: { description: "write", input: {} },
        edit: { description: "edit", input: {} },
        patch: { description: "patch", input: {} },
      },
      options: { temperature: 0.5 },
    }

    const creativeDirective = await bus.runBeforeCreativeGeneration({
      sessionID: "ses_1",
      agentID: "narrative-writer",
      mode: "write",
      providerID: "newapi",
      modelID: "gemini-2.5-pro",
      hasHostTools: true,
    })
    expect(creativeDirective?.streamToDisk).toBe(true)
    applyCreativeTurnToSessionContext(creativeCtx, creativeDirective!)

    // Host file mutation tools unmounted; preset high temperature & trailing assistant prefill preserved!
    expect(Object.keys(creativeCtx.tools)).toEqual(["read"])
    expect(creativeCtx.options.temperature).toBe(1.85)
    expect(creativeCtx.messages.at(-1)?.role).toBe("assistant")
    expect(creativeCtx.system.map((s) => s.text)).toEqual(["Assembled novel preset prompt"])

    // Now test tool-calling turn convergence: clamps high temperature & strips trailing assistant prefill
    const toolCtx: MutableSessionHookView = {
      system: [SystemPart.make("explorer")],
      messages: [
        UserMessage.make({ role: "user", content: [TextPart.make("Find foreshadowing references")] }),
        AssistantMessage.make({ role: "assistant", content: [TextPart.make("Prefill that would break tool calling")] }),
      ],
      tools: {
        read: { description: "read", input: {} },
        grep: { description: "grep", input: {} },
      },
      options: { temperature: 2.0 },
    }
    const toolDirective = await bus.runBeforeCreativeGeneration({
      sessionID: "ses_2",
      agentID: "story-explorer",
      mode: "plan",
      providerID: "newapi",
      modelID: "gemini-2.5-pro",
      hasHostTools: true,
    })
    applyCreativeTurnToSessionContext(toolCtx, toolDirective!, {
      clamp_tool_turn_temperature: 0.6,
      strip_prefill_on_tool_turns: true,
    })

    expect(Object.keys(toolCtx.tools)).toEqual(["read", "grep"])
    expect(toolCtx.options.temperature).toBe(0.6)
    expect(toolCtx.messages.length).toBe(1)
    expect(toolCtx.messages[0]?.role).toBe("user")

    unregister()
    expect(bus.list()).toEqual([])
  })

  test("merges global subscription_logins, build_preset, and locale without project mode shadowing", () => {
    const globalDoc = Option.getOrThrow(
      Config.parseInline(
        JSON.stringify({
          opentrope: {
            mode: "plan",
            build_preset: "light",
            locale: "zh",
            experimental: { subscription_logins: true },
          },
        }),
      ),
    )
    const projectDoc = Option.getOrThrow(
      Config.parseInline(
        JSON.stringify({
          opentrope: {
            mode: "write",
          },
        }),
      ),
    )
    const merged = mergeOpenTropeConfig([globalDoc, projectDoc])
    expect(merged.mode).toBe("write")
    expect(merged.build_preset).toBe("light")
    expect(merged.locale).toBe("zh")
    expect(merged.experimental.subscription_logins).toBe(true)

    const defaults = mergeOpenTropeConfig([])
    expect(defaults.build_preset).toBe("off")
    expect(defaults.locale).toBe("en")
    expect(defaults.experimental.subscription_logins).toBe(false)
  })
})
