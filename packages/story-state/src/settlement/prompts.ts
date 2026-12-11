/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Deterministic Logistics Model prompt builder and RFC 6902 settlement response parser.
 */

import { z } from "zod"
import {
  jsonPatchOperationSchema,
  type LogisticsSettlementPayload,
  type LogisticsSettlementPrompt,
  type SettlementMode,
  type VariableTree,
} from "../types.ts"
import { sanitizeRelaxedJson } from "../variables/initvar.ts"

export interface BuildLogisticsPromptInput {
  mode: SettlementMode
  currentVariables: VariableTree
  proseText: string
  legacyStatusBlocks?: string[]
  chapterNumber?: number
  volumeNumber?: number
  sceneTitle?: string
  extraInstructions?: string
}

const logisticsPayloadSchema = z.object({
  patches: z.array(jsonPatchOperationSchema).default([]),
  summary: z
    .object({
      title: z.string().optional(),
      text: z.string().min(1),
      keyFacts: z.array(z.string()).optional(),
    })
    .optional(),
  nextCommitments: z.array(z.string()).optional(),
  notes: z.string().optional(),
})

export class SettlementParseError extends Error {
  public readonly rawResponse: string

  constructor(message: string, rawResponse: string) {
    super(message)
    this.name = "SettlementParseError"
    this.rawResponse = rawResponse
  }
}

/**
 * Constructs deterministic system & user prompts for the independent Logistics Model slot
 * to extract RFC 6902 variable patches and chapter/segment summaries without burdening the
 * primary writing model.
 */
export function buildLogisticsSettlementPrompt(
  input: BuildLogisticsPromptInput,
): LogisticsSettlementPrompt {
  const legacyBlocks = input.legacyStatusBlocks ?? []

  const systemPrompt = [
    "你是 OpenTrope 独立后勤结算引擎（Logistics Model），负责在主写作/扮演回合结束后客观提取状态变更与剧情摘要。",
    "严格遵守以下规范：",
    "1. 所有变量更新必须使用标准 RFC 6902 JSON Patch 数组（op 仅限 add / remove / replace / move / copy / test；path 必须使用 `/` 开头的 JSON Pointer）。",
    "2. 仅记录正文或状态栏中已明确发生的变化，禁止臆造未发生事件；若某字段未变化则不要输出冗余 patch。",
    "3. 若当前变量树遵循网文默认结构，请同步维护 `position`、`characters`、`foreshadowing`（status 仅限 已埋|推进|已回收）、`timeline_events`（reveal_status 仅限 未揭示|部分揭示|已揭示）、`long_term_constraints` 与 `next_chapter_commitments`。",
    "4. 若当前变量树采用 `stat_data` 动态结构，请严格沿着现有键路径打补丁，避免破坏既有层级。",
    "5. 必须仅输出一个合法 JSON 对象，结构如下：",
    '{"patches": [...], "summary": {"title": "标题", "text": "本段/本章客观剧情摘要", "keyFacts": ["关键事实"]}, "nextCommitments": ["下章待兑现承诺"], "notes": "可选校对备注"}',
  ].join("\n")

  const headerParts: string[] = [`模式：${input.mode}`]
  if (input.volumeNumber !== undefined) headerParts.push(`第 ${input.volumeNumber} 卷`)
  if (input.chapterNumber !== undefined) headerParts.push(`第 ${input.chapterNumber} 章`)
  if (input.sceneTitle) headerParts.push(`场景/标题：${input.sceneTitle}`)

  const userSections: string[] = [
    `【结算元信息】${headerParts.join(" | ")}`,
    "",
    "【当前变量树快照 (JSON)】",
    "```json",
    JSON.stringify(input.currentVariables, null, 2),
    "```",
  ]

  if (legacyBlocks.length > 0) {
    userSections.push(
      "",
      "【检测到的传统纯文本状态块（请将其中的属性变动一并转为 RFC 6902 patches）】",
      ...legacyBlocks.map((block, idx) => `--- 状态块 #${idx + 1} ---\n${block}`),
    )
  }

  userSections.push("", "【本轮新增正文 / 剧情文本】", input.proseText.trim())

  if (input.extraInstructions) {
    userSections.push("", "【附加约束】", input.extraInstructions.trim())
  }

  return {
    systemPrompt,
    userPrompt: userSections.join("\n"),
    mode: input.mode,
    chapterNumber: input.chapterNumber,
    volumeNumber: input.volumeNumber,
    sceneTitle: input.sceneTitle,
    legacyStatusBlocks: [...legacyBlocks],
  }
}

function extractBalancedJsonObject(text: string): string | null {
  const start = text.indexOf("{")
  if (start === -1) return null

  let depth = 0
  let inString = false
  let escaped = false

  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === "\\") {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }

    if (ch === '"') {
      inString = true
    } else if (ch === "{") {
      depth++
    } else if (ch === "}") {
      depth--
      if (depth === 0) {
        return text.slice(start, i + 1)
      }
    }
  }
  return null
}

/**
 * Parses and validates the JSON payload returned by the Logistics Model slot.
 */
export function parseLogisticsSettlementResponse(rawResponse: string): LogisticsSettlementPayload {
  // Strip reasoning tags emitted by thinking models
  const withoutThinking = rawResponse
    .replace(/<(?:think|thinking|reasoning)\b[^>]*>[\s\S]*?<\/(?:think|thinking|reasoning)>/gi, "")
    .trim()

  const fenceMatch = withoutThinking.match(/```(?:json|jsonc)?\s*\n([\s\S]*?)```/i)
  const candidate = fenceMatch ? fenceMatch[1].trim() : extractBalancedJsonObject(withoutThinking)

  if (!candidate) {
    throw new SettlementParseError(
      "Could not locate a JSON object in Logistics Model settlement response",
      rawResponse,
    )
  }

  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(sanitizeRelaxedJson(candidate))
  } catch (err) {
    throw new SettlementParseError(
      `Invalid JSON in Logistics Model settlement response: ${err instanceof Error ? err.message : String(err)}`,
      rawResponse,
    )
  }

  const validated = logisticsPayloadSchema.safeParse(parsedJson)
  if (!validated.success) {
    const details = validated.error.issues
      .map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`)
      .join("; ")
    throw new SettlementParseError(
      `Logistics Model settlement payload failed schema validation: ${details}`,
      rawResponse,
    )
  }

  return validated.data
}
