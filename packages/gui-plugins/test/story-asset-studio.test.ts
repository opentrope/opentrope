import { describe, expect, test } from "bun:test"
import type { CardDocumentDto, LorebookEntryDto } from "@opencode/client/opentrope"
import {
  buildCardSavePayload,
  buildLorebookSavePayload,
  createEmptyCardDraft,
  createEmptyLorebookDraft,
  createEmptyLorebookEntry,
  createEmptyRegexScript,
  duplicateLorebookEntry,
  filterLorebookEntries,
  formatCommaList,
  listPreservedExtensionKeys,
  MAX_CARD_AVATAR_BYTES,
  nextLorebookEntryId,
  normalizeCardRegexScript,
  normalizeLorebookEntryForSave,
  normalizeLorebookPositionCode,
  parseCommaList,
  parseSignedInteger,
  positionToNumericCode,
  reorderListItem,
  toggleRegexPlacement,
  validateAvatarFileMeta,
} from "../src/story/asset-studio-state"

describe("story visual card studio pure helpers", () => {
  test("preserves unknown third-party SillyTavern extensions and embedded characterBook on save", () => {
    const rawExtensions: CardDocumentDto["extensions"] = {
      talkativeness: "0.75",
      fav: true,
      depth_prompt: { prompt: "keep tone", depth: 4, role: "system" },
      custom_vendor_blob: { version: 2, flags: ["a", "b"] },
      regex_scripts: [],
    }

    const draft: CardDocumentDto = {
      ...createEmptyCardDraft("single_character", "  Aria  "),
      description: "Mage of the Glass Citadel",
      alternate_greetings: ["Alt 1", "Alt 2"],
      regexScripts: [
        {
          id: "rx-1",
          scriptName: "Strip thoughts",
          findRegex: "/<thought>[\\s\\S]*?<\\/thought>/g",
          replaceString: "",
          placement: [5, 2, 2, 1],
          disabled: false,
          markdownOnly: true,
          promptOnly: false,
          vendorExtraFlag: "kept",
        },
      ],
      characterBook: {
        name: "Embedded Lore",
        entries: [createEmptyLorebookEntry(0)],
        extensions: { book_vendor: true },
      },
      extensions: {
        opentrope: { sourceCardKind: "single_character" },
      },
    }

    const payload = buildCardSavePayload({
      draft,
      rawExtensions,
      tagsCsv: "fantasy, mage， protagonist, ",
    })

    expect(payload.name).toBe("Aria")
    expect(payload.tags).toEqual(["fantasy", "mage", "protagonist"])
    expect(payload.extensions.talkativeness).toBe("0.75")
    expect(payload.extensions.fav).toBe(true)
    expect(payload.extensions.custom_vendor_blob).toEqual({ version: 2, flags: ["a", "b"] })
    expect(payload.characterBook?.name).toBe("Embedded Lore")
    expect(payload.regexScripts[0]?.placement).toEqual([1, 2, 5])
    expect(payload.regexScripts[0]?.vendorExtraFlag).toBe("kept")

    expect(listPreservedExtensionKeys(payload.extensions)).toEqual([
      "custom_vendor_blob",
      "depth_prompt",
      "fav",
      "opentrope",
      "talkativeness",
    ])
  })

  test("reorders alternate greetings safely and toggles regex placements deterministically", () => {
    expect(reorderListItem(["A", "B", "C"], 1, -1)).toEqual(["B", "A", "C"])
    expect(reorderListItem(["A", "B", "C"], 1, 1)).toEqual(["A", "C", "B"])
    expect(reorderListItem(["A", "B", "C"], 0, -1)).toEqual(["A", "B", "C"])
    expect(reorderListItem(["A", "B", "C"], 2, 1)).toEqual(["A", "B", "C"])

    const added = toggleRegexPlacement([2], 1, true)

    expect(added).toEqual([1, 2])
    expect(toggleRegexPlacement(added, 5, true)).toEqual([1, 2, 5])
    expect(toggleRegexPlacement([1, 2, 5], 2, false)).toEqual([1, 5])

    const fallbackScript = normalizeCardRegexScript(
      { ...createEmptyRegexScript("", 0), scriptName: "  ", placement: [] },
      2,
    )

    expect(fallbackScript.id).toBe("regex_2")
    expect(fallbackScript.scriptName).toBe("Regex 3")
    expect(fallbackScript.placement).toEqual([2])
  })

  test("validates PNG avatar uploads against type and 5 MiB limit", () => {
    expect(validateAvatarFileMeta({ name: "cover.png", size: 1024, type: "image/png" })).toEqual({ ok: true })
    expect(validateAvatarFileMeta({ name: "cover.jpg", size: 1024, type: "image/jpeg" })).toEqual({
      ok: false,
      reason: "not_png",
    })
    expect(
      validateAvatarFileMeta({ name: "huge.png", size: MAX_CARD_AVATAR_BYTES + 1, type: "image/png" }),
    ).toEqual({
      ok: false,
      reason: "too_large",
    })
  })
})

describe("story visual lorebook studio pure helpers", () => {
  test("explicitly preserves negative insertion_order and syncs position + unknown extensions", () => {
    const base: LorebookEntryDto = {
      ...createEmptyLorebookEntry(7),
      comment: "Top System Guard",
      position: "at_depth",
      role: 0,
      selectiveLogic: 3,
      extensions: {
        custom_st_plugin: { rank: 9 },
        position: 0,
      },
    }

    const normalized = normalizeLorebookEntryForSave(base, {
      keysCsv: "禁咒, forbidden spell，禁忌",
      secondaryKeysCsv: "塔顶, tower",
      insertionOrderRaw: "-100",
      depthRaw: "2",
      probabilityRaw: "85",
    })

    expect(normalized.insertion_order).toBe(-100)
    expect(normalized.keys).toEqual(["禁咒", "forbidden spell", "禁忌"])
    expect(normalized.secondary_keys).toEqual(["塔顶", "tower"])
    expect(normalized.position).toBe("at_depth")
    expect(normalized.depth).toBe(2)
    expect(normalized.probability).toBe(85)
    expect(normalized.extensions.position).toBe(4)
    expect(normalized.extensions.custom_st_plugin).toEqual({ rank: 9 })

    expect(parseSignedInteger("-420", 100)).toBe(-420)
    expect(parseSignedInteger("0", 100)).toBe(0)
    expect(parseSignedInteger("-", -50)).toBe(-50)
    expect(positionToNumericCode("at_depth")).toBe(4)
    expect(normalizeLorebookPositionCode(4)).toBe("at_depth")
    expect(formatCommaList(parseCommaList("a, b，c\nd"))).toBe("a, b, c, d")
  })

  test("filters lorebook entries by All / Constant / Keyword / Disabled and search text", () => {
    const entries: readonly LorebookEntryDto[] = [
      {
        ...createEmptyLorebookEntry(0),
        comment: "World Laws",
        keys: ["mana"],
        constant: true,
        enabled: true,
        insertion_order: -100,
      },
      {
        ...createEmptyLorebookEntry(1),
        comment: "Guild Tavern",
        keys: ["tavern", "ale"],
        constant: false,
        enabled: true,
        insertion_order: 20,
      },
      {
        ...createEmptyLorebookEntry(2),
        comment: "Archived Boss",
        keys: ["dragon"],
        constant: false,
        enabled: false,
        insertion_order: 50,
      },
    ]

    expect(filterLorebookEntries(entries, "", "all").map((item) => item.index)).toEqual([0, 1, 2])
    expect(filterLorebookEntries(entries, "", "constant").map((item) => item.index)).toEqual([0])
    expect(filterLorebookEntries(entries, "", "keyword").map((item) => item.index)).toEqual([1, 2])
    expect(filterLorebookEntries(entries, "", "disabled").map((item) => item.index)).toEqual([2])
    expect(filterLorebookEntries(entries, "tavern", "all").map((item) => item.index)).toEqual([1])
    expect(filterLorebookEntries(entries, "DRAGON", "disabled").map((item) => item.index)).toEqual([2])
  })

  test("duplicates entries with fresh IDs and preserves book-level unknown extensions on save", () => {
    const first = createEmptyLorebookEntry(10)
    const copy = duplicateLorebookEntry({ ...first, comment: "Citadel" }, nextLorebookEntryId([first]))

    expect(copy.id).toBe(11)
    expect(copy.comment).toBe("Citadel (Copy)")

    const payload = buildLorebookSavePayload({
      draft: {
        ...createEmptyLorebookDraft("Main Worldbook"),
        entries: [{ ...first, insertion_order: -50, position: "after_char" }, copy],
      },
      rawExtensions: { original_vendor_id: "lore-xyz" },
    })

    expect(payload.extensions.original_vendor_id).toBe("lore-xyz")
    expect(payload.entries[0]?.insertion_order).toBe(-50)
    expect(payload.entries[0]?.extensions.position).toBe(1)
  })
})
