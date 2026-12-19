/**
 * Service-layer unit tests for `importStoryManuscript`, `packStoryWorkspace`,
 * and `unpackStoryWorkspace` in `@opencode/core/opentrope`.
 */

import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  importStoryManuscript,
  initStoryWorkspace,
  packStoryWorkspace,
  setOpenTropeServiceLlmHooks,
  unpackStoryWorkspace,
} from "../src/opentrope.js"

const tempDirs: string[] = []
const runningServers: Array<{ stop: (force?: boolean) => void }> = []
const originalConfigDir = process.env.OPENTROPE_CONFIG_DIR

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  setOpenTropeServiceLlmHooks({})
  if (originalConfigDir === undefined) delete process.env.OPENTROPE_CONFIG_DIR
  else process.env.OPENTROPE_CONFIG_DIR = originalConfigDir

  while (runningServers.length > 0) {
    runningServers.pop()!.stop(true)
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe("OpenTrope core service: importStoryManuscript & pack/unpack", () => {
  test("importStoryManuscript resolves standalone opentrope.json logistics slot and respects --deterministic", async () => {
    const isolatedCfg = makeTempDir("core-ms-cfg-")
    process.env.OPENTROPE_CONFIG_DIR = isolatedCfg

    const wsDir = makeTempDir("core-ms-ws-")
    const detDir = makeTempDir("core-ms-det-")
    const srcFile = path.join(makeTempDir("core-ms-src-"), "novel.txt")
    fs.writeFileSync(srcFile, "第一章 启程\n林风背起行囊离开山村。\n\n第二章 遇险\n夜宿荒庙偶遇旧识。\n")

    const receivedModels: string[] = []
    const mockServer = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const body = (await req.json()) as { model?: string }
        receivedModels.push(String(body.model ?? ""))
        const payload = JSON.stringify({
          genre: "武侠",
          premise: "少年林风离村历练。",
          characters: [{ name: "林风", isProtagonist: true, description: "初入江湖的少年侠客。" }],
          worldEntries: [{ title: "青云山村", category: "location", keys: ["山村"], content: "林风成长的山谷村落。" }],
          chapterOutlines: [
            { chapterNumber: 1, chapterTitle: "启程", summary: "林风辞别山村。" },
            { chapterNumber: 2, chapterTitle: "遇险", summary: "林风在荒庙重逢旧识。" },
          ],
          initialVariables: { scene: "荒庙", storyTime: "初秋夜" },
        })
        const sse = [
          `data: ${JSON.stringify({ id: "cmpl-1", object: "chat.completion.chunk", model: body.model, choices: [{ index: 0, delta: { role: "assistant", content: payload }, finish_reason: null }] })}\n\n`,
          `data: ${JSON.stringify({ id: "cmpl-1", object: "chat.completion.chunk", model: body.model, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`,
          "data: [DONE]\n\n",
        ].join("")
        return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } })
      },
    })
    runningServers.push(mockServer)

    // Configure global standalone opentrope.json with logistics slot pointing at local mock server
    fs.writeFileSync(
      path.join(isolatedCfg, "opentrope.json"),
      JSON.stringify(
        {
          providers: {
            localmock: {
              protocol: "openai-compatible",
              baseURL: `http://127.0.0.1:${mockServer.port}/v1`,
              apiKey: "mock-key",
            },
          },
          opentrope: {
            models: {
              main: "localmock/main-writer",
              logistics: "localmock/logistics-mini",
            },
          },
        },
        null,
        2,
      ),
    )

    // 1. Default mode uses configured `logistics` slot
    const llmRes = await importStoryManuscript({
      dir: wsDir,
      source: srcFile,
      title: "山村剑歌",
      protagonistName: "林风",
    })
    expect(llmRes.ok).toBe(true)
    expect(llmRes.usedLlm).toBe(true)
    expect(llmRes.resolvedModel).toBe("localmock/logistics-mini")
    expect(llmRes.reverseEngineered).toBe(true)
    expect(receivedModels).toEqual(["logistics-mini"])
    expect(fs.existsSync(path.join(wsDir, "大纲", "大纲.md"))).toBe(true)
    expect(fs.existsSync(path.join(wsDir, "设定", "角色", "林风.card.json"))).toBe(true)

    // 2. `--deterministic` skips LLM even though logistics slot IS configured
    const detRes = await importStoryManuscript({
      dir: detDir,
      source: srcFile,
      title: "山村剑歌",
      deterministic: true,
    })
    expect(detRes.ok).toBe(true)
    expect(detRes.usedLlm).toBe(false)
    expect(detRes.resolvedModel).toBeUndefined()
    expect(detRes.reverseEngineered).toBe(false)
    expect(receivedModels).toEqual(["logistics-mini"])
  })

  test("packStoryWorkspace & unpackStoryWorkspace support base64 payload round-trip for remote HTTP clients", async () => {
    const srcDir = makeTempDir("core-pack-src-")
    const dstDir = makeTempDir("core-pack-dst-")

    await initStoryWorkspace({ dir: srcDir, title: "星海回响", genre: "科幻", protagonistName: "陈序" })

    const packed = await packStoryWorkspace({ dir: srcDir, level: "share", includePayload: true })
    expect(packed.ok).toBe(true)
    expect(packed.archiveBase64).toBeTruthy()
    expect(packed.manifest.title).toBe("星海回响")

    const unpacked = await unpackStoryWorkspace({
      dir: dstDir,
      archiveBase64: packed.archiveBase64,
      yes: true,
    })
    expect(unpacked.ok).toBe(true)
    expect(unpacked.manifest.title).toBe("星海回响")
    expect(unpacked.initialVariablesSeeded).toBe(true)
    expect(fs.existsSync(path.join(dstDir, "设定", "题材定位.md"))).toBe(true)
    expect(fs.existsSync(path.join(dstDir, "追踪", "state.db"))).toBe(true)
  })
})
