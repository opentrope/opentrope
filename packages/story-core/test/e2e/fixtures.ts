/**
 * @opentrope/story-core — 100% Synthetic E2E Test Fixtures
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Pure synthetic character card (CCv3 PNG & JSON), SillyTavern Chat Completion
 * Preset JSON, and SillyTavern `.jsonl` chat export used exclusively by the
 * automated end-to-end test suite. Contains ZERO third-party or proprietary assets.
 */

import {
  createMinimalPng,
  encodeCardToPng,
  normalizeToV3,
  type CharacterCardV3,
} from "@opentrope/tavern-compat"
import type { CharacterCardV3Document, TavernPresetDocument } from "../../src/types.ts"

export const SYNTHETIC_BOOK_TITLE = "霜灯长街录"
export const SYNTHETIC_PROTAGONIST = "陆知秋"
export const SYNTHETIC_CHARACTER = "温南枝"

/**
 * Builds a 100% synthetic CCv3 Character Card complete with:
 * - World/character Lorebook entries (including negative insertion_order, XML wrapper, EJS rule)
 * - Alternate greetings & toggleable switch group metadata
 * - Card-level `extensions.regex_scripts` and `extensions.opentrope`
 */
export function buildSyntheticCardV3(): CharacterCardV3 {
  return normalizeToV3({
    spec: "chara_card_v3",
    spec_version: "3.0",
    data: {
      name: SYNTHETIC_CHARACTER,
      description:
        "云州南市钟表行掌柜，精通机关与古籍修补，暗中保管着前朝河工密图。",
      personality: "外冷内热、言简意赅、洞察力极强，厌恶虚言。",
      scenario: "霜降之夜，南市灯笼未熄，钟表行后院迎来手持半枚铜钥的来客。",
      first_mes:
        "木门吱呀一声合上，温南枝放下黄铜放大镜，抬眼打量站在门廊下的{{user}}：“这枚铜钥，你从何处得来？”",
      mes_example:
        "<START>\n{{user}}: 我按图索骥找到这里。\n{{char}}: 她把放大镜推到案角，“图只画了一半，另一半在河道署旧档里。”",
      creator_notes: "Synthetic E2E fixture card for OpenTrope automated QA.",
      alternate_greetings: [
        "钟摆敲过十一下，温南枝合上账册，目光落在{{user}}湿透的衣袖上。",
        "雨点打在雕花窗棂上，柜台后的暖炉正旺，温南枝头也不抬地道：“关门，别让风吹熄了灯。”",
      ],
      tags: ["悬疑", "古风机关", "合成测试卡"],
      creator: "opentrope-e2e-synthetic",
      character_version: "1.0.0",
      character_book: {
        name: "云州南市设定集",
        description: "Synthetic E2E lorebook covering factions, rules, and character hooks.",
        scan_depth: 6,
        token_budget: 2048,
        recursive_scanning: true,
        entries: [
          {
            id: 1,
            keys: ["云州", "南市"],
            comment: "[Wrapper] World Info Head",
            content: "<world_context>",
            constant: true,
            insertion_order: -100,
            enabled: true,
            position: "before_char",
          },
          {
            id: 2,
            keys: ["河道署", "河工密图", "铜钥"],
            secondary_keys: ["密档"],
            comment: "势力：河道署旧档房",
            content:
              "河道署旧档房位于云州东城水门旁，三十年前失火后封存，仅存两枚青铜暗钥可启地下石库。",
            constant: false,
            selective: false,
            insertion_order: 20,
            enabled: true,
            position: "before_char",
          },
          {
            id: 3,
            keys: ["钟表行", "温南枝"],
            comment: "角色：温南枝背景补充",
            content:
              "<%_ if ((getvar('position.chapter') || 0) >= 1) { _%>温南枝已确认陆知秋携带的是北闸副钥，决定与其同行查账。<%_ } else { _%>温南枝仍在试探来客是否可靠。<%_ } _%>",
            constant: true,
            insertion_order: 40,
            enabled: true,
            position: "after_char",
          },
          {
            id: 4,
            keys: ["霜降", "夜禁"],
            comment: "规则：云州夜禁令",
            content: "亥时三刻起南市落锁，巡夜仪卫凭腰牌查验行商。",
            constant: true,
            insertion_order: 50,
            enabled: true,
            position: "after_char",
          },
          {
            id: 5,
            keys: ["文风"],
            comment: "文风：霜灯白描",
            content: "以短句推进动作与感官细节，少用抽象心理说教，每段不超过四句。",
            constant: true,
            insertion_order: 60,
            enabled: true,
            position: "after_char",
          },
          {
            id: 6,
            keys: ["云州", "南市"],
            comment: "[Wrapper] World Info Tail",
            content: "</world_context>",
            constant: true,
            insertion_order: 999,
            enabled: true,
            position: "after_char",
          },
        ],
      },
      extensions: {
        opentrope: {
          version: "1.0",
          sourceBook: SYNTHETIC_BOOK_TITLE,
          isOriginalAsset: true,
          tropeTags: ["机关解谜", "暗线权谋"],
          characterArc: "从独守旧秘的修表匠转为联手揭开水患旧案的破局者",
          speechTaboos: ["禁止使用现代流行词"],
        },
        regex_scripts: [
          {
            id: "synthetic-card-strip-debug",
            scriptName: "Strip Synthetic Card Debug Tag",
            findRegex: "/\\[CARD_DEBUG_TAG\\]/g",
            replaceString: "",
            placement: [2],
            disabled: false,
            markdownOnly: false,
            promptOnly: false,
          },
        ],
        depth_prompt: {
          prompt: "保持悬疑克制的镜头感，突出钟表齿轮与夜雨声响。",
          depth: 2,
          role: "system",
        },
      },
    },
  })
}

/**
 * Encodes the synthetic CCv3 card into a genuine PNG buffer containing a
 * `ccv3` / `chara` chunk that round-trips cleanly through `decodeCardFromPng`.
 */
export function buildSyntheticCardPng(): Uint8Array {
  const basePng = createMinimalPng()
  const card = buildSyntheticCardV3()
  return encodeCardToPng(basePng, card)
}

/**
 * Returns the same synthetic card typed as `CharacterCardV3Document` for story-core pipelines.
 */
export function buildSyntheticCardDocument(): CharacterCardV3Document {
  return buildSyntheticCardV3() as unknown as CharacterCardV3Document
}

/**
 * Builds a 100% synthetic SillyTavern Chat Completion Preset JSON featuring:
 * - Multi-role `system` / `user` / `assistant` entries
 * - Standard SillyTavern markers (`worldInfoBefore`, `charDescription`, `worldInfoAfter`, `chatHistory`)
 * - Toggleable RP-only prompts (to test non-destructive Dual-Mode Overlay)
 * - Trailing `assistant` prefill & high sampling temperature
 * - Preset-level `extensions.regex_scripts`
 */
export function buildSyntheticPreset(): TavernPresetDocument {
  return {
    name: "SyntheticNovelFlowPreset",
    temperature: 1.65,
    top_p: 0.95,
    top_k: 40,
    openai_max_tokens: 4096,
    squash_system_messages: false,
    function_calling: false,
    prompts: [
      {
        identifier: "main",
        name: "Main Narrative System",
        role: "system",
        content: "你正在协助创作一部节奏紧凑、细节扎实的中文悬疑长篇小说。",
        system_prompt: true,
        enabled: true,
      },
      {
        identifier: "worldInfoBefore",
        name: "World Info (Before)",
        marker: true,
        enabled: true,
      },
      {
        identifier: "charDescription",
        name: "Char Description",
        marker: true,
        enabled: true,
      },
      {
        identifier: "worldInfoAfter",
        name: "World Info (After)",
        marker: true,
        enabled: true,
      },
      {
        identifier: "rp_choice_buttons",
        name: "Interactive Choice Buttons (RP Only)",
        role: "system",
        content: "每次回复末尾必须给出A/B/C三个行动选项按钮供玩家选择。",
        enabled: true,
      },
      {
        identifier: "chatHistory",
        name: "Chat History",
        marker: true,
        enabled: true,
      },
      {
        identifier: "assistant_prefill",
        name: "Atmospheric Prefill",
        role: "assistant",
        content: "霜风掠过南市瓦檐，",
        enabled: true,
      },
    ],
    prompt_order: [
      {
        character_id: 100001,
        order: [
          { identifier: "main", enabled: true },
          { identifier: "worldInfoBefore", enabled: true },
          { identifier: "charDescription", enabled: true },
          { identifier: "worldInfoAfter", enabled: true },
          { identifier: "rp_choice_buttons", enabled: true },
          { identifier: "chatHistory", enabled: true },
          { identifier: "assistant_prefill", enabled: true },
        ],
      },
    ],
    extensions: {
      regex_scripts: [
        {
          id: "synthetic-preset-strip-watermark",
          scriptName: "Strip Synthetic Preset Watermark",
          findRegex: "/\\[PRESET_WATERMARK\\]/g",
          replaceString: "",
          placement: [2],
          disabled: false,
          markdownOnly: false,
          promptOnly: false,
        },
      ],
    },
  }
}

/**
 * Builds a 100% synthetic SillyTavern `.jsonl` chat export with header metadata,
 * multi-swipe assistant floor, inline noise (`<thinking>`, legacy status panel, `<script>`),
 * and per-floor variables.
 */
export function buildSyntheticJsonlChat(): string {
  return [
    JSON.stringify({
      user_name: SYNTHETIC_PROTAGONIST,
      character_name: SYNTHETIC_CHARACTER,
      create_date: "2026-10-23@21h10m",
      chat_metadata: {
        variables: {
          location: "云州南市钟表行",
          trust: 12,
          clue: "北闸铜钥",
        },
        note_prompt: "霜降夜悬疑试探",
      },
    }),
    JSON.stringify({
      name: SYNTHETIC_CHARACTER,
      is_user: false,
      is_system: false,
      send_date: "2026-10-23 21:10",
      mes:
        "<thinking>先确认对方是否知道河道署旧档的位置。</thinking>" +
        "柜台后的座钟滴答作响，温南枝将半枚铜钥按在油灯下细看，抬眸看向你手中的木匣。\n" +
        "===【状态面板】===\n地点：云州南市钟表行\n信任：12\n===【结束】===",
      swipes: [
        "备选开场白：她没有抬头，只伸手推过一杯热茶。",
        "<thinking>先确认对方是否知道河道署旧档的位置。</thinking>" +
          "柜台后的座钟滴答作响，温南枝将半枚铜钥按在油灯下细看，抬眸看向你手中的木匣。\n" +
          "===【状态面板】===\n地点：云州南市钟表行\n信任：12\n===【结束】===",
      ],
      swipe_id: 1,
      variables: [{ trust: 8 }, { trust: 16, clue: "北闸铜钥" }],
    }),
    JSON.stringify({
      name: SYNTHETIC_PROTAGONIST,
      is_user: true,
      is_system: false,
      send_date: "2026-10-23 21:12",
      mes: "我打开木匣亮出残图",
    }),
    JSON.stringify({
      name: SYNTHETIC_CHARACTER,
      is_user: false,
      is_system: false,
      send_date: "2026-10-23 21:14",
      mes:
        "她指腹拂过泛黄的宣纸边缘，压低声音道：“水门石库的机关图纸就在东城，亥时之前我们得先拿到通行牌。”<script>renderSyntheticHud()</script>",
      swipes: [
        "她指腹拂过泛黄的宣纸边缘，压低声音道：“水门石库的机关图纸就在东城，亥时之前我们得先拿到通行牌。”<script>renderSyntheticHud()</script>",
      ],
      swipe_id: 0,
      variables: [{ trust: 25, clue: "水门石库残图" }],
    }),
  ].join("\n")
}
