/**
 * @opentrope/story-core — Tool-Calling Turn Clamper
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * When the host coordinator or an analytical/retrieval subagent (`story-explorer`,
 * `story-researcher`, `consistency-checker`, `chapter-extractor`) executes a turn
 * with active host tools (`read`, `grep`, `glob`, `task`, etc.), high-temperature
 * creative presets and trailing `assistant` prefill messages break provider-side
 * tool-call JSON generation. This clamper deterministically normalizes sampling
 * temperature and strips trailing `assistant` prefills on tool-calling turns.
 */

import type { ChatMessage, HostToolSpec, PresetSamplingParams } from "../types.ts"

export interface ToolTurnClampOptions {
  maxTemperature?: number
  maxTopP?: number
  stripTrailingPrefills?: boolean
  clearPresetToolCalls?: boolean
}

export interface ToolTurnClampResult {
  messages: ChatMessage[]
  sampling: PresetSamplingParams
  audit: {
    temperatureClamped: boolean
    originalTemperature?: number
    clampedTemperature?: number
    topPClamped: boolean
    strippedPrefillCount: number
    strippedPrefills: string[]
  }
}

export class ToolTurnClamper {
  private readonly defaultMaxTemperature: number
  private readonly defaultMaxTopP: number

  constructor(options?: { maxTemperature?: number; maxTopP?: number }) {
    this.defaultMaxTemperature = options?.maxTemperature ?? 0.3
    this.defaultMaxTopP = options?.maxTopP ?? 0.9
  }

  /**
   * Returns true when a turn has active host tools mounted and requires clamping.
   */
  requiresClamping(hostTools: HostToolSpec[] | undefined): boolean {
    return Array.isArray(hostTools) && hostTools.length > 0
  }

  clamp(
    messages: ChatMessage[],
    sampling: PresetSamplingParams,
    options?: ToolTurnClampOptions,
  ): ToolTurnClampResult {
    const maxTemp = options?.maxTemperature ?? this.defaultMaxTemperature
    const maxTopP = options?.maxTopP ?? this.defaultMaxTopP
    const stripPrefills = options?.stripTrailingPrefills ?? true

    const nextMessages = messages.map((m) => ({ ...m }))
    const strippedPrefills: string[] = []

    if (stripPrefills) {
      while (
        nextMessages.length > 0 &&
        nextMessages[nextMessages.length - 1].role === "assistant" &&
        !nextMessages[nextMessages.length - 1].tool_calls?.length
      ) {
        const removed = nextMessages.pop()!
        strippedPrefills.push(removed.content)
      }
    }

    const nextSampling: PresetSamplingParams = { ...sampling }
    let temperatureClamped = false
    const originalTemperature = sampling.temperature
    if (typeof nextSampling.temperature === "number" && nextSampling.temperature > maxTemp) {
      nextSampling.temperature = maxTemp
      temperatureClamped = true
    }

    let topPClamped = false
    if (typeof nextSampling.top_p === "number" && nextSampling.top_p > maxTopP) {
      nextSampling.top_p = maxTopP
      topPClamped = true
    }

    return {
      messages: nextMessages,
      sampling: nextSampling,
      audit: {
        temperatureClamped,
        originalTemperature,
        clampedTemperature: nextSampling.temperature,
        topPClamped,
        strippedPrefillCount: strippedPrefills.length,
        strippedPrefills: strippedPrefills.reverse(),
      },
    }
  }
}

export const defaultToolTurnClamper = new ToolTurnClamper()
