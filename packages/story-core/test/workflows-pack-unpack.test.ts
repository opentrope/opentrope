/**
 * Unit tests for `opentrope pack` / `opentrope unpack` (`.otpack` ZIP format),
 * 3 pack levels, strict credential/provider/path sanitization, zip-slip/bomb/SHA-256
 * security safeguards, conflict prompting, state restoration, and standard ZIP interop.
 */

import { afterEach, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { MAIN_BRANCH_ID, StoryStateStore, SummaryEngine, type VariableTree } from "@opentrope/story-state"
import {
  INITIAL_VARIABLES_ARCHIVE_PATH,
  POST_UNPACK_HUB_HINT,
  ZipSecurityError,
  createZipArchive,
  inspectPackArchive,
  packWorkspace,
  readZipArchive,
  sanitizeOpenTropeConfig,
  unpackWorkspace,
  type ConflictDecision,
  type PackManifest,
} from "../src/index.ts"

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function buildPopulatedWorkspace(rootDir: string): {
  readonly initialVars: VariableTree
  readonly latestGold: number
  readonly presetPath: string
} {
  for (const sub of [
    "设定/角色",
    "设定/世界观",
    "设定/预设",
    "大纲",
    "正文/.history",
    "追踪/branches",
    ".opentrope/sessions",
  ]) {
    fs.mkdirSync(path.join(rootDir, sub), { recursive: true })
  }

  const presetPath = path.join(rootDir, "设定", "预设", "novel.preset.json")
  fs.writeFileSync(presetPath, JSON.stringify({ name: "文风预设", temperature: 0.85, prompts: [] }, null, 2))
  fs.writeFileSync(path.join(rootDir, "设定", "角色", "温南枝.card.json"), JSON.stringify({ spec: "chara_card_v3", data: { name: "温南枝" } }, null, 2))
  fs.writeFileSync(path.join(rootDir, "设定", "世界观", "云州.lorebook.json"), JSON.stringify({ name: "云州世界书", entries: [] }, null, 2))
  fs.writeFileSync(path.join(rootDir, "设定", "文风.md"), "# 文风锚点\n短句快切。\n")
  fs.writeFileSync(path.join(rootDir, "大纲", "大纲.md"), "# 全书大纲：《云州夜话》\n")
  fs.writeFileSync(path.join(rootDir, "大纲", "细纲_第001章.md"), "# 第1章细纲\n雨夜铜钥。\n")

  fs.writeFileSync(path.join(rootDir, "正文", "第001章_霜灯铜钥.md"), "## 第1章 霜灯铜钥\n夜雨打在南市青瓦上。\n")
  fs.writeFileSync(path.join(rootDir, "正文", ".history", "第001章_霜灯铜钥.20261219-120000.md"), "旧草稿不应被打包。\n")

  // Config with secrets, providers, models, absolute paths (both inside and outside workspace), JSONC comments!
  const configText = `{
  // Sensitive top-level entries that must NEVER enter .otpack
  "providers": {
    "newapi": {
      "protocol": "openai-compatible",
      "baseURL": "https://secret.relay.invalid/v1",
      "apiKey": "sk-super-secret-live-key-999999",
      "headers": {
        "Authorization": "Bearer top-secret-bearer"
      }
    }
  },
  "provider": {
    "legacy": { "apiKey": "sk-legacy-secret" }
  },
  "model": "newapi/glm-5",
  "small_model": "newapi/glm-4-flash",
  "apiKey": "sk-top-level-secret",
  "opentrope": {
    "mode": "write",
    "settlement": "auto",
    "build_preset": "light",
    "locale": "zh",
    "experimental": {
      "subscription_logins": true
    },
    "models": {
      "main": "newapi/glm-5",
      "planner": "newapi/claude-sonnet",
      "logistics": "newapi/gemini-flash"
    },
    "preset_bindings": [
      {
        "provider_id": "*",
        "model_glob": "*glm*",
        "preset": "${presetPath.replace(/\\/g, "\\\\")}",
        "apiKey": "sk-sneaky-binding-key",
        "headers": { "Authorization": "Bearer sneaky" },
        "enabled": true
      },
      {
        "provider_id": "*",
        "model_glob": "*outside*",
        "preset": "/Users/alice/private/outside.preset.json",
        "enabled": true
      }
    ],
    "stream_to_disk": {
      "enabled": true,
      "strip_host_tools": true,
      "clamp_tool_turn_temperature": 0.7,
      "strip_prefill_on_tool_turns": true
    }
  }
}`
  fs.writeFileSync(path.join(rootDir, "opentrope.jsonc"), configText, "utf-8")

  fs.writeFileSync(
    path.join(rootDir, ".opentrope", "project.json"),
    JSON.stringify({ title: "云州夜话", format: "long" }, null, 2),
  )
  fs.writeFileSync(
    path.join(rootDir, ".opentrope", "session-state.json"),
    JSON.stringify({ mode: "write", activeBranchId: "main" }, null, 2),
  )
  fs.writeFileSync(
    path.join(rootDir, ".opentrope", "sessions", "sess_001.json"),
    JSON.stringify({ secretTranscript: "should-not-be-packed" }),
  )
  fs.writeFileSync(
    path.join(rootDir, ".opentrope", "overlays.json"),
    JSON.stringify(
      {
        version: 2,
        activeOverlayMode: "write",
        selectedGreetingIndex: 0,
        overlaysByPreset: {
          novel: {
            presetId: "novel",
            presetName: "文风预设",
            write: { mode: "write", promptOverrides: { nsfw: false }, regexOverrides: {} },
            tavern: { mode: "tavern", promptOverrides: {}, regexOverrides: {} },
          },
        },
        worldbookOverrides: {},
        styleSectionOverrides: {},
        token: "should-be-stripped-token",
      },
      null,
      2,
    ),
  )
  fs.writeFileSync(
    path.join(rootDir, ".opentrope", "xbgetvar-map.json"),
    JSON.stringify(
      {
        mappings: {
          "ns.style": `file:${path.join(rootDir, "设定", "文风.md")}`,
          "ns.leaked": { source: "file", path: "/etc/passwd" },
          "ns.summary": "summary",
        },
      },
      null,
      2,
    ),
  )

  const initialVars: VariableTree = {
    position: { volume: 1, chapter: 0, story_time: "开篇", scene: "南市钟表行" },
    gold: 100,
    characters: {
      陆知秋: { identity: "主角", location: "南市钟表行", goal: "查明旧账", state: "正常", resources: ["铜钥"], relationships: {}, knowledge: [] },
    },
  }
  const latestGold = 777

  const store = new StoryStateStore({
    projectRoot: rootDir,
    initialVariables: initialVars,
    autoSyncFiles: true,
  })
  const ch1 = store.commitChapterSnapshot({
    chapterNumber: 1,
    title: "霜灯铜钥",
    content: "夜雨打在南市青瓦上。",
    patches: [
      { op: "replace", path: "/position/chapter", value: 1 },
      { op: "replace", path: "/gold", value: latestGold },
    ],
  })
  new SummaryEngine(store).recordChapterSummary({
    branchId: MAIN_BRANCH_ID,
    volumeNumber: 1,
    chapterNumber: 1,
    title: "霜灯铜钥",
    content: "陆知秋携带铜钥夜访南市钟表行。",
    keyFacts: ["铜钥交接", "仪卫逼近"],
    sourceSnapshotIds: [ch1.id],
  })
  const fork = store.forkBranch(ch1.id, "what-if-rehearsal", { mode: "tavern" })
  store.appendFloor(fork.id, {
    role: "assistant",
    content: "暗道分支演出内容。",
    patches: [{ op: "replace", path: "/gold", value: 555 }],
  })
  store.syncDerivedViews()
  store.close()

  return { initialVars, latestGold, presetPath }
}

describe("Workspace pack / unpack (.otpack)", () => {
  test("packs exact file lists and manifest at share, manuscript, and full levels while stripping secrets & paths", async () => {
    const bookDir = makeTempDir("otpack-book-")
    const outDir = makeTempDir("otpack-out-")
    const { initialVars } = buildPopulatedWorkspace(bookDir)

    // 1. Default share pack
    const shareOut = path.join(outDir, "share.otpack")
    const shareRes = await packWorkspace({ workspaceDir: bookDir, outPath: shareOut, level: "share" })
    const sharePaths = shareRes.manifest.files.map((f) => f.path)

    expect(shareRes.manifest.formatVersion).toBe(1)
    expect(shareRes.manifest.level).toBe("share")
    expect(shareRes.manifest.title).toBe("云州夜话")
    expect(sharePaths).toContain("设定/角色/温南枝.card.json")
    expect(sharePaths).toContain("设定/世界观/云州.lorebook.json")
    expect(sharePaths).toContain("设定/预设/novel.preset.json")
    expect(sharePaths).toContain("设定/文风.md")
    expect(sharePaths).toContain("大纲/大纲.md")
    expect(sharePaths).toContain("大纲/细纲_第001章.md")
    expect(sharePaths).toContain("opentrope.json")
    expect(sharePaths).toContain(".opentrope/overlays.json")
    expect(sharePaths).toContain(".opentrope/xbgetvar-map.json")
    expect(sharePaths).toContain(INITIAL_VARIABLES_ARCHIVE_PATH)

    // Must exclude manuscript, history, tracking, state.db, session data
    expect(sharePaths.some((p) => p.startsWith("正文/"))).toBe(false)
    expect(sharePaths.some((p) => p.startsWith("追踪/"))).toBe(false)
    expect(sharePaths.some((p) => p.includes("session"))).toBe(false)

    // Stripped list must accurately report everything stripped
    expect(shareRes.manifest.stripped).toContain("providers")
    expect(shareRes.manifest.stripped).toContain("provider")
    expect(shareRes.manifest.stripped).toContain("model")
    expect(shareRes.manifest.stripped).toContain("small_model")
    expect(shareRes.manifest.stripped).toContain("apiKey")
    expect(shareRes.manifest.stripped).toContain("opentrope.models")
    expect(shareRes.manifest.stripped).toContain("正文/")
    expect(shareRes.manifest.stripped).toContain("正文/.history/")
    expect(shareRes.manifest.stripped).toContain("追踪/")
    expect(shareRes.manifest.stripped).toContain("sessions")
    expect(shareRes.manifest.stripped.some((s) => s.startsWith("absolute_path:"))).toBe(true)

    // Verify sanitized opentrope.json, overlays.json, xbgetvar-map.json, and initial-variables.json inside ZIP
    const entries = readZipArchive(new Uint8Array(fs.readFileSync(shareOut)))
    const byName = new Map(entries.map((e) => [e.name, new TextDecoder().decode(e.data)]))
    const packedCfg = JSON.parse(byName.get("opentrope.json")!) as Record<string, unknown>

    expect(Object.keys(packedCfg)).toEqual(["opentrope"])
    const ot = packedCfg.opentrope as Record<string, unknown>
    expect(Object.keys(ot).sort()).toEqual(["build_preset", "mode", "preset_bindings", "settlement", "stream_to_disk"])
    expect(ot.mode).toBe("write")
    expect(ot.settlement).toBe("auto")
    expect(ot.build_preset).toBe("light")
    expect(ot.models).toBeUndefined()
    expect(ot.preset_bindings).toEqual([
      {
        provider_id: "*",
        model_glob: "*glm*",
        preset: "设定/预设/novel.preset.json",
        enabled: true,
      },
    ])

    const allArchivedText = [...byName.values()].join("\n")
    expect(allArchivedText).not.toContain("sk-super-secret-live-key")
    expect(allArchivedText).not.toContain("sk-legacy-secret")
    expect(allArchivedText).not.toContain("top-secret-bearer")
    expect(allArchivedText).not.toContain("sk-sneaky-binding-key")
    expect(allArchivedText).not.toContain("should-be-stripped-token")
    expect(allArchivedText).not.toContain("/Users/alice/private/outside.preset.json")
    expect(allArchivedText).not.toContain("/etc/passwd")
    expect(allArchivedText).not.toContain("should-not-be-packed")

    const packedXb = JSON.parse(byName.get(".opentrope/xbgetvar-map.json")!) as { mappings: Record<string, unknown> }
    expect(packedXb.mappings["ns.style"]).toBe("file:设定/文风.md")
    expect(packedXb.mappings["ns.leaked"]).toBeUndefined()
    expect(packedXb.mappings["ns.summary"]).toBe("summary")

    // Initial variables must come from EARLIEST snapshot (gold=100, chapter=0), NOT latest (gold=777)
    const packedInitVars = JSON.parse(byName.get(INITIAL_VARIABLES_ARCHIVE_PATH)!) as Record<string, unknown>
    expect(packedInitVars).toEqual(initialVars)

    // 2. Manuscript pack (`--include-manuscript`)
    const msOut = path.join(outDir, "manuscript.otpack")
    const msRes = await packWorkspace({ workspaceDir: bookDir, outPath: msOut, level: "manuscript" })
    const msPaths = msRes.manifest.files.map((f) => f.path)
    expect(msPaths).toContain("正文/第001章_霜灯铜钥.md")
    expect(msPaths.some((p) => p.startsWith("正文/.history/"))).toBe(false)
    expect(msPaths.some((p) => p.startsWith("追踪/"))).toBe(false)
    expect(msRes.manifest.stripped).toContain("正文/.history/")
    expect(msRes.manifest.stripped).toContain("追踪/")

    // 3. Full backup pack (`--full`), including placing output inside workspaceDir to verify no self-inclusion!
    const fullOut = path.join(bookDir, "设定", "self-inside.otpack")
    const fullRes = await packWorkspace({ workspaceDir: bookDir, outPath: fullOut, level: "full" })
    const fullPaths = fullRes.manifest.files.map((f) => f.path)
    expect(fullPaths).toContain("正文/第001章_霜灯铜钥.md")
    expect(fullPaths).toContain("追踪/state.db")
    expect(fullPaths).toContain("追踪/variables.current.json")
    expect(fullPaths).toContain("追踪/summaries.md")
    expect(fullPaths).not.toContain("设定/self-inside.otpack")
    expect(fullPaths.some((p) => p.startsWith("正文/.history/"))).toBe(false)
    expect(fullPaths.some((p) => p.endsWith("-wal") || p.endsWith("-shm"))).toBe(false)
    expect(fullPaths.some((p) => p.includes("session"))).toBe(false)
    expect(fullRes.manifest.stripped).toContain("providers")
    expect(fullRes.manifest.stripped).toContain("正文/.history/")

    // Verify standard ZIP interoperability with system `unzip -t` and/or Python `zipfile`
    if (Bun.which("unzip")) {
      const proc = Bun.spawnSync(["unzip", "-t", fullOut], { stdout: "pipe", stderr: "pipe" })
      expect(proc.exitCode).toBe(0)
    }
    if (Bun.which("python3")) {
      const pyCheck = Bun.spawnSync(
        [
          "python3",
          "-c",
          `import sys, zipfile, json
with zipfile.ZipFile(sys.argv[1], "r") as zf:
    assert zf.testzip() is None
    names = zf.namelist()
    assert "manifest.json" in names
    assert "追踪/state.db" in names
    m = json.loads(zf.read("manifest.json").decode("utf-8"))
    assert m["level"] == "full"
    assert len(m["files"]) == len(names) - 1
`,
          fullOut,
        ],
        { stdout: "pipe", stderr: "pipe" },
      )
      expect(pyCheck.exitCode).toBe(0)
    }
  })

  test("rejects zip-slip paths, extra unlisted entries, missing files, tampered SHA-256, symlinks, and caps", async () => {
    const tmp = makeTempDir("otpack-security-")
    const target = path.join(tmp, "target")
    const enc = (s: string) => new TextEncoder().encode(s)
    const sha = (data: Uint8Array) => createHash("sha256").update(data).digest("hex")

    const makeManifest = (files: PackManifest["files"]): Uint8Array =>
      enc(
        JSON.stringify({
          formatVersion: 1,
          opentropeVersion: "0.1.0-alpha.4",
          level: "share",
          createdAt: new Date().toISOString(),
          title: "Evil",
          files,
          stripped: [],
        }),
      )

    // 1. Zip-slip: ../evil.txt, /etc/passwd, Windows C:\evil.txt, backslash ..\evil.txt
    for (const evilPath of ["../evil.txt", "设定/../../evil.txt", "/etc/passwd", "C:/evil.txt", "..\\evil.txt"]) {
      const payload = enc("pwned")
      const archivePath = path.join(tmp, `slip-${sha(enc(evilPath)).slice(0, 8)}.otpack`)
      const zip = createZipArchive([
        { name: "manifest.json", data: makeManifest([{ path: evilPath, size: payload.byteLength, sha256: sha(payload) }]) },
        { name: evilPath, data: payload },
      ])
      fs.writeFileSync(archivePath, zip)
      await expect(unpackWorkspace({ archivePath, targetDir: target, yes: true })).rejects.toThrow(ZipSecurityError)
      expect(fs.existsSync(path.join(tmp, "evil.txt"))).toBe(false)
    }

    // 2. Extra unlisted entry in ZIP
    {
      const legit = enc("ok")
      const extra = enc("sneaky")
      const archivePath = path.join(tmp, "extra.otpack")
      const zip = createZipArchive([
        { name: "manifest.json", data: makeManifest([{ path: "设定/ok.md", size: legit.byteLength, sha256: sha(legit) }]) },
        { name: "设定/ok.md", data: legit },
        { name: "设定/unlisted.md", data: extra },
      ])
      fs.writeFileSync(archivePath, zip)
      await expect(unpackWorkspace({ archivePath, targetDir: target, yes: true })).rejects.toThrow(/unexpected file/i)
      expect(fs.existsSync(path.join(target, "设定", "ok.md"))).toBe(false)
    }

    // 3. Tampered SHA-256 (valid ZIP CRC, but manifest SHA-256 differs!)
    {
      const payload = enc("tampered content")
      const archivePath = path.join(tmp, "tampered.otpack")
      const zip = createZipArchive([
        {
          name: "manifest.json",
          data: makeManifest([{ path: "设定/doc.md", size: payload.byteLength, sha256: "0".repeat(64) }]),
        },
        { name: "设定/doc.md", data: payload },
      ])
      fs.writeFileSync(archivePath, zip)
      await expect(unpackWorkspace({ archivePath, targetDir: target, yes: true })).rejects.toThrow(/SHA-256/i)
      expect(fs.existsSync(path.join(target, "设定", "doc.md"))).toBe(false)
    }

    // 4. File count cap & total byte size cap
    {
      const a = enc("A".repeat(100))
      const b = enc("B".repeat(100))
      const archivePath = path.join(tmp, "capped.otpack")
      const zip = createZipArchive([
        {
          name: "manifest.json",
          data: makeManifest([
            { path: "设定/a.md", size: a.byteLength, sha256: sha(a) },
            { path: "设定/b.md", size: b.byteLength, sha256: sha(b) },
          ]),
        },
        { name: "设定/a.md", data: a },
        { name: "设定/b.md", data: b },
      ])
      fs.writeFileSync(archivePath, zip)
      await expect(
        unpackWorkspace({ archivePath, targetDir: target, yes: true, limits: { maxFiles: 1 } }),
      ).rejects.toThrow(/cap|exceeding/i)
      await expect(
        unpackWorkspace({ archivePath, targetDir: target, yes: true, limits: { maxTotalBytes: 150 } }),
      ).rejects.toThrow(/cap|exceeds/i)
    }

    // 5. Decompression bomb (highly compressible 50KB payload against a 1KB maxTotalBytes cap)
    {
      const bomb = enc("Z".repeat(50_000))
      const archivePath = path.join(tmp, "bomb.otpack")
      const zip = createZipArchive([
        {
          name: "manifest.json",
          data: makeManifest([{ path: "设定/bomb.md", size: bomb.byteLength, sha256: sha(bomb) }]),
        },
        { name: "设定/bomb.md", data: bomb },
      ])
      fs.writeFileSync(archivePath, zip)
      await expect(
        unpackWorkspace({ archivePath, targetDir: target, yes: true, limits: { maxTotalBytes: 1024 } }),
      ).rejects.toThrow(ZipSecurityError)
    }

    // 6. UNIX symlink external file attribute inside ZIP rejected
    {
      const payload = enc("/etc/passwd")
      const zip = createZipArchive([{ name: "设定/link.md", data: payload }])
      // Patch Central Directory external file attributes (offset 38 in CD header) to UNIX symlink (0o120777 << 16)
      const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
      const eocdOff = zip.byteLength - 22
      const cdOff = view.getUint32(eocdOff + 16, true)
      view.setUint32(cdOff + 38, (0o120777 << 16) >>> 0, true)
      expect(() => readZipArchive(zip)).toThrow(/Symbolic links/i)
    }
  })

  test("round-trips share pack, seeds initial variables in fresh target, and handles conflicts safely", async () => {
    const srcDir = makeTempDir("otpack-rt-src-")
    const freshTarget = makeTempDir("otpack-rt-fresh-")
    const conflictTarget = makeTempDir("otpack-rt-conflict-")
    const outFile = path.join(makeTempDir("otpack-rt-zip-"), "share.otpack")

    const { initialVars } = buildPopulatedWorkspace(srcDir)
    await packWorkspace({ workspaceDir: srcDir, outPath: outFile, level: "share" })

    expect(inspectPackArchive(outFile).title).toBe("云州夜话")

    // 1. Fresh unpack seeds state.db from earliest initial variables & returns /hub hint
    const freshRes = await unpackWorkspace({ archivePath: outFile, targetDir: freshTarget })
    expect(freshRes.ok).toBe(true)
    expect(freshRes.initialVariablesSeeded).toBe(true)
    expect(freshRes.stateRestored).toBe(false)
    expect(freshRes.hint).toBe(POST_UNPACK_HUB_HINT)
    expect(freshRes.hint).toContain("/hub")

    const seededStore = new StoryStateStore({ projectRoot: freshTarget, autoSyncFiles: false })
    expect(seededStore.getBranchHead(MAIN_BRANCH_ID).variables).toEqual(initialVars)
    seededStore.close()

    // 2. Conflict target: failOnConflict does NOT mutate existing or new files
    fs.mkdirSync(path.join(conflictTarget, "大纲"), { recursive: true })
    fs.writeFileSync(path.join(conflictTarget, "大纲", "大纲.md"), "# 原有大纲\n")
    fs.writeFileSync(path.join(conflictTarget, "opentrope.json"), '{"opentrope":{"mode":"plan"}}\n')

    const failed = await unpackWorkspace({ archivePath: outFile, targetDir: conflictTarget, failOnConflict: true })
    expect(failed.ok).toBe(false)
    expect([...failed.conflicts].sort()).toEqual(["opentrope.json", "大纲/大纲.md"])
    expect(failed.extractedFiles).toEqual([])
    expect(fs.readFileSync(path.join(conflictTarget, "大纲", "大纲.md"), "utf-8")).toBe("# 原有大纲\n")
    expect(fs.existsSync(path.join(conflictTarget, "设定", "文风.md"))).toBe(false)

    // 3. Interactive abort leaves target 100% untouched
    const aborted = await unpackWorkspace({
      archivePath: outFile,
      targetDir: conflictTarget,
      onConflict: async () => "abort",
    })
    expect(aborted.ok).toBe(false)
    expect(aborted.aborted).toBe(true)
    expect(fs.existsSync(path.join(conflictTarget, "设定", "文风.md"))).toBe(false)

    // 4. Interactive per-file decisions (skip one, overwrite one)
    const prompted: string[] = []
    const interactiveRes = await unpackWorkspace({
      archivePath: outFile,
      targetDir: conflictTarget,
      onConflict: async (relPath): Promise<ConflictDecision> => {
        prompted.push(relPath)
        return relPath === "大纲/大纲.md" ? "skip" : "overwrite"
      },
    })
    expect(interactiveRes.ok).toBe(true)
    expect(prompted.sort()).toEqual(["opentrope.json", "大纲/大纲.md"])
    expect(interactiveRes.skippedFiles).toEqual(["大纲/大纲.md"])
    expect(interactiveRes.overwrittenFiles).toEqual(["opentrope.json"])
    expect(fs.readFileSync(path.join(conflictTarget, "大纲", "大纲.md"), "utf-8")).toBe("# 原有大纲\n")
    expect(JSON.parse(fs.readFileSync(path.join(conflictTarget, "opentrope.json"), "utf-8")).opentrope.mode).toBe("write")

    // 5. `--yes` overwrites all conflicts
    const yesRes = await unpackWorkspace({ archivePath: outFile, targetDir: conflictTarget, yes: true })
    expect(yesRes.ok).toBe(true)
    expect(yesRes.overwrittenFiles).toContain("大纲/大纲.md")
    expect(fs.readFileSync(path.join(conflictTarget, "大纲", "大纲.md"), "utf-8")).toContain("云州夜话")
  })

  test("sanitizeOpenTropeConfig drops external absolute paths and retains only shareable keys", () => {
    const tmp = makeTempDir("otpack-cfg-")
    const inside = path.join(tmp, "设定", "预设", "a.preset.json")
    const { sanitized, stripped } = sanitizeOpenTropeConfig(
      {
        providers: { openai: { apiKey: "sk-1" } },
        model: "openai/gpt-5",
        opentrope: {
          mode: "tavern",
          settlement: "inline-only",
          build_preset: "off",
          models: { main: "openai/gpt-5" },
          preset_bindings: [
            { provider_id: "*", model_glob: "*", preset: inside, enabled: true },
            { provider_id: "*", model_glob: "*bad*", preset: "C:\\secret\\bad.preset.json", enabled: true },
          ],
          stream_to_disk: { enabled: true },
        },
      },
      tmp,
    )
    expect(stripped).toContain("providers")
    expect(stripped).toContain("model")
    expect(stripped).toContain("opentrope.models")
    expect(stripped).toContain("absolute_path:opentrope.preset_bindings[0].preset")
    expect(stripped).toContain("absolute_path:opentrope.preset_bindings[1].preset")
    expect(sanitized).toEqual({
      opentrope: {
        mode: "tavern",
        settlement: "inline-only",
        build_preset: "off",
        preset_bindings: [{ provider_id: "*", model_glob: "*", preset: "设定/预设/a.preset.json", enabled: true }],
        stream_to_disk: { enabled: true },
      },
    })
  })
})
