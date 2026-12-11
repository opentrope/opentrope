/**
 * @opentrope/story-core — Deterministic Scripted Mock Provider & Local 3-Protocol Gateway
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Provides:
 * 1. `ScriptedMockProvider`: deterministic in-process `LlmStreamAdapter` + Logistics
 *    settlement handler + floor distiller/polisher with full call recording.
 * 2. `MockThreeProtocolGateway`: real local `Bun.serve` HTTP server implementing
 *    OpenAI Chat Completions (`/v1/chat/completions`), OpenAI Responses (`/v1/responses`),
 *    and Google Gemini (`/v1beta/models/:model:streamGenerateContent` & `:generateContent`),
 *    with optional transient 429/503 fault injection to deterministically test retry logic.
 */

import type { LlmGenerationRequest, LlmStreamAdapter, StreamChunk } from "../../src/types.ts"

export interface RecordedLlmCall {
  readonly index: number
  readonly request: LlmGenerationRequest
  readonly emittedText: string
}

export interface RecordedLogisticsCall {
  readonly index: number
  readonly prompt: string
  readonly response: string
}

export interface ScriptedTurnRule {
  readonly match?: (request: LlmGenerationRequest) => boolean
  readonly chunks: readonly string[]
  readonly finishReason?: StreamChunk["finishReason"]
}

export interface ScriptedMockProviderOptions {
  readonly streamRules?: readonly ScriptedTurnRule[]
  readonly logisticsResponder?: (prompt: string, callIndex: number) => string
}

const DEFAULT_CHAPTER_CHUNKS: readonly string[] = [
  "<thinking>先用夜雨和钟声定调，再引出北闸铜钥与暗账线索。</thinking>\n",
  "霜降夜的细雨敲打着南市青瓦，钟表行檐下的纸灯笼在风里微微晃动。[PRESET_WATERMARK]\n",
  "陆知秋推门而入，袖口还带着河岸潮气。他把半枚铜钥放到柜台上，金属碰击木面发出一声脆响。[CARD_DEBUG_TAG]\n",
  "温南枝合上黄铜放大镜，目光在铜钥缺口停留片刻，缓缓道：“三十年了，终于有人把北闸副钥送到这里。”\n",
  "话音未落，街口传来急促的铜锣声，巡夜仪卫的火把已经转过石桥拐角。\n",
  "<script>console.log('should-be-stripped')</script>\n",
  "===【状态面板】===\n时间：霜降亥初\n地点：云州南市钟表行\n线索：北闸副钥与东城水门暗账\n===【结束】===\n",
]

const DEFAULT_TAVERN_CHUNKS_TURN_1: readonly string[] = [
  "温南枝反手拨动柜台下的暗簧，侧墙木柜悄无声息滑开半尺，露出一条石阶密道。\n",
  "“仪卫是冲着残图来的，”她拎起防风铜灯回望，“走暗道去东城水门，或者留在这里硬闯，你选一个。”\n",
  '<UpdateVariable>[{"op":"replace","path":"/position/scene","value":"钟表行暗道入口"},{"op":"add","path":"/active_clue","value":"东城水门暗道"}]</UpdateVariable>',
]

const DEFAULT_TAVERN_CHUNKS_SWIPE: readonly string[] = [
  "温南枝吹熄案头油灯，只留柜底一盏幽暗煤油灯，迅速将残图塞进黄铜钟芯。\n",
  "“别动，待会儿仪卫进来只说是修表学徒。”她把一块怀表塞进陆知秋掌心，眼神冷静如铁。\n",
  '<UpdateVariable>[{"op":"replace","path":"/position/scene","value":"钟表行柜台暗伏"},{"op":"add","path":"/active_clue","value":"黄铜钟芯藏图"}]</UpdateVariable>',
]

export class ScriptedMockProvider implements LlmStreamAdapter {
  readonly streamCalls: RecordedLlmCall[] = []
  readonly logisticsCalls: RecordedLogisticsCall[] = []

  private readonly streamRules: readonly ScriptedTurnRule[]
  private readonly logisticsResponder: (prompt: string, callIndex: number) => string
  private tavernTurnCounter = 0

  constructor(options: ScriptedMockProviderOptions = {}) {
    this.streamRules = options.streamRules ?? []
    this.logisticsResponder =
      options.logisticsResponder ??
      ((prompt) => {
        const hasStatus = prompt.includes("状态面板") || prompt.includes("北闸")
        return JSON.stringify({
          patches: [
            { op: "replace", path: "/position/chapter", value: 1 },
            { op: "replace", path: "/position/story_time", value: "霜降亥初" },
            {
              op: "replace",
              path: "/position/scene",
              value: hasStatus ? "云州南市钟表行" : "南市灯街",
            },
          ],
          summary: {
            title: "第1章 霜灯铜钥",
            text: "陆知秋携北闸副钥夜访云州南市钟表行，与温南枝接头之际巡夜仪卫逼近。",
            keyFacts: ["陆知秋交出北闸副钥", "温南枝认出三十年前旧钥", "巡夜仪卫逼近南市"],
          },
        })
      })
  }

  async *stream(request: LlmGenerationRequest): AsyncIterable<StreamChunk> {
    const matched = this.streamRules.find((rule) => (rule.match ? rule.match(request) : true))
    let chunks: readonly string[]
    let finishReason: StreamChunk["finishReason"] = matched?.finishReason ?? "stop"

    if (matched) {
      chunks = matched.chunks
    } else if (request.metadata?.mode === "tavern") {
      this.tavernTurnCounter += 1
      chunks = this.tavernTurnCounter % 2 === 1 ? DEFAULT_TAVERN_CHUNKS_TURN_1 : DEFAULT_TAVERN_CHUNKS_SWIPE
    } else {
      chunks = DEFAULT_CHAPTER_CHUNKS
    }

    let emitted = ""
    for (const delta of chunks) {
      emitted += delta
      yield { delta }
    }
    this.streamCalls.push({
      index: this.streamCalls.length,
      request,
      emittedText: emitted,
    })
    yield { delta: "", finishReason }
  }

  async complete(request: LlmGenerationRequest): Promise<string> {
    let out = ""
    for await (const chunk of this.stream(request)) {
      out += chunk.delta
    }
    return out
  }

  readonly logisticsComplete = async (prompt: string): Promise<string> => {
    const idx = this.logisticsCalls.length
    const response = this.logisticsResponder(prompt, idx)
    this.logisticsCalls.push({ index: idx, prompt, response })
    return response
  }
}

export interface RecordedHttpRequest {
  readonly protocol: "openai-chat" | "openai-responses" | "gemini"
  readonly path: string
  readonly method: string
  readonly model: string
  readonly stream: boolean
  readonly attempt: number
  readonly hasAuth: boolean
  readonly body: Record<string, unknown>
}

export interface MockThreeProtocolGatewayOptions {
  /** Number of initial transient HTTP failures to return per protocol (for retry verification). */
  readonly transientFailuresByProtocol?: Partial<Record<"openai-chat" | "openai-responses" | "gemini", number>>
  /** HTTP status code used for injected transient failures (default 429). */
  readonly transientStatusCode?: number
  /** Custom prose text returned for creative generation requests. */
  readonly chapterProse?: string
  /** Custom JSON text returned for logistics settlement requests. */
  readonly logisticsJson?: string
}

const DEFAULT_HTTP_PROSE =
  "<thinking>草拟短章测试文本。</thinking>\n" +
  "霜风拂过云州石桥，陆知秋收紧袖中铜钥，推开了钟表行虚掩的木门。[PRESET_WATERMARK]\n" +
  "柜台后灯光微摇，温南枝抬眼望来：“亥时将至，你带来的旧档可还完整？”[CARD_DEBUG_TAG]\n" +
  "===【状态面板】===\n地点：云州南市钟表行\n线索：北闸副钥\n===【结束】===\n"

const DEFAULT_HTTP_LOGISTICS_JSON = JSON.stringify({
  patches: [
    { op: "replace", path: "/position/chapter", value: 1 },
    { op: "replace", path: "/position/scene", value: "云州南市钟表行" },
  ],
  summary: {
    title: "第1章 霜桥夜叩",
    text: "陆知秋夜访钟表行与温南枝核对北闸副钥与河工旧档。",
    keyFacts: ["陆知秋携铜钥夜访", "温南枝核对旧档"],
  },
})

function isLogisticsPrompt(body: Record<string, unknown>): boolean {
  const serialized = JSON.stringify(body)
  return (
    serialized.includes("RFC 6902") ||
    serialized.includes('"patches"') ||
    serialized.includes("JSON Patch") ||
    serialized.includes("状态结算") ||
    serialized.includes("变量结算") ||
    serialized.includes("提取状态变更")
  )
}

function encodeSse(lines: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream({
    start(controller) {
      for (const line of lines) {
        controller.enqueue(encoder.encode(line))
      }
      controller.close()
    },
  })
}

export interface RunningMockGateway {
  readonly baseUrl: string
  readonly port: number
  readonly requests: RecordedHttpRequest[]
  stop(): void
}

/**
 * Starts a real local HTTP server implementing all 3 wire protocols:
 * - OpenAI Chat Completions: `POST /v1/chat/completions`
 * - OpenAI Responses:        `POST /v1/responses`
 * - Google Gemini:           `POST /v1beta/models/:model:streamGenerateContent` & `:generateContent`
 */
export function startMockThreeProtocolGateway(
  options: MockThreeProtocolGatewayOptions = {},
): RunningMockGateway {
  const requests: RecordedHttpRequest[] = []
  const failureCounts: Record<"openai-chat" | "openai-responses" | "gemini", number> = {
    "openai-chat": 0,
    "openai-responses": 0,
    gemini: 0,
  }
  const maxFailures = options.transientFailuresByProtocol ?? {}
  const failStatus = options.transientStatusCode ?? 429
  const chapterProse = options.chapterProse ?? DEFAULT_HTTP_PROSE
  const logisticsJson = options.logisticsJson ?? DEFAULT_HTTP_LOGISTICS_JSON

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const url = new URL(req.url)
      const pathname = url.pathname
      let body: Record<string, unknown> = {}
      try {
        body = (await req.json()) as Record<string, unknown>
      } catch {
        body = {}
      }

      const authHeader =
        req.headers.get("authorization") ??
        req.headers.get("x-goog-api-key") ??
        url.searchParams.get("key") ??
        ""

      // 1. OpenAI Chat Completions: /v1/chat/completions
      if (pathname === "/v1/chat/completions" && req.method === "POST") {
        const model = String(body.model ?? "unknown")
        const stream = Boolean(body.stream)
        failureCounts["openai-chat"] += 1
        const attempt = failureCounts["openai-chat"]
        requests.push({
          protocol: "openai-chat",
          path: pathname,
          method: req.method,
          model,
          stream,
          attempt,
          hasAuth: authHeader.length > 0,
          body,
        })

        if (attempt <= (maxFailures["openai-chat"] ?? 0)) {
          return new Response(
            JSON.stringify({ error: { message: "Simulated transient rate limit", type: "rate_limit_error" } }),
            { status: failStatus, headers: { "content-type": "application/json", "retry-after": "0" } },
          )
        }

        const text = isLogisticsPrompt(body) ? logisticsJson : chapterProse
        if (!stream) {
          return new Response(
            JSON.stringify({
              id: "chatcmpl-mock-1",
              object: "chat.completion",
              created: Math.floor(Date.now() / 1000),
              model,
              choices: [
                {
                  index: 0,
                  message: { role: "assistant", content: text },
                  finish_reason: "stop",
                },
              ],
              usage: { prompt_tokens: 42, completion_tokens: 88, total_tokens: 130 },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          )
        }

        const mid = Math.ceil(text.length / 2)
        const parts = [text.slice(0, mid), text.slice(mid)]
        const sseLines = [
          ...parts.map(
            (content) =>
              `data: ${JSON.stringify({
                id: "chatcmpl-mock-stream",
                object: "chat.completion.chunk",
                model,
                choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }],
              })}\n\n`,
          ),
          `data: ${JSON.stringify({
            id: "chatcmpl-mock-stream",
            object: "chat.completion.chunk",
            model,
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 42, completion_tokens: 88, total_tokens: 130 },
          })}\n\n`,
          "data: [DONE]\n\n",
        ]
        return new Response(encodeSse(sseLines), {
          status: 200,
          headers: { "content-type": "text/event-stream; charset=utf-8" },
        })
      }

      // 2. OpenAI Responses: /v1/responses
      if (pathname === "/v1/responses" && req.method === "POST") {
        const model = String(body.model ?? "unknown")
        const stream = Boolean(body.stream)
        failureCounts["openai-responses"] += 1
        const attempt = failureCounts["openai-responses"]
        requests.push({
          protocol: "openai-responses",
          path: pathname,
          method: req.method,
          model,
          stream,
          attempt,
          hasAuth: authHeader.length > 0,
          body,
        })

        if (attempt <= (maxFailures["openai-responses"] ?? 0)) {
          return new Response(
            JSON.stringify({ error: { message: "Simulated transient responses error" } }),
            { status: failStatus, headers: { "content-type": "application/json" } },
          )
        }

        const text = isLogisticsPrompt(body) ? logisticsJson : chapterProse
        if (!stream) {
          return new Response(
            JSON.stringify({
              id: "resp-mock-1",
              object: "response",
              status: "completed",
              model,
              output: [
                {
                  id: "msg-mock-1",
                  type: "message",
                  role: "assistant",
                  status: "completed",
                  content: [{ type: "output_text", text }],
                },
              ],
              output_text: text,
              usage: { input_tokens: 40, output_tokens: 84, total_tokens: 124 },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          )
        }

        const mid = Math.ceil(text.length / 2)
        const parts = [text.slice(0, mid), text.slice(mid)]
        const sseLines = [
          `event: response.created\ndata: ${JSON.stringify({
            type: "response.created",
            response: { id: "resp-mock-stream", status: "in_progress", model },
          })}\n\n`,
          `event: response.output_item.added\ndata: ${JSON.stringify({
            type: "response.output_item.added",
            output_index: 0,
            item: {
              id: "msg-mock-1",
              type: "message",
              role: "assistant",
              status: "in_progress",
              content: [],
            },
          })}\n\n`,
          ...parts.map(
            (delta) =>
              `event: response.output_text.delta\ndata: ${JSON.stringify({
                type: "response.output_text.delta",
                item_id: "msg-mock-1",
                output_index: 0,
                content_index: 0,
                delta,
              })}\n\n`,
          ),
          `event: response.output_item.done\ndata: ${JSON.stringify({
            type: "response.output_item.done",
            output_index: 0,
            item: {
              id: "msg-mock-1",
              type: "message",
              role: "assistant",
              status: "completed",
              content: [{ type: "output_text", text }],
            },
          })}\n\n`,
          `event: response.completed\ndata: ${JSON.stringify({
            type: "response.completed",
            response: {
              id: "resp-mock-stream",
              status: "completed",
              model,
              output: [
                {
                  id: "msg-mock-1",
                  type: "message",
                  role: "assistant",
                  status: "completed",
                  content: [{ type: "output_text", text }],
                },
              ],
              usage: { input_tokens: 40, output_tokens: 84, total_tokens: 124 },
            },
          })}\n\n`,
        ]
        return new Response(encodeSse(sseLines), {
          status: 200,
          headers: { "content-type": "text/event-stream; charset=utf-8" },
        })
      }

      // 3. Google Gemini: /v1beta/models/:model:streamGenerateContent or :generateContent
      const geminiMatch = /^\/v1beta\/models\/([^/:]+):(streamGenerateContent|generateContent)$/.exec(pathname)
      if (geminiMatch && req.method === "POST") {
        const model = decodeURIComponent(geminiMatch[1])
        const action = geminiMatch[2]
        const stream = action === "streamGenerateContent"
        failureCounts.gemini += 1
        const attempt = failureCounts.gemini
        requests.push({
          protocol: "gemini",
          path: pathname,
          method: req.method,
          model,
          stream,
          attempt,
          hasAuth: authHeader.length > 0,
          body,
        })

        if (attempt <= (maxFailures.gemini ?? 0)) {
          return new Response(
            JSON.stringify({ error: { code: failStatus, message: "RESOURCE_EXHAUSTED (mock)", status: "RESOURCE_EXHAUSTED" } }),
            { status: failStatus, headers: { "content-type": "application/json" } },
          )
        }

        const text = isLogisticsPrompt(body) ? logisticsJson : chapterProse
        if (!stream) {
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: { role: "model", parts: [{ text }] },
                  finishReason: "STOP",
                },
              ],
              usageMetadata: { promptTokenCount: 38, candidatesTokenCount: 79, totalTokenCount: 117 },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          )
        }

        const mid = Math.ceil(text.length / 2)
        const parts = [text.slice(0, mid), text.slice(mid)]
        const sseLines = [
          `data: ${JSON.stringify({
            candidates: [{ content: { role: "model", parts: [{ text: parts[0] }] } }],
          })}\n\n`,
          `data: ${JSON.stringify({
            candidates: [{ content: { role: "model", parts: [{ text: parts[1] }] }, finishReason: "STOP" }],
            usageMetadata: { promptTokenCount: 38, candidatesTokenCount: 79, totalTokenCount: 117 },
          })}\n\n`,
        ]
        return new Response(encodeSse(sseLines), {
          status: 200,
          headers: { "content-type": "text/event-stream; charset=utf-8" },
        })
      }

      return new Response(JSON.stringify({ error: `Unknown mock route: ${req.method} ${pathname}` }), {
        status: 404,
        headers: { "content-type": "application/json" },
      })
    },
  })

  const port = server.port ?? 0
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    port,
    requests,
    stop() {
      server.stop(true)
    },
  }
}
