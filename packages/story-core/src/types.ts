/**
 * @opentrope/story-core — Core Domain Types & Adapter Contracts
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Defines foundational domain models for OpenTrope's 3-mode orchestrator,
 * multi-provider preset routing, scoped prompt assembly, Stream-to-Disk
 * execution, flywheel workflows, and adapter interfaces to sibling packages.
 */

export type StoryMode = "plan" | "write" | "tavern"

export type AllStoryModes = StoryMode | "build"

export type BuildPresetMode = "off" | "light" | "full"

export type BookFormat = "long" | "short"

export type ModelSlotName = "main" | "planner" | "logistics"

export type SubagentName =
  | "story-architect"
  | "narrative-writer"
  | "character-designer"
  | "consistency-checker"
  | "chapter-extractor"
  | "story-explorer"
  | "story-researcher"

export type SkillName =
  | "story"
  | "story-long-write"
  | "story-short-write"
  | "story-long-analyze"
  | "story-short-analyze"
  | "story-long-scan"
  | "story-short-scan"
  | "story-import"
  | "story-review"
  | "story-deslop"
  | "story-cover"
  | "story-publish"
  | "story-setup"
  | "browser-cdp"

/**
 * Aligns with @opencode/schema/config/opentrope ModelSlots.
 */
export interface ModelSlotEndpoint {
  provider_id: string
  model_id: string
  temperature?: number
  max_tokens?: number
}

export interface ModelSlotsConfig {
  main: ModelSlotEndpoint
  planner?: ModelSlotEndpoint
  logistics?: ModelSlotEndpoint
}

/**
 * Aligns with @opencode/schema/config/opentrope PresetBinding.
 */
export interface PresetBindingRule {
  id?: string
  provider_id: string
  model_glob: string
  preset: string
  overlay?: PresetOverlayConfig
  enabled?: boolean
  priority?: number
}

export interface PresetOverlayConfig {
  mode?: AllStoryModes
  disableIdentifiers?: string[]
  enableIdentifiers?: string[]
  promptOverrides?: Record<string, boolean>
  regexOverrides?: Record<string, boolean>
  worldbookOverrides?: Record<string, boolean>
  styleSectionOverrides?: Record<string, boolean>
  disableCategories?: OverlayFilterCategory[]
  stripTrailingPrefill?: boolean
}

export type OverlayFilterCategory =
  | "forced_second_person_pov"
  | "anti_impersonation"
  | "interactive_choice_buttons"
  | "frontend_script_ui"

/**
 * Portable SillyTavern-compatible Preset model consumed by story-core.
 * Structurally compatible with @opentrope/tavern-compat parsed presets.
 */
export interface PresetPromptEntry {
  identifier: string
  name: string
  role?: "system" | "user" | "assistant"
  content?: string
  system_prompt?: boolean
  marker?: boolean
  enabled?: boolean
  injection_position?: number
  injection_depth?: number
  injection_order?: number
  forbid_overrides?: boolean
  [key: string]: unknown
}

export interface PresetOrderItem {
  identifier: string
  enabled: boolean
}

export interface PresetOrderGroup {
  character_id: number
  order: PresetOrderItem[]
}

export interface PresetRegexScript {
  id?: string
  scriptName: string
  findRegex: string
  replaceString: string
  trimStrings?: string[]
  placement: number[]
  disabled?: boolean
  markdownOnly?: boolean
  promptOnly?: boolean
  runOnEdit?: boolean
  substituteRegex?: number
  minDepth?: number | null
  maxDepth?: number | null
}

export interface PresetSamplingParams {
  temperature?: number
  top_p?: number
  top_k?: number
  min_p?: number
  frequency_penalty?: number
  presence_penalty?: number
  repetition_penalty?: number
  max_tokens?: number
  squash_system_messages?: boolean
  function_calling?: boolean
}

export interface TavernPresetDocument {
  name?: string
  temperature?: number
  top_p?: number
  top_k?: number
  min_p?: number
  frequency_penalty?: number
  presence_penalty?: number
  repetition_penalty?: number
  openai_max_tokens?: number
  squash_system_messages?: boolean
  function_calling?: boolean
  prompts: PresetPromptEntry[]
  prompt_order?: PresetOrderGroup[]
  extensions?: {
    regex_scripts?: PresetRegexScript[]
    [key: string]: unknown
  }
  [key: string]: unknown
}

/**
 * Portable CCv3 Character Card & Lorebook shapes structurally compatible
 * with @opentrope/tavern-compat.
 */
export interface OpenTropeArchetypeExtension {
  anonymized: true
  sourceGenre?: string
  roleSlot: string
  personalityTraits: string[]
  motivationChain: string[]
  speechStyleTag?: string
  conflictHooks: string[]
  payoffMechanisms: string[]
  relationshipDynamics: Array<{
    targetSlot: string
    tensionType: string
    arcProgression: string
  }>
  tabooList: string[]
  anonymizationMapVersion: "1.0"
}

export interface OpenTropeCardExtension {
  version: "1.0"
  sourceBook?: string
  isOriginalAsset?: boolean
  tropeTags?: string[]
  characterArc?: string
  speechTaboos?: string[]
  archetype?: OpenTropeArchetypeExtension
}

export interface LorebookEntryRecord {
  id?: number | string
  uid?: number | string
  keys: string[]
  secondary_keys?: string[]
  comment?: string
  name?: string
  content: string
  constant?: boolean
  selective?: boolean
  selectiveLogic?: number
  insertion_order: number
  enabled: boolean
  position?: string | number
  depth?: number
  priority?: number
  extensions?: Record<string, unknown>
}

export interface LorebookDocument {
  name?: string
  description?: string
  scan_depth?: number
  token_budget?: number
  recursive_scanning?: boolean
  extensions?: Record<string, unknown>
  entries: LorebookEntryRecord[]
}

export interface CharacterCardV3Document {
  spec: "chara_card_v3"
  spec_version: "3.0"
  data: {
    name: string
    description: string
    personality: string
    scenario: string
    first_mes: string
    mes_example: string
    creator_notes?: string
    system_prompt?: string
    post_history_instructions?: string
    alternate_greetings?: string[]
    tags?: string[]
    creator?: string
    character_version?: string
    character_book?: LorebookDocument
    extensions?: {
      opentrope?: OpenTropeCardExtension
      regex_scripts?: PresetRegexScript[]
      tavern_helper?: unknown
      depth_prompt?: {
        prompt: string
        depth: number
        role?: "system" | "user" | "assistant"
      }
      [key: string]: unknown
    }
  }
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool"
  content: string
  name?: string
  tool_calls?: Array<{
    id?: string
    type?: string
    function?: {
      name: string
      arguments: string
    }
  }>
  tool_call_id?: string
}

export interface HostToolSpec {
  name: string
  description?: string
  parameters?: Record<string, unknown>
}

export interface StreamChunk {
  delta: string
  reasoningDelta?: string
  finishReason?: "stop" | "length" | "tool_calls" | "content_filter" | null
}

export interface LlmGenerationRequest {
  providerId: string
  modelId: string
  messages: ChatMessage[]
  sampling: PresetSamplingParams
  /**
   * Host tools exposed to the model. In Stream-to-Disk creative turns,
   * host file tools (write/edit/patch/shell) are unmounted (`[]`),
   * while preset-injected custom tool definitions may still pass via `presetTools`.
   */
  hostTools: HostToolSpec[]
  presetTools?: HostToolSpec[]
  metadata?: Record<string, unknown>
}

export interface LlmStreamAdapter {
  stream(request: LlmGenerationRequest): AsyncIterable<StreamChunk>
  complete?(request: LlmGenerationRequest): Promise<string>
}

export interface VariableTree {
  [key: string]: unknown
}

export interface FloorNodeRecord {
  id: string
  branchId: string
  floorIndex: number
  role: "user" | "assistant" | "system"
  speaker: string
  content: string
  swipes?: string[]
  activeSwipeIndex?: number
  variables?: VariableTree
  timestamp?: string
}

export interface BranchMergeReport {
  branchId: string
  targetBranch: string
  mergedPaths: string[]
  conflicts: Array<{
    path: string
    mainValue: unknown
    branchValue: unknown
    resolution?: string
  }>
  newSnapshotId: string
}

export interface SettlementResult {
  track: "inline" | "logistics" | "noop"
  appliedPatches: number
  summaryUpdated: boolean
  newSnapshotId?: string
  warnings?: string[]
}

/**
 * Structural adapter to @opentrope/story-state.
 */
export interface StoryStateBridge {
  getLatestVariables(branchId?: string): Promise<VariableTree>
  getWorldInfoPreScanText(branchId?: string): Promise<{ text: string; shouldScan: true }>
  recallSummaries(branchId: string, options?: { maxTokens?: number }): Promise<string>
  resolveXbGetVar(key: string, branchId?: string): Promise<string>
  commitChapterSnapshot(input: {
    chapterNumber: number
    chapterTitle: string
    filePath: string
    prose: string
    variables?: VariableTree
    summary?: string
  }): Promise<{ snapshotId: string }>
  forkBranch(fromSnapshotId: string, branchName: string): Promise<{ branchId: string }>
  appendFloor(
    branchId: string,
    input: {
      role: "user" | "assistant" | "system"
      speaker: string
      content: string
      swipes?: string[]
      activeSwipeIndex?: number
      variables?: VariableTree
    },
  ): Promise<FloorNodeRecord>
  extractFloorRange(branchId: string, fromFloor: number, toFloor: number): Promise<FloorNodeRecord[]>
  mergeVariablesToMain(
    branchId: string,
    strategy: "prefer_branch" | "prefer_main" | "three_way" | "manual",
  ): Promise<BranchMergeReport>
  settleTurn(input: {
    mode: StoryMode
    branchId: string
    chapterNumber?: number
    rawOutput: string
    cleanedProse: string
    legacyStatusBlocks?: string[]
    logisticsComplete?: (prompt: string) => Promise<string>
  }): Promise<SettlementResult>
}

/**
 * Structural adapter to @opentrope/tavern-compat.
 */
export interface TavernCompatBridge {
  parsePreset(raw: unknown): TavernPresetDocument
  extractSamplingParams(preset: TavernPresetDocument): PresetSamplingParams
  scanWorldInfo(
    entries: LorebookEntryRecord[],
    input: {
      recentMessages: string[]
      virtualScanTexts?: Array<{ text: string; shouldScan?: boolean; source?: string }>
      tokenBudget?: number
      scanDepth?: number
      recursive?: boolean
      variables?: VariableTree
      charName?: string
      userName?: string
    },
  ): Promise<{
    beforeChar: LorebookEntryRecord[]
    afterChar: LorebookEntryRecord[]
    atDepth: Array<{ entry: LorebookEntryRecord; depth: number; role?: "system" | "user" | "assistant" }>
    activatedIds: Array<string | number>
  }>
  applyRegexScripts(
    text: string,
    scripts: PresetRegexScript[],
    options: { placement: number; isMarkdown?: boolean; isPrompt?: boolean; depth?: number },
  ): string
  evaluateMacros(
    text: string,
    context: {
      charName?: string
      userName?: string
      lastMessage?: string
      lastUserMessage?: string
      getVar?: (path: string) => unknown
      getMessageVar?: (path: string) => unknown
      getXbVar?: (key: string) => string
    },
  ): string
  decodeCardFromPng?(buf: Uint8Array): CharacterCardV3Document
  decodeCardFromJson?(raw: unknown): CharacterCardV3Document
}
