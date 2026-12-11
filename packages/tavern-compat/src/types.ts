/**
 * OpenTrope Tavern Compatibility Engine — Shared Type Definitions
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 * Copyright (C) 2026 OpenTrope Contributors
 *
 * Data models and enum constants are compatible with SillyTavern (AGPL-3.0)
 * and the Character Card V2 / V3 specifications.
 */

// ---------------------------------------------------------------------------
// World Info & Regex Enums (SillyTavern-compatible numeric values)
// ---------------------------------------------------------------------------

/** SillyTavern `world_info_logic` selective matching modes */
export enum WorldInfoLogic {
  AND_ANY = 0,
  NOT_ALL = 1,
  NOT_ANY = 2,
  AND_ALL = 3,
}

/** SillyTavern `world_info_position` insertion slots */
export enum WorldInfoPosition {
  BEFORE_CHAR = 0,
  AFTER_CHAR = 1,
  AN_TOP = 2,
  AN_BOTTOM = 3,
  AT_DEPTH = 4,
  EM_TOP = 5,
  EM_BOTTOM = 6,
  OUTLET = 7,
}

/** SillyTavern `world_info_role` for `AT_DEPTH` entries */
export enum WorldInfoRole {
  SYSTEM = 0,
  USER = 1,
  ASSISTANT = 2,
}

/** SillyTavern `regex_placement` scopes */
export enum RegexPlacement {
  MD_DISPLAY = 0,
  USER_INPUT = 1,
  AI_OUTPUT = 2,
  SLASH_COMMAND = 3,
  WORLD_INFO = 5,
  REASONING = 6,
}

/** SillyTavern `substitute_find_regex` modes */
export enum RegexSubstituteMode {
  NONE = 0,
  RAW = 1,
  ESCAPED = 2,
}

export type ChatRole = "system" | "user" | "assistant"

// ---------------------------------------------------------------------------
// Regex Script Types
// ---------------------------------------------------------------------------

export interface RegexScript {
  id: string
  scriptName: string
  findRegex: string
  replaceString: string
  trimStrings?: string[]
  placement: number[]
  disabled?: boolean
  markdownOnly?: boolean
  promptOnly?: boolean
  runOnEdit?: boolean
  substituteRegex?: RegexSubstituteMode | number
  minDepth?: number | null
  maxDepth?: number | null
  [key: string]: unknown
}

export interface RegexRunOptions {
  placement: RegexPlacement | number
  /** Current message depth from the end of chat (0 = latest message) */
  depth?: number
  /** True when rendering display/markdown output */
  isMarkdown?: boolean
  /** True when preparing prompt text sent to the LLM */
  isPrompt?: boolean
  /** True when invoked during user edit */
  isEdit?: boolean
  /** Optional macro substitution function used when substituteRegex != NONE */
  substituteMacros?: (pattern: string) => string
}

// ---------------------------------------------------------------------------
// CCv2 / CCv3 Character Card & Character Book Types
// ---------------------------------------------------------------------------

export interface OpenTropeCardArchetype {
  role?: string
  tropeTags?: string[]
  arc?: string
  conflictHooks?: string[]
  voiceTaboos?: string[]
  anonymized?: boolean
}

export interface OpenTropeCardExtension {
  archetype?: OpenTropeCardArchetype
  pacingRole?: string
  coolPoints?: string[]
  characterArc?: string
  voiceStyle?: string
  voiceTaboos?: string[]
  sourceCardKind?: CardKind
  [key: string]: unknown
}

export interface DepthPromptExtension {
  prompt: string
  depth: number
  role: ChatRole | number
}

export interface TavernHelperScript {
  id?: string
  name?: string
  type?: string
  enabled?: boolean
  content: string
  info?: string
  button?: unknown
  data?: Record<string, unknown>
  [key: string]: unknown
}

/**
 * In real CCv2/CCv3 cards, `extensions.tavern_helper` appears either as an
 * object `{ scripts: [...], variables: {...} }` OR as a serialized Map entry
 * array `[['scripts', [...]], ['variables', {...}]]`.
 */
export type TavernHelperExtension =
  | {
      scripts?: TavernHelperScript[]
      variables?: Record<string, unknown>
      [key: string]: unknown
    }
  | Array<[string, unknown]>

export interface CharacterCardExtensions {
  opentrope?: OpenTropeCardExtension
  regex_scripts?: RegexScript[]
  tavern_helper?: TavernHelperExtension
  depth_prompt?: DepthPromptExtension
  talkativeness?: string | number
  fav?: boolean
  world?: string
  [key: string]: unknown
}

export interface CharacterBookEntryExtensions {
  position?: WorldInfoPosition | number
  exclude_recursion?: boolean
  display_index?: number
  probability?: number
  useProbability?: boolean
  depth?: number
  selectiveLogic?: WorldInfoLogic | number
  group?: string
  group_override?: boolean
  group_weight?: number
  prevent_recursion?: boolean
  delay_until_recursion?: boolean | number
  scan_depth?: number | null
  match_whole_words?: boolean | null
  use_group_scoring?: boolean | null
  case_sensitive?: boolean | null
  automation_id?: string
  role?: WorldInfoRole | number
  vectorized?: boolean
  sticky?: number | null
  cooldown?: number | null
  delay?: number | null
  ignore_budget?: boolean
  outlet_name?: string
  match_persona_description?: boolean
  match_character_description?: boolean
  match_character_personality?: boolean
  match_character_depth_prompt?: boolean
  match_scenario?: boolean
  match_creator_notes?: boolean
  triggers?: string[]
  stcard_type?: string
  [key: string]: unknown
}

export interface CharacterBookEntry {
  id?: number | string
  uid?: number | string
  keys: string[]
  secondary_keys?: string[]
  comment?: string
  content: string
  constant?: boolean
  selective?: boolean
  insertion_order: number
  enabled?: boolean
  position?: "before_char" | "after_char" | string | number
  use_regex?: boolean
  name?: string
  priority?: number
  case_sensitive?: boolean
  scan_depth?: number | null
  extensions?: CharacterBookEntryExtensions
  [key: string]: unknown
}

export interface CharacterBook {
  name?: string
  description?: string
  scan_depth?: number
  token_budget?: number
  recursive_scanning?: boolean
  extensions?: Record<string, unknown>
  entries: CharacterBookEntry[]
  [key: string]: unknown
}

export interface CharacterCardAsset {
  type: string
  uri: string
  name: string
  ext: string
}

export interface CharacterCardData {
  name: string
  description: string
  personality: string
  scenario: string
  first_mes: string
  mes_example: string
  creator_notes: string
  system_prompt: string
  post_history_instructions: string
  alternate_greetings: string[]
  character_book?: CharacterBook
  tags: string[]
  creator: string
  character_version: string
  extensions: CharacterCardExtensions
  // CCv3 optional fields
  group_only_greetings?: string[]
  nickname?: string
  creator_notes_multilingual?: Record<string, string>
  source?: string[]
  creation_date?: number
  modification_date?: number
  assets?: CharacterCardAsset[]
  [key: string]: unknown
}

export interface CharacterCardV2 {
  spec: "chara_card_v2"
  spec_version: "2.0" | string
  data: CharacterCardData
  [key: string]: unknown
}

export interface CharacterCardV3 {
  spec: "chara_card_v3"
  spec_version: "3.0" | string
  data: CharacterCardData
  // Optional legacy top-level mirror fields preserved losslessly
  name?: string
  description?: string
  personality?: string
  scenario?: string
  first_mes?: string
  mes_example?: string
  creatorcomment?: string
  avatar?: string
  talkativeness?: string | number
  fav?: boolean
  tags?: string[]
  create_date?: string
  [key: string]: unknown
}

export interface DecodedCardResult {
  card: CharacterCardV3
  sourceFormat: "ccv3" | "ccv2" | "v1"
  chunkType: "tEXt" | "zTXt" | "iTXt"
  chunkKeyword: "ccv3" | "chara"
  rawChunks: Array<{ type: "tEXt" | "zTXt" | "iTXt"; keyword: string }>
}

export interface EncodePngOptions {
  /** Write both `ccv3` and `chara` chunks for maximum SillyTavern compatibility (default: true) */
  writeBothChunks?: boolean
  /** Chunk encoding format (default: "tEXt") */
  chunkType?: "tEXt" | "zTXt" | "iTXt"
  /** Also mirror legacy V1 top-level fields inside `chara` chunk (default: false) */
  includeLegacyTopLevel?: boolean
}

// ---------------------------------------------------------------------------
// Card Classification & Order-Preserving Importer Types
// ---------------------------------------------------------------------------

export type CardKind = "world_ensemble_host" | "single_character"

export type LorebookEntryCategory =
  | "character"
  | "faction"
  | "rule"
  | "style"
  | "event"
  | "system"

export interface CardClassification {
  kind: CardKind
  confidence: number
  signals: string[]
  entryCount: number
  categoryCounts: Record<LorebookEntryCategory, number>
  hasNegativeInsertionOrders: boolean
  hasXmlWrappers: boolean
  hasEjsTemplates: boolean
  hasInitVar: boolean
  alternateGreetingsCount: number
}

export interface AlternateGreetingOption {
  index: number
  label: string
  preview: string
  content: string
  isPrimary: boolean
}

export interface LorebookSwitchOption {
  entryId: number | string
  comment: string
  enabled: boolean
  insertionOrder: number
  category: LorebookEntryCategory
}

export interface LorebookSwitchGroup {
  groupKey: string
  label: string
  category: LorebookEntryCategory
  mutuallyExclusive: boolean
  options: LorebookSwitchOption[]
}

export interface DeduplicatedLorebooksResult {
  commonLorebook: CharacterBook
  localLorebooks: Map<string, CharacterBook>
  duplicateFingerprints: string[]
  stats: {
    totalInputEntries: number
    commonEntries: number
    localEntries: number
    deduplicatedCount: number
  }
}

export interface ProjectedFileEntry {
  /** POSIX relative path from novel project root (e.g. `设定/世界观/主世界.lorebook.json`) */
  relativePath: string
  content: string
  kind: "source_truth" | "derived_markdown" | "persona_card"
}

export interface ProjectedWorkspacePlan {
  classification: CardClassification
  cardFile: ProjectedFileEntry
  lorebookFile?: ProjectedFileEntry
  personaCardFile: ProjectedFileEntry
  markdownViews: ProjectedFileEntry[]
  alternateGreetings: AlternateGreetingOption[]
  switchGroups: LorebookSwitchGroup[]
  tavernHelperAudit: TavernHelperInterceptResult
  initVarEntry?: CharacterBookEntry
}

export interface ProjectWorkspaceOptions {
  /** Override protagonist name for `设定/主角.card.json` */
  protagonistName?: string
  /** Existing persona description for `{{user}}` */
  protagonistDescription?: string
  /** Optional custom filename stem for the primary card & lorebook */
  bookStem?: string
}

// ---------------------------------------------------------------------------
// World Info Engine Types
// ---------------------------------------------------------------------------

export interface VirtualScanInput {
  text: string
  shouldScan?: boolean
  source?: string
}

export interface WorldInfoScanInput {
  /** Chat messages or recent chapter paragraphs, oldest -> newest */
  messages: Array<string | { role?: ChatRole; content: string }>
  /** Optional global scan depth (number of trailing messages to scan; default: 4) */
  scanDepth?: number
  /** Optional token budget (0 or undefined = unlimited) */
  tokenBudget?: number
  /** Enable recursive scanning of activated entry contents (default: true) */
  recursiveScanning?: boolean
  /** Maximum recursion passes (default: 5) */
  maxRecursionSteps?: number
  /** Global case sensitivity default (default: false) */
  caseSensitive?: boolean
  /** Global whole-word matching default (default: false) */
  matchWholeWords?: boolean
  /** Variable-to-WorldInfo `should_scan` virtual pre-scan inputs */
  virtualScanTexts?: Array<string | VirtualScanInput>
  /** Optional extra fields for per-entry `match_*` flags */
  characterFields?: {
    description?: string
    personality?: string
    scenario?: string
    personaDescription?: string
    creatorNotes?: string
    depthPrompt?: string
  }
  /** Optional custom token counter (defaults to fast CJK/Latin hybrid estimator) */
  countTokens?: (text: string) => number
  /** Optional deterministic RNG in [0, 1) for probability rolls (defaults to Math.random) */
  random?: () => number
  /** Optional sticky/cooldown state from prior turns */
  timedEffects?: {
    turnIndex: number
    stickyUntil?: Record<string, number>
    cooldownUntil?: Record<string, number>
  }
}

export interface WorldInfoActivatedEntry {
  entry: CharacterBookEntry
  position: WorldInfoPosition
  insertionOrder: number
  priority: number
  depth: number
  role: ChatRole
  outletName?: string
  triggerReason:
    | "constant"
    | "primary_key"
    | "virtual_prescan"
    | "recursion"
    | "sticky"
  matchedKeys: string[]
  recursionDepth: number
  estimatedTokens: number
}

export interface WorldInfoScanResult {
  activated: WorldInfoActivatedEntry[]
  beforeChar: WorldInfoActivatedEntry[]
  afterChar: WorldInfoActivatedEntry[]
  anTop: WorldInfoActivatedEntry[]
  anBottom: WorldInfoActivatedEntry[]
  emTop: WorldInfoActivatedEntry[]
  emBottom: WorldInfoActivatedEntry[]
  atDepth: WorldInfoActivatedEntry[]
  outlets: Record<string, WorldInfoActivatedEntry[]>
  budgetSkipped: CharacterBookEntry[]
  totalTokensUsed: number
  recursionPasses: number
}

// ---------------------------------------------------------------------------
// Preset & PromptManager Types
// ---------------------------------------------------------------------------

export interface PresetPrompt {
  identifier: string
  name: string
  role?: ChatRole | null
  content?: string
  system_prompt?: boolean
  marker?: boolean
  enabled?: boolean
  forbid_overrides?: boolean
  injection_position?: number | null
  injection_depth?: number | null
  injection_order?: number | null
  injection_trigger?: string[]
  [key: string]: unknown
}

export interface PresetPromptOrderItem {
  identifier: string
  enabled: boolean
}

export interface PresetPromptOrderGroup {
  character_id: number
  order: PresetPromptOrderItem[]
}

export interface PresetSamplingParams {
  temperature?: number
  top_p?: number
  top_k?: number
  min_p?: number
  frequency_penalty?: number
  presence_penalty?: number
  repetition_penalty?: number
  openai_max_context?: number
  openai_max_tokens?: number
  squash_system_messages: boolean
  function_calling: boolean
  continue_prefill?: boolean
  continue_postfix?: string
  show_thoughts?: boolean
  reasoning_effort?: string
  stream_openai?: boolean
  names_behavior?: number
  wrap_in_quotes?: boolean
}

export interface ChatCompletionPreset {
  temperature?: number
  top_p?: number
  top_k?: number
  min_p?: number
  frequency_penalty?: number
  presence_penalty?: number
  repetition_penalty?: number
  openai_max_context?: number
  openai_max_tokens?: number
  squash_system_messages?: boolean
  function_calling?: boolean
  continue_prefill?: boolean
  continue_postfix?: string
  show_thoughts?: boolean
  reasoning_effort?: string
  stream_openai?: boolean
  names_behavior?: number
  wrap_in_quotes?: boolean
  prompts: PresetPrompt[]
  prompt_order: PresetPromptOrderGroup[]
  extensions?: {
    regex_scripts?: RegexScript[]
    [key: string]: unknown
  }
  [key: string]: unknown
}

export interface PresetOverlay {
  mode: "tavern" | "write" | "plan" | "custom"
  /** Map of prompt identifier -> enabled override (true/false) */
  toggles: Record<string, boolean>
  /** Optional identifiers automatically disabled with human-readable reasons */
  disabledReasons?: Record<string, string>
  /** Optional sampling parameter overrides */
  samplingOverrides?: Partial<PresetSamplingParams>
}

export interface ResolvedPresetPrompt {
  prompt: PresetPrompt
  identifier: string
  enabled: boolean
  overriddenByOverlay: boolean
  injectionPosition: 0 | 1
  injectionDepth: number
  injectionOrder: number
  role: ChatRole
}

export interface AssembledMessage {
  role: ChatRole
  content: string
  /** Optional provenance identifiers for debugging / diagnostics */
  sources?: string[]
}

export interface ChatMessageInput {
  role: ChatRole
  content: string
  name?: string
}

export interface PromptAssemblyInput {
  preset: ChatCompletionPreset
  /** Optional active overlay (e.g. from `createWriteModeOverlay`) */
  overlay?: PresetOverlay
  /** Preferred prompt_order character_id (default: 100001) */
  characterId?: number
  /** Optional character card to supply description, personality, scenario, lorebook, depth_prompt, regex_scripts */
  card?: CharacterCardV3
  /** Optional extra lorebook entries merged or scanned alongside card.character_book */
  extraWorldInfoEntries?: CharacterBookEntry[]
  /** Chat history or recent chapters (oldest -> newest) */
  chatHistory: ChatMessageInput[]
  /** Persona description for `personaDescription` marker & `{{persona}}` */
  personaDescription?: string
  /** Optional Author's Note for `AN_TOP`/`AN_BOTTOM` World Info slots */
  authorsNote?: string
  /** Display names for `{{char}}` and `{{user}}` */
  charName?: string
  userName?: string
  /** Variable accessor (e.g. `@opentrope/story-state`'s `createVariableAccessor`) */
  variables?: VariableAccessor
  /** Variable-to-WorldInfo `should_scan` pre-scan texts */
  virtualScanTexts?: Array<string | VirtualScanInput>
  /** World Info options override */
  worldInfoOptions?: Partial<WorldInfoScanInput>
  /** Strip trailing `assistant` prefill messages (e.g. for tool-calling turns) */
  stripTrailingPrefill?: boolean
  /** Evaluate EJS blocks inside World Info entries via QuickJS WASM (default: true) */
  evaluateWorldInfoEjs?: boolean
  /** EJS sandbox timeout in ms (default: 500) */
  ejsTimeoutMs?: number
  /** Optional additional regex scripts (applied alongside preset & card regex_scripts) */
  extraRegexScripts?: RegexScript[]
  /** Optional deterministic RNG for macros & World Info probability */
  random?: () => number
}

export interface PromptAssemblyResult {
  messages: AssembledMessage[]
  samplingParams: PresetSamplingParams
  hasTrailingAssistantPrefill: boolean
  strippedPrefillCount: number
  appliedPromptIdentifiers: string[]
  worldInfoResult: WorldInfoScanResult
  ejsErrors: Array<{ entryComment: string; error: string }>
  diagnostics: {
    squashedSystemMessages: boolean
    promptOrderCharacterId: number | null
    pos1InjectionsCount: number
    atDepthWorldInfoCount: number
  }
}

// ---------------------------------------------------------------------------
// Sandbox, Macro, EJS & TavernHelper Security Interceptor Types
// ---------------------------------------------------------------------------

/**
 * Compatible directly with `@opentrope/story-state`'s `createVariableAccessor`.
 */
export interface VariableAccessor {
  getVar(path: string, defaultVal?: unknown): unknown
  setVar?(path: string, value: unknown): void
  getMessageVar?(path: string, defaultVal?: unknown): unknown
  getXbVar?(key: string): string | undefined
  getAllVars?(): Record<string, unknown>
}

export interface VariableMutation {
  path: string
  value: unknown
  op: "set" | "add" | "inc" | "dec"
}

export interface MacroContext {
  char?: string
  user?: string
  persona?: string
  lastMessage?: string
  lastUserMessage?: string
  lastCharMessage?: string
  variables?: VariableAccessor
  /** Fallback local map if `variables` is omitted */
  localVars?: Record<string, unknown>
  /** Deterministic RNG for `{{roll:...}}` / `{{random:...}}` */
  random?: () => number
  /** Current date override for deterministic tests */
  now?: Date
}

export interface MacroEvalResult {
  text: string
  mutations: VariableMutation[]
}

export interface StScriptResult {
  output: string
  mutations: VariableMutation[]
  variables: Record<string, unknown>
  executedCommands: number
}

export interface EjsEvalOptions {
  variables?: VariableAccessor
  /** Direct snapshot object exposed as `vars` and `stat_data` if applicable */
  initialVars?: Record<string, unknown>
  char?: string
  user?: string
  /** Execution timeout in milliseconds (default: 500) */
  timeoutMs?: number
  /** QuickJS heap limit in bytes (default: 16MB) */
  memoryLimitBytes?: number
  /** QuickJS max stack size in bytes (default: 512KB) */
  maxStackSizeBytes?: number
}

export interface EjsEvalResult {
  output: string
  mutations: VariableMutation[]
  ok: boolean
  error?: string
  timedOut?: boolean
  memoryExceeded?: boolean
  durationMs: number
}

export type NativeRuntimeHookKind =
  | "mvu_engine"
  | "variable_worldinfo_prescan"
  | "blocked_remote_script"
  | "desktop_iframe_only"

export interface NativeRuntimeHook {
  kind: NativeRuntimeHookKind
  sourceScriptId?: string
  sourceScriptName?: string
  blockedUrls?: string[]
  reason: string
  config?: {
    /** Extracted `injectPrompts` config for `variable_worldinfo_prescan` */
    promptId?: string
    position?: string
    depth?: number
    role?: string
    shouldScan?: boolean
    variablePath?: string
  }
}

export interface TavernHelperInterceptResult {
  hasScripts: boolean
  normalizedScripts: TavernHelperScript[]
  normalizedVariables: Record<string, unknown>
  hooks: NativeRuntimeHook[]
  blockedRemoteScripts: Array<{
    scriptId?: string
    scriptName?: string
    urls: string[]
    reason: string
  }>
  requiresMvuEngine: boolean
  requiresVariablePreScan: boolean
  desktopOnlyScripts: string[]
}
