/**
 * HTTP route integration tests for OpenTrope v0.1.0-beta.2 Manuscript Editor
 * and Visual Card & Lorebook Studio endpoints under `/api/experimental/opentrope/*`.
 */

import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createMinimalPng, decodeCardFromPng } from "@opentrope/tavern-compat"
import { Layer, Option } from "effect"
import { HttpRouter } from "effect/http"
import { ServerAuth } from "../src/auth"
import {
  OPENTROPE_ENDPOINTS,
  OpenTropeApiError,
  OpenTropeRoutes,
  createOpenTropeClient,
} from "../src/routes/opentrope"

const tempDirs: string[] = []
const runningServers: Array<{ readonly stop: () => Promise<void> }> = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function startTestServer(): Promise<{ readonly url: string; readonly stop: () => Promise<void> }> {
  const auth = ServerAuth.Config.configLayer({ password: Option.none() })
  const routesLayer = OpenTropeRoutes.layer.pipe(Layer.provide(auth))
  const { handler, dispose } = HttpRouter.toWebHandler(routesLayer, { disableLogger: true })
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request) => handler(request),
  })
  const stop = async () => {
    server.stop(true)
    await dispose()
  }
  const entry = { url: server.url.toString().replace(/\/$/, ""), stop }
  runningServers.push({ stop })
  return entry
}

afterEach(async () => {
  while (runningServers.length > 0) {
    await runningServers.pop()!.stop()
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe("OpenTrope HTTP Routes: v0.1.0-beta.2 Manuscript Editor & Asset Studio", () => {
  test("serves manuscript GET/PUT with genuine HTTP 409 conflict, history restore, diagnostics, and 400 path-traversal guards", async () => {
    const dir = makeTempDir("ot-srv-ms-")
    const server = await startTestServer()
    const client = createOpenTropeClient({ baseUrl: server.url, defaultDir: dir })

    await client.init({ title: "长风万里", genre: "武侠", platform: "起点", mode: "long" })
    fs.writeFileSync(path.join(dir, "大纲", "细纲_第001章.md"), "# 第1章细纲\n起手入局。\n", "utf-8")
    const v1 = "# 第1章 寒夜\n\n雪落青石阶，Hello world。\n"
    fs.writeFileSync(path.join(dir, "正文", "第001章_寒夜.md"), v1, "utf-8")

    // 1. Path traversal returns HTTP 400
    let traversalErr: unknown
    try {
      await client.getManuscriptFile({ path: "../opentrope.json" })
    } catch (err) {
      traversalErr = err
    }
    expect(traversalErr).toBeInstanceOf(OpenTropeApiError)
    expect((traversalErr as OpenTropeApiError).status).toBe(400)

    let secretErr: unknown
    try {
      await client.getManuscriptFile({ path: "opentrope.json" })
    } catch (err) {
      secretErr = err
    }
    expect(secretErr).toBeInstanceOf(OpenTropeApiError)
    expect((secretErr as OpenTropeApiError).status).toBe(400)

    // 2. GET manuscript file
    const loaded = await client.getManuscriptFile({ path: "正文/第001章_寒夜.md" })
    expect(loaded.ok).toBe(true)
    expect(loaded.pairedOutlinePath).toBe("大纲/细纲_第001章.md")
    expect(loaded.stats.enWords).toBe(2)

    // 3. PUT v2 succeeds and creates .history snapshot
    const v2 = "# 第1章 寒夜\n\n雪落青石阶，剑光映亮门扉。\n"
    const saved = await client.saveManuscriptFile({
      path: "正文/第001章_寒夜.md",
      content: v2,
      expectedSha256: loaded.sha256,
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) throw new Error("Expected save to succeed")
    expect(saved.snapshotCreated).toBeTruthy()

    // 4. Verify raw HTTP 409 status on stale expectedSha256 AND clean typed client return without throwing!
    const rawConflictResp = await fetch(`${server.url}${OPENTROPE_ENDPOINTS.manuscriptFile}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dir,
        path: "正文/第001章_寒夜.md",
        content: "stale edit",
        expectedSha256: loaded.sha256,
      }),
    })
    expect(rawConflictResp.status).toBe(409)
    const rawConflictJson = (await rawConflictResp.json()) as {
      ok: boolean
      conflict: boolean
      currentSha256: string
      diskContent: string
    }
    expect(rawConflictJson.ok).toBe(false)
    expect(rawConflictJson.conflict).toBe(true)
    expect(rawConflictJson.currentSha256).toBe(saved.sha256)
    expect(rawConflictJson.diskContent).toBe(v2)

    const clientConflict = await client.saveManuscriptFile({
      path: "正文/第001章_寒夜.md",
      content: "stale edit via client",
      expectedSha256: loaded.sha256,
    })
    expect(clientConflict.ok).toBe(false)
    if (clientConflict.ok) throw new Error("Expected typed conflict")
    expect(clientConflict.conflict).toBe(true)
    expect(clientConflict.diskContent).toBe(v2)

    // 5. POST /manuscript/history/restore reverts cleanly
    const restored = await client.restoreManuscriptHistory({
      path: "正文/第001章_寒夜.md",
      historyPath: saved.snapshotCreated!,
    })
    expect(restored.ok).toBe(true)
    expect(restored.content).toBe(v1)
    expect(restored.backupCreated).toBeTruthy()

    // 6. POST /manuscript/check returns structured line diagnostics
    const check = await client.checkManuscript({
      path: "正文/第001章_寒夜.md",
      content: "# 第1章 寒夜\n\n他声音不大，却让全场寂静。\n---\n",
    })
    expect(check.ok).toBe(true)
    expect(check.diagnostics.some((d) => d.source === "ai_patterns" && d.line === 3)).toBe(true)
    expect(check.diagnostics.some((d) => d.source === "chapter_check" && d.ruleId === "markdown-divider" && d.line === 4)).toBe(true)
  })

  test("serves /assets/* CRUD, regex & QuickJS EJS validation, and upgraded /export-card PNG base64 download", async () => {
    const dir = makeTempDir("ot-srv-studio-")
    const server = await startTestServer()
    const client = createOpenTropeClient({ baseUrl: server.url, defaultDir: dir })

    await client.init({ title: "山海绘卷", genre: "仙侠", mode: "long", protagonistName: "林殊" })
    await client.patchVariables({ patch: [{ op: "add", path: "/sword_intent", value: "青莲" }] })

    // 1. PUT new card with avatar & unknown extension
    const createdCard = await client.saveCardAsset({
      card: {
        spec: "chara_card_v3",
        spec_version: "3.0",
        data: {
          name: "顾清寒",
          description: "雪峰剑修。",
          personality: "清冷",
          scenario: "雪原相遇",
          first_mes: "来者何人？",
          extensions: {
            third_party_meta: { kept: true },
          },
        },
      },
      avatarBase64: Buffer.from(createMinimalPng()).toString("base64"),
    })
    expect(createdCard.ok).toBe(true)
    expect(createdCard.created).toBe(true)
    expect(createdCard.relativePath).toBe("设定/角色卡/顾清寒.card.json")

    // 2. PUT new lorebook with negative insertion_order
    const createdLore = await client.saveLorebookAsset({
      lorebook: {
        name: "雪原志",
        entries: [
          {
            id: 1,
            keys: ["雪原"],
            secondary_keys: [],
            comment: "寒霜禁制",
            content: "北境雪原禁飞。",
            constant: false,
            selective: true,
            insertion_order: -30,
            enabled: true,
            position: 0,
            extensions: { custom_flag: "ice" },
          },
        ],
        extensions: {},
      },
    })
    expect(createdLore.ok).toBe(true)
    expect(createdLore.lorebook.entries[0]!.insertion_order).toBe(-30)

    // 3. GET /assets lists both card & lorebook
    const assets = await client.listAssets()
    expect(assets.cards.some((c) => c.relativePath === createdCard.relativePath && c.hasAvatar)).toBe(true)
    expect(assets.lorebooks.some((l) => l.relativePath === createdLore.relativePath && l.entryCount === 1)).toBe(true)

    // 4. GET card & lorebook individually
    const fetchedCard = await client.getCardAsset({ path: createdCard.relativePath })
    expect(fetchedCard.rawExtensions.third_party_meta).toEqual({ kept: true })

    const fetchedLore = await client.getLorebookAsset({ path: createdLore.relativePath })
    expect(fetchedLore.lorebook.entries[0]!.insertion_order).toBe(-30)
    expect(fetchedLore.lorebook.entries[0]!.extensions.custom_flag).toBe("ice")

    // 5. POST /assets/validate (regex + QuickJS WASM EJS)
    const regexRes = await client.validateAsset({
      kind: "regex",
      findRegex: "/\\(OOC:.*?\\)/g",
      replaceString: "",
      sampleText: "她收剑入鞘。(OOC: test)",
    })
    expect(regexRes.ok).toBe(true)
    expect(regexRes.kind === "regex" && regexRes.matched).toBe(true)
    expect(regexRes.kind === "regex" && regexRes.output).toBe("她收剑入鞘。")

    const ejsRes = await client.validateAsset({
      kind: "ejs",
      template: "剑意=<%= getvar('sword_intent') %>",
    })
    expect(ejsRes.ok).toBe(true)
    expect(ejsRes.kind === "ejs" && ejsRes.rendered).toBe("剑意=青莲")

    // 6. POST /export-card with sourceCardPath + bundleWorkspaceLorebooks + includeBase64 -> decode PNG
    const exported = await client.exportCard({
      sourceCardPath: createdCard.relativePath,
      format: "png",
      bundleWorkspaceLorebooks: true,
      includeBase64: true,
    })
    expect(exported.ok).toBe(true)
    expect(exported.outPath).toBeUndefined()
    expect(exported.suggestedFileName).toBe("顾清寒.png")
    expect(exported.includedLorebookEntries).toBe(1)
    expect(exported.contentBase64).toBeTruthy()

    const decoded = decodeCardFromPng(new Uint8Array(Buffer.from(exported.contentBase64!, "base64")))
    expect(decoded.card.data.name).toBe("顾清寒")
    expect(decoded.card.data.extensions.third_party_meta).toEqual({ kept: true })
    expect(decoded.card.data.character_book?.entries[0]!.insertion_order).toBe(-30)

    // 7. DELETE card & lorebook
    const delCard = await client.deleteCardAsset({ path: createdCard.relativePath, deleteAvatar: true })
    expect(delCard.ok).toBe(true)
    expect(delCard.deletedAvatar).toBe(true)

    const delLore = await client.deleteLorebookAsset({ path: createdLore.relativePath })
    expect(delLore.ok).toBe(true)

    // Deleted asset returns HTTP 404 on subsequent GET
    let notFoundErr: unknown
    try {
      await client.getLorebookAsset({ path: createdLore.relativePath })
    } catch (err) {
      notFoundErr = err
    }
    expect(notFoundErr).toBeInstanceOf(OpenTropeApiError)
    expect((notFoundErr as OpenTropeApiError).status).toBe(404)
  })
})
