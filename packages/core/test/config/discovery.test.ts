import path from "path"
import fs from "fs/promises"
import { beforeEach, describe, expect } from "bun:test"
import { Effect, Layer, Logger } from "effect"
import { ConfigDiscovery } from "@opencode/core/config/discovery"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Location } from "@opencode/core/location"
import { AbsolutePath } from "@opencode/core/schema"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { location } from "../fixture/location"
import { tmpdir } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

const it = testEffect(Layer.empty)

function inFixture(root: string, target: string) {
  const relative = path.relative(root, target)
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

function discoverWith(
  root: string,
  directory: string,
  projectDirectory = directory,
  wrapFs?: (base: FSUtil.Interface) => Partial<FSUtil.Interface>,
) {
  const globalDir = path.join(root, "global")
  const fsLayer = wrapFs
    ? Layer.effect(
        FSUtil.Service,
        Effect.map(FSUtil.Service, (base) => FSUtil.Service.of({ ...base, ...wrapFs(base) })),
      ).pipe(Layer.provide(AppNodeBuilder.build(FSUtil.node)))
    : AppNodeBuilder.build(FSUtil.node)

  return ConfigDiscovery.discover({ system: false }).pipe(
    Effect.provide(
      Layer.mergeAll(
        fsLayer,
        Global.layerWith({ config: globalDir, home: path.join(globalDir, "home") }),
        Layer.succeed(
          Location.Service,
          Location.Service.of(
            location(
              { directory: AbsolutePath.make(directory) },
              { projectDirectory: AbsolutePath.make(projectDirectory) },
            ),
          ),
        ),
      ),
    ),
  )
}

describe("ConfigDiscovery.discover", () => {
  beforeEach(() => {
    ConfigDiscovery.resetLegacyNoticeCache()
  })

  it.live("skips resolve and stat calls for absent ancestor candidates while keeping watch paths", () =>
    Effect.acquireDisposable(Effect.promise(() => tmpdir())).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const root = yield* Effect.promise(() => fs.realpath(tmp.path))
          const ancestor = path.join(root, "ws", "org", "repo")
          const nested = path.join(ancestor, "packages", "feature")
          yield* Effect.promise(async () => {
            await fs.mkdir(path.join(ancestor, ".opentrope"), { recursive: true })
            await fs.mkdir(nested, { recursive: true })
            await fs.writeFile(path.join(nested, "opentrope.json"), "{}")
          })

          const resolved: string[] = []
          const dirChecks: string[] = []
          const sources = yield* discoverWith(root, nested, ancestor, (base) => ({
            resolve: (input) => {
              resolved.push(input)
              return base.resolve(input)
            },
            isDir: (input) => {
              dirChecks.push(input)
              return base.isDir(input)
            },
          }))

          const ws = path.join(root, "ws")
          const fixtureResolved = resolved.filter((item) => inFixture(ws, item))
          expect(fixtureResolved).not.toContain(path.join(nested, "opentrope.jsonc"))
          expect(fixtureResolved).not.toContain(path.join(nested, ".opentrope"))
          expect(fixtureResolved).not.toContain(path.join(ancestor, "opentrope.json"))
          expect(fixtureResolved).toContain(path.join(nested, "opentrope.json"))
          expect(fixtureResolved).toContain(path.join(ancestor, ".opentrope"))

          expect(dirChecks.filter((item) => inFixture(ws, item))).toEqual([path.join(ancestor, ".opentrope")])

          const wsDirect = sources.direct.filter((item) => inFixture(ws, item))
          expect(wsDirect).toContain(AbsolutePath.make(path.join(nested, "opentrope.jsonc")))
          expect(wsDirect).toContain(AbsolutePath.make(path.join(nested, "opentrope.json")))
          const wsProject = sources.project.filter((entry) => inFixture(ws, entry.path))
          expect(wsProject).toContainEqual({ path: AbsolutePath.make(path.join(ancestor, ".opentrope")), present: true })
          expect(wsProject).toContainEqual({ path: AbsolutePath.make(path.join(nested, ".opentrope")), present: false })
        }),
      ),
    ),
  )

  it.live("falls back to direct candidate probes when listing an ancestor directory is denied", () =>
    Effect.acquireDisposable(Effect.promise(() => tmpdir())).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const root = yield* Effect.promise(() => fs.realpath(tmp.path))
          const guarded = path.join(root, "guarded")
          const project = path.join(guarded, "project")
          yield* Effect.promise(async () => {
            await fs.mkdir(path.join(guarded, ".opentrope"), { recursive: true })
            await fs.mkdir(project, { recursive: true })
          })

          const sources = yield* discoverWith(root, project, project, (base) => ({
            readDirectory: (target, options) =>
              target === guarded
                ? base.readDirectory(path.join(target, "unreadable-missing"), options)
                : base.readDirectory(target, options),
          }))
          expect(sources.project).toContainEqual({
            path: AbsolutePath.make(path.join(guarded, ".opentrope")),
            present: true,
          })
        }),
      ),
    ),
  )

  it.live("probes candidates when readDirectory reports a differently cased entry", () =>
    Effect.acquireDisposable(Effect.promise(() => tmpdir())).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const root = yield* Effect.promise(() => fs.realpath(tmp.path))
          const project = path.join(root, "cased")
          yield* Effect.promise(() => fs.mkdir(path.join(project, ".opentrope"), { recursive: true }))

          const sources = yield* discoverWith(root, project, project, (base) => ({
            readDirectory: (target, options) =>
              target === project ? Effect.succeed([".OPENTROPE"]) : base.readDirectory(target, options),
          }))
          expect(sources.project).toContainEqual({
            path: AbsolutePath.make(path.join(project, ".opentrope")),
            present: true,
          })
        }),
      ),
    ),
  )

  it.live("never loads opencode.json(c) or .opencode and emits a one-time non-mutating migration notice for cwd", () =>
    Effect.acquireDisposable(Effect.promise(() => tmpdir())).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const root = yield* Effect.promise(() => fs.realpath(tmp.path))
          const home = path.join(root, "home")
          const globalOpenCodeDir = path.join(home, ".config", "opencode")
          const homeLegacyDotDir = path.join(home, ".opencode")
          const globalOpenTropeDir = path.join(home, ".config", "opentrope")
          const project = path.join(home, "workspace", "book")
          const legacyFile = path.join(project, "opencode.json")
          const legacyPayload = JSON.stringify({ model: "opencode/should-not-load" })

          yield* Effect.promise(async () => {
            await fs.mkdir(globalOpenCodeDir, { recursive: true })
            await fs.mkdir(homeLegacyDotDir, { recursive: true })
            await fs.mkdir(globalOpenTropeDir, { recursive: true })
            await fs.mkdir(path.join(project, ".opencode"), { recursive: true })
            await fs.writeFile(path.join(globalOpenCodeDir, "opencode.json"), legacyPayload)
            await fs.writeFile(path.join(homeLegacyDotDir, "opencode.json"), legacyPayload)
            await fs.writeFile(legacyFile, legacyPayload)
          })

          const warnings: string[] = []
          const captureLogger = Logger.layer([
            Logger.make((options) => {
              if (options.logLevel === "Warn") warnings.push(String(options.message))
            }),
          ])
          const runDiscover = () =>
            ConfigDiscovery.discover({ system: false }).pipe(
              Effect.provide(
                Layer.mergeAll(
                  AppNodeBuilder.build(FSUtil.node),
                  Global.layerWith({ config: globalOpenTropeDir, home }),
                  Layer.succeed(
                    Location.Service,
                    Location.Service.of(
                      location(
                        { directory: AbsolutePath.make(project) },
                        { projectDirectory: AbsolutePath.make(project) },
                      ),
                    ),
                  ),
                  captureLogger,
                ),
              ),
            )

          const first = yield* runDiscover()
          // Never adopts ~/.config/opencode, ~/.opencode, project/.opencode, or opencode.json.
          expect(first.global).toBe(AbsolutePath.make(globalOpenTropeDir))
          expect(first.direct.some((item) => item.includes("opencode.json"))).toBe(false)
          expect(first.project.some((entry) => entry.path.includes(".opencode"))).toBe(false)
          // Emits one-time non-mutating migration notice for cwd legacy opencode.json.
          expect(first.legacyNotice).toBeDefined()
          expect(first.legacyNotice?.files).toEqual([AbsolutePath.make(legacyFile)])
          expect(first.legacyNotice?.message).toContain("opencode.json")
          expect(first.legacyNotice?.message).toContain("opentrope.json")
          expect(warnings).toHaveLength(1)

          // Strictly non-mutating: opencode.json untouched and opentrope.json not created.
          expect(yield* Effect.promise(() => fs.readFile(legacyFile, "utf8"))).toBe(legacyPayload)
          const existsOpenTrope = yield* Effect.promise(() =>
            fs
              .access(path.join(project, "opentrope.json"))
              .then(() => true)
              .catch(() => false),
          )
          expect(existsOpenTrope).toBe(false)

          // Second discovery in the same cwd does NOT re-emit the one-time notice.
          const second = yield* runDiscover()
          expect(second.legacyNotice).toBeUndefined()
          expect(warnings).toHaveLength(1)
        }),
      ),
    ),
  )

  it.live("does not emit a legacy notice when opentrope.json already exists in cwd", () =>
    Effect.acquireDisposable(Effect.promise(() => tmpdir())).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const root = yield* Effect.promise(() => fs.realpath(tmp.path))
          const project = path.join(root, "migrated")
          yield* Effect.promise(async () => {
            await fs.mkdir(project, { recursive: true })
            await fs.writeFile(path.join(project, "opencode.json"), "{}")
            await fs.writeFile(path.join(project, "opentrope.json"), "{}")
          })

          const sources = yield* discoverWith(root, project, project)
          expect(sources.legacyNotice).toBeUndefined()
          expect(sources.direct).toContain(AbsolutePath.make(path.join(project, "opentrope.json")))
          expect(sources.direct.some((item) => item.includes("opencode.json"))).toBe(false)
        }),
      ),
    ),
  )
})
