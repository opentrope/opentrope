import { describe, expect, test } from "bun:test"
import {
  JsonPatchError,
  applyJsonPatch,
  createDefaultNovelSchema,
  createForeshadowingItem,
  createTimelineEvent,
  deleteVariableByPath,
  diffVariableTrees,
  dotPathToJsonPointer,
  ensureNovelSchemaDefaults,
  extractInitVarFromEntries,
  extractInlinePatches,
  getVariableByPath,
  parseInitVar,
  parseSimpleYaml,
  setVariableByPath,
  tryApplyJsonPatch,
  validateNovelState,
  type JsonPatchOperation,
  type VariableTree,
} from "../src/index.ts"

describe("MVU [initvar] Parser", () => {
  test("parses JSON, JSONC with comments/trailing commas, and XML/fenced wrappers", () => {
    const raw = `[initvar]
\`\`\`jsonc
{
  // Initial world variables
  "stat_data": {
    "天数": 1,
    "天气": ["晴朗", "微风"],
    /* Character profile */
    "角色": {
      "能力等级": 3,
    },
  },
  "$meta": { "extensible": true },
}
\`\`\`
`
    const parsed = parseInitVar(raw)
    expect(getVariableByPath(parsed, "stat_data.天数")).toBe(1)
    expect(getVariableByPath(parsed, "stat_data.天气[0]")).toBe("晴朗")
    expect(getVariableByPath(parsed, "stat_data.角色.能力等级")).toBe(3)
    expect(parsed.$meta).toEqual({ extensible: true })

    const stripped = parseInitVar(raw, { stripMeta: true })
    expect(stripped.$meta).toBeUndefined()
  })

  test("parses YAML [initvar] payloads and clean-room YAML subset directly", () => {
    const yamlRaw = `<initvar>
stat_data:
  天数: 12
  地点: 青岚城
  天气:
    - 细雨
    - 寒潮
  角色:
    能力等级: 5
    已解锁: true
</initvar>`
    const parsed = parseInitVar(yamlRaw)
    expect(getVariableByPath(parsed, "stat_data.天数")).toBe(12)
    expect(getVariableByPath(parsed, "stat_data.地点")).toBe("青岚城")
    expect(getVariableByPath(parsed, "stat_data.天气[1]")).toBe("寒潮")
    expect(getVariableByPath(parsed, "stat_data.角色.已解锁")).toBe(true)

    const fallback = parseSimpleYaml(`
# Clean-room YAML test
title: 归途
tags: [悬疑, 权谋]
items:
  - id: f1
    note: 关键证据
  - id: f2
    note: 密信残页
description: |
  第一行说明
  第二行说明
`) as VariableTree
    expect(fallback.title).toBe("归途")
    expect(fallback.tags).toEqual(["悬疑", "权谋"])
    expect(fallback.items).toEqual([
      { id: "f1", note: "关键证据" },
      { id: "f2", note: "密信残页" },
    ])
    expect(fallback.description).toBe("第一行说明\n第二行说明")
  })

  test("extractInitVarFromEntries scans and merges lorebook initvar entries", () => {
    const entries = [
      { comment: "世界观说明", keys: ["设定"], content: "普通条目文本" },
      {
        comment: "[initvar] 基础状态",
        keys: ["[initvar]"],
        enabled: false,
        content: '{"stat_data": {"天数": 1, "灵石": 50}}',
      },
      {
        comment: "角色初始变量",
        keys: ["initvar"],
        content: "stat_data:\n  角色:\n    境界: 炼气三层\n",
      },
    ]
    const merged = extractInitVarFromEntries(entries)
    expect(merged).not.toBeNull()
    expect(getVariableByPath(merged!, "stat_data.天数")).toBe(1)
    expect(getVariableByPath(merged!, "stat_data.灵石")).toBe(50)
    expect(getVariableByPath(merged!, "stat_data.角色.境界")).toBe("炼气三层")
  })
})

describe("Dot-Path & Bracket Accessor", () => {
  test("reads, updates immutably, and deletes nested dot/bracket paths with stat_data bridge", () => {
    const base: VariableTree = {
      stat_data: {
        天气: ["晴", "雨"],
        角色: {
          能力等级: 4,
          "林清霜.别名": { 称号: "雪剑客" },
        },
      },
    }

    expect(getVariableByPath(base, "stat_data.角色.能力等级")).toBe(4)
    expect(getVariableByPath(base, "天气[0]")).toBe("晴")
    expect(getVariableByPath(base, "天气[1]")).toBe("雨")
    expect(getVariableByPath(base, 'stat_data.角色["林清霜.别名"].称号')).toBe("雪剑客")
    expect(getVariableByPath(base, "天气[0]", { strict: true, defaultValue: "none" })).toBe("none")

    const updated = setVariableByPath(base, "stat_data.天气[2]", "雷暴")
    expect(getVariableByPath(updated, "stat_data.天气[2]")).toBe("雷暴")
    // Immutability guarantee
    expect((base.stat_data as VariableTree).天气).toEqual(["晴", "雨"])

    const deleted = deleteVariableByPath(updated, "stat_data.天气[1]")
    expect(getVariableByPath(deleted, "stat_data.天气")).toEqual(["晴", "雷暴"])
    expect(dotPathToJsonPointer("stat_data.角色.能力等级")).toBe("/stat_data/角色/能力等级")
  })

  test("rejects prototype pollution keys", () => {
    const base: VariableTree = {}
    expect(() => setVariableByPath(base, "__proto__.polluted", true)).toThrow()
    expect(() => setVariableByPath(base, "a.constructor.b", 1)).toThrow()
  })
})

describe("RFC 6902 JSON Patch Engine", () => {
  test("applies add, remove, replace, move, copy, test and pointer escaping accurately", () => {
    const initial: VariableTree = {
      stat_data: {
        金币: 100,
        背包: ["干粮", "火折子"],
        "a/b~c": "old",
      },
    }

    const ops: JsonPatchOperation[] = [
      { op: "test", path: "/stat_data/金币", value: 100 },
      { op: "replace", path: "/stat_data/金币", value: 250 },
      { op: "add", path: "/stat_data/背包/-", value: "青铜钥匙" },
      { op: "copy", from: "/stat_data/背包/0", path: "/stat_data/备用粮" },
      { op: "move", from: "/stat_data/背包/1", path: "/stat_data/快捷栏" },
      { op: "replace", path: "/stat_data/a~1b~0c", value: "escaped-ok" },
      { op: "remove", path: "/stat_data/背包/0" },
    ]

    const result = applyJsonPatch(initial, ops)
    expect(result).toEqual({
      stat_data: {
        金币: 250,
        背包: ["青铜钥匙"],
        "a/b~c": "escaped-ok",
        备用粮: "干粮",
        快捷栏: "火折子",
      },
    })
    // Original untouched
    expect((initial.stat_data as VariableTree).金币).toBe(100)
  })

  test("guarantees atomic transactional rollback on failed test or invalid op", () => {
    const initial: VariableTree = {
      position: { volume: 1, chapter: 2, scene: "城门" },
      gold: 50,
    }
    const failingOps: JsonPatchOperation[] = [
      { op: "replace", path: "/gold", value: 999 },
      { op: "replace", path: "/position/chapter", value: 3 },
      { op: "test", path: "/position/scene", value: "错误场景" },
    ]

    let caught: unknown
    try {
      applyJsonPatch(initial, failingOps)
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(JsonPatchError)
    expect((caught as JsonPatchError).opIndex).toBe(2)
    expect(initial).toEqual({
      position: { volume: 1, chapter: 2, scene: "城门" },
      gold: 50,
    })

    const safe = tryApplyJsonPatch(initial, [
      { op: "move", from: "/position", path: "/position/sub" },
    ])
    expect(safe.ok).toBe(false)
    expect(safe.document).toBe(initial)
  })

  test("diffVariableTrees round-trips arbitrarily nested edits", () => {
    const before: VariableTree = {
      position: { volume: 1, chapter: 1, scene: "客栈" },
      items: ["木剑", "草药", "旧地图"],
      flags: { seen: true, temp: "remove-me" },
    }
    const after: VariableTree = {
      position: { volume: 1, chapter: 2, scene: "暗巷" },
      items: ["铁剑", "草药"],
      flags: { seen: true, alerted: true },
      extra: { rank: 7 },
    }

    const diff = diffVariableTrees(before, after)
    expect(diff.length).toBeGreaterThan(0)
    expect(applyJsonPatch(before, diff)).toEqual(after)
  })
})

describe("Inline Tag Extractor & Default Web-Novel Schema", () => {
  test("extracts RFC 6902 <UpdateVariable>, MVU imperative calls, and legacy status blocks", () => {
    const currentTree: VariableTree = {
      stat_data: { 金币: 100, 状态: "平稳", 背包: ["木剑"] },
    }
    const llmReply = `雨势骤急，他推开木门踏入灯火摇曳的酒肆。

<UpdateVariable>
<Analysis>扣除十两银子，获得线索密信</Analysis>
_.add('stat_data.金币', -10);
_.set('stat_data.状态', '警惕');
_.insert('stat_data.背包', '密信');
</UpdateVariable>

===【状态面板】===
当前位置：醉月楼
状态：警惕
======`

    const extracted = extractInlinePatches(llmReply, { currentTree })
    expect(extracted.patches).toEqual([
      { op: "replace", path: "/stat_data/金币", value: 90 },
      { op: "replace", path: "/stat_data/状态", value: "警惕" },
      { op: "add", path: "/stat_data/背包/-", value: "密信" },
    ])
    expect(extracted.hasLegacyStatusBlock).toBe(true)
    expect(extracted.legacyStatusBlocks.length).toBe(1)
    expect(extracted.strippedText).toBe("雨势骤急，他推开木门踏入灯火摇曳的酒肆。")

    const jsonPatchReply = `正文段落。<update>[{"op":"replace","path":"/stat_data/金币","value":120}]</update>`
    const extracted2 = extractInlinePatches(jsonPatchReply)
    expect(extracted2.patches).toEqual([{ op: "replace", path: "/stat_data/金币", value: 120 }])
    expect(extracted2.strippedText).toBe("正文段落。")

    const mvu3ArgAndFenced = `夜色微凉。
\`\`\`json-patch
[{"op": "add", "path": "/stat_data/新标签", "value": "潜行"}]
\`\`\`
<UpdateVariable>
_.set('stat_data.状态', '平稳', '潜伏');
_.assign('stat_data', { 警戒: 2 });
_.unset('stat_data.金币');
</UpdateVariable>`
    const extracted3 = extractInlinePatches(mvu3ArgAndFenced, { currentTree })
    expect(extracted3.patches).toEqual([
      { op: "add", path: "/stat_data/新标签", value: "潜行" },
      { op: "replace", path: "/stat_data/状态", value: "潜伏" },
      { op: "add", path: "/stat_data/警戒", value: 2 },
      { op: "remove", path: "/stat_data/金币" },
    ])
    expect(extracted3.strippedText).toBe("夜色微凉。")
  })

  test("creates and validates the Default Web-Novel Variable Schema", () => {
    const schema = createDefaultNovelSchema({
      position: { volume: 1, chapter: 3, story_time: "天启三年秋夜", scene: "北境烽火台" },
      characters: {
        沈砚: {
          identity: "斥候百户",
          location: "北境烽火台",
          goal: "截获敌军密报",
          state: "左臂轻伤",
          resources: ["横刀", "火信号筒"],
          relationships: {
            苏棠: { target: "苏棠", relation: "同袍", affinity: 72, tension: "互有隐瞒" },
          },
          knowledge: ["内应潜伏在粮草营"],
        },
      },
      foreshadowing: [
        createForeshadowingItem({
          id: "FS-01",
          summary: "失踪军印暗藏假账线索",
          status: "推进",
          planted_chapter: 1,
          planned_chapter: 12,
        }),
      ],
      timeline_events: [
        createTimelineEvent({
          id: "EV-01",
          objective_fact: "副将私下与敌使密会",
          reader_knowledge: "仅知粮草迟发，尚不知副将叛变",
          reveal_status: "部分揭示",
          chapter: 2,
          involved_characters: ["副将"],
        }),
      ],
      long_term_constraints: ["严禁主角无代价瞬间疗伤"],
      next_chapter_commitments: ["揭露粮草营失火真凶"],
    })

    const validation = validateNovelState(schema as unknown as VariableTree)
    expect(validation.valid).toBe(true)
    expect(validation.issues).toEqual([])

    const ensured = ensureNovelSchemaDefaults({ stat_data: { 天数: 5 } })
    expect(ensured.stat_data).toEqual({ 天数: 5 })
    expect(validateNovelState(ensured).valid).toBe(true)
  })
})
