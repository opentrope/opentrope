/**
 * @opentrope/story-core — Dynamic Runtime Module & CLI Loader for Full-Chain E2E
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Dynamically imports the live `@opencode/core/opentrope`, `@opencode/server/routes/opentrope`,
 * and `@opencode/core/config/plugin/skill` modules at Bun runtime without introducing a
 * circular workspace dependency in `packages/story-core/package.json`.
 */

import * as path from "node:path"
import type { LlmStreamAdapter } from "../../src/types.ts"
import type { SubagentReviewRunner } from "../../src/modes/write-mode.ts"

export const REPO_ROOT = path.resolve(import.meta.dir, "../../../..")
export const CLI_BIN_PATH = path.join(REPO_ROOT, "packages/cli/bin/opentrope.cjs")

async function importWorkspaceModule<T>(relativeFromRepoRoot: string): Promise<T> {
  const absPath = path.join(REPO_ROOT, relativeFromRepoRoot)
  // Dynamic specifier prevents `packages/story-core` tsc --noEmit from pulling in @opencode/core's tsconfig graph
  const dynamicSpecifier = absPath
  return (await import(dynamicSpecifier)) as T
}

export interface CoreOpenTropeModule {
  readonly OpenTropeHooks: {
    register(id: string, handlers: Record<string, unknown>): () => void
    clear(): void
    list(): readonly string[]
    runTransformScopedPrompt(ctx: Record<string, unknown>): Promise<
      | {
          readonly applyPreset?: boolean
          readonly mode?: string
          readonly appendSystem?: readonly string[]
          readonly system?: readonly string[]
          readonly messages?: readonly unknown[]
          readonly activePresetBinding?: unknown
          readonly [key: string]: unknown
        }
      | undefined
    >
    runBeforeCreativeGeneration(ctx: Record<string, unknown>): Promise<
      | {
          readonly streamToDisk?: boolean
          readonly executionMode?: string
          readonly unmountHostTools?: boolean
          readonly stripTrailingPrefill?: boolean
          readonly [key: string]: unknown
        }
      | undefined
    >
    runOnTurnCompleted(ctx: Record<string, unknown>): Promise<
      | {
          readonly handled: boolean
          readonly branchId?: string
          readonly cleanedOutput?: string
          readonly userFloorNodeId?: string
          readonly assistantFloorNodeId?: string
          readonly settlementTrack?: "inline" | "logistics" | "off" | "noop"
          readonly appliedPatches?: number
          readonly summaryUpdated?: boolean
        }
      | undefined
    >
  }
  readonly setOpenTropeServiceLlmHooks: (hooks: {
    readonly llmStream?: LlmStreamAdapter
    readonly distillWithLlm?: (prompt: string) => Promise<string>
    readonly polishWithLlm?: (prompt: string) => Promise<string>
    readonly recastWithLlm?: (prompt: string) => Promise<string>
    readonly chapterExtractWithLlm?: (prompt: string, systemPrompt?: string) => Promise<string>
    readonly logisticsComplete?: (prompt: string) => Promise<string>
    readonly resolveSlotModel?: (slot: "main" | "planner" | "logistics") => string | undefined
  }) => void
  readonly waitForPendingSettlements: () => Promise<void>
  readonly PRIMARY_MODE_SPECS: Record<
    "plan" | "write" | "tavern",
    {
      readonly id: string
      readonly readOnlyGlobs: readonly string[]
      readonly writableGlobs: readonly string[]
      readonly supportsStreamToDisk: boolean
      readonly usesCowBranch: boolean
    }
  >
  readonly applyCreativeTurnToSessionContext: (
    sessionCtx: {
      system: Array<{ text: string }>
      messages: Array<{ role: string; content: unknown }>
      tools: Record<string, unknown>
      options: Record<string, unknown>
    },
    directive: Record<string, unknown>,
    streamConfig?: Record<string, unknown>,
  ) => void
  readonly createOpenTropeStoryHookHandlers: (options: {
    readonly getDirectory: () => string
    readonly getConfig?: () => unknown
  }) => {
    readonly transformScopedPrompt?: (ctx: Record<string, unknown>) => Promise<Record<string, unknown> | undefined>
    readonly beforeCreativeGeneration?: (ctx: Record<string, unknown>) => Promise<Record<string, unknown> | undefined>
    readonly onSubagentCompleted?: (ctx: Record<string, unknown>) => Promise<Record<string, unknown> | undefined>
  }
  readonly enrichSubagentCompletionReport: (
    report: {
      readonly notificationID: string
      readonly recovery: {
        readonly kind: "subagent"
        readonly parentSessionID: string
        readonly childSessionID: string
        readonly agent: string
        readonly description: string
      }
      readonly status: "completed" | "error" | "cancelled"
      readonly output?: string
      readonly error?: string
    },
    child?: {
      readonly agent?: string
      readonly location: { readonly directory: string }
      readonly model?: { readonly providerID: string; readonly id: string }
    },
  ) => Promise<{
    readonly notificationID: string
    readonly recovery: {
      readonly kind: "subagent"
      readonly parentSessionID: string
      readonly childSessionID: string
      readonly agent: string
      readonly description: string
    }
    readonly status: "completed" | "error" | "cancelled"
    readonly output?: string
    readonly error?: string
  }>
  readonly registerOpenTropeSubagents: (
    editor: {
      list: () => unknown[]
      get: (id: unknown) => unknown
      default: () => void
      update: (id: unknown, fn: (item: Record<string, unknown>) => void) => void
      remove: (id: unknown) => void
    },
    options?: {
      readonly otConfig?: Record<string, unknown>
      readonly defaultModel?: { readonly providerID: string; readonly model: string }
    },
  ) => void
  readonly mergeOpenTropeConfig: (entries: readonly unknown[]) => Record<string, unknown>
  readonly parseModelKey: (input: string, defaultProviderID?: string) => {
    readonly providerID: string
    readonly modelID: string
    readonly key: string
  }
  readonly formatModelKey: (providerID: string, modelID: string) => string
  readonly normalizeProtocolBaseURL: (rawBaseURL: string, protocol: string) => string
  readonly createOpenCodeLlmAdapter: (options: {
    readonly providers?: Record<
      string,
      {
        readonly protocol: "openai-compatible" | "openai-responses" | "google" | "anthropic"
        readonly baseURL: string
        readonly apiKey?: string
        readonly headers?: Record<string, string>
      }
    >
    readonly slots?: {
      readonly main?: string
      readonly planner?: string
      readonly logistics?: string
    }
    readonly retry?: {
      readonly maxRetries?: number
      readonly baseDelayMs?: number
      readonly maxDelayMs?: number
      readonly jitterRatio?: number
      readonly retryOnEmptyStream?: boolean
      readonly sleep?: (ms: number) => Promise<void>
      readonly onRetry?: (info: {
        readonly attempt: number
        readonly maxRetries: number
        readonly delayMs: number
        readonly reason: string
      }) => void
    }
    readonly timeoutMs?: number
  }) => LlmStreamAdapter & {
    readonly logisticsComplete: (prompt: string) => Promise<string>
    readonly llmDistiller: (prompt: string) => Promise<string>
    readonly customPolisher: (prompt: string) => Promise<string>
    readonly resolveSlot: (slot: "main" | "planner" | "logistics") => {
      readonly providerID: string
      readonly modelID: string
      readonly key: string
      readonly resolvedFrom: string
    }
    readonly resolveSlotForAgent: (agentID: string) => {
      readonly providerID: string
      readonly modelID: string
      readonly key: string
      readonly slot: "main" | "planner" | "logistics"
      readonly resolvedFrom: string
    }
    readonly createSubagentReviewRunner: () => SubagentReviewRunner
    readonly dispose: () => Promise<void>
  }
  readonly createOpenTropeClient: (options: {
    readonly baseUrl: string
    readonly defaultDir?: string
    readonly auth?: { readonly username?: string; readonly password?: string }
  }) => OpenTropeHttpClientFacade
  readonly OPENTROPE_ENDPOINTS: Record<string, string>
  readonly importStoryManuscript: (req: Record<string, unknown>) => Promise<Record<string, unknown>>
  readonly packStoryWorkspace: (req: Record<string, unknown>) => Promise<Record<string, unknown>>
  readonly unpackStoryWorkspace: (req: Record<string, unknown>) => Promise<Record<string, unknown>>
}

export interface OpenTropeSseEventDto {
  readonly type: string
  readonly dir: string
  readonly seq: number
  readonly timestamp: string
  readonly payload?: Record<string, unknown>
}

export interface OpenTropeHttpClientFacade {
  init(req: Record<string, unknown>): Promise<Record<string, unknown>>
  importCard(req: Record<string, unknown>): Promise<Record<string, unknown>>
  importPreset(req: Record<string, unknown>): Promise<Record<string, unknown>>
  importChat(req: Record<string, unknown>): Promise<Record<string, unknown>>
  importManuscript(req: Record<string, unknown>): Promise<Record<string, unknown>>
  exportCard(req: Record<string, unknown>): Promise<Record<string, unknown>>
  packWorkspace(req: Record<string, unknown>): Promise<Record<string, unknown>>
  unpackWorkspace(req: Record<string, unknown>): Promise<Record<string, unknown>>
  getState(opts?: { dir?: string; branch?: string }): Promise<{
    readonly dir: string
    readonly initialized: boolean
    readonly mode: "plan" | "write" | "tavern"
    readonly activeBranchId: string
    readonly activeBranchName: string
    readonly headSnapshotId: string | null
    readonly variables: Record<string, unknown>
    readonly patchFromParent: readonly Record<string, unknown>[]
    readonly summaries: readonly Record<string, unknown>[]
    readonly recalledSummaryText: string
    readonly settlement?: "auto" | "inline-only" | "off"
  }>
  patchVariables(req: {
    readonly dir?: string
    readonly branchId?: string
    readonly patch?: readonly Record<string, unknown>[]
    readonly summaryNote?: string
    readonly undo?: boolean
  }): Promise<{
    readonly ok: true
    readonly dir: string
    readonly branchId: string
    readonly snapshotId: string
    readonly variables: Record<string, unknown>
    readonly previousVariables: Record<string, unknown>
    readonly patchFromParent: readonly Record<string, unknown>[]
    readonly undone?: boolean
  }>
  setMode(req: { dir?: string; mode: "plan" | "write" | "tavern" }): Promise<{
    readonly ok: true
    readonly previousMode: string
    readonly mode: string
  }>
  getOutline(opts?: { dir?: string }): Promise<{
    readonly roots: readonly Record<string, unknown>[]
    readonly summary: {
      readonly isStoryProject: boolean
      readonly characterCount: number
      readonly chapterCount: number
      readonly chapterOutlineCount: number
    }
  }>
  getBranches(opts?: { dir?: string; branch?: string }): Promise<{
    readonly activeBranchId: string
    readonly branches: ReadonlyArray<{ readonly id: string; readonly name: string; readonly isMain: boolean }>
    readonly floors: ReadonlyArray<{
      readonly nodeId: string
      readonly floorIndex: number
      readonly role: string
      readonly speaker: string
      readonly swipes: readonly string[]
      readonly activeSwipeIndex: number
    }>
    readonly chapterSnapshots: ReadonlyArray<{ readonly snapshotId: string; readonly chapterNumber: number }>
  }>
  forkBranch(req: Record<string, unknown>): Promise<{
    readonly ok: true
    readonly branch: { readonly id: string; readonly name: string }
    readonly activeBranchId: string
  }>
  switchBranch(req: Record<string, unknown>): Promise<Record<string, unknown>>
  swipeFloor(req: Record<string, unknown>): Promise<{
    readonly ok: true
    readonly branchId: string
    readonly floor: { readonly nodeId: string; readonly activeSwipeIndex: number; readonly swipes: readonly string[] }
    readonly variables: Record<string, unknown>
  }>
  rollbackBranch(req: Record<string, unknown>): Promise<Record<string, unknown>>
  distillFloors(req: Record<string, unknown>): Promise<{
    readonly ok: true
    readonly branchId: string
    readonly floorCount: number
    readonly chapterNumber: number
    readonly outlinePath: string
    readonly outlineMarkdown: string
  }>
  polishFloors(req: Record<string, unknown>): Promise<{
    readonly ok: true
    readonly chapterPath: string
    readonly chapterMarkdown: string
  }>
  mergeBranch(req: Record<string, unknown>): Promise<{
    readonly ok: true
    readonly branchId: string
    readonly merged: boolean
    readonly mergedPaths: readonly string[]
    readonly newSnapshotId: string
    readonly variables: Record<string, unknown>
  }>
  getSwitches(opts?: { dir?: string; presetId?: string }): Promise<{
    readonly activeOverlayMode: "plan" | "write" | "tavern" | "build"
    readonly preset?: { readonly id: string; readonly name: string; readonly prompts: readonly Record<string, unknown>[] }
    readonly overlay: Record<string, unknown> | null
    readonly worldbookOverrides: Readonly<Record<string, boolean>>
    readonly greetings: readonly Record<string, unknown>[]
  }>
  updateSwitchOverlay(req: Record<string, unknown>): Promise<{
    readonly activeOverlayMode: "plan" | "write" | "tavern" | "build"
    readonly overlay: Record<string, unknown> | null
    readonly worldbookOverrides: Readonly<Record<string, boolean>>
  }>
  subscribeEvents(opts: {
    readonly dir?: string
    readonly onEvent: (event: OpenTropeSseEventDto) => void
    readonly onError?: (error: unknown) => void
  }): { readonly close: () => void }
}

export interface CoreSkillPluginModule {
  readonly loadOpenTropeBuiltinSkills: () => Array<{
    readonly id: string
    readonly description: string
    readonly path: string
    readonly content: string
  }>
}

export interface CoreAgentModule {
  readonly Agent: {
    readonly Info: {
      readonly default: (id: unknown) => Record<string, unknown>
    }
  }
}

export async function loadCoreOpenTrope(): Promise<CoreOpenTropeModule> {
  return importWorkspaceModule<CoreOpenTropeModule>("packages/core/src/opentrope.ts")
}

export async function loadCoreSkillPlugin(): Promise<CoreSkillPluginModule> {
  return importWorkspaceModule<CoreSkillPluginModule>("packages/core/src/config/plugin/skill.ts")
}

export interface CoreSubagentCompletionModule {
  readonly SubagentCompletion: {
    readonly deliver: (
      sessions: {
        readonly synthetic: (input: {
          readonly id?: string
          readonly sessionID: string
          readonly text: string
          readonly description?: string
          readonly metadata?: Record<string, unknown>
        }) => unknown
      },
      jobs: { readonly completeBackground: (notificationID: string, wakeParent?: string) => unknown },
      input: Record<string, unknown>,
    ) => unknown
  }
}

export async function loadCoreAgent(): Promise<CoreAgentModule> {
  return importWorkspaceModule<CoreAgentModule>("packages/core/src/agent.ts")
}

export async function loadCoreSubagentCompletion(): Promise<CoreSubagentCompletionModule> {
  return importWorkspaceModule<CoreSubagentCompletionModule>("packages/core/src/session/subagent-completion.ts")
}

export interface RunningOpenTropeServer {
  readonly url: string
  readonly stop: () => Promise<void>
}

/**
 * Starts the REAL `@opencode/server` `OpenTropeRoutes.layer` HTTP + SSE router on a local ephemeral port.
 */
export async function startRealOpenTropeHttpServer(options?: {
  readonly password?: string
}): Promise<RunningOpenTropeServer> {
  const serverRoot = path.join(REPO_ROOT, "packages/server")
  const effectPath = Bun.resolveSync("effect", serverRoot)
  const effectHttpPath = Bun.resolveSync("effect/http", serverRoot)
  const [{ OpenTropeRoutes }, { ServerAuth }, effectMod, httpMod] = await Promise.all([
    importWorkspaceModule<{ OpenTropeRoutes: { layer: unknown } }>("packages/server/src/routes/opentrope.ts"),
    importWorkspaceModule<{ ServerAuth: { Config: { configLayer: (cfg: unknown) => unknown } } }>(
      "packages/server/src/auth.ts",
    ),
    import(effectPath) as Promise<{
      Layer: { provide: (a: unknown) => (b: unknown) => unknown }
      Option: { some: (v: string) => unknown; none: () => unknown }
    }>,
    import(effectHttpPath) as Promise<{
      HttpRouter: {
        toWebHandler: (
          layer: unknown,
          opts: { disableLogger: boolean },
        ) => { handler: (req: Request) => Promise<Response>; dispose: () => Promise<void> }
      }
    }>,
  ])

  const auth = ServerAuth.Config.configLayer({
    password: options?.password ? effectMod.Option.some(options.password) : effectMod.Option.none(),
  })
  const routesLayer = (OpenTropeRoutes.layer as { pipe: (fn: unknown) => unknown }).pipe(
    effectMod.Layer.provide(auth),
  )
  const { handler, dispose } = httpMod.HttpRouter.toWebHandler(routesLayer, { disableLogger: true })

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 60,
    fetch: (request) => handler(request),
  })

  return {
    url: server.url.toString().replace(/\/$/, ""),
    async stop() {
      server.stop(true)
      await dispose()
    },
  }
}

export interface CliRunResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

/**
 * Executes the real `packages/cli/bin/opentrope.cjs` launcher in an isolated temp HOME/XDG environment.
 */
export async function runOpenTropeCli(
  args: readonly string[],
  options: {
    readonly cwd: string
    readonly env?: Readonly<Record<string, string | undefined>>
  },
): Promise<CliRunResult> {
  const proc = Bun.spawn(["node", CLI_BIN_PATH, ...args], {
    cwd: options.cwd,
    env: {
      ...process.env,
      ...options.env,
    },
    stdout: "pipe",
    stderr: "pipe",
  })

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])

  return { exitCode, stdout, stderr }
}
