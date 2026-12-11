/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Default Web-Novel Variable Schema initializer and domain helpers.
 */

import {
  defaultNovelStateSchema,
  type CharacterStateRecord,
  type DefaultNovelState,
  type ForeshadowingItem,
  type ForeshadowingStatus,
  type NarrativePosition,
  type RevealStatus,
  type TimelineEvent,
  type VariableTree,
} from "../types.ts"
import { deepClone, isPlainObject } from "./clone.ts"

export interface DefaultNovelInitOptions {
  position?: Partial<NarrativePosition>
  characters?: Record<string, Partial<CharacterStateRecord>>
  foreshadowing?: ForeshadowingItem[]
  timeline_events?: TimelineEvent[]
  long_term_constraints?: string[]
  next_chapter_commitments?: string[]
  writing_style?: string
}

/**
 * Initializes the canonical OpenTrope Default Web-Novel Variable Schema for native novel projects.
 */
export function createDefaultNovelSchema(init?: DefaultNovelInitOptions): DefaultNovelState {
  const characters: Record<string, CharacterStateRecord> = {}
  if (init?.characters) {
    for (const [name, partial] of Object.entries(init.characters)) {
      characters[name] = {
        identity: partial.identity ?? "",
        location: partial.location ?? "",
        goal: partial.goal ?? "",
        state: partial.state ?? "正常",
        resources: partial.resources ? [...partial.resources] : [],
        relationships: partial.relationships ? { ...partial.relationships } : {},
        knowledge: partial.knowledge ? [...partial.knowledge] : [],
      }
    }
  }

  const state: DefaultNovelState = {
    position: {
      volume: init?.position?.volume ?? 1,
      chapter: init?.position?.chapter ?? 1,
      story_time: init?.position?.story_time ?? "",
      scene: init?.position?.scene ?? "",
    },
    characters,
    foreshadowing: init?.foreshadowing ? deepClone(init.foreshadowing as unknown as VariableTree[]) as unknown as ForeshadowingItem[] : [],
    timeline_events: init?.timeline_events ? deepClone(init.timeline_events as unknown as VariableTree[]) as unknown as TimelineEvent[] : [],
    long_term_constraints: init?.long_term_constraints ? [...init.long_term_constraints] : [],
    next_chapter_commitments: init?.next_chapter_commitments ? [...init.next_chapter_commitments] : [],
  }

  if (init?.writing_style !== undefined) {
    state.writing_style = init.writing_style
  }

  return state
}

/**
 * Validates whether a variable tree conforms to the Default Web-Novel Variable Schema.
 */
export function validateNovelState(tree: VariableTree): {
  valid: boolean
  data?: DefaultNovelState
  issues: string[]
} {
  const parsed = defaultNovelStateSchema.safeParse(tree)
  if (parsed.success) {
    return { valid: true, data: parsed.data as DefaultNovelState, issues: [] }
  }
  return {
    valid: false,
    issues: parsed.error.issues.map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`),
  }
}

/**
 * Ensures default web-novel schema sections exist on an arbitrary VariableTree without overwriting
 * existing custom MVU keys (such as `stat_data`).
 */
export function ensureNovelSchemaDefaults(tree: VariableTree): VariableTree {
  const cloned = deepClone(tree)
  const defaults = createDefaultNovelSchema()
  if (!isPlainObject(cloned.position)) {
    cloned.position = defaults.position as unknown as VariableTree
  }
  if (!isPlainObject(cloned.characters)) {
    cloned.characters = {}
  }
  if (!Array.isArray(cloned.foreshadowing)) {
    cloned.foreshadowing = []
  }
  if (!Array.isArray(cloned.timeline_events)) {
    cloned.timeline_events = []
  }
  if (!Array.isArray(cloned.long_term_constraints)) {
    cloned.long_term_constraints = []
  }
  if (!Array.isArray(cloned.next_chapter_commitments)) {
    cloned.next_chapter_commitments = []
  }
  return cloned
}

export function createForeshadowingItem(input: {
  id: string
  summary: string
  status?: ForeshadowingStatus
  planted_chapter: number
  planned_chapter?: number | null
  resolved_chapter?: number | null
  notes?: string
}): ForeshadowingItem {
  return {
    id: input.id,
    summary: input.summary,
    status: input.status ?? "已埋",
    planted_chapter: input.planted_chapter,
    planned_chapter: input.planned_chapter ?? null,
    ...(input.resolved_chapter !== undefined ? { resolved_chapter: input.resolved_chapter } : {}),
    ...(input.notes !== undefined ? { notes: input.notes } : {}),
  }
}

export function createTimelineEvent(input: {
  id: string
  objective_fact: string
  reader_knowledge: string
  reveal_status?: RevealStatus
  chapter?: number
  story_time?: string
  involved_characters?: string[]
}): TimelineEvent {
  return {
    id: input.id,
    objective_fact: input.objective_fact,
    reader_knowledge: input.reader_knowledge,
    reveal_status: input.reveal_status ?? "未揭示",
    ...(input.chapter !== undefined ? { chapter: input.chapter } : {}),
    ...(input.story_time !== undefined ? { story_time: input.story_time } : {}),
    ...(input.involved_characters !== undefined ? { involved_characters: input.involved_characters } : {}),
  }
}
