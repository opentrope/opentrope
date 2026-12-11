import path from "path"
import fs from "fs"
import os from "os"
import { Context, Effect, Layer } from "effect"
// XDG on runtimes with a home directory; one tmp-rooted directory on workerd.
// The variants resolve through the `workerd` bundle condition, like the
// native-module stubs, so no runtime sniffing happens here.
import { roots } from "#global-roots"
import { Flock } from "./flock.js"
import { makeGlobalNode } from "./effect/app-node.js"

export const APP_NAME = "opentrope"
const app = APP_NAME
const baseRoots = roots(app)

function envDir(name: string): string | undefined {
  const value = process.env[name]?.trim()
  return value ? value : undefined
}

export const Env = {
  home: () => envDir("OPENTROPE_TEST_HOME"),
  data: () => envDir("OPENTROPE_DATA_DIR"),
  cache: () => envDir("OPENTROPE_CACHE_DIR"),
  config: () => envDir("OPENTROPE_CONFIG_DIR"),
  state: () => envDir("OPENTROPE_STATE_DIR"),
  tmp: () => envDir("OPENTROPE_TMP_DIR"),
} as const

const data = Env.data() ?? baseRoots.data
const cache = Env.cache() ?? baseRoots.cache
const config = Env.config() ?? baseRoots.config
const state = Env.state() ?? baseRoots.state
const tmp = Env.tmp() ?? baseRoots.tmp

const paths = {
  get home() {
    return Env.home() ?? os.homedir()
  },
  data,
  bin: path.join(cache, "bin"),
  log: path.join(data, "log"),
  repos: path.join(data, "repos"),
  cache,
  config,
  state,
  tmp,
}

export const Path = paths

Flock.setGlobal({ state })

export class Service extends Context.Service<Service, Interface>()("@opencode/Global") {}

export interface Interface {
  readonly home: string
  readonly data: string
  readonly cache: string
  readonly config: string
  readonly state: string
  readonly tmp: string
  readonly bin: string
  readonly log: string
  readonly repos: string
}

export function make(input: Partial<Interface> = {}): Interface {
  const resolvedData = input.data ?? Path.data
  const resolvedCache = input.cache ?? Path.cache
  // The acquired service canonicalizes default tmp; use it instead of Path.tmp for path comparisons.
  return {
    home: Path.home,
    data: resolvedData,
    cache: resolvedCache,
    config: Path.config,
    state: Path.state,
    tmp: input.tmp ?? Path.tmp,
    bin: input.bin ?? path.join(resolvedCache, "bin"),
    log: input.log ?? path.join(resolvedData, "log"),
    repos: input.repos ?? path.join(resolvedData, "repos"),
    ...input,
  }
}

const acquire = (input: Partial<Interface>) =>
  Effect.gen(function* () {
    const service = Service.of(make(input))
    yield* Effect.promise(() =>
      Promise.all(
        [service.data, service.config, service.state, service.log, service.bin, service.repos, service.tmp].map(
          (directory) => fs.promises.mkdir(directory, { recursive: true }),
        ),
      ),
    )
    const canonicalTmp = yield* Effect.promise(() => fs.promises.realpath(service.tmp))
    return Service.of({ ...service, tmp: input.tmp ?? canonicalTmp })
  })

const layer = Layer.effect(
  Service,
  Effect.suspend(() => {
    const home = Env.home()
    const dataDir = Env.data()
    const cacheDir = Env.cache()
    const configDir = Env.config()
    const stateDir = Env.state()
    const tmpDir = Env.tmp()
    return acquire({
      ...(home ? { home } : {}),
      ...(dataDir
        ? {
            data: dataDir,
            log: path.join(dataDir, "log"),
            repos: path.join(dataDir, "repos"),
          }
        : {}),
      ...(cacheDir
        ? {
            cache: cacheDir,
            bin: path.join(cacheDir, "bin"),
          }
        : {}),
      ...(configDir ? { config: configDir } : {}),
      ...(stateDir ? { state: stateDir } : {}),
      ...(tmpDir ? { tmp: tmpDir } : {}),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer: layer, deps: [] })

export const layerWith = (input: Partial<Interface>) => Layer.effect(Service, acquire(input))

export * as Global from "./global.js"
