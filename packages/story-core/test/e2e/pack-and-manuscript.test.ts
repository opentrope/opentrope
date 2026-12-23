/**
 * @opentrope/story-core — E2E Tests for `pack`/`unpack` (`--full` state & branches)
 * and `import-manuscript` (mock-provider `chapter-extractor` on `logistics` slot).
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { MAIN_BRANCH_ID, StoryStateStore, SummaryEngine, type VariableTree } from "@opentrope/story-state"
import { createZipArchive, packWorkspace, unpackWorkspace } from "../../src/index.ts"
import { startMockThreeProtocolGateway, type RunningMockGateway } from "./mock-provider.ts"
import { loadCoreOpenTrope, startRealOpenTropeHttpServer, type RunningOpenTropeServer } from "./runtime-loader.ts"

const tempDirs: string[] = []
const runningServers: RunningOpenTropeServer[] = []
const runningGateways: RunningMockGateway[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  const core = await loadCoreOpenTrope()
  core.setOpenTropeServiceLlmHooks({})

  while (runningServers.length > 0) {
    await runningServers.pop()!.stop()
  }
  while (runningGateways.length > 0) {
    runningGateways.pop()!.stop()
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe("OpenTrope Alpha.4 E2E: pack/unpack --full & import-manuscript reverse-engineering", () => {
  test("E2E: packing a populated workspace with --full and unpacking into a fresh directory restores exact variables, summaries, and branches", async () => {
    const sourceDir = makeTempDir("e2e-pack-src-")
    const targetDir = makeTempDir("e2e-pack-dst-")
    const outArchive = path.join(makeTempDir("e2e-pack-out-"), "yunzhou-full.otpack")

    for (const sub of ["设定/角色", "设定/世界观", "设定/预设", "大纲", "正文/.history", ".opentrope"]) {
      fs.mkdirSync(path.join(sourceDir, sub), { recursive: true })
    }

    fs.writeFileSync(
      path.join(sourceDir, "opentrope.json"),
      JSON.stringify(
        {
          providers: {
            relay: { protocol: "openai-compatible", baseURL: "https://relay.example.invalid/v1", apiKey: "sk-e2e-secret" },
          },
          model: "relay/writer-model",
          opentrope: {
            mode: "tavern",
            settlement: "auto",
            build_preset: "off",
            models: { main: "relay/writer-model", logistics: "relay/logistics-model" },
            preset_bindings: [
              { provider_id: "*", model_glob: "*", preset: "设定/预设/default.preset.json", enabled: true },
            ],
            stream_to_disk: { enabled: true, strip_host_tools: true },
          },
        },
        null,
        2,
      ),
    )
    fs.writeFileSync(path.join(sourceDir, "设定", "预设", "default.preset.json"), JSON.stringify({ name: "默认预设", prompts: [] }))
    fs.writeFileSync(path.join(sourceDir, "设定", "角色", "温南枝.card.json"), JSON.stringify({ spec: "chara_card_v3", data: { name: "温南枝" } }))
    fs.writeFileSync(path.join(sourceDir, "大纲", "大纲.md"), "# 全书大纲：《云州秘档》\n")
    fs.writeFileSync(path.join(sourceDir, "正文", "第001章_夜雨铜钥.md"), "## 第1章 夜雨铜钥\n雨声敲打青瓦。\n")
    fs.writeFileSync(path.join(sourceDir, "正文", ".history", "第001章_夜雨铜钥.old.md"), "历史旧稿应被排除\n")
    fs.writeFileSync(path.join(sourceDir, ".opentrope", "project.json"), JSON.stringify({ title: "云州秘档" }))
    fs.writeFileSync(path.join(sourceDir, ".opentrope", "overlays.json"), JSON.stringify({ version: 2, activeOverlayMode: "tavern", overlaysByPreset: {} }))
    fs.writeFileSync(path.join(sourceDir, ".opentrope", "xbgetvar-map.json"), JSON.stringify({ mappings: { "x.summary": "summary" } }))

    const initialVars: VariableTree = {
      position: { volume: 1, chapter: 0, story_time: "霜降前夜", scene: "云州渡口" },
      characters: {
        陆知秋: { identity: "账房书生", location: "云州渡口", goal: "送达铜钥", state: "警觉", resources: ["半枚铜钥"], relationships: {}, knowledge: [] },
        温南枝: { identity: "钟表匠", location: "南市钟表行", goal: "守护暗账", state: "待机", resources: ["黄铜怀表"], relationships: {}, knowledge: [] },
      },
      clue_count: 1,
    }

    const store = new StoryStateStore({
      projectRoot: sourceDir,
      initialVariables: initialVars,
      autoSyncFiles: true,
    })

    const ch1 = store.commitChapterSnapshot({
      chapterNumber: 1,
      title: "夜雨铜钥",
      content: "## 第1章 夜雨铜钥\n雨声敲打青瓦。\n",
      patches: [
        { op: "replace", path: "/position/chapter", value: 1 },
        { op: "replace", path: "/position/scene", value: "南市钟表行" },
        { op: "replace", path: "/clue_count", value: 3 },
      ],
    })

    const summaryEngine = new SummaryEngine(store)
    summaryEngine.recordChapterSummary({
      branchId: MAIN_BRANCH_ID,
      volumeNumber: 1,
      chapterNumber: 1,
      title: "夜雨铜钥",
      content: "陆知秋夜雨中赶赴钟表行，将北闸半枚铜钥交与温南枝。",
      keyFacts: ["铜钥交接完成", "巡夜仪卫逼近南市"],
      sourceSnapshotIds: [ch1.id],
    })

    // Fork two divergent branches with distinct variables, floors, and branch-level summaries
    const secretTunnelBranch = store.forkBranch(ch1.id, "secret-tunnel", { mode: "tavern" })
    const f1 = store.appendFloor(secretTunnelBranch.id, {
      role: "user",
      content: "走暗道去东城水门。",
      metadata: { speaker: "陆知秋" },
    })
    const f2 = store.appendFloor(secretTunnelBranch.id, {
      role: "assistant",
      content: "温南枝拨开暗簧，两人顺石阶潜入水门密道。",
      patches: [
        { op: "replace", path: "/position/scene", value: "东城水门暗道" },
        { op: "replace", path: "/clue_count", value: 5 },
      ],
      metadata: { speaker: "温南枝" },
    })
    summaryEngine.recordFloorMicroSummary({
      branchId: secretTunnelBranch.id,
      fromFloor: f1.sequence,
      toFloor: f2.sequence,
      title: "暗道脱身",
      content: "二人借钟表行密道甩开仪卫。",
      keyFacts: ["进入东城水门暗道"],
      sourceSnapshotIds: [f1.id, f2.id],
    })

    const standGroundBranch = store.forkBranch(ch1.id, "stand-ground", { mode: "tavern" })
    store.appendFloor(standGroundBranch.id, {
      role: "assistant",
      content: "温南枝吹熄油灯，将残图藏入黄铜钟芯。",
      patches: [
        { op: "replace", path: "/position/scene", value: "钟表行暗伏" },
        { op: "replace", path: "/clue_count", value: 4 },
      ],
      metadata: { speaker: "温南枝" },
    })

    const expectedMainVars = store.getBranchHead(MAIN_BRANCH_ID).variables
    const expectedTunnelVars = store.getBranchHead(secretTunnelBranch.id).variables
    const expectedStandVars = store.getBranchHead(standGroundBranch.id).variables
    const expectedBranches = store.listBranches().map((b) => ({ id: b.id, name: b.name, mode: b.mode }))
    const expectedMainSummaries = store.listSummaries(MAIN_BRANCH_ID).map((s) => ({
      title: s.title,
      content: s.content,
      keyFacts: s.keyFacts,
    }))
    const expectedTunnelSummaries = store.listSummaries(secretTunnelBranch.id).map((s) => ({
      title: s.title,
      content: s.content,
      keyFacts: s.keyFacts,
    }))
    store.syncDerivedViews()
    store.close()

    // Pack --full & unpack into fresh target
    const packed = await packWorkspace({ workspaceDir: sourceDir, outPath: outArchive, level: "full" })
    expect(packed.ok).toBe(true)
    expect(packed.manifest.level).toBe("full")
    expect(packed.manifest.stripped).toContain("providers")
    expect(packed.manifest.stripped).toContain("opentrope.models")
    expect(packed.manifest.stripped).toContain("正文/.history/")

    const unpacked = await unpackWorkspace({ archivePath: outArchive, targetDir })
    expect(unpacked.ok).toBe(true)
    expect(unpacked.stateRestored).toBe(true)
    expect(unpacked.hint).toContain("/hub")

    // Verify secrets & history were NOT unpacked
    expect(fs.existsSync(path.join(targetDir, "正文", ".history"))).toBe(false)
    const unpackedCfg = JSON.parse(fs.readFileSync(path.join(targetDir, "opentrope.json"), "utf-8")) as Record<string, unknown>
    expect(unpackedCfg.providers).toBeUndefined()
    expect((unpackedCfg.opentrope as Record<string, unknown>).models).toBeUndefined()
    expect((unpackedCfg.opentrope as Record<string, unknown>).mode).toBe("tavern")

    // Verify restored SQLite store matches source variables, summaries, and branches 100%!
    const restored = new StoryStateStore({ projectRoot: targetDir, autoSyncFiles: false })
    expect(restored.getEarliestVariables()).toEqual(initialVars)
    expect(restored.getBranchHead(MAIN_BRANCH_ID).variables).toEqual(expectedMainVars)
    expect(restored.listBranches().map((b) => ({ id: b.id, name: b.name, mode: b.mode }))).toEqual(expectedBranches)
    expect(restored.getBranchHead("secret-tunnel").variables).toEqual(expectedTunnelVars)
    expect(restored.getBranchHead("stand-ground").variables).toEqual(expectedStandVars)
    expect(
      restored.listSummaries(MAIN_BRANCH_ID).map((s) => ({ title: s.title, content: s.content, keyFacts: s.keyFacts })),
    ).toEqual(expectedMainSummaries)
    expect(
      restored
        .listSummaries(secretTunnelBranch.id)
        .map((s) => ({ title: s.title, content: s.content, keyFacts: s.keyFacts })),
    ).toEqual(expectedTunnelSummaries)
    restored.close()

    // Derived views refreshed on disk
    const derivedVars = JSON.parse(fs.readFileSync(path.join(targetDir, "追踪", "variables.current.json"), "utf-8"))
    expect(derivedVars).toEqual(expectedMainVars)
    expect(fs.readFileSync(path.join(targetDir, "追踪", "summaries.md"), "utf-8")).toContain("夜雨铜钥")
    expect(fs.readFileSync(path.join(targetDir, "追踪", "上下文.md"), "utf-8")).toContain("南市钟表行")
  })

  test("E2E: import-manuscript runs chapter-extractor on logistics slot with scripted mock provider and projects cards, lorebook, outlines, and initial variables", async () => {
    const core = await loadCoreOpenTrope()
    const manuscriptDir = makeTempDir("e2e-ms-src-")
    const workspaceDir = makeTempDir("e2e-ms-ws-")

    const manuscriptFile = path.join(manuscriptDir, "霜灯秘录.txt")
    fs.writeFileSync(
      manuscriptFile,
      [
        "第一章 夜访钟表行",
        "霜降夜细雨绵绵，陆知秋揣着半枚北闸铜钥推开南市钟表行木门。温南枝放下黄铜放大镜，认出了三十年前河工暗账的信物。",
        "",
        "第二章 仪卫封街",
        "铜锣骤响，巡夜仪卫提着火把封锁南市石桥。温南枝拨动柜下暗簧，开启通往东城水门的石阶密道，嘱咐陆知秋守住残图。",
      ].join("\n"),
      "utf-8",
    )

    // Scripted extraction payload returned by our real local MockThreeProtocolGateway on the `logistics` slot
    const scriptedExtractionJson = JSON.stringify({
      genre: "悬疑权谋",
      premise: "书生陆知秋携北闸铜钥与钟表匠温南枝揭开三十年前河工暗账秘辛。",
      worldOverview: "云州水网密布，北闸水门掌控全城漕运，巡夜仪卫严密监视南市。",
      characters: [
        {
          name: "陆知秋",
          aliases: ["陆书生"],
          roleSlot: "主角",
          isProtagonist: true,
          description: "出身河工旧家的年轻书生，身怀半枚北闸铜钥。",
          personality: "谨慎冷静、重诺执着",
          speechStyle: "克制凝练",
          openingGreeting: "陆知秋拂去袖口雨珠，将半枚铜钥推上木柜。",
        },
        {
          name: "温南枝",
          aliases: ["温掌柜"],
          roleSlot: "核心搭档",
          isProtagonist: false,
          description: "云州南市钟表行掌柜，精通机关暗道，暗中守护旧档。",
          personality: "沉着果断、外冷内细",
          speechStyle: "言简意赅、冷静利落",
          openingGreeting: "“三十年了，终于有人把北闸副钥送到这里。”",
        },
      ],
      worldEntries: [
        {
          title: "北闸铜钥",
          category: "rule",
          keys: ["北闸铜钥", "副钥", "北闸"],
          content: "开启云州北闸旧档库房的双合铜钥，三十年前失落半枚。",
          constant: true,
        },
        {
          title: "巡夜仪卫",
          category: "faction",
          keys: ["巡夜仪卫", "仪卫"],
          content: "云州府直属夜巡武装，负责封锁宵禁街巷与缉查私档。",
          constant: false,
        },
      ],
      chapterOutlines: [
        {
          chapterNumber: 1,
          chapterTitle: "夜访钟表行",
          summary: "陆知秋雨夜携带北闸铜钥寻访钟表行，与温南枝确认三十年前暗账线索。",
          keyEvents: ["陆知秋交出半枚北闸铜钥", "温南枝确认旧钥真伪"],
          characters: ["陆知秋", "温南枝"],
        },
        {
          chapterNumber: 2,
          chapterTitle: "仪卫封街",
          summary: "巡夜仪卫突袭封锁南市石桥，温南枝开启柜下密道带领陆知秋撤往东城水门。",
          keyEvents: ["巡夜仪卫封锁南市", "温南枝启动钟表行暗道"],
          characters: ["陆知秋", "温南枝"],
        },
      ],
      initialVariables: {
        storyTime: "霜降亥初",
        scene: "钟表行密道入口",
        writingStyle: "悬疑权谋·冷峻克制",
        characters: {
          陆知秋: {
            identity: "河工遗孤书生",
            location: "钟表行密道入口",
            goal: "护送残图抵达东城水门",
            state: "警觉潜行",
            resources: ["北闸副钥", "河工残图"],
          },
          温南枝: {
            identity: "南市钟表行掌柜",
            location: "钟表行密道入口",
            goal: "掩护陆知秋脱身",
            state: "冷静戒备",
            resources: ["防风铜灯", "机关钥匙"],
          },
        },
        foreshadowing: [
          {
            id: "fs_north_gate",
            summary: "北闸铜钥的另一半下落不明",
            plantedChapter: 1,
          },
        ],
        longTermConstraints: ["巡夜仪卫正在全城搜查北闸旧档"],
        nextChapterCommitments: ["从密道抵达东城水门并核对暗账"],
      },
    })

    // Start local HTTP mock gateway & wire real OpenCodeLlmAdapter onto the `logistics` slot!
    const gateway = startMockThreeProtocolGateway({ chapterProse: scriptedExtractionJson })
    runningGateways.push(gateway)

    const adapter = core.createOpenCodeLlmAdapter({
      providers: {
        "mock-relay": {
          protocol: "openai-compatible",
          baseURL: gateway.baseUrl,
          apiKey: "test-mock-key",
        },
      },
      slots: {
        main: "mock-relay/writer-pro",
        logistics: "mock-relay/logistics-fast",
      },
    })

    // Wire hooks via real OpenTropeService hooks and exercise over real OpenTrope HTTP server
    core.setOpenTropeServiceLlmHooks({
      resolveSlotModel: (slot) => adapter.resolveSlot(slot).key,
      chapterExtractWithLlm: async (prompt, systemPrompt) => {
        const resolved = adapter.resolveSlot("logistics")
        return adapter.complete!({
          providerId: resolved.providerID,
          modelId: resolved.modelID,
          messages: [
            ...(systemPrompt ? [{ role: "system" as const, content: systemPrompt }] : []),
            { role: "user" as const, content: prompt },
          ],
          sampling: { temperature: 0.2, max_tokens: 4096 },
          hostTools: [],
        })
      },
    })

    const server = await startRealOpenTropeHttpServer()
    runningServers.push(server)
    const client = core.createOpenTropeClient({ baseUrl: server.url, defaultDir: workspaceDir })

    try {
      const response = (await client.importManuscript({
        source: manuscriptFile,
        dir: workspaceDir,
        title: "霜灯秘录",
        protagonistName: "陆知秋",
      })) as {
        ok: boolean
        usedLlm: boolean
        resolvedModel?: string
        reverseEngineered: boolean
        chapters: Array<{ chapterNumber: number; chapterTitle: string; filePath: string; outlinePath?: string }>
        writtenCardFiles: string[]
        writtenLorebookFiles: string[]
        outlinePath?: string
        variablesPath?: string
        warnings: string[]
      }

      expect(response.ok).toBe(true)
      expect(response.usedLlm).toBe(true)
      expect(response.resolvedModel).toBe("mock-relay/logistics-fast")
      expect(response.reverseEngineered).toBe(true)
      expect(response.warnings).toEqual([])
      expect(response.chapters).toHaveLength(2)

      // Verify mock HTTP gateway actually received the `logistics` model call with chapter-extractor prompt
      expect(gateway.requests.length).toBeGreaterThanOrEqual(1)
      expect(gateway.requests[0].model).toBe("logistics-fast")
      expect(JSON.stringify(gateway.requests[0].body)).toContain("chapter-extractor")

      // Verify projected character cards (respecting --protagonist) & Lorebook & Markdown views
      expect(fs.existsSync(path.join(workspaceDir, "设定", "主角.card.json"))).toBe(true)
      const protagonistCard = JSON.parse(fs.readFileSync(path.join(workspaceDir, "设定", "主角.card.json"), "utf-8"))
      expect(protagonistCard.data.name).toBe("陆知秋")

      expect(fs.existsSync(path.join(workspaceDir, "设定", "角色", "陆知秋.card.json"))).toBe(true)
      expect(fs.existsSync(path.join(workspaceDir, "设定", "角色", "温南枝.card.json"))).toBe(true)
      expect(fs.existsSync(path.join(workspaceDir, "设定", "角色", "温南枝.md"))).toBe(true)
      expect(response.writtenLorebookFiles.length).toBeGreaterThanOrEqual(1)
      const lorebookJson = JSON.parse(fs.readFileSync(response.writtenLorebookFiles[0], "utf-8"))
      expect(lorebookJson.entries.some((e: { name?: string }) => e.name === "北闸铜钥")).toBe(true)
      expect(lorebookJson.entries.some((e: { name?: string }) => e.name === "巡夜仪卫")).toBe(true)

      // Verify `大纲/大纲.md` with per-chapter outlines AND `大纲/细纲_第XXX章.md`
      expect(response.outlinePath).toBe(path.join(workspaceDir, "大纲", "大纲.md"))
      const masterOutline = fs.readFileSync(response.outlinePath!, "utf-8")
      expect(masterOutline).toContain("全书大纲：《霜灯秘录》")
      expect(masterOutline).toContain("第1章 夜访钟表行")
      expect(masterOutline).toContain("第2章 仪卫封街")
      expect(masterOutline).toContain("温南枝启动钟表行暗道")
      expect(fs.existsSync(path.join(workspaceDir, "大纲", "细纲_第001章.md"))).toBe(true)
      expect(fs.existsSync(path.join(workspaceDir, "大纲", "细纲_第002章.md"))).toBe(true)

      // Verify initial variable tree committed in SQLite & synced to `追踪/variables.current.json`
      const vars = JSON.parse(fs.readFileSync(path.join(workspaceDir, "追踪", "variables.current.json"), "utf-8"))
      expect(vars.position.chapter).toBe(2)
      expect(vars.position.scene).toBe("钟表行密道入口")
      expect(vars.characters.陆知秋.resources).toContain("北闸副钥")
      expect(vars.characters.温南枝.identity).toBe("南市钟表行掌柜")
      expect(vars.foreshadowing[0].summary).toContain("北闸铜钥")

      const store = new StoryStateStore({ projectRoot: workspaceDir, autoSyncFiles: false })
      expect(store.listSummaries(MAIN_BRANCH_ID)).toHaveLength(2)
      expect(store.getBranchTimeline(MAIN_BRANCH_ID).filter((n) => n.kind === "chapter")).toHaveLength(2)
      store.close()
    } finally {
      await adapter.dispose()
    }
  })

  test("E2E: import-manuscript over HTTP accepts base64 .epub upload and incremental GB18030 --append", async () => {
    const core = await loadCoreOpenTrope()
    const workspaceDir = makeTempDir("e2e-ms-multi-ws-")
    const encoder = new TextEncoder()

    const epubBytes = createZipArchive([
      { name: "mimetype", data: encoder.encode("application/epub+zip") },
      {
        name: "META-INF/container.xml",
        data: encoder.encode(
          `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`,
        ),
      },
      {
        name: "OEBPS/content.opf",
        data: encoder.encode(
          `<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>霜雪录</dc:title></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`,
        ),
      },
      {
        name: "OEBPS/c1.xhtml",
        data: encoder.encode(`<html><body><h1>第一章 初雪</h1><p>雪落青瓦，万籁俱寂。</p></body></html>`),
      },
    ])

    // GB18030 bytes for "第一章 踏雪寻梅\r\n寒风凛冽，梅香暗动。\r\n"
    const gbkBytes = new Uint8Array([
      0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xcc, 0xa4, 0xd1, 0xa9, 0xd1, 0xb0, 0xc3, 0xb7, 0x0d, 0x0a,
      0xba, 0xae, 0xb7, 0xe7, 0xc1, 0xdd, 0xd9, 0xfd, 0xa3, 0xac, 0xc3, 0xb7, 0xcf, 0xe3, 0xb0, 0xb5, 0xb6, 0xaf, 0xa1, 0xa3, 0x0d, 0x0a,
    ])

    const server = await startRealOpenTropeHttpServer()
    runningServers.push(server)
    const client = core.createOpenTropeClient({ baseUrl: server.url, defaultDir: workspaceDir })

    const epubRes = (await client.importManuscript({
      dir: workspaceDir,
      manuscriptBase64: Buffer.from(epubBytes).toString("base64"),
      manuscriptFilename: "frost.epub",
      deterministic: true,
    })) as {
      ok: boolean
      title: string
      detectedFormat?: string
      incremental?: boolean
      chapters: Array<{ chapterNumber: number; relativePath: string }>
    }

    expect(epubRes.ok).toBe(true)
    expect(epubRes.title).toBe("霜雪录")
    expect(epubRes.detectedFormat).toBe("epub")
    expect(epubRes.incremental).toBe(false)
    expect(epubRes.chapters).toHaveLength(1)
    expect(epubRes.chapters[0].relativePath).toBe("正文/第001章_初雪.md")

    const appendRes = (await client.importManuscript({
      dir: workspaceDir,
      manuscriptBase64: Buffer.from(gbkBytes).toString("base64"),
      manuscriptFilename: "bonus-gbk.txt",
      append: true,
      deterministic: true,
    })) as {
      ok: boolean
      detectedFormat?: string
      detectedEncoding?: string
      incremental?: boolean
      chapters: Array<{ chapterNumber: number; relativePath: string }>
    }

    expect(appendRes.ok).toBe(true)
    expect(appendRes.detectedFormat).toBe("txt")
    expect(appendRes.detectedEncoding).toBe("gb18030")
    expect(appendRes.incremental).toBe(true)
    expect(appendRes.chapters).toHaveLength(1)
    expect(appendRes.chapters[0].chapterNumber).toBe(2)
    expect(appendRes.chapters[0].relativePath).toBe("正文/第002章_踏雪寻梅.md")
    expect(fs.readFileSync(path.join(workspaceDir, "正文", "第002章_踏雪寻梅.md"), "utf-8")).toContain("寒风凛冽，梅香暗动。")
  })
})
