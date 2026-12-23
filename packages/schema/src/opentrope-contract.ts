export * as OpenTropeContract from "./opentrope-contract.js"

import type { PrimaryMode } from "./config/opentrope.js"

// ---------------------------------------------------------------------------
// Endpoint Constants
// ---------------------------------------------------------------------------

export const OPENTROPE_API_PREFIX = "/api/experimental/opentrope" as const

export const OPENTROPE_ENDPOINTS = {
  init: `${OPENTROPE_API_PREFIX}/init`,
  importCard: `${OPENTROPE_API_PREFIX}/import-card`,
  importPreset: `${OPENTROPE_API_PREFIX}/import-preset`,
  importChat: `${OPENTROPE_API_PREFIX}/import-chat`,
  importManuscript: `${OPENTROPE_API_PREFIX}/import-manuscript`,
  exportCard: `${OPENTROPE_API_PREFIX}/export-card`,
  pack: `${OPENTROPE_API_PREFIX}/pack`,
  unpack: `${OPENTROPE_API_PREFIX}/unpack`,
  state: `${OPENTROPE_API_PREFIX}/state`,
  stateVariablesPatch: `${OPENTROPE_API_PREFIX}/state/variables`,
  mode: `${OPENTROPE_API_PREFIX}/mode`,
  outline: `${OPENTROPE_API_PREFIX}/outline`,
  branches: `${OPENTROPE_API_PREFIX}/branches`,
  branchFork: `${OPENTROPE_API_PREFIX}/branches/fork`,
  branchSwitch: `${OPENTROPE_API_PREFIX}/branches/switch`,
  branchSwipe: `${OPENTROPE_API_PREFIX}/branches/swipe`,
  branchRollback: `${OPENTROPE_API_PREFIX}/branches/rollback`,
  branchDistill: `${OPENTROPE_API_PREFIX}/branches/distill`,
  branchPolish: `${OPENTROPE_API_PREFIX}/branches/polish`,
  branchMerge: `${OPENTROPE_API_PREFIX}/branches/merge`,
  switches: `${OPENTROPE_API_PREFIX}/switches`,
  switchesOverlay: `${OPENTROPE_API_PREFIX}/switches/overlay`,
  configProviders: `${OPENTROPE_API_PREFIX}/config/providers`,
  configProvidersProbe: `${OPENTROPE_API_PREFIX}/config/providers/probe`,
  configProvidersMigrate: `${OPENTROPE_API_PREFIX}/config/providers/migrate`,
  configSlots: `${OPENTROPE_API_PREFIX}/config/slots`,
  configPresetBindings: `${OPENTROPE_API_PREFIX}/config/preset-bindings`,
  configSettings: `${OPENTROPE_API_PREFIX}/config/settings`,
  events: `${OPENTROPE_API_PREFIX}/events`,
} as const

// ---------------------------------------------------------------------------
// Shared Structural DTOs (aligned with @opentrope/tui-story & story-state)
// ---------------------------------------------------------------------------

export type OpenTropeBookFormat = "long" | "short"
export type OverlayProfileMode = "plan" | "write" | "tavern" | "build"

export interface StyleGuideSectionDto {
  readonly id: string
  readonly heading: string
  readonly isPreamble: boolean
  readonly content: string
  readonly enabled: boolean
}

export interface PresetFileEntryDto {
  readonly id: string
  readonly name: string
  readonly path: string
  readonly scope: "project" | "global"
}

export interface JsonPatchOperationDto {
  readonly op: "add" | "remove" | "replace" | "move" | "copy" | "test"
  readonly path: string
  readonly value?: unknown
  readonly from?: string
}

export interface GreetingOptionDto {
  readonly index: number
  readonly label: string
  readonly rawText: string
  readonly isPrimary: boolean
}

export interface WorldbookSwitchOptionDto {
  readonly uid: string | number
  readonly label: string
  readonly comment?: string
  readonly keys?: readonly string[]
  readonly enabled: boolean
  readonly description?: string
}

export interface WorldbookSwitchGroupDto {
  readonly id: string
  readonly name: string
  readonly kind: "exclusive" | "multi"
  readonly category: "route" | "style" | "rule" | "event" | "system"
  readonly options: readonly WorldbookSwitchOptionDto[]
}

export interface PresetPromptBlockDto {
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

export interface PresetRegexScriptDto {
  readonly id: string
  readonly scriptName: string
  readonly findRegex: string
  readonly replaceString: string
  readonly disabled: boolean
  readonly placement?: readonly number[]
  readonly markdownOnly?: boolean
  readonly promptOnly?: boolean
}

export interface PresetDefinitionDto {
  readonly id: string
  readonly name: string
  readonly prompts: readonly PresetPromptBlockDto[]
  readonly regexScripts: readonly PresetRegexScriptDto[]
}

export interface ModeSwitchOverlayDto {
  readonly mode: OverlayProfileMode
  readonly promptOverrides: Readonly<Record<string, boolean>>
  readonly regexOverrides: Readonly<Record<string, boolean>>
  readonly worldbookOverrides?: Readonly<Record<string, boolean>>
  readonly styleSectionOverrides?: Readonly<Record<string, boolean>>
  readonly updatedAt?: number
}

export interface PresetOverlayBundleDto {
  readonly presetId: string
  readonly presetName: string
  readonly plan?: ModeSwitchOverlayDto
  readonly write: ModeSwitchOverlayDto
  readonly tavern: ModeSwitchOverlayDto
  readonly build?: ModeSwitchOverlayDto
}

export type StoryTreeCategoryDto =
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

export type StoryAssetBadgeDto = "card" | "lorebook" | "preset" | "markdown" | "json" | "dir"

export interface StoryTreeEntryDto {
  readonly id: string
  readonly name: string
  readonly title: string
  readonly relativePath: string
  readonly absolutePath: string
  readonly kind: "directory" | "file"
  readonly category: StoryTreeCategoryDto
  readonly badge: StoryAssetBadgeDto
  readonly depth: number
  readonly charCount?: number
  readonly rawCharCount?: number
  readonly orderKey?: number
  readonly locked?: boolean
  readonly children?: readonly StoryTreeEntryDto[]
}

export interface StoryWorkspaceSummaryDto {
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

export interface FloorMessageDto {
  readonly nodeId: string
  readonly floorIndex: number
  readonly role: "user" | "assistant" | "system" | "narrator"
  readonly speaker: string
  readonly swipes: readonly string[]
  readonly activeSwipeIndex: number
  readonly timestamp?: number
  readonly variablePatchCount?: number
  readonly summaryNote?: string
}

export interface StoryBranchDto {
  readonly id: string
  readonly name: string
  readonly isMain: boolean
  readonly headSnapshotId?: string
  readonly parentSnapshotId?: string
  readonly forkedFromChapter?: number
  readonly forkedFromLabel?: string
  readonly floorCount: number
  readonly variableDiffCount: number
  readonly mode: "write" | "tavern"
  readonly status: "active" | "merged" | "archived"
  readonly updatedAt?: number
}

export interface ChapterSnapshotDto {
  readonly snapshotId: string
  readonly chapterNumber: number
  readonly title: string
  readonly branchId: string
  readonly charCount?: number
  readonly timestamp?: number
  readonly variableCount?: number
}

export interface StorySummaryItemDto {
  readonly id: string
  readonly branchId: string
  readonly level: "floor_micro" | "chapter" | "volume"
  readonly volumeNumber: number | null
  readonly chapterNumber: number | null
  readonly fromFloor: number | null
  readonly toFloor: number | null
  readonly title: string
  readonly content: string
  readonly keyFacts: readonly string[]
  readonly createdAt: string
}

// ---------------------------------------------------------------------------
// 1. POST /api/experimental/opentrope/init
// ---------------------------------------------------------------------------

export interface InitWorkspaceRequest {
  readonly dir?: string
  readonly title: string
  readonly genre?: string
  readonly platform?: string
  readonly mode?: OpenTropeBookFormat
  readonly primaryMode?: PrimaryMode
  readonly protagonistName?: string
  readonly force?: boolean
}

export interface InitWorkspaceResponse {
  readonly ok: true
  readonly dir: string
  readonly title: string
  readonly format: OpenTropeBookFormat
  readonly genre: string
  readonly platform: string
  readonly createdFiles: readonly string[]
  readonly configPath: string
  readonly stateDbPath?: string
  readonly variablesPath?: string
}

// ---------------------------------------------------------------------------
// 2. POST /api/experimental/opentrope/import-card
// ---------------------------------------------------------------------------

export interface ImportCardFileInput {
  /** Local filesystem path (`.png` or `.json`). */
  readonly path?: string
  /** Optional filename hint when supplying inline bytes/JSON. */
  readonly fileName?: string
  /** Optional base64-encoded PNG or JSON payload for remote HTTP uploads. */
  readonly contentBase64?: string
  /** Optional already-parsed CCv2/CCv3 JSON object. */
  readonly cardJson?: Record<string, unknown>
}

export interface ImportCardRequest {
  readonly dir?: string
  readonly files: readonly (string | ImportCardFileInput)[]
  readonly protagonistName?: string
  /** Selected alternate greeting index (0 = `first_mes`, 1..N = `alternate_greetings`). */
  readonly routeIndex?: number
  /** Generate `大纲/细纲_第001章.md` seed from selected greeting when true. */
  readonly seedChapterOutline?: boolean
  /** Deduplicate shared lorebook entries across multiple imported cards. Defaults to `files.length > 1`. */
  readonly dedup?: boolean
  /** Optional selected switch-group option UIDs keyed by group ID. */
  readonly switchSelections?: Readonly<Record<string, readonly (string | number)[]>>
  /** Apply card `[initvar]` into `StoryStateStore` when present (default true). */
  readonly applyInitVar?: boolean
}

export interface ImportedCardSummary {
  readonly name: string
  readonly sourceFile: string
  readonly cardKind: "single_character" | "world_ensemble_host"
  readonly lorebookEntryCount: number
  readonly regexScriptCount: number
  readonly hasInitVar: boolean
  readonly greetings: readonly GreetingOptionDto[]
  readonly switchGroups: readonly WorldbookSwitchGroupDto[]
  readonly securityWarnings: readonly string[]
}

export interface ImportCardResponse {
  readonly ok: true
  readonly dir: string
  readonly cards: readonly ImportedCardSummary[]
  readonly writtenFiles: readonly string[]
  readonly deduplicated: boolean
  readonly dedupStats?: {
    readonly totalInputEntries: number
    readonly commonEntriesCount: number
    readonly localEntriesCount: number
    readonly duplicatesRemoved: number
  }
  readonly selectedRouteIndex: number
  readonly outlineSeedPath?: string
  readonly initVarApplied: boolean
}

// ---------------------------------------------------------------------------
// 3. POST /api/experimental/opentrope/import-preset
// ---------------------------------------------------------------------------

export interface ImportPresetRequest {
  readonly dir?: string
  /** Local filesystem path to a SillyTavern preset JSON file. */
  readonly file?: string
  readonly fileName?: string
  /** Inline preset JSON object or raw JSON string. */
  readonly presetJson?: Record<string, unknown> | string
  /** Provider ID or glob for binding (e.g. `newapi`, `newapi-gemini`, `*`). */
  readonly providerId?: string
  /** Model glob for binding (e.g. `*glm*`, `*gemini*`, `*`). */
  readonly modelGlob?: string
  readonly priority?: number
  readonly enabled?: boolean
  /** Persist binding into `opentrope.json` (default true when providerId or modelGlob is supplied). */
  readonly bindInConfig?: boolean
}

export interface ImportPresetResponse {
  readonly ok: true
  readonly dir: string
  readonly presetId: string
  readonly presetName: string
  readonly savedPath: string
  readonly promptCount: number
  readonly regexScriptCount: number
  readonly sampling: {
    readonly temperature?: number
    readonly top_p?: number
    readonly top_k?: number
    readonly max_tokens?: number
    readonly squash_system_messages?: boolean
  }
  readonly binding?: {
    readonly provider_id: string
    readonly model_glob: string
    readonly preset: string
    readonly priority?: number
    readonly enabled: boolean
  }
  readonly configPath?: string
}

// ---------------------------------------------------------------------------
// 4. POST /api/experimental/opentrope/import-chat
// ---------------------------------------------------------------------------

export interface ImportChatRequest {
  readonly dir?: string
  readonly bookTitle?: string
  /** Local path to `.jsonl` or `.txt` SillyTavern chat export. */
  readonly file?: string
  /** Inline chat log string when not reading from `file`. */
  readonly chatContent?: string
  readonly sourceFormat?: "jsonl" | "txt"
  readonly proseMode?: "literary_recast" | "clean_split"
  readonly pov?: "first" | "third"
  readonly protagonistName?: string
  readonly targetCharsPerChapter?: number
  /** Optional accompanying `.png`/`.json` character card path. */
  readonly cardFile?: string
  /** Optional accompanying `.json` lorebook path. */
  readonly lorebookFile?: string
  /** Force local deterministic conversion without calling an LLM. */
  readonly deterministic?: boolean
}

export interface ImportChatResponse {
  readonly ok: true
  readonly dir: string
  readonly bookTitle: string
  readonly sourceFormat: "jsonl" | "txt"
  readonly proseMode: "literary_recast" | "clean_split"
  readonly usedLlm?: boolean
  readonly resolvedModel?: string
  readonly cardWasReverseGenerated: boolean
  readonly characterName: string
  readonly protagonistName: string
  readonly restoredFloorCount: number
  readonly chapters: readonly {
    readonly chapterNumber: number
    readonly chapterTitle: string
    readonly filePath: string
    readonly outlinePath?: string
    readonly sourceFloorRange: readonly [number, number]
    readonly charCount: number
  }[]
  readonly volumeOutlinePath?: string
}

// ---------------------------------------------------------------------------
// 5. POST /api/experimental/opentrope/export-card
// ---------------------------------------------------------------------------

export interface ExportCardRequest {
  readonly dir?: string
  /** Character name, `.card.json` basename, or file path (defaults to primary card in `设定/角色/`). */
  readonly character?: string
  /** Destination output file path. If omitted, writes under `<dir>/export/` unless `includePayload` is requested. */
  readonly outPath?: string
  readonly format?: "json" | "png"
  /** Embed workspace lorebooks from `设定/世界观/*.lorebook.json` (default true). */
  readonly includeLorebook?: boolean
  /** Optional PNG cover image path when `format === "png"`. */
  readonly coverPngPath?: string
  /** Include JSON object / base64 PNG in the HTTP response body. */
  readonly includePayload?: boolean
}

export interface ExportCardResponse {
  readonly ok: true
  readonly dir: string
  readonly characterName: string
  readonly format: "json" | "png"
  readonly outPath?: string
  readonly byteLength: number
  readonly includedLorebookEntries: number
  readonly cardJson?: Record<string, unknown>
  readonly pngBase64?: string
}

// ---------------------------------------------------------------------------
// 5b. POST /api/experimental/opentrope/import-manuscript
// ---------------------------------------------------------------------------

export interface ImportManuscriptFileInput {
  readonly name: string
  readonly content: string
}

export type ManuscriptEncodingDto = "auto" | "utf-8" | "gb18030"
export type ManuscriptDetectedFormatDto = "txt" | "md" | "epub" | "docx" | "directory" | "inline"

export interface ImportManuscriptSkippedChapterDto {
  readonly chapterNumber: number
  readonly chapterTitle: string
  readonly relativePath: string
  readonly reason: string
}

export interface ImportManuscriptRequest {
  readonly dir?: string
  /** Local filesystem path to a `.txt`/`.md`/`.epub`/`.docx` manuscript file or directory of chapter files. */
  readonly source?: string
  /** Inline manuscript text when not reading from `source`. */
  readonly manuscriptContent?: string
  /** Base64-encoded binary manuscript file (`.epub`, `.docx`, or raw `.txt` bytes) for HTTP/Desktop upload. */
  readonly manuscriptBase64?: string
  /** Original filename for `manuscriptBase64` (used to detect `.epub`/`.docx`/`.txt`/`.md`). */
  readonly manuscriptFilename?: string
  /** Inline file collection when forwarding directory input over HTTP. */
  readonly manuscriptFiles?: readonly ImportManuscriptFileInput[]
  readonly title?: string
  readonly splitRegex?: string
  readonly encoding?: ManuscriptEncodingDto
  /** Append imported chapters starting at max existing chapter + 1 instead of matching existing chapter numbers. */
  readonly append?: boolean
  /** Start importing from chapter number N onward (1-based). */
  readonly fromChapter?: number
  readonly protagonistName?: string
  /** Skip LLM reverse-engineering (`chapter-extractor`) and run deterministic local chapter splitting only. */
  readonly deterministic?: boolean
}

export interface ImportManuscriptChapterDto {
  readonly chapterNumber: number
  readonly chapterTitle: string
  readonly filePath: string
  readonly relativePath: string
  readonly outlinePath?: string
  readonly snapshotId: string
  readonly charCount: number
  readonly sourceFile?: string
}

export interface ImportManuscriptResponse {
  readonly ok: true
  readonly dir: string
  readonly title: string
  readonly initializedWorkspace: boolean
  readonly sourceKind: "file" | "directory" | "inline"
  readonly sourceFiles: readonly string[]
  readonly chapters: readonly ImportManuscriptChapterDto[]
  readonly skippedChapters?: readonly ImportManuscriptSkippedChapterDto[]
  readonly detectedEncoding?: string
  readonly detectedFormat?: ManuscriptDetectedFormatDto
  readonly incremental?: boolean
  readonly usedLlm: boolean
  readonly resolvedModel?: string
  readonly reverseEngineered: boolean
  readonly writtenCardFiles: readonly string[]
  readonly writtenLorebookFiles: readonly string[]
  readonly writtenOutlineFiles: readonly string[]
  readonly outlinePath?: string
  readonly variablesPath?: string
  readonly warnings: readonly string[]
}

// ---------------------------------------------------------------------------
// 5c. POST /api/experimental/opentrope/pack & /unpack
// ---------------------------------------------------------------------------

export type PackLevelDto = "share" | "manuscript" | "full"

export interface PackManifestFileDto {
  readonly path: string
  readonly size: number
  readonly sha256: string
}

export interface PackManifestDto {
  readonly formatVersion: 1
  readonly opentropeVersion: string
  readonly level: PackLevelDto
  readonly createdAt: string
  readonly title: string
  readonly files: readonly PackManifestFileDto[]
  readonly stripped: readonly string[]
}

export interface PackWorkspaceRequest {
  readonly dir?: string
  readonly level?: PackLevelDto
  readonly outPath?: string
  readonly opentropeVersion?: string
  /** Include base64-encoded `.otpack` payload in the HTTP response body for remote clients. */
  readonly includePayload?: boolean
}

export interface PackWorkspaceResponse {
  readonly ok: true
  readonly dir: string
  readonly outPath: string
  readonly level: PackLevelDto
  readonly archiveBytes: number
  readonly manifest: PackManifestDto
  readonly archiveBase64?: string
}

export interface UnpackWorkspaceLimitsDto {
  readonly maxFiles?: number
  readonly maxTotalBytes?: number
  readonly maxEntryBytes?: number
}

export interface UnpackWorkspaceRequest {
  readonly dir?: string
  readonly archivePath?: string
  readonly archiveBase64?: string
  readonly yes?: boolean
  readonly failOnConflict?: boolean
  readonly limits?: UnpackWorkspaceLimitsDto
}

export interface UnpackWorkspaceResponse {
  readonly ok: boolean
  readonly aborted?: boolean
  readonly archivePath: string
  readonly dir: string
  readonly manifest: PackManifestDto
  readonly extractedFiles: readonly string[]
  readonly overwrittenFiles: readonly string[]
  readonly skippedFiles: readonly string[]
  readonly conflicts: readonly string[]
  readonly stateRestored: boolean
  readonly initialVariablesSeeded: boolean
  readonly hint: string
}

// ---------------------------------------------------------------------------
// 6. GET /api/experimental/opentrope/state & POST /mode
// ---------------------------------------------------------------------------

export interface StoryStateSnapshotResponse {
  readonly dir: string
  readonly initialized: boolean
  readonly mode: PrimaryMode
  readonly activeBranchId: string
  readonly activeBranchName: string
  readonly headSnapshotId: string | null
  readonly activePreset?: {
    readonly presetId: string
    readonly presetName: string
    readonly providerId?: string
    readonly modelGlob?: string
  }
  readonly variables: Record<string, unknown>
  readonly previousVariables?: Record<string, unknown>
  readonly patchFromParent: readonly JsonPatchOperationDto[]
  readonly summaries: readonly StorySummaryItemDto[]
  readonly recalledSummaryText: string
  readonly settlement?: SettlementModeDto
  readonly updatedAt: string
}

export interface PatchVariablesRequest {
  readonly dir?: string
  readonly branchId?: string
  readonly patch?: readonly JsonPatchOperationDto[]
  readonly undo?: boolean
  readonly summaryNote?: string
}

export interface PatchVariablesResponse {
  readonly ok: true
  readonly dir: string
  readonly branchId: string
  readonly snapshotId: string | null
  readonly undone?: boolean
  readonly variables: Record<string, unknown>
  readonly previousVariables?: Record<string, unknown>
  readonly patchFromParent: readonly JsonPatchOperationDto[]
  readonly updatedAt: string
}

export interface SetStoryModeRequest {
  readonly dir?: string
  readonly mode: PrimaryMode
}

export interface SetStoryModeResponse {
  readonly ok: true
  readonly dir: string
  readonly previousMode: PrimaryMode
  readonly mode: PrimaryMode
  readonly updatedAt: string
}

// ---------------------------------------------------------------------------
// 7. GET /api/experimental/opentrope/outline
// ---------------------------------------------------------------------------

export interface StoryOutlineResponse {
  readonly dir: string
  readonly roots: readonly StoryTreeEntryDto[]
  readonly summary: StoryWorkspaceSummaryDto
  readonly updatedAt: string
}

// ---------------------------------------------------------------------------
// 8. GET /api/experimental/opentrope/branches & POST /branches/*
// ---------------------------------------------------------------------------

export interface BranchesStateResponse {
  readonly dir: string
  readonly activeBranchId: string
  readonly branches: readonly StoryBranchDto[]
  readonly floors: readonly FloorMessageDto[]
  readonly chapterSnapshots: readonly ChapterSnapshotDto[]
  readonly updatedAt: string
}

export interface ForkBranchRequest {
  readonly dir?: string
  readonly fromSnapshotId?: string
  readonly fromBranchId?: string
  readonly branchName: string
  readonly mode?: "tavern" | "write"
}

export interface ForkBranchResponse {
  readonly ok: true
  readonly dir: string
  readonly branch: StoryBranchDto
  readonly activeBranchId: string
}

export interface SwitchBranchRequest {
  readonly dir?: string
  readonly branchId: string
}

export interface SwitchBranchResponse {
  readonly ok: true
  readonly dir: string
  readonly activeBranchId: string
  readonly branch: StoryBranchDto
  readonly floors: readonly FloorMessageDto[]
}

export interface SwipeFloorRequest {
  readonly dir?: string
  readonly branchId?: string
  readonly nodeId: string
  /** Absolute swipe index (0-based), OR relative `delta` (+1 / -1). */
  readonly swipeIndex?: number
  readonly delta?: number
}

export interface SwipeFloorResponse {
  readonly ok: true
  readonly dir: string
  readonly branchId: string
  readonly floor: FloorMessageDto
  readonly variables: Record<string, unknown>
}

export interface RollbackBranchRequest {
  readonly dir?: string
  readonly branchId: string
  readonly targetSnapshotId?: string
  readonly targetFloorIndex?: number
  readonly preserveHistory?: boolean
}

export interface RollbackBranchResponse {
  readonly ok: true
  readonly dir: string
  readonly branchId: string
  readonly headSnapshotId: string
  readonly floors: readonly FloorMessageDto[]
  readonly variables: Record<string, unknown>
}

export interface DistillFloorsRequest {
  readonly dir?: string
  readonly branchId: string
  readonly fromFloor: number
  readonly toFloor: number
  readonly chapterNumber?: number
  readonly chapterTitle?: string
  readonly volumeNumber?: number
  readonly targetChars?: number
  readonly useLlm?: boolean
}

export interface DistillFloorsResponse {
  readonly ok: true
  readonly dir: string
  readonly branchId: string
  readonly floorCount: number
  readonly chapterNumber: number
  readonly outlinePath: string
  readonly outlineMarkdown: string
  readonly usedLlm?: boolean
  readonly resolvedModel?: string
}

export interface PolishFloorsRequest {
  readonly dir?: string
  readonly branchId: string
  readonly fromFloor: number
  readonly toFloor: number
  readonly chapterNumber?: number
  readonly chapterTitle?: string
  readonly pov?: "first" | "third"
  readonly protagonistName?: string
  readonly providerId?: string
  readonly modelId?: string
  readonly useLlm?: boolean
}

export interface PolishFloorsResponse {
  readonly ok: true
  readonly dir: string
  readonly branchId: string
  readonly floorCount: number
  readonly chapterNumber: number
  readonly chapterPath: string
  readonly chapterMarkdown: string
  readonly snapshotId?: string
  readonly usedLlm?: boolean
  readonly resolvedModel?: string
}

export type MergeBranchStrategyInput =
  | "three_way"
  | "prefer_branch"
  | "prefer_main"
  | "manual"
  | "deep_merge"
  | "overwrite"
  | "patch_only"

export interface MergeBranchRequest {
  readonly dir?: string
  readonly branchId: string
  readonly strategy?: MergeBranchStrategyInput
  readonly markBranchMerged?: boolean
}

export interface MergeBranchResponse {
  readonly ok: true
  readonly dir: string
  readonly branchId: string
  readonly targetBranch: "main"
  readonly merged: boolean
  readonly mergedPaths: readonly string[]
  readonly conflicts: readonly {
    readonly path: string
    readonly mainValue: unknown
    readonly branchValue: unknown
    readonly resolution?: string
  }[]
  readonly newSnapshotId: string
  readonly variables: Record<string, unknown>
}

// ---------------------------------------------------------------------------
// 9. GET /api/experimental/opentrope/switches & POST /switches/overlay
// ---------------------------------------------------------------------------

export interface SwitchesStateResponse {
  readonly dir: string
  readonly activeOverlayMode: OverlayProfileMode
  readonly preset?: PresetDefinitionDto
  readonly overlay: PresetOverlayBundleDto | null
  readonly worldbookGroups: readonly WorldbookSwitchGroupDto[]
  readonly worldbookOverrides: Readonly<Record<string, boolean>>
  readonly styleSections?: readonly StyleGuideSectionDto[]
  readonly styleGuidePath?: string
  readonly availablePresets?: readonly PresetFileEntryDto[]
  readonly hasGlobalDefault?: boolean
  readonly greetings: readonly GreetingOptionDto[]
  readonly selectedGreetingIndex: number
  readonly updatedAt: string
}

export interface UpdateSwitchOverlayRequest {
  readonly dir?: string
  readonly presetId?: string
  readonly mode?: OverlayProfileMode
  readonly promptOverrides?: Readonly<Record<string, boolean>>
  readonly regexOverrides?: Readonly<Record<string, boolean>>
  readonly worldbookOverrides?: Readonly<Record<string, boolean>>
  readonly styleSectionOverrides?: Readonly<Record<string, boolean>>
  readonly selectedGreetingIndex?: number
  /** Replace override maps instead of merging when true (default false). */
  readonly replace?: boolean
  /** Persist overrides to project `.opentrope/overlays.json` (default) or global config `overlays.json`. */
  readonly scope?: "project" | "global"
  /** When true, clears overrides for the target preset/mode back to recommended defaults. */
  readonly resetToDefaults?: boolean
}

// ---------------------------------------------------------------------------
// 10. Experimental Config Store (/api/experimental/opentrope/config/*)
// ---------------------------------------------------------------------------

export type ConfigWriteScope = "global" | "project"
export type GatewayProtocolDto = "openai-compatible" | "openai-responses" | "anthropic" | "google"
export type BuildPresetModeDto = "off" | "light" | "full"
export type LocaleDto = "en" | "zh"
export type SettlementModeDto = "auto" | "inline-only" | "off"

export interface ConfiguredProviderModelDto {
  readonly id: string
  readonly name?: string
  readonly modelID?: string
}

export interface ConfiguredProviderEntryDto {
  readonly id: string
  readonly scope: ConfigWriteScope
  readonly name?: string
  readonly template?: string
  readonly protocol: GatewayProtocolDto
  readonly isBuiltinOverride?: boolean
  readonly baseURL?: string
  readonly effectiveBaseURL?: string
  readonly hasApiKey: boolean
  readonly hasPlaintextKey?: boolean
  readonly apiKeyHint?: string
  readonly env?: readonly string[]
  readonly headers?: Readonly<Record<string, string>>
  readonly secretHeaderNames?: readonly string[]
  readonly modelMap?: Readonly<Record<string, string>>
  readonly models: readonly ConfiguredProviderModelDto[]
}

export interface GatewayTemplateSummaryDto {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly protocol: GatewayProtocolDto
  readonly defaultBaseURL: string
  readonly env: readonly string[]
  readonly models: readonly ConfiguredProviderModelDto[]
}

export interface PlaintextKeyProviderNoticeDto {
  readonly id: string
  readonly scope: ConfigWriteScope
  readonly apiKeyHint?: string
}

export interface ConfigProvidersResponse {
  readonly dir: string
  readonly globalPath: string
  readonly projectPath: string
  readonly providers: readonly ConfiguredProviderEntryDto[]
  readonly templates: readonly GatewayTemplateSummaryDto[]
  readonly plaintextKeyProviders?: readonly PlaintextKeyProviderNoticeDto[]
}

export interface MigratePlaintextProvidersRequest {
  readonly dir?: string
  readonly scope?: ConfigWriteScope
  readonly providerId?: string
  /** Target strategy: strip plaintext from JSON after moving to credential store, or replace with {env:VAR}. */
  readonly mode: "credential" | "env" | "strip"
  readonly envVarName?: string
}

export interface MigratedProviderKeyItemDto {
  readonly id: string
  readonly scope: ConfigWriteScope
  readonly mode: "credential" | "env" | "strip"
  readonly envVarName?: string
  readonly migratedValue?: string
}

export interface MigratePlaintextProvidersResponse {
  readonly ok: true
  readonly migrated: readonly MigratedProviderKeyItemDto[]
  readonly providers: ConfigProvidersResponse
}

export interface UpsertConfigProviderRequest {
  readonly dir?: string
  readonly scope?: ConfigWriteScope
  readonly id: string
  readonly name?: string
  readonly template?: string
  readonly protocol?: GatewayProtocolDto
  /** When true, only overrides baseURL/headers on an official built-in provider without clobbering native protocol/package/models. */
  readonly builtinOverride?: boolean
  readonly baseURL?: string
  readonly clearBaseURL?: boolean
  readonly apiKey?: string
  readonly clearApiKey?: boolean
  readonly env?: readonly string[]
  readonly headers?: Readonly<Record<string, string>>
  readonly clearHeaders?: boolean
  /** Sensitive gateway headers (e.g. cf-aig-authorization) stored in the secure credential store instead of plaintext JSON. */
  readonly secretHeaders?: Readonly<Record<string, string>>
  readonly clearSecretHeaders?: boolean
  readonly modelMap?: Readonly<Record<string, string>>
  readonly models?: readonly ConfiguredProviderModelDto[]
}

export interface DeleteConfigProviderRequest {
  readonly dir?: string
  readonly scope: ConfigWriteScope
  readonly id: string
}

export interface ProbeProviderRequest {
  readonly dir?: string
  readonly providerId?: string
  readonly protocol?: GatewayProtocolDto
  readonly baseURL: string
  readonly apiKey?: string
  readonly headers?: Readonly<Record<string, string>>
  readonly timeoutMs?: number
}

export interface ProbeProviderResponse {
  readonly ok: boolean
  readonly protocol: GatewayProtocolDto
  readonly endpointUrl: string
  readonly latencyMs: number
  readonly models: readonly ConfiguredProviderModelDto[]
  readonly error?: string
}

export interface ModelSlotsDto {
  readonly main?: string
  readonly planner?: string
  readonly logistics?: string
}

export interface ResolvedAgentSlotPreviewDto {
  readonly agentId: string
  readonly role: "primary" | "subagent" | "utility"
  readonly requestedSlot: "main" | "planner" | "logistics"
  readonly resolvedFrom: string
  readonly modelKey: string
}

export interface ConfigSlotsResponse {
  readonly dir: string
  readonly globalPath: string
  readonly projectPath: string
  readonly globalSlots: ModelSlotsDto
  readonly projectSlots: ModelSlotsDto
  readonly effectiveSlots: ModelSlotsDto
  readonly preview: readonly ResolvedAgentSlotPreviewDto[]
}

export interface UpdateConfigSlotsRequest {
  readonly dir?: string
  readonly scope?: ConfigWriteScope
  readonly models: ModelSlotsDto
}

export interface PresetBindingConfigDto {
  readonly id?: string
  readonly provider_id: string
  readonly model_glob: string
  readonly preset: string
  readonly priority?: number
  readonly enabled?: boolean
}

export interface ScopedPresetBindingEntryDto {
  readonly scope: ConfigWriteScope
  readonly index: number
  readonly binding: PresetBindingConfigDto
}

export interface ConfigPresetBindingsResponse {
  readonly dir: string
  readonly globalPath: string
  readonly projectPath: string
  readonly bindings: readonly ScopedPresetBindingEntryDto[]
  readonly availablePresets: readonly PresetFileEntryDto[]
}

export interface UpsertPresetBindingRequest {
  readonly dir?: string
  readonly scope?: ConfigWriteScope
  readonly index?: number
  readonly binding: PresetBindingConfigDto
}

export interface DeletePresetBindingRequest {
  readonly dir?: string
  readonly scope: ConfigWriteScope
  readonly index: number
}

export interface OpenTropeSettingsDto {
  readonly build_preset: BuildPresetModeDto
  readonly locale: LocaleDto
  readonly settlement: SettlementModeDto
  readonly desktop_html_sandbox?: boolean
  readonly experimental: {
    readonly subscription_logins: boolean
  }
}

export interface ConfigSettingsResponse {
  readonly dir: string
  readonly globalPath: string
  readonly projectPath: string
  readonly globalSettings: Partial<OpenTropeSettingsDto>
  readonly projectSettings: Partial<OpenTropeSettingsDto>
  readonly effective: OpenTropeSettingsDto
}

export interface UpdateConfigSettingsRequest {
  readonly dir?: string
  readonly scope?: ConfigWriteScope
  readonly build_preset?: BuildPresetModeDto
  readonly locale?: LocaleDto
  readonly settlement?: SettlementModeDto
  readonly desktop_html_sandbox?: boolean
  readonly experimental?: {
    readonly subscription_logins?: boolean
  }
}

// ---------------------------------------------------------------------------
// 11. GET /api/experimental/opentrope/events (SSE)
// ---------------------------------------------------------------------------

export type OpenTropeSseEventType =
  | "opentrope.connected"
  | "opentrope.state.updated"
  | "opentrope.branch.updated"
  | "opentrope.outline.updated"
  | "opentrope.switches.updated"
  | "opentrope.config.updated"

export interface OpenTropeSseEvent {
  readonly type: OpenTropeSseEventType
  readonly dir: string
  readonly seq: number
  readonly timestamp: string
  readonly branchId?: string
  readonly snapshotId?: string
  readonly reason?: string
  readonly payload?: Record<string, unknown>
}

export interface OpenTropeErrorBody {
  readonly ok: false
  readonly error: string
  readonly code?: string
}

// ---------------------------------------------------------------------------
// Lightweight HTTP + SSE Client (zero server/SQLite dependencies)
// ---------------------------------------------------------------------------

export class OpenTropeApiError extends Error {
  readonly status: number
  readonly code?: string
  readonly endpoint: string

  constructor(endpoint: string, status: number, message: string, code?: string) {
    super(message)
    this.name = "OpenTropeApiError"
    this.endpoint = endpoint
    this.status = status
    this.code = code
  }
}

export interface OpenTropeClientOptions {
  readonly baseUrl: string
  readonly fetch?: typeof globalThis.fetch
  readonly headers?: Readonly<Record<string, string>>
  readonly auth?: {
    readonly username?: string
    readonly password: string
  }
  readonly defaultDir?: string
}

export interface OpenTropeEventSubscription {
  readonly close: () => void
  readonly closed: Promise<void>
}

export interface OpenTropeClient {
  readonly baseUrl: string
  readonly init: (req: InitWorkspaceRequest) => Promise<InitWorkspaceResponse>
  readonly importCard: (req: ImportCardRequest) => Promise<ImportCardResponse>
  readonly importPreset: (req: ImportPresetRequest) => Promise<ImportPresetResponse>
  readonly importChat: (req: ImportChatRequest) => Promise<ImportChatResponse>
  readonly importManuscript: (req: ImportManuscriptRequest) => Promise<ImportManuscriptResponse>
  readonly exportCard: (req: ExportCardRequest) => Promise<ExportCardResponse>
  readonly packWorkspace: (req: PackWorkspaceRequest) => Promise<PackWorkspaceResponse>
  readonly unpackWorkspace: (req: UnpackWorkspaceRequest) => Promise<UnpackWorkspaceResponse>
  readonly getState: (params?: { readonly dir?: string; readonly branch?: string }) => Promise<StoryStateSnapshotResponse>
  readonly patchVariables: (req: PatchVariablesRequest) => Promise<PatchVariablesResponse>
  readonly setMode: (req: SetStoryModeRequest) => Promise<SetStoryModeResponse>
  readonly getOutline: (params?: { readonly dir?: string }) => Promise<StoryOutlineResponse>
  readonly getBranches: (params?: { readonly dir?: string; readonly branch?: string }) => Promise<BranchesStateResponse>
  readonly forkBranch: (req: ForkBranchRequest) => Promise<ForkBranchResponse>
  readonly switchBranch: (req: SwitchBranchRequest) => Promise<SwitchBranchResponse>
  readonly swipeFloor: (req: SwipeFloorRequest) => Promise<SwipeFloorResponse>
  readonly rollbackBranch: (req: RollbackBranchRequest) => Promise<RollbackBranchResponse>
  readonly distillFloors: (req: DistillFloorsRequest) => Promise<DistillFloorsResponse>
  readonly polishFloors: (req: PolishFloorsRequest) => Promise<PolishFloorsResponse>
  readonly mergeBranch: (req: MergeBranchRequest) => Promise<MergeBranchResponse>
  readonly getSwitches: (params?: { readonly dir?: string; readonly presetId?: string }) => Promise<SwitchesStateResponse>
  readonly updateSwitchOverlay: (req: UpdateSwitchOverlayRequest) => Promise<SwitchesStateResponse>
  readonly getConfigProviders: (params?: { readonly dir?: string }) => Promise<ConfigProvidersResponse>
  readonly upsertConfigProvider: (req: UpsertConfigProviderRequest) => Promise<ConfigProvidersResponse>
  readonly deleteConfigProvider: (req: DeleteConfigProviderRequest) => Promise<ConfigProvidersResponse>
  readonly probeConfigProvider: (req: ProbeProviderRequest) => Promise<ProbeProviderResponse>
  readonly migrateConfigProviderKeys: (req: MigratePlaintextProvidersRequest) => Promise<MigratePlaintextProvidersResponse>
  readonly getConfigSlots: (params?: { readonly dir?: string }) => Promise<ConfigSlotsResponse>
  readonly updateConfigSlots: (req: UpdateConfigSlotsRequest) => Promise<ConfigSlotsResponse>
  readonly getConfigPresetBindings: (params?: { readonly dir?: string }) => Promise<ConfigPresetBindingsResponse>
  readonly upsertConfigPresetBinding: (req: UpsertPresetBindingRequest) => Promise<ConfigPresetBindingsResponse>
  readonly deleteConfigPresetBinding: (req: DeletePresetBindingRequest) => Promise<ConfigPresetBindingsResponse>
  readonly getConfigSettings: (params?: { readonly dir?: string }) => Promise<ConfigSettingsResponse>
  readonly updateConfigSettings: (req: UpdateConfigSettingsRequest) => Promise<ConfigSettingsResponse>
  readonly subscribeEvents: (options: {
    readonly dir?: string
    readonly onEvent: (event: OpenTropeSseEvent) => void
    readonly onError?: (error: Error) => void
    readonly signal?: AbortSignal
  }) => OpenTropeEventSubscription
}

function encodeBasicAuth(username: string, password: string): string {
  const raw = `${username}:${password}`
  if (typeof Buffer !== "undefined") {
    return `Basic ${Buffer.from(raw, "utf8").toString("base64")}`
  }
  return `Basic ${btoa(raw)}`
}

export function createOpenTropeClient(options: OpenTropeClientOptions): OpenTropeClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, "")
  const fetchFn = options.fetch ?? globalThis.fetch

  const buildHeaders = (extra?: Record<string, string>): Record<string, string> => {
    const out: Record<string, string> = {
      ...(options.headers ?? {}),
      ...(extra ?? {}),
    }
    if (options.auth?.password && !out.authorization && !out.Authorization) {
      out.Authorization = encodeBasicAuth(options.auth.username ?? "opencode", options.auth.password)
    }
    return out
  }

  const buildUrl = (endpoint: string, query?: Record<string, string | undefined>): string => {
    const url = new URL(`${baseUrl}${endpoint}`)
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== "") url.searchParams.set(k, v)
      }
    }
    return url.toString()
  }

  const requestJson = async <T>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    endpoint: string,
    opts?: {
      readonly query?: Record<string, string | undefined>
      readonly body?: unknown
    },
  ): Promise<T> => {
    const hasBody = method !== "GET"
    const headers = buildHeaders(hasBody ? { "Content-Type": "application/json" } : undefined)
    const response = await fetchFn(buildUrl(endpoint, opts?.query), {
      method,
      headers,
      ...(hasBody ? { body: JSON.stringify(opts?.body ?? {}) } : {}),
    })
    const text = await response.text()
    let parsed: unknown
    try {
      parsed = text ? JSON.parse(text) : undefined
    } catch {
      parsed = undefined
    }
    if (!response.ok) {
      const errBody = parsed as Partial<OpenTropeErrorBody> | undefined
      throw new OpenTropeApiError(
        endpoint,
        response.status,
        errBody?.error ?? (text || `OpenTrope API error (${response.status})`),
        errBody?.code,
      )
    }
    return parsed as T
  }

  const withDir = <T extends { readonly dir?: string }>(req: T): T =>
    req.dir !== undefined || options.defaultDir === undefined ? req : { ...req, dir: options.defaultDir }

  return {
    baseUrl,
    init: (req) => requestJson("POST", OPENTROPE_ENDPOINTS.init, { body: withDir(req) }),
    importCard: (req) => requestJson("POST", OPENTROPE_ENDPOINTS.importCard, { body: withDir(req) }),
    importPreset: (req) => requestJson("POST", OPENTROPE_ENDPOINTS.importPreset, { body: withDir(req) }),
    importChat: (req) => requestJson("POST", OPENTROPE_ENDPOINTS.importChat, { body: withDir(req) }),
    importManuscript: (req) => requestJson("POST", OPENTROPE_ENDPOINTS.importManuscript, { body: withDir(req) }),
    exportCard: (req) => requestJson("POST", OPENTROPE_ENDPOINTS.exportCard, { body: withDir(req) }),
    packWorkspace: (req) => requestJson("POST", OPENTROPE_ENDPOINTS.pack, { body: withDir(req) }),
    unpackWorkspace: (req) => requestJson("POST", OPENTROPE_ENDPOINTS.unpack, { body: withDir(req) }),
    getState: (params) =>
      requestJson("GET", OPENTROPE_ENDPOINTS.state, {
        query: { dir: params?.dir ?? options.defaultDir, branch: params?.branch },
      }),
    patchVariables: (req) => requestJson("POST", OPENTROPE_ENDPOINTS.stateVariablesPatch, { body: withDir(req) }),
    setMode: (req) => requestJson("POST", OPENTROPE_ENDPOINTS.mode, { body: withDir(req) }),
    getOutline: (params) =>
      requestJson("GET", OPENTROPE_ENDPOINTS.outline, {
        query: { dir: params?.dir ?? options.defaultDir },
      }),
    getBranches: (params) =>
      requestJson("GET", OPENTROPE_ENDPOINTS.branches, {
        query: { dir: params?.dir ?? options.defaultDir, branch: params?.branch },
      }),
    forkBranch: (req) => requestJson("POST", OPENTROPE_ENDPOINTS.branchFork, { body: withDir(req) }),
    switchBranch: (req) => requestJson("POST", OPENTROPE_ENDPOINTS.branchSwitch, { body: withDir(req) }),
    swipeFloor: (req) => requestJson("POST", OPENTROPE_ENDPOINTS.branchSwipe, { body: withDir(req) }),
    rollbackBranch: (req) => requestJson("POST", OPENTROPE_ENDPOINTS.branchRollback, { body: withDir(req) }),
    distillFloors: (req) => requestJson("POST", OPENTROPE_ENDPOINTS.branchDistill, { body: withDir(req) }),
    polishFloors: (req) => requestJson("POST", OPENTROPE_ENDPOINTS.branchPolish, { body: withDir(req) }),
    mergeBranch: (req) => requestJson("POST", OPENTROPE_ENDPOINTS.branchMerge, { body: withDir(req) }),
    getSwitches: (params) =>
      requestJson("GET", OPENTROPE_ENDPOINTS.switches, {
        query: { dir: params?.dir ?? options.defaultDir, presetId: params?.presetId },
      }),
    updateSwitchOverlay: (req) =>
      requestJson("POST", OPENTROPE_ENDPOINTS.switchesOverlay, { body: withDir(req) }),
    getConfigProviders: (params) =>
      requestJson("GET", OPENTROPE_ENDPOINTS.configProviders, {
        query: { dir: params?.dir ?? options.defaultDir },
      }),
    upsertConfigProvider: (req) =>
      requestJson("PUT", OPENTROPE_ENDPOINTS.configProviders, { body: withDir(req) }),
    deleteConfigProvider: (req) =>
      requestJson("DELETE", OPENTROPE_ENDPOINTS.configProviders, {
        query: { dir: req.dir ?? options.defaultDir, scope: req.scope, id: req.id },
        body: withDir(req),
      }),
    probeConfigProvider: (req) =>
      requestJson("POST", OPENTROPE_ENDPOINTS.configProvidersProbe, { body: withDir(req) }),
    migrateConfigProviderKeys: (req) =>
      requestJson("POST", OPENTROPE_ENDPOINTS.configProvidersMigrate, { body: withDir(req) }),
    getConfigSlots: (params) =>
      requestJson("GET", OPENTROPE_ENDPOINTS.configSlots, {
        query: { dir: params?.dir ?? options.defaultDir },
      }),
    updateConfigSlots: (req) =>
      requestJson("PUT", OPENTROPE_ENDPOINTS.configSlots, { body: withDir(req) }),
    getConfigPresetBindings: (params) =>
      requestJson("GET", OPENTROPE_ENDPOINTS.configPresetBindings, {
        query: { dir: params?.dir ?? options.defaultDir },
      }),
    upsertConfigPresetBinding: (req) =>
      requestJson("PUT", OPENTROPE_ENDPOINTS.configPresetBindings, { body: withDir(req) }),
    deleteConfigPresetBinding: (req) =>
      requestJson("DELETE", OPENTROPE_ENDPOINTS.configPresetBindings, {
        query: { dir: req.dir ?? options.defaultDir, scope: req.scope, index: String(req.index) },
        body: withDir(req),
      }),
    getConfigSettings: (params) =>
      requestJson("GET", OPENTROPE_ENDPOINTS.configSettings, {
        query: { dir: params?.dir ?? options.defaultDir },
      }),
    updateConfigSettings: (req) =>
      requestJson("PUT", OPENTROPE_ENDPOINTS.configSettings, { body: withDir(req) }),
    subscribeEvents: ({ dir, onEvent, onError, signal }) => {
      const controller = new AbortController()
      const abort = () => controller.abort()
      if (signal) {
        if (signal.aborted) controller.abort()
        else signal.addEventListener("abort", abort, { once: true })
      }

      const closed = (async () => {
        try {
          const url = buildUrl(OPENTROPE_ENDPOINTS.events, { dir: dir ?? options.defaultDir })
          const res = await fetchFn(url, {
            method: "GET",
            headers: buildHeaders({ Accept: "text/event-stream" }),
            signal: controller.signal,
          })
          if (!res.ok || !res.body) {
            throw new OpenTropeApiError(
              OPENTROPE_ENDPOINTS.events,
              res.status,
              `Failed to open OpenTrope SSE stream (${res.status})`,
            )
          }
          const reader = res.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ""
          while (true) {
            const chunk = await reader.read()
            if (chunk.done) break
            buffer += decoder.decode(chunk.value, { stream: true })
            const frames = buffer.split(/\r?\n\r?\n/)
            buffer = frames.pop() ?? ""
            for (const frame of frames) {
              const evt = parseSseEventFrame(frame)
              if (evt) onEvent(evt)
            }
          }
          if (buffer.trim()) {
            const evt = parseSseEventFrame(buffer)
            if (evt) onEvent(evt)
          }
        } catch (error) {
          if (!controller.signal.aborted) {
            onError?.(error instanceof Error ? error : new Error(String(error)))
          }
        } finally {
          signal?.removeEventListener("abort", abort)
        }
      })()

      return {
        close: () => controller.abort(),
        closed,
      }
    },
  }
}

export function parseSseEventFrame(frame: string): OpenTropeSseEvent | undefined {
  const dataLines: string[] = []
  for (const line of frame.split(/\r?\n/)) {
    if (!line || line.startsWith(":")) continue
    if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart())
    }
  }
  if (dataLines.length === 0) return undefined
  try {
    const parsed = JSON.parse(dataLines.join("\n")) as OpenTropeSseEvent
    if (parsed && typeof parsed.type === "string") return parsed
  } catch {
    return undefined
  }
  return undefined
}
