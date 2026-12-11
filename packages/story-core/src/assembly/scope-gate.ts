/**
 * @opentrope/story-core — Strict Scoped Prompt Assembly Guard
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Enforces strict scope gating for Tavern Preset + World Info + Variable assembly:
 * - ACTIVE ONLY when:
 *     1) Active primary mode is `tavern`, OR
 *     2) Main session activates a long-form writing orchestration skill (`story`, `story-long-write`), OR
 *     3) Dispatched subagent is a creative subagent (`story-architect`, `narrative-writer`, `character-designer`).
 * - EXEMPT when:
 *     1) Plain chat session with no active writing-orchestration skill,
 *     2) Lean short-story writing (`story-short-write`) or non-orchestration skills,
 *     3) Objective / analytical subagents (`consistency-checker`, `chapter-extractor`,
 *        `story-explorer`, `story-researcher`).
 */

import type { SkillName, StoryMode, SubagentName } from "../types.ts"
import { isCreativeSubagent, isObjectiveSubagent } from "../registry/subagents.ts"
import { isTavernScopeSkill } from "../registry/skills.ts"

export interface ScopeGateContext {
  mode: StoryMode
  sessionKind: "main" | "subagent"
  activeSkill?: SkillName | string | null
  subagentName?: SubagentName | string | null
  /**
   * Optional explicit override flag for short-story or custom experimental runs.
   * Defaults to false so short-story mode stays strictly lean.
   */
  forceEnable?: boolean
  forceDisable?: boolean
}

export interface ScopeGateDecision {
  active: boolean
  reason: string
  applyTavernPreset: boolean
  applyWorldInfo: boolean
  applyVariables: boolean
  overlayMode: "tavern" | "write" | "none"
}

export class ScopeGate {
  evaluate(ctx: ScopeGateContext): ScopeGateDecision {
    if (ctx.forceDisable) {
      return {
        active: false,
        reason: "Explicitly disabled by caller override",
        applyTavernPreset: false,
        applyWorldInfo: false,
        applyVariables: false,
        overlayMode: "none",
      }
    }

    // Rule 1: Subagent sessions follow strict creative vs objective classification
    // (objective subagents are ALWAYS exempt, even if invoked while main session is in tavern/write mode)
    if (ctx.sessionKind === "subagent") {
      if (isObjectiveSubagent(ctx.subagentName ?? undefined)) {
        return {
          active: false,
          reason: `Objective subagent '${ctx.subagentName}' is strictly exempt from Tavern Preset/WorldInfo/Variable assembly`,
          applyTavernPreset: false,
          applyWorldInfo: false,
          applyVariables: false,
          overlayMode: "none",
        }
      }

      if (isCreativeSubagent(ctx.subagentName ?? undefined)) {
        const overlayMode = ctx.mode === "tavern" ? "tavern" : "write"
        return {
          active: true,
          reason: `Creative subagent '${ctx.subagentName}' mounts Tavern Preset + WorldInfo + Variables with '${overlayMode}' overlay`,
          applyTavernPreset: true,
          applyWorldInfo: true,
          applyVariables: true,
          overlayMode,
        }
      }

      return {
        active: false,
        reason: `Unregistered subagent '${ctx.subagentName ?? "unknown"}' is exempt by default`,
        applyTavernPreset: false,
        applyWorldInfo: false,
        applyVariables: false,
        overlayMode: "none",
      }
    }

    // Rule 2: Main session in `tavern` mode always activates full Tavern assembly with `tavern` overlay
    if (ctx.mode === "tavern") {
      return {
        active: true,
        reason: "Main session in 'tavern' primary mode activates full Tavern Preset + WorldInfo + Variable assembly",
        applyTavernPreset: true,
        applyWorldInfo: true,
        applyVariables: true,
        overlayMode: "tavern",
      }
    }

    // Rule 3: Main session in `plan` or `write` mode activates ONLY for writing-orchestration skills
    // (`story`, `story-long-write`); plain chat & lean `story-short-write` stay strictly exempt.
    if (ctx.activeSkill && isTavernScopeSkill(ctx.activeSkill)) {
      return {
        active: true,
        reason: `Main session with active writing-orchestration skill '${ctx.activeSkill}' mounts Tavern assembly with 'write' overlay`,
        applyTavernPreset: true,
        applyWorldInfo: true,
        applyVariables: true,
        overlayMode: "write",
      }
    }

    if (ctx.forceEnable) {
      return {
        active: true,
        reason: "Explicitly enabled by caller override",
        applyTavernPreset: true,
        applyWorldInfo: true,
        applyVariables: true,
        overlayMode: "write",
      }
    }

    const skillDesc = ctx.activeSkill ? `skill '${ctx.activeSkill}'` : "plain chat (no active skill)"
    return {
      active: false,
      reason: `Main session in '${ctx.mode}' mode with ${skillDesc} is exempt from Tavern Preset assembly`,
      applyTavernPreset: false,
      applyWorldInfo: false,
      applyVariables: false,
      overlayMode: "none",
    }
  }
}

export const defaultScopeGate = new ScopeGate()
