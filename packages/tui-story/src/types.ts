// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Core domain & view-model types structurally aligned with @opentrope/story-state,
// @opentrope/tavern-compat, and @opencode/schema/config/opentrope.

export type StoryLocale = "en" | "zh"

export type PrimaryMode = "plan" | "write" | "tavern"
export type StoryMode = PrimaryMode

export type StoryPanelTab = "variables" | "outline" | "branches" | "switches"

export type OverlayProfile = "plan" | "write" | "tavern" | "build"

export type StorySyncStatus = "idle" | "connecting" | "connected" | "reconnecting" | "offline"

export interface AsyncActionState {
  readonly busy: string | null
  readonly error: string | null
}

export interface PresetBindingSpec {
  readonly provider_id: string
  readonly model_glob: string
  readonly preset: string
  readonly overlay?:
    | string
    | {
        readonly plan?: Readonly<Record<string, boolean>>
        readonly write?: Readonly<Record<string, boolean>>
        readonly tavern?: Readonly<Record<string, boolean>>
        readonly build?: Readonly<Record<string, boolean>>
      }
  readonly priority?: number
  readonly enabled?: boolean
}

export interface ModePolicy {
  readonly mode: PrimaryMode
  readonly label: string
  readonly shortLabel: string
  readonly description: string
  readonly bodyReadOnly: boolean
  readonly lockBadge: string | null
  readonly suppressCodingLsp: boolean
  readonly streamToDisk: boolean
  readonly allowBranchFork: boolean
  readonly overlayProfile: OverlayProfile
  readonly editableRoots: readonly string[]
  readonly protectedRoots: readonly string[]
}

export interface ActivePresetResolution {
  readonly providerId: string
  readonly modelId: string
  readonly presetName: string | null
  readonly overlayName: string | null
  readonly matchedRule: PresetBindingSpec | null
}

// --- Dynamic Variable Tree & Default Web-Novel Schema ---

export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonObject | JsonArray
export interface JsonObject {
  [key: string]: JsonValue
}
export type JsonArray = JsonValue[]

export type VariableTree = Record<string, unknown>

export interface JsonPatchOperation {
  readonly op: "add" | "remove" | "replace" | "move" | "copy" | "test"
  readonly path: string
  readonly value?: unknown
  readonly from?: string
}

export interface NovelPositionState {
  readonly volume?: number | string
  readonly chapter?: number | string
  readonly chapter_title?: string
  readonly time?: string
  readonly location?: string
  readonly scene?: string
  readonly [key: string]: unknown
}

export interface NovelCharacterState {
  readonly name?: string
  readonly status?: string
  readonly location?: string
  readonly mood?: string
  readonly cultivation?: string
  readonly level?: string | number
  readonly assets?: readonly string[] | Record<string, unknown>
  readonly relationships?: Record<string, unknown>
  readonly notes?: string
  readonly [key: string]: unknown
}

export type ForeshadowingStatus = "planted" | "progressed" | "resolved" | "已埋" | "推进" | "回收" | string

export interface ForeshadowingItem {
  readonly id?: string
  readonly title?: string
  readonly clue?: string
  readonly status?: ForeshadowingStatus
  readonly planted_at?: string | number
  readonly target_payoff?: string
  readonly notes?: string
  readonly [key: string]: unknown
}

export interface TimelineEventItem {
  readonly chapter?: number | string
  readonly time?: string
  readonly event?: string
  readonly summary?: string
  readonly impact?: string
  readonly [key: string]: unknown
}

export interface ReaderInfoGapItem {
  readonly objective_fact?: string
  readonly reader_knows?: string
  readonly character_knows?: Record<string, boolean | string>
  readonly [key: string]: unknown
}

export interface DefaultNovelState {
  readonly position?: NovelPositionState
  readonly characters?: Record<string, NovelCharacterState> | readonly NovelCharacterState[]
  readonly foreshadowing?: readonly ForeshadowingItem[] | Record<string, ForeshadowingItem>
  readonly timeline_events?: readonly TimelineEventItem[]
  readonly long_term_constraints?: readonly string[] | Record<string, unknown>
  readonly next_chapter_commitments?: readonly string[] | Record<string, unknown>
  readonly reader_info_gap?: readonly ReaderInfoGapItem[] | Record<string, unknown>
  readonly [key: string]: unknown
}

export type VariableDiffStatus = "unchanged" | "added" | "modified" | "removed"

export interface VariableTreeNode {
  readonly id: string
  readonly path: string
  readonly jsonPointer: string
  readonly key: string
  readonly label: string
  readonly depth: number
  readonly valueKind: "object" | "array" | "string" | "number" | "boolean" | "null" | "undefined"
  readonly rawValue: unknown
  readonly displayValue: string
  readonly previousDisplayValue?: string
  readonly diffStatus: VariableDiffStatus
  readonly hasDescendantDiff: boolean
  readonly childCount: number
  readonly expandable: boolean
  readonly expanded: boolean
  readonly degradedBlocksCount: number
  readonly badge?: string
  readonly section?: "position" | "characters" | "foreshadowing" | "timeline_events" | "long_term_constraints" | "next_chapter_commitments" | "reader_info_gap" | "stat_data" | "custom"
}

export type VariableSchemaFlavor = "default_novel" | "mvu_stat_data" | "hybrid" | "generic"

// --- Outline, Setting & Chapter Tree ---

export type OutlineNodeCategory =
  | "settings_root"
  | "settings_character"
  | "settings_faction"
  | "settings_world"
  | "settings_style"
  | "settings_preset"
  | "settings_misc"
  | "outline_root"
  | "outline_master"
  | "outline_volume"
  | "outline_chapter"
  | "chapters_root"
  | "chapter"

export type AssetBadge = "card" | "lorebook" | "preset" | "markdown" | "json" | "dir"

export interface StoryTreeEntry {
  readonly id: string
  readonly name: string
  readonly title: string
  readonly relativePath: string
  readonly absolutePath: string
  readonly kind: "directory" | "file"
  readonly category: OutlineNodeCategory
  readonly badge: AssetBadge
  readonly depth: number
  readonly charCount?: number
  readonly rawCharCount?: number
  readonly orderKey?: number
  readonly locked?: boolean
  readonly children?: readonly StoryTreeEntry[]
}

export interface StoryWorkspaceSummary {
  readonly rootDir: string
  readonly isStoryProject: boolean
  readonly settingsCount: number
  readonly characterCount: number
  readonly factionCount: number
  readonly worldCount: number
  readonly styleCount: number
  readonly outlineCount: number
  readonly volumeCount: number
  readonly chapterOutlineCount: number
  readonly chapterCount: number
  readonly totalChapterChars: number
}

// --- Floor/Message Log & Branching ---

export type FloorRole = "user" | "assistant" | "system" | "narrator"

export interface FloorMessageItem {
  readonly nodeId: string
  readonly floorIndex: number
  readonly role: FloorRole
  readonly speaker: string
  readonly swipes: readonly string[]
  readonly activeSwipeIndex: number
  readonly timestamp?: number
  readonly variablePatchCount?: number
  readonly summaryNote?: string
}

export interface StoryBranchSummary {
  readonly id: string
  readonly name: string
  readonly isMain: boolean
  readonly parentSnapshotId?: string
  readonly forkedFromChapter?: number
  readonly forkedFromLabel?: string
  readonly floorCount: number
  readonly variableDiffCount: number
  readonly updatedAt?: number
}

export interface ChapterSnapshotSummary {
  readonly snapshotId: string
  readonly chapterNumber: number
  readonly title: string
  readonly branchId: string
  readonly charCount?: number
  readonly timestamp?: number
  readonly variableCount?: number
}

export type FloorConversionActionKind = "extract_outline" | "polish_chapter" | "merge_variables"

export type VariableMergeStrategy = "deep_merge" | "overwrite" | "patch_only"

export interface FloorConversionRequest {
  readonly kind: FloorConversionActionKind
  readonly branchId: string
  readonly branchName: string
  readonly fromFloor: number
  readonly toFloor: number
  readonly floorNodeIds: readonly string[]
  readonly mergeStrategy?: VariableMergeStrategy
  readonly useLlm?: boolean
}

// --- Preset & Worldbook Switches ---

export interface PresetPromptBlock {
  readonly identifier: string
  readonly name: string
  readonly role?: "system" | "user" | "assistant"
  readonly content: string
  readonly enabled: boolean
  readonly marker?: boolean
  readonly injectionPosition?: number
  readonly injectionDepth?: number
  readonly category?: string
  readonly systemPrompt?: boolean
}

export interface PresetRegexScript {
  readonly id: string
  readonly scriptName: string
  readonly findRegex: string
  readonly replaceString: string
  readonly disabled: boolean
  readonly placement?: readonly number[]
  readonly markdownOnly?: boolean
  readonly promptOnly?: boolean
}

export interface PresetDefinition {
  readonly id: string
  readonly name: string
  readonly prompts: readonly PresetPromptBlock[]
  readonly regexScripts: readonly PresetRegexScript[]
}

export interface StyleGuideSectionItem {
  readonly id: string
  readonly heading: string
  readonly isPreamble: boolean
  readonly content: string
  readonly enabled: boolean
}

export interface PresetFileOption {
  readonly id: string
  readonly name: string
  readonly path: string
  readonly scope: "project" | "global"
}

export interface ModeSwitchOverlay {
  readonly mode: OverlayProfile
  readonly promptOverrides: Readonly<Record<string, boolean>>
  readonly regexOverrides: Readonly<Record<string, boolean>>
  readonly worldbookOverrides?: Readonly<Record<string, boolean>>
  readonly styleSectionOverrides?: Readonly<Record<string, boolean>>
  readonly updatedAt?: number
}

export interface PresetOverlayBundle {
  readonly presetId: string
  readonly presetName: string
  readonly plan?: ModeSwitchOverlay
  readonly write: ModeSwitchOverlay
  readonly tavern: ModeSwitchOverlay
  readonly build?: ModeSwitchOverlay
}

export interface WorldbookSwitchOption {
  readonly uid: string | number
  readonly label: string
  readonly comment?: string
  readonly keys?: readonly string[]
  readonly enabled: boolean
  readonly description?: string
}

export interface WorldbookSwitchGroup {
  readonly id: string
  readonly name: string
  readonly kind: "exclusive" | "multi"
  readonly category: "route" | "style" | "rule" | "event" | "system"
  readonly options: readonly WorldbookSwitchOption[]
}

export interface GreetingOption {
  readonly index: number
  readonly label: string
  readonly rawText: string
  readonly isPrimary: boolean
}

// --- HTML / iframe Degrader ---

export type FoldedBlockKind = "style" | "script" | "iframe" | "status_panel" | "details" | "html_comment" | "html_fragment"

export interface FoldedBlock {
  readonly kind: FoldedBlockKind
  readonly title: string
  readonly summary: string
  readonly charLength: number
  readonly rawText: string
  readonly fields?: ReadonlyArray<{ readonly key: string; readonly value: string }>
}

export interface DegradeTextOptions {
  /** "tavern" keeps compact folded summary tags; "write" strips status/HTML noise cleanly for prose. */
  readonly mode?: "tavern" | "write" | "compact"
  /** Whether to append inline fold markers inside the returned text. Default: true in tavern/compact, false in write. */
  readonly includeFoldMarkers?: boolean
  /** Maximum characters for inline preview snippets inside folded summaries. */
  readonly maxSummaryLength?: number
  /** Localization language for fold chip labels and summaries. Defaults to "en". */
  readonly locale?: StoryLocale
}

export interface DegradedTextResult {
  readonly text: string
  readonly foldedBlocks: readonly FoldedBlock[]
  readonly statusBlocks: readonly FoldedBlock[]
  readonly strippedCounts: {
    readonly style: number
    readonly script: number
    readonly iframe: number
    readonly htmlTags: number
    readonly statusPanels: number
    readonly comments: number
  }
  readonly hadRichContent: boolean
}
