/**
 * @opentrope/story-core — Refactored Built-in 7 Subagent Registry
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Defines the canonical runtime metadata, model slot assignments, tool permissions,
 * and Tavern Prompt Assembly eligibility for OpenTrope's 7 built-in writing subagents.
 * Methodology prompt prose lives cleanly separated in `templates/oh-story/agents/`.
 */

import type { ModelSlotName, SubagentName } from "../types.ts"

export interface SubagentDefinition {
  name: SubagentName
  displayName: string
  category: "creative" | "objective"
  modelSlot: ModelSlotName
  /**
   * Scope gate flag: ONLY creative subagents (story-architect, narrative-writer,
   * character-designer) mount Tavern Preset + World Info + Variable assembly.
   * Objective subagents remain completely exempt to preserve analytical precision.
   */
  tavernAssemblyEligible: boolean
  /**
   * Whether this subagent executes prose generation via Stream-to-Disk
   * (host file tools unmounted during generation turn).
   */
  streamToDiskEligible: boolean
  readOnly: boolean
  allowedTools: string[]
  disallowedTools: string[]
  maxTurns: number
  summary: string
  templateRelativePath: string
}

export const BUILTIN_SUBAGENTS: Readonly<Record<SubagentName, SubagentDefinition>> = Object.freeze({
  "story-architect": Object.freeze({
    name: "story-architect",
    displayName: "Story Architect",
    category: "creative",
    modelSlot: "planner",
    tavernAssemblyEligible: true,
    streamToDiskEligible: false,
    readOnly: false,
    allowedTools: ["read", "glob", "grep", "write", "edit", "story_outline_view", "story_chapter_check", "story_export_analysis_cards"],
    disallowedTools: ["shell"],
    maxTurns: 30,
    summary:
      "Designs core tropes, worldbuilding lorebooks, volume/chapter outlines, hooks, reversals, and pacing arcs.",
    templateRelativePath: "agents/story-architect.md",
  }),
  "narrative-writer": Object.freeze({
    name: "narrative-writer",
    displayName: "Narrative Writer",
    category: "creative",
    modelSlot: "main",
    tavernAssemblyEligible: true,
    streamToDiskEligible: true,
    readOnly: false,
    allowedTools: ["read", "glob", "grep", "story_outline_view", "story_chapter_check", "story_ai_patterns"],
    disallowedTools: [],
    maxTurns: 30,
    summary:
      "Generates literary novel chapters via Stream-to-Disk, performs targeted revisions, and executes 3-layer deslopping.",
    templateRelativePath: "agents/narrative-writer.md",
  }),
  "character-designer": Object.freeze({
    name: "character-designer",
    displayName: "Character Designer",
    category: "creative",
    modelSlot: "planner",
    tavernAssemblyEligible: true,
    streamToDiskEligible: false,
    readOnly: false,
    allowedTools: ["read", "glob", "grep", "write", "edit", "story_outline_view", "story_chapter_check", "story_export_analysis_cards"],
    disallowedTools: ["shell"],
    maxTurns: 25,
    summary:
      "Authors CCv3 character cards, dialogue voice sheets, motivation chains, character arcs, and relationship dynamics.",
    templateRelativePath: "agents/character-designer.md",
  }),
  "consistency-checker": Object.freeze({
    name: "consistency-checker",
    displayName: "Consistency Checker",
    category: "objective",
    modelSlot: "logistics",
    tavernAssemblyEligible: false,
    streamToDiskEligible: false,
    readOnly: true,
    allowedTools: ["read", "glob", "grep", "story_outline_view", "story_chapter_check", "story_ai_patterns"],
    disallowedTools: ["write", "edit", "patch", "shell"],
    maxTurns: 15,
    summary:
      "Read-only factual, timeline, variable-state, foreshadowing, and rule-boundary auditor emitting S1–S4 reports.",
    templateRelativePath: "agents/consistency-checker.md",
  }),
  "chapter-extractor": Object.freeze({
    name: "chapter-extractor",
    displayName: "Chapter Extractor",
    category: "objective",
    modelSlot: "logistics",
    tavernAssemblyEligible: false,
    streamToDiskEligible: false,
    readOnly: false,
    allowedTools: ["read", "glob", "grep", "write", "edit", "story_outline_view", "story_chapter_check", "story_export_analysis_cards"],
    disallowedTools: ["shell"],
    maxTurns: 20,
    summary:
      "Extracts structured chapter facts, plot beats, causality chains, and character/setting evidence during book analysis.",
    templateRelativePath: "agents/chapter-extractor.md",
  }),
  "story-explorer": Object.freeze({
    name: "story-explorer",
    displayName: "Story Explorer",
    category: "objective",
    modelSlot: "logistics",
    tavernAssemblyEligible: false,
    streamToDiskEligible: false,
    readOnly: true,
    allowedTools: ["read", "glob", "grep", "story_outline_view", "story_chapter_check", "story_ai_patterns"],
    disallowedTools: ["write", "edit", "patch", "shell"],
    maxTurns: 15,
    summary:
      "Read-only structured project query agent retrieving character states, foreshadowing lists, timelines, and progress.",
    templateRelativePath: "agents/story-explorer.md",
  }),
  "story-researcher": Object.freeze({
    name: "story-researcher",
    displayName: "Story Researcher",
    category: "objective",
    modelSlot: "planner",
    tavernAssemblyEligible: false,
    streamToDiskEligible: false,
    readOnly: false,
    allowedTools: ["read", "glob", "grep", "write", "websearch"],
    disallowedTools: ["edit"],
    maxTurns: 20,
    summary:
      "External factual verification and domain material researcher writing sourced reference sheets under 参考资料/.",
    templateRelativePath: "agents/story-researcher.md",
  }),
})

export const CREATIVE_SUBAGENTS: ReadonlySet<SubagentName> = new Set([
  "story-architect",
  "narrative-writer",
  "character-designer",
])

export const OBJECTIVE_SUBAGENTS: ReadonlySet<SubagentName> = new Set([
  "consistency-checker",
  "chapter-extractor",
  "story-explorer",
  "story-researcher",
])

export function getSubagentDefinition(name: SubagentName): SubagentDefinition {
  return BUILTIN_SUBAGENTS[name]
}

export function listSubagentDefinitions(): SubagentDefinition[] {
  return Object.values(BUILTIN_SUBAGENTS)
}

export function isCreativeSubagent(name: string | undefined): name is SubagentName {
  return typeof name === "string" && CREATIVE_SUBAGENTS.has(name as SubagentName)
}

export function isObjectiveSubagent(name: string | undefined): name is SubagentName {
  return typeof name === "string" && OBJECTIVE_SUBAGENTS.has(name as SubagentName)
}
