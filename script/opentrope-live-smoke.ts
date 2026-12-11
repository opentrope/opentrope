#!/usr/bin/env bun
/**
 * OpenTrope Real 3-Protocol Live Gateway Smoke Runner (W6)
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Reads ONLY environment variables:
 *   - OPENTROPE_TEST_BASE_URL   (root URL without `/v1`; auto-appends `/v1`, `/v1/responses`, `/v1beta`)
 *   - OPENTROPE_TEST_API_KEY    (strictly runtime env; NEVER printed, logged, or written to disk)
 *   - OPENTROPE_TEST_MODEL_MAIN (default: `glm-5`)
 *   - OPENTROPE_TEST_MODEL_FAST (default: `gemini-flash-latest`)
 *
 * Exercises OpenTrope's real wired runtime (`OpenCodeLlmAdapter` + `StreamToDiskPipeline` +
 * `ScopedPromptAssembler` + `StoryStateStore` + Logistics variable settlement & plot summary)
 * across all 3 protocols:
 *   1. OpenAI Chat Completions (`/v1`)           -> `test-openai/<MAIN>`
 *   2. OpenAI Responses        (`/v1/responses`) -> `test-responses/<MAIN>`
 *   3. Google Gemini           (`/v1beta`)       -> `test-gemini/<FAST>`
 */

import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import {
  createOpenCodeLlmAdapter,
  formatModelKey,
  normalizeProtocolBaseURL,
  parseModelKey,
  type OpenCodeProviderEndpoint,
} from "../packages/core/src/opentrope.ts"
import {
  ConcurrentPresetRouter,
  ScopedPromptAssembler,
  StreamToDiskPipeline,
  createStoryStateBridge,
  createTavernCompatBridge,
  type CharacterCardV3Document,
  type TavernPresetDocument,
} from "../packages/story-core/src/index.ts"
import { StoryStateStore, createDefaultNovelSchema } from "../packages/story-state/src/index.ts"

// ---------------------------------------------------------------------------
// Security: Secret Redaction & Env Resolution
// ---------------------------------------------------------------------------

export function redactSecret(input: string, secret: string): string {
  let out = input
  if (secret && secret.length >= 4) {
    out = out.split(secret).join("[REDACTED]")
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [REDACTED]")
  out = out.replace(/(x-goog-api-key\s*[:=]\s*)([^\s,;]+)/gi, "$1[REDACTED]")
  out = out.replace(/([?&]key=)([^&\s]+)/gi, "$1[REDACTED]")
  return out
}

export interface LiveSmokeEnvConfig {
  readonly rootBaseUrl: string
  readonly openaiChatBaseUrl: string
  readonly openaiResponsesBaseUrl: string
  readonly geminiBaseUrl: string
  readonly apiKey: string
  readonly mainModel: string
  readonly fastModel: string
}

export function normalizeGatewayRootUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "")
  if (!trimmed) {
    throw new Error("OPENTROPE_TEST_BASE_URL must be a non-empty http(s) URL")
  }
  const parsed = new URL(trimmed)
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported protocol "${parsed.protocol}" in OPENTROPE_TEST_BASE_URL`)
  }
  let pathname = parsed.pathname.replace(/\/+$/, "")
  for (const suffix of ["/v1/responses", "/v1/chat/completions", "/v1beta", "/v1"]) {
    if (pathname.endsWith(suffix)) {
      pathname = pathname.slice(0, -suffix.length)
      break
    }
  }
  return `${parsed.origin}${pathname}`
}

export function resolveLiveSmokeEnv(): LiveSmokeEnvConfig {
  const rawBase = process.env.OPENTROPE_TEST_BASE_URL?.trim()
  const apiKey = process.env.OPENTROPE_TEST_API_KEY?.trim()
  const mainModel = process.env.OPENTROPE_TEST_MODEL_MAIN?.trim() || "glm-5"
  const fastModel = process.env.OPENTROPE_TEST_MODEL_FAST?.trim() || "gemini-flash-latest"

  if (!rawBase) {
    throw new Error("Missing required env var OPENTROPE_TEST_BASE_URL (root relay URL without /v1)")
  }
  if (!apiKey) {
    throw new Error("Missing required env var OPENTROPE_TEST_API_KEY")
  }

  const rootBaseUrl = normalizeGatewayRootUrl(rawBase)
  return {
    rootBaseUrl,
    openaiChatBaseUrl: `${rootBaseUrl}/v1`,
    openaiResponsesBaseUrl: `${rootBaseUrl}/v1/responses`,
    geminiBaseUrl: `${rootBaseUrl}/v1beta`,
    apiKey,
    mainModel,
    fastModel,
  }
}

// ---------------------------------------------------------------------------
// Exponential-Backoff Retry with Jitter (workflow-level safety net)
// ---------------------------------------------------------------------------

export interface WorkflowRetryOptions {
  readonly maxRetries: number
  readonly baseDelayMs: number
  readonly maxDelayMs: number
  readonly jitterRatio: number
  readonly onRetry?: (attempt: number, delayMs: number, reason: string) => void
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

function isRetryableSmokeError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error)
  return /408|425|429|500|502|503|504|520|522|524|529|rate.?limit|too many|quota|overloaded|timeout|timed out|empty|network|fetch failed|econnreset|socket|invalid json|json patch failed|could not locate a json|settlement|0 patches/i.test(
    msg,
  )
}

async function withExponentialBackoff<T>(
  operation: (attempt: number) => Promise<T>,
  options: WorkflowRetryOptions,
): Promise<{ readonly value: T; readonly attempts: number }> {
  let lastError: unknown
  for (let attempt = 1; attempt <= options.maxRetries + 1; attempt += 1) {
    try {
      const value = await operation(attempt)
      return { value, attempts: attempt }
    } catch (error) {
      lastError = error
      if (attempt > options.maxRetries || !isRetryableSmokeError(error)) {
        throw error
      }
      const exp = Math.min(options.maxDelayMs, options.baseDelayMs * 2 ** (attempt - 1))
      const spread = exp * options.jitterRatio
      const delayMs = Math.max(250, Math.round(exp + (Math.random() * 2 - 1) * spread))
      const reason = error instanceof Error ? error.message : String(error)
      options.onRetry?.(attempt, delayMs, reason)
      await sleepMs(delayMs)
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

// ---------------------------------------------------------------------------
// Synthetic Smoke Workspace Assets (Zero External / Proprietary Content)
// ---------------------------------------------------------------------------

function buildSmokePreset(): TavernPresetDocument {
  return {
    name: "OpenTropeLiveSmokePreset",
    temperature: 0.75,
    top_p: 0.92,
    openai_max_tokens: 3072,
    squash_system_messages: false,
    prompts: [
      {
        identifier: "main",
        name: "Live Smoke System",
        role: "system",
        content:
          "你是中文长篇悬疑网文作家。请直接输出精炼、有画面感的中文小说正文（约220字），不要输出多余解释。",
        system_prompt: true,
        enabled: true,
      },
      {
        identifier: "chatHistory",
        name: "Chat History",
        marker: true,
        enabled: true,
      },
    ],
    prompt_order: [
      {
        character_id: 100001,
        order: [
          { identifier: "main", enabled: true },
          { identifier: "chatHistory", enabled: true },
        ],
      },
    ],
    extensions: {
      regex_scripts: [
        {
          id: "smoke-strip-tag",
          scriptName: "Strip smoke watermark",
          findRegex: "/\\[SMOKE_NOISE\\]/g",
          replaceString: "",
          placement: [2],
          disabled: false,
        },
      ],
    },
  }
}

function buildSmokeCard(): CharacterCardV3Document {
  return {
    spec: "chara_card_v3",
    spec_version: "3.0",
    data: {
      name: "温南枝",
      description: "云州钟表行掌柜，沉稳机敏，熟知水门旧案。",
      personality: "冷静寡言，言必有中",
      scenario: "深秋夜雨，主角陆知秋携半枚铜钥抵达白鹭渡口与温南枝碰头。",
      first_mes: "渡口风急，铜灯摇曳。",
      mes_example: "",
    },
  }
}

// ---------------------------------------------------------------------------
// Single-Protocol Live E2E Runner
// ---------------------------------------------------------------------------

interface ProtocolRunSpec {
  readonly id: "openai-chat" | "openai-responses" | "gemini"
  readonly label: string
  readonly protocol: "openai-compatible" | "openai-responses" | "google"
  readonly providerID: string
  readonly modelID: string
  readonly configuredBaseURL: string
  readonly chapterTitle: string
  readonly targetScene: string
}

interface ProtocolRunResult {
  readonly id: ProtocolRunSpec["id"]
  readonly label: string
  readonly modelKey: string
  readonly normalizedBaseURL: string
  readonly passed: boolean
  readonly attempts: number
  readonly adapterRetries: number
  readonly latencyMs: number
  readonly streamedChunks: number
  readonly proseChars: number
  readonly appliedPatches: number
  readonly summaryUpdated: boolean
  readonly updatedScene: string
  readonly error?: string
}

async function runSingleProtocolSmoke(
  spec: ProtocolRunSpec,
  env: LiveSmokeEnvConfig,
  allProviders: Record<string, OpenCodeProviderEndpoint>,
): Promise<ProtocolRunResult> {
  const startedAt = Date.now()
  const modelKey = formatModelKey(spec.providerID, spec.modelID)
  // Validate canonical `providerID/modelID` format
  parseModelKey(modelKey)

  const normalizedBaseURL = normalizeProtocolBaseURL(spec.configuredBaseURL, spec.protocol)
  let adapterRetries = 0

  const adapter = createOpenCodeLlmAdapter({
    providers: allProviders,
    slots: {
      main: formatModelKey("test-openai", env.mainModel),
      planner: formatModelKey("test-responses", env.mainModel),
      logistics: formatModelKey("test-gemini", env.fastModel),
    },
    retry: {
      maxRetries: 5,
      baseDelayMs: 1500,
      maxDelayMs: 30_000,
      jitterRatio: 0.3,
      retryOnEmptyStream: true,
      onRetry: (info) => {
        adapterRetries += 1
        console.warn(
          `  [retry:${spec.id}] attempt ${info.attempt}/${info.maxRetries} in ${info.delayMs}ms — ${redactSecret(info.reason, env.apiKey)}`,
        )
      },
    },
    timeoutMs: 90_000,
  })

  try {
    const { value, attempts } = await withExponentialBackoff(
      async () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `opentrope-live-${spec.id}-`))
        const store = new StoryStateStore({
          projectRoot: tmpDir,
          initialVariables: createDefaultNovelSchema({
            position: {
              volume: 1,
              chapter: 0,
              story_time: "深秋亥初",
              scene: "白鹭渡口",
            },
          }) as unknown as Record<string, never>,
        })

        try {
          const stateBridge = createStoryStateBridge(store)
          const tavernBridge = createTavernCompatBridge()
          const preset = buildSmokePreset()
          const card = buildSmokeCard()

          const router = new ConcurrentPresetRouter({
            bindings: [{ provider_id: spec.providerID, model_glob: "*", preset: "live-smoke" }],
            presets: { "live-smoke": preset },
          })
          const assembler = new ScopedPromptAssembler({
            presetRouter: router,
            storyState: stateBridge,
            tavernCompat: tavernBridge,
          })
          const pipeline = new StreamToDiskPipeline({
            assembler,
            llm: adapter,
            storyState: stateBridge,
            tavernCompat: tavernBridge,
          })

          let streamedChunks = 0
          const chapterPrompt = [
            `请写第1章《${spec.chapterTitle}》的试写短章（200-350字中文小说正文）。`,
            `情节要点：陆知秋在深秋雨夜离开白鹭渡口，来到「${spec.targetScene}」与温南枝接头，出示半枚北闸铜钥并约定次日查探东城水门旧档。`,
            `请在正文末尾附一个状态面板块（用于验证后勤清洗与变量提取）：`,
            `===【状态面板】===`,
            `章节：1`,
            `地点：${spec.targetScene}`,
            `线索：北闸铜钥`,
            `===【结束】===`,
          ].join("\n")

          // Run Logistics settlement on this protocol's provider/model so all 3 protocols
          // verify both streaming chapter generation AND structured JSON Logistics settlement!
          const protocolLogisticsComplete = async (prompt: string): Promise<string> => {
            return adapter.complete({
              providerId: spec.providerID,
              modelId: spec.modelID,
              messages: [
                {
                  role: "system",
                  content: [
                    "You are OpenTrope Logistics Settlement.",
                    "Return ONLY a strict raw JSON object (no markdown fences, no commentary) with keys:",
                    '- "patches": array of valid RFC 6902 JSON Patch ops (at least 2 ops: replace "/position/chapter" with 1 and replace "/position/scene" with the new scene string; if appending to any array use "/-" and NEVER put JSON or braces inside a path).',
                    '- "summary": {"title": string, "text": string, "keyFacts": string[]}.',
                  ].join("\n"),
                },
                { role: "user", content: prompt },
              ],
              sampling: {
                temperature: 0.1,
                max_tokens: 2048,
              },
              hostTools: [],
              metadata: { opentropeSlot: "logistics", modelKey },
            })
          }

          const draft = await pipeline.executeChapterDraft({
            bookRoot: tmpDir,
            chapterNumber: 1,
            chapterTitle: spec.chapterTitle,
            providerId: spec.providerID,
            modelId: spec.modelID,
            characterCard: card,
            userPrompt: chapterPrompt,
            onChunk: (delta) => {
              if (delta.length > 0) streamedChunks += 1
            },
            logisticsComplete: protocolLogisticsComplete,
          })

          if (!fs.existsSync(draft.outputPath)) {
            throw new Error(`Expected chapter file on disk at ${draft.outputPath}`)
          }

          const diskContent = fs.readFileSync(draft.outputPath, "utf-8")
          const proseChars = draft.cleanedProse.trim().length
          if (proseChars < 30) {
            throw new Error(`Empty or too-short cleaned prose (${proseChars} chars)`)
          }
          if (diskContent.includes("<thinking>") || diskContent.includes("===【状态面板】===")) {
            throw new Error("Disk chapter still contains unstripped thinking or status block noise")
          }

          const appliedPatches = draft.settlement?.appliedPatches ?? 0
          const summaryUpdated = draft.settlement?.summaryUpdated ?? false
          if (appliedPatches < 1) {
            throw new Error(`Logistics settlement applied 0 patches (track=${draft.settlement?.track ?? "none"})`)
          }

          const settledVars = await stateBridge.getLatestVariables("main")
          const pos = (settledVars.position ?? {}) as Record<string, unknown>
          const updatedScene = typeof pos.scene === "string" ? pos.scene : JSON.stringify(settledVars)

          const recalled = await stateBridge.recallSummaries("main")
          if (!summaryUpdated || recalled.trim().length === 0) {
            throw new Error("Logistics settlement did not persist plot summary in StoryStateStore")
          }

          return {
            streamedChunks,
            proseChars,
            appliedPatches,
            summaryUpdated,
            updatedScene,
          }
        } finally {
          store.close()
          fs.rmSync(tmpDir, { recursive: true, force: true })
        }
      },
      {
        maxRetries: 5,
        baseDelayMs: 1500,
        maxDelayMs: 30_000,
        jitterRatio: 0.3,
        onRetry: (attempt, delayMs, reason) => {
          console.warn(
            `  [workflow-retry:${spec.id}] attempt ${attempt}/5 in ${delayMs}ms — ${redactSecret(reason, env.apiKey)}`,
          )
        },
      },
    )

    return {
      id: spec.id,
      label: spec.label,
      modelKey,
      normalizedBaseURL,
      passed: true,
      attempts,
      adapterRetries,
      latencyMs: Date.now() - startedAt,
      streamedChunks: value.streamedChunks,
      proseChars: value.proseChars,
      appliedPatches: value.appliedPatches,
      summaryUpdated: value.summaryUpdated,
      updatedScene: value.updatedScene,
    }
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : String(error)
    return {
      id: spec.id,
      label: spec.label,
      modelKey,
      normalizedBaseURL,
      passed: false,
      attempts: 0,
      adapterRetries,
      latencyMs: Date.now() - startedAt,
      streamedChunks: 0,
      proseChars: 0,
      appliedPatches: 0,
      summaryUpdated: false,
      updatedScene: "",
      error: redactSecret(rawMsg, env.apiKey),
    }
  } finally {
    await adapter.dispose()
  }
}

// ---------------------------------------------------------------------------
// Main Entrypoint
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const env = resolveLiveSmokeEnv()

  const providers: Record<string, OpenCodeProviderEndpoint> = {
    "test-openai": {
      protocol: "openai-compatible",
      baseURL: env.openaiChatBaseUrl,
      apiKey: env.apiKey,
    },
    "test-responses": {
      protocol: "openai-responses",
      baseURL: env.openaiResponsesBaseUrl,
      apiKey: env.apiKey,
    },
    "test-gemini": {
      protocol: "google",
      baseURL: env.geminiBaseUrl,
      apiKey: env.apiKey,
    },
  }

  const specs: readonly ProtocolRunSpec[] = [
    {
      id: "openai-chat",
      label: "OpenAI Chat Completions (/v1)",
      protocol: "openai-compatible",
      providerID: "test-openai",
      modelID: env.mainModel,
      configuredBaseURL: env.openaiChatBaseUrl,
      chapterTitle: "霜灯铜钥",
      targetScene: "南市钟表行",
    },
    {
      id: "openai-responses",
      label: "OpenAI Responses (/v1/responses)",
      protocol: "openai-responses",
      providerID: "test-responses",
      modelID: env.mainModel,
      configuredBaseURL: env.openaiResponsesBaseUrl,
      chapterTitle: "暗灯旧档",
      targetScene: "河道署东厢",
    },
    {
      id: "gemini",
      label: "Google Gemini (/v1beta)",
      protocol: "google",
      providerID: "test-gemini",
      modelID: env.fastModel,
      configuredBaseURL: env.geminiBaseUrl,
      chapterTitle: "水门夜雨",
      targetScene: "东城水门石库",
    },
  ]

  console.log("=== OpenTrope Live 3-Protocol Gateway Smoke Test ===")
  console.log(`Gateway Root : ${env.rootBaseUrl}`)
  console.log(`API Key      : [SET via OPENTROPE_TEST_API_KEY, redacted]`)
  console.log(`Slot main    : ${formatModelKey("test-openai", env.mainModel)}`)
  console.log(`Slot planner : ${formatModelKey("test-responses", env.mainModel)}`)
  console.log(`Slot logistics: ${formatModelKey("test-gemini", env.fastModel)}`)
  console.log("")

  const results: ProtocolRunResult[] = []
  for (const spec of specs) {
    console.log(`[RUN] ${spec.label} -> ${formatModelKey(spec.providerID, spec.modelID)}`)
    const result = await runSingleProtocolSmoke(spec, env, providers)
    results.push(result)
    if (result.passed) {
      console.log(
        `[PASS] ${result.label} | key=${result.modelKey} | latency=${result.latencyMs}ms | chunks=${result.streamedChunks} | prose=${result.proseChars} chars | patches=${result.appliedPatches} | summary=${result.summaryUpdated} | scene=${result.updatedScene} | retries=${result.adapterRetries}`,
      )
    } else {
      console.error(
        `[FAIL] ${result.label} | key=${result.modelKey} | latency=${result.latencyMs}ms | retries=${result.adapterRetries} | error=${result.error}`,
      )
    }
  }

  console.log("\n=== Summary ===")
  for (const r of results) {
    console.log(
      `${r.passed ? "PASS" : "FAIL"} | ${r.id.padEnd(16)} | ${r.modelKey.padEnd(34)} | ${String(r.latencyMs).padStart(6)}ms | ${String(r.proseChars).padStart(4)} chars | patches=${r.appliedPatches} | summary=${r.summaryUpdated}`,
    )
  }

  const failed = results.filter((r) => !r.passed)
  if (failed.length > 0) {
    process.exitCode = 1
  }
}

if (import.meta.main) {
  await main().catch((error) => {
    const apiKey = process.env.OPENTROPE_TEST_API_KEY ?? ""
    const msg = error instanceof Error ? error.message : String(error)
    console.error(`[FATAL] ${redactSecret(msg, apiKey)}`)
    process.exit(1)
  })
}
