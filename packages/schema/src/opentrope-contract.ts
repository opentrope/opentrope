export * as OpenTropeContract from "./opentrope-contract.js"

import type { PrimaryMode } from "./config/opentrope.js"

export {
  BUILTIN_PROVIDER_PROTOCOLS,
  OFFICIAL_BUILTIN_PROVIDERS,
  PROTOCOL_SAMPLE_PATHS,
  SECRET_GATEWAY_HEADER_RE,
  STRIPPED_VENDOR_PROVIDERS,
  VENDOR_LOCKED_HOST_PATTERNS,
  VendorLockedEndpointError,
  buildProbeEndpoint,
  canSaveGatewayHeader,
  getOfficialProviderSpec,
  inferBuiltinProviderProtocol,
  isEnvSubstitution,
  isSafeProjectHeaderValue,
  isSecretGatewayHeaderName,
  isVendorLockedEndpoint,
  normalizeBaseURL,
  normalizeOfficialProviderBaseURL,
  previewNormalizedProviderBaseURL,
  resolveProviderProtocol,
  type NormalizedProviderUrlPreview,
  type OfficialBuiltinProviderSpec,
  type ProviderUrlWriteScope,
} from "./opentrope-provider-url.js"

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
  manuscriptFile: `${OPENTROPE_API_PREFIX}/manuscript/file`,
  manuscriptHistoryRestore: `${OPENTROPE_API_PREFIX}/manuscript/history/restore`,
  manuscriptCheck: `${OPENTROPE_API_PREFIX}/manuscript/check`,
  assets: `${OPENTROPE_API_PREFIX}/assets`,
  assetCard: `${OPENTROPE_API_PREFIX}/assets/card`,
  assetLorebook: `${OPENTROPE_API_PREFIX}/assets/lorebook`,
  assetValidate: `${OPENTROPE_API_PREFIX}/assets/validate`,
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

export interface VariableDiffEntryDto {
  readonly path: string
  readonly op: "add" | "replace" | "remove"
  readonly before?: unknown
  readonly after?: unknown
}

export type BranchDagNodeKindDto = "init" | "chapter" | "floor" | "merge" | "checkpoint"

export interface BranchDagNodeDto {
  readonly nodeId: string
  readonly snapshotId: string
  readonly parentNodeId: string | null
  readonly parentSnapshotId: string | null
  readonly branchId: string
  readonly kind: BranchDagNodeKindDto
  readonly floorIndex: number
  readonly role?: "user" | "assistant" | "system" | "narrator"
  readonly speaker?: string
  readonly title?: string
  readonly chapterNumber?: number
  readonly charCount?: number
  readonly swipes?: readonly string[]
  readonly activeSwipeIndex?: number
  readonly timestamp?: number
  readonly variableCount?: number
  readonly variablePatchCount: number
  readonly variableDiffs: readonly VariableDiffEntryDto[]
  readonly variableDiffsTruncated?: boolean
  readonly totalVariableDiffCount?: number
  readonly summaryNote?: string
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
  readonly snapshotId?: string
  readonly parentNodeId?: string | null
  readonly branchId?: string
  readonly variableDiffs?: readonly VariableDiffEntryDto[]
  readonly variableDiffsTruncated?: boolean
  readonly totalVariableDiffCount?: number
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
  readonly parentSnapshotId?: string | null
  readonly variableDiffs?: readonly VariableDiffEntryDto[]
  readonly variableDiffsTruncated?: boolean
  readonly totalVariableDiffCount?: number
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
  /** Character name, `.card.json` basename, or file path (defaults to primary card in `设定/角色/` or `设定/角色卡/`). */
  readonly character?: string
  /** Workspace-relative path to a specific `.card.json` file to export directly. */
  readonly sourceCardPath?: string
  /** Destination output file path. If omitted, writes under `<dir>/export/` unless `includePayload` or `includeBase64` is requested. */
  readonly outPath?: string
  readonly format?: "json" | "png"
  /** Embed workspace lorebooks from `设定/世界观/` and `设定/世界书/` (default true unless `bundleWorkspaceLorebooks` is set). */
  readonly includeLorebook?: boolean
  /** Explicitly control bundling all workspace `.lorebook.json` files into `card.data.character_book`. */
  readonly bundleWorkspaceLorebooks?: boolean
  /** Bundle specific workspace-relative `.lorebook.json` paths into `card.data.character_book` (deduplicated). */
  readonly bundleLorebookPaths?: readonly string[]
  /** Optional PNG cover/avatar image path when `format === "png"`. Falls back to sibling `<stem>.png` if present. */
  readonly avatarPath?: string
  /** Legacy alias for `avatarPath` when `format === "png"`. */
  readonly coverPngPath?: string
  /** Include JSON object / base64 PNG in the HTTP response body. */
  readonly includePayload?: boolean
  /** Return `contentBase64` and `suggestedFileName` for direct browser/Desktop download without writing workspace clutter. */
  readonly includeBase64?: boolean
}

export interface ExportCardResponse {
  readonly ok: true
  readonly dir: string
  readonly characterName: string
  readonly format: "json" | "png"
  readonly sourceCardPath?: string
  readonly outPath?: string
  readonly suggestedFileName?: string
  readonly byteLength: number
  readonly includedLorebookEntries: number
  readonly contentBase64?: string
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
  readonly dagNodes?: readonly BranchDagNodeDto[]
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
  /** When true, replaces the provider's configured `models` map with `models ?? []` instead of merging into existing models. */
  readonly replaceModels?: boolean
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
// 11. Manuscript Split Chapter Editor (/api/experimental/opentrope/manuscript/*)
// ---------------------------------------------------------------------------

export interface ManuscriptStatsDto {
  readonly cjkChars: number
  readonly enWords: number
  readonly totalChars: number
  readonly lineCount: number
}

export interface ManuscriptOutlineOptionDto {
  readonly relativePath: string
  readonly title: string
}

export interface ManuscriptHistoryEntryDto {
  readonly historyPath: string
  readonly fileName: string
  readonly createdAt: string
  readonly mtimeMs: number
  readonly sha256: string
  readonly byteLength: number
  readonly stats: ManuscriptStatsDto
  readonly preview: string
}

export interface GetManuscriptFileResponse {
  readonly ok: true
  readonly dir: string
  readonly relativePath: string
  readonly content: string
  readonly mtimeMs: number
  readonly sha256: string
  readonly stats: ManuscriptStatsDto
  readonly pairedOutlinePath?: string
  readonly availableOutlines: readonly ManuscriptOutlineOptionDto[]
  readonly history: readonly ManuscriptHistoryEntryDto[]
}

export interface SaveManuscriptFileRequest {
  readonly dir?: string
  readonly path: string
  readonly content: string
  readonly expectedSha256?: string
  readonly force?: boolean
  readonly createHistorySnapshot?: boolean
}

export interface SaveManuscriptFileSuccessResponse {
  readonly ok: true
  readonly conflict?: false
  readonly dir: string
  readonly relativePath: string
  readonly sha256: string
  readonly mtimeMs: number
  readonly stats: ManuscriptStatsDto
  readonly snapshotCreated?: string
  readonly history: readonly ManuscriptHistoryEntryDto[]
}

export interface SaveManuscriptFileConflictResponse {
  readonly ok: false
  readonly conflict: true
  readonly error: string
  readonly dir: string
  readonly relativePath: string
  readonly currentSha256: string
  readonly currentMtimeMs: number
  readonly diskContent: string
}

export type SaveManuscriptFileResponse = SaveManuscriptFileSuccessResponse | SaveManuscriptFileConflictResponse

export interface RestoreManuscriptHistoryRequest {
  readonly dir?: string
  readonly path: string
  readonly historyPath: string
}

export interface RestoreManuscriptHistoryResponse {
  readonly ok: true
  readonly dir: string
  readonly relativePath: string
  readonly content: string
  readonly sha256: string
  readonly mtimeMs: number
  readonly stats: ManuscriptStatsDto
  readonly backupCreated?: string
  readonly history: readonly ManuscriptHistoryEntryDto[]
}

export type ManuscriptDiagnosticSourceDto = "ai_patterns" | "chapter_check"
export type ManuscriptDiagnosticSeverityDto = "error" | "warning" | "info"

export interface ManuscriptDiagnosticDto {
  readonly id: string
  readonly source: ManuscriptDiagnosticSourceDto
  readonly severity: ManuscriptDiagnosticSeverityDto
  readonly category: string
  readonly ruleId: string
  readonly message: string
  readonly line?: number
  readonly column?: number
  readonly excerpt?: string
  readonly suggestion?: string
}

export interface ManuscriptCheckRequest {
  readonly dir?: string
  readonly path?: string
  readonly content: string
  readonly bookFormat?: OpenTropeBookFormat
  readonly platform?: string
  readonly target?: number
}

export interface ManuscriptCheckResponse {
  readonly ok: true
  readonly dir: string
  readonly relativePath?: string
  readonly bookFormat: OpenTropeBookFormat
  readonly platform?: string
  readonly status: "ready" | "review_required" | "needs_decision" | "blocked" | "invalid"
  readonly passed: boolean
  readonly score: number
  readonly issueCount: number
  readonly counts: {
    readonly error: number
    readonly warning: number
    readonly info: number
    readonly total: number
  }
  readonly stats: ManuscriptStatsDto
  readonly cjkChars: number
  readonly enWords: number
  readonly visibleChars: number
  readonly wordcountTarget: number
  readonly wordcountStatus: "internal_pass" | "borderline" | "under" | "over" | "invalid"
  readonly diagnostics: readonly ManuscriptDiagnosticDto[]
}

// ---------------------------------------------------------------------------
// 12. Visual Card & Lorebook Studio (/api/experimental/opentrope/assets/*)
// ---------------------------------------------------------------------------

export type WorkspaceAssetKindDto = "card" | "lorebook"

export interface WorkspaceAssetSummaryDto {
  readonly relativePath: string
  readonly name: string
  readonly kind: WorkspaceAssetKindDto
  readonly entryCount?: number
  readonly regexCount?: number
  readonly updatedAtMs: number
  readonly hasAvatar?: boolean
  readonly tags?: readonly string[]
  readonly isProtagonist?: boolean
  readonly cardKind?: "single_character" | "world_ensemble_host"
}

export interface WorkspaceAssetsResponse {
  readonly ok: true
  readonly dir: string
  readonly cards: readonly WorkspaceAssetSummaryDto[]
  readonly lorebooks: readonly WorkspaceAssetSummaryDto[]
  readonly assets: readonly WorkspaceAssetSummaryDto[]
  readonly updatedAt: string
}

export interface CardRegexScriptDto {
  readonly id: string
  readonly scriptName: string
  readonly findRegex: string
  readonly replaceString: string
  readonly trimStrings?: readonly string[]
  readonly placement: readonly number[]
  readonly disabled?: boolean
  readonly markdownOnly?: boolean
  readonly promptOnly?: boolean
  readonly runOnEdit?: boolean
  readonly substituteRegex?: number
  readonly minDepth?: number | null
  readonly maxDepth?: number | null
  readonly [key: string]: unknown
}

export interface LorebookEntryDto {
  readonly id?: number | string
  readonly uid?: number | string
  readonly keys: readonly string[]
  readonly secondary_keys: readonly string[]
  readonly comment: string
  readonly content: string
  readonly constant: boolean
  readonly selective: boolean
  readonly insertion_order: number
  readonly enabled: boolean
  readonly position: string | number
  readonly depth?: number
  readonly role?: number
  readonly selectiveLogic?: number
  readonly probability?: number
  readonly useProbability?: boolean
  readonly case_sensitive?: boolean | null
  readonly match_whole_words?: boolean | null
  readonly exclude_recursion?: boolean
  readonly prevent_recursion?: boolean
  readonly delay_until_recursion?: boolean | number
  readonly group?: string
  readonly use_regex?: boolean
  readonly priority?: number
  readonly extensions: Record<string, unknown>
}

export interface LorebookDocumentDto {
  readonly name: string
  readonly description?: string
  readonly scan_depth?: number
  readonly token_budget?: number
  readonly recursive_scanning?: boolean
  readonly entries: readonly LorebookEntryDto[]
  readonly extensions: Record<string, unknown>
}

export interface CardDocumentDto {
  readonly spec: "chara_card_v3"
  readonly spec_version: string
  readonly name: string
  readonly nickname?: string
  readonly description: string
  readonly personality: string
  readonly scenario: string
  readonly first_mes: string
  readonly mes_example: string
  readonly creator_notes: string
  readonly system_prompt: string
  readonly post_history_instructions: string
  readonly alternate_greetings: readonly string[]
  readonly group_only_greetings?: readonly string[]
  readonly tags: readonly string[]
  readonly creator: string
  readonly character_version: string
  readonly regexScripts: readonly CardRegexScriptDto[]
  readonly characterBook?: LorebookDocumentDto
  readonly extensions: Record<string, unknown>
}

export interface GetCardAssetResponse {
  readonly ok: true
  readonly dir: string
  readonly relativePath: string
  readonly mtimeMs: number
  readonly card: CardDocumentDto
  readonly rawExtensions: Record<string, unknown>
  readonly rawTopLevelFields: Record<string, unknown>
  readonly regexScripts: readonly CardRegexScriptDto[]
  readonly characterBookSummary?: {
    readonly name: string
    readonly entryCount: number
  }
  readonly avatarRelativePath?: string
  readonly avatarDataUrl?: string
}

export interface SaveCardAssetRequest {
  readonly dir?: string
  readonly path?: string
  readonly fileName?: string
  readonly card: CardDocumentDto | Record<string, unknown>
  readonly avatarBase64?: string
  readonly clearAvatar?: boolean
}

export interface SaveCardAssetResponse extends GetCardAssetResponse {
  readonly created: boolean
}

export interface DeleteCardAssetRequest {
  readonly dir?: string
  readonly path: string
  readonly deleteAvatar?: boolean
}

export interface DeleteCardAssetResponse {
  readonly ok: true
  readonly dir: string
  readonly relativePath: string
  readonly deletedAvatar: boolean
}

export interface GetLorebookAssetResponse {
  readonly ok: true
  readonly dir: string
  readonly relativePath: string
  readonly mtimeMs: number
  readonly lorebook: LorebookDocumentDto
  readonly rawExtensions: Record<string, unknown>
}

export interface SaveLorebookAssetRequest {
  readonly dir?: string
  readonly path?: string
  readonly fileName?: string
  readonly lorebook: LorebookDocumentDto | Record<string, unknown>
}

export interface SaveLorebookAssetResponse extends GetLorebookAssetResponse {
  readonly created: boolean
}

export interface DeleteLorebookAssetRequest {
  readonly dir?: string
  readonly path: string
}

export interface DeleteLorebookAssetResponse {
  readonly ok: true
  readonly dir: string
  readonly relativePath: string
}

export interface ValidateRegexAssetRequest {
  readonly dir?: string
  readonly kind: "regex"
  readonly findRegex: string
  readonly replaceString: string
  readonly sampleText: string
  readonly trimStrings?: readonly string[]
}

export interface ValidateEjsAssetRequest {
  readonly dir?: string
  readonly kind: "ejs"
  readonly template: string
  readonly variables?: Record<string, unknown>
}

export type ValidateAssetRequest = ValidateRegexAssetRequest | ValidateEjsAssetRequest

export interface ValidateRegexAssetResponse {
  readonly ok: boolean
  readonly kind: "regex"
  readonly matched: boolean
  readonly output: string
  readonly error?: string
}

export interface ValidateEjsAssetResponse {
  readonly ok: boolean
  readonly kind: "ejs"
  readonly rendered: string
  readonly warnings: readonly string[]
  readonly error?: string
  readonly timedOut?: boolean
  readonly memoryExceeded?: boolean
  readonly durationMs: number
}

export type ValidateAssetResponse = ValidateRegexAssetResponse | ValidateEjsAssetResponse

// ---------------------------------------------------------------------------
// 13. GET /api/experimental/opentrope/events (SSE)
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
  readonly body?: unknown

  constructor(endpoint: string, status: number, message: string, code?: string, body?: unknown) {
    super(message)
    this.name = "OpenTropeApiError"
    this.endpoint = endpoint
    this.status = status
    this.code = code
    this.body = body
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
  readonly getManuscriptFile: (params: { readonly dir?: string; readonly path: string }) => Promise<GetManuscriptFileResponse>
  readonly saveManuscriptFile: (req: SaveManuscriptFileRequest) => Promise<SaveManuscriptFileResponse>
  readonly restoreManuscriptHistory: (req: RestoreManuscriptHistoryRequest) => Promise<RestoreManuscriptHistoryResponse>
  readonly checkManuscript: (req: ManuscriptCheckRequest) => Promise<ManuscriptCheckResponse>
  readonly listAssets: (params?: { readonly dir?: string }) => Promise<WorkspaceAssetsResponse>
  readonly getCardAsset: (params: { readonly dir?: string; readonly path: string }) => Promise<GetCardAssetResponse>
  readonly saveCardAsset: (req: SaveCardAssetRequest) => Promise<SaveCardAssetResponse>
  readonly deleteCardAsset: (req: DeleteCardAssetRequest) => Promise<DeleteCardAssetResponse>
  readonly getLorebookAsset: (params: { readonly dir?: string; readonly path: string }) => Promise<GetLorebookAssetResponse>
  readonly saveLorebookAsset: (req: SaveLorebookAssetRequest) => Promise<SaveLorebookAssetResponse>
  readonly deleteLorebookAsset: (req: DeleteLorebookAssetRequest) => Promise<DeleteLorebookAssetResponse>
  readonly validateAsset: (req: ValidateAssetRequest) => Promise<ValidateAssetResponse>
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
        parsed,
      )
    }
    return parsed as T
  }

  const saveManuscriptFileRequest = async (req: SaveManuscriptFileRequest): Promise<SaveManuscriptFileResponse> => {
    const body = withDir(req)
    const response = await fetchFn(buildUrl(OPENTROPE_ENDPOINTS.manuscriptFile), {
      method: "PUT",
      headers: buildHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
    })
    const text = await response.text()
    let parsed: unknown
    try {
      parsed = text ? JSON.parse(text) : undefined
    } catch {
      parsed = undefined
    }
    if (
      response.status === 409 &&
      parsed &&
      typeof parsed === "object" &&
      (parsed as { conflict?: unknown }).conflict === true
    ) {
      return parsed as SaveManuscriptFileConflictResponse
    }
    if (!response.ok) {
      const errBody = parsed as Partial<OpenTropeErrorBody> | undefined
      throw new OpenTropeApiError(
        OPENTROPE_ENDPOINTS.manuscriptFile,
        response.status,
        errBody?.error ?? (text || `OpenTrope API error (${response.status})`),
        errBody?.code,
        parsed,
      )
    }
    return parsed as SaveManuscriptFileSuccessResponse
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
    getManuscriptFile: (params) =>
      requestJson("GET", OPENTROPE_ENDPOINTS.manuscriptFile, {
        query: { dir: params.dir ?? options.defaultDir, path: params.path },
      }),
    saveManuscriptFile: (req) => saveManuscriptFileRequest(req),
    restoreManuscriptHistory: (req) =>
      requestJson("POST", OPENTROPE_ENDPOINTS.manuscriptHistoryRestore, { body: withDir(req) }),
    checkManuscript: (req) =>
      requestJson("POST", OPENTROPE_ENDPOINTS.manuscriptCheck, { body: withDir(req) }),
    listAssets: (params) =>
      requestJson("GET", OPENTROPE_ENDPOINTS.assets, {
        query: { dir: params?.dir ?? options.defaultDir },
      }),
    getCardAsset: (params) =>
      requestJson("GET", OPENTROPE_ENDPOINTS.assetCard, {
        query: { dir: params.dir ?? options.defaultDir, path: params.path },
      }),
    saveCardAsset: (req) =>
      requestJson("PUT", OPENTROPE_ENDPOINTS.assetCard, { body: withDir(req) }),
    deleteCardAsset: (req) =>
      requestJson("DELETE", OPENTROPE_ENDPOINTS.assetCard, {
        query: {
          dir: req.dir ?? options.defaultDir,
          path: req.path,
          ...(req.deleteAvatar ? { deleteAvatar: "true" } : {}),
        },
        body: withDir(req),
      }),
    getLorebookAsset: (params) =>
      requestJson("GET", OPENTROPE_ENDPOINTS.assetLorebook, {
        query: { dir: params.dir ?? options.defaultDir, path: params.path },
      }),
    saveLorebookAsset: (req) =>
      requestJson("PUT", OPENTROPE_ENDPOINTS.assetLorebook, { body: withDir(req) }),
    deleteLorebookAsset: (req) =>
      requestJson("DELETE", OPENTROPE_ENDPOINTS.assetLorebook, {
        query: { dir: req.dir ?? options.defaultDir, path: req.path },
        body: withDir(req),
      }),
    validateAsset: (req) =>
      requestJson("POST", OPENTROPE_ENDPOINTS.assetValidate, { body: withDir(req) }),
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
