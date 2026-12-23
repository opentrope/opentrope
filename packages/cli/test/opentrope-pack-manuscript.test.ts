/**
 * CLI unit & subprocess tests for `opentrope pack`, `opentrope unpack`,
 * and `opentrope import-manuscript`.
 */

import { NodeFileSystem } from "@effect/platform-node"
import {
  OPENTROPE_ENDPOINTS,
  importStoryManuscript,
  packStoryWorkspace,
  unpackStoryWorkspace,
  type ImportManuscriptRequest,
  type PackWorkspaceRequest,
  type UnpackWorkspaceRequest,
} from "@opencode/server/routes/opentrope"
import { Global } from "@opencode/util/global"
import { afterEach, describe, expect, test } from "bun:test"
import { Effect, Option } from "effect"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import {
  buildImportManuscriptRequest,
  formatImportManuscriptOutput,
} from "../src/commands/handlers/opentrope/import-manuscript"
import { buildPackRequest } from "../src/commands/handlers/opentrope/pack"
import { executeUnpack, type UnpackConflictAction } from "../src/commands/handlers/opentrope/unpack"
import { isolatedEnv } from "./fixture/environment"
import { renderHelp } from "./fixture/help"

const cliRoot = path.resolve(import.meta.dir, "..")
const cliEntry = path.join(cliRoot, "src/index.ts")
const solidPreload = Bun.resolveSync("@opentui/solid/preload", cliEntry)

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeTestEnv(homeDir: string, overrides: Record<string, string | undefined> = {}) {
  return {
    ...isolatedEnv(homeDir),
    OPENTROPE_CONFIG_DIR: path.join(homeDir, "config"),
    OPENTROPE_TEST_HOME: homeDir,
    OPENTROPE_DISABLE_FILEWATCHER: "true",
    OPENTROPE_DISABLE_MODELS_FETCH: "true",
    ...overrides,
  }
}

async function runCli(
  args: ReadonlyArray<string>,
  options: { readonly cwd: string; readonly env: Record<string, string | undefined> },
) {
  const child = Bun.spawn([process.execPath, "--preload", solidPreload, cliEntry, ...args], {
    cwd: options.cwd,
    env: options.env,
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { stdout, stderr, exitCode }
}

afterEach(async () => {
  process.exitCode = undefined
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe("OpenTrope CLI help & validation for pack, unpack, import-manuscript", () => {
  test("registers pack, unpack, and import-manuscript in root help and subcommand help", async () => {
    const [root, packHelp, unpackHelp, msHelp] = await Promise.all([
      renderHelp(["--help"]),
      renderHelp(["pack", "--help"]),
      renderHelp(["unpack", "--help"]),
      renderHelp(["import-manuscript", "--help"]),
    ])

    expect(root.exitCode).toBe(0)
    expect(root.stdout).toContain("pack")
    expect(root.stdout).toContain("unpack")
    expect(root.stdout).toContain("import-manuscript")

    expect(packHelp.stdout).toContain("--include-manuscript")
    expect(packHelp.stdout).toContain("--full")
    expect(packHelp.stdout).toContain("--out")
    expect(packHelp.stdout).toContain("--json")

    expect(unpackHelp.stdout).toContain("--dir")
    expect(unpackHelp.stdout).toContain("--yes")
    expect(unpackHelp.stdout).toContain("--json")

    expect(msHelp.stdout).toContain("--dir")
    expect(msHelp.stdout).toContain("--title")
    expect(msHelp.stdout).toContain("--split-regex")
    expect(msHelp.stdout).toContain("--encoding")
    expect(msHelp.stdout).toContain("--append")
    expect(msHelp.stdout).toContain("--from-chapter")
    expect(msHelp.stdout).toContain("--deterministic")
    expect(msHelp.stdout).toContain("--protagonist")
    expect(msHelp.stdout).toContain("--json")
  })

  test("buildImportManuscriptRequest forwards new flags, encodes remote files as base64, and formatImportManuscriptOutput shows format/encoding/skipped", async () => {
    const tmp = await makeTempDir("cli-ms-req-")
    const epubFile = path.join(tmp, "novel.epub")
    await fs.writeFile(epubFile, new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x01, 0x02]))

    const req = buildImportManuscriptRequest(
      {
        source: epubFile,
        dir: Option.some(tmp),
        title: Option.none(),
        splitRegex: Option.none(),
        encoding: "gb18030",
        append: true,
        fromChapter: Option.some(2),
        deterministic: true,
        protagonist: Option.none(),
        json: false,
      },
      { cwd: tmp, inlineRemoteFiles: true },
    )

    expect(req.encoding).toBe("gb18030")
    expect(req.append).toBe(true)
    expect(req.fromChapter).toBe(2)
    expect(req.manuscriptFilename).toBe("novel.epub")
    expect(req.manuscriptBase64).toBe(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x01, 0x02]).toString("base64"))

    const lines = formatImportManuscriptOutput({
      ok: true,
      dir: tmp,
      title: "霜雪录",
      initializedWorkspace: false,
      sourceKind: "file",
      sourceFiles: [epubFile],
      chapters: [
        {
          chapterNumber: 3,
          chapterTitle: "水门暗渡",
          filePath: path.join(tmp, "正文", "第003章_水门暗渡.md"),
          relativePath: "正文/第003章_水门暗渡.md",
          snapshotId: "snap_003",
          charCount: 120,
        },
      ],
      skippedChapters: [
        {
          chapterNumber: 1,
          chapterTitle: "初雪",
          relativePath: "正文/第001章_初雪.md",
          reason: "already_imported_identical",
        },
      ],
      detectedFormat: "epub",
      detectedEncoding: "utf-8",
      incremental: true,
      usedLlm: false,
      reverseEngineered: false,
      writtenCardFiles: [],
      writtenLorebookFiles: [],
      writtenOutlineFiles: [],
      warnings: [],
    }).join("\n")

    expect(lines).toContain("format=epub, encoding=utf-8")
    expect(lines).toContain("existing (incremental)")
    expect(lines).toContain("Skipped:       1 chapter(s)")
    expect(lines).toContain("already_imported_identical")
  })

  test("rejects combining --include-manuscript and --full in pack", async () => {
    const tmp = await makeTempDir("cli-pack-flag-")
    expect(() =>
      buildPackRequest(
        {
          dir: Option.some(tmp),
          includeManuscript: true,
          full: true,
          out: Option.none(),
          json: false,
        },
        tmp,
      ),
    ).toThrow(/--include-manuscript and --full cannot be combined/)
  })

  test("executeUnpack prompts per conflicting file interactively and respects skip/overwrite/abort decisions", async () => {
    const tmp = await makeTempDir("cli-unpack-prompt-")
    const srcDir = path.join(tmp, "src")
    const dstDir = path.join(tmp, "dst")
    const outFile = path.join(tmp, "book.otpack")

    await fs.mkdir(path.join(srcDir, "设定"), { recursive: true })
    await fs.mkdir(path.join(srcDir, "大纲"), { recursive: true })
    await fs.writeFile(path.join(srcDir, "设定", "文风.md"), "# 新文风\n")
    await fs.writeFile(path.join(srcDir, "大纲", "大纲.md"), "# 新大纲\n")

    await packStoryWorkspace({ dir: srcDir, outPath: outFile, level: "share" })

    // Pre-populate conflicting files in dstDir
    await fs.mkdir(path.join(dstDir, "设定"), { recursive: true })
    await fs.mkdir(path.join(dstDir, "大纲"), { recursive: true })
    await fs.writeFile(path.join(dstDir, "设定", "文风.md"), "# 旧文风\n")
    await fs.writeFile(path.join(dstDir, "大纲", "大纲.md"), "# 旧大纲\n")

    const layer = Global.layerWith({
      config: path.join(tmp, "config"),
      state: path.join(tmp, "state"),
    })
    const prompted: string[] = []
    await Effect.runPromise(
      executeUnpack(
        {
          file: outFile,
          dir: Option.some(dstDir),
          yes: false,
          json: false,
        },
        {
          isInteractive: () => true,
          promptConflict: async (relPath): Promise<UnpackConflictAction> => {
            prompted.push(relPath)
            return relPath === "大纲/大纲.md" ? "skip" : "overwrite"
          },
        },
      ).pipe(Effect.provide(layer), Effect.provide(NodeFileSystem.layer), Effect.scoped),
    )

    expect(prompted.sort()).toEqual(["大纲/大纲.md", "设定/文风.md"])
    expect(await Bun.file(path.join(dstDir, "大纲", "大纲.md")).text()).toBe("# 旧大纲\n")
    expect(await Bun.file(path.join(dstDir, "设定", "文风.md")).text()).toBe("# 新文风\n")
  })
})

describe("OpenTrope CLI standalone & HTTP subprocess tests", () => {
  test("executes import-manuscript -> pack -> unpack (--json conflict non-mutation, --yes, /hub hint) and --server routing", async () => {
    const tmp = await makeTempDir("cli-a4-e2e-")
    const homeDir = path.join(tmp, "home")
    const env = makeTestEnv(homeDir)

    const msFile = path.join(tmp, "draft.txt")
    const bookDir = path.join(tmp, "book")
    const unpackFreshDir = path.join(tmp, "unpacked-fresh")
    const packFile = path.join(tmp, "book.otpack")

    await fs.writeFile(msFile, "第一章 风起\n山雨欲来。\n\n第二章 破局\n长剑出鞘。\n")

    // 1. import-manuscript --deterministic --json
    const msRes = await runCli(
      ["import-manuscript", msFile, "--dir", bookDir, "--title", "风起云州", "--deterministic", "--standalone", "--json"],
      { cwd: tmp, env },
    )
    expect({ exitCode: msRes.exitCode, stderr: msRes.stderr }).toEqual({ exitCode: 0, stderr: "" })
    const msJson = JSON.parse(msRes.stdout)
    expect(msJson.ok).toBe(true)
    expect(msJson.usedLlm).toBe(false)
    expect(msJson.detectedFormat).toBe("txt")
    expect(msJson.detectedEncoding).toBe("utf-8")
    expect(msJson.incremental).toBe(false)
    expect(msJson.chapters).toHaveLength(2)
    expect(await Bun.file(path.join(bookDir, "正文", "第001章_风起.md")).exists()).toBe(true)

    // 1b. Incremental GBK import with --append & --encoding auto
    const gbkFile = path.join(tmp, "extra-gbk.txt")
    await fs.writeFile(
      gbkFile,
      new Uint8Array([
        0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xcc, 0xa4, 0xd1, 0xa9, 0xd1, 0xb0, 0xc3, 0xb7, 0x0d, 0x0a,
        0xba, 0xae, 0xb7, 0xe7, 0xc1, 0xdd, 0xd9, 0xfd, 0xa1, 0xa3, 0x0d, 0x0a,
      ]),
    )
    const incAppendRes = await runCli(
      ["import-manuscript", gbkFile, "--dir", bookDir, "--append", "--encoding", "auto", "--deterministic", "--standalone", "--json"],
      { cwd: tmp, env },
    )
    expect({ exitCode: incAppendRes.exitCode, stderr: incAppendRes.stderr }).toEqual({ exitCode: 0, stderr: "" })
    const incAppendJson = JSON.parse(incAppendRes.stdout)
    expect(incAppendJson.ok).toBe(true)
    expect(incAppendJson.detectedEncoding).toBe("gb18030")
    expect(incAppendJson.incremental).toBe(true)
    expect(incAppendJson.chapters).toHaveLength(1)
    expect(incAppendJson.chapters[0].chapterNumber).toBe(3)
    expect(await Bun.file(path.join(bookDir, "正文", "第003章_踏雪寻梅.md")).exists()).toBe(true)

    // 1c. Re-running with --from-chapter 2 skips chapter 1 (before_from_chapter) & chapter 2 (already_imported_identical)
    const skipRes = await runCli(
      ["import-manuscript", msFile, "--dir", bookDir, "--from-chapter", "2", "--deterministic", "--standalone", "--json"],
      { cwd: tmp, env },
    )
    expect({ exitCode: skipRes.exitCode, stderr: skipRes.stderr }).toEqual({ exitCode: 0, stderr: "" })
    const skipJson = JSON.parse(skipRes.stdout)
    expect(skipJson.ok).toBe(true)
    expect(skipJson.chapters).toEqual([])
    expect(skipJson.skippedChapters).toHaveLength(2)
    expect(skipJson.skippedChapters.map((s: { reason: string }) => s.reason)).toEqual([
      "before_from_chapter",
      "already_imported_identical",
    ])

    // 2. pack --full --out <file> --json
    const packRes = await runCli(
      ["pack", bookDir, "--full", "--out", packFile, "--standalone", "--json"],
      { cwd: tmp, env },
    )
    expect({ exitCode: packRes.exitCode, stderr: packRes.stderr }).toEqual({ exitCode: 0, stderr: "" })
    const packJson = JSON.parse(packRes.stdout)
    expect(packJson.ok).toBe(true)
    expect(packJson.level).toBe("full")
    expect(await Bun.file(packFile).exists()).toBe(true)

    // 3. unpack into fresh directory (human output prints /hub hint)
    const unpackFreshRes = await runCli(
      ["unpack", packFile, "--dir", unpackFreshDir, "--standalone"],
      { cwd: tmp, env },
    )
    expect({ exitCode: unpackFreshRes.exitCode, stderr: unpackFreshRes.stderr }).toEqual({ exitCode: 0, stderr: "" })
    expect(unpackFreshRes.stdout).toContain("/hub")
    expect(unpackFreshRes.stdout).toContain("restored 追踪/state.db")

    // 4. unpack into existing directory with --json (without --yes) -> non-zero exit, ok: false, conflicts listed, ZERO mutation!
    await fs.writeFile(path.join(unpackFreshDir, "大纲", "大纲.md"), "# 用户的本地修改\n")
    const conflictJsonRes = await runCli(
      ["unpack", packFile, "--dir", unpackFreshDir, "--standalone", "--json"],
      { cwd: tmp, env },
    )
    expect(conflictJsonRes.exitCode).toBe(1)
    const conflictPayload = JSON.parse(conflictJsonRes.stdout)
    expect(conflictPayload.ok).toBe(false)
    expect(conflictPayload.conflicts).toContain("大纲/大纲.md")
    expect(await Bun.file(path.join(unpackFreshDir, "大纲", "大纲.md")).text()).toBe("# 用户的本地修改\n")

    // 5. unpack with --yes --json overwrites conflicts cleanly
    const overwriteRes = await runCli(
      ["unpack", packFile, "--dir", unpackFreshDir, "--yes", "--standalone", "--json"],
      { cwd: tmp, env },
    )
    expect({ exitCode: overwriteRes.exitCode, stderr: overwriteRes.stderr }).toEqual({ exitCode: 0, stderr: "" })
    const overwritePayload = JSON.parse(overwriteRes.stdout)
    expect(overwritePayload.ok).toBe(true)
    expect(overwritePayload.overwrittenFiles).toContain("大纲/大纲.md")

    // 6. --server HTTP routing for import-manuscript, pack, and unpack
    const receivedPaths: string[] = []
    const httpServer = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url)
        receivedPaths.push(url.pathname)
        const body = (await req.json()) as Record<string, unknown>
        if (url.pathname === OPENTROPE_ENDPOINTS.importManuscript) {
          return Response.json(await importStoryManuscript(body as unknown as ImportManuscriptRequest))
        }
        if (url.pathname === OPENTROPE_ENDPOINTS.pack) {
          return Response.json(await packStoryWorkspace(body as unknown as PackWorkspaceRequest))
        }
        if (url.pathname === OPENTROPE_ENDPOINTS.unpack) {
          return Response.json(await unpackStoryWorkspace(body as unknown as UnpackWorkspaceRequest))
        }
        return Response.json({ ok: false, error: "Not found" }, { status: 404 })
      },
    })

    try {
      const serverUrl = httpServer.url.toString().replace(/\/$/, "")
      const remoteWs = path.join(tmp, "remote-ws")
      const remoteUnpack = path.join(tmp, "remote-unpack")
      const remotePack = path.join(tmp, "remote.otpack")

      const r1 = await runCli(
        ["import-manuscript", msFile, "--dir", remoteWs, "--deterministic", "--server", serverUrl, "--json"],
        { cwd: tmp, env },
      )
      expect({ exitCode: r1.exitCode, stderr: r1.stderr }).toEqual({ exitCode: 0, stderr: "" })

      const r2 = await runCli(
        ["pack", remoteWs, "--out", remotePack, "--server", serverUrl, "--json"],
        { cwd: tmp, env },
      )
      expect({ exitCode: r2.exitCode, stderr: r2.stderr }).toEqual({ exitCode: 0, stderr: "" })

      const r3 = await runCli(
        ["unpack", remotePack, "--dir", remoteUnpack, "--yes", "--server", serverUrl, "--json"],
        { cwd: tmp, env },
      )
      expect({ exitCode: r3.exitCode, stderr: r3.stderr }).toEqual({ exitCode: 0, stderr: "" })

      expect(receivedPaths).toEqual([
        OPENTROPE_ENDPOINTS.importManuscript,
        OPENTROPE_ENDPOINTS.pack,
        OPENTROPE_ENDPOINTS.unpack,
      ])
    } finally {
      httpServer.stop(true)
    }
  }, 30_000)
})
