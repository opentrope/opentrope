import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, test } from "bun:test"
import {
  MAIN_BRANCH_ID,
  StoryStateStore,
  SummaryEngine,
  XbVarBridge,
  createDefaultNovelSchema,
  createForeshadowingItem,
  createTimelineEvent,
  createVariableAccessor,
  extractXbGetVarMacros,
  loadProjectXbGetVarMap,
  parseProjectXbGetVarMap,
  resolveXbGetVar,
  resolveXbGetVarDetailed,
  serializeForWorldInfoScan,
  type VariableTree,
} from "../src/index.ts"

describe("LittleWhiteBox (xbgetvar) Semantic Soft-Linker", () => {
  function setupSampleStore() {
    const initial = createDefaultNovelSchema({
      position: { volume: 1, chapter: 5, story_time: "冬至子夜", scene: "寒山古刹" },
      characters: {
        顾长风: {
          identity: "大理寺少卿",
          location: "寒山古刹",
          goal: "查清失踪贡品去向",
          state: "微寒警觉",
          resources: ["玉牌", "短刃"],
          relationships: {
            陆知微: { target: "陆知微", relation: "搭档", affinity: 84, tension: "默契升温" },
          },
          knowledge: ["寺院地窖有暗格"],
        },
      },
      foreshadowing: [
        createForeshadowingItem({
          id: "FS-09",
          summary: "古刹钟锤刻有前朝印记",
          status: "推进",
          planted_chapter: 2,
          planned_chapter: 10,
        }),
        createForeshadowingItem({
          id: "FS-02",
          summary: "已回收的旧药方线索",
          status: "已回收",
          planted_chapter: 1,
          planned_chapter: 4,
          resolved_chapter: 4,
        }),
      ],
      timeline_events: [
        createTimelineEvent({
          id: "EV-05",
          objective_fact: "住持实为前朝旧部护法",
          reader_knowledge: "只察觉住持武功深不可测",
          reveal_status: "部分揭示",
        }),
      ],
      long_term_constraints: ["破案推理必须具备物证闭环"],
      next_chapter_commitments: ["打开古刹地窖暗格触发对峙"],
      writing_style: "冷峻克制，善用白描与环境留白，杜绝浮夸感叹",
    })

    const store = new StoryStateStore({
      inMemory: true,
      initialVariables: initial as unknown as VariableTree,
    })
    const summaries = new SummaryEngine(store)
    summaries.recordChapterSummary({
      volumeNumber: 1,
      chapterNumber: 5,
      title: "雪夜古刹",
      content: "顾长风与陆知微冒雪抵达寒山古刹，在藏经楼发现可疑香灰。",
      keyFacts: ["藏经楼发现异域香灰"],
    })
    return { store, summaries }
  }

  test("soft-links arbitrary third-party namespaces to live state, summaries, style, and commitments", () => {
    const { store, summaries } = setupSampleStore()
    const bridge = new XbVarBridge({ store, summaryEngine: summaries })

    const sumDetail = bridge.resolveDetailed("{{xbgetvar::AnyThirdPartyBox.summary}}")
    expect(sumDetail.source).toBe("semantic-link")
    expect(sumDetail.semanticCategory).toBe("summary")
    expect(sumDetail.value).toContain("雪夜古刹")
    expect(sumDetail.value).toContain("异域香灰")

    expect(bridge.resolve("{{xbgetvar::RandomPreset.前情提要}}")).toContain("雪夜古刹")
    expect(bridge.resolve("{{xbgetvar::MyPresetV3.WritingStyle}}")).toContain("冷峻克制")
    expect(bridge.resolve("{{xbgetvar::FooBar.文风}}")).toContain("白描")

    const charPatch = bridge.resolve("{{xbgetvar::PluginX.角色补丁}}")
    expect(charPatch).toContain("顾长风")
    expect(charPatch).toContain("寒山古刹")
    expect(charPatch).toContain("玉牌")

    const relProgress = bridge.resolve("{{xbgetvar::PluginY.关系进展}}")
    expect(relProgress).toContain("陆知微")
    expect(relProgress).toContain("84")

    const statusPatch = bridge.resolve("{{xbgetvar::PluginZ.状态贴片}}")
    expect(statusPatch).toContain("第1卷·第5章")
    expect(statusPatch).toContain("物证闭环")

    const plotSug = bridge.resolve("{{xbgetvar::AnyNS.剧情建议}}")
    expect(plotSug).toContain("打开古刹地窖暗格触发对峙")
    expect(plotSug).toContain("FS-09")
    expect(plotSug).not.toContain("FS-02") // Resolved foreshadowing excluded from active suggestions
    expect(plotSug).toContain("住持实为前朝旧部护法")

    store.close()
  })

  test("prioritizes explicit custom overrides over semantic soft-links and supports macro discovery", () => {
    const { store } = setupSampleStore()
    const headVars = store.getBranchHead(MAIN_BRANCH_ID).variables

    // Persisted store override beats semantic link
    store.setCustomOverride("ThirdParty.WritingStyle", "凌厉快节奏古龙风短句")
    const detail = resolveXbGetVarDetailed("{{xbgetvar::ThirdParty.WritingStyle}}", {
      variables: headVars,
      store,
    })
    expect(detail.source).toBe("override")
    expect(detail.value).toBe("凌厉快节奏古龙风短句")

    // Inline context override beats store override
    const inlineOverride = resolveXbGetVar("{{xbgetvar::ThirdParty.WritingStyle}}", {
      variables: headVars,
      store,
      customOverrides: { "ThirdParty.WritingStyle": "散文化抒情笔调" },
    })
    expect(inlineOverride).toBe("散文化抒情笔调")

    // Discover macros across a template
    const template = `前情：{{xbgetvar::Alpha.前情提要}}
风格：{{xbgetvar::Beta.WritingStyle}}
角色：{{xbgetvar::Gamma.角色补丁}}`
    const discovered = extractXbGetVarMacros(template)
    expect(discovered.map((d) => d.semanticCategory)).toEqual([
      "summary",
      "writing_style",
      "character_patch",
    ])

    const bridge = new XbVarBridge({ store })
    const rendered = bridge.replaceAllMacros(template)
    expect(rendered).toContain("雪夜古刹")
    expect(rendered).toContain("顾长风")

    store.close()
  })

  test("createVariableAccessor aligns with @opentrope/tavern-compat macro/EJS contract", () => {
    const { store } = setupSampleStore()
    const mvuTree: VariableTree = {
      ...store.getBranchHead(MAIN_BRANCH_ID).variables,
      stat_data: { 天数: 42, 天气: ["大雪", "寒风"] },
    }
    let mutatedCount = 0
    const accessor = createVariableAccessor(mvuTree, {
      store,
      onMutate: () => {
        mutatedCount++
      },
    })

    // Numeric fidelity for QuickJS EJS comparisons
    expect(accessor.getVar("stat_data.天数")).toBe(42)
    expect(accessor.getMessageVar?.("天气[0]")).toBe("大雪")
    expect(accessor.getVar("stat_data.不存在", "fallback")).toBe("fallback")

    accessor.setVar?.("stat_data.天数", 43)
    expect(accessor.getVar("stat_data.天数")).toBe(43)
    expect(mutatedCount).toBe(1)

    expect(accessor.getXbVar?.("Preset.前情提要")).toContain("雪夜古刹")
    store.close()
  })
})

describe("WorldInfo Pre-Scan Projector (should_scan: true)", () => {
  test("serializes live novel & MVU variables into virtual scan text with should_scan=true", () => {
    const tree: VariableTree = {
      ...(createDefaultNovelSchema({
        position: { volume: 2, chapter: 14, story_time: "深秋", scene: "黑水码头" },
        characters: {
          林霜: {
            identity: "漕帮舵主",
            location: "黑水码头",
            goal: "夺回货船",
            state: "蓄势待发",
            resources: ["玄铁令牌", "密账"],
            relationships: { 沈舟: "宿敌" },
            knowledge: ["官府今夜封港"],
          },
        },
        foreshadowing: [
          createForeshadowingItem({
            id: "FS-20",
            summary: "沉银箱底部刻有红莲暗纹",
            status: "已埋",
            planted_chapter: 10,
            planned_chapter: 20,
          }),
          createForeshadowingItem({
            id: "FS-01",
            summary: "早已解决的旧伏笔",
            status: "已回收",
            planted_chapter: 1,
            planned_chapter: 3,
          }),
        ],
      }) as unknown as VariableTree),
      stat_data: {
        天气: ["暴雨"],
        隐藏阵营: "红莲秘社",
        $meta: { internalOnly: true },
      },
    }

    const projection = serializeForWorldInfoScan(tree)
    expect(projection.shouldScan).toBe(true)
    expect(projection.should_scan).toBe(true)
    expect(projection.source).toBe("story-state-variables")
    expect(projection.text).toContain("黑水码头")
    expect(projection.text).toContain("玄铁令牌")
    expect(projection.text).toContain("红莲暗纹")
    expect(projection.text).toContain("红莲秘社")
    expect(projection.text).toContain("暴雨")
    // Resolved foreshadowing and internal $meta skipped by default
    expect(projection.text).not.toContain("早已解决的旧伏笔")
    expect(projection.text).not.toContain("internalOnly")
    expect(projection.includedPaths).toContain("characters.林霜")
    expect(projection.includedPaths).toContain("stat_data.隐藏阵营")

    // Respects maxTokens budget
    const capped = serializeForWorldInfoScan(tree, { maxTokens: 40 })
    expect(capped.tokenEstimate).toBeLessThanOrEqual(40)
  })

  test("projects TimelineNode snapshots directly and resolves xbgetvar against MVU-only stat_data trees", () => {
    const store = new StoryStateStore({
      inMemory: true,
      initialVariables: {
        stat_data: {
          天数: 18,
          地点: "北漠古驿",
          角色: { 沈岚: { 状态: "戒备", 兵器: "长枪" } },
          关系: { 沈岚: { target: "沈岚", relation: "盟友", affinity: 60 } },
        },
      },
    })
    const head = store.getBranchHead(MAIN_BRANCH_ID)

    const projection = serializeForWorldInfoScan(head)
    expect(projection.shouldScan).toBe(true)
    expect(projection.should_scan).toBe(true)
    expect(projection.text).toContain("北漠古驿")
    expect(projection.text).toContain("长枪")

    const bridge = new XbVarBridge({ store })
    expect(bridge.resolve("{{xbgetvar::Box.角色补丁}}")).toContain("沈岚")
    expect(bridge.resolve("{{xbgetvar::Box.关系进展}}")).toContain("盟友")
    expect(bridge.resolve("{{xbgetvar::Box.状态贴片}}")).toContain("地点=北漠古驿")
    expect(bridge.resolve("{{xbgetvar::Box.天数}}")).toBe("18")
    store.close()
  })

  test("loads .opentrope/xbgetvar-map.json and gives project overrides precedence over built-in semantic mappings", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "story-state-xbmap-"))
    try {
      fs.mkdirSync(path.join(tmpDir, ".opentrope"), { recursive: true })
      fs.mkdirSync(path.join(tmpDir, "设定"), { recursive: true })
      fs.writeFileSync(path.join(tmpDir, "设定", "旁白规则.md"), "全书采用克制冷峻的第三人称镜头。", "utf-8")

      fs.writeFileSync(
        path.join(tmpDir, ".opentrope", "xbgetvar-map.json"),
        JSON.stringify(
          {
            version: 1,
            mappings: {
              "ThirdParty.Summary": { source: "variable", path: "stat_data.custom_recap" },
              "ThirdParty.HeroMood": "characters.陆沉.state",
              "ThirdParty.RuleSheet": { source: "file", path: "设定/旁白规则.md" },
              "ThirdParty.Escape": { source: "file", path: "../../etc/passwd" },
              "ThirdParty.Badge": { source: "literal", value: "青云宗内门" },
              "ThirdParty.ToneOverride": { source: "style" },
            },
          },
          null,
          2,
        ),
        "utf-8",
      )

      const loaded = loadProjectXbGetVarMap(tmpDir)
      expect(Object.keys(loaded).length).toBe(6)
      expect(parseProjectXbGetVarMap({ "ns.a": "stat_data.x" })).toEqual({ "ns.a": "stat_data.x" })

      const store = new StoryStateStore({
        projectRoot: tmpDir,
        autoSyncFiles: false,
        initialVariables: {
          characters: {
            陆沉: {
              identity: "主角",
              location: "青云峰",
              goal: "破境",
              state: "剑意初成",
              resources: [],
              relationships: {},
              knowledge: [],
            },
          },
          stat_data: {
            custom_recap: "自定义项目前情覆盖：陆沉已夺回赤霄剑。",
          },
          writing_style: "冷峻白描",
        },
      })

      try {
        const summaries = new SummaryEngine(store)
        summaries.recordChapterSummary({
          branchId: MAIN_BRANCH_ID,
          volumeNumber: 1,
          chapterNumber: 1,
          title: "第一章",
          content: "内置摘要内容",
        })

        const bridge = new XbVarBridge({ store, projectRoot: tmpDir })
        const summaryDetail = bridge.resolveDetailed("{{xbgetvar::ThirdParty.Summary}}")
        expect(summaryDetail.source).toBe("override")
        expect(summaryDetail.value).toBe("自定义项目前情覆盖：陆沉已夺回赤霄剑。")

        expect(bridge.resolve("{{xbgetvar::ThirdParty.HeroMood}}")).toBe("剑意初成")
        expect(bridge.resolve("{{xbgetvar::ThirdParty.RuleSheet}}")).toBe("全书采用克制冷峻的第三人称镜头。")
        expect(bridge.resolve("{{xbgetvar::ThirdParty.Escape}}")).toBeUndefined()
        expect(bridge.resolve("{{xbgetvar::ThirdParty.Badge}}")).toBe("青云宗内门")
        expect(bridge.resolve("{{xbgetvar::ThirdParty.ToneOverride}}")).toBe("冷峻白描")

        const headBefore = store.getBranchHead(MAIN_BRANCH_ID)
        const ckpt = store.commitVariableCheckpoint(MAIN_BRANCH_ID, {
          title: "Manual edit",
          patches: [{ op: "replace", path: "/characters/陆沉/state", value: "重伤闭关" }],
        })
        expect(ckpt.kind).toBe("checkpoint")
        expect(ckpt.parentId).toBe(headBefore.id)
        expect(bridge.resolve("{{xbgetvar::ThirdParty.HeroMood}}")).toBe("重伤闭关")

        store.rollbackBranch(MAIN_BRANCH_ID, ckpt.parentId!)
        expect(bridge.resolve("{{xbgetvar::ThirdParty.HeroMood}}")).toBe("剑意初成")
      } finally {
        store.close()
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
