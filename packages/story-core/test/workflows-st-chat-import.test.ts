/**
 * Tests for `story-import` SillyTavern Chat Importer:
 * - `.jsonl` parsing (metadata, swipes, swipe_id, per-floor variables)
 * - `.txt` parsing (timestamps, multi-line messages, speaker inference)
 * - PNG card attachment decoding via live `@opentrope/tavern-compat` & reverse-generation fallback
 * - Seamless floor restoration into live `@opentrope/story-state` SQLite store
 * - Mode 1 ("文学化重铸成章") vs Mode 2 ("原味清洗分章")
 */

import { describe, expect, test } from "bun:test"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { StoryStateStore } from "@opentrope/story-state"
import { createMinimalPng, encodeCardToPng, normalizeToV3 } from "@opentrope/tavern-compat"
import {
  SillyTavernChatImporter,
  createStoryStateBridge,
  createTavernCompatBridge,
  parseSillyTavernJsonl,
  parseSillyTavernTxt,
} from "../src/index.ts"

const SYNTHETIC_JSONL = [
  JSON.stringify({
    user_name: "陆行舟",
    character_name: "谢晚灯",
    create_date: "2026-05-01@20h15m",
    chat_metadata: {
      variables: {
        location: "听雨楼",
        trust: 10,
      },
      note_prompt: "古风权谋氛围",
    },
  }),
  JSON.stringify({
    name: "谢晚灯",
    is_user: false,
    is_system: false,
    send_date: "2026-05-01 20:15",
    mes: "<thinking>先试探对方来意。</thinking>檐外细雨斜织，谢晚灯推开雕花木窗，目光落在你袖口的墨痕上。\n===【状态面板】===\n地点：听雨楼\n信任：10\n===【结束】===",
    swipes: [
      "备选开场白一",
      "<thinking>先试探对方来意。</thinking>檐外细雨斜织，谢晚灯推开雕花木窗，目光落在你袖口的墨痕上。\n===【状态面板】===\n地点：听雨楼\n信任：10\n===【结束】===",
    ],
    swipe_id: 1,
    variables: [{ trust: 5 }, { trust: 15, clue: "袖口墨痕" }],
  }),
  JSON.stringify({
    name: "陆行舟",
    is_user: true,
    is_system: false,
    send_date: "2026-05-01 20:18",
    mes: "我拔剑反击",
  }),
  JSON.stringify({
    name: "谢晚灯",
    is_user: false,
    is_system: false,
    send_date: "2026-05-01 20:19",
    mes: "剑锋未至，她指尖已夹住半枚铜钱弹开剑脊，轻声道：“你太急了。”<script>renderHud()</script>",
    swipes: ["剑锋未至，她指尖已夹住半枚铜钱弹开剑脊，轻声道：“你太急了。”<script>renderHud()</script>"],
    swipe_id: 0,
    variables: [{ trust: 22, clue: "半枚铜钱" }],
  }),
].join("\n")

const SYNTHETIC_TXT = [
  "[2026-05-02 09:00] 谢晚灯: 晨雾未散，你站在石桥东头。",
  "时间：清晨",
  "地点：青石桥",
  "陆行舟 (2026-05-02 09:02): 我亮出密信。",
  "---",
  "谢晚灯 (2026-05-02 09:04): 她接过密信扫过火漆印，眉梢微动。",
].join("\n")

describe("SillyTavern Chat Parsers (.jsonl & .txt)", () => {
  test("parseSillyTavernJsonl preserves header metadata, swipes, swipe_id, and latest variables", () => {
    const parsed = parseSillyTavernJsonl(SYNTHETIC_JSONL)
    expect(parsed.sourceFormat).toBe("jsonl")
    expect(parsed.metadata.userName).toBe("陆行舟")
    expect(parsed.metadata.characterName).toBe("谢晚灯")
    expect(parsed.metadata.notePrompt).toBe("古风权谋氛围")
    expect(parsed.floors.length).toBe(3)
    expect(parsed.floors[0].swipes.length).toBe(2)
    expect(parsed.floors[0].activeSwipeIndex).toBe(1)
    expect(parsed.floors[1].isUser).toBe(true)
    expect(parsed.floors[1].content).toBe("我拔剑反击")
    expect(parsed.latestVariables.location).toBe("听雨楼")
    expect(parsed.latestVariables.trust).toBe(22)
    expect(parsed.latestVariables.clue).toBe("半枚铜钱")
  })

  test("parseSillyTavernTxt parses timestamps, multi-line status lines, and infers user/assistant roles", () => {
    const parsed = parseSillyTavernTxt(SYNTHETIC_TXT, { userName: "陆行舟" })
    expect(parsed.sourceFormat).toBe("txt")
    expect(parsed.floors.length).toBe(3)
    expect(parsed.floors[0].name).toBe("谢晚灯")
    expect(parsed.floors[0].role).toBe("assistant")
    // Status lines like "时间：清晨" stayed inside floor 0 instead of splitting into fake speakers!
    expect(parsed.floors[0].content).toContain("时间：清晨")
    expect(parsed.floors[1].name).toBe("陆行舟")
    expect(parsed.floors[1].role).toBe("user")
    expect(parsed.floors[2].sendDate).toBe("2026-05-02 09:04")
  })
})

describe("SillyTavernChatImporter (Mode 1 & Mode 2 + live state/card integration)", () => {
  const importer = new SillyTavernChatImporter()

  test("Mode 1 (literary_recast) reverse-generates missing card, restores SQLite floors/swipes, expands directives, and emits outlines", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-imp-m1-"))
    const store = new StoryStateStore({ projectRoot: tmpDir })

    try {
      const stateBridge = createStoryStateBridge(store)
      const res = await importer.importChat({
        bookTitle: "听雨暗锋",
        targetBookRoot: tmpDir,
        chatContent: SYNTHETIC_JSONL,
        sourceFormat: "jsonl",
        proseMode: "literary_recast",
        pov: "third",
        protagonistName: "陆行舟",
        storyState: stateBridge,
      })

      expect(res.cardWasReverseGenerated).toBe(true)
      expect(res.characterCard.data.name).toBe("谢晚灯")
      expect(res.protagonistCard.data.name).toBe("陆行舟")
      expect(res.restoredFloorCount).toBe(3)
      expect(res.chapters.length).toBe(1)
      expect(res.volumeOutlinePath).toBeDefined()
      expect(fs.existsSync(res.volumeOutlinePath!)).toBe(true)
      expect(fs.existsSync(res.chapters[0].outlinePath!)).toBe(true)

      const chProse = fs.readFileSync(res.chapters[0].filePath, "utf-8")
      // Thinking, legacy status blocks, and <script> stripped
      expect(chProse).not.toContain("<thinking>")
      expect(chProse).not.toContain("状态面板")
      expect(chProse).not.toContain("<script>")
      // Short user directive "我拔剑反击" expanded & narration 2nd-person "你" unified to "陆行舟"
      // while spoken dialogue "“你太急了。”" stays natural!
      expect(chProse).toContain("陆行舟毫不犹豫地向前踏出一步")
      expect(chProse).toContain("陆行舟袖口的墨痕")
      expect(chProse).toContain("“你太急了。”")

      // Verify tavern Tab can seamlessly resume from restored floors & swipes in SQLite!
      const restoredFloors = await stateBridge.extractFloorRange("main", 1, 10)
      expect(restoredFloors.length).toBeGreaterThanOrEqual(3)
      expect(restoredFloors[0].swipes?.length).toBe(2)
      expect(restoredFloors[0].activeSwipeIndex).toBe(1)
    } finally {
      store.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  test("Mode 2 (clean_split) decodes attached PNG card and strips noise with ZERO prose rewriting", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-imp-m2-"))
    try {
      const tavernBridge = createTavernCompatBridge()
      const pngBytes = encodeCardToPng(
        createMinimalPng(),
        normalizeToV3({
          spec: "chara_card_v3",
          spec_version: "3.0",
          data: {
            name: "谢晚灯",
            description: "听雨楼楼主",
            personality: "冷峻果断",
            scenario: "雨夜试探",
            first_mes: "檐外细雨斜织。",
            mes_example: "",
            extensions: {
              regex_scripts: [
                {
                  id: "strip-debug-marker",
                  scriptName: "Strip debug marker",
                  findRegex: "/（注：测试）/g",
                  replaceString: "",
                  placement: [2],
                  disabled: false,
                },
              ],
            },
          },
        }),
      )

      const res = await importer.importChat({
        bookTitle: "听雨原味版",
        targetBookRoot: tmpDir,
        chatContent: SYNTHETIC_JSONL.replace("她指尖已夹住", "（注：测试）她指尖已夹住"),
        sourceFormat: "jsonl",
        proseMode: "clean_split",
        cardPngBytes: pngBytes,
        tavernCompat: tavernBridge,
      })

      expect(res.cardWasReverseGenerated).toBe(false)
      expect(res.characterCard.data.description).toBe("听雨楼楼主")
      expect(res.volumeOutlinePath).toBeUndefined()
      expect(res.chapters.length).toBe(1)

      const prose = fs.readFileSync(res.chapters[0].filePath, "utf-8")
      // Noise stripped via card regex + cleaner
      expect(prose).not.toContain("（注：测试）")
      expect(prose).not.toContain("<thinking>")
      expect(prose).not.toContain("状态面板")
      expect(prose).not.toContain("<script>")
      // Original prose sentences & player line preserved VERBATIM (zero rewriting!)
      expect(prose).toContain("目光落在你袖口的墨痕上。")
      expect(prose).toContain("我拔剑反击")
      expect(prose).toContain("剑锋未至，她指尖已夹住半枚铜钱弹开剑脊")
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
