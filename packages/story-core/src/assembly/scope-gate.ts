/**
 * @opentrope/story-core — Strict Scoped Prompt Assembly Guard
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Evaluates preset, style-guide (`文风.md`), World Info, and variable scope:
 * - Primary story modes (`plan`, `write`, `tavern`) auto-apply across main sessions,
 *   spawned subagents (inheriting rootMode), and utility requests (`compaction`,
 *   `title`, `summary`), except lean `story-short-write` outside `tavern`.
 * - Coding mode (`build`) is isolated by default (`build_preset = "off"`) and
 *   supports opt-in `"light"` (style + WorldInfo + variables) or `"full"` (Tool-Safe preset).
 */

import type { AllStoryModes, BuildPresetMode, SkillName, SubagentName } from "../types.ts"

export interface ScopeGateContext {
  mode: AllStoryModes
  sessionKind: "main" | "subagent" | "utility"
  rootMode?: AllStoryModes
  buildPreset?: BuildPresetMode
  activeSkill?: SkillName | string | null
  subagentName?: SubagentName | string | null
  /**
   * Optional explicit override flag for experimental runs.
   */
  forceEnable?: boolean
  forceDisable?: boolean
}

export interface ScopeGateDecision {
  active: boolean
  level: "none" | "light" | "full"
  reason: string
  applyTavernPreset: boolean
  applyStyleGuide: boolean
  applyWorldInfo: boolean
  applyVariables: boolean
  overlayMode: AllStoryModes | "none"
}

export class ScopeGate {
  evaluate(ctx: ScopeGateContext): ScopeGateDecision {
    if (ctx.forceDisable) {
      return {
        active: false,
        level: "none",
        reason: "Explicitly disabled by caller override",
        applyTavernPreset: false,
        applyStyleGuide: false,
        applyWorldInfo: false,
        applyVariables: false,
        overlayMode: "none",
      }
    }

    const owningMode: AllStoryModes = ctx.rootMode ?? ctx.mode

    if (ctx.forceEnable) {
      return {
        active: true,
        level: "full",
        reason: `Explicitly enabled by caller override with '${owningMode}' overlay`,
        applyTavernPreset: true,
        applyStyleGuide: true,
        applyWorldInfo: true,
        applyVariables: true,
        overlayMode: owningMode,
      }
    }

    if (owningMode === "build") {
      const buildPreset: BuildPresetMode = ctx.buildPreset ?? "off"
      if (buildPreset === "off") {
        return {
          active: false,
          level: "none",
          reason: "Build mode is isolated with build_preset='off'",
          applyTavernPreset: false,
          applyStyleGuide: false,
          applyWorldInfo: false,
          applyVariables: false,
          overlayMode: "none",
        }
      }
      if (buildPreset === "light") {
        return {
          active: true,
          level: "light",
          reason: "Build mode with build_preset='light' mounts style guide, WorldInfo, and variable summary only",
          applyTavernPreset: false,
          applyStyleGuide: true,
          applyWorldInfo: true,
          applyVariables: true,
          overlayMode: "build",
        }
      }
      return {
        active: true,
        level: "full",
        reason: "Build mode with build_preset='full' mounts Tool-Safe Tavern Preset + style assembly",
        applyTavernPreset: true,
        applyStyleGuide: true,
        applyWorldInfo: true,
        applyVariables: true,
        overlayMode: "build",
      }
    }

    if (ctx.activeSkill === "story-short-write" && owningMode !== "tavern") {
      return {
        active: false,
        level: "none",
        reason: "Lean short-story skill 'story-short-write' stays exempt from Tavern Preset assembly",
        applyTavernPreset: false,
        applyStyleGuide: false,
        applyWorldInfo: false,
        applyVariables: false,
        overlayMode: "none",
      }
    }

    return {
      active: true,
      level: "full",
      reason: `Mode '${owningMode}' (${ctx.sessionKind}${ctx.subagentName ? `:${ctx.subagentName}` : ""}) auto-applies preset + style + WorldInfo + variables`,
      applyTavernPreset: true,
      applyStyleGuide: true,
      applyWorldInfo: true,
      applyVariables: true,
      overlayMode: owningMode,
    }
  }
}

export const defaultScopeGate = new ScopeGate()
