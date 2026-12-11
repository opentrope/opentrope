/**
 * Synthetic tests for SillyTavern-compatible World Info Engine.
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from "bun:test"
import {
  WorldInfoEngine,
  WorldInfoLogic,
  WorldInfoPosition,
  WorldInfoRole,
  scanWorldInfo,
  type CharacterBookEntry,
} from "../src/index.ts"

describe("WorldInfoEngine", () => {
  test("supports constant, primary keys, CJK whole-word awareness, regex keys, and negative insertion_order", () => {
    const entries: CharacterBookEntry[] = [
      {
        id: 1,
        comment: "XML Open",
        keys: [],
        content: "<lore>",
        constant: true,
        insertion_order: -100,
        enabled: true,
        extensions: { position: WorldInfoPosition.BEFORE_CHAR },
      },
      {
        id: 2,
        comment: "Dragon Sword",
        keys: ["青霜剑"],
        content: "青霜剑乃极北寒铁所铸。",
        constant: false,
        insertion_order: -5,
        enabled: true,
        extensions: {
          position: WorldInfoPosition.BEFORE_CHAR,
          match_whole_words: true,
        },
      },
      {
        id: 3,
        comment: "Regex Trigger",
        keys: ["/chapter\\s+\\d+/i"],
        content: "触发正则条目。",
        constant: false,
        insertion_order: 2,
        enabled: true,
        use_regex: true,
        extensions: { position: WorldInfoPosition.BEFORE_CHAR },
      },
      {
        id: 4,
        comment: "Disabled Entry",
        keys: ["青霜剑"],
        content: "不应触发",
        constant: true,
        insertion_order: 3,
        enabled: false,
        extensions: { position: WorldInfoPosition.BEFORE_CHAR },
      },
      {
        id: 5,
        comment: "XML Close",
        keys: [],
        content: "</lore>",
        constant: true,
        insertion_order: 50,
        enabled: true,
        extensions: { position: WorldInfoPosition.BEFORE_CHAR },
      },
    ]

    const result = scanWorldInfo(entries, {
      messages: ["他在雪夜拔出青霜剑，开启了 Chapter 12 的决战。"],
      matchWholeWords: true,
    })

    expect(result.beforeChar.map((e) => e.entry.id)).toEqual([1, 2, 3, 5])
    expect(result.beforeChar.map((e) => e.insertionOrder)).toEqual([-100, -5, 2, 50])
  })

  test("evaluates all four selectiveLogic modes (AND_ANY, NOT_ALL, NOT_ANY, AND_ALL)", () => {
    const baseEntries: CharacterBookEntry[] = [
      {
        id: "and_any",
        keys: ["城邦"],
        secondary_keys: ["夜雨", "大雪"],
        selective: true,
        content: "AND_ANY hit",
        insertion_order: 1,
        enabled: true,
        extensions: { selectiveLogic: WorldInfoLogic.AND_ANY },
      },
      {
        id: "and_all",
        keys: ["城邦"],
        secondary_keys: ["夜雨", "钟楼"],
        selective: true,
        content: "AND_ALL hit",
        insertion_order: 2,
        enabled: true,
        extensions: { selectiveLogic: WorldInfoLogic.AND_ALL },
      },
      {
        id: "not_any",
        keys: ["城邦"],
        secondary_keys: ["白昼", "晴空"],
        selective: true,
        content: "NOT_ANY hit",
        insertion_order: 3,
        enabled: true,
        extensions: { selectiveLogic: WorldInfoLogic.NOT_ANY },
      },
      {
        id: "not_all",
        keys: ["城邦"],
        secondary_keys: ["夜雨", "大雪"],
        selective: true,
        content: "NOT_ALL hit",
        insertion_order: 4,
        enabled: true,
        extensions: { selectiveLogic: WorldInfoLogic.NOT_ALL },
      },
    ]

    const res = scanWorldInfo(baseEntries, {
      messages: ["城邦在夜雨中沉睡，钟楼传来低鸣。"],
    })
    const ids = res.activated.map((x) => x.entry.id)
    expect(ids).toEqual(["and_any", "and_all", "not_any", "not_all"])

    // When both secondary keys appear, NOT_ALL must fail while AND_ANY succeeds
    const resBoth = scanWorldInfo(baseEntries, {
      messages: ["城邦飘着夜雨与大雪，白昼将至。"],
    })
    expect(resBoth.activated.map((x) => x.entry.id)).toEqual(["and_any"])
  })

  test("handles multi-step recursion, exclude_recursion, prevent_recursion, and delay_until_recursion", () => {
    const entries: CharacterBookEntry[] = [
      {
        id: "seed",
        keys: ["黑塔"],
        content: "黑塔由秘银议会镇守。",
        insertion_order: 1,
        enabled: true,
      },
      {
        id: "hop1",
        keys: ["秘银议会"],
        content: "议会掌握着古星图。",
        insertion_order: 2,
        enabled: true,
      },
      {
        id: "hop2_delayed",
        keys: ["古星图"],
        content: "古星图指引着沉没海湾。",
        insertion_order: 3,
        enabled: true,
        extensions: { delay_until_recursion: 2 },
      },
      {
        id: "excluded",
        keys: ["秘银议会"],
        content: "禁止递归触发。",
        insertion_order: 4,
        enabled: true,
        extensions: { exclude_recursion: true },
      },
      {
        id: "no_recurse_out",
        keys: ["黑塔"],
        content: "这里提到禁忌圣物。",
        insertion_order: 5,
        enabled: true,
        extensions: { prevent_recursion: true },
      },
      {
        id: "blocked_by_prevent",
        keys: ["禁忌圣物"],
        content: "不应由 prevent_recursion 条目激活。",
        insertion_order: 6,
        enabled: true,
      },
    ]

    const res = scanWorldInfo(entries, {
      messages: ["我们抵达了黑塔脚下。"],
      recursiveScanning: true,
      maxRecursionSteps: 4,
    })

    expect(res.activated.map((a) => a.entry.id)).toEqual([
      "seed",
      "hop1",
      "hop2_delayed",
      "no_recurse_out",
    ])
    expect(res.activated.find((a) => a.entry.id === "hop2_delayed")?.recursionDepth).toBe(2)
  })

  test("triggers entries via Variable-to-WorldInfo `should_scan` virtual pre-scan", () => {
    const entries: CharacterBookEntry[] = [
      {
        id: "winter_event",
        keys: ["寒潮警报"],
        content: "极寒降临，所有户外行动消耗翻倍。",
        insertion_order: 10,
        enabled: true,
        extensions: {
          position: WorldInfoPosition.AT_DEPTH,
          depth: 2,
          role: WorldInfoRole.SYSTEM,
        },
      },
      {
        id: "ignored_virtual",
        keys: ["隐藏旗标"],
        content: "不该因为 shouldScan: false 被激活。",
        insertion_order: 11,
        enabled: true,
      },
    ]

    const engine = new WorldInfoEngine({ entries, scan_depth: 2 })
    const res = engine.scan({
      messages: ["今天风平浪静。"],
      virtualScanTexts: [
        { text: "stat_data.天气状态: 寒潮警报", shouldScan: true, source: "story-state" },
        { text: "stat_data.debug: 隐藏旗标", shouldScan: false, source: "disabled" },
      ],
    })

    expect(res.activated.length).toBe(1)
    expect(res.activated[0].entry.id).toBe("winter_event")
    expect(res.activated[0].triggerReason).toBe("virtual_prescan")
    expect(res.atDepth.length).toBe(1)
    expect(res.atDepth[0].depth).toBe(2)
  })

  test("enforces token_budget by priority while keeping ignore_budget entries", () => {
    const entries: CharacterBookEntry[] = [
      {
        id: "low_prio",
        keys: ["战场"],
        content: "A".repeat(200), // ~50 tokens
        insertion_order: 1,
        priority: 10,
        enabled: true,
      },
      {
        id: "high_prio",
        keys: ["战场"],
        content: "B".repeat(120), // ~30 tokens
        insertion_order: 2,
        priority: 90,
        enabled: true,
      },
      {
        id: "ignore_budget",
        keys: ["战场"],
        content: "C".repeat(200), // ignored by budget
        insertion_order: 3,
        priority: 1,
        enabled: true,
        extensions: { ignore_budget: true },
      },
    ]

    const res = scanWorldInfo(entries, {
      messages: ["战场上硝烟弥漫。"],
      tokenBudget: 40,
    })

    expect(res.activated.map((a) => a.entry.id)).toEqual(["high_prio", "ignore_budget"])
    expect(res.budgetSkipped.map((e) => e.id)).toEqual(["low_prio"])
  })

  test("respects scan_depth per-entry override", () => {
    const entries: CharacterBookEntry[] = [
      {
        id: "shallow",
        keys: ["古老密匙"],
        content: "仅扫描最近 1 条消息。",
        insertion_order: 1,
        enabled: true,
        extensions: { scan_depth: 1 },
      },
      {
        id: "deep",
        keys: ["古老密匙"],
        content: "扫描最近 4 条消息。",
        insertion_order: 2,
        enabled: true,
        extensions: { scan_depth: 4 },
      },
    ]

    const res = scanWorldInfo(entries, {
      messages: ["古老密匙遗失了。", "第二句", "第三句"],
      scanDepth: 2,
    })
    expect(res.activated.map((a) => a.entry.id)).toEqual(["deep"])
  })
})
