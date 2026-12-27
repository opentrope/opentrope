export * as OpenTropeRoutes from "./opentrope"

import { Credential } from "@opencode/core/credential"
import { createConfigStoreCredentialHooks } from "@opencode/core/opentrope/config-store"
import {
  OPENTROPE_ENDPOINTS,
  openTropeEventHub,
  initStoryWorkspace,
  importStoryCards,
  importStoryPreset,
  importStoryChat,
  importStoryManuscript,
  exportStoryCard,
  packStoryWorkspace,
  unpackStoryWorkspace,
  getStoryState,
  patchStoryVariables,
  setStoryMode,
  getStoryOutline,
  getStoryBranches,
  forkStoryBranch,
  switchStoryBranch,
  swipeStoryFloor,
  rollbackStoryBranch,
  distillStoryFloors,
  polishStoryFloors,
  mergeStoryBranch,
  getStorySwitches,
  updateStorySwitchOverlay,
  listConfiguredProviders,
  upsertConfiguredProvider,
  migratePlaintextProviderKeys,
  deleteConfiguredProvider,
  probeProviderEndpoint,
  getConfiguredSlots,
  updateConfiguredSlots,
  listConfiguredPresetBindings,
  upsertConfiguredPresetBinding,
  deleteConfiguredPresetBinding,
  getOpenTropeSettings,
  updateOpenTropeSettings,
  getManuscriptFile,
  saveManuscriptFile,
  restoreManuscriptHistory,
  checkManuscriptContent,
  listWorkspaceAssets,
  getCardAsset,
  saveCardAsset,
  deleteCardAsset,
  getLorebookAsset,
  saveLorebookAsset,
  deleteLorebookAsset,
  validateWorkspaceAsset,
  type DeleteCardAssetRequest,
  type DeleteLorebookAssetRequest,
  type DistillFloorsRequest,
  type ExportCardRequest,
  type ForkBranchRequest,
  type ImportCardRequest,
  type ImportChatRequest,
  type ImportManuscriptRequest,
  type ImportPresetRequest,
  type InitWorkspaceRequest,
  type ManuscriptCheckRequest,
  type MergeBranchRequest,
  type MigratePlaintextProvidersRequest,
  type OpenTropeSseEvent,
  type PackWorkspaceRequest,
  type PatchVariablesRequest,
  type PolishFloorsRequest,
  type RestoreManuscriptHistoryRequest,
  type RollbackBranchRequest,
  type SaveCardAssetRequest,
  type SaveLorebookAssetRequest,
  type SaveManuscriptFileRequest,
  type SetStoryModeRequest,
  type SwipeFloorRequest,
  type SwitchBranchRequest,
  type UnpackWorkspaceRequest,
  type UpdateSwitchOverlayRequest,
  type UpsertConfigProviderRequest,
  type DeleteConfigProviderRequest,
  type ProbeProviderRequest,
  type UpdateConfigSlotsRequest,
  type UpsertPresetBindingRequest,
  type DeletePresetBindingRequest,
  type UpdateConfigSettingsRequest,
  type ValidateAssetRequest,
} from "@opencode/core/opentrope"
import { Integration } from "@opencode/schema/integration"
import { Effect, Option, Queue, Stream } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import path from "node:path"
import { ServerAuth } from "../auth"
import { authorizedRequest, unauthorizedResponse } from "../middleware/authorization"

// Re-export the complete OpenTrope contract, HTTP/SSE client, and standalone service API
// so CLI (`@opencode/cli`) and server consumers share one exact boundary without importing `@opencode/core` directly.
export {
  OPENTROPE_API_PREFIX,
  OPENTROPE_ENDPOINTS,
  OpenTropeApiError,
  OpenTropeEventHub,
  openTropeEventHub,
  emitOpenTropeEvent,
  createOpenTropeClient,
  parseSseEventFrame,
  scanStoryWorkspaceOutline,
  initStoryWorkspace,
  importStoryCards,
  importStoryPreset,
  importStoryChat,
  importStoryManuscript,
  exportStoryCard,
  packStoryWorkspace,
  unpackStoryWorkspace,
  getStoryState,
  patchStoryVariables,
  setStoryMode,
  getStoryOutline,
  getStoryBranches,
  forkStoryBranch,
  switchStoryBranch,
  swipeStoryFloor,
  rollbackStoryBranch,
  distillStoryFloors,
  polishStoryFloors,
  mergeStoryBranch,
  getStorySwitches,
  updateStorySwitchOverlay,
  listConfiguredProviders,
  upsertConfiguredProvider,
  migratePlaintextProviderKeys,
  deleteConfiguredProvider,
  probeProviderEndpoint,
  getConfiguredSlots,
  updateConfiguredSlots,
  listConfiguredPresetBindings,
  upsertConfiguredPresetBinding,
  deleteConfiguredPresetBinding,
  getOpenTropeSettings,
  updateOpenTropeSettings,
  getManuscriptFile,
  saveManuscriptFile,
  restoreManuscriptHistory,
  checkManuscriptContent,
  listWorkspaceAssets,
  getCardAsset,
  saveCardAsset,
  deleteCardAsset,
  getLorebookAsset,
  saveLorebookAsset,
  deleteLorebookAsset,
  validateWorkspaceAsset,
  type OpenTropeBookFormat,
  type OverlayProfileMode,
  type JsonPatchOperationDto,
  type GreetingOptionDto,
  type WorldbookSwitchOptionDto,
  type WorldbookSwitchGroupDto,
  type PresetPromptBlockDto,
  type PresetRegexScriptDto,
  type PresetDefinitionDto,
  type StyleGuideSectionDto,
  type PresetFileEntryDto,
  type ModeSwitchOverlayDto,
  type PresetOverlayBundleDto,
  type StoryTreeCategoryDto,
  type StoryAssetBadgeDto,
  type StoryTreeEntryDto,
  type StoryWorkspaceSummaryDto,
  type VariableDiffEntryDto,
  type BranchDagNodeKindDto,
  type BranchDagNodeDto,
  type FloorMessageDto,
  type StoryBranchDto,
  type ChapterSnapshotDto,
  type StorySummaryItemDto,
  type InitWorkspaceRequest,
  type InitWorkspaceResponse,
  type ImportCardFileInput,
  type ImportCardRequest,
  type ImportedCardSummary,
  type ImportCardResponse,
  type ImportPresetRequest,
  type ImportPresetResponse,
  type ImportChatRequest,
  type ImportChatResponse,
  type ImportManuscriptFileInput,
  type ImportManuscriptRequest,
  type ImportManuscriptChapterDto,
  type ImportManuscriptResponse,
  type ExportCardRequest,
  type ExportCardResponse,
  type PackLevelDto,
  type PackManifestFileDto,
  type PackManifestDto,
  type PackWorkspaceRequest,
  type PackWorkspaceResponse,
  type UnpackWorkspaceLimitsDto,
  type UnpackWorkspaceRequest,
  type UnpackWorkspaceResponse,
  type StoryStateSnapshotResponse,
  type PatchVariablesRequest,
  type PatchVariablesResponse,
  type SetStoryModeRequest,
  type SetStoryModeResponse,
  type StoryOutlineResponse,
  type BranchesStateResponse,
  type ForkBranchRequest,
  type ForkBranchResponse,
  type SwitchBranchRequest,
  type SwitchBranchResponse,
  type SwipeFloorRequest,
  type SwipeFloorResponse,
  type RollbackBranchRequest,
  type RollbackBranchResponse,
  type DistillFloorsRequest,
  type DistillFloorsResponse,
  type PolishFloorsRequest,
  type PolishFloorsResponse,
  type MergeBranchStrategyInput,
  type MergeBranchRequest,
  type MergeBranchResponse,
  type SwitchesStateResponse,
  type UpdateSwitchOverlayRequest,
  type ConfigWriteScope,
  type GatewayProtocolDto,
  type BuildPresetModeDto,
  type LocaleDto,
  type SettlementModeDto,
  type ConfiguredProviderModelDto,
  type ConfiguredProviderEntryDto,
  type GatewayTemplateSummaryDto,
  type PlaintextKeyProviderNoticeDto,
  type ConfigProvidersResponse,
  type MigratePlaintextProvidersRequest,
  type MigratedProviderKeyItemDto,
  type MigratePlaintextProvidersResponse,
  type UpsertConfigProviderRequest,
  type DeleteConfigProviderRequest,
  type ProbeProviderRequest,
  type ProbeProviderResponse,
  type ModelSlotsDto,
  type ResolvedAgentSlotPreviewDto,
  type ConfigSlotsResponse,
  type UpdateConfigSlotsRequest,
  type PresetBindingConfigDto,
  type ScopedPresetBindingEntryDto,
  type ConfigPresetBindingsResponse,
  type UpsertPresetBindingRequest,
  type DeletePresetBindingRequest,
  type OpenTropeSettingsDto,
  type ConfigSettingsResponse,
  type UpdateConfigSettingsRequest,
  type ManuscriptStatsDto,
  type ManuscriptOutlineOptionDto,
  type ManuscriptHistoryEntryDto,
  type GetManuscriptFileResponse,
  type SaveManuscriptFileRequest,
  type SaveManuscriptFileSuccessResponse,
  type SaveManuscriptFileConflictResponse,
  type SaveManuscriptFileResponse,
  type RestoreManuscriptHistoryRequest,
  type RestoreManuscriptHistoryResponse,
  type ManuscriptDiagnosticSourceDto,
  type ManuscriptDiagnosticSeverityDto,
  type ManuscriptDiagnosticDto,
  type ManuscriptCheckRequest,
  type ManuscriptCheckResponse,
  type WorkspaceAssetKindDto,
  type WorkspaceAssetSummaryDto,
  type WorkspaceAssetsResponse,
  type CardRegexScriptDto,
  type LorebookEntryDto,
  type LorebookDocumentDto,
  type CardDocumentDto,
  type GetCardAssetResponse,
  type SaveCardAssetRequest,
  type SaveCardAssetResponse,
  type DeleteCardAssetRequest,
  type DeleteCardAssetResponse,
  type GetLorebookAssetResponse,
  type SaveLorebookAssetRequest,
  type SaveLorebookAssetResponse,
  type DeleteLorebookAssetRequest,
  type DeleteLorebookAssetResponse,
  type ValidateRegexAssetRequest,
  type ValidateEjsAssetRequest,
  type ValidateAssetRequest,
  type ValidateRegexAssetResponse,
  type ValidateEjsAssetResponse,
  type ValidateAssetResponse,
  type OpenTropeSseEventType,
  type OpenTropeSseEvent,
  type OpenTropeErrorBody,
  type OpenTropeClientOptions,
  type OpenTropeEventSubscription,
  type OpenTropeClient,
  type OpenTropeEventListener,
} from "@opencode/core/opentrope"

function parseSearchParams(url: string): URLSearchParams {
  const queryStart = url.indexOf("?")
  if (queryStart === -1) return new URLSearchParams()
  const hashStart = url.indexOf("#", queryStart + 1)
  return new URLSearchParams(hashStart === -1 ? url.slice(queryStart + 1) : url.slice(queryStart + 1, hashStart))
}

function queryDir(params: URLSearchParams): string | undefined {
  return params.get("dir") ?? params.get("directory") ?? undefined
}

function formatSseFrame(event: OpenTropeSseEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
}

function errorStatusCode(error: unknown): number {
  const msg = error instanceof Error ? error.message : String(error)
  if (/not found/i.test(msg)) return 404
  if (/requires|must provide|must reside|must end|must not|invalid|cannot|empty|escapes|not allowed|disallowed|exceeds|unsupported/i.test(msg)) {
    return 400
  }
  return 500
}

function errorJsonResponse(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return HttpServerResponse.jsonUnsafe({ ok: false, error: message }, { status: errorStatusCode(error) })
}

function readJsonBody<T extends Record<string, unknown>>(
  request: HttpServerRequest.HttpServerRequest,
): Effect.Effect<T, Error> {
  return request.text.pipe(
    Effect.mapError((err) => (err instanceof Error ? err : new Error(String(err)))),
    Effect.flatMap((raw) => {
      if (!raw.trim()) return Effect.succeed({} as T)
      return Effect.try({
        try: () => JSON.parse(raw) as T,
        catch: (err) => new Error(`Invalid JSON body: ${err instanceof Error ? err.message : String(err)}`),
      })
    }),
  )
}

function withAuth(
  auth: ServerAuth.Info,
  handler: (request: HttpServerRequest.HttpServerRequest) => Effect.Effect<HttpServerResponse.HttpServerResponse, never>,
) {
  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest
    if (ServerAuth.required(auth) && !(yield* authorizedRequest(request, auth))) {
      return unauthorizedResponse(request)
    }
    return yield* handler(request)
  })
}

function jsonBodyRoute<Req extends { readonly dir?: string }, Res>(
  auth: ServerAuth.Info,
  fn: (req: Req, params: URLSearchParams) => Promise<Res>,
) {
  return withAuth(auth, (request) =>
    Effect.gen(function* () {
      const params = parseSearchParams(request.url)
      const parsed = yield* readJsonBody<Record<string, unknown>>(request).pipe(
        Effect.map((body) => ({ ok: true as const, body })),
        Effect.catch((err) => Effect.succeed({ ok: false as const, error: err })),
      )
      if (!parsed.ok) return errorJsonResponse(parsed.error)
      const fallbackDir = queryDir(params)
      const payload = (
        parsed.body.dir === undefined && fallbackDir ? { ...parsed.body, dir: fallbackDir } : parsed.body
      ) as unknown as Req
      const result = yield* Effect.tryPromise({
        try: () => fn(payload, params),
        catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      }).pipe(
        Effect.map((data) => ({ ok: true as const, data })),
        Effect.catch((err) => Effect.succeed({ ok: false as const, error: err })),
      )
      if (!result.ok) return errorJsonResponse(result.error)
      const data = result.data
      if (data && typeof data === "object" && (data as { conflict?: unknown }).conflict === true) {
        return HttpServerResponse.jsonUnsafe(data, { status: 409 })
      }
      return HttpServerResponse.jsonUnsafe(data)
    }),
  )
}

function jsonPostRoute<Req extends { readonly dir?: string }, Res>(
  auth: ServerAuth.Info,
  fn: (req: Req) => Promise<Res>,
) {
  return jsonBodyRoute<Req, Res>(auth, (req) => fn(req))
}

function jsonGetRoute<Res>(
  auth: ServerAuth.Info,
  fn: (params: URLSearchParams) => Promise<Res>,
) {
  return withAuth(auth, (request) =>
    Effect.gen(function* () {
      const params = parseSearchParams(request.url)
      const result = yield* Effect.tryPromise({
        try: () => fn(params),
        catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      }).pipe(
        Effect.map((data) => ({ ok: true as const, data })),
        Effect.catch((err) => Effect.succeed({ ok: false as const, error: err })),
      )
      if (!result.ok) return errorJsonResponse(result.error)
      const data = result.data
      if (data && typeof data === "object" && (data as { conflict?: unknown }).conflict === true) {
        return HttpServerResponse.jsonUnsafe(data, { status: 409 })
      }
      return HttpServerResponse.jsonUnsafe(data)
    }),
  )
}

function sseEventsRoute(auth: ServerAuth.Info) {
  return withAuth(auth, (request) =>
    Effect.sync(() => {
      const params = parseSearchParams(request.url)
      const filterDir = queryDir(params)
      const resolvedDir = path.resolve(filterDir || process.cwd())

      const eventStream = Stream.unwrap(
        Effect.gen(function* () {
          const queue = yield* Effect.acquireRelease(
            Queue.dropping<string>(512),
            (q) => Queue.shutdown(q).pipe(Effect.asVoid),
          )
          const unsubscribe = openTropeEventHub.subscribe(
            (event) => {
              Queue.offerUnsafe(queue, formatSseFrame(event))
            },
            filterDir,
          )
          yield* Effect.addFinalizer(() => Effect.sync(unsubscribe))

          const connectedFrame = formatSseFrame({
            type: "opentrope.connected",
            dir: resolvedDir,
            seq: 0,
            timestamp: new Date().toISOString(),
          })
          return Stream.make(connectedFrame).pipe(Stream.concat(Stream.fromQueue(queue)))
        }),
      )

      const heartbeat = Stream.tick("15 seconds").pipe(Stream.map(() => ": heartbeat\n\n"))
      return HttpServerResponse.stream(
        eventStream.pipe(Stream.merge(heartbeat, { haltStrategy: "left" }), Stream.encodeText),
        {
          contentType: "text/event-stream",
          headers: {
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            "X-Content-Type-Options": "nosniff",
          },
        },
      )
    }),
  )
}

/**
 * Effect `HttpRouter` Layer mounting all `/api/experimental/opentrope/*` HTTP + SSE routes
 * without mutating the stable `@opencode/protocol` OpenAPI contract.
 */
export const layer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const auth = yield* ServerAuth.Config
    const credentials = Option.getOrUndefined(yield* Effect.serviceOption(Credential.Service))
    const credentialHooks = credentials ? createConfigStoreCredentialHooks(credentials) : undefined

    yield* router.add("POST", OPENTROPE_ENDPOINTS.init, jsonPostRoute<InitWorkspaceRequest, unknown>(auth, initStoryWorkspace))
    yield* router.add("POST", OPENTROPE_ENDPOINTS.importCard, jsonPostRoute<ImportCardRequest, unknown>(auth, importStoryCards))
    yield* router.add("POST", OPENTROPE_ENDPOINTS.importPreset, jsonPostRoute<ImportPresetRequest, unknown>(auth, importStoryPreset))
    yield* router.add("POST", OPENTROPE_ENDPOINTS.importChat, jsonPostRoute<ImportChatRequest, unknown>(auth, importStoryChat))
    yield* router.add(
      "POST",
      OPENTROPE_ENDPOINTS.importManuscript,
      jsonPostRoute<ImportManuscriptRequest, unknown>(auth, importStoryManuscript),
    )
    yield* router.add("POST", OPENTROPE_ENDPOINTS.exportCard, jsonPostRoute<ExportCardRequest, unknown>(auth, exportStoryCard))
    yield* router.add("POST", OPENTROPE_ENDPOINTS.pack, jsonPostRoute<PackWorkspaceRequest, unknown>(auth, packStoryWorkspace))
    yield* router.add(
      "POST",
      OPENTROPE_ENDPOINTS.unpack,
      jsonPostRoute<UnpackWorkspaceRequest, unknown>(auth, (req) => unpackStoryWorkspace(req)),
    )

    yield* router.add(
      "GET",
      OPENTROPE_ENDPOINTS.state,
      jsonGetRoute(auth, (params) => getStoryState({ dir: queryDir(params), branch: params.get("branch") ?? undefined })),
    )
    yield* router.add(
      "POST",
      OPENTROPE_ENDPOINTS.stateVariablesPatch,
      jsonPostRoute<PatchVariablesRequest, unknown>(auth, patchStoryVariables),
    )
    yield* router.add("POST", OPENTROPE_ENDPOINTS.mode, jsonPostRoute<SetStoryModeRequest, unknown>(auth, setStoryMode))
    yield* router.add(
      "GET",
      OPENTROPE_ENDPOINTS.outline,
      jsonGetRoute(auth, (params) => getStoryOutline({ dir: queryDir(params) })),
    )

    yield* router.add(
      "GET",
      OPENTROPE_ENDPOINTS.branches,
      jsonGetRoute(auth, (params) =>
        getStoryBranches({ dir: queryDir(params), branch: params.get("branch") ?? undefined }),
      ),
    )
    yield* router.add("POST", OPENTROPE_ENDPOINTS.branchFork, jsonPostRoute<ForkBranchRequest, unknown>(auth, forkStoryBranch))
    yield* router.add("POST", OPENTROPE_ENDPOINTS.branchSwitch, jsonPostRoute<SwitchBranchRequest, unknown>(auth, switchStoryBranch))
    yield* router.add("POST", OPENTROPE_ENDPOINTS.branchSwipe, jsonPostRoute<SwipeFloorRequest, unknown>(auth, swipeStoryFloor))
    yield* router.add("POST", OPENTROPE_ENDPOINTS.branchRollback, jsonPostRoute<RollbackBranchRequest, unknown>(auth, rollbackStoryBranch))
    yield* router.add("POST", OPENTROPE_ENDPOINTS.branchDistill, jsonPostRoute<DistillFloorsRequest, unknown>(auth, distillStoryFloors))
    yield* router.add("POST", OPENTROPE_ENDPOINTS.branchPolish, jsonPostRoute<PolishFloorsRequest, unknown>(auth, polishStoryFloors))
    yield* router.add("POST", OPENTROPE_ENDPOINTS.branchMerge, jsonPostRoute<MergeBranchRequest, unknown>(auth, mergeStoryBranch))

    yield* router.add(
      "GET",
      OPENTROPE_ENDPOINTS.switches,
      jsonGetRoute(auth, (params) =>
        getStorySwitches({ dir: queryDir(params), presetId: params.get("presetId") ?? undefined }),
      ),
    )
    yield* router.add(
      "POST",
      OPENTROPE_ENDPOINTS.switchesOverlay,
      jsonPostRoute<UpdateSwitchOverlayRequest, unknown>(auth, updateStorySwitchOverlay),
    )

    yield* router.add(
      "GET",
      OPENTROPE_ENDPOINTS.configProviders,
      jsonGetRoute(auth, (params) => listConfiguredProviders({ dir: queryDir(params), credentials: credentialHooks })),
    )
    yield* router.add(
      "PUT",
      OPENTROPE_ENDPOINTS.configProviders,
      jsonPostRoute<UpsertConfigProviderRequest, unknown>(auth, (req) =>
        upsertConfiguredProvider(req, { credentials: credentialHooks }),
      ),
    )
    yield* router.add(
      "DELETE",
      OPENTROPE_ENDPOINTS.configProviders,
      jsonBodyRoute<Partial<DeleteConfigProviderRequest> & { readonly dir?: string }, unknown>(auth, (body, params) =>
        deleteConfiguredProvider(
          {
            dir: body.dir ?? queryDir(params),
            scope: body.scope ?? (params.get("scope") === "project" ? "project" : "global"),
            id: body.id ?? params.get("id") ?? "",
          },
          { credentials: credentialHooks },
        ),
      ),
    )
    yield* router.add(
      "POST",
      OPENTROPE_ENDPOINTS.configProvidersProbe,
      jsonPostRoute<ProbeProviderRequest, unknown>(auth, (req) =>
        probeProviderEndpoint(req, undefined, { credentials: credentialHooks }),
      ),
    )
    yield* router.add(
      "POST",
      OPENTROPE_ENDPOINTS.configProvidersMigrate,
      jsonPostRoute<MigratePlaintextProvidersRequest, unknown>(auth, (req) =>
        migratePlaintextProviderKeys(req, {
          ...(credentials
            ? {
                storeCredential: async ({ providerId, apiKey, baseURL, protocol }) => {
                  const metadata: Record<string, unknown> = {
                    ...(baseURL ? { baseURL } : {}),
                    ...(protocol ? { protocol } : {}),
                  }
                  await Effect.runPromise(
                    credentials.create({
                      integrationID: Integration.ID.make(providerId),
                      label: "migrated-from-config",
                      value: Credential.Key.make({
                        type: "key",
                        key: apiKey,
                        ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
                      }),
                      activate: true,
                    }),
                  )
                },
              }
            : {}),
        }),
      ),
    )

    yield* router.add(
      "GET",
      OPENTROPE_ENDPOINTS.configSlots,
      jsonGetRoute(auth, (params) => getConfiguredSlots({ dir: queryDir(params) })),
    )
    yield* router.add(
      "PUT",
      OPENTROPE_ENDPOINTS.configSlots,
      jsonPostRoute<UpdateConfigSlotsRequest, unknown>(auth, updateConfiguredSlots),
    )

    yield* router.add(
      "GET",
      OPENTROPE_ENDPOINTS.configPresetBindings,
      jsonGetRoute(auth, (params) => listConfiguredPresetBindings({ dir: queryDir(params) })),
    )
    yield* router.add(
      "PUT",
      OPENTROPE_ENDPOINTS.configPresetBindings,
      jsonPostRoute<UpsertPresetBindingRequest, unknown>(auth, upsertConfiguredPresetBinding),
    )
    yield* router.add(
      "DELETE",
      OPENTROPE_ENDPOINTS.configPresetBindings,
      jsonBodyRoute<Partial<DeletePresetBindingRequest> & { readonly dir?: string }, unknown>(auth, (body, params) => {
        const rawIndex = body.index ?? (params.get("index") !== null ? Number(params.get("index")) : Number.NaN)
        return deleteConfiguredPresetBinding({
          dir: body.dir ?? queryDir(params),
          scope: body.scope ?? (params.get("scope") === "global" ? "global" : "project"),
          index: rawIndex,
        })
      }),
    )

    yield* router.add(
      "GET",
      OPENTROPE_ENDPOINTS.configSettings,
      jsonGetRoute(auth, (params) => getOpenTropeSettings({ dir: queryDir(params) })),
    )
    yield* router.add(
      "PUT",
      OPENTROPE_ENDPOINTS.configSettings,
      jsonPostRoute<UpdateConfigSettingsRequest, unknown>(auth, updateOpenTropeSettings),
    )

    // Manuscript Split Chapter Editor routes
    yield* router.add(
      "GET",
      OPENTROPE_ENDPOINTS.manuscriptFile,
      jsonGetRoute(auth, (params) =>
        getManuscriptFile({
          dir: queryDir(params),
          path: params.get("path") ?? "",
        }),
      ),
    )
    yield* router.add(
      "PUT",
      OPENTROPE_ENDPOINTS.manuscriptFile,
      jsonPostRoute<SaveManuscriptFileRequest, unknown>(auth, saveManuscriptFile),
    )
    yield* router.add(
      "POST",
      OPENTROPE_ENDPOINTS.manuscriptHistoryRestore,
      jsonPostRoute<RestoreManuscriptHistoryRequest, unknown>(auth, restoreManuscriptHistory),
    )
    yield* router.add(
      "POST",
      OPENTROPE_ENDPOINTS.manuscriptCheck,
      jsonPostRoute<ManuscriptCheckRequest, unknown>(auth, checkManuscriptContent),
    )

    // Visual Card & Lorebook Studio routes
    yield* router.add(
      "GET",
      OPENTROPE_ENDPOINTS.assets,
      jsonGetRoute(auth, (params) => listWorkspaceAssets({ dir: queryDir(params) })),
    )
    yield* router.add(
      "GET",
      OPENTROPE_ENDPOINTS.assetCard,
      jsonGetRoute(auth, (params) =>
        getCardAsset({
          dir: queryDir(params),
          path: params.get("path") ?? "",
        }),
      ),
    )
    yield* router.add(
      "PUT",
      OPENTROPE_ENDPOINTS.assetCard,
      jsonPostRoute<SaveCardAssetRequest, unknown>(auth, saveCardAsset),
    )
    yield* router.add(
      "DELETE",
      OPENTROPE_ENDPOINTS.assetCard,
      jsonBodyRoute<Partial<DeleteCardAssetRequest> & { readonly dir?: string }, unknown>(auth, (body, params) =>
        deleteCardAsset({
          dir: body.dir ?? queryDir(params),
          path: body.path ?? params.get("path") ?? "",
          deleteAvatar: body.deleteAvatar ?? params.get("deleteAvatar") === "true",
        }),
      ),
    )
    yield* router.add(
      "GET",
      OPENTROPE_ENDPOINTS.assetLorebook,
      jsonGetRoute(auth, (params) =>
        getLorebookAsset({
          dir: queryDir(params),
          path: params.get("path") ?? "",
        }),
      ),
    )
    yield* router.add(
      "PUT",
      OPENTROPE_ENDPOINTS.assetLorebook,
      jsonPostRoute<SaveLorebookAssetRequest, unknown>(auth, saveLorebookAsset),
    )
    yield* router.add(
      "DELETE",
      OPENTROPE_ENDPOINTS.assetLorebook,
      jsonBodyRoute<Partial<DeleteLorebookAssetRequest> & { readonly dir?: string }, unknown>(auth, (body, params) =>
        deleteLorebookAsset({
          dir: body.dir ?? queryDir(params),
          path: body.path ?? params.get("path") ?? "",
        }),
      ),
    )
    yield* router.add(
      "POST",
      OPENTROPE_ENDPOINTS.assetValidate,
      jsonPostRoute<ValidateAssetRequest, unknown>(auth, validateWorkspaceAsset),
    )

    yield* router.add("GET", OPENTROPE_ENDPOINTS.events, sseEventsRoute(auth))
  }),
)
