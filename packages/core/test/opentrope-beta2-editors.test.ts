/**
 * Zero-mock unit & integration tests for OpenTrope v0.1.0-beta.2 backend APIs:
 * - Manuscript Split Chapter Editor (confinement, atomic save, 409 conflict, .history snapshots, reversible restore, CJK/EN stats, outline pairing)
 * - Native zero-token manuscript diagnostics (ai_patterns + chapter_check with accurate 1-based lines)
 * - Lossless CCv3 Card & Lorebook Studio CRUD (unknown extensions, negative insertion_order, PNG avatars)
 * - Live Regex & offline QuickJS WASM EJS sandbox validation
 * - Upgraded export-card (sourceCardPath, sibling PNG avatar, bundleWorkspaceLorebooks, bundleLorebookPaths, includeBase64)
 */

import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { deflateSync } from "node:zlib"
import { createMinimalPng, decodeCardFromPng } from "@opentrope/tavern-compat"
import {
  checkManuscriptContent,
  deleteCardAsset,
  deleteLorebookAsset,
  exportStoryCard,
  getCardAsset,
  getLorebookAsset,
  getManuscriptFile,
  initStoryWorkspace,
  listWorkspaceAssets,
  openTropeEventHub,
  patchStoryVariables,
  restoreManuscriptHistory,
  saveCardAsset,
  saveLorebookAsset,
  saveManuscriptFile,
  validateWorkspaceAsset,
  type OpenTropeSseEvent,
} from "../src/opentrope.js"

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

describe("OpenTrope v0.1.0-beta.2 Manuscript Editor", () => {
  test("rejects path traversal, secrets, hidden paths, and escaping symlinks", async () => {
    const dir = makeTempDir("ot-ms-sec-")
    const outsideDir = makeTempDir("ot-ms-outside-")
    const outsideFile = path.join(outsideDir, "secret.md")
    fs.writeFileSync(outsideFile, "TOP SECRET", "utf-8")

    await initStoryWorkspace({ dir, title: "安全边界测试", genre: "悬疑", mode: "long" })

    const badPaths = [
      "../secret.md",
      "正文/../../secret.md",
      "/etc/passwd",
      "opentrope.json",
      ".opentrope/session-state.json",
      "追踪/state.db",
      "正文/.history/foo/bar.md",
      "",
      "正文/\0bad.md",
    ]

    for (const bad of badPaths) {
      await expect(getManuscriptFile({ dir, path: bad })).rejects.toThrow()
      await expect(saveManuscriptFile({ dir, path: bad, content: "hacked" })).rejects.toThrow()
    }

    // Symlink escape check (skip on Windows if unprivileged symlink creation is disallowed)
    if (process.platform !== "win32") {
      const symlinkPath = path.join(dir, "正文", "第099章_外链.md")
      fs.symlinkSync(outsideFile, symlinkPath)
      await expect(getManuscriptFile({ dir, path: "正文/第099章_外链.md" })).rejects.toThrow(/escapes workspace/i)
      await expect(
        saveManuscriptFile({ dir, path: "正文/第099章_外链.md", content: "overwrite attempt" }),
      ).rejects.toThrow(/escapes workspace/i)
      expect(fs.readFileSync(outsideFile, "utf-8")).toBe("TOP SECRET")
    }

    // Restore history path confinement
    await expect(
      restoreManuscriptHistory({ dir, path: "正文/第001章.md", historyPath: "opentrope.json" }),
    ).rejects.toThrow()
    await expect(
      restoreManuscriptHistory({ dir, path: "正文/第001章.md", historyPath: "正文/.history/../../secret.md" }),
    ).rejects.toThrow()
  })

  test("supports read, outline pairing, CJK/EN stats, atomic save, .history snapshots, 409 conflict, force save, and reversible restore", async () => {
    const dir = makeTempDir("ot-ms-flow-")
    await initStoryWorkspace({ dir, title: "雨夜剑客", genre: "武侠", mode: "long" })

    const events: OpenTropeSseEvent[] = []
    const unsub = openTropeEventHub.subscribe((evt) => events.push(evt), dir)

    try {
      // Seed chapter 1 + paired chapter outline + chapter 2 without specific细纲
      fs.writeFileSync(path.join(dir, "大纲", "细纲_第001章.md"), "# 第1章细纲：雨夜客栈\n主角初遇神秘剑客。\n", "utf-8")
      const v1Content = "# 第一章 雨夜客栈\n\n窗外大雨滂沱，Hello world 2026。\n"
      fs.writeFileSync(path.join(dir, "正文", "第001章_雨夜客栈.md"), v1Content, "utf-8")
      fs.writeFileSync(path.join(dir, "正文", "第002章_归途.md"), "# 第二章 归途\n\n晨雾未散。\n", "utf-8")

      // 1. GET pairs 第001章 -> 细纲_第001章.md, computes accurate CJK/EN stats
      const read1 = await getManuscriptFile({ dir, path: "正文/第001章_雨夜客栈.md" })
      expect(read1.ok).toBe(true)
      expect(read1.relativePath).toBe("正文/第001章_雨夜客栈.md")
      expect(read1.content).toBe(v1Content)
      expect(read1.pairedOutlinePath).toBe("大纲/细纲_第001章.md")
      expect(read1.availableOutlines.map((o) => o.relativePath)).toContain("大纲/细纲_第001章.md")
      expect(read1.availableOutlines.map((o) => o.relativePath)).toContain("大纲/大纲.md")
      expect(read1.stats.cjkChars).toBe(13) // 第一章雨夜客栈窗外大雨滂沱
      expect(read1.stats.enWords).toBe(2) // Hello, world
      expect(read1.stats.lineCount).toBe(4)
      expect(read1.history).toHaveLength(0)

      // Chapter 2 falls back to 大纲/大纲.md
      const read2 = await getManuscriptFile({ dir, path: "正文/第002章_归途.md" })
      expect(read2.pairedOutlinePath).toBe("大纲/大纲.md")

      // 2. Save v2 with matching expectedSha256 -> creates 正文/.history/<stem>/... snapshot & emits SSE
      const v2Content = "# 第一章 雨夜客栈\n\n窗外大雨滂沱，灯火摇曳，剑客推门而入。\n"
      const saveV2 = await saveManuscriptFile({
        dir,
        path: "正文/第001章_雨夜客栈.md",
        content: v2Content,
        expectedSha256: read1.sha256,
      })
      expect(saveV2.ok).toBe(true)
      if (!saveV2.ok) throw new Error("Expected saveV2 to succeed")
      expect(saveV2.snapshotCreated).toMatch(/^正文\/\.history\/第001章_雨夜客栈\/\d{8}-\d{6}-\d{3}_[a-f0-9]{8}\.md$/)
      expect(saveV2.history).toHaveLength(1)
      expect(saveV2.history[0]!.sha256).toBe(read1.sha256)
      expect(events.some((e) => e.type === "opentrope.outline.updated" && e.reason === "chapter-written")).toBe(true)

      // 3. Save with stale expectedSha256 (v1 sha) -> conflict without overwriting disk!
      const v3Attempt = "# 第一章 雨夜客栈\n\n过期草稿覆盖尝试。\n"
      const conflictRes = await saveManuscriptFile({
        dir,
        path: "正文/第001章_雨夜客栈.md",
        content: v3Attempt,
        expectedSha256: read1.sha256,
      })
      expect(conflictRes.ok).toBe(false)
      if (conflictRes.ok) throw new Error("Expected conflict response")
      expect(conflictRes.conflict).toBe(true)
      expect(conflictRes.currentSha256).toBe(saveV2.sha256)
      expect(conflictRes.diskContent).toBe(v2Content)
      expect(fs.readFileSync(path.join(dir, "正文", "第001章_雨夜客栈.md"), "utf-8")).toBe(v2Content)

      // 4. Force save overwrites disk and snapshots v2
      const v3Content = "# 第一章 雨夜客栈\n\n强制保存的新修订稿。\n"
      const forcedSave = await saveManuscriptFile({
        dir,
        path: "正文/第001章_雨夜客栈.md",
        content: v3Content,
        expectedSha256: read1.sha256,
        force: true,
      })
      expect(forcedSave.ok).toBe(true)
      if (!forcedSave.ok) throw new Error("Expected forcedSave to succeed")
      expect(forcedSave.snapshotCreated).toBeTruthy()
      expect(forcedSave.history.length).toBe(2)

      // 5. Reversible restore back to v1 snapshot -> first backs up v3 into .history!
      const restored = await restoreManuscriptHistory({
        dir,
        path: "正文/第001章_雨夜客栈.md",
        historyPath: saveV2.snapshotCreated!,
      })
      expect(restored.ok).toBe(true)
      expect(restored.content).toBe(v1Content)
      expect(restored.sha256).toBe(read1.sha256)
      expect(restored.backupCreated).toBeTruthy()
      expect(restored.history.length).toBe(3)
      expect(events.some((e) => e.type === "opentrope.outline.updated" && e.reason === "manuscript-restored")).toBe(true)

      // Prove reversibility: restore back to the v3 backup created during restore!
      const undoRestore = await restoreManuscriptHistory({
        dir,
        path: "正文/第001章_雨夜客栈.md",
        historyPath: restored.backupCreated!,
      })
      expect(undoRestore.ok).toBe(true)
      expect(undoRestore.content).toBe(v3Content)
      expect(undoRestore.sha256).toBe(forcedSave.sha256)

      // 6. Saving an outline file does NOT create chapter .history snapshots
      const outlineSave = await saveManuscriptFile({
        dir,
        path: "大纲/细纲_第001章.md",
        content: "# 第1章细纲：雨夜客栈（修订）\n新增伏笔。\n",
      })
      expect(outlineSave.ok).toBe(true)
      if (!outlineSave.ok) throw new Error("Expected outline save to succeed")
      expect(outlineSave.snapshotCreated).toBeUndefined()
      expect(outlineSave.history).toHaveLength(0)
    } finally {
      unsub()
    }
  })

  test("pairs short-form 正文.md with 小节大纲.md and auto-detects short format in manuscriptCheck", async () => {
    const dir = makeTempDir("ot-ms-short-")
    await initStoryWorkspace({ dir, title: "一念惊鸿", genre: "言情", mode: "short" })

    const readShort = await getManuscriptFile({ dir, path: "正文.md" })
    expect(readShort.pairedOutlinePath).toBe("小节大纲.md")

    const check = await checkManuscriptContent({
      dir,
      path: "正文.md",
      content: "# 一念惊鸿\n\n他站在门外，声音不大，却让全场安静下来。\n",
    })
    expect(check.bookFormat).toBe("short")
  })

  test("runs zero-token ai_patterns + chapter_check with accurate 1-based line numbers", async () => {
    const dir = makeTempDir("ot-ms-check-")
    await initStoryWorkspace({ dir, title: "诊断测试", genre: "奇幻", platform: "起点", mode: "long" })

    const sample = [
      "# 第1章 初入幽谷", // line 1
      "", // line 2
      "他不是为了钱，而是为了那块令牌。", // line 3 -> ai_patterns: not-is-comparison
      "她声音不大，却字字清晰地落进耳中。", // line 4 -> ai_patterns: voice-contrast
      "林远神色平静得好像在谈论明天的天气。", // line 5 -> ai_patterns: calm-simile
      "---", // line 6 -> chapter_check: markdown-divider
      "他停下脚步...回头看了一眼。", // line 7 -> chapter_check: ellipsis
      "# 第1章 初入幽谷", // line 8 -> chapter_check: duplicate heading
    ].join("\n")

    const res = await checkManuscriptContent({
      dir,
      path: "正文/第001章_初入幽谷.md",
      content: sample,
    })

    expect(res.ok).toBe(true)
    expect(res.bookFormat).toBe("long")
    expect(res.issueCount).toBeGreaterThan(0)
    expect(res.cjkChars).toBeGreaterThan(40)
    expect(res.score).toBeLessThan(100)

    const voiceFinding = res.diagnostics.find((d) => d.source === "ai_patterns" && d.ruleId === "voice-contrast")
    expect(voiceFinding).toBeDefined()
    expect(voiceFinding?.line).toBe(4)

    const calmFinding = res.diagnostics.find((d) => d.source === "ai_patterns" && d.ruleId === "calm-simile")
    expect(calmFinding).toBeDefined()
    expect(calmFinding?.line).toBe(5)

    const dividerFinding = res.diagnostics.find((d) => d.source === "chapter_check" && d.ruleId === "markdown-divider")
    expect(dividerFinding).toBeDefined()
    expect(dividerFinding?.line).toBe(6)

    const ellipsisFinding = res.diagnostics.find((d) => d.source === "chapter_check" && d.ruleId === "ellipsis")
    expect(ellipsisFinding).toBeDefined()
    expect(ellipsisFinding?.line).toBe(7)

    const dupFinding = res.diagnostics.find(
      (d) => d.source === "chapter_check" && d.category === "heading" && d.line === 8,
    )
    expect(dupFinding).toBeDefined()
  })
})

describe("OpenTrope v0.1.0-beta.2 Visual Card & Lorebook Studio + Export", () => {
  test("performs lossless CCv3 card CRUD preserving unknown extensions, top-level fields, and PNG avatars", async () => {
    const dir = makeTempDir("ot-studio-card-")
    await initStoryWorkspace({ dir, title: "工坊测试", genre: "玄幻", mode: "long" })

    // Seed an imported-style card with rich third-party extensions and top-level vendor fields
    const seededCardPath = path.join(dir, "设定", "角色卡", "沈墨.card.json")
    fs.mkdirSync(path.dirname(seededCardPath), { recursive: true })
    const seededRaw = {
      spec: "chara_card_v3",
      spec_version: "3.0",
      custom_vendor_header: "preserve-me-top",
      data: {
        name: "沈墨",
        description: "剑阁执剑长老。",
        personality: "沉静寡言",
        scenario: "寒潭试剑",
        first_mes: "剑未出鞘，雪先落肩。",
        mes_example: "",
        creator_notes: "原始备注",
        system_prompt: "",
        post_history_instructions: "",
        alternate_greetings: ["备选开场白一"],
        tags: ["剑修", "长老"],
        creator: "author-x",
        character_version: "1.2",
        custom_data_vendor_field: { flag: true, level: 7 },
        extensions: {
          chub: { full_path: "author-x/shenmo", id: 998877 },
          my_vendor_plugin: { nested: ["a", "b"], enabled: true },
          depth_prompt: { prompt: "保持冷峻语气", depth: 2, role: "system" },
          regex_scripts: [
            {
              id: "strip-note",
              scriptName: "Strip Author Note",
              findRegex: "/\\[注:.*?\\]/g",
              replaceString: "",
              placement: [2],
              customScriptField: "keep-me",
            },
          ],
        },
        character_book: {
          name: "沈墨随身条目",
          entries: [
            {
              id: 1,
              keys: ["寒潭"],
              comment: "寒潭剑意",
              content: "寒潭之下镇压古剑。",
              insertion_order: -15,
              enabled: true,
              position: "before_char",
              extensions: { vendor_entry_tag: "ancient" },
            },
          ],
        },
      },
    }
    fs.writeFileSync(seededCardPath, JSON.stringify(seededRaw, null, 2), "utf-8")

    // GET card
    const loaded = await getCardAsset({ dir, path: "设定/角色卡/沈墨.card.json" })
    expect(loaded.ok).toBe(true)
    expect(loaded.card.name).toBe("沈墨")
    expect(loaded.rawExtensions.chub).toEqual({ full_path: "author-x/shenmo", id: 998877 })
    expect(loaded.rawTopLevelFields.custom_vendor_header).toBe("preserve-me-top")
    expect(loaded.characterBookSummary).toEqual({ name: "沈墨随身条目", entryCount: 1 })

    // PUT updated card WITHOUT resending unknown extensions or characterBook + upload custom PNG avatar
    const minimalPng = createMinimalPng()
    const saved = await saveCardAsset({
      dir,
      path: "设定/角色卡/沈墨.card.json",
      card: {
        ...loaded.card,
        description: "修订后的剑阁大长老描述。",
        extensions: { opentrope: { pacingRole: "mentor" } }, // intentionally omit chub & my_vendor_plugin!
        regexScripts: [
          ...loaded.regexScripts,
          {
            id: "replace-slash",
            scriptName: "Normalize Slash",
            findRegex: "/--/g",
            replaceString: "——",
            placement: [2],
          },
        ],
      },
      avatarBase64: `data:image/png;base64,${Buffer.from(minimalPng).toString("base64")}`,
    })

    expect(saved.ok).toBe(true)
    expect(saved.created).toBe(false)
    expect(saved.avatarRelativePath).toBe("设定/角色卡/沈墨.png")
    expect(saved.avatarDataUrl?.startsWith("data:image/png;base64,")).toBe(true)
    expect(saved.regexScripts).toHaveLength(2)

    // Verify lossless survival directly on disk JSON
    const diskJson = JSON.parse(fs.readFileSync(seededCardPath, "utf-8")) as {
      custom_vendor_header: string
      data: {
        description: string
        custom_data_vendor_field: { flag: boolean; level: number }
        extensions: Record<string, unknown>
        character_book: { entries: Array<{ insertion_order: number; extensions: Record<string, unknown> }> }
      }
    }
    expect(diskJson.custom_vendor_header).toBe("preserve-me-top")
    expect(diskJson.data.description).toBe("修订后的剑阁大长老描述。")
    expect(diskJson.data.custom_data_vendor_field).toEqual({ flag: true, level: 7 })
    expect(diskJson.data.extensions.chub).toEqual({ full_path: "author-x/shenmo", id: 998877 })
    expect(diskJson.data.extensions.my_vendor_plugin).toEqual({ nested: ["a", "b"], enabled: true })
    expect(diskJson.data.extensions.depth_prompt).toEqual({ prompt: "保持冷峻语气", depth: 2, role: "system" })
    expect(diskJson.data.extensions.opentrope).toEqual({ pacingRole: "mentor" })
    expect(diskJson.data.character_book.entries[0]!.insertion_order).toBe(-15)
    expect(diskJson.data.character_book.entries[0]!.extensions.vendor_entry_tag).toBe("ancient")

    // Reject non-PNG avatar payload
    await expect(
      saveCardAsset({
        dir,
        path: "设定/角色卡/沈墨.card.json",
        card: loaded.card,
        avatarBase64: Buffer.from("NOT_A_PNG_IMAGE", "utf-8").toString("base64"),
      }),
    ).rejects.toThrow(/valid PNG/i)

    // Create a brand new card without specifying path -> lands in 设定/角色卡/<sanitizedName>.card.json
    const created = await saveCardAsset({
      dir,
      card: {
        name: "苏晚晴",
        description: "丹宗少主",
      },
    })
    expect(created.created).toBe(true)
    expect(created.relativePath).toBe("设定/角色卡/苏晚晴.card.json")

    // List workspace assets
    const listing = await listWorkspaceAssets({ dir })
    expect(listing.cards.map((c) => c.relativePath)).toContain("设定/角色卡/沈墨.card.json")
    expect(listing.cards.map((c) => c.relativePath)).toContain("设定/角色卡/苏晚晴.card.json")
    const shenmoItem = listing.cards.find((c) => c.relativePath === "设定/角色卡/沈墨.card.json")
    expect(shenmoItem?.hasAvatar).toBe(true)
    expect(shenmoItem?.regexCount).toBe(2)

    // Delete card + sibling avatar
    const deleted = await deleteCardAsset({ dir, path: "设定/角色卡/沈墨.card.json", deleteAvatar: true })
    expect(deleted.ok).toBe(true)
    expect(deleted.deletedAvatar).toBe(true)
    expect(fs.existsSync(seededCardPath)).toBe(false)
    expect(fs.existsSync(path.join(dir, "设定", "角色卡", "沈墨.png"))).toBe(false)
  })

  test("performs lossless Lorebook CRUD preserving negative insertion_order and unknown extensions", async () => {
    const dir = makeTempDir("ot-studio-lore-")
    await initStoryWorkspace({ dir, title: "世界书测试", genre: "奇幻", mode: "long" })

    const events: OpenTropeSseEvent[] = []
    const unsub = openTropeEventHub.subscribe((evt) => events.push(evt), dir)

    try {
      const created = await saveLorebookAsset({
        dir,
        lorebook: {
          name: "太虚界律",
          description: "核心法则",
          scan_depth: 6,
          token_budget: 2048,
          recursive_scanning: true,
          extensions: { vendor_book_meta: "v9" },
          entries: [
            {
              id: 10,
              keys: ["灵气", "灵脉"],
              secondary_keys: ["宗门"],
              comment: "前置XML外框",
              content: "<world_rules>",
              constant: true,
              selective: true,
              insertion_order: -100,
              enabled: true,
              position: 4,
              depth: 3,
              role: 0,
              selectiveLogic: 3,
              probability: 85,
              useProbability: true,
              case_sensitive: false,
              match_whole_words: true,
              exclude_recursion: true,
              prevent_recursion: false,
              delay_until_recursion: 2,
              group: "core-rules",
              extensions: { custom_st_plugin: { keep: 42 } },
            },
            {
              id: 11,
              keys: ["剑阵"],
              secondary_keys: [],
              comment: "负序剑阵",
              content: "九霄剑阵需七名金丹主持。",
              constant: false,
              selective: true,
              insertion_order: -5,
              enabled: true,
              position: "after_char",
              extensions: {},
            },
          ],
        },
      })

      expect(created.ok).toBe(true)
      expect(created.created).toBe(true)
      expect(created.relativePath).toBe("设定/世界书/太虚界律.lorebook.json")
      expect(created.lorebook.entries[0]!.insertion_order).toBe(-100)
      expect(created.lorebook.entries[1]!.insertion_order).toBe(-5)
      expect(events.some((e) => e.type === "opentrope.outline.updated")).toBe(true)
      expect(events.some((e) => e.type === "opentrope.switches.updated")).toBe(true)

      // Update entry 10 without passing custom_st_plugin -> lossless merge keeps it!
      const updated = await saveLorebookAsset({
        dir,
        path: created.relativePath,
        lorebook: {
          name: "太虚界律",
          entries: [
            {
              id: 10,
              keys: ["灵气", "灵脉"],
              secondary_keys: ["宗门"],
              comment: "前置XML外框（已改）",
              content: "<world_rules version='2'>",
              constant: true,
              selective: true,
              insertion_order: -250,
              enabled: true,
              position: 4,
              depth: 2,
              extensions: {},
            },
          ],
          extensions: {},
        },
      })
      expect(updated.created).toBe(false)

      const fetched = await getLorebookAsset({ dir, path: created.relativePath })
      expect(fetched.lorebook.entries).toHaveLength(1)
      expect(fetched.lorebook.entries[0]!.insertion_order).toBe(-250)
      expect(fetched.lorebook.entries[0]!.depth).toBe(2)
      expect(fetched.lorebook.entries[0]!.extensions.custom_st_plugin).toEqual({ keep: 42 })
      expect(fetched.rawExtensions.vendor_book_meta).toBe("v9")

      // Invalid numeric insertion_order rejected
      await expect(
        saveLorebookAsset({
          dir,
          path: created.relativePath,
          lorebook: {
            name: "太虚界律",
            entries: [{ id: 1, keys: [], content: "x", insertion_order: "not-a-number" }],
          },
        }),
      ).rejects.toThrow(/Invalid numeric field/i)

      // Delete lorebook
      const del = await deleteLorebookAsset({ dir, path: created.relativePath })
      expect(del.ok).toBe(true)
      expect(fs.existsSync(path.join(dir, created.relativePath))).toBe(false)
    } finally {
      unsub()
    }
  })

  test("validates Regex scripts and QuickJS WASM EJS templates against live workspace MVU variables", async () => {
    const dir = makeTempDir("ot-studio-val-")
    await initStoryWorkspace({ dir, title: "沙盒验证", genre: "仙侠", mode: "long", protagonistName: "陆青" })
    await patchStoryVariables({
      dir,
      patch: [
        { op: "add", path: "/realm", value: "金丹初期" },
        { op: "add", path: "/day", value: 12 },
      ],
    })

    // 1. Regex match & replace (/pattern/flags)
    const regexOk = await validateWorkspaceAsset({
      kind: "regex",
      findRegex: "/<status>[\\s\\S]*?<\\/status>/gi",
      replaceString: "[已隐藏]",
      sampleText: "正文开始。<status>HP:100</status>正文结束。",
    })
    expect(regexOk.kind).toBe("regex")
    if (regexOk.kind !== "regex") throw new Error("Expected regex result")
    expect(regexOk.ok).toBe(true)
    expect(regexOk.matched).toBe(true)
    expect(regexOk.output).toBe("正文开始。[已隐藏]正文结束。")

    // 2. Regex invalid syntax captured cleanly without throwing
    const regexBad = await validateWorkspaceAsset({
      kind: "regex",
      findRegex: "/[unclosed/g",
      replaceString: "",
      sampleText: "hello",
    })
    expect(regexBad.ok).toBe(false)
    expect(regexBad.error).toBeTruthy()

    // 3. EJS QuickJS WASM sandbox reads workspace MVU variables + merges override variables
    const ejsOk = await validateWorkspaceAsset({
      dir,
      kind: "ejs",
      template:
        "境界:<%= getvar('realm') %>|天数:<%= getvar('day') %>|覆写:<%= getvar('custom_flag') %><%_ if (getvar('day') > 10) { _%>|已破十日<%_ } _%>",
      variables: { custom_flag: "OK" },
    })
    expect(ejsOk.kind).toBe("ejs")
    if (ejsOk.kind !== "ejs") throw new Error("Expected ejs result")
    expect(ejsOk.ok).toBe(true)
    expect(ejsOk.rendered).toBe("境界:金丹初期|天数:12|覆写:OK|已破十日")

    // 4. EJS runtime/syntax error captured cleanly
    const ejsErr = await validateWorkspaceAsset({
      dir,
      kind: "ejs",
      template: "<% throw new Error('sandbox-boom') %>",
    })
    expect(ejsErr.ok).toBe(false)
    expect(ejsErr.error).toContain("sandbox-boom")
  })

  test("upgraded export-card supports sourceCardPath, sibling PNG avatar, bundleWorkspaceLorebooks, bundleLorebookPaths, and includeBase64 round-trip", async () => {
    const dir = makeTempDir("ot-studio-export-")
    await initStoryWorkspace({ dir, title: "导出验证", genre: "仙侠", mode: "long" })

    // Build a distinctive 2x2 PNG carrier so we prove sibling <stem>.png is embedded instead of 1x1 fallback
    const make2x2Png = (): Uint8Array => {
      const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
      const crcTable = new Uint32Array(256)
      for (let n = 0; n < 256; n += 1) {
        let c = n
        for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
        crcTable[n] = c >>> 0
      }
      const chunk = (type: string, data: Uint8Array): Uint8Array => {
        const out = new Uint8Array(12 + data.length)
        const view = new DataView(out.buffer)
        view.setUint32(0, data.length, false)
        for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i)
        out.set(data, 8)
        let crc = 0xffffffff
        for (let i = 4; i < 8 + data.length; i += 1) crc = crcTable[(crc ^ out[i]!) & 0xff]! ^ (crc >>> 8)
        view.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0, false)
        return out
      }
      const ihdr = new Uint8Array(13)
      const ihdrView = new DataView(ihdr.buffer)
      ihdrView.setUint32(0, 2, false) // width = 2
      ihdrView.setUint32(4, 2, false) // height = 2
      ihdr[8] = 8
      ihdr[9] = 6
      // 2 scanlines: each = filter(0) + 2 RGBA pixels (8 bytes)
      const raw = new Uint8Array([0, 255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255, 255])
      const idat = new Uint8Array(deflateSync(raw))
      const parts = [sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", new Uint8Array(0))]
      const total = parts.reduce((acc, p) => acc + p.length, 0)
      const png = new Uint8Array(total)
      let off = 0
      for (const p of parts) {
        png.set(p, off)
        off += p.length
      }
      return png
    }

    // Create a card with unknown extensions and a sibling 2x2 PNG avatar
    const avatarPng = make2x2Png()
    const cardRes = await saveCardAsset({
      dir,
      card: {
        spec: "chara_card_v3",
        spec_version: "3.0",
        data: {
          name: "叶轻舟",
          description: "沧海渔歌传人。",
          personality: "洒脱",
          scenario: "东海孤舟",
          first_mes: "海风微咸。",
          extensions: {
            vendor_export_marker: { token: "survive-png-export", version: 3 },
          },
        },
      },
      avatarBase64: Buffer.from(avatarPng).toString("base64"),
    })

    // Create two workspace lorebooks (one under 设定/世界书/, one under 设定/世界观/) with negative insertion_order
    const lore1 = await saveLorebookAsset({
      dir,
      lorebook: {
        name: "东海奇闻",
        entries: [
          {
            id: 1,
            keys: ["归墟"],
            comment: "归墟海眼",
            content: "归墟百年一开。",
            insertion_order: -42,
            enabled: true,
            position: "before_char",
            extensions: { tag: "sea" },
          },
        ],
      },
    })
    const lore2 = await saveLorebookAsset({
      dir,
      path: "设定/世界观/宗门戒律.lorebook.json",
      lorebook: {
        name: "宗门戒律",
        entries: [
          {
            id: 2,
            keys: ["戒律"],
            comment: "三不斩",
            content: "剑宗三不斩戒律。",
            insertion_order: 10,
            enabled: true,
            position: "after_char",
            extensions: {},
          },
        ],
      },
    })

    // 1. Export PNG with sourceCardPath + bundleWorkspaceLorebooks: true + includeBase64: true (no outPath -> no export/ clutter!)
    const pngExport = await exportStoryCard({
      dir,
      sourceCardPath: cardRes.relativePath,
      format: "png",
      bundleWorkspaceLorebooks: true,
      includeBase64: true,
    })
    expect(pngExport.ok).toBe(true)
    expect(pngExport.outPath).toBeUndefined()
    expect(fs.existsSync(path.join(dir, "export"))).toBe(false)
    expect(pngExport.suggestedFileName).toBe("叶轻舟.png")
    expect(pngExport.includedLorebookEntries).toBe(2)
    expect(pngExport.contentBase64).toBeTruthy()

    const exportedPngBytes = new Uint8Array(Buffer.from(pngExport.contentBase64!, "base64"))
    // Verify exported PNG used the custom 2x2 sibling avatar (IHDR width/height at offsets 16..23)
    const exportedView = new DataView(exportedPngBytes.buffer, exportedPngBytes.byteOffset, exportedPngBytes.byteLength)
    expect(exportedView.getUint32(16, false)).toBe(2)
    expect(exportedView.getUint32(20, false)).toBe(2)

    const decoded = decodeCardFromPng(exportedPngBytes)
    expect(decoded.card.data.name).toBe("叶轻舟")
    expect(decoded.card.data.extensions.vendor_export_marker).toEqual({ token: "survive-png-export", version: 3 })
    expect(decoded.card.data.character_book?.entries.map((e) => e.comment).sort()).toEqual(["三不斩", "归墟海眼"])
    const seaEntry = decoded.card.data.character_book?.entries.find((e) => e.comment === "归墟海眼")
    expect(seaEntry?.insertion_order).toBe(-42)

    // 2. Export JSON with explicit bundleLorebookPaths (only lore1, not lore2) + includeBase64: true
    const jsonExport = await exportStoryCard({
      dir,
      sourceCardPath: cardRes.relativePath,
      format: "json",
      bundleLorebookPaths: [lore1.relativePath],
      includeBase64: true,
    })
    expect(jsonExport.ok).toBe(true)
    expect(jsonExport.suggestedFileName).toBe("叶轻舟.card.json")
    expect(jsonExport.includedLorebookEntries).toBe(1)
    expect(jsonExport.contentBase64).toBeTruthy()
    const decodedJson = JSON.parse(Buffer.from(jsonExport.contentBase64!, "base64").toString("utf-8")) as {
      data: { character_book: { entries: Array<{ comment: string; insertion_order: number }> } }
    }
    expect(decodedJson.data.character_book.entries).toHaveLength(1)
    expect(decodedJson.data.character_book.entries[0]!.comment).toBe("归墟海眼")
    expect(decodedJson.data.character_book.entries[0]!.insertion_order).toBe(-42)

    // Verify lore2 path works when explicitly requested too
    const jsonExportBoth = await exportStoryCard({
      dir,
      sourceCardPath: cardRes.relativePath,
      format: "json",
      bundleLorebookPaths: [lore1.relativePath, lore2.relativePath],
      includeBase64: true,
    })
    expect(jsonExportBoth.includedLorebookEntries).toBe(2)

    // Reject traversal on sourceCardPath / bundleLorebookPaths
    await expect(exportStoryCard({ dir, sourceCardPath: "../opentrope.json" })).rejects.toThrow()
    await expect(
      exportStoryCard({ dir, sourceCardPath: cardRes.relativePath, bundleLorebookPaths: ["../bad.lorebook.json"] }),
    ).rejects.toThrow()
  })
})
