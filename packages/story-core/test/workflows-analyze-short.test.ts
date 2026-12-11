/**
 * Tests for Dual-Layer `story-long-analyze` Tavern Exporter and
 * Short-Story Slim Mode (`story-short-write` / `story-short-analyze`).
 */

import { describe, expect, test } from "bun:test"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import {
  AnalyzeTavernExporter,
  ShortStorySlimPipeline,
  type AnalyzedBookBundle,
} from "../src/index.ts"

function buildSyntheticAnalysisBundle(): AnalyzedBookBundle {
  return {
    bookTitle: "青霜问鼎录",
    genre: "传统玄幻仙侠",
    platform: "起点",
    corePremise: "少年顾玄携残破青霜剑，在玄冥宗内外门大比中破局逆袭。",
    worldOverview: "东荒九州以灵脉品阶定宗门强弱，玄冥宗掌控北境寒脉。",
    characters: [
      {
        name: "顾玄",
        aliases: ["阿玄"],
        roleSlot: "寒门逆袭主角",
        isProtagonist: true,
        description: "玄冥宗外门杂役，得残剑青霜后以稳健心性步步为营。",
        personality: "冷静克制、护短、有仇必报",
        motivationChain: ["查明家族覆灭真相", "突破玄冥宗内门封锁"],
        speechStyle: "话少直切要害，极少废话",
        speechTaboos: ["严禁油腻自夸"],
        characterArc: "从隐忍杂役成长为执剑破局者",
        conflictHooks: ["顾玄在玄冥宗试剑台遭内门弟子当众刁难"],
        payoffMechanisms: ["顾玄以低阶灵力借青霜剑意反杀挑衅者"],
        relationships: [
          {
            targetName: "陆寒川",
            tensionType: "宿敌压迫",
            arcProgression: "蔑视 -> 忌惮 -> 正面死战",
          },
        ],
      },
      {
        name: "陆寒川",
        roleSlot: "世家天骄反派",
        description: "玄冥宗内门首席，出身北境陆氏。",
        personality: "傲慢多疑、城府深沉",
        motivationChain: ["垄断北境寒脉资源"],
        conflictHooks: ["陆寒川暗中截断顾玄的丹药配额"],
        payoffMechanisms: ["在宗门大比当众落败颜面扫地"],
      },
    ],
    worldEntries: [
      {
        title: "玄冥宗",
        category: "faction",
        keys: ["玄冥宗", "外门", "内门"],
        content: "北境三大宗门之一，以寒属性剑诀闻名，等级森严。",
      },
      {
        title: "九重淬灵阶",
        category: "rule",
        keys: ["淬灵", "灵阶"],
        content: "修炼境界分九重，每重突破须经寒脉洗髓，强行越阶有反噬代价。",
        constant: true,
      },
    ],
    styleProfile: {
      pov: "third",
      pacingNotes: "每三章完成一次小压抑到反杀的爽感闭环",
      dialogueRatioNotes: "对话占比约 35%，交锋句短脆有力",
      paragraphRhythm: "1–3 句短段呼吸",
      signatureDirectives: ["顾玄出招前先写环境寒意铺垫，再一笔定胜负"],
      tabooList: ["禁止玄冥宗内出现现代网络热梗"],
      recommendedTemperature: 0.92,
    },
    properNounsToAnonymize: ["青霜剑", "东荒九州", "北境陆氏"],
  }
}

describe("AnalyzeTavernExporter (Dual-Layer Export & Mount Policy)", () => {
  const exporter = new AnalyzeTavernExporter()

  test("exports playable original CCv3 cards + anonymized archetypes, and enforces original vs fanfic mount policy", () => {
    const analysisDir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-analyze-"))
    try {
      const bundle = buildSyntheticAnalysisBundle()
      const res = exporter.exportDualLayer(bundle, analysisDir)

      expect(fs.existsSync(res.manifestPath)).toBe(true)
      expect(res.characterCards.length).toBe(2)
      expect(res.hostCard.spec).toBe("chara_card_v3")
      expect(res.hostCard.data.character_book?.entries.length).toBe(4) // 2 world + 2 character entries
      expect(res.stylePreset.prompts.length).toBeGreaterThanOrEqual(5)

      // Verify Layer 1 (playable original card) keeps original character name
      expect(res.characterCards[0].data.name).toBe("顾玄")

      // Verify Layer 2 (extensions.opentrope.archetype) scrubbed ALL original proper nouns!
      const archetype = res.characterCards[0].data.extensions?.opentrope?.archetype
      expect(archetype).toBeDefined()
      expect(archetype?.anonymized).toBe(true)
      const serializedArchetype = JSON.stringify(archetype)
      expect(serializedArchetype).not.toContain("顾玄")
      expect(serializedArchetype).not.toContain("陆寒川")
      expect(serializedArchetype).not.toContain("玄冥宗")
      expect(serializedArchetype).not.toContain("青霜剑")
      expect(serializedArchetype).toContain("{{PROTAGONIST}}")
      expect(serializedArchetype).toContain("{{CHARACTER_2}}")
      expect(serializedArchetype).toContain("{{FACTION_1}}")

      // Mount Policy 1: original story-long-write defaults to anonymized prototypes ONLY
      const originalMount = exporter.resolveAnalyzeMount(res.tavernDir, "original")
      expect(originalMount.mountedOriginalCards).toEqual([])
      expect(originalMount.mountedOriginalLorebook).toBeNull()
      expect(originalMount.mountedArchetypes.length).toBe(2)
      expect(JSON.stringify(originalMount.anonymizedStyleDirectives)).not.toContain("顾玄")

      // Mount Policy 2: explicit fanfic / sequel mounts playable original named cards + Lorebook
      const fanficMount = exporter.resolveAnalyzeMount(res.tavernDir, "fanfic")
      expect(fanficMount.mountedOriginalCards.length).toBe(3) // hostCard + 2 char cards
      expect(fanficMount.mountedOriginalLorebook).not.toBeNull()
      expect(fanficMount.mountedOriginalCards[1].data.name).toBe("顾玄")

      const sequelMount = exporter.resolveAnalyzeMount(res.tavernDir, "sequel")
      expect(sequelMount.mountedOriginalCards.length).toBe(3)
    } finally {
      fs.rmSync(analysisDir, { recursive: true, force: true })
    }
  })
})

describe("ShortStorySlimPipeline", () => {
  const slim = new ShortStorySlimPipeline()

  test("keeps story-short-write strictly to 3 flat files with zero tavern or tracking overhead", () => {
    const shortDir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-short-"))
    try {
      const init = slim.initializeShortProject(shortDir, {
        title: "退婚夜我亮出股权书",
        platform: "知乎盐言",
        genre: "复仇打脸",
        targetEmotion: "爽感释放",
        oneLinePitch: "订婚宴被羞辱退婚，我反手亮出控股协议清算全场。",
        openingHookDraft: "未婚夫把退婚协议摔在我脸上时，律师刚好推门进来。",
        sections: [
          {
            stage: "开局入局",
            summary: "退婚羞辱并抛出赌注",
            emotion: "憋屈蓄压",
            endingHook: "律师推门递出红章文件",
            targetChars: 2200,
          },
        ],
      })

      expect(init.audit.isSlimCompliant).toBe(true)
      expect(init.audit.presentCoreFiles).toEqual(["设定.md", "小节大纲.md", "正文.md"])
      expect(init.audit.forbiddenHeavyArtifacts).toEqual([])
      expect(fs.existsSync(path.join(shortDir, "tavern"))).toBe(false)
      expect(fs.existsSync(path.join(shortDir, "追踪"))).toBe(false)

      // Introducing forbidden heavy artifacts fails the slim audit
      fs.mkdirSync(path.join(shortDir, "追踪"), { recursive: true })
      const violatedAudit = slim.auditSlimLayout(shortDir)
      expect(violatedAudit.isSlimCompliant).toBe(false)
      expect(violatedAudit.forbiddenHeavyArtifacts).toContain("追踪")
    } finally {
      fs.rmSync(shortDir, { recursive: true, force: true })
    }
  })

  test("measures commercial short-story metrics and respects opt-in Tavern export toggle", () => {
    const sampleProse = [
      "未婚夫把协议摔在桌上，让我滚出宴会厅。",
      "1.",
      "「签字吧，别赖着不走。」他冷笑。",
      "我盯着他手里的笔，没有接。",
      "2.",
      "宾客议论纷纷，我慢慢拉开包链。",
      "3.",
      "大厅灯光熄灭，大屏亮起股权转让公告。",
      "4.",
      "「现在该滚出去的人，是你。」我把印章按在纸上。",
      "全场鸦雀无声，他脸色煞白跌坐回椅子里。",
    ].join("\n")

    const metrics = slim.measureShortStoryMetrics(sampleProse)
    expect(metrics.sectionCount).toBe(4)
    expect(metrics.detectedQuoteStyle).toBe("corner")
    expect(metrics.detectedPov).toBe("first")
    expect(metrics.estimatedPaywallRatio).not.toBeNull()
    expect(metrics.introChars).toBeGreaterThan(10)

    const analysisDir = fs.mkdtempSync(path.join(os.tmpdir(), "opentrope-short-ana-"))
    try {
      const bundle = buildSyntheticAnalysisBundle()
      // Default toggle OFF -> null & no tavern folder
      expect(slim.maybeExportShortTavernPack(bundle, analysisDir)).toBeNull()
      expect(fs.existsSync(path.join(analysisDir, "tavern"))).toBe(false)

      // Explicit toggle ON -> builds playable tavern pack
      const exported = slim.maybeExportShortTavernPack(bundle, analysisDir, {
        generateTavernPack: true,
      })
      expect(exported).not.toBeNull()
      expect(fs.existsSync(path.join(analysisDir, "tavern", "manifest.json"))).toBe(true)
    } finally {
      fs.rmSync(analysisDir, { recursive: true, force: true })
    }
  })
})
