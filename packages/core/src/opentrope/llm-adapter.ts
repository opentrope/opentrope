export * as OpenTropeLlmAdapter from "./llm-adapter.js"

import {
  AI,
  AIError,
  isRetryable as isAiErrorRetryable,
  type Client as AiClient,
  type LanguageModel,
  type Message,
  type StreamEvent,
} from "@opencode/ai"
import { anthropicCompatible } from "@opencode/ai/providers/anthropic-compatible"
import { google } from "@opencode/ai/providers/google"
import { openaiCompatible } from "@opencode/ai/providers/openai-compatible"
import { openaiCompatibleResponses } from "@opencode/ai/providers/openai-compatible/responses"
import type { GatewayProtocol } from "@opencode/schema/config/opentrope"
import {
  TemplateLoader,
  type ChatMessage,
  type FloorNodeRecord,
  type LlmGenerationRequest,
  type LlmStreamAdapter,
  type ReviewFinding,
  type StreamChunk,
  type SubagentName,
  type SubagentReviewRunner,
} from "@opentrope/story-core"
import * as fs from "node:fs"
import {
  normalizeBaseURL,
  resolveGatewayProvider,
  resolveMappedModelID,
  type GatewayProviderConfig,
} from "./gateway.js"
import {
  resolveModelSlot,
  slotForAgent,
  type ModelSelectionRef,
  type ModelSlotName,
  type OpenTropeSlotConfigInput,
} from "./slots.js"

// ---------------------------------------------------------------------------
// providerID/modelID Key Parsing & Protocol BaseURL Normalization
// ---------------------------------------------------------------------------

export interface ParsedModelKey {
  readonly providerID: string
  readonly modelID: string
  readonly key: string
}

/**
 * Parses an OpenCode canonical `providerID/modelID` model key (e.g. `newapi/glm-5`,
 * `newapi-gemini/gemini-flash-latest`). Rejects bare model IDs unless `defaultProviderID` is supplied.
 */
export function parseModelKey(input: string, defaultProviderID?: string): ParsedModelKey {
  const trimmed = input.trim()
  if (!trimmed) {
    throw new Error("OpenCode model key must be a non-empty `providerID/modelID` string")
  }
  const slashIdx = trimmed.indexOf("/")
  if (slashIdx <= 0 || slashIdx === trimmed.length - 1) {
    if (defaultProviderID?.trim()) {
      const providerID = defaultProviderID.trim()
      return { providerID, modelID: trimmed, key: `${providerID}/${trimmed}` }
    }
    throw new Error(
      `Invalid OpenCode model key "${input}": expected "providerID/modelID" format (e.g. "newapi/glm-5", "newapi-gemini/gemini-flash-latest").`,
    )
  }
  const providerID = trimmed.slice(0, slashIdx).trim()
  const modelID = trimmed.slice(slashIdx + 1).trim()
  return { providerID, modelID, key: `${providerID}/${modelID}` }
}

export function formatModelKey(providerID: string, modelID: string): string {
  const p = providerID.trim()
  const m = modelID.trim()
  if (!p || !m) {
    throw new Error(`Cannot format OpenCode model key from providerID="${providerID}", modelID="${modelID}"`)
  }
  return `${p}/${m}`
}

export function normalizeSlotModelRef(
  value: string | ModelSelectionRef | undefined,
  defaultProviderID?: string,
): ModelSelectionRef | undefined {
  if (!value) return undefined
  if (typeof value === "string") {
    const parsed = parseModelKey(value, defaultProviderID)
    return { providerID: parsed.providerID, model: parsed.modelID }
  }
  return {
    providerID: value.providerID.trim(),
    model: value.model.trim(),
    ...(value.variant !== undefined ? { variant: value.variant } : {}),
  }
}

/**
 * Normalizes a gateway base URL for the target wire protocol so callers can pass either a root relay URL
 * (e.g. `https://relay.example.com`) or a full protocol base URL (`/v1`, `/v1/responses`, `/v1beta`):
 * - `openai-compatible`: ensures `/v1` when given a bare root origin (endpoint appends `/chat/completions`)
 * - `openai-responses`: strips trailing `/responses` (since `@opencode/ai` appends `/responses`), ensures `/v1` on root origin
 * - `google`: ensures `/v1beta` when given a bare root origin (endpoint appends `/models/{id}:streamGenerateContent?alt=sse`)
 * - `anthropic`: strips trailing `/messages`, ensures `/v1` on root origin
 */
export function normalizeProtocolBaseURL(rawBaseURL: string, protocol: GatewayProtocol): string {
  const normalized = normalizeBaseURL(rawBaseURL)
  const parsed = new URL(normalized)
  const pathname = parsed.pathname.replace(/\/+$/, "")

  if (protocol === "openai-responses") {
    if (pathname.endsWith("/responses")) {
      const stripped = pathname.slice(0, -"/responses".length) || "/v1"
      return `${parsed.origin}${stripped}${parsed.search}`
    }
    if (!pathname) {
      return `${parsed.origin}/v1${parsed.search}`
    }
    return normalized
  }

  if (protocol === "google") {
    if (!pathname) {
      return `${parsed.origin}/v1beta${parsed.search}`
    }
    return normalized
  }

  if (protocol === "anthropic") {
    if (pathname.endsWith("/messages")) {
      const stripped = pathname.slice(0, -"/messages".length) || "/v1"
      return `${parsed.origin}${stripped}${parsed.search}`
    }
    if (!pathname) {
      return `${parsed.origin}/v1${parsed.search}`
    }
    return normalized
  }

  // openai-compatible
  if (!pathname) {
    return `${parsed.origin}/v1${parsed.search}`
  }
  return normalized
}

// ---------------------------------------------------------------------------
// Retry Policy (Exponential Backoff with Jitter for 429 / 5xx / Empty Stream)
// ---------------------------------------------------------------------------

export interface RetryPolicyConfig {
  /** Maximum retry attempts after the initial attempt (default: 4 => 5 total attempts). */
  readonly maxRetries?: number
  /** Initial backoff delay in ms (default: 600). */
  readonly baseDelayMs?: number
  /** Ceiling backoff delay in ms (default: 15_000). */
  readonly maxDelayMs?: number
  /** Jitter fraction in [0, 1] applied to computed delay (default: 0.25). */
  readonly jitterRatio?: number
  /** Retry if a provider closes the stream with zero text output (default: true). */
  readonly retryOnEmptyStream?: boolean
  /** Optional custom sleep function (useful in deterministic tests). */
  readonly sleep?: (ms: number) => Promise<void>
  /** Optional callback invoked before each retry wait. */
  readonly onRetry?: (info: {
    readonly attempt: number
    readonly maxRetries: number
    readonly delayMs: number
    readonly reason: string
  }) => void
}

const RETRYABLE_HTTP_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504, 520, 522, 524, 529])

export function extractHttpStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined
  if (error instanceof AIError) {
    const reason = error.reason as { readonly http?: { readonly status?: number } }
    if (typeof reason?.http?.status === "number") return reason.http.status
  }
  const rec = error as Record<string, unknown>
  if (typeof rec.status === "number") return rec.status
  if (typeof rec.statusCode === "number") return rec.statusCode
  if (rec.cause && typeof rec.cause === "object") {
    const nested = extractHttpStatus(rec.cause)
    if (nested !== undefined) return nested
  }
  const msg = error instanceof Error ? error.message : String(error)
  const match = /\b(408|429|500|502|503|504|529)\b/.exec(msg)
  return match ? Number.parseInt(match[1], 10) : undefined
}

export function isTransientLlmError(error: unknown): boolean {
  if (!error) return false
  if (error instanceof AIError) {
    if (isAiErrorRetryable(error)) return true
    const tag = error.reason?._tag
    if (
      tag === "RateLimit" ||
      tag === "Timeout" ||
      tag === "Network" ||
      tag === "Provider" ||
      tag === "InvalidOutput"
    ) {
      return true
    }
  }
  const status = extractHttpStatus(error)
  if (status !== undefined && RETRYABLE_HTTP_STATUS.has(status)) return true
  const msg = error instanceof Error ? error.message : String(error)
  if (
    /rate.?limit|too many requests|overloaded|temporarily unavailable|timeout|timed out|empty stream|econnreset|etimedout|socket|fetch failed|502|503|504|429/i.test(
      msg,
    )
  ) {
    return true
  }
  return false
}

export function computeRetryDelayMs(attempt: number, policy: RetryPolicyConfig, error?: unknown): number {
  if (error instanceof AIError && typeof error.retryAfterMs === "number" && error.retryAfterMs > 0) {
    return Math.min(policy.maxDelayMs ?? 15_000, error.retryAfterMs)
  }
  const base = policy.baseDelayMs ?? 600
  const max = policy.maxDelayMs ?? 15_000
  const jitter = policy.jitterRatio ?? 0.25
  const exponential = Math.min(max, base * 2 ** attempt)
  const spread = exponential * jitter
  return Math.max(0, Math.round(exponential + (Math.random() * 2 - 1) * spread))
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// ---------------------------------------------------------------------------
// OpenCode Provider Model Builder
// ---------------------------------------------------------------------------

export interface OpenCodeProviderEndpoint extends GatewayProviderConfig {
  readonly id?: string
}

export function buildOpenCodeLanguageModel(
  providerID: string,
  modelID: string,
  providerConfig: OpenCodeProviderEndpoint = {},
): LanguageModel {
  const resolved = resolveGatewayProvider(providerID, providerConfig)
  const remoteModelID = resolveMappedModelID(modelID, resolved.modelMap)
  const rawBase = resolved.baseURL ?? ""
  const baseURL = rawBase ? normalizeProtocolBaseURL(rawBase, resolved.protocol) : undefined
  const apiKey = resolved.apiKey
  const headers = resolved.headers

  switch (resolved.protocol) {
    case "openai-responses":
      return openaiCompatibleResponses({
        provider: providerID,
        baseURL: baseURL ?? "https://api.openai.com/v1",
        ...(apiKey !== undefined ? { apiKey } : {}),
        ...(headers ? { headers } : {}),
      }).model(remoteModelID)

    case "google":
      return google({
        ...(baseURL ? { baseURL } : {}),
        ...(apiKey !== undefined ? { apiKey } : {}),
        ...(headers ? { headers } : {}),
      }).model(remoteModelID)

    case "anthropic":
      return anthropicCompatible({
        provider: providerID,
        baseURL: baseURL ?? "https://api.anthropic.com/v1",
        ...(apiKey !== undefined ? { apiKey } : {}),
        ...(headers ? { headers } : {}),
      }).model(remoteModelID)

    case "openai-compatible":
    default:
      return openaiCompatible({
        provider: providerID,
        baseURL: baseURL ?? "https://api.openai.com/v1",
        ...(apiKey !== undefined ? { apiKey } : {}),
        ...(headers ? { headers } : {}),
      }).model(remoteModelID)
  }
}

// ---------------------------------------------------------------------------
// OpenCodeLlmAdapter (LlmStreamAdapter + 3-tier slots + Logistics/Distill/Polish/Review)
// ---------------------------------------------------------------------------

export interface OpenCodeLlmAdapterOptions {
  /** Provider configs keyed by OpenCode `providerID` (e.g. `newapi`, `newapi-gemini`, `test-openai`). */
  readonly providers?: Readonly<Record<string, OpenCodeProviderEndpoint>>
  /** 3-tier model slots using canonical `providerID/modelID` strings or `{ providerID, model }` refs. */
  readonly slots?: {
    readonly main?: string | ModelSelectionRef
    readonly planner?: string | ModelSelectionRef
    readonly logistics?: string | ModelSelectionRef
  }
  /** Fallback default model (`providerID/modelID` or ref) when a slot is unset. */
  readonly defaultModel?: string | ModelSelectionRef
  /** Optional hook to resolve a live OpenCode `LanguageModel` directly from `ModelResolver.Service`. */
  readonly resolveLanguageModel?: (providerID: string, modelID: string) => Promise<LanguageModel | undefined>
  /** Optional custom `@opencode/ai` Promise client (or custom `fetch` used to build one). */
  readonly aiClient?: Omit<AiClient, "dispose">
  readonly fetch?: typeof globalThis.fetch
  /** Retry policy for transient 429 / 5xx / timeout / empty-stream failures. */
  readonly retry?: RetryPolicyConfig
  /** Optional per-request timeout in ms (default: 120_000). */
  readonly timeoutMs?: number
  /** Optional TemplateLoader for subagent review system prompts. */
  readonly templateLoader?: TemplateLoader
}

function toAiMessages(messages: readonly ChatMessage[]): Message.Input[] {
  const out: Message.Input[] = []
  for (const msg of messages) {
    if (msg.role === "system") {
      out.push({ role: "system", content: msg.content })
    } else if (msg.role === "assistant") {
      out.push({ role: "assistant", content: msg.content })
    } else if (msg.role === "user") {
      out.push({ role: "user", content: msg.content })
    } else if (msg.role === "tool") {
      out.push({ role: "user", content: msg.content })
    }
  }
  return out
}

function mapFinishReason(reason: string | undefined): StreamChunk["finishReason"] {
  if (!reason) return null
  if (reason === "stop" || reason === "end-turn") return "stop"
  if (reason === "length" || reason === "max-tokens") return "length"
  if (reason === "tool-calls" || reason === "tool_calls") return "tool_calls"
  if (reason === "content-filter" || reason === "content_filter") return "content_filter"
  return "stop"
}

export class OpenCodeLlmAdapter implements LlmStreamAdapter {
  private readonly providers: Map<string, OpenCodeProviderEndpoint>
  private readonly slotConfig: OpenTropeSlotConfigInput
  private readonly resolveLanguageModelHook?: (
    providerID: string,
    modelID: string,
  ) => Promise<LanguageModel | undefined>
  private readonly ownedClient?: AiClient
  private readonly client: Omit<AiClient, "dispose">
  private readonly retry: RetryPolicyConfig
  private readonly timeoutMs: number
  private readonly templateLoader: TemplateLoader

  constructor(options: OpenCodeLlmAdapterOptions = {}) {
    this.providers = new Map(Object.entries(options.providers ?? {}))
    const main = normalizeSlotModelRef(options.slots?.main)
    const planner = normalizeSlotModelRef(options.slots?.planner)
    const logistics = normalizeSlotModelRef(options.slots?.logistics)
    const defaultModel = normalizeSlotModelRef(options.defaultModel)
    this.slotConfig = {
      ...(defaultModel ? { model: defaultModel } : {}),
      opentrope: {
        models: {
          ...(main ? { main } : {}),
          ...(planner ? { planner } : {}),
          ...(logistics ? { logistics } : {}),
        },
      },
    }
    this.resolveLanguageModelHook = options.resolveLanguageModel
    if (options.aiClient) {
      this.client = options.aiClient
    } else {
      this.ownedClient = AI.make(options.fetch ? { fetch: options.fetch } : {})
      this.client = this.ownedClient
    }
    this.retry = {
      maxRetries: options.retry?.maxRetries ?? 4,
      baseDelayMs: options.retry?.baseDelayMs ?? 600,
      maxDelayMs: options.retry?.maxDelayMs ?? 15_000,
      jitterRatio: options.retry?.jitterRatio ?? 0.25,
      retryOnEmptyStream: options.retry?.retryOnEmptyStream ?? true,
      sleep: options.retry?.sleep,
      onRetry: options.retry?.onRetry,
    }
    this.timeoutMs = options.timeoutMs ?? 120_000
    this.templateLoader = options.templateLoader ?? new TemplateLoader()
  }

  registerProvider(providerID: string, config: OpenCodeProviderEndpoint): void {
    this.providers.set(providerID, config)
  }

  resolveSlot(slot: ModelSlotName): ParsedModelKey & { readonly resolvedFrom: string } {
    const resolved = resolveModelSlot(this.slotConfig, slot)
    if (!resolved) {
      throw new Error(
        `No model configured for OpenTrope slot "${slot}". Configure opentrope.models.${slot} using "providerID/modelID" format.`,
      )
    }
    return {
      providerID: resolved.selection.providerID,
      modelID: resolved.selection.model,
      key: formatModelKey(resolved.selection.providerID, resolved.selection.model),
      resolvedFrom: resolved.resolvedFrom,
    }
  }

  resolveSlotForAgent(agentID: string): ParsedModelKey & { readonly slot: ModelSlotName; readonly resolvedFrom: string } {
    const slot = slotForAgent(agentID)
    const resolved = this.resolveSlot(slot)
    return { ...resolved, slot }
  }

  private async resolveModel(providerId: string, modelId: string): Promise<LanguageModel> {
    // Allow callers that pass "providerID/modelID" inside modelId with empty providerId
    let providerID = providerId.trim()
    let modelID = modelId.trim()
    if (!providerID && modelID.includes("/")) {
      const parsed = parseModelKey(modelID)
      providerID = parsed.providerID
      modelID = parsed.modelID
    } else if (providerID && modelID.startsWith(`${providerID}/`)) {
      modelID = modelID.slice(providerID.length + 1)
    }

    if (this.resolveLanguageModelHook) {
      const liveModel = await this.resolveLanguageModelHook(providerID, modelID)
      if (liveModel) return liveModel
    }

    const endpoint = this.providers.get(providerID)
    return buildOpenCodeLanguageModel(providerID, modelID, endpoint)
  }

  /**
   * Streams generation chunks through OpenCode's `@opencode/ai` protocol layer with
   * automatic exponential-backoff retry on transient errors (429/5xx/timeout/empty stream).
   */
  async *stream(request: LlmGenerationRequest): AsyncIterable<StreamChunk> {
    const maxRetries = this.retry.maxRetries ?? 4
    const sleep = this.retry.sleep ?? defaultSleep
    const retryOnEmpty = this.retry.retryOnEmptyStream ?? true

    const model = await this.resolveModel(request.providerId, request.modelId)
    const messages = toAiMessages(request.messages)
    const generationOpts = {
      ...(request.sampling.temperature !== undefined ? { temperature: request.sampling.temperature } : {}),
      ...(request.sampling.top_p !== undefined ? { topP: request.sampling.top_p } : {}),
      ...(request.sampling.top_k !== undefined ? { topK: request.sampling.top_k } : {}),
      ...(request.sampling.max_tokens !== undefined ? { maxTokens: request.sampling.max_tokens } : {}),
      ...(request.sampling.frequency_penalty !== undefined
        ? { frequencyPenalty: request.sampling.frequency_penalty }
        : {}),
      ...(request.sampling.presence_penalty !== undefined
        ? { presencePenalty: request.sampling.presence_penalty }
        : {}),
    }

    // Stream-to-Disk invariant: hostTools are empty on creative turns; only presetTools (if any) pass through.
    const wireTools = [...request.hostTools, ...(request.presetTools ?? [])].map((t) => ({
      type: "tool" as const,
      name: t.name,
      description: t.description ?? t.name,
      inputSchema: t.parameters ?? { type: "object", properties: {} },
    }))

    let lastError: unknown
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      let emittedText = false
      try {
        const events = this.client.stream({
          model,
          messages,
          ...generationOpts,
          ...(wireTools.length > 0 ? { tools: wireTools } : {}),
          http: { timeout: this.timeoutMs },
        })

        let finishReason: StreamChunk["finishReason"] = null
        for await (const event of events as AsyncIterable<StreamEvent>) {
          if (event.type === "text-delta") {
            if (event.text.length > 0) emittedText = true
            yield { delta: event.text }
          } else if (event.type === "reasoning-delta") {
            yield { delta: "", reasoningDelta: event.text }
          } else if (event.type === "finish") {
            finishReason = mapFinishReason(event.reason)
          }
        }

        if (!emittedText && retryOnEmpty && attempt < maxRetries) {
          const delayMs = computeRetryDelayMs(attempt, this.retry)
          this.retry.onRetry?.({
            attempt: attempt + 1,
            maxRetries,
            delayMs,
            reason: "empty stream returned by provider",
          })
          await sleep(delayMs)
          continue
        }

        yield { delta: "", finishReason: finishReason ?? "stop" }
        return
      } catch (error) {
        lastError = error
        // Never retry once partial text has already been yielded to downstream consumers
        if (emittedText || attempt >= maxRetries || !isTransientLlmError(error)) {
          throw error
        }
        const delayMs = computeRetryDelayMs(attempt, this.retry, error)
        const reason = error instanceof Error ? error.message : String(error)
        this.retry.onRetry?.({ attempt: attempt + 1, maxRetries, delayMs, reason })
        await sleep(delayMs)
      }
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError ?? "LLM stream failed after retries"))
  }

  async complete(request: LlmGenerationRequest): Promise<string> {
    let accumulated = ""
    for await (const chunk of this.stream(request)) {
      if (chunk.delta) accumulated += chunk.delta
    }
    return accumulated
  }

  /**
   * Executes a single-shot prompt routed to the designated OpenTrope model slot (`main` / `planner` / `logistics`).
   */
  async completeOnSlot(
    slot: ModelSlotName,
    prompt: string,
    options?: {
      readonly systemPrompt?: string
      readonly temperature?: number
      readonly maxTokens?: number
    },
  ): Promise<string> {
    const resolved = this.resolveSlot(slot)
    const messages: ChatMessage[] = []
    if (options?.systemPrompt?.trim()) {
      messages.push({ role: "system", content: options.systemPrompt.trim() })
    }
    messages.push({ role: "user", content: prompt })

    return this.complete({
      providerId: resolved.providerID,
      modelId: resolved.modelID,
      messages,
      sampling: {
        temperature: options?.temperature ?? (slot === "logistics" ? 0.2 : slot === "planner" ? 0.5 : 0.85),
        max_tokens: options?.maxTokens ?? (slot === "logistics" ? 2048 : 4096),
      },
      hostTools: [],
      metadata: { opentropeSlot: slot, modelKey: resolved.key },
    })
  }

  /**
   * Bridge for `@opentrope/story-state` & `StreamToDiskPipeline.logisticsComplete` (routes to `logistics` slot).
   */
  readonly logisticsComplete = async (prompt: string): Promise<string> => {
    return this.completeOnSlot("logistics", prompt, {
      systemPrompt:
        "You are OpenTrope's Logistics State Settlement engine. Return valid JSON matching the requested schema without extra prose or markdown commentary.",
      temperature: 0.2,
      maxTokens: 2048,
    })
  }

  /**
   * Bridge for `TavernModeController.distillFloorsToOutline` `llmDistiller` (routes to `planner` slot).
   */
  readonly llmDistiller = async (prompt: string): Promise<string> => {
    return this.completeOnSlot("planner", prompt, {
      systemPrompt:
        "You are OpenTrope's Story Architect. Distill roleplay transcripts into crisp, structured Chinese web-novel chapter outlines in Markdown.",
      temperature: 0.4,
      maxTokens: 2048,
    })
  }

  /**
   * Bridge for `TavernModeController.polishFloorsToChapter` `customPolisher` (routes to `main` slot).
   */
  readonly customPolisher = async (prompt: string, _cleanedFloors?: FloorNodeRecord[]): Promise<string> => {
    return this.completeOnSlot("main", prompt, {
      systemPrompt:
        "You are OpenTrope's Narrative Writer. Polish theatrical roleplay transcripts into publication-ready literary web-novel prose with consistent POV and zero chat/UI artifacts.",
      temperature: 0.8,
      maxTokens: 4096,
    })
  }

  /**
   * Bridge for `WriteModeController.runMultiPerspectiveReview` (`SubagentReviewRunner`).
   * Routes each reviewer subagent to its mapped slot (`story-architect`/`character-designer` -> `planner`,
   * `narrative-writer` -> `main`, `consistency-checker` -> `logistics`).
   */
  createSubagentReviewRunner(): SubagentReviewRunner {
    return async (
      subagent: SubagentName,
      targetFiles: string[],
      contextSummary: string,
    ): Promise<ReviewFinding[]> => {
      const { slot } = this.resolveSlotForAgent(subagent)
      let agentPrompt = `You are ${subagent}, an adversarial web-novel reviewer.`
      try {
        agentPrompt = this.templateLoader.loadSubagentTemplate(subagent).content
      } catch {
        // Fallback to concise default role prompt if template unavailable
      }

      const excerpts = targetFiles
        .filter((f) => fs.existsSync(f))
        .map((f) => `### FILE: ${f}\n${fs.readFileSync(f, "utf-8").slice(0, 12_000)}`)
        .join("\n\n")

      const userPrompt = [
        `Perform an adversarial review as \`${subagent}\`.`,
        contextSummary ? `Context:\n${contextSummary}` : "",
        excerpts,
        'Return ONLY a JSON array of findings: `[{"severity":"S1"|"S2"|"S3"|"S4","category":"structure"|"character"|"prose"|"consistency"|"platform"|"factual"|"format"|"causal"|"rule_boundary","location":"file:line","evidence":"quote","issue":"problem","fix":"actionable fix"}]`. Return `[]` if clean.',
      ]
        .filter(Boolean)
        .join("\n\n")

      const raw = await this.completeOnSlot(slot, userPrompt, {
        systemPrompt: agentPrompt,
        temperature: 0.25,
        maxTokens: 2048,
      })

      return parseReviewFindingsJson(raw, subagent)
    }
  }

  async dispose(): Promise<void> {
    if (this.ownedClient) {
      await this.ownedClient.dispose()
    }
  }
}

export function createOpenCodeLlmAdapter(options: OpenCodeLlmAdapterOptions = {}): OpenCodeLlmAdapter {
  return new OpenCodeLlmAdapter(options)
}

export function parseReviewFindingsJson(raw: string, reviewer: SubagentName): ReviewFinding[] {
  const trimmed = raw.trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)
  const candidate = fenced ? fenced[1].trim() : trimmed
  const arrayMatch = /\[[\s\S]*\]/.exec(candidate)
  if (!arrayMatch) return []
  try {
    const parsed = JSON.parse(arrayMatch[0])
    if (!Array.isArray(parsed)) return []
    const validSeverity = new Set(["S1", "S2", "S3", "S4"])
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item) => ({
        severity: (validSeverity.has(String(item.severity)) ? String(item.severity) : "S3") as ReviewFinding["severity"],
        category: (typeof item.category === "string" ? item.category : "prose") as ReviewFinding["category"],
        location: typeof item.location === "string" ? item.location : "chapter",
        evidence: typeof item.evidence === "string" ? item.evidence : "",
        issue: typeof item.issue === "string" ? item.issue : "Unspecified issue",
        fix: typeof item.fix === "string" ? item.fix : "Revise accordingly",
        reviewer,
      }))
  } catch {
    return []
  }
}
