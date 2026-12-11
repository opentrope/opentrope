/** @jsxImportSource @opentui/solid */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, test } from "bun:test"
import {
  extractOpenTropeConfig,
  isStorySessionActive,
  loadStoryWorkspaceSnapshot,
  setGlobalStoryModeOverrideValue,
  shouldSuppressCodingDiagnostics,
} from "../../src/feature-plugins/story/state"

const tempDirs: string[] = []

function createStoryDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-tui-plugin-"))
  tempDirs.push(dir)
  fs.mkdirSync(path.join(dir, ".opentrope"), { recursive: true })
  fs.mkdirSync(path.join(dir, "设定", "角色"), { recursive: true })
  fs.mkdirSync(path.join(dir, "设定", "预设"), { recursive: true })
  fs.mkdirSync(path.join(dir, "大纲"), { recursive: true })
  fs.mkdirSync(path.join(dir, "正文"), { recursive: true })
  fs.mkdirSync(path.join(dir, "追踪", "branches"), { recursive: true })

  fs.writeFileSync(
    path.join(dir, "追踪", "variables.current.json"),
    JSON.stringify({ position: { chapter: 1, location: "青云峰" } }),
  )
  fs.writeFileSync(path.join(dir, "正文", "第001章_序幕.md"), "# 第一章\n\n风起青萍之末。")
  fs.writeFileSync(
    path.join(dir, "设定", "预设", "文风.preset.json"),
    JSON.stringify({
      name: "测试预设",
      prompts: [{ identifier: "p1", name: "核心文风", content: "克制凝练", enabled: true }],
    }),
  )
  fs.writeFileSync(
    path.join(dir, "设定", "角色", "主角.card.json"),
    JSON.stringify({
      spec: "chara_card_v3",
      data: { name: "林尘", first_mes: "雨夜山门。", alternate_greetings: ["大殿对峙。"] },
    }),
  )
  fs.writeFileSync(path.join(dir, "追踪", "branches", "trial-1.json"), "{}")
  return dir
}

afterEach(() => {
  setGlobalStoryModeOverrideValue(false)
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe("packages/tui thin OpenTrope story integration", () => {
  test("suppresses coding-only LSP diagnostics in story modes while preserving normal coding sessions", () => {
    const storyDir = createStoryDir()
    const codeDir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-code-dir-"))
    tempDirs.push(codeDir)

    // Normal coding session keeps LSP diagnostics
    expect(
      shouldSuppressCodingDiagnostics({
        agentId: "build",
        filePath: path.join(codeDir, "src/index.ts"),
        directory: codeDir,
      }),
    ).toBe(false)

    // Story modes suppress coding-only LSP diagnostics
    expect(shouldSuppressCodingDiagnostics({ agentId: "write", filePath: "foo.md", directory: codeDir })).toBe(true)
    expect(shouldSuppressCodingDiagnostics({ agentId: "tavern", filePath: "foo.md", directory: codeDir })).toBe(true)
    expect(shouldSuppressCodingDiagnostics({ agentId: "plan", filePath: "foo.md", directory: storyDir })).toBe(true)
    expect(
      shouldSuppressCodingDiagnostics({
        agentId: "build",
        filePath: path.join(storyDir, "正文/第001章.md"),
        directory: storyDir,
      }),
    ).toBe(true)

    expect(isStorySessionActive({ agentId: "build", directory: codeDir })).toBe(false)
    expect(isStorySessionActive({ agentId: "build", directory: storyDir })).toBe(true)
    expect(isStorySessionActive({ agentId: "tavern", directory: codeDir })).toBe(true)
  })

  test("extracts OpenTrope config bindings and hydrates workspace snapshot from disk", () => {
    const storyDir = createStoryDir()
    const snap = loadStoryWorkspaceSnapshot(storyDir)
    expect(snap.summary.isStoryProject).toBe(true)
    expect(snap.summary.chapterCount).toBe(1)
    expect(snap.variables).toEqual({ position: { chapter: 1, location: "青云峰" } })
    expect(snap.branches.map((b) => b.name)).toContain("main")
    expect(snap.branches.map((b) => b.name)).toContain("trial-1")
    expect(snap.preset?.name).toBe("测试预设")
    expect(snap.greetings).toHaveLength(2)

    const cfg = extractOpenTropeConfig([
      {
        type: "document",
        info: {
          opentrope: {
            mode: "tavern",
            preset_bindings: [{ provider_id: "newapi", model_glob: "*gemini*", preset: "文风.preset.json" }],
          },
        },
      },
    ])
    expect(cfg.configured).toBe(true)
    expect(cfg.defaultMode).toBe("tavern")
    expect(cfg.presetBindings).toHaveLength(1)
  })
})
