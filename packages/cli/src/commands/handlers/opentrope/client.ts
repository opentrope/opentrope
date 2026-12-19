import { Service, type Endpoint } from "@opencode/client/effect/service"
import {
  OpenTropeApiError,
  createOpenTropeClient,
  exportStoryCard,
  importStoryCards,
  importStoryChat,
  importStoryManuscript,
  importStoryPreset,
  initStoryWorkspace,
  packStoryWorkspace,
  unpackStoryWorkspace,
  type ExportCardRequest,
  type ExportCardResponse,
  type ImportCardRequest,
  type ImportCardResponse,
  type ImportChatRequest,
  type ImportChatResponse,
  type ImportManuscriptFileInput,
  type ImportManuscriptRequest,
  type ImportManuscriptResponse,
  type ImportPresetRequest,
  type ImportPresetResponse,
  type InitWorkspaceRequest,
  type InitWorkspaceResponse,
  type PackLevelDto,
  type PackManifestDto,
  type PackWorkspaceRequest,
  type PackWorkspaceResponse,
  type UnpackWorkspaceRequest,
  type UnpackWorkspaceResponse,
} from "@opencode/server/routes/opentrope"
import { Effect, Option, Redacted } from "effect"
import fs from "node:fs"
import { EOL } from "node:os"
import path from "node:path"
import { Server, Standalone } from "../../commands"
import { Env } from "../../../env"
import { ServiceConfig } from "../../../services/service-config"
import { errorMessage } from "../../../util/error"

export { unpackStoryWorkspace }

export type {
  ExportCardRequest,
  ExportCardResponse,
  ImportCardRequest,
  ImportCardResponse,
  ImportChatRequest,
  ImportChatResponse,
  ImportManuscriptFileInput,
  ImportManuscriptRequest,
  ImportManuscriptResponse,
  ImportPresetRequest,
  ImportPresetResponse,
  InitWorkspaceRequest,
  InitWorkspaceResponse,
  PackLevelDto,
  PackManifestDto,
  PackWorkspaceRequest,
  PackWorkspaceResponse,
  UnpackWorkspaceRequest,
  UnpackWorkspaceResponse,
}

export interface OpenTropeCliService {
  readonly init: (req: InitWorkspaceRequest) => Promise<InitWorkspaceResponse>
  readonly importCard: (req: ImportCardRequest) => Promise<ImportCardResponse>
  readonly importPreset: (req: ImportPresetRequest) => Promise<ImportPresetResponse>
  readonly importChat: (req: ImportChatRequest) => Promise<ImportChatResponse>
  readonly importManuscript: (req: ImportManuscriptRequest) => Promise<ImportManuscriptResponse>
  readonly exportCard: (req: ExportCardRequest) => Promise<ExportCardResponse>
  readonly pack: (req: PackWorkspaceRequest) => Promise<PackWorkspaceResponse>
  readonly unpack: (req: UnpackWorkspaceRequest) => Promise<UnpackWorkspaceResponse>
}

export interface ResolvedOpenTropeTarget {
  readonly mode: "http" | "standalone"
  readonly baseUrl?: string
  readonly isRemote: boolean
  readonly service: OpenTropeCliService
}

export interface ResolveOpenTropeOptions {
  readonly server?: string
  readonly standalone?: boolean
  readonly fetch?: typeof globalThis.fetch
}

const standaloneService: OpenTropeCliService = {
  init: initStoryWorkspace,
  importCard: importStoryCards,
  importPreset: importStoryPreset,
  importChat: importStoryChat,
  importManuscript: importStoryManuscript,
  exportCard: exportStoryCard,
  pack: packStoryWorkspace,
  unpack: (req) => unpackStoryWorkspace(req),
}

export function isLoopbackUrl(urlString: string): boolean {
  try {
    const parsed = new URL(urlString)
    const host = parsed.hostname.toLowerCase()
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]"
  } catch {
    return false
  }
}

function makeHttpTarget(
  endpoint: Endpoint,
  fetchFn?: typeof globalThis.fetch,
): ResolvedOpenTropeTarget {
  const client = createOpenTropeClient({
    baseUrl: endpoint.url,
    headers: Service.headers(endpoint),
    fetch: fetchFn,
  })
  return {
    mode: "http",
    baseUrl: endpoint.url,
    isRemote: !isLoopbackUrl(endpoint.url),
    service: {
      init: (req) => client.init(req),
      importCard: (req) => client.importCard(req),
      importPreset: (req) => client.importPreset(req),
      importChat: (req) => client.importChat(req),
      importManuscript: (req) => client.importManuscript(req),
      exportCard: (req) => client.exportCard(req),
      pack: (req) => client.packWorkspace(req),
      unpack: (req) => client.unpackWorkspace(req),
    },
  }
}

function readExplicitPassword() {
  return Effect.gen(function* () {
    const envTrope = process.env.OPENTROPE_PASSWORD ?? process.env.OPENTROPE_SERVER_PASSWORD
    if (envTrope) return envTrope
    const fallback = yield* Env.password
    return fallback ? Redacted.value(fallback) : undefined
  })
}

/**
 * Resolve execution transport for OpenTrope CLI commands:
 * 1. Explicit `--server <url>` -> HTTP `/api/experimental/opentrope/*`
 * 2. Explicit `--standalone` (or disabled service config) -> offline direct service
 * 3. Running background service discovered -> HTTP `/api/experimental/opentrope/*`
 * 4. No running service -> offline direct service (never spawns a daemon)
 */
export const resolveOpenTropeTarget = Effect.fn("cli.opentrope.resolve-target")(function* (
  options: ResolveOpenTropeOptions = {},
) {
  const serverFlag = yield* Effect.serviceOption(Server).pipe(Effect.map(Option.flatten))
  const standaloneFlag = yield* Effect.serviceOption(Standalone)
  const server = options.server ?? Option.getOrUndefined(serverFlag)
  const standalone = options.standalone ?? Option.getOrElse(standaloneFlag, () => false)

  if (server !== undefined && standalone) {
    return yield* Effect.fail(new Error("--server and --standalone cannot be combined"))
  }

  if (server !== undefined) {
    const password = yield* readExplicitPassword()
    const endpoint: Endpoint = {
      url: server,
      auth: password ? { type: "basic", username: "opencode", password } : undefined,
    }
    return makeHttpTarget(endpoint, options.fetch)
  }

  if (standalone) {
    return {
      mode: "standalone",
      isRemote: false,
      service: standaloneService,
    } satisfies ResolvedOpenTropeTarget
  }

  const serviceConfig = yield* ServiceConfig.read().pipe(
    Effect.catch(() => Effect.succeed({ disabled: false })),
  )
  if (serviceConfig.disabled === true) {
    return {
      mode: "standalone",
      isRemote: false,
      service: standaloneService,
    } satisfies ResolvedOpenTropeTarget
  }

  const discovered = yield* Effect.gen(function* () {
    const registrationFile = yield* ServiceConfig.registrationFile()
    return yield* Service.discover({ file: registrationFile })
  }).pipe(Effect.catch(() => Effect.succeed(undefined)))

  if (discovered !== undefined) {
    return makeHttpTarget(discovered, options.fetch)
  }

  return {
    mode: "standalone",
    isRemote: false,
    service: standaloneService,
  } satisfies ResolvedOpenTropeTarget
})

export function invokeOpenTrope<A>(
  target: ResolvedOpenTropeTarget,
  run: (service: OpenTropeCliService) => Promise<A>,
) {
  return Effect.tryPromise({
    try: () => run(target.service),
    catch: (cause) => {
      if (cause instanceof OpenTropeApiError) {
        return new Error(`${cause.message} (HTTP ${cause.status})`, { cause })
      }
      if (target.mode === "http" && target.baseUrl) {
        return new Error(`OpenTrope server request to ${target.baseUrl} failed: ${errorMessage(cause)}`, { cause })
      }
      return cause instanceof Error ? cause : new Error(errorMessage(cause), { cause })
    },
  })
}

export function resolveCliDir(dir: Option.Option<string>, cwd = process.cwd()): string {
  const raw = Option.getOrUndefined(dir)
  return path.resolve(cwd, raw ?? ".")
}

export function resolveExistingLocalFile(filePath: string, label: string, cwd = process.cwd()): string {
  const abs = path.resolve(cwd, filePath)
  if (!fs.existsSync(abs)) {
    throw new Error(`${label} not found: ${abs}`)
  }
  if (!fs.statSync(abs).isFile()) {
    throw new Error(`${label} is not a file: ${abs}`)
  }
  return abs
}

export function writeCliOutput(jsonMode: boolean, payload: unknown, lines: readonly string[]) {
  if (jsonMode) {
    process.stdout.write(JSON.stringify(payload, null, 2) + EOL)
    return
  }
  process.stdout.write(lines.join(EOL) + EOL)
}

export function tryCliSync<A>(thunk: () => A) {
  return Effect.try({
    try: thunk,
    catch: (cause) => (cause instanceof Error ? cause : new Error(errorMessage(cause), { cause })),
  })
}

export function withCliErrorHandling<R>(effect: Effect.Effect<void, unknown, R>): Effect.Effect<void, never, R> {
  return effect.pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        const unwrapped =
          typeof error === "object" &&
          error !== null &&
          "_tag" in error &&
          (error as { _tag?: unknown })._tag === "UnknownException" &&
          "cause" in error
            ? (error as { cause: unknown }).cause
            : error
        process.stderr.write(errorMessage(unwrapped) + EOL)
        process.exitCode = 1
      }),
    ),
  )
}
