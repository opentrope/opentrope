export * as OpenTropeService from "./service.js"

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { parse, type ParseError } from "jsonc-parser"
import {
  ConcurrentPresetRouter,
  DualModeOverlayFilter,
  SillyTavernChatImporter,
  StreamToDiskPipeline,
  ScopedPromptAssembler,
  TavernModeController,
  createStoryStateBridge,
  createTavernCompatBridge,
  filterStyleGuideSections,
  importManuscript,
  packWorkspace,
  padChapterNumber,
  parseChapterHeadingLine,
  parseStyleGuideMarkdown,
  resolveDefaultPackOutPath,
  sanitizeFileSegment,
  unpackWorkspace,
  type ChatMessage,
  type ConflictDecision,
  type LlmStreamAdapter,
  type ManuscriptLlmExtractor,
  type PresetOverlayConfig,
  type TavernPresetDocument,
} from "@opentrope/story-core"
import { Global } from "@opencode/util/global"
import {
  MAIN_BRANCH_ID,
  StoryStateStore,
  SummaryEngine,
  applyJsonPatch,
  createDefaultNovelSchema,
  diffVariableTrees,
  extractInitVarFromEntries,
  getVariableByPath,
  jsonPatchOperationSchema,
  settleTurn,
  type BranchRecord,
  type JsonObject,
  type JsonPatchOperation,
  type MergeStrategy,
  type TimelineNode,
} from "@opentrope/story-state"
import {
  computeEntryFingerprint,
  createMinimalPng,
  decodeCardFromJson,
  decodeCardFromPng,
  deduplicateMultiCardLorebooks,
  detectAlternateGreetings,
  detectSwitchGroups,
  encodeCardToJson,
  encodeCardToPng,
  extractSamplingParams,
  normalizeToV3,
  parsePreset,
  projectCardToWorkspace,
  renderEjsTemplate,
  writeProjectedWorkspace,
  type CharacterBook,
  type CharacterBookEntry,
  type CharacterCardV3,
  type LorebookSwitchGroup,
} from "@opentrope/tavern-compat"
import type {
  BranchDagNodeDto,
  BranchesStateResponse,
  ChapterSnapshotDto,
  DistillFloorsRequest,
  DistillFloorsResponse,
  ExportCardRequest,
  ExportCardResponse,
  FloorMessageDto,
  ForkBranchRequest,
  ForkBranchResponse,
  GreetingOptionDto,
  ImportCardFileInput,
  ImportCardRequest,
  ImportCardResponse,
  ImportChatRequest,
  ImportChatResponse,
  ImportManuscriptRequest,
  ImportManuscriptResponse,
  ImportPresetRequest,
  ImportPresetResponse,
  ImportedCardSummary,
  InitWorkspaceRequest,
  InitWorkspaceResponse,
  JsonPatchOperationDto,
  MergeBranchRequest,
  MergeBranchResponse,
  MergeBranchStrategyInput,
  ModeSwitchOverlayDto,
  OpenTropeBookFormat,
  OpenTropeSseEvent,
  OpenTropeSseEventType,
  OverlayProfileMode,
  PackWorkspaceRequest,
  PackWorkspaceResponse,
  PatchVariablesRequest,
  PatchVariablesResponse,
  PolishFloorsRequest,
  PolishFloorsResponse,
  PresetDefinitionDto,
  PresetFileEntryDto,
  PresetOverlayBundleDto,
  PresetPromptBlockDto,
  PresetRegexScriptDto,
  RollbackBranchRequest,
  RollbackBranchResponse,
  SetStoryModeRequest,
  SetStoryModeResponse,
  SettlementModeDto,
  StoryAssetBadgeDto,
  StoryBranchDto,
  StoryOutlineResponse,
  StoryStateSnapshotResponse,
  StorySummaryItemDto,
  StoryTreeCategoryDto,
  StoryTreeEntryDto,
  StyleGuideSectionDto,
  SwipeFloorRequest,
  SwipeFloorResponse,
  SwitchBranchRequest,
  SwitchBranchResponse,
  SwitchesStateResponse,
  UnpackWorkspaceRequest,
  UnpackWorkspaceResponse,
  UpdateSwitchOverlayRequest,
  VariableDiffEntryDto,
  WorldbookSwitchGroupDto,
} from "./contract.js"
import { getProviderTemplate, inferProtocolFromPackage } from "./gateway.js"
import { createOpenCodeLlmAdapter, formatModelKey, normalizeSlotModelRef, type OpenCodeProviderEndpoint } from "./llm-adapter.js"
import { resolveModelSlot, type ModelSlotName, type PresetBindingLike, type PrimaryMode } from "./slots.js"

// ---------------------------------------------------------------------------
// Live In-Process SSE Event Hub
// ---------------------------------------------------------------------------

export type OpenTropeEventListener = (event: OpenTropeSseEvent) => void

export class OpenTropeEventHub {
  private seq = 0
  private readonly listeners = new Map<OpenTropeEventListener, string | undefined>()

  emit(input: {
    readonly type: OpenTropeSseEventType
    readonly dir: string
    readonly branchId?: string
    readonly snapshotId?: string
    readonly reason?: string
    readonly payload?: Record<string, unknown>
  }): OpenTropeSseEvent {
    const normalizedDir = path.resolve(input.dir)
    const event: OpenTropeSseEvent = {
      type: input.type,
      dir: normalizedDir,
      seq: ++this.seq,
      timestamp: new Date().toISOString(),
      ...(input.branchId !== undefined ? { branchId: input.branchId } : {}),
      ...(input.snapshotId !== undefined ? { snapshotId: input.snapshotId } : {}),
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
      ...(input.payload !== undefined ? { payload: input.payload } : {}),
    }
    for (const [listener, filterDir] of this.listeners.entries()) {
      if (filterDir && filterDir !== normalizedDir) continue
      try {
        listener(event)
      } catch {
        // Isolate individual subscriber failures
      }
    }
    return event
  }

  subscribe(listener: OpenTropeEventListener, filterDir?: string): () => void {
    const normalized = filterDir ? path.resolve(filterDir) : undefined
    this.listeners.set(listener, normalized)
    return () => {
      this.listeners.delete(listener)
    }
  }

  get subscriberCount(): number {
    return this.listeners.size
  }
}

export const openTropeEventHub = new OpenTropeEventHub()

export function emitOpenTropeEvent(input: Parameters<OpenTropeEventHub["emit"]>[0]): OpenTropeSseEvent {
  return openTropeEventHub.emit(input)
}

// ---------------------------------------------------------------------------
// Optional Runtime LLM Hook Injection (wired by OpenTropeStoryPlugin / tests)
// ---------------------------------------------------------------------------

export interface OpenTropeServiceLlmHooks {
  readonly llmStream?: LlmStreamAdapter
  readonly distillWithLlm?: (prompt: string) => Promise<string>
  readonly polishWithLlm?: (prompt: string) => Promise<string>
  readonly recastWithLlm?: (prompt: string) => Promise<string>
  readonly chapterExtractWithLlm?: (prompt: string, systemPrompt?: string) => Promise<string>
  readonly logisticsComplete?: (prompt: string) => Promise<string>
  readonly resolveSlotModel?: (slot: ModelSlotName) => string | undefined
}

let registeredLlmHooks: OpenTropeServiceLlmHooks = {}

export function setOpenTropeServiceLlmHooks(hooks: OpenTropeServiceLlmHooks): void {
  registeredLlmHooks = { ...hooks }
}

export function getOpenTropeServiceLlmHooks(): OpenTropeServiceLlmHooks {
  return registeredLlmHooks
}

function hasConfiguredSlot(slot: ModelSlotName): boolean {
  if (!registeredLlmHooks.resolveSlotModel) return true
  return Boolean(registeredLlmHooks.resolveSlotModel(slot))
}

// ---------------------------------------------------------------------------
// Background Track B Settlement Coordinator (graceful, non-blocking, awaitable in tests)
// ---------------------------------------------------------------------------

const pendingSettlements = new Set<Promise<void>>()

export function waitForPendingSettlements(): Promise<void> {
  if (pendingSettlements.size === 0) return Promise.resolve()
  return Promise.all([...pendingSettlements]).then(() => undefined)
}

export function scheduleBackgroundLogisticsSettlement(input: {
  readonly dir: string
  readonly mode: "write" | "tavern"
  readonly branchId: string
  readonly snapshotId: string
  readonly rawText: string
  readonly cleanedText: string
  readonly chapterNumber?: number
  readonly volumeNumber?: number
  readonly sceneTitle?: string
}): boolean {
  const logisticsComplete = registeredLlmHooks.logisticsComplete
  if (!logisticsComplete || !hasConfiguredSlot("logistics")) return false

  const dbPath = path.join(input.dir, "追踪", "state.db")
  if (!fs.existsSync(dbPath)) return false

  const job = (async () => {
    const store = new StoryStateStore({ projectRoot: input.dir, autoSyncFiles: true })
    try {
      const targetNode = store.getSnapshot(input.snapshotId)
      if (!targetNode) return
      const res = await settleTurn(
        {
          mode: input.mode,
          branchId: input.branchId,
          rawText: input.rawText,
          cleanedText: input.cleanedText,
          currentVariables: targetNode.variables,
          chapterNumber: input.chapterNumber,
          volumeNumber: input.volumeNumber,
          sceneTitle: input.sceneTitle,
          forceLogistics: true,
          commitToStore: false,
          logisticsExecutor: async (prompt) => logisticsComplete(`${prompt.systemPrompt}\n\n${prompt.userPrompt}`),
        },
        { store },
      )

      let updated = false
      if (res.appliedPatches.length > 0) {
        const refreshed = store.getSnapshot(input.snapshotId)
        if (refreshed) {
          const activeSwipe = refreshed.swipes[refreshed.activeSwipeIndex] ?? refreshed.swipes[0]
          store.editNodeContent(refreshed.id, activeSwipe?.content ?? input.cleanedText, {
            variables: res.variables,
            rawOutput: input.rawText,
            metadata: {
              ...refreshed.metadata,
              settlementTrack: "logistics",
            },
          })
          updated = true
        }
      }

      let summaryUpdated = false
      const summary = res.logisticsPayload?.summary
      if (summary && summary.text.trim().length > 0) {
        const summaryEngine = new SummaryEngine(store)
        const latestNode = store.getSnapshot(input.snapshotId) ?? targetNode
        if (input.mode === "write") {
          summaryEngine.recordChapterSummary({
            branchId: input.branchId,
            volumeNumber: input.volumeNumber ?? latestNode.volumeNumber ?? 1,
            chapterNumber: input.chapterNumber ?? latestNode.chapterNumber ?? latestNode.sequence,
            title: summary.title ?? input.sceneTitle ?? latestNode.title ?? `第${latestNode.sequence}章`,
            content: summary.text,
            keyFacts: summary.keyFacts,
            sourceSnapshotIds: [latestNode.id],
          })
        } else {
          summaryEngine.recordFloorMicroSummary({
            branchId: input.branchId,
            fromFloor: latestNode.sequence,
            toFloor: latestNode.sequence,
            title: summary.title ?? input.sceneTitle ?? `楼层 #${latestNode.sequence}`,
            content: summary.text,
            keyFacts: summary.keyFacts,
            sourceSnapshotIds: [latestNode.id],
            volumeNumber: input.volumeNumber ?? latestNode.volumeNumber,
            chapterNumber: input.chapterNumber ?? latestNode.chapterNumber,
          })
        }
        summaryUpdated = true
      }

      if (updated || summaryUpdated) {
        store.syncDerivedViews()
        openTropeEventHub.emit({
          type: "opentrope.state.updated",
          dir: input.dir,
          branchId: input.branchId,
          snapshotId: input.snapshotId,
          reason: "logistics-settlement",
          payload: {
            appliedPatches: res.appliedPatches.length,
            summaryUpdated,
          },
        })
      }
    } catch {
      // Background settlement is best-effort and must never crash the main turn
    } finally {
      store.close()
    }
  })()

  pendingSettlements.add(job)
  void job.finally(() => {
    pendingSettlements.delete(job)
  })
  return true
}

// ---------------------------------------------------------------------------
// Workspace Sidecar Persistence (.opentrope/session-state.json & overlays.json)
// ---------------------------------------------------------------------------

interface WorkspaceSessionSidecar {
  mode: PrimaryMode
  activeBranchId: string
  updatedAt: string
}

interface WorkspaceOverlaySidecar {
  version: 2
  activeOverlayMode: OverlayProfileMode
  selectedGreetingIndex: number
  overlaysByPreset: Record<string, PresetOverlayBundleDto>
  worldbookOverrides: Record<string, boolean>
  styleSectionOverrides: Record<string, boolean>
  updatedAt: string
}

function resolveGlobalConfigDir(): string {
  return Global.Env.config() ?? Global.Path.config
}

function normalizeOverlayMode(value: unknown, fallback: OverlayProfileMode = "write"): OverlayProfileMode {
  if (value === "plan" || value === "write" || value === "tavern" || value === "build") return value
  return fallback
}

function cloneModeOverlay(
  mode: OverlayProfileMode,
  source?: Partial<ModeSwitchOverlayDto>,
  legacyWorldbook?: Record<string, boolean>,
): ModeSwitchOverlayDto {
  const wb = source?.worldbookOverrides
    ? { ...source.worldbookOverrides }
    : legacyWorldbook
      ? { ...legacyWorldbook }
      : undefined
  return {
    mode,
    promptOverrides: source?.promptOverrides ? { ...source.promptOverrides } : {},
    regexOverrides: source?.regexOverrides ? { ...source.regexOverrides } : {},
    ...(wb && Object.keys(wb).length > 0 ? { worldbookOverrides: wb } : {}),
    ...(source?.styleSectionOverrides && Object.keys(source.styleSectionOverrides).length > 0
      ? { styleSectionOverrides: { ...source.styleSectionOverrides } }
      : {}),
    ...(typeof source?.updatedAt === "number" ? { updatedAt: source.updatedAt } : {}),
  }
}

function normalizePresetBundle(
  presetId: string,
  rawBundle: Partial<PresetOverlayBundleDto> | undefined,
  legacyWorldbook?: Record<string, boolean>,
): PresetOverlayBundleDto {
  const write = cloneModeOverlay("write", rawBundle?.write, legacyWorldbook)
  const tavern = cloneModeOverlay("tavern", rawBundle?.tavern, legacyWorldbook)
  const plan = cloneModeOverlay("plan", rawBundle?.plan ?? write, legacyWorldbook)
  const build = cloneModeOverlay("build", rawBundle?.build ?? write, legacyWorldbook)
  return {
    presetId: typeof rawBundle?.presetId === "string" && rawBundle.presetId ? rawBundle.presetId : presetId,
    presetName:
      typeof rawBundle?.presetName === "string" && rawBundle.presetName ? rawBundle.presetName : presetId,
    plan,
    write,
    tavern,
    build,
  }
}

function resolveWorkspaceDir(dir?: string): string {
  return path.resolve(dir && dir.trim().length > 0 ? dir : process.cwd())
}

function safeReadJsonFile<T>(filePath: string): T | undefined {
  try {
    if (!fs.existsSync(filePath)) return undefined
    return JSON.parse(fs.readFileSync(filePath, "utf-8")) as T
  } catch {
    return undefined
  }
}

function writeJsonAtomically(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf-8")
  fs.renameSync(tmp, filePath)
}

function sessionSidecarPath(dir: string): string {
  return path.join(dir, ".opentrope", "session-state.json")
}

function overlaySidecarPath(dir: string): string {
  return path.join(dir, ".opentrope", "overlays.json")
}

function globalOverlaySidecarPath(): string {
  return path.join(resolveGlobalConfigDir(), "overlays.json")
}

function readSessionSidecar(dir: string): WorkspaceSessionSidecar {
  const existing = safeReadJsonFile<Partial<WorkspaceSessionSidecar>>(sessionSidecarPath(dir))
  const mode: PrimaryMode =
    existing?.mode === "plan" || existing?.mode === "write" || existing?.mode === "tavern"
      ? existing.mode
      : readDefaultModeFromConfig(dir) ?? "write"
  const activeBranchId =
    typeof existing?.activeBranchId === "string" && existing.activeBranchId.trim()
      ? existing.activeBranchId
      : MAIN_BRANCH_ID
  return {
    mode,
    activeBranchId,
    updatedAt: existing?.updatedAt ?? new Date().toISOString(),
  }
}

function writeSessionSidecar(dir: string, patch: Partial<WorkspaceSessionSidecar>): WorkspaceSessionSidecar {
  const current = readSessionSidecar(dir)
  const next: WorkspaceSessionSidecar = {
    mode: patch.mode ?? current.mode,
    activeBranchId: patch.activeBranchId ?? current.activeBranchId,
    updatedAt: new Date().toISOString(),
  }
  writeJsonAtomically(sessionSidecarPath(dir), next)
  return next
}

function parseOverlaySidecarRaw(
  existing: Record<string, unknown> | undefined,
): WorkspaceOverlaySidecar {
  const legacyWorldbook: Record<string, boolean> =
    existing?.worldbookOverrides && typeof existing.worldbookOverrides === "object"
      ? { ...(existing.worldbookOverrides as Record<string, boolean>) }
      : {}
  const styleSectionOverrides: Record<string, boolean> =
    existing?.styleSectionOverrides && typeof existing.styleSectionOverrides === "object"
      ? { ...(existing.styleSectionOverrides as Record<string, boolean>) }
      : {}

  const rawBundles =
    existing?.overlaysByPreset && typeof existing.overlaysByPreset === "object"
      ? (existing.overlaysByPreset as Record<string, Partial<PresetOverlayBundleDto>>)
      : {}

  const overlaysByPreset: Record<string, PresetOverlayBundleDto> = {}
  const isV1 = existing?.version !== 2
  for (const [presetId, rawBundle] of Object.entries(rawBundles)) {
    if (!rawBundle || typeof rawBundle !== "object") continue
    overlaysByPreset[presetId] = normalizePresetBundle(
      presetId,
      rawBundle,
      isV1 && Object.keys(legacyWorldbook).length > 0 ? legacyWorldbook : undefined,
    )
  }

  return {
    version: 2,
    activeOverlayMode: normalizeOverlayMode(existing?.activeOverlayMode, "write"),
    selectedGreetingIndex:
      typeof existing?.selectedGreetingIndex === "number" && existing.selectedGreetingIndex >= 0
        ? existing.selectedGreetingIndex
        : 0,
    overlaysByPreset,
    worldbookOverrides: legacyWorldbook,
    styleSectionOverrides,
    updatedAt: typeof existing?.updatedAt === "string" ? existing.updatedAt : new Date().toISOString(),
  }
}

function readOverlaySidecar(dir: string): WorkspaceOverlaySidecar {
  return parseOverlaySidecarRaw(safeReadJsonFile<Record<string, unknown>>(overlaySidecarPath(dir)))
}

function writeOverlaySidecar(dir: string, data: WorkspaceOverlaySidecar): WorkspaceOverlaySidecar {
  const next: WorkspaceOverlaySidecar = {
    ...data,
    version: 2,
    updatedAt: new Date().toISOString(),
  }
  writeJsonAtomically(overlaySidecarPath(dir), next)
  return next
}

function readGlobalOverlaySidecar(): WorkspaceOverlaySidecar {
  return parseOverlaySidecarRaw(safeReadJsonFile<Record<string, unknown>>(globalOverlaySidecarPath()))
}

function writeGlobalOverlaySidecar(data: WorkspaceOverlaySidecar): WorkspaceOverlaySidecar {
  const next: WorkspaceOverlaySidecar = {
    ...data,
    version: 2,
    updatedAt: new Date().toISOString(),
  }
  writeJsonAtomically(globalOverlaySidecarPath(), next)
  return next
}

function safeReadJsoncFile(filePath: string): Record<string, unknown> | undefined {
  if (!fs.existsSync(filePath)) return undefined
  const raw = fs.readFileSync(filePath, "utf-8")
  if (!raw.trim()) return undefined
  const errors: ParseError[] = []
  const parsed: unknown = parse(raw, errors, { allowTrailingComma: true })
  if (errors.length === 0 && parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>
  }
  return undefined
}

function readSettlementFromConfigDoc(doc: Record<string, unknown> | undefined): SettlementModeDto | undefined {
  const ot = doc?.opentrope
  if (!ot || typeof ot !== "object" || Array.isArray(ot)) return undefined
  const val = (ot as Record<string, unknown>).settlement
  if (val === "auto" || val === "inline-only" || val === "off") return val
  return undefined
}

export function readEffectiveSettlementMode(dir: string): SettlementModeDto {
  const globalDir = resolveGlobalConfigDir()
  const globalCandidates = [path.join(globalDir, "opentrope.json"), path.join(globalDir, "opentrope.jsonc")]
  const projectCandidates = [
    path.join(dir, "opentrope.json"),
    path.join(dir, "opentrope.jsonc"),
    path.join(dir, ".opentrope", "opentrope.json"),
    path.join(dir, ".opentrope", "opentrope.jsonc"),
  ]
  let effective: SettlementModeDto = "auto"
  for (const candidate of globalCandidates) {
    const val = readSettlementFromConfigDoc(safeReadJsoncFile(candidate))
    if (val) {
      effective = val
      break
    }
  }
  for (const candidate of projectCandidates) {
    const val = readSettlementFromConfigDoc(safeReadJsoncFile(candidate))
    if (val) {
      effective = val
      break
    }
  }
  return effective
}

function readOpenTropeProjectConfig(dir: string): Record<string, unknown> {
  const jsonPath = path.join(dir, "opentrope.json")
  const parsed = safeReadJsonFile<Record<string, unknown>>(jsonPath)
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}
}

function readDefaultModeFromConfig(dir: string): PrimaryMode | undefined {
  const cfg = readOpenTropeProjectConfig(dir)
  const ot = cfg.opentrope as Record<string, unknown> | undefined
  if (ot?.mode === "plan" || ot?.mode === "write" || ot?.mode === "tavern") return ot.mode
  return undefined
}

function withStoryStore<T>(
  dir: string,
  fn: (store: StoryStateStore) => T,
  options?: { readonly initialVariables?: JsonObject; readonly createIfMissing?: boolean },
): T {
  const dbPath = path.join(dir, "追踪", "state.db")
  if (options?.createIfMissing === false && !fs.existsSync(dbPath)) {
    throw new Error(`StoryStateStore database not initialized in ${dir}`)
  }
  const store = new StoryStateStore({
    projectRoot: dir,
    autoSyncFiles: true,
    ...(options?.initialVariables ? { initialVariables: options.initialVariables } : {}),
  })
  try {
    return fn(store)
  } finally {
    store.close()
  }
}

async function withStoryStoreAsync<T>(
  dir: string,
  fn: (store: StoryStateStore) => Promise<T>,
  options?: { readonly initialVariables?: JsonObject },
): Promise<T> {
  const store = new StoryStateStore({
    projectRoot: dir,
    autoSyncFiles: true,
    ...(options?.initialVariables ? { initialVariables: options.initialVariables } : {}),
  })
  try {
    return await fn(store)
  } finally {
    store.close()
  }
}

// ---------------------------------------------------------------------------
// Workspace Asset & Outline Scanning Helpers
// ---------------------------------------------------------------------------

function countProseChars(text: string): number {
  const withoutHeading = text.replace(/^#{1,3}\s+.*$/m, "")
  return withoutHeading.replace(/\s+/g, "").length
}

function parseLeadingNumber(name: string): number | undefined {
  const m = name.match(/(\d+)/)
  return m ? Number.parseInt(m[1], 10) : undefined
}

function badgeForFile(name: string): StoryAssetBadgeDto {
  const lower = name.toLowerCase()
  if (lower.endsWith(".card.json")) return "card"
  if (lower.endsWith(".lorebook.json")) return "lorebook"
  if (lower.endsWith(".preset.json")) return "preset"
  if (lower.endsWith(".json")) return "json"
  return "markdown"
}

function titleFromFilename(name: string): string {
  return name
    .replace(/\.card\.json$/i, "")
    .replace(/\.lorebook\.json$/i, "")
    .replace(/\.preset\.json$/i, "")
    .replace(/\.(md|json|txt)$/i, "")
}

export function scanStoryWorkspaceOutline(rootDir: string): StoryOutlineResponse {
  const dir = resolveWorkspaceDir(rootDir)
  const summary = {
    rootDir: dir,
    isStoryProject: false,
    settingsCount: 0,
    characterCount: 0,
    factionCount: 0,
    worldCount: 0,
    styleCount: 0,
    outlineCount: 0,
    volumeCount: 0,
    chapterOutlineCount: 0,
    chapterCount: 0,
    totalChapterChars: 0,
  }

  const scanFile = (
    absPath: string,
    category: StoryTreeCategoryDto,
    depth: number,
    locked = false,
  ): StoryTreeEntryDto => {
    const name = path.basename(absPath)
    const rel = path.relative(dir, absPath).split(path.sep).join("/")
    let charCount: number | undefined
    let rawCharCount: number | undefined
    if (name.endsWith(".md")) {
      try {
        const text = fs.readFileSync(absPath, "utf-8")
        rawCharCount = text.length
        charCount = countProseChars(text)
      } catch {
        // Ignore unreadable file
      }
    }
    return {
      id: rel,
      name,
      title: titleFromFilename(name),
      relativePath: rel,
      absolutePath: absPath,
      kind: "file",
      category,
      badge: badgeForFile(name),
      depth,
      ...(charCount !== undefined ? { charCount } : {}),
      ...(rawCharCount !== undefined ? { rawCharCount } : {}),
      ...(parseLeadingNumber(name) !== undefined ? { orderKey: parseLeadingNumber(name) } : {}),
      ...(locked ? { locked: true } : {}),
    }
  }

  const readEntriesSafe = (folder: string): fs.Dirent[] => {
    if (!fs.existsSync(folder)) return []
    try {
      return fs
        .readdirSync(folder, { withFileTypes: true })
        .filter((e) => !e.name.startsWith("."))
        .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"))
    } catch {
      return []
    }
  }

  const roots: StoryTreeEntryDto[] = []

  // 1. 设定/
  const settingsDir = path.join(dir, "设定")
  if (fs.existsSync(settingsDir)) {
    summary.isStoryProject = true
    const subCategoryMap: Record<string, StoryTreeCategoryDto> = {
      角色: "settings_character",
      角色卡: "settings_character",
      势力: "settings_faction",
      世界观: "settings_world",
      世界书: "settings_world",
      文风: "settings_style",
      预设: "settings_preset",
    }
    const settingsChildren: StoryTreeEntryDto[] = []
    for (const entry of readEntriesSafe(settingsDir)) {
      const abs = path.join(settingsDir, entry.name)
      const rel = path.relative(dir, abs).split(path.sep).join("/")
      if (entry.isDirectory()) {
        const cat = subCategoryMap[entry.name] ?? "settings_misc"
        const files = readEntriesSafe(abs)
          .filter((f) => f.isFile())
          .map((f) => {
            const item = scanFile(path.join(abs, f.name), cat, 2)
            summary.settingsCount += 1
            if (cat === "settings_character") summary.characterCount += 1
            else if (cat === "settings_faction") summary.factionCount += 1
            else if (cat === "settings_world") summary.worldCount += 1
            else if (cat === "settings_style") summary.styleCount += 1
            return item
          })
        settingsChildren.push({
          id: rel,
          name: entry.name,
          title: entry.name,
          relativePath: rel,
          absolutePath: abs,
          kind: "directory",
          category: cat,
          badge: "dir",
          depth: 1,
          children: files,
        })
      } else if (entry.isFile()) {
        const cat: StoryTreeCategoryDto = entry.name.includes("文风") ? "settings_style" : "settings_misc"
        settingsChildren.push(scanFile(abs, cat, 1))
        summary.settingsCount += 1
        if (cat === "settings_style") summary.styleCount += 1
      }
    }
    roots.push({
      id: "设定",
      name: "设定",
      title: "设定",
      relativePath: "设定",
      absolutePath: settingsDir,
      kind: "directory",
      category: "settings_root",
      badge: "dir",
      depth: 0,
      children: settingsChildren,
    })
  }

  // 2. 大纲/
  const outlineDir = path.join(dir, "大纲")
  if (fs.existsSync(outlineDir)) {
    summary.isStoryProject = true
    const outlineChildren: StoryTreeEntryDto[] = []
    for (const entry of readEntriesSafe(outlineDir)) {
      if (!entry.isFile()) continue
      const abs = path.join(outlineDir, entry.name)
      let cat: StoryTreeCategoryDto = "outline_master"
      if (entry.name.startsWith("卷纲")) {
        cat = "outline_volume"
        summary.volumeCount += 1
      } else if (entry.name.startsWith("细纲")) {
        cat = "outline_chapter"
        summary.chapterOutlineCount += 1
      }
      summary.outlineCount += 1
      outlineChildren.push(scanFile(abs, cat, 1))
    }
    outlineChildren.sort((a, b) => (a.orderKey ?? 0) - (b.orderKey ?? 0) || a.name.localeCompare(b.name, "zh-CN"))
    roots.push({
      id: "大纲",
      name: "大纲",
      title: "大纲",
      relativePath: "大纲",
      absolutePath: outlineDir,
      kind: "directory",
      category: "outline_root",
      badge: "dir",
      depth: 0,
      children: outlineChildren,
    })
  }

  // 3. 正文/
  const chaptersDir = path.join(dir, "正文")
  const sidecar = readSessionSidecar(dir)
  if (fs.existsSync(chaptersDir)) {
    summary.isStoryProject = true
    const chapterChildren: StoryTreeEntryDto[] = []
    for (const entry of readEntriesSafe(chaptersDir)) {
      if (!entry.isFile()) continue
      const abs = path.join(chaptersDir, entry.name)
      const item = scanFile(abs, "chapter", 1, sidecar.mode === "plan" || sidecar.mode === "tavern")
      summary.chapterCount += 1
      summary.totalChapterChars += item.charCount ?? 0
      chapterChildren.push(item)
    }
    chapterChildren.sort((a, b) => (a.orderKey ?? 0) - (b.orderKey ?? 0) || a.name.localeCompare(b.name, "zh-CN"))
    roots.push({
      id: "正文",
      name: "正文",
      title: "正文",
      relativePath: "正文",
      absolutePath: chaptersDir,
      kind: "directory",
      category: "chapters_root",
      badge: "dir",
      depth: 0,
      locked: sidecar.mode === "plan" || sidecar.mode === "tavern",
      children: chapterChildren,
    })
  }

  // Also detect short-story slim 3-file project (`设定.md` / `小节大纲.md` / `正文.md`)
  if (!summary.isStoryProject) {
    const shortFiles: Array<[string, StoryTreeCategoryDto]> = [
      ["设定.md", "settings_misc"],
      ["小节大纲.md", "outline_master"],
      ["正文.md", "chapter"],
    ]
    const found: StoryTreeEntryDto[] = []
    for (const [fname, cat] of shortFiles) {
      const abs = path.join(dir, fname)
      if (!fs.existsSync(abs)) continue
      summary.isStoryProject = true
      const item = scanFile(abs, cat, 0)
      found.push(item)
      if (cat === "settings_misc") summary.settingsCount += 1
      if (cat === "outline_master") summary.outlineCount += 1
      if (cat === "chapter") {
        summary.chapterCount += 1
        summary.totalChapterChars += item.charCount ?? 0
      }
    }
    roots.push(...found)
  }

  return {
    dir,
    roots,
    summary,
    updatedAt: new Date().toISOString(),
  }
}

function mapSwitchGroupsToDto(
  groups: readonly LorebookSwitchGroup[],
  worldbookOverrides: Readonly<Record<string, boolean>> = {},
): WorldbookSwitchGroupDto[] {
  return groups.map((g) => {
    const category: WorldbookSwitchGroupDto["category"] =
      g.category === "style"
        ? "style"
        : g.category === "rule"
          ? "rule"
          : g.category === "event"
            ? "event"
            : g.category === "system"
              ? "system"
              : "route"
    return {
      id: g.groupKey,
      name: g.label,
      kind: g.mutuallyExclusive ? "exclusive" : "multi",
      category,
      options: g.options.map((opt) => {
        const key = String(opt.entryId)
        const enabled = Object.hasOwn(worldbookOverrides, key) ? worldbookOverrides[key] : opt.enabled
        return {
          uid: opt.entryId,
          label: opt.comment || `Entry ${key}`,
          comment: opt.comment,
          enabled,
        }
      }),
    }
  })
}

function listAvailablePresets(dir: string): PresetFileEntryDto[] {
  const results: PresetFileEntryDto[] = []
  const seenIds = new Set<string>()
  const scanDir = (presetDir: string, scope: "project" | "global") => {
    if (!fs.existsSync(presetDir)) return
    const files = fs
      .readdirSync(presetDir)
      .filter((f) => f.toLowerCase().endsWith(".preset.json") || f.toLowerCase().endsWith(".json"))
      .sort()
    const prioritized = [
      ...files.filter((f) => f.toLowerCase().endsWith(".preset.json")),
      ...files.filter((f) => !f.toLowerCase().endsWith(".preset.json")),
    ]
    for (const file of prioritized) {
      const id = file.replace(/\.preset\.json$/i, "").replace(/\.json$/i, "")
      if (seenIds.has(`${scope}:${id}`)) continue
      seenIds.add(`${scope}:${id}`)
      const presetPath = path.join(presetDir, file)
      const raw = safeReadJsonFile<Record<string, unknown>>(presetPath)
      const name = typeof raw?.name === "string" && raw.name.trim() ? raw.name.trim() : id
      results.push({ id, name, path: presetPath, scope })
    }
  }
  scanDir(path.join(dir, "设定", "预设"), "project")
  scanDir(path.join(resolveGlobalConfigDir(), "presets"), "global")
  return results
}

function loadWorkspaceStyleGuide(dir: string): { readonly path: string; readonly markdown: string } | undefined {
  const candidates = [path.join(dir, "设定", "文风.md"), path.join(dir, "设定", "预设", "文风.md")]
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue
    try {
      const markdown = fs.readFileSync(candidate, "utf-8")
      if (markdown.trim()) return { path: candidate, markdown }
    } catch {
      // Ignore unreadable style guide
    }
  }
  return undefined
}

function loadWorkspacePreset(
  dir: string,
  requestedPresetId?: string,
): {
  readonly presetId: string
  readonly presetName: string
  readonly presetPath: string
  readonly rawDoc: TavernPresetDocument
  readonly dto: PresetDefinitionDto
} | undefined {
  const available = listAvailablePresets(dir)
  const chosenEntry = requestedPresetId
    ? available.find((item) => item.id === requestedPresetId) ?? available.find((item) => item.scope === "project") ?? available[0]
    : available.find((item) => item.scope === "project") ?? available[0]
  if (!chosenEntry) return undefined

  const presetPath = chosenEntry.path
  const raw = safeReadJsonFile<Record<string, unknown>>(presetPath)
  if (!raw) return undefined
  const parsed = parsePreset(raw)
  const presetId = chosenEntry.id
  const presetName = typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : chosenEntry.name

  const prompts: PresetPromptBlockDto[] = (parsed.prompts ?? []).map((p) => ({
    identifier: p.identifier,
    name: p.name || p.identifier,
    role: p.role === "user" || p.role === "assistant" || p.role === "system" ? p.role : "system",
    content: p.content ?? "",
    enabled: p.enabled !== false,
    marker: p.marker === true,
    injectionPosition: typeof p.injection_position === "number" ? p.injection_position : undefined,
    injectionDepth: typeof p.injection_depth === "number" ? p.injection_depth : undefined,
    systemPrompt: p.system_prompt === true,
  }))

  const regexScripts: PresetRegexScriptDto[] = (parsed.extensions?.regex_scripts ?? []).map((r, idx) => ({
    id: r.id || `regex_${idx}`,
    scriptName: r.scriptName || r.id || `regex_${idx}`,
    findRegex: r.findRegex ?? "",
    replaceString: r.replaceString ?? "",
    disabled: r.disabled === true,
    placement: Array.isArray(r.placement) ? [...r.placement] : undefined,
    markdownOnly: r.markdownOnly,
    promptOnly: r.promptOnly,
  }))

  return {
    presetId,
    presetName,
    presetPath,
    rawDoc: parsed as unknown as TavernPresetDocument,
    dto: {
      id: presetId,
      name: presetName,
      prompts,
      regexScripts,
    },
  }
}

function loadWorkspaceLorebookEntries(dir: string): CharacterBookEntry[] {
  const worldDirs = [path.join(dir, "设定", "世界观"), path.join(dir, "设定", "世界书")]
  const entries: CharacterBookEntry[] = []
  for (const worldDir of worldDirs) {
    if (!fs.existsSync(worldDir)) continue
    const files = fs
      .readdirSync(worldDir)
      .filter((f) => f.toLowerCase().endsWith(".lorebook.json"))
      .sort()
    for (const file of files) {
      const raw = safeReadJsonFile<CharacterBook>(path.join(worldDir, file))
      if (raw && Array.isArray(raw.entries)) {
        entries.push(...raw.entries)
      }
    }
  }
  return entries
}

function loadWorkspaceGreetings(dir: string): GreetingOptionDto[] {
  const dirsToScan = [path.join(dir, "设定", "世界观"), path.join(dir, "设定", "角色"), path.join(dir, "设定", "角色卡")]
  for (const folder of dirsToScan) {
    if (!fs.existsSync(folder)) continue
    const files = fs
      .readdirSync(folder)
      .filter((f) => f.toLowerCase().endsWith(".card.json"))
      .sort()
    for (const file of files) {
      const raw = safeReadJsonFile<Record<string, unknown>>(path.join(folder, file))
      if (!raw) continue
      try {
        const card = decodeCardFromJson(raw)
        const greetings = detectAlternateGreetings(card)
        if (greetings.length > 0) {
          return greetings.map((g) => ({
            index: g.index,
            label: g.label,
            rawText: g.content,
            isPrimary: g.isPrimary,
          }))
        }
      } catch {
        // Continue searching
      }
    }
  }
  return []
}

function loadWorkspaceCards(dir: string): {
  readonly characterCard: CharacterCardV3 | null
  readonly protagonistCard: CharacterCardV3 | null
} {
  let protagonistCard: CharacterCardV3 | null = null
  const protagonistPath = path.join(dir, "设定", "主角.card.json")
  const rawProt = safeReadJsonFile<Record<string, unknown>>(protagonistPath)
  if (rawProt) {
    try {
      protagonistCard = decodeCardFromJson(rawProt)
    } catch {
      protagonistCard = null
    }
  }

  const candidateDirs = [path.join(dir, "设定", "世界观"), path.join(dir, "设定", "角色"), path.join(dir, "设定", "角色卡")]
  for (const folder of candidateDirs) {
    if (!fs.existsSync(folder)) continue
    const files = fs
      .readdirSync(folder)
      .filter((f) => f.toLowerCase().endsWith(".card.json"))
      .sort()
    for (const file of files) {
      const raw = safeReadJsonFile<Record<string, unknown>>(path.join(folder, file))
      if (!raw) continue
      try {
        return { characterCard: decodeCardFromJson(raw), protagonistCard }
      } catch {
        // Ignore invalid card
      }
    }
  }
  return { characterCard: null, protagonistCard }
}

const MAX_VARIABLE_DIFFS_PER_NODE = 50

interface NodeVariableDiffSummary {
  readonly variableDiffs: readonly VariableDiffEntryDto[]
  readonly totalVariableDiffCount: number
  readonly variableDiffsTruncated?: true
}

function computeNodeVariableDiffs(parent: TimelineNode | null, node: TimelineNode): NodeVariableDiffSummary {
  if (!parent || parent.variablesHash === node.variablesHash) {
    return { variableDiffs: [], totalVariableDiffCount: 0 }
  }
  const ops = diffVariableTrees(parent.variables, node.variables)
  const variableDiffs = ops.slice(0, MAX_VARIABLE_DIFFS_PER_NODE).flatMap<VariableDiffEntryDto>((op) => {
    if (op.op === "add") {
      return [{ path: op.path, op: "add" as const, after: op.value }]
    }
    if (op.op === "remove") {
      return [
        {
          path: op.path,
          op: "remove" as const,
          before: getVariableByPath(parent.variables, op.path, { strict: true }),
        },
      ]
    }
    if (op.op === "replace") {
      return [
        {
          path: op.path,
          op: "replace" as const,
          before: getVariableByPath(parent.variables, op.path, { strict: true }),
          after: op.value,
        },
      ]
    }
    return []
  })
  return {
    variableDiffs,
    totalVariableDiffCount: ops.length,
    ...(ops.length > MAX_VARIABLE_DIFFS_PER_NODE ? { variableDiffsTruncated: true as const } : {}),
  }
}

function resolveNodeRoleAndSpeaker(node: TimelineNode): {
  readonly role: FloorMessageDto["role"]
  readonly speaker: string
} {
  const speaker =
    typeof node.metadata?.speaker === "string" && node.metadata.speaker.trim()
      ? node.metadata.speaker
      : node.title ?? (node.role === "user" ? "主角" : node.role === "system" ? "系统" : "旁白")
  const role: FloorMessageDto["role"] =
    node.role === "user" || node.role === "assistant" || node.role === "system" || node.role === "narrator"
      ? node.role
      : node.kind === "chapter"
        ? "narrator"
        : "assistant"
  return { role, speaker }
}

function mapNodeToFloorDto(
  node: TimelineNode,
  diffSummary?: NodeVariableDiffSummary,
): FloorMessageDto {
  const resolved = resolveNodeRoleAndSpeaker(node)
  return {
    nodeId: node.id,
    snapshotId: node.id,
    parentNodeId: node.parentId,
    branchId: node.branchId,
    floorIndex: node.sequence,
    role: resolved.role,
    speaker: resolved.speaker,
    swipes: node.swipes.map((s) => s.content),
    activeSwipeIndex: node.activeSwipeIndex,
    timestamp: Date.parse(node.createdAt) || undefined,
    variablePatchCount: node.patchFromParent.length,
    ...(typeof node.metadata?.summaryNote === "string" ? { summaryNote: node.metadata.summaryNote } : {}),
    ...(diffSummary
      ? {
          variableDiffs: diffSummary.variableDiffs,
          totalVariableDiffCount: diffSummary.totalVariableDiffCount,
          ...(diffSummary.variableDiffsTruncated ? { variableDiffsTruncated: true } : {}),
        }
      : {}),
  }
}

function mapNodeToChapterSnapshotDto(
  node: TimelineNode,
  diffSummary: NodeVariableDiffSummary,
): ChapterSnapshotDto {
  const activeSwipe = node.swipes[node.activeSwipeIndex] ?? node.swipes[0]
  return {
    snapshotId: node.id,
    chapterNumber: node.chapterNumber ?? node.sequence,
    title: node.title ?? `第${node.chapterNumber ?? node.sequence}章`,
    branchId: node.branchId,
    charCount: activeSwipe ? countProseChars(activeSwipe.content) : 0,
    timestamp: Date.parse(node.createdAt) || undefined,
    variableCount: Object.keys(node.variables).length,
    parentSnapshotId: node.parentId,
    variableDiffs: diffSummary.variableDiffs,
    totalVariableDiffCount: diffSummary.totalVariableDiffCount,
    ...(diffSummary.variableDiffsTruncated ? { variableDiffsTruncated: true } : {}),
  }
}

function mapNodeToDagNodeDto(
  node: TimelineNode,
  diffSummary: NodeVariableDiffSummary,
): BranchDagNodeDto {
  const resolved = resolveNodeRoleAndSpeaker(node)
  const activeSwipe = node.swipes[node.activeSwipeIndex] ?? node.swipes[0]
  const chapterNumber =
    typeof node.chapterNumber === "number"
      ? node.chapterNumber
      : node.kind === "chapter"
        ? node.sequence
        : undefined
  return {
    nodeId: node.id,
    snapshotId: node.id,
    parentNodeId: node.parentId,
    parentSnapshotId: node.parentId,
    branchId: node.branchId,
    kind: node.kind,
    floorIndex: node.sequence,
    ...(node.kind !== "init" ? { role: resolved.role, speaker: resolved.speaker } : {}),
    ...(node.title ? { title: node.title } : chapterNumber !== undefined ? { title: `第${chapterNumber}章` } : {}),
    ...(chapterNumber !== undefined ? { chapterNumber } : {}),
    ...(node.kind === "chapter" ? { charCount: activeSwipe ? countProseChars(activeSwipe.content) : 0 } : {}),
    ...(node.swipes.length > 0
      ? {
          swipes: node.swipes.map((s) => s.content),
          activeSwipeIndex: node.activeSwipeIndex,
        }
      : {}),
    ...(Date.parse(node.createdAt) ? { timestamp: Date.parse(node.createdAt) } : {}),
    variableCount: Object.keys(node.variables).length,
    variablePatchCount: node.patchFromParent.length,
    variableDiffs: diffSummary.variableDiffs,
    totalVariableDiffCount: diffSummary.totalVariableDiffCount,
    ...(diffSummary.variableDiffsTruncated ? { variableDiffsTruncated: true } : {}),
    ...(typeof node.metadata?.summaryNote === "string" ? { summaryNote: node.metadata.summaryNote } : {}),
  }
}

function mapBranchToDto(store: StoryStateStore, branch: BranchRecord): StoryBranchDto {
  const timeline = store.getBranchTimeline(branch.id, { includeInheritedAncestors: false })
  const head = store.getBranchHead(branch.id)
  let variableDiffCount = 0
  if (branch.id !== MAIN_BRANCH_ID) {
    try {
      const mainHead = store.getBranchHead(MAIN_BRANCH_ID)
      variableDiffCount = diffVariableTrees(mainHead.variables, head.variables).length
    } catch {
      variableDiffCount = 0
    }
  }
  let forkedFromChapter: number | undefined
  let forkedFromLabel: string | undefined
  if (branch.forkedFromSnapshotId) {
    const origin = store.getSnapshot(branch.forkedFromSnapshotId)
    if (origin) {
      if (typeof origin.chapterNumber === "number") forkedFromChapter = origin.chapterNumber
      forkedFromLabel = origin.title ?? (origin.chapterNumber ? `第${origin.chapterNumber}章` : origin.id)
    }
  }
  return {
    id: branch.id,
    name: branch.name,
    isMain: branch.id === MAIN_BRANCH_ID,
    headSnapshotId: branch.headSnapshotId,
    ...(branch.forkedFromSnapshotId ? { parentSnapshotId: branch.forkedFromSnapshotId } : {}),
    ...(forkedFromChapter !== undefined ? { forkedFromChapter } : {}),
    ...(forkedFromLabel !== undefined ? { forkedFromLabel } : {}),
    floorCount: timeline.filter((n) => n.kind !== "init" && n.kind !== "checkpoint").length,
    variableDiffCount,
    mode: branch.mode,
    status: branch.status,
    updatedAt: Date.parse(branch.updatedAt) || undefined,
  }
}

function normalizeMergeStrategy(strategy?: MergeBranchStrategyInput): MergeStrategy {
  switch (strategy) {
    case "prefer_branch":
    case "overwrite":
      return "prefer-branch"
    case "prefer_main":
      return "prefer-main"
    case "manual":
      return "abort-on-conflict"
    case "three_way":
    case "deep_merge":
    case "patch_only":
    default:
      return "three-way"
  }
}

// ---------------------------------------------------------------------------
// 1. initStoryWorkspace
// ---------------------------------------------------------------------------

export async function initStoryWorkspace(request: InitWorkspaceRequest): Promise<InitWorkspaceResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const title = request.title?.trim() || path.basename(dir) || "未命名书目"
  const genre = request.genre?.trim() || "通用"
  const platform = request.platform?.trim() || "番茄"
  const format: OpenTropeBookFormat = request.mode === "short" ? "short" : "long"
  const primaryMode: PrimaryMode = request.primaryMode ?? "plan"
  const protagonistName = request.protagonistName?.trim() || "主角"

  fs.mkdirSync(dir, { recursive: true })
  fs.mkdirSync(path.join(dir, ".opentrope"), { recursive: true })

  const createdFiles: string[] = []
  const writeIfNeeded = (absPath: string, content: string) => {
    fs.mkdirSync(path.dirname(absPath), { recursive: true })
    if (request.force || !fs.existsSync(absPath)) {
      fs.writeFileSync(absPath, content, "utf-8")
      createdFiles.push(absPath)
    }
  }

  let stateDbPath: string | undefined
  let variablesPath: string | undefined

  if (format === "short") {
    writeIfNeeded(
      path.join(dir, "设定.md"),
      [
        `# 《${title}》短篇设定`,
        "",
        `- 题材：${genre}`,
        `- 平台：${platform}`,
        `- 主角：${protagonistName}`,
        "",
        "## 核心故事核",
        "待补充",
        "",
      ].join("\n"),
    )
    writeIfNeeded(
      path.join(dir, "小节大纲.md"),
      [`# 《${title}》五段小节大纲`, "", "1. 导语抛钩", "2. 压抑铺垫", "3. 付费卡点反转", "4. 高密打脸", "5. 爽快清算", ""].join(
        "\n",
      ),
    )
    writeIfNeeded(path.join(dir, "正文.md"), `# ${title}\n\n`)
  } else {
    for (const sub of [
      "设定/角色",
      "设定/世界观",
      "设定/势力",
      "设定/文风",
      "设定/预设",
      "大纲",
      "正文",
      "对标",
      "追踪/branches",
    ]) {
      fs.mkdirSync(path.join(dir, sub), { recursive: true })
    }

    writeIfNeeded(
      path.join(dir, "设定", "题材定位.md"),
      [
        `# 题材定位：《${title}》`,
        "",
        `- 书名：${title}`,
        `- 篇幅：长篇连载`,
        `- 题材流派：${genre}`,
        `- 目标平台：${platform}`,
        `- 第一主角：${protagonistName}`,
        "",
        "## 核心卖点与读者期待",
        "- 核心梗：待定",
        "- 黄金三章钩子：待定",
        "",
      ].join("\n"),
    )
    writeIfNeeded(path.join(dir, "设定", "全书梗概.md"), `# 全书梗概：《${title}》\n\n待规划。\n`)
    writeIfNeeded(
      path.join(dir, "设定", "文风.md"),
      [
        `# 文风锚点：《${title}》`,
        "",
        `- 题材基调：${genre}`,
        "- 段落节奏：短段快切，适配竖屏阅读，避免大段说明文堆砌。",
        "- 禁词守则：避免 AI 腔套话与元叙事点评。",
        "",
      ].join("\n"),
    )
    writeIfNeeded(path.join(dir, "大纲", "大纲.md"), `# 全书大纲：《${title}》\n\n## 第1卷\n- 核心矛盾：待定\n`)

    const initialVars = createDefaultNovelSchema({
      position: {
        volume: 1,
        chapter: 0,
        story_time: "开篇",
        scene: "初始场景",
      },
      characters: {
        [protagonistName]: {
          identity: "主角",
          location: "初始场景",
          goal: "待定",
          state: "正常",
          resources: [],
          relationships: {},
          knowledge: [],
        },
      },
      writing_style: genre,
    }) as unknown as JsonObject

    withStoryStore(
      dir,
      (store) => {
        store.syncDerivedViews()
        stateDbPath = store.dbPath
        variablesPath = path.join(dir, "追踪", "variables.current.json")
      },
      { initialVariables: initialVars },
    )
    if (stateDbPath) createdFiles.push(stateDbPath)
    if (variablesPath && fs.existsSync(variablesPath)) createdFiles.push(variablesPath)
  }

  const configPath = path.join(dir, "opentrope.json")
  const existingCfg = readOpenTropeProjectConfig(dir)
  const existingOt =
    existingCfg.opentrope && typeof existingCfg.opentrope === "object"
      ? (existingCfg.opentrope as Record<string, unknown>)
      : {}
  const nextConfig = {
    ...existingCfg,
    opentrope: {
      ...existingOt,
      mode: primaryMode,
      stream_to_disk: {
        enabled: true,
        strip_host_tools: true,
        clamp_tool_turn_temperature: 0.7,
        strip_prefill_on_tool_turns: true,
        ...((existingOt.stream_to_disk as Record<string, unknown> | undefined) ?? {}),
      },
      preset_bindings: Array.isArray(existingOt.preset_bindings) ? existingOt.preset_bindings : [],
    },
  }
  writeJsonAtomically(configPath, nextConfig)
  createdFiles.push(configPath)

  writeJsonAtomically(path.join(dir, ".opentrope", "project.json"), {
    title,
    genre,
    platform,
    format,
    protagonistName,
    createdAt: new Date().toISOString(),
  })
  writeSessionSidecar(dir, { mode: primaryMode, activeBranchId: MAIN_BRANCH_ID })

  openTropeEventHub.emit({ type: "opentrope.outline.updated", dir, reason: "init", payload: { title, format } })
  openTropeEventHub.emit({ type: "opentrope.state.updated", dir, branchId: MAIN_BRANCH_ID, reason: "init" })

  return {
    ok: true,
    dir,
    title,
    format,
    genre,
    platform,
    createdFiles,
    configPath,
    ...(stateDbPath ? { stateDbPath } : {}),
    ...(variablesPath ? { variablesPath } : {}),
  }
}

// ---------------------------------------------------------------------------
// 2. importStoryCards
// ---------------------------------------------------------------------------

function loadCardInput(entry: string | ImportCardFileInput): { readonly sourceFile: string; readonly card: CharacterCardV3 } {
  if (typeof entry === "string") {
    const absPath = path.resolve(entry)
    if (!fs.existsSync(absPath)) {
      throw new Error(`Card file not found: ${absPath}`)
    }
    const lower = absPath.toLowerCase()
    if (lower.endsWith(".png")) {
      const bytes = new Uint8Array(fs.readFileSync(absPath))
      return { sourceFile: absPath, card: decodeCardFromPng(bytes).card }
    }
    const rawText = fs.readFileSync(absPath, "utf-8")
    return { sourceFile: absPath, card: decodeCardFromJson(rawText) }
  }

  if (entry.cardJson) {
    return {
      sourceFile: entry.fileName ?? entry.path ?? "inline.card.json",
      card: decodeCardFromJson(entry.cardJson),
    }
  }

  if (entry.contentBase64) {
    const buf = Buffer.from(entry.contentBase64, "base64")
    const isPng =
      buf.length >= 8 &&
      buf[0] === 137 &&
      buf[1] === 80 &&
      buf[2] === 78 &&
      buf[3] === 71
    if (isPng || entry.fileName?.toLowerCase().endsWith(".png")) {
      return {
        sourceFile: entry.fileName ?? "upload.png",
        card: decodeCardFromPng(new Uint8Array(buf)).card,
      }
    }
    return {
      sourceFile: entry.fileName ?? "upload.json",
      card: decodeCardFromJson(buf.toString("utf-8")),
    }
  }

  if (entry.path) {
    return loadCardInput(entry.path)
  }

  throw new Error("ImportCardFileInput must provide `path`, `contentBase64`, or `cardJson`")
}

export async function importStoryCards(request: ImportCardRequest): Promise<ImportCardResponse> {
  if (!request.files || request.files.length === 0) {
    throw new Error("importStoryCards requires at least one file in `files`")
  }
  const dir = resolveWorkspaceDir(request.dir)
  fs.mkdirSync(dir, { recursive: true })

  const loaded = request.files.map(loadCardInput)
  const cards = loaded.map((item) => item.card)
  const shouldDedup = request.dedup ?? cards.length > 1

  let deduplicated = false
  let dedupStats: ImportCardResponse["dedupStats"]
  const cardsToProject: CharacterCardV3[] = cards.map((c) => structuredClone(c))
  const writtenFiles: string[] = []

  if (shouldDedup && cards.length > 1) {
    const dedupRes = deduplicateMultiCardLorebooks(cards)
    deduplicated = true
    dedupStats = {
      totalInputEntries: dedupRes.stats.totalInputEntries,
      commonEntriesCount: dedupRes.stats.commonEntries,
      localEntriesCount: dedupRes.stats.localEntries,
      duplicatesRemoved: dedupRes.stats.deduplicatedCount,
    }

    if (dedupRes.commonLorebook.entries.length > 0) {
      const commonPath = path.join(dir, "设定", "世界观", "公共世界书.lorebook.json")
      writeJsonAtomically(commonPath, dedupRes.commonLorebook)
      writtenFiles.push(commonPath)
    }

    for (let i = 0; i < cardsToProject.length; i += 1) {
      const card = cardsToProject[i]
      const key = card.data.name?.trim() || `card_${i + 1}`
      const localBook = dedupRes.localLorebooks.get(key)
      if (card.data.character_book && localBook) {
        card.data.character_book = localBook
      }
    }
  }

  const summaries: ImportedCardSummary[] = []
  let initVarCandidate: JsonObject | undefined
  let selectedGreetingText: string | undefined
  const selectedRouteIndex = Math.max(0, Math.floor(request.routeIndex ?? 0))

  for (let i = 0; i < cardsToProject.length; i += 1) {
    const card = cardsToProject[i]
    const originalCard = cards[i]
    const plan = projectCardToWorkspace(card, {
      protagonistName: request.protagonistName,
    })
    const filesWritten = await writeProjectedWorkspace(dir, plan)
    writtenFiles.push(...filesWritten)

    const greetings: GreetingOptionDto[] = plan.alternateGreetings.map((g) => ({
      index: g.index,
      label: g.label,
      rawText: g.content,
      isPrimary: g.isPrimary,
    }))

    if (i === 0 && greetings.length > 0) {
      const chosen = greetings.find((g) => g.index === selectedRouteIndex) ?? greetings[0]
      selectedGreetingText = chosen?.rawText
    }

    const switchGroups = mapSwitchGroupsToDto(plan.switchGroups)
    const securityWarnings: string[] = [
      ...plan.tavernHelperAudit.blockedRemoteScripts.map(
        (b) => `Blocked remote script (${b.scriptName ?? "unnamed"}): ${b.urls.join(", ")} — ${b.reason}`,
      ),
      ...plan.tavernHelperAudit.desktopOnlyScripts.map(
        (name) => `Desktop-only frontend script deferred in CLI/TUI: ${name}`,
      ),
    ]

    if (!initVarCandidate && originalCard.data.character_book?.entries?.length) {
      const extracted = extractInitVarFromEntries(
        originalCard.data.character_book.entries.map((e) => ({
          comment: e.comment,
          name: e.name,
          content: e.content,
          keys: e.keys,
        })),
      )
      if (extracted) {
        initVarCandidate = extracted
      }
    }

    // Verify QuickJS WASM EJS templates embedded in imported World Info entries (non-fatal diagnostics)
    if (originalCard.data.character_book?.entries?.length) {
      for (const entry of originalCard.data.character_book.entries) {
        if (!entry.content || !entry.content.includes("<%")) continue
        const label = entry.comment || entry.name || String(entry.id ?? "entry")
        const ejsRes = await renderEjsTemplate(entry.content, {
          initialVars: initVarCandidate,
          char: card.data.name,
          user: request.protagonistName ?? "主角",
          timeoutMs: 250,
        })
        if (!ejsRes.ok) {
          securityWarnings.push(`EJS template check (${label}): ${ejsRes.error ?? "evaluation failed"}`)
        }
      }
    }

    summaries.push({
      name: card.data.name,
      sourceFile: loaded[i].sourceFile,
      cardKind: plan.classification.kind,
      lorebookEntryCount: originalCard.data.character_book?.entries?.length ?? 0,
      regexScriptCount: card.data.extensions?.regex_scripts?.length ?? 0,
      hasInitVar: plan.classification.hasInitVar,
      greetings,
      switchGroups,
      securityWarnings,
    })
  }

  // Persist routeIndex & optional switchSelections cleanly into .opentrope/overlays.json
  const overlaySidecar = readOverlaySidecar(dir)
  overlaySidecar.selectedGreetingIndex = selectedRouteIndex
  if (request.switchSelections) {
    for (const summary of summaries) {
      for (const group of summary.switchGroups) {
        const selectedIds = request.switchSelections[group.id]
        if (!selectedIds) continue
        const selectedSet = new Set(selectedIds.map(String))
        for (const opt of group.options) {
          overlaySidecar.worldbookOverrides[String(opt.uid)] = selectedSet.has(String(opt.uid))
        }
      }
    }
  }
  writeOverlaySidecar(dir, overlaySidecar)

  let outlineSeedPath: string | undefined
  if (selectedGreetingText && (request.seedChapterOutline || (request.routeIndex !== undefined && request.seedChapterOutline !== false))) {
    outlineSeedPath = path.join(dir, "大纲", "细纲_第001章.md")
    fs.mkdirSync(path.dirname(outlineSeedPath), { recursive: true })
    fs.writeFileSync(
      outlineSeedPath,
      [
        `# 第1章细纲：开局导入（路线 #${selectedRouteIndex}）`,
        "",
        `> 自动由角色卡开场白（Route #${selectedRouteIndex}）转化生成`,
        "",
        "## 开场场景种子",
        selectedGreetingText.trim(),
        "",
      ].join("\n"),
      "utf-8",
    )
    writtenFiles.push(outlineSeedPath)
  }

  let initVarApplied = false
  if (request.applyInitVar !== false) {
    const dbExists = fs.existsSync(path.join(dir, "追踪", "state.db"))
    if (initVarCandidate || !dbExists) {
      withStoryStore(
        dir,
        (store) => {
          if (initVarCandidate) {
            const head = store.getBranchHead(MAIN_BRANCH_ID)
            const mergedVars: JsonObject = {
              ...head.variables,
              ...initVarCandidate,
            }
            const activeSwipe = head.swipes[head.activeSwipeIndex] ?? head.swipes[0]
            store.editNodeContent(head.id, activeSwipe?.content ?? "", {
              variables: mergedVars,
            })
            initVarApplied = true
          }
          store.syncDerivedViews()
        },
        initVarCandidate ? { initialVariables: initVarCandidate } : undefined,
      )
    }
  }

  openTropeEventHub.emit({ type: "opentrope.outline.updated", dir, reason: "import-card" })
  openTropeEventHub.emit({ type: "opentrope.switches.updated", dir, reason: "import-card" })
  if (initVarApplied) {
    openTropeEventHub.emit({ type: "opentrope.state.updated", dir, branchId: MAIN_BRANCH_ID, reason: "import-card-initvar" })
  }

  return {
    ok: true,
    dir,
    cards: summaries,
    writtenFiles,
    deduplicated,
    ...(dedupStats ? { dedupStats } : {}),
    selectedRouteIndex,
    ...(outlineSeedPath ? { outlineSeedPath } : {}),
    initVarApplied,
  }
}

// ---------------------------------------------------------------------------
// 3. importStoryPreset
// ---------------------------------------------------------------------------

export async function importStoryPreset(request: ImportPresetRequest): Promise<ImportPresetResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  let rawText: string
  let inferredStem = "default"

  if (request.presetJson !== undefined) {
    rawText =
      typeof request.presetJson === "string"
        ? request.presetJson
        : JSON.stringify(request.presetJson, null, 2)
    if (request.fileName) {
      inferredStem = request.fileName.replace(/\.preset\.json$/i, "").replace(/\.json$/i, "")
    }
  } else if (request.file) {
    const absFile = path.resolve(request.file)
    if (!fs.existsSync(absFile)) {
      throw new Error(`Preset file not found: ${absFile}`)
    }
    rawText = fs.readFileSync(absFile, "utf-8")
    inferredStem = path
      .basename(absFile)
      .replace(/\.preset\.json$/i, "")
      .replace(/\.json$/i, "")
  } else {
    throw new Error("importStoryPreset requires either `file` or `presetJson`")
  }

  const parsed = parsePreset(rawText)
  const samplingRaw = extractSamplingParams(parsed)
  const presetName = typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : inferredStem
  const presetId = sanitizeFileSegment(inferredStem || presetName) || "preset"
  const savedRelPath = path.join("设定", "预设", `${presetId}.preset.json`).split(path.sep).join("/")
  const savedPath = path.join(dir, savedRelPath)

  // Write verbatim source JSON without mutating third-party preset prompts
  fs.mkdirSync(path.dirname(savedPath), { recursive: true })
  fs.writeFileSync(savedPath, rawText.endsWith("\n") ? rawText : `${rawText}\n`, "utf-8")

  const shouldBind =
    request.bindInConfig !== false && (request.providerId !== undefined || request.modelGlob !== undefined)
  let binding: ImportPresetResponse["binding"]
  let configPath: string | undefined

  if (shouldBind) {
    configPath = path.join(dir, "opentrope.json")
    const cfg = readOpenTropeProjectConfig(dir)
    const ot =
      cfg.opentrope && typeof cfg.opentrope === "object"
        ? { ...(cfg.opentrope as Record<string, unknown>) }
        : {}
    const existingBindings = Array.isArray(ot.preset_bindings)
      ? ([...ot.preset_bindings] as Array<Record<string, unknown>>)
      : []

    const nextBinding = {
      provider_id: request.providerId?.trim() || "*",
      model_glob: request.modelGlob?.trim() || "*",
      preset: savedRelPath,
      ...(request.priority !== undefined ? { priority: request.priority } : {}),
      enabled: request.enabled !== false,
    }

    const matchIdx = existingBindings.findIndex(
      (b) => b.provider_id === nextBinding.provider_id && b.model_glob === nextBinding.model_glob,
    )
    if (matchIdx >= 0) {
      existingBindings[matchIdx] = nextBinding
    } else {
      existingBindings.push(nextBinding)
    }

    ot.preset_bindings = existingBindings
    writeJsonAtomically(configPath, { ...cfg, opentrope: ot })
    binding = nextBinding
  }

  openTropeEventHub.emit({ type: "opentrope.outline.updated", dir, reason: "import-preset" })
  openTropeEventHub.emit({ type: "opentrope.switches.updated", dir, reason: "import-preset", payload: { presetId } })

  return {
    ok: true,
    dir,
    presetId,
    presetName,
    savedPath,
    promptCount: parsed.prompts?.length ?? 0,
    regexScriptCount: parsed.extensions?.regex_scripts?.length ?? 0,
    sampling: {
      ...(samplingRaw.temperature !== undefined ? { temperature: samplingRaw.temperature } : {}),
      ...(samplingRaw.top_p !== undefined ? { top_p: samplingRaw.top_p } : {}),
      ...(samplingRaw.top_k !== undefined ? { top_k: samplingRaw.top_k } : {}),
      ...(samplingRaw.openai_max_tokens !== undefined ? { max_tokens: samplingRaw.openai_max_tokens } : {}),
      ...(samplingRaw.squash_system_messages !== undefined
        ? { squash_system_messages: samplingRaw.squash_system_messages }
        : {}),
    },
    ...(binding ? { binding } : {}),
    ...(configPath ? { configPath } : {}),
  }
}

// ---------------------------------------------------------------------------
// 4. importStoryChat
// ---------------------------------------------------------------------------

export async function importStoryChat(request: ImportChatRequest): Promise<ImportChatResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  let chatContent = request.chatContent
  let sourceFormat = request.sourceFormat

  if (!chatContent) {
    if (!request.file) {
      throw new Error("importStoryChat requires either `file` or `chatContent`")
    }
    const absFile = path.resolve(request.file)
    if (!fs.existsSync(absFile)) {
      throw new Error(`Chat file not found: ${absFile}`)
    }
    chatContent = fs.readFileSync(absFile, "utf-8")
    if (!sourceFormat) {
      sourceFormat = absFile.toLowerCase().endsWith(".txt") ? "txt" : "jsonl"
    }
  }
  sourceFormat = sourceFormat ?? "jsonl"

  let cardPngBytes: Uint8Array | undefined
  let cardJson: string | undefined
  if (request.cardFile) {
    const absCard = path.resolve(request.cardFile)
    if (!fs.existsSync(absCard)) {
      throw new Error(`Card file not found: ${absCard}`)
    }
    if (absCard.toLowerCase().endsWith(".png")) {
      cardPngBytes = new Uint8Array(fs.readFileSync(absCard))
    } else {
      cardJson = fs.readFileSync(absCard, "utf-8")
    }
  }

  let lorebookJson: string | undefined
  if (request.lorebookFile) {
    const absLore = path.resolve(request.lorebookFile)
    if (!fs.existsSync(absLore)) {
      throw new Error(`Lorebook file not found: ${absLore}`)
    }
    lorebookJson = fs.readFileSync(absLore, "utf-8")
  }

  const bookTitle = request.bookTitle?.trim() || path.basename(dir) || "酒馆导入书目"
  const proseMode = request.proseMode ?? "literary_recast"
  const importer = new SillyTavernChatImporter()
  const tavernCompat = createTavernCompatBridge()

  const recasterFn = registeredLlmHooks.recastWithLlm ?? registeredLlmHooks.polishWithLlm
  const canUseLlm =
    proseMode === "literary_recast" &&
    request.deterministic !== true &&
    Boolean(recasterFn) &&
    hasConfiguredSlot("main")
  const resolvedModel = canUseLlm ? registeredLlmHooks.resolveSlotModel?.("main") : undefined

  const result = await withStoryStoreAsync(dir, async (store) => {
    const storyState = createStoryStateBridge(store, { projectRoot: dir })
    const imported = await importer.importChat({
      bookTitle,
      targetBookRoot: dir,
      chatContent: chatContent!,
      sourceFormat: sourceFormat!,
      proseMode,
      pov: request.pov ?? "third",
      protagonistName: request.protagonistName,
      targetCharsPerChapter: request.targetCharsPerChapter,
      cardJson,
      cardPngBytes,
      lorebookJson,
      storyState,
      tavernCompat,
      ...(canUseLlm && recasterFn
        ? {
            narrativeWriterRecaster: async (prompt) => {
              const rawProse = await recasterFn(prompt)
              const firstLine =
                rawProse
                  .split("\n")
                  .find((line) => line.trim().length > 0) ?? ""
              const parsedHeading = parseChapterHeadingLine(firstLine)
              return {
                ...(parsedHeading?.chapterTitle ? { title: parsedHeading.chapterTitle } : {}),
                prose: rawProse,
              }
            },
          }
        : {}),
    })
    store.syncDerivedViews()
    return imported
  })

  openTropeEventHub.emit({ type: "opentrope.outline.updated", dir, reason: "import-chat" })
  openTropeEventHub.emit({ type: "opentrope.branch.updated", dir, branchId: MAIN_BRANCH_ID, reason: "import-chat" })
  openTropeEventHub.emit({ type: "opentrope.state.updated", dir, branchId: MAIN_BRANCH_ID, reason: "import-chat" })

  return {
    ok: true,
    dir,
    bookTitle: result.bookTitle,
    sourceFormat,
    proseMode: result.proseMode,
    usedLlm: canUseLlm,
    ...(resolvedModel ? { resolvedModel } : {}),
    cardWasReverseGenerated: result.cardWasReverseGenerated,
    characterName: result.characterCard.data.name,
    protagonistName: result.protagonistCard.data.name,
    restoredFloorCount: result.restoredFloorCount,
    chapters: result.chapters.map((ch) => ({
      chapterNumber: ch.chapterNumber,
      chapterTitle: ch.chapterTitle,
      filePath: ch.filePath,
      ...(ch.outlinePath ? { outlinePath: ch.outlinePath } : {}),
      sourceFloorRange: ch.sourceFloorRange,
      charCount: ch.charCount,
    })),
    ...(result.volumeOutlinePath ? { volumeOutlinePath: result.volumeOutlinePath } : {}),
  }
}

// ---------------------------------------------------------------------------
// 5. exportStoryCard
// ---------------------------------------------------------------------------

function resolveConfinedExportAssetPath(
  dir: string,
  rawPath: string,
  requiredSuffix: ".card.json" | ".lorebook.json",
): string {
  if (!rawPath || !rawPath.trim() || rawPath.includes("\0")) {
    throw new Error(`Invalid asset path: "${rawPath}"`)
  }
  const slashNorm = rawPath.trim().replace(/\\/g, "/")
  if (slashNorm.startsWith("/") || /^[A-Za-z]:/.test(slashNorm)) {
    throw new Error(`Invalid asset path: absolute path "${rawPath}" is not allowed`)
  }
  const stripped = slashNorm.startsWith("./") ? slashNorm.slice(2) : slashNorm
  const segments = stripped.split("/")
  if (
    segments.length < 2 ||
    segments[0] !== "设定" ||
    segments.some((seg) => !seg || seg === "." || seg === ".." || seg.startsWith("."))
  ) {
    throw new Error(`Invalid asset path: "${rawPath}" must reside inside 设定/ without traversal`)
  }
  if (!segments[segments.length - 1]!.toLowerCase().endsWith(requiredSuffix)) {
    throw new Error(`Invalid asset path: "${rawPath}" must end with ${requiredSuffix}`)
  }

  const realRoot = fs.existsSync(dir) ? fs.realpathSync.native(dir) : path.resolve(dir)
  const candidate = path.resolve(realRoot, ...segments)
  const rootPrefix = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`
  if (!candidate.startsWith(rootPrefix)) {
    throw new Error(`Invalid asset path: "${rawPath}" escapes workspace`)
  }
  if (!fs.existsSync(candidate)) {
    throw new Error(`Asset file not found: ${segments.join("/")}`)
  }
  const realCandidate = fs.realpathSync.native(candidate)
  if (!realCandidate.startsWith(rootPrefix)) {
    throw new Error(`Invalid asset path: symlink "${rawPath}" escapes workspace`)
  }
  return realCandidate
}

function readSiblingPngForCard(cardFilePath: string): Uint8Array | undefined {
  const sibling = cardFilePath.replace(/\.card\.json$/i, ".png")
  if (sibling === cardFilePath || !fs.existsSync(sibling)) return undefined
  const stat = fs.statSync(sibling)
  if (!stat.isFile() || stat.size < 8) return undefined
  const bytes = new Uint8Array(fs.readFileSync(sibling))
  if (
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47 ||
    bytes[4] !== 0x0d ||
    bytes[5] !== 0x0a ||
    bytes[6] !== 0x1a ||
    bytes[7] !== 0x0a
  ) {
    return undefined
  }
  return bytes
}

function readLorebookEntriesFromFile(absPath: string): CharacterBookEntry[] {
  const raw = safeReadJsonFile<Record<string, unknown>>(absPath)
  if (!raw) return []
  if (Array.isArray(raw.entries)) {
    return raw.entries as CharacterBookEntry[]
  }
  if (raw.entries && typeof raw.entries === "object") {
    return Object.values(raw.entries as Record<string, CharacterBookEntry>)
  }
  return []
}

function locateCharacterCardFile(dir: string, selector?: string): string {
  if (selector) {
    const asPath = path.resolve(dir, selector)
    if (fs.existsSync(asPath) && fs.statSync(asPath).isFile()) return asPath
    if (path.isAbsolute(selector) && fs.existsSync(selector) && fs.statSync(selector).isFile()) {
      return selector
    }
  }

  const searchDirs = [path.join(dir, "设定", "角色卡"), path.join(dir, "设定", "角色"), path.join(dir, "设定", "世界观")]
  const candidates: string[] = []
  for (const folder of searchDirs) {
    if (!fs.existsSync(folder)) continue
    for (const file of fs.readdirSync(folder).sort()) {
      if (file.toLowerCase().endsWith(".card.json")) {
        candidates.push(path.join(folder, file))
      }
    }
  }
  const protagonistPath = path.join(dir, "设定", "主角.card.json")
  if (fs.existsSync(protagonistPath)) {
    candidates.push(protagonistPath)
  }

  if (candidates.length === 0) {
    throw new Error(`No CCv3 .card.json files found in workspace: ${dir}`)
  }

  if (!selector) return candidates[0]

  const norm = selector.trim().toLowerCase()
  const matched = candidates.find((filePath) => {
    const base = path.basename(filePath).toLowerCase()
    const stem = base.replace(/\.card\.json$/i, "")
    if (base === norm || stem === norm) return true
    const raw = safeReadJsonFile<Record<string, unknown>>(filePath)
    const data = raw?.data as Record<string, unknown> | undefined
    return typeof data?.name === "string" && data.name.trim().toLowerCase() === norm
  })

  if (!matched) {
    throw new Error(`Character card "${selector}" not found in ${dir}`)
  }
  return matched
}

export async function exportStoryCard(request: ExportCardRequest): Promise<ExportCardResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const format: "json" | "png" =
    request.format ??
    (request.outPath?.toLowerCase().endsWith(".png") ? "png" : "json")

  const cardFilePath = request.sourceCardPath
    ? resolveConfinedExportAssetPath(dir, request.sourceCardPath, ".card.json")
    : locateCharacterCardFile(dir, request.character)
  const rawCard = safeReadJsonFile<Record<string, unknown>>(cardFilePath)
  if (!rawCard) {
    throw new Error(`Failed to read character card JSON at ${cardFilePath}`)
  }
  const card = normalizeToV3(rawCard)

  const extraEntries: CharacterBookEntry[] = []
  const hasExplicitLorebookPaths =
    Array.isArray(request.bundleLorebookPaths) && request.bundleLorebookPaths.length > 0
  if (hasExplicitLorebookPaths) {
    for (const lorePath of request.bundleLorebookPaths!) {
      const resolvedLore = resolveConfinedExportAssetPath(dir, lorePath, ".lorebook.json")
      extraEntries.push(...readLorebookEntriesFromFile(resolvedLore))
    }
  }

  const shouldBundleAllWorkspace =
    request.bundleWorkspaceLorebooks !== undefined
      ? request.bundleWorkspaceLorebooks
      : hasExplicitLorebookPaths
        ? false
        : request.includeLorebook !== false

  if (shouldBundleAllWorkspace) {
    extraEntries.push(...loadWorkspaceLorebookEntries(dir))
  }

  let includedLorebookEntries = card.data.character_book?.entries?.length ?? 0
  if (extraEntries.length > 0) {
    const existingEntries = card.data.character_book?.entries ?? []
    const seen = new Set(existingEntries.map((e) => computeEntryFingerprint(e)))
    const mergedEntries = [...existingEntries]
    for (const entry of extraEntries) {
      const fp = computeEntryFingerprint(entry)
      if (!seen.has(fp)) {
        seen.add(fp)
        mergedEntries.push(structuredClone(entry))
      }
    }
    card.data.character_book = {
      ...(card.data.character_book ?? {}),
      name: card.data.character_book?.name ?? `${card.data.name} 世界书`,
      entries: mergedEntries,
    }
    includedLorebookEntries = mergedEntries.length
  }

  const safeName = sanitizeFileSegment(card.data.name) || "character"
  const suggestedFileName = format === "png" ? `${safeName}.png` : `${safeName}.card.json`
  const wantsInlineOnly = Boolean(request.includePayload || request.includeBase64)
  const resolvedOutPath = request.outPath
    ? path.resolve(request.outPath)
    : wantsInlineOnly
      ? undefined
      : path.join(dir, "export", `${safeName}.card.${format}`)

  const realDir = fs.existsSync(dir) ? fs.realpathSync.native(dir) : dir
  const realCardPath = fs.existsSync(cardFilePath) ? fs.realpathSync.native(cardFilePath) : cardFilePath
  const relCard = path.relative(realDir, realCardPath).split(path.sep).join("/")
  const sourceCardRelative = !relCard.startsWith("..") && !path.isAbsolute(relCard) ? relCard : undefined

  if (format === "png") {
    const explicitAvatar = request.avatarPath ?? request.coverPngPath
    let resolvedAvatar: string | undefined
    if (explicitAvatar) {
      if (path.isAbsolute(explicitAvatar)) {
        resolvedAvatar = explicitAvatar
      } else {
        const candidate = path.resolve(realDir, explicitAvatar)
        const prefix = realDir.endsWith(path.sep) ? realDir : `${realDir}${path.sep}`
        if (!candidate.startsWith(prefix)) {
          throw new Error(`Invalid avatarPath: "${explicitAvatar}" escapes workspace`)
        }
        resolvedAvatar = candidate
      }
    }
    const coverPng =
      resolvedAvatar && fs.existsSync(resolvedAvatar)
        ? new Uint8Array(fs.readFileSync(resolvedAvatar))
        : readSiblingPngForCard(cardFilePath) ?? createMinimalPng()
    const encodedPng = encodeCardToPng(coverPng, card, { writeBothChunks: true })
    if (resolvedOutPath) {
      fs.mkdirSync(path.dirname(resolvedOutPath), { recursive: true })
      fs.writeFileSync(resolvedOutPath, encodedPng)
    }
    const base64 = request.includePayload || request.includeBase64 ? Buffer.from(encodedPng).toString("base64") : undefined
    return {
      ok: true,
      dir,
      characterName: card.data.name,
      format: "png",
      ...(sourceCardRelative ? { sourceCardPath: sourceCardRelative } : {}),
      ...(resolvedOutPath ? { outPath: resolvedOutPath } : {}),
      suggestedFileName,
      byteLength: encodedPng.byteLength,
      includedLorebookEntries,
      ...(request.includeBase64 && base64 !== undefined ? { contentBase64: base64 } : {}),
      ...(request.includePayload && base64 !== undefined ? { pngBase64: base64 } : {}),
    }
  }

  const jsonStr = encodeCardToJson(card, true)
  const jsonBytes = Buffer.byteLength(jsonStr, "utf-8")
  if (resolvedOutPath) {
    fs.mkdirSync(path.dirname(resolvedOutPath), { recursive: true })
    fs.writeFileSync(resolvedOutPath, `${jsonStr}\n`, "utf-8")
  }

  return {
    ok: true,
    dir,
    characterName: card.data.name,
    format: "json",
    ...(sourceCardRelative ? { sourceCardPath: sourceCardRelative } : {}),
    ...(resolvedOutPath ? { outPath: resolvedOutPath } : {}),
    suggestedFileName,
    byteLength: jsonBytes,
    includedLorebookEntries,
    ...(request.includeBase64 ? { contentBase64: Buffer.from(jsonStr, "utf-8").toString("base64") } : {}),
    ...(request.includePayload ? { cardJson: card as unknown as Record<string, unknown> } : {}),
  }
}

// ---------------------------------------------------------------------------
// 5b. importStoryManuscript
// ---------------------------------------------------------------------------

function resolveEnvPlaceholder(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  const envMatch = /^\{env:([A-Za-z0-9_]+)\}$/.exec(trimmed)
  if (envMatch?.[1]) {
    const val = process.env[envMatch[1]]?.trim()
    return val || undefined
  }
  return trimmed
}

function asObjectRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function readMergedStandaloneSlotDocs(dir: string): {
  readonly projectDoc: Record<string, unknown>
  readonly globalDoc: Record<string, unknown>
} {
  const globalDir = resolveGlobalConfigDir()
  const globalDoc =
    safeReadJsoncFile(path.join(globalDir, "opentrope.jsonc")) ??
    safeReadJsoncFile(path.join(globalDir, "opentrope.json")) ??
    {}
  const projectDoc =
    safeReadJsoncFile(path.join(dir, "opentrope.json")) ??
    safeReadJsoncFile(path.join(dir, "opentrope.jsonc")) ??
    {}
  return { projectDoc, globalDoc }
}

function resolveStandaloneProviderEndpoint(
  providerID: string,
  projectDoc: Record<string, unknown>,
  globalDoc: Record<string, unknown>,
): OpenCodeProviderEndpoint | undefined {
  const projProviders = asObjectRecord(projectDoc.providers)
  const globProviders = asObjectRecord(globalDoc.providers)
  const raw = asObjectRecord(projProviders?.[providerID]) ?? asObjectRecord(globProviders?.[providerID])
  const template = getProviderTemplate(
    (typeof raw?.template === "string" && raw.template.trim() ? raw.template.trim() : undefined) ?? providerID,
  )
  if (!raw && !template) return undefined

  const settings = asObjectRecord(raw?.settings)
  const rawProtocol = typeof raw?.protocol === "string" ? raw.protocol : undefined
  const rawPkg = typeof raw?.package === "string" ? raw.package : undefined
  const protocol =
    rawProtocol === "openai-compatible" ||
    rawProtocol === "openai-responses" ||
    rawProtocol === "anthropic" ||
    rawProtocol === "google"
      ? rawProtocol
      : inferProtocolFromPackage(rawPkg) ?? template?.protocol ?? "openai-compatible"

  const baseURL =
    (typeof raw?.baseURL === "string" && raw.baseURL.trim() ? raw.baseURL.trim() : undefined) ??
    (typeof settings?.baseURL === "string" && settings.baseURL.trim() ? settings.baseURL.trim() : undefined) ??
    template?.defaultBaseURL

  let apiKey = resolveEnvPlaceholder(raw?.apiKey) ?? resolveEnvPlaceholder(settings?.apiKey)
  if (!apiKey) {
    const envNames = Array.isArray(raw?.env)
      ? raw.env.filter((item): item is string => typeof item === "string")
      : (template?.env ?? [])
    for (const envName of envNames) {
      const val = process.env[envName]?.trim()
      if (val) {
        apiKey = val
        break
      }
    }
  }

  const rawHeaders = asObjectRecord(raw?.headers)
  const headers: Record<string, string> = {}
  if (rawHeaders) {
    for (const [k, v] of Object.entries(rawHeaders)) {
      const resolved = resolveEnvPlaceholder(v)
      if (resolved !== undefined) headers[k] = resolved
    }
  }

  const rawModelMap = asObjectRecord(raw?.modelMap)
  const modelMap: Record<string, string> = {}
  if (rawModelMap) {
    for (const [k, v] of Object.entries(rawModelMap)) {
      if (typeof v === "string" && v.trim()) modelMap[k] = v.trim()
    }
  }

  // Only consider a provider callable if explicitly configured in config OR has an API key for a template
  if (!raw && !apiKey) return undefined

  return {
    id: providerID,
    protocol,
    ...(baseURL ? { baseURL } : {}),
    ...(apiKey ? { apiKey } : {}),
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
    ...(Object.keys(modelMap).length > 0 ? { modelMap } : {}),
  }
}

function resolveLogisticsChapterExtractor(dir: string): {
  readonly executor: ManuscriptLlmExtractor
  readonly resolvedModel?: string
  readonly dispose?: () => Promise<void>
} | null {
  // 1. Live runtime / plugin / test-injected hooks take priority
  const hookFn = registeredLlmHooks.chapterExtractWithLlm ?? registeredLlmHooks.logisticsComplete
  if (hookFn && hasConfiguredSlot("logistics")) {
    const resolvedModel = registeredLlmHooks.resolveSlotModel?.("logistics")
    const executor: ManuscriptLlmExtractor = registeredLlmHooks.chapterExtractWithLlm
      ? (prompt, systemPrompt) => registeredLlmHooks.chapterExtractWithLlm!(prompt, systemPrompt)
      : (prompt, systemPrompt) =>
          registeredLlmHooks.logisticsComplete!(systemPrompt ? `${systemPrompt}\n\n${prompt}` : prompt)
    return { executor, ...(resolvedModel ? { resolvedModel } : {}) }
  }

  // 2. Standalone CLI fallback: inspect project & global opentrope.json(c) for `logistics` slot
  const { projectDoc, globalDoc } = readMergedStandaloneSlotDocs(dir)
  const projModels = asObjectRecord(asObjectRecord(projectDoc.opentrope)?.models)
  const globModels = asObjectRecord(asObjectRecord(globalDoc.opentrope)?.models)

  const tryRef = (val: unknown) => {
    try {
      return normalizeSlotModelRef(val as string | { readonly providerID: string; readonly model: string } | undefined)
    } catch {
      return undefined
    }
  }

  const mainRef = tryRef(projModels?.main) ?? tryRef(globModels?.main)
  const plannerRef = tryRef(projModels?.planner) ?? tryRef(globModels?.planner)
  const logisticsRef = tryRef(projModels?.logistics) ?? tryRef(globModels?.logistics)
  const defaultRef = tryRef(projectDoc.model) ?? tryRef(globalDoc.model)

  const resolvedSlot = resolveModelSlot(
    {
      ...(defaultRef ? { model: defaultRef } : {}),
      opentrope: {
        models: {
          ...(mainRef ? { main: mainRef } : {}),
          ...(plannerRef ? { planner: plannerRef } : {}),
          ...(logisticsRef ? { logistics: logisticsRef } : {}),
        },
      },
    },
    "logistics",
  )
  if (!resolvedSlot) return null

  const providerID = resolvedSlot.selection.providerID
  const modelID = resolvedSlot.selection.model
  const endpoint = resolveStandaloneProviderEndpoint(providerID, projectDoc, globalDoc)
  if (!endpoint) return null

  const modelKey = formatModelKey(providerID, modelID)
  const adapter = createOpenCodeLlmAdapter({
    providers: { [providerID]: endpoint },
    slots: { logistics: modelKey },
    retry: { maxRetries: 2, baseDelayMs: 250, maxDelayMs: 2_000 },
  })

  return {
    resolvedModel: modelKey,
    executor: (prompt, systemPrompt) =>
      adapter.completeOnSlot("logistics", prompt, {
        systemPrompt,
        temperature: 0.2,
        maxTokens: 4096,
      }),
    dispose: () => adapter.dispose(),
  }
}

export async function importStoryManuscript(
  request: ImportManuscriptRequest,
): Promise<ImportManuscriptResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const extractorHandle = request.deterministic === true ? null : resolveLogisticsChapterExtractor(dir)

  try {
    const result = await importManuscript({
      sourcePath: request.source,
      manuscriptContent: request.manuscriptContent,
      manuscriptBase64: request.manuscriptBase64,
      manuscriptFilename: request.manuscriptFilename,
      manuscriptFiles: request.manuscriptFiles,
      targetDir: dir,
      title: request.title,
      splitRegex: request.splitRegex,
      encoding: request.encoding,
      append: request.append,
      fromChapter: request.fromChapter,
      protagonistName: request.protagonistName,
      deterministic: request.deterministic,
      ...(extractorHandle
        ? {
            chapterExtractor: extractorHandle.executor,
            resolvedModel: extractorHandle.resolvedModel,
          }
        : {}),
    })

    openTropeEventHub.emit({ type: "opentrope.outline.updated", dir, reason: "import-manuscript" })
    openTropeEventHub.emit({
      type: "opentrope.branch.updated",
      dir,
      branchId: MAIN_BRANCH_ID,
      reason: "import-manuscript",
    })
    openTropeEventHub.emit({
      type: "opentrope.state.updated",
      dir,
      branchId: MAIN_BRANCH_ID,
      reason: "import-manuscript",
    })
    if (result.writtenCardFiles.length > 0 || result.writtenLorebookFiles.length > 0) {
      openTropeEventHub.emit({ type: "opentrope.switches.updated", dir, reason: "import-manuscript" })
    }

    return result
  } finally {
    if (extractorHandle?.dispose) {
      await extractorHandle.dispose()
    }
  }
}

// ---------------------------------------------------------------------------
// 5c. packStoryWorkspace & unpackStoryWorkspace
// ---------------------------------------------------------------------------

export async function packStoryWorkspace(request: PackWorkspaceRequest): Promise<PackWorkspaceResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const wantsPayload = request.includePayload === true
  let tempDir: string | undefined
  let resolvedOut = request.outPath ? path.resolve(request.outPath) : undefined

  if (!resolvedOut && wantsPayload) {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-pack-http-"))
    resolvedOut = path.join(tempDir, path.basename(resolveDefaultPackOutPath(dir)))
  }

  try {
    const result = await packWorkspace({
      workspaceDir: dir,
      outPath: resolvedOut,
      level: request.level,
      opentropeVersion: request.opentropeVersion,
    })

    const archiveBase64 = wantsPayload
      ? Buffer.from(fs.readFileSync(result.outPath)).toString("base64")
      : undefined

    return {
      ok: true,
      dir: result.workspaceDir,
      outPath: tempDir ? path.basename(result.outPath) : result.outPath,
      level: result.level,
      archiveBytes: result.archiveBytes,
      manifest: result.manifest,
      ...(archiveBase64 !== undefined ? { archiveBase64 } : {}),
    }
  } finally {
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  }
}

export async function unpackStoryWorkspace(
  request: UnpackWorkspaceRequest,
  options?: { readonly onConflict?: (relativePath: string) => Promise<ConflictDecision> },
): Promise<UnpackWorkspaceResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  let tempDir: string | undefined
  let archivePath = request.archivePath ? path.resolve(request.archivePath) : undefined

  if (!archivePath && request.archiveBase64) {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-unpack-http-"))
    archivePath = path.join(tempDir, "upload.otpack")
    fs.writeFileSync(archivePath, Buffer.from(request.archiveBase64, "base64"))
  }

  if (!archivePath) {
    throw new Error("unpackStoryWorkspace requires either `archivePath` or `archiveBase64`")
  }

  try {
    const result = await unpackWorkspace({
      archivePath,
      targetDir: dir,
      yes: request.yes,
      failOnConflict: request.failOnConflict,
      onConflict: options?.onConflict,
      limits: request.limits,
    })

    if (result.ok) {
      openTropeEventHub.emit({ type: "opentrope.outline.updated", dir, reason: "unpack" })
      openTropeEventHub.emit({ type: "opentrope.switches.updated", dir, reason: "unpack" })
      if (result.stateRestored || result.initialVariablesSeeded) {
        openTropeEventHub.emit({ type: "opentrope.state.updated", dir, branchId: MAIN_BRANCH_ID, reason: "unpack" })
        openTropeEventHub.emit({ type: "opentrope.branch.updated", dir, branchId: MAIN_BRANCH_ID, reason: "unpack" })
      }
    }

    return {
      ok: result.ok,
      ...(result.aborted ? { aborted: true } : {}),
      archivePath: request.archivePath ? path.resolve(request.archivePath) : "upload.otpack",
      dir: result.targetDir,
      manifest: result.manifest,
      extractedFiles: result.extractedFiles,
      overwrittenFiles: result.overwrittenFiles,
      skippedFiles: result.skippedFiles,
      conflicts: result.conflicts,
      stateRestored: result.stateRestored,
      initialVariablesSeeded: result.initialVariablesSeeded,
      hint: result.hint,
    }
  } finally {
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  }
}

// ---------------------------------------------------------------------------
// 6. getStoryState & setStoryMode
// ---------------------------------------------------------------------------

export async function getStoryState(options?: {
  readonly dir?: string
  readonly branch?: string
}): Promise<StoryStateSnapshotResponse> {
  const dir = resolveWorkspaceDir(options?.dir)
  const sidecar = readSessionSidecar(dir)
  const settlement = readEffectiveSettlementMode(dir)
  const dbPath = path.join(dir, "追踪", "state.db")
  const loadedPreset = loadWorkspacePreset(dir)

  if (!fs.existsSync(dbPath)) {
    const rawVars = safeReadJsonFile<Record<string, unknown>>(path.join(dir, "追踪", "variables.current.json")) ?? {}
    return {
      dir,
      initialized: false,
      mode: sidecar.mode,
      activeBranchId: sidecar.activeBranchId,
      activeBranchName: sidecar.activeBranchId,
      headSnapshotId: null,
      ...(loadedPreset ? { activePreset: { presetId: loadedPreset.presetId, presetName: loadedPreset.presetName } } : {}),
      variables: rawVars,
      patchFromParent: [],
      summaries: [],
      recalledSummaryText: "",
      settlement,
      updatedAt: new Date().toISOString(),
    }
  }

  return withStoryStore(dir, (store) => {
    const requestedBranch = options?.branch || sidecar.activeBranchId
    const branch = store.getBranch(requestedBranch) ?? store.getBranchByName(requestedBranch) ?? store.resolveBranch(MAIN_BRANCH_ID)
    const head = store.getBranchHead(branch.id)
    const parent = head.parentId ? store.getSnapshot(head.parentId) : null
    const summaryEngine = new SummaryEngine(store)
    const recalled = summaryEngine.recallSummaries(branch.id, { maxTokens: 1500 })
    const summaries: StorySummaryItemDto[] = store.listSummaries(branch.id).map((s) => ({
      id: s.id,
      branchId: s.branchId,
      level: s.level,
      volumeNumber: s.volumeNumber,
      chapterNumber: s.chapterNumber,
      fromFloor: s.fromFloor,
      toFloor: s.toFloor,
      title: s.title,
      content: s.content,
      keyFacts: s.keyFacts,
      createdAt: s.createdAt,
    }))

    return {
      dir,
      initialized: true,
      mode: sidecar.mode,
      activeBranchId: branch.id,
      activeBranchName: branch.name,
      headSnapshotId: head.id,
      ...(loadedPreset ? { activePreset: { presetId: loadedPreset.presetId, presetName: loadedPreset.presetName } } : {}),
      variables: head.variables as Record<string, unknown>,
      ...(parent ? { previousVariables: parent.variables as Record<string, unknown> } : {}),
      patchFromParent: head.patchFromParent as unknown as JsonPatchOperationDto[],
      summaries,
      recalledSummaryText: recalled.formattedText,
      settlement,
      updatedAt: head.updatedAt,
    }
  })
}

export async function patchStoryVariables(request: PatchVariablesRequest): Promise<PatchVariablesResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const sidecar = readSessionSidecar(dir)
  const requestedBranch = request.branchId?.trim() || sidecar.activeBranchId || MAIN_BRANCH_ID

  if (request.undo === true) {
    const undone = withStoryStore(
      dir,
      (store) => {
        const branch =
          store.getBranch(requestedBranch) ??
          store.getBranchByName(requestedBranch) ??
          store.resolveBranch(MAIN_BRANCH_ID)
        const head = store.getBranchHead(branch.id)
        if (!head.parentId) {
          throw new Error(`Cannot undo variables on branch "${branch.name}": already at root snapshot`)
        }
        const rolled = store.rollbackBranch(branch.id, head.parentId, { pruneOrphans: false })
        const parent = rolled.parentId ? store.getSnapshot(rolled.parentId) : null
        store.syncDerivedViews()
        return {
          branchId: branch.id,
          snapshotId: rolled.id,
          variables: rolled.variables as Record<string, unknown>,
          previousVariables: parent ? (parent.variables as Record<string, unknown>) : undefined,
          patchFromParent: rolled.patchFromParent as unknown as JsonPatchOperationDto[],
          updatedAt: rolled.updatedAt,
        }
      },
      { createIfMissing: false },
    )

    openTropeEventHub.emit({
      type: "opentrope.state.updated",
      dir,
      branchId: undone.branchId,
      snapshotId: undone.snapshotId,
      reason: "variables-undo",
    })
    openTropeEventHub.emit({
      type: "opentrope.branch.updated",
      dir,
      branchId: undone.branchId,
      snapshotId: undone.snapshotId,
      reason: "variables-undo",
    })

    return {
      ok: true,
      dir,
      branchId: undone.branchId,
      snapshotId: undone.snapshotId,
      undone: true,
      variables: undone.variables,
      ...(undone.previousVariables ? { previousVariables: undone.previousVariables } : {}),
      patchFromParent: undone.patchFromParent,
      updatedAt: undone.updatedAt,
    }
  }

  if (!Array.isArray(request.patch) || request.patch.length === 0) {
    throw new Error("patchStoryVariables requires a non-empty `patch` array or `undo: true`")
  }

  const validatedOps: JsonPatchOperation[] = request.patch.map((op, index) => {
    const parsed = jsonPatchOperationSchema.safeParse(op)
    if (!parsed.success) {
      throw new Error(`Invalid JSON patch operation at index ${index}: ${parsed.error.message}`)
    }
    return parsed.data
  })

  const committed = withStoryStore(dir, (store) => {
    const branch =
      store.getBranch(requestedBranch) ??
      store.getBranchByName(requestedBranch) ??
      store.resolveBranch(MAIN_BRANCH_ID)
    const previousHead = store.getBranchHead(branch.id)
    let patchedVars: JsonObject
    try {
      patchedVars = applyJsonPatch(previousHead.variables, validatedOps)
    } catch (error) {
      throw new Error(`Invalid JSON patch: ${error instanceof Error ? error.message : String(error)}`)
    }
    const checkpoint = store.commitVariableCheckpoint(branch.id, {
      title: request.summaryNote?.trim() || "Manual variable patch",
      variables: patchedVars,
      metadata: {
        source: "manual-variable-patch",
        ...(request.summaryNote?.trim() ? { summaryNote: request.summaryNote.trim() } : {}),
      },
    })
    store.syncDerivedViews()
    return {
      branchId: branch.id,
      snapshotId: checkpoint.id,
      variables: checkpoint.variables as Record<string, unknown>,
      previousVariables: previousHead.variables as Record<string, unknown>,
      patchFromParent: checkpoint.patchFromParent as unknown as JsonPatchOperationDto[],
      updatedAt: checkpoint.updatedAt,
    }
  })

  openTropeEventHub.emit({
    type: "opentrope.state.updated",
    dir,
    branchId: committed.branchId,
    snapshotId: committed.snapshotId,
    reason: "variables-patched",
    payload: { patchCount: committed.patchFromParent.length },
  })

  return {
    ok: true,
    dir,
    branchId: committed.branchId,
    snapshotId: committed.snapshotId,
    variables: committed.variables,
    previousVariables: committed.previousVariables,
    patchFromParent: committed.patchFromParent,
    updatedAt: committed.updatedAt,
  }
}

export async function setStoryMode(request: SetStoryModeRequest): Promise<SetStoryModeResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const prev = readSessionSidecar(dir)
  const next = writeSessionSidecar(dir, { mode: request.mode })
  const overlaySidecar = readOverlaySidecar(dir)
  overlaySidecar.activeOverlayMode = request.mode
  writeOverlaySidecar(dir, overlaySidecar)

  openTropeEventHub.emit({
    type: "opentrope.state.updated",
    dir,
    branchId: next.activeBranchId,
    reason: "mode-changed",
    payload: { previousMode: prev.mode, mode: next.mode },
  })
  openTropeEventHub.emit({
    type: "opentrope.switches.updated",
    dir,
    reason: "mode-changed",
    payload: { activeOverlayMode: overlaySidecar.activeOverlayMode },
  })

  return {
    ok: true,
    dir,
    previousMode: prev.mode,
    mode: next.mode,
    updatedAt: next.updatedAt,
  }
}

// ---------------------------------------------------------------------------
// 7. getStoryOutline
// ---------------------------------------------------------------------------

export async function getStoryOutline(options?: { readonly dir?: string }): Promise<StoryOutlineResponse> {
  return scanStoryWorkspaceOutline(resolveWorkspaceDir(options?.dir))
}

// ---------------------------------------------------------------------------
// 8. Branches & Promotion Operations
// ---------------------------------------------------------------------------

export async function getStoryBranches(options?: {
  readonly dir?: string
  readonly branch?: string
}): Promise<BranchesStateResponse> {
  const dir = resolveWorkspaceDir(options?.dir)
  const sidecar = readSessionSidecar(dir)
  const dbPath = path.join(dir, "追踪", "state.db")

  if (!fs.existsSync(dbPath)) {
    return {
      dir,
      activeBranchId: MAIN_BRANCH_ID,
      branches: [
        {
          id: MAIN_BRANCH_ID,
          name: MAIN_BRANCH_ID,
          isMain: true,
          floorCount: 0,
          variableDiffCount: 0,
          mode: "write",
          status: "active",
        },
      ],
      floors: [],
      chapterSnapshots: [],
      dagNodes: [],
      updatedAt: new Date().toISOString(),
    }
  }

  return withStoryStore(dir, (store) => {
    const requested = options?.branch || sidecar.activeBranchId
    const active =
      store.getBranch(requested) ?? store.getBranchByName(requested) ?? store.resolveBranch(MAIN_BRANCH_ID)
    const rawBranches = store.listBranches()
    const orderedBranches = [
      ...rawBranches.filter((b) => b.id === MAIN_BRANCH_ID),
      ...rawBranches.filter((b) => b.id !== MAIN_BRANCH_ID),
    ]
    const branches = rawBranches.map((b) => mapBranchToDto(store, b))

    // Build a topologically ordered cross-branch DAG node table (parents always precede children).
    const nodesById = new Map<string, TimelineNode>()
    const dagTimeline: TimelineNode[] = []
    for (const branch of orderedBranches) {
      const chain = store.getBranchTimeline(branch.id, { includeInheritedAncestors: true })
      for (const node of chain) {
        if (nodesById.has(node.id)) continue
        nodesById.set(node.id, node)
        dagTimeline.push(node)
      }
    }

    const diffCache = new Map<string, NodeVariableDiffSummary>()
    const getDiffSummary = (node: TimelineNode): NodeVariableDiffSummary => {
      const cached = diffCache.get(node.id)
      if (cached) return cached
      const parent = node.parentId ? (nodesById.get(node.parentId) ?? store.getSnapshot(node.parentId)) : null
      const computed = computeNodeVariableDiffs(parent, node)
      diffCache.set(node.id, computed)
      return computed
    }

    const timeline = store
      .getBranchTimeline(active.id, { includeInheritedAncestors: false })
      .filter((n) => n.kind !== "init" && n.kind !== "checkpoint")
    const floors = timeline.map((n) => mapNodeToFloorDto(n, getDiffSummary(n)))

    const chapterSnapshots: ChapterSnapshotDto[] = dagTimeline
      .filter((n) => n.kind === "chapter")
      .map((n) => mapNodeToChapterSnapshotDto(n, getDiffSummary(n)))

    const dagNodes: BranchDagNodeDto[] = dagTimeline.map((n) => mapNodeToDagNodeDto(n, getDiffSummary(n)))

    return {
      dir,
      activeBranchId: active.id,
      branches,
      floors,
      chapterSnapshots,
      dagNodes,
      updatedAt: new Date().toISOString(),
    }
  })
}

export async function forkStoryBranch(request: ForkBranchRequest): Promise<ForkBranchResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  if (!request.branchName?.trim()) {
    throw new Error("forkStoryBranch requires a non-empty `branchName`")
  }
  const result = withStoryStore(dir, (store) => {
    const sidecar = readSessionSidecar(dir)
    const sourceBranchId = request.fromBranchId || sidecar.activeBranchId || MAIN_BRANCH_ID
    const fromSnapshotId =
      request.fromSnapshotId ??
      (store.getBranch(sourceBranchId) ?? store.getBranchByName(sourceBranchId) ?? store.resolveBranch(MAIN_BRANCH_ID))
        .headSnapshotId
    const forked = store.forkBranch(fromSnapshotId, request.branchName.trim(), {
      mode: request.mode ?? "tavern",
    })
    return {
      branch: mapBranchToDto(store, forked),
      branchId: forked.id,
      headSnapshotId: forked.headSnapshotId,
    }
  })

  writeSessionSidecar(dir, { activeBranchId: result.branchId })
  openTropeEventHub.emit({
    type: "opentrope.branch.updated",
    dir,
    branchId: result.branchId,
    snapshotId: result.headSnapshotId,
    reason: "fork",
  })
  openTropeEventHub.emit({
    type: "opentrope.state.updated",
    dir,
    branchId: result.branchId,
    snapshotId: result.headSnapshotId,
    reason: "fork",
  })

  return {
    ok: true,
    dir,
    branch: result.branch,
    activeBranchId: result.branchId,
  }
}

export async function switchStoryBranch(request: SwitchBranchRequest): Promise<SwitchBranchResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const result = withStoryStore(dir, (store) => {
    const branch = store.resolveBranch(request.branchId)
    const timeline = store
      .getBranchTimeline(branch.id, { includeInheritedAncestors: false })
      .filter((n) => n.kind !== "init" && n.kind !== "checkpoint")
    return {
      branch: mapBranchToDto(store, branch),
      branchId: branch.id,
      headSnapshotId: branch.headSnapshotId,
      floors: timeline.map((n) =>
        mapNodeToFloorDto(n, computeNodeVariableDiffs(n.parentId ? store.getSnapshot(n.parentId) : null, n)),
      ),
    }
  })

  writeSessionSidecar(dir, { activeBranchId: result.branchId })
  openTropeEventHub.emit({
    type: "opentrope.branch.updated",
    dir,
    branchId: result.branchId,
    snapshotId: result.headSnapshotId,
    reason: "switch",
  })
  openTropeEventHub.emit({
    type: "opentrope.state.updated",
    dir,
    branchId: result.branchId,
    snapshotId: result.headSnapshotId,
    reason: "switch",
  })

  return {
    ok: true,
    dir,
    activeBranchId: result.branchId,
    branch: result.branch,
    floors: result.floors,
  }
}

export async function swipeStoryFloor(request: SwipeFloorRequest): Promise<SwipeFloorResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const result = withStoryStore(dir, (store) => {
    const node = store.getSnapshot(request.nodeId)
    if (!node) {
      throw new Error(`Floor snapshot not found: ${request.nodeId}`)
    }
    const total = Math.max(1, node.swipes.length)
    let targetIndex: number
    if (typeof request.swipeIndex === "number") {
      targetIndex = Math.max(0, Math.min(total - 1, Math.floor(request.swipeIndex)))
    } else if (typeof request.delta === "number") {
      targetIndex = (node.activeSwipeIndex + request.delta + total) % total
    } else {
      targetIndex = (node.activeSwipeIndex + 1) % total
    }

    const updated =
      targetIndex === node.activeSwipeIndex ? node : store.switchSwipe(node.id, targetIndex)
    const parent = updated.parentId ? store.getSnapshot(updated.parentId) : null
    return {
      branchId: updated.branchId,
      floor: mapNodeToFloorDto(updated, computeNodeVariableDiffs(parent, updated)),
      variables: updated.variables as Record<string, unknown>,
      snapshotId: updated.id,
    }
  })

  openTropeEventHub.emit({
    type: "opentrope.branch.updated",
    dir,
    branchId: result.branchId,
    snapshotId: result.snapshotId,
    reason: "swipe",
  })
  openTropeEventHub.emit({
    type: "opentrope.state.updated",
    dir,
    branchId: result.branchId,
    snapshotId: result.snapshotId,
    reason: "swipe",
  })

  return {
    ok: true,
    dir,
    branchId: result.branchId,
    floor: result.floor,
    variables: result.variables,
  }
}

export async function rollbackStoryBranch(request: RollbackBranchRequest): Promise<RollbackBranchResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const result = withStoryStore(dir, (store) => {
    const branch = store.resolveBranch(request.branchId)
    let targetSnapshotId = request.targetSnapshotId

    if (!targetSnapshotId && typeof request.targetFloorIndex === "number") {
      const timeline = store.getBranchTimeline(branch.id, { includeInheritedAncestors: true })
      const matched = timeline.find((n) => n.sequence === request.targetFloorIndex)
      if (!matched) {
        throw new Error(`No floor with sequence ${request.targetFloorIndex} on branch "${branch.name}"`)
      }
      targetSnapshotId = matched.id
    }

    if (!targetSnapshotId) {
      const head = store.getBranchHead(branch.id)
      if (!head.parentId) {
        throw new Error(`Branch "${branch.name}" is already at root snapshot and cannot roll back further`)
      }
      targetSnapshotId = head.parentId
    }

    const rolled = store.rollbackBranch(branch.id, targetSnapshotId, {
      pruneOrphans: request.preserveHistory === false,
    })
    const remaining = store
      .getBranchTimeline(branch.id, { includeInheritedAncestors: false })
      .filter((n) => n.kind !== "init" && n.kind !== "checkpoint")
      .map((n) => mapNodeToFloorDto(n, computeNodeVariableDiffs(n.parentId ? store.getSnapshot(n.parentId) : null, n)))

    return {
      branchId: branch.id,
      headSnapshotId: rolled.id,
      floors: remaining,
      variables: rolled.variables as Record<string, unknown>,
    }
  })

  openTropeEventHub.emit({
    type: "opentrope.branch.updated",
    dir,
    branchId: result.branchId,
    snapshotId: result.headSnapshotId,
    reason: "rollback",
  })
  openTropeEventHub.emit({
    type: "opentrope.state.updated",
    dir,
    branchId: result.branchId,
    snapshotId: result.headSnapshotId,
    reason: "rollback",
  })

  return {
    ok: true,
    dir,
    branchId: result.branchId,
    headSnapshotId: result.headSnapshotId,
    floors: result.floors,
    variables: result.variables,
  }
}

function createNoopStreamAdapter(): LlmStreamAdapter {
  return {
    async *stream() {
      yield { delta: "", finishReason: "stop" }
    },
  }
}

function nextChapterNumberForWorkspace(dir: string): number {
  const outline = scanStoryWorkspaceOutline(dir)
  return outline.summary.chapterCount + 1
}

export async function distillStoryFloors(request: DistillFloorsRequest): Promise<DistillFloorsResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const chapterNumber = request.chapterNumber ?? nextChapterNumberForWorkspace(dir)
  const chapterTitle = request.chapterTitle?.trim() || `试戏提炼_${padChapterNumber(chapterNumber)}`

  const canUseLlm =
    request.useLlm !== false &&
    Boolean(registeredLlmHooks.distillWithLlm) &&
    hasConfiguredSlot("planner")
  const resolvedModel = canUseLlm ? registeredLlmHooks.resolveSlotModel?.("planner") : undefined

  const res = await withStoryStoreAsync(dir, async (store) => {
    const branch = store.resolveBranch(request.branchId)
    const bridge = createStoryStateBridge(store, { projectRoot: dir })
    const tavernCompat = createTavernCompatBridge()
    const router = new ConcurrentPresetRouter({ baseDir: dir })
    const assembler = new ScopedPromptAssembler({ presetRouter: router, tavernCompat, storyState: bridge })
    const pipeline = new StreamToDiskPipeline({
      assembler,
      llm: registeredLlmHooks.llmStream ?? createNoopStreamAdapter(),
      storyState: bridge,
      tavernCompat,
    })
    const tavern = new TavernModeController({ bookRoot: dir, pipeline, storyState: bridge })
    return tavern.distillFloorsToOutline({
      branchId: branch.id,
      fromFloor: request.fromFloor,
      toFloor: request.toFloor,
      chapterNumber,
      chapterTitle,
      volumeNumber: request.volumeNumber,
      targetChars: request.targetChars,
      ...(canUseLlm && registeredLlmHooks.distillWithLlm
        ? { llmDistiller: registeredLlmHooks.distillWithLlm }
        : {}),
    })
  })

  openTropeEventHub.emit({
    type: "opentrope.outline.updated",
    dir,
    branchId: res.branchId,
    reason: "distill",
    payload: { outlinePath: res.outlinePath, chapterNumber },
  })

  return {
    ok: true,
    dir,
    branchId: res.branchId,
    floorCount: res.floorCount,
    chapterNumber,
    outlinePath: res.outlinePath,
    outlineMarkdown: res.outlineMarkdown,
    usedLlm: canUseLlm,
    ...(resolvedModel ? { resolvedModel } : {}),
  }
}

export async function polishStoryFloors(request: PolishFloorsRequest): Promise<PolishFloorsResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const chapterNumber = request.chapterNumber ?? nextChapterNumberForWorkspace(dir)
  const chapterTitle = request.chapterTitle?.trim() || `试戏收编_${padChapterNumber(chapterNumber)}`

  const hasExplicitStream = Boolean(request.providerId && request.modelId && registeredLlmHooks.llmStream)
  const hasPolishHook = Boolean(registeredLlmHooks.polishWithLlm) && hasConfiguredSlot("main")
  const canUseLlm = request.useLlm !== false && (hasPolishHook || hasExplicitStream)
  const resolvedModel = canUseLlm
    ? request.providerId && request.modelId
      ? `${request.providerId}/${request.modelId}`
      : registeredLlmHooks.resolveSlotModel?.("main")
    : undefined
  const canUseLogistics =
    canUseLlm && Boolean(registeredLlmHooks.logisticsComplete) && hasConfiguredSlot("logistics")

  const res = await withStoryStoreAsync(dir, async (store) => {
    const branch = store.resolveBranch(request.branchId)
    const bridge = createStoryStateBridge(store, { projectRoot: dir })
    const tavernCompat = createTavernCompatBridge()
    const router = new ConcurrentPresetRouter({ baseDir: dir })
    const assembler = new ScopedPromptAssembler({ presetRouter: router, tavernCompat, storyState: bridge })
    const pipeline = new StreamToDiskPipeline({
      assembler,
      llm: registeredLlmHooks.llmStream ?? createNoopStreamAdapter(),
      storyState: bridge,
      tavernCompat,
    })
    const tavern = new TavernModeController({ bookRoot: dir, pipeline, storyState: bridge })
    const { characterCard, protagonistCard } = loadWorkspaceCards(dir)
    const lorebookEntries = loadWorkspaceLorebookEntries(dir)

    return tavern.polishFloorsToChapter({
      branchId: branch.id,
      fromFloor: request.fromFloor,
      toFloor: request.toFloor,
      chapterNumber,
      chapterTitle,
      pov: request.pov ?? "third",
      protagonistName: request.protagonistName ?? protagonistCard?.data.name,
      providerId: canUseLlm && hasExplicitStream ? request.providerId : undefined,
      modelId: canUseLlm && hasExplicitStream ? request.modelId : undefined,
      characterCard: characterCard as unknown as Parameters<typeof tavern.polishFloorsToChapter>[0]["characterCard"],
      protagonistCard: protagonistCard as unknown as Parameters<typeof tavern.polishFloorsToChapter>[0]["protagonistCard"],
      lorebookEntries: lorebookEntries as unknown as Parameters<typeof tavern.polishFloorsToChapter>[0]["lorebookEntries"],
      ...(canUseLlm && hasPolishHook && registeredLlmHooks.polishWithLlm
        ? { customPolisher: (prompt) => registeredLlmHooks.polishWithLlm!(prompt) }
        : {}),
      ...(canUseLogistics && registeredLlmHooks.logisticsComplete
        ? { logisticsComplete: registeredLlmHooks.logisticsComplete }
        : {}),
    })
  })

  openTropeEventHub.emit({
    type: "opentrope.outline.updated",
    dir,
    branchId: MAIN_BRANCH_ID,
    snapshotId: res.snapshotId,
    reason: "polish",
    payload: { chapterPath: res.chapterPath, chapterNumber },
  })
  openTropeEventHub.emit({
    type: "opentrope.state.updated",
    dir,
    branchId: MAIN_BRANCH_ID,
    snapshotId: res.snapshotId,
    reason: "polish",
  })
  openTropeEventHub.emit({
    type: "opentrope.branch.updated",
    dir,
    branchId: MAIN_BRANCH_ID,
    snapshotId: res.snapshotId,
    reason: "polish",
  })

  return {
    ok: true,
    dir,
    branchId: res.branchId,
    floorCount: res.floorCount,
    chapterNumber,
    chapterPath: res.chapterPath,
    chapterMarkdown: res.chapterMarkdown,
    ...(res.snapshotId ? { snapshotId: res.snapshotId } : {}),
    usedLlm: canUseLlm,
    ...(resolvedModel ? { resolvedModel } : {}),
  }
}

export async function mergeStoryBranch(request: MergeBranchRequest): Promise<MergeBranchResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const strategy = normalizeMergeStrategy(request.strategy)

  const res = withStoryStore(dir, (store) => {
    const branch = store.resolveBranch(request.branchId)
    const merged = store.mergeVariablesToMain(branch.id, strategy, {
      markBranchMerged: request.markBranchMerged ?? true,
    })
    const mainHead = store.getBranchHead(MAIN_BRANCH_ID)
    return {
      branchId: branch.id,
      merged: merged.merged,
      mergedPaths: merged.appliedPatches.map((p) => p.path),
      conflicts: merged.conflicts.map((c) => ({
        path: c.path,
        mainValue: c.mainValue,
        branchValue: c.branchValue,
        resolution: c.resolution,
      })),
      newSnapshotId: merged.newMainSnapshotId ?? merged.mainHeadBeforeId,
      variables: mainHead.variables as Record<string, unknown>,
    }
  })

  openTropeEventHub.emit({
    type: "opentrope.state.updated",
    dir,
    branchId: MAIN_BRANCH_ID,
    snapshotId: res.newSnapshotId,
    reason: "merge",
    payload: { sourceBranchId: res.branchId, mergedPaths: res.mergedPaths },
  })
  openTropeEventHub.emit({
    type: "opentrope.branch.updated",
    dir,
    branchId: res.branchId,
    snapshotId: res.newSnapshotId,
    reason: "merge",
  })

  return {
    ok: true,
    dir,
    branchId: res.branchId,
    targetBranch: "main",
    merged: res.merged,
    mergedPaths: res.mergedPaths,
    conflicts: res.conflicts,
    newSnapshotId: res.newSnapshotId,
    variables: res.variables,
  }
}

// ---------------------------------------------------------------------------
// 9. Switches & Non-Destructive Overlay
// ---------------------------------------------------------------------------

function buildDefaultOverlayBundle(
  presetId: string,
  presetName: string,
  rawDoc: TavernPresetDocument,
): PresetOverlayBundleDto {
  const filter = new DualModeOverlayFilter()
  const writeResolved = filter.apply(rawDoc, "write")
  const nonRpDefaults: Record<string, boolean> = {}
  for (const suppressed of writeResolved.disabledByOverlay) {
    nonRpDefaults[suppressed.identifier] = false
  }
  return {
    presetId,
    presetName,
    plan: {
      mode: "plan",
      promptOverrides: { ...nonRpDefaults },
      regexOverrides: {},
      worldbookOverrides: {},
      styleSectionOverrides: {},
    },
    write: {
      mode: "write",
      promptOverrides: { ...nonRpDefaults },
      regexOverrides: {},
      worldbookOverrides: {},
      styleSectionOverrides: {},
    },
    tavern: {
      mode: "tavern",
      promptOverrides: {},
      regexOverrides: {},
      worldbookOverrides: {},
      styleSectionOverrides: {},
    },
    build: {
      mode: "build",
      promptOverrides: { ...nonRpDefaults },
      regexOverrides: {},
      worldbookOverrides: {},
      styleSectionOverrides: {},
    },
  }
}

function mergeModeOverlays(
  mode: OverlayProfileMode,
  base: ModeSwitchOverlayDto | undefined,
  globalLayer: ModeSwitchOverlayDto | undefined,
  projectLayer: ModeSwitchOverlayDto | undefined,
): ModeSwitchOverlayDto {
  const promptOverrides = {
    ...(base?.promptOverrides ?? {}),
    ...(globalLayer?.promptOverrides ?? {}),
    ...(projectLayer?.promptOverrides ?? {}),
  }
  const regexOverrides = {
    ...(base?.regexOverrides ?? {}),
    ...(globalLayer?.regexOverrides ?? {}),
    ...(projectLayer?.regexOverrides ?? {}),
  }
  const worldbookOverrides = {
    ...(base?.worldbookOverrides ?? {}),
    ...(globalLayer?.worldbookOverrides ?? {}),
    ...(projectLayer?.worldbookOverrides ?? {}),
  }
  const styleSectionOverrides = {
    ...(base?.styleSectionOverrides ?? {}),
    ...(globalLayer?.styleSectionOverrides ?? {}),
    ...(projectLayer?.styleSectionOverrides ?? {}),
  }
  const updatedAt = projectLayer?.updatedAt ?? globalLayer?.updatedAt ?? base?.updatedAt
  return {
    mode,
    promptOverrides,
    regexOverrides,
    ...(Object.keys(worldbookOverrides).length > 0 ? { worldbookOverrides } : {}),
    ...(Object.keys(styleSectionOverrides).length > 0 ? { styleSectionOverrides } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  }
}

function mergePresetOverlayBundles(
  base: PresetOverlayBundleDto,
  globalBundle: PresetOverlayBundleDto | undefined,
  projectBundle: PresetOverlayBundleDto | undefined,
): PresetOverlayBundleDto {
  return {
    presetId: base.presetId,
    presetName: projectBundle?.presetName ?? globalBundle?.presetName ?? base.presetName,
    plan: mergeModeOverlays("plan", base.plan ?? base.write, globalBundle?.plan, projectBundle?.plan),
    write: mergeModeOverlays("write", base.write, globalBundle?.write, projectBundle?.write),
    tavern: mergeModeOverlays("tavern", base.tavern, globalBundle?.tavern, projectBundle?.tavern),
    build: mergeModeOverlays("build", base.build ?? base.write, globalBundle?.build, projectBundle?.build),
  }
}

function effectiveStyleOverridesForMode(
  sidecar: WorkspaceOverlaySidecar,
  globalSidecar: WorkspaceOverlaySidecar,
  bundle: PresetOverlayBundleDto | null,
  mode: OverlayProfileMode,
): Record<string, boolean> {
  return {
    ...globalSidecar.styleSectionOverrides,
    ...sidecar.styleSectionOverrides,
    ...(bundle?.[mode]?.styleSectionOverrides ?? {}),
  }
}

export async function getStorySwitches(options?: {
  readonly dir?: string
  readonly presetId?: string
}): Promise<SwitchesStateResponse> {
  const dir = resolveWorkspaceDir(options?.dir)
  const sidecar = readOverlaySidecar(dir)
  const globalSidecar = readGlobalOverlaySidecar()
  const hasGlobalDefault = fs.existsSync(globalOverlaySidecarPath())
  const availablePresets = listAvailablePresets(dir)
  const loadedPreset = loadWorkspacePreset(dir, options?.presetId)
  const loreEntries = loadWorkspaceLorebookEntries(dir)
  const greetings = loadWorkspaceGreetings(dir)
  const styleGuide = loadWorkspaceStyleGuide(dir)

  let overlay: PresetOverlayBundleDto | null = null
  if (loadedPreset) {
    const defaultBundle = buildDefaultOverlayBundle(
      loadedPreset.presetId,
      loadedPreset.presetName,
      loadedPreset.rawDoc,
    )
    const globalBundle = globalSidecar.overlaysByPreset[loadedPreset.presetId]
    const projectBundle = sidecar.overlaysByPreset[loadedPreset.presetId]
    overlay =
      globalBundle || projectBundle
        ? mergePresetOverlayBundles(defaultBundle, globalBundle, projectBundle)
        : defaultBundle
  }

  const activeMode = sidecar.activeOverlayMode
  const mergedWorldbookOverrides: Record<string, boolean> = {
    ...globalSidecar.worldbookOverrides,
    ...sidecar.worldbookOverrides,
    ...(overlay?.[activeMode]?.worldbookOverrides ?? {}),
  }
  const worldbookGroups = mapSwitchGroupsToDto(detectSwitchGroups(loreEntries), mergedWorldbookOverrides)
  const styleOverrides = effectiveStyleOverridesForMode(sidecar, globalSidecar, overlay, activeMode)
  const styleSections: StyleGuideSectionDto[] = styleGuide
    ? filterStyleGuideSections(parseStyleGuideMarkdown(styleGuide.markdown), styleOverrides).sections.map((s) => ({
        id: s.id,
        heading: s.heading,
        isPreamble: s.isPreamble,
        content: s.content,
        enabled: s.enabled,
      }))
    : []

  return {
    dir,
    activeOverlayMode: activeMode,
    ...(loadedPreset ? { preset: loadedPreset.dto } : {}),
    overlay,
    worldbookGroups,
    worldbookOverrides: mergedWorldbookOverrides,
    styleSections,
    ...(styleGuide ? { styleGuidePath: styleGuide.path } : {}),
    availablePresets,
    hasGlobalDefault,
    greetings,
    selectedGreetingIndex: sidecar.selectedGreetingIndex,
    updatedAt: sidecar.updatedAt,
  }
}

export async function updateStorySwitchOverlay(
  request: UpdateSwitchOverlayRequest,
): Promise<SwitchesStateResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const writeToGlobal = request.scope === "global"
  const targetSidecar = writeToGlobal ? readGlobalOverlaySidecar() : readOverlaySidecar(dir)
  const projectSidecar = writeToGlobal ? readOverlaySidecar(dir) : targetSidecar
  const loadedPreset = loadWorkspacePreset(dir, request.presetId)

  if (!writeToGlobal) {
    if (request.mode) {
      targetSidecar.activeOverlayMode = request.mode
    }
    if (typeof request.selectedGreetingIndex === "number" && request.selectedGreetingIndex >= 0) {
      targetSidecar.selectedGreetingIndex = Math.floor(request.selectedGreetingIndex)
    }
  }

  const targetMode: OverlayProfileMode = request.mode ?? projectSidecar.activeOverlayMode
  const targetPresetId = request.presetId ?? loadedPreset?.presetId

  if (request.resetToDefaults) {
    if (targetPresetId) {
      if (request.mode && targetSidecar.overlaysByPreset[targetPresetId]) {
        const defaultBundle = loadedPreset
          ? buildDefaultOverlayBundle(targetPresetId, loadedPreset.presetName, loadedPreset.rawDoc)
          : normalizePresetBundle(targetPresetId, undefined)
        targetSidecar.overlaysByPreset[targetPresetId] = {
          ...normalizePresetBundle(targetPresetId, targetSidecar.overlaysByPreset[targetPresetId]),
          [targetMode]: defaultBundle[targetMode]!,
        }
      } else {
        delete targetSidecar.overlaysByPreset[targetPresetId]
      }
    }
    if (!request.mode) {
      targetSidecar.worldbookOverrides = {}
      targetSidecar.styleSectionOverrides = {}
    }
  } else {
    if (request.worldbookOverrides) {
      targetSidecar.worldbookOverrides = request.replace
        ? { ...request.worldbookOverrides }
        : { ...targetSidecar.worldbookOverrides, ...request.worldbookOverrides }
    }
    if (request.styleSectionOverrides) {
      targetSidecar.styleSectionOverrides = request.replace
        ? { ...request.styleSectionOverrides }
        : { ...targetSidecar.styleSectionOverrides, ...request.styleSectionOverrides }
    }

    if (
      targetPresetId &&
      (request.promptOverrides ||
        request.regexOverrides ||
        request.worldbookOverrides ||
        request.styleSectionOverrides)
    ) {
      const existingRaw = targetSidecar.overlaysByPreset[targetPresetId]
      const baseBundle = existingRaw
        ? normalizePresetBundle(targetPresetId, existingRaw)
        : loadedPreset
          ? buildDefaultOverlayBundle(targetPresetId, loadedPreset.presetName, loadedPreset.rawDoc)
          : normalizePresetBundle(targetPresetId, undefined)

      const prevModeOverlay = baseBundle[targetMode] ?? cloneModeOverlay(targetMode)
      const nextModeOverlay: ModeSwitchOverlayDto = {
        mode: targetMode,
        promptOverrides: request.promptOverrides
          ? request.replace
            ? { ...request.promptOverrides }
            : { ...prevModeOverlay.promptOverrides, ...request.promptOverrides }
          : prevModeOverlay.promptOverrides,
        regexOverrides: request.regexOverrides
          ? request.replace
            ? { ...request.regexOverrides }
            : { ...prevModeOverlay.regexOverrides, ...request.regexOverrides }
          : prevModeOverlay.regexOverrides,
        ...(request.worldbookOverrides || prevModeOverlay.worldbookOverrides
          ? {
              worldbookOverrides: request.worldbookOverrides
                ? request.replace
                  ? { ...request.worldbookOverrides }
                  : { ...(prevModeOverlay.worldbookOverrides ?? {}), ...request.worldbookOverrides }
                : prevModeOverlay.worldbookOverrides,
            }
          : {}),
        ...(request.styleSectionOverrides || prevModeOverlay.styleSectionOverrides
          ? {
              styleSectionOverrides: request.styleSectionOverrides
                ? request.replace
                  ? { ...request.styleSectionOverrides }
                  : { ...(prevModeOverlay.styleSectionOverrides ?? {}), ...request.styleSectionOverrides }
                : prevModeOverlay.styleSectionOverrides,
            }
          : {}),
        updatedAt: Date.now(),
      }

      targetSidecar.overlaysByPreset[targetPresetId] = {
        ...baseBundle,
        [targetMode]: nextModeOverlay,
      }
    }
  }

  if (writeToGlobal) {
    writeGlobalOverlaySidecar(targetSidecar)
  } else {
    writeOverlaySidecar(dir, targetSidecar)
  }

  openTropeEventHub.emit({
    type: "opentrope.switches.updated",
    dir,
    reason: writeToGlobal ? "global-overlay-updated" : "overlay-updated",
    payload: {
      activeOverlayMode: projectSidecar.activeOverlayMode,
      presetId: targetPresetId,
      selectedGreetingIndex: projectSidecar.selectedGreetingIndex,
      scope: writeToGlobal ? "global" : "project",
    },
  })

  return getStorySwitches({ dir, presetId: targetPresetId })
}

// ---------------------------------------------------------------------------
// Workspace Runtime Context Helper (consumed by OpenTropeStoryPlugin)
// ---------------------------------------------------------------------------

export function loadWorkspaceRuntimeAssets(
  dir: string,
  options?: {
    readonly mode?: OverlayProfileMode
    readonly bindingOverlay?: PresetBindingLike["overlay"]
    readonly presetId?: string
  },
): {
  readonly dir: string
  readonly activeBranchId: string
  readonly activeMode: PrimaryMode
  readonly presetPath?: string
  readonly preset?: TavernPresetDocument
  readonly presetId?: string
  readonly overlayOverride?: PresetOverlayConfig
  readonly characterCard: CharacterCardV3 | null
  readonly protagonistCard: CharacterCardV3 | null
  readonly lorebookEntries: CharacterBookEntry[]
  readonly styleGuideMarkdown?: string
  readonly styleGuidePath?: string
  readonly chatHistoryHint?: ChatMessage[]
} {
  const resolved = resolveWorkspaceDir(dir)
  const session = readSessionSidecar(resolved)
  const overlaySidecar = readOverlaySidecar(resolved)
  const globalSidecar = readGlobalOverlaySidecar()
  const loadedPreset = loadWorkspacePreset(resolved, options?.presetId)
  const { characterCard, protagonistCard } = loadWorkspaceCards(resolved)
  const rawLoreEntries = loadWorkspaceLorebookEntries(resolved)
  const styleGuide = loadWorkspaceStyleGuide(resolved)

  const profileMode: OverlayProfileMode = options?.mode ?? session.mode
  const presetKey = loadedPreset?.presetId
  const globalModeProfile = presetKey ? globalSidecar.overlaysByPreset[presetKey]?.[profileMode] : undefined
  const projectModeProfile = presetKey ? overlaySidecar.overlaysByPreset[presetKey]?.[profileMode] : undefined
  const bindingPromptOverrides = options?.bindingOverlay?.[profileMode]

  // Layering order: global default -> preset_bindings[].overlay -> project .opentrope/overlays.json
  const promptOverrides: Record<string, boolean> = {
    ...(globalModeProfile?.promptOverrides ?? {}),
    ...(bindingPromptOverrides ?? {}),
    ...(projectModeProfile?.promptOverrides ?? {}),
  }
  const regexOverrides: Record<string, boolean> = {
    ...(globalModeProfile?.regexOverrides ?? {}),
    ...(projectModeProfile?.regexOverrides ?? {}),
  }
  const worldbookOverrides: Record<string, boolean> = {
    ...globalSidecar.worldbookOverrides,
    ...(globalModeProfile?.worldbookOverrides ?? {}),
    ...overlaySidecar.worldbookOverrides,
    ...(projectModeProfile?.worldbookOverrides ?? {}),
  }
  const styleSectionOverrides: Record<string, boolean> = {
    ...globalSidecar.styleSectionOverrides,
    ...(globalModeProfile?.styleSectionOverrides ?? {}),
    ...overlaySidecar.styleSectionOverrides,
    ...(projectModeProfile?.styleSectionOverrides ?? {}),
  }

  // Apply non-destructive worldbook switch overrides without mutating source .lorebook.json
  const lorebookEntries = rawLoreEntries.map((entry) => {
    const key = String(entry.uid ?? entry.id ?? "")
    if (key && Object.hasOwn(worldbookOverrides, key)) {
      return { ...entry, enabled: worldbookOverrides[key] }
    }
    return entry
  })

  const disableIdentifiers: string[] = []
  const enableIdentifiers: string[] = []
  for (const [id, enabled] of Object.entries(promptOverrides)) {
    if (enabled) enableIdentifiers.push(id)
    else disableIdentifiers.push(id)
  }

  const hasAnyOverrides =
    Object.keys(promptOverrides).length > 0 ||
    Object.keys(regexOverrides).length > 0 ||
    Object.keys(worldbookOverrides).length > 0 ||
    Object.keys(styleSectionOverrides).length > 0

  const overlayOverride: PresetOverlayConfig | undefined =
    loadedPreset || hasAnyOverrides
      ? {
          mode: profileMode,
          ...(disableIdentifiers.length > 0 ? { disableIdentifiers } : {}),
          ...(enableIdentifiers.length > 0 ? { enableIdentifiers } : {}),
          ...(Object.keys(promptOverrides).length > 0 ? { promptOverrides } : {}),
          ...(Object.keys(regexOverrides).length > 0 ? { regexOverrides } : {}),
          ...(Object.keys(worldbookOverrides).length > 0 ? { worldbookOverrides } : {}),
          ...(Object.keys(styleSectionOverrides).length > 0 ? { styleSectionOverrides } : {}),
        }
      : undefined

  return {
    dir: resolved,
    activeBranchId: session.activeBranchId,
    activeMode: session.mode,
    ...(loadedPreset
      ? { presetPath: loadedPreset.presetPath, preset: loadedPreset.rawDoc, presetId: loadedPreset.presetId }
      : {}),
    ...(overlayOverride ? { overlayOverride } : {}),
    characterCard,
    protagonistCard,
    lorebookEntries,
    ...(styleGuide ? { styleGuideMarkdown: styleGuide.markdown, styleGuidePath: styleGuide.path } : {}),
  }
}
