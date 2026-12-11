/**
 * Synthetic tests for CCv2/CCv3 PNG & JSON Codec, Classifier, Deduplicator,
 * and Order-Preserving Workspace Projector.
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  classifyCard,
  classifyLorebookEntry,
  computeEntryFingerprint,
  createMinimalPng,
  decodeCardFromJson,
  decodeCardFromPng,
  deduplicateMultiCardLorebooks,
  detectAlternateGreetings,
  detectSwitchGroups,
  encodeCardToJson,
  encodeCardToPng,
  exportAsV2,
  projectCardToWorkspace,
  writeProjectedWorkspace,
  type CharacterCardV3,
} from "../src/index.ts"

function makeSyntheticHostCard(): CharacterCardV3 {
  return {
    spec: "chara_card_v3",
    spec_version: "3.0",
    data: {
      name: "星海编年史总控",
      description: "",
      personality: "",
      scenario: "",
      first_mes: "【序幕】星港的钟声在雾中敲响，{{user}}站在登舰口。",
      mes_example: "",
      creator_notes: "Synthetic world ensemble host card for unit tests.",
      system_prompt: "",
      post_history_instructions: "",
      alternate_greetings: [
        "【帝国线】铁翼舰队封锁了外环航道。",
        "【自由港线】黑市商人递来一枚加密芯片。",
        "【学院线】天文塔顶层的钟摆突然倒转。",
      ],
      tags: ["sci-fi", "ensemble"],
      creator: "TestAuthor",
      character_version: "1.2",
      extensions: {
        opentrope: {
          pacingRole: "world-host",
          coolPoints: ["信息差反转", "智斗破局"],
          archetype: {
            role: "sandbox-world",
            anonymized: true,
          },
        },
        depth_prompt: {
          prompt: "保持硬科幻考据感。",
          depth: 4,
          role: "system",
        },
        regex_scripts: [
          {
            id: "r1",
            scriptName: "Strip debug tag",
            findRegex: "/<debug>[\\s\\S]*?<\\/debug>/g",
            replaceString: "",
            placement: [2],
            markdownOnly: true,
            promptOnly: false,
          },
        ],
        tavern_helper: [
          [
            "scripts",
            [
              {
                id: "mvu-remote",
                name: "Remote MVU Loader",
                enabled: true,
                content:
                  "import 'https://cdn.example.invalid/gh/example/MagVarUpdate/bundle.js';",
              },
              {
                id: "var-scan",
                name: "State PreScan",
                enabled: true,
                content:
                  "eventOn('gen', () => injectPrompts([{ id: 'var_state', position: 'in_chat', depth: 4, role: 'system', should_scan: true, content: JSON.stringify(_.get(vars, 'stat_data.航行天数')) }]));",
              },
            ],
          ],
          ["variables", { version: 1 }],
        ],
      },
      character_book: {
        name: "星海世界书",
        scan_depth: 4,
        token_budget: 2048,
        recursive_scanning: true,
        entries: [
          {
            id: 1,
            comment: "XML标签头",
            keys: [],
            content: "<world_lore>",
            constant: true,
            insertion_order: -50,
            enabled: true,
            position: "before_char",
            extensions: { position: 0 },
          },
          {
            id: 2,
            comment: "[initvar] 初始变量",
            keys: [],
            content: '{"stat_data":{"航行天数":1,"信用点":500}}',
            constant: false,
            insertion_order: -10,
            enabled: false,
            position: "before_char",
            extensions: { position: 0 },
          },
          {
            id: 3,
            comment: "角色-林墨",
            keys: ["林墨", "领航员"],
            content: "姓名：林墨\n性别：男\n外貌：短发佩戴护目镜\n性格：冷静克制",
            constant: false,
            insertion_order: 1,
            enabled: true,
            position: "before_char",
            extensions: { position: 0 },
          },
          {
            id: 4,
            comment: "角色-苏岚",
            keys: ["苏岚", "机械师"],
            content: "姓名：苏岚\n性别：女\n性格：敏锐毒舌\n身份：首席工程师",
            constant: false,
            insertion_order: 2,
            enabled: true,
            position: "before_char",
            extensions: { position: 0 },
          },
          {
            id: 5,
            comment: "角色-老陈",
            keys: ["老陈"],
            content: "姓名：老陈\n年龄：54\n身份：旧星港情报贩子",
            constant: false,
            insertion_order: 3,
            enabled: true,
            position: "before_char",
            extensions: { position: 0 },
          },
          {
            id: 6,
            comment: "势力-北境星环商会",
            keys: ["星环商会", "商会"],
            content: "控制三条跃迁航路的庞大商业联盟。",
            constant: false,
            insertion_order: 4,
            enabled: true,
            position: "before_char",
            extensions: { position: 0 },
          },
          {
            id: 7,
            comment: "世界观-跃迁法则",
            keys: ["跃迁", "星门"],
            content: "超光速航行必须依赖稳定信标，否则会坠入亚空间风暴。",
            constant: true,
            insertion_order: 5,
            enabled: true,
            position: "before_char",
            extensions: { position: 0 },
          },
          {
            id: 8,
            comment: "【文风】冷峻写实",
            keys: [],
            content: "采用克制、冷硬的镜头化叙事风格，减少空泛抒情。",
            constant: true,
            insertion_order: 6,
            enabled: true,
            position: "before_char",
            extensions: { position: 0 },
          },
          {
            id: 9,
            comment: "【文风】轻快日常",
            keys: [],
            content: "增加对话吐槽与轻松节奏。",
            constant: true,
            insertion_order: 7,
            enabled: false,
            position: "before_char",
            extensions: { position: 0 },
          },
          {
            id: 10,
            comment: "事件-边境危机",
            keys: ["边境", "危机"],
            content:
              "<%_ if (getvar('stat_data.航行天数') < 75) { _%>外环巡逻舰正在集结。<%_ } _%>",
            constant: false,
            insertion_order: 8,
            enabled: true,
            position: "after_char",
            extensions: { position: 1 },
          },
          {
            id: 11,
            comment: "XML标签尾",
            keys: [],
            content: "</world_lore>",
            constant: true,
            insertion_order: 99,
            enabled: true,
            position: "before_char",
            extensions: { position: 0 },
          },
        ],
      },
    },
  }
}

function makeSyntheticSingleCard(): CharacterCardV3 {
  return {
    spec: "chara_card_v3",
    spec_version: "3.0",
    data: {
      name: "阿青",
      description:
        "阿青是一名居住在江南古镇的年轻修复师，擅长装裱古画与修补瓷器。她日常沉默寡言，但谈及文物真伪时目光锋利如刀。幼年随祖父在旧书肆长大，记忆力惊人，能一眼辨别宣纸年代与印泥成分。".repeat(
          2,
        ),
      personality: "细腻、谨慎、执着、偶尔流露冷幽默",
      scenario: "梅雨季的旧书修复工作室，窗外细雨绵绵。",
      first_mes: "她放下放大镜，抬眼看向推门而入的{{user}}。",
      mes_example: "",
      creator_notes: "",
      system_prompt: "",
      post_history_instructions: "",
      alternate_greetings: [],
      tags: ["slice-of-life"],
      creator: "TestAuthor",
      character_version: "1.0",
      extensions: {},
      character_book: {
        name: "古镇小册",
        entries: [
          {
            id: 1,
            comment: "修复工具",
            keys: ["金缮"],
            content: "使用天然大漆与金粉修补碎裂器物的古老工艺。",
            constant: false,
            insertion_order: 10,
            enabled: true,
            position: "before_char",
            extensions: { position: 0 },
          },
        ],
      },
    },
  }
}

describe("CCv2/CCv3 PNG & JSON Codec", () => {
  test("round-trips PNG tEXt, zTXt, and iTXt chunks with lossless extensions and negative orders", () => {
    const basePng = createMinimalPng()
    const card = makeSyntheticHostCard()

    for (const chunkType of ["tEXt", "zTXt", "iTXt"] as const) {
      const encoded = encodeCardToPng(basePng, card, {
        chunkType,
        writeBothChunks: true,
      })
      const decoded = decodeCardFromPng(encoded)

      expect(decoded.sourceFormat).toBe("ccv3")
      expect(decoded.chunkType).toBe(chunkType)
      expect(decoded.chunkKeyword).toBe("ccv3")
      expect(decoded.rawChunks.map((c) => c.keyword).sort()).toEqual([
        "ccv3",
        "chara",
      ])
      expect(decoded.card.data.name).toBe("星海编年史总控")
      expect(decoded.card.data.extensions.opentrope?.coolPoints).toEqual([
        "信息差反转",
        "智斗破局",
      ])
      expect(decoded.card.data.extensions.depth_prompt?.depth).toBe(4)
      expect(decoded.card.data.extensions.regex_scripts?.length).toBe(1)
      expect(Array.isArray(decoded.card.data.extensions.tavern_helper)).toBe(true)

      const entries = decoded.card.data.character_book?.entries ?? []
      expect(entries.length).toBe(11)
      expect(entries[0].insertion_order).toBe(-50)
      expect(entries[1].insertion_order).toBe(-10)
      expect(entries[10].insertion_order).toBe(99)
    }
  })

  test("normalizes legacy V1 and CCv2 JSON and exports V2 losslessly", () => {
    const v1 = decodeCardFromJson({
      name: "旧版测试角色",
      description: "Legacy flat V1 card",
      first_mes: "你好",
    })
    expect(v1.spec).toBe("chara_card_v3")
    expect(v1.data.name).toBe("旧版测试角色")

    const v2Obj = exportAsV2(makeSyntheticHostCard())
    expect(v2Obj.spec).toBe("chara_card_v2")
    expect(v2Obj.data.extensions.opentrope?.pacingRole).toBe("world-host")

    const redecoded = decodeCardFromJson(encodeCardToJson(v2Obj))
    expect(redecoded.data.character_book?.entries.length).toBe(11)
  })
})

describe("Card Classifier, Switch Groups & Multi-Card Deduplicator", () => {
  test("distinguishes World/Ensemble Host Card from Single Character Card", () => {
    const hostClass = classifyCard(makeSyntheticHostCard())
    expect(hostClass.kind).toBe("world_ensemble_host")
    expect(hostClass.hasNegativeInsertionOrders).toBe(true)
    expect(hostClass.hasXmlWrappers).toBe(true)
    expect(hostClass.hasEjsTemplates).toBe(true)
    expect(hostClass.hasInitVar).toBe(true)
    expect(hostClass.alternateGreetingsCount).toBe(3)

    const singleClass = classifyCard(makeSyntheticSingleCard())
    expect(singleClass.kind).toBe("single_character")
  })

  test("classifies all 6 Lorebook entry categories accurately", () => {
    const entries = makeSyntheticHostCard().data.character_book!.entries
    expect(classifyLorebookEntry(entries[0])).toBe("system") // XML head
    expect(classifyLorebookEntry(entries[1])).toBe("system") // [initvar]
    expect(classifyLorebookEntry(entries[2])).toBe("character")
    expect(classifyLorebookEntry(entries[5])).toBe("faction")
    expect(classifyLorebookEntry(entries[6])).toBe("rule")
    expect(classifyLorebookEntry(entries[7])).toBe("style")
    expect(classifyLorebookEntry(entries[9])).toBe("event")
  })

  test("detects alternate greetings and toggleable switch groups", () => {
    const card = makeSyntheticHostCard()
    const greetings = detectAlternateGreetings(card)
    expect(greetings.length).toBe(4)
    expect(greetings[0].isPrimary).toBe(true)
    expect(greetings[1].label).toBe("帝国线")

    const groups = detectSwitchGroups(card.data.character_book!.entries)
    const styleGroup = groups.find((g) => g.label === "文风")
    expect(styleGroup).toBeDefined()
    expect(styleGroup?.mutuallyExclusive).toBe(true)
    expect(styleGroup?.options.length).toBe(2)
  })

  test("deduplicates shared Lorebook entries across multiple cards by fingerprint", () => {
    const sharedEntry = {
      id: 1,
      comment: "世界通史",
      keys: ["纪元", "历史"],
      content: "第一纪元始于大裂谷开启之年。",
      insertion_order: 10,
      enabled: true,
    }
    const cardA = makeSyntheticSingleCard()
    cardA.data.name = "角色甲"
    cardA.data.character_book = {
      entries: [
        sharedEntry,
        {
          id: 2,
          comment: "甲的秘密",
          keys: ["秘密"],
          content: "甲曾是王室密探。",
          insertion_order: 20,
          enabled: true,
        },
      ],
    }

    const cardB = makeSyntheticSingleCard()
    cardB.data.name = "角色乙"
    cardB.data.character_book = {
      entries: [
        // Same keys in different order + extra whitespace -> identical fingerprint!
        { ...sharedEntry, id: 99, keys: ["历史", " 纪元 "] },
        {
          id: 3,
          comment: "乙的武器",
          keys: ["长枪"],
          content: "乙手持寒铁长枪。",
          insertion_order: 25,
          enabled: true,
        },
      ],
    }

    expect(computeEntryFingerprint(cardA.data.character_book.entries[0])).toBe(
      computeEntryFingerprint(cardB.data.character_book.entries[0]),
    )

    const dedup = deduplicateMultiCardLorebooks([cardA, cardB])
    expect(dedup.commonLorebook.entries.length).toBe(1)
    expect(dedup.localLorebooks.get("角色甲")?.entries.length).toBe(1)
    expect(dedup.localLorebooks.get("角色乙")?.entries.length).toBe(1)
    expect(dedup.stats.deduplicatedCount).toBe(1)
  })

  test("projects host card into order-preserving workspace with Markdown views & protagonist card", async () => {
    const card = makeSyntheticHostCard()
    const plan = projectCardToWorkspace(card, {
      protagonistName: "沈渡",
      protagonistDescription: "冷静果决的自由星舰船长",
    })

    expect(plan.lorebookFile?.relativePath).toMatch(/^设定\/世界观\/.*\.lorebook\.json$/)
    expect(plan.personaCardFile.relativePath).toBe("设定/主角.card.json")
    expect(plan.tavernHelperAudit.blockedRemoteScripts.length).toBe(1)
    expect(plan.tavernHelperAudit.requiresMvuEngine).toBe(true)
    expect(plan.tavernHelperAudit.requiresVariablePreScan).toBe(true)
    expect(plan.initVarEntry?.comment).toContain("[initvar]")

    const mdPaths = plan.markdownViews.map((f) => f.relativePath)
    expect(mdPaths.some((p) => p.startsWith("设定/角色/"))).toBe(true)
    expect(mdPaths.some((p) => p.startsWith("设定/势力/"))).toBe(true)
    expect(mdPaths.some((p) => p.startsWith("设定/世界观/"))).toBe(true)
    expect(mdPaths.some((p) => p.startsWith("设定/文风/"))).toBe(true)

    // Materialize to temp dir and confirm exact negative insertion_order preservation
    const tempRoot = await mkdtemp(join(tmpdir(), "opentrope-card-proj-"))
    try {
      const written = await writeProjectedWorkspace(tempRoot, plan)
      expect(written.length).toBeGreaterThanOrEqual(6)

      const rawLorebook = JSON.parse(
        await readFile(join(tempRoot, plan.lorebookFile!.relativePath), "utf-8"),
      )
      expect(rawLorebook.entries[0].insertion_order).toBe(-50)
      expect(rawLorebook.entries[0].content).toBe("<world_lore>")
      expect(rawLorebook.entries[9].content).toContain("<%_ if (getvar")

      const protagonist = JSON.parse(
        await readFile(join(tempRoot, "设定/主角.card.json"), "utf-8"),
      )
      expect(protagonist.data.name).toBe("沈渡")
    } finally {
      await rm(tempRoot, { recursive: true, force: true })
    }
  })
})
