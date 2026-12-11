import { NodeFileSystem } from "@effect/platform-node"
import {
  OPENTROPE_ENDPOINTS,
  exportStoryCard,
  importStoryCards,
  importStoryChat,
  importStoryPreset,
  initStoryWorkspace,
  type ExportCardRequest,
  type ImportCardRequest,
  type ImportChatRequest,
  type ImportPresetRequest,
  type InitWorkspaceRequest,
} from "@opencode/server/routes/opentrope"
import { Global } from "@opencode/util/global"
import { describe, expect, test } from "bun:test"
import { Effect, FileSystem, Option, Scope } from "effect"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { resolveOpenTropeTarget } from "../src/commands/handlers/opentrope/client"
import { inferWorkspaceRootFromCardPath, resolveExportTarget } from "../src/commands/handlers/opentrope/export-card"
import { ServiceConfig } from "../src/services/service-config"
import { bunFlags, selfCommand } from "../src/util/process"
import { OPENCODE_VERSION } from "../src/version"
import { isolatedEnv } from "./fixture/environment"
import { renderHelp } from "./fixture/help"

const cliRoot = path.resolve(import.meta.dir, "..")
const cliEntry = path.join(cliRoot, "src/index.ts")
const solidPreload = Bun.resolveSync("@opentui/solid/preload", cliEntry)
const opentropeBin = path.join(cliRoot, "bin/opentrope.cjs")

function makeTestEnv(homeDir: string, overrides: Record<string, string | undefined> = {}) {
  return {
    ...isolatedEnv(homeDir),
    OPENTROPE_CONFIG_DIR: path.join(homeDir, "config"),
    OPENTROPE_TEST_HOME: homeDir,
    OPENTROPE_DISABLE_FILEWATCHER: "true",
    OPENTROPE_DISABLE_MODELS_FETCH: "true",
    ...overrides,
  }
}

async function runCli(
  args: ReadonlyArray<string>,
  options: { readonly cwd: string; readonly env: Record<string, string | undefined>; readonly useBin?: boolean },
) {
  const command = options.useBin
    ? [opentropeBin, ...args]
    : [process.execPath, "--preload", solidPreload, cliEntry, ...args]
  const child = Bun.spawn(command, {
    cwd: options.cwd,
    env: options.env,
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { stdout, stderr, exitCode }
}

function makeSyntheticWorldCard() {
  return {
    spec: "chara_card_v3",
    spec_version: "3.0",
    data: {
      name: "苍梧剑宗群像志",
      description: "这是一个剑修与阵法并存的仙侠世界观群像宿主卡，包含三宗六派与灵脉体系。",
      personality: "冷峻克制，叙事写实",
      scenario: "青云试剑大会前夜，外门弟子卷入灵脉异变。",
      first_mes: "【默认开局】夜雨倾盆，外门演武场的石碑突然裂开一道金色剑纹，{{user}}握紧了腰间木剑。",
      alternate_greetings: [
        "【分支一：潜入禁地】子时三刻，藏经阁后山阵法微光闪烁，{{user}}借着夜色翻过石墙。",
        "【分支二：宗门大比】晨钟九响，青云擂台人声鼎沸，执事长老高声念出{{user}}的名字。",
      ],
      mes_example: "<START>\n{{user}}: 师姐，这枚玉简从何而来？\n{{char}}: 嘘，切莫声张。",
      creator_notes: "Synthetic test fixture for OpenTrope CLI tests",
      tags: ["仙侠", "群像", "测试"],
      extensions: {
        regex_scripts: [
          {
            id: "strip-ooc",
            scriptName: "Clean OOC",
            findRegex: "/\\(OOC:.*?\\)/gs",
            replaceString: "",
            disabled: false,
            placement: [2],
          },
        ],
      },
      character_book: {
        name: "苍梧世界书",
        entries: [
          {
            id: 1,
            comment: "[initvar] 初始变量",
            keys: ["__initvar__"],
            content: JSON.stringify({
              realm: "炼气三层",
              sect: "苍梧外门",
              spirit_stones: 120,
            }),
            enabled: true,
            constant: true,
            insertion_order: 1,
          },
          {
            id: 2,
            comment: "核心世界观：灵脉法则",
            keys: ["灵脉", "剑意"],
            content: "苍梧界以九大灵脉为根基，剑修借灵脉淬炼本命剑骨。",
            enabled: true,
            constant: false,
            insertion_order: 10,
          },
          {
            id: 3,
            comment: "路线开关/单选：宗门暗线",
            keys: ["暗线"],
            content: "开启宗门长老派系内斗暗线。",
            enabled: true,
            constant: false,
            insertion_order: 20,
          },
          {
            id: 4,
            comment: "路线开关/单选：游历江湖",
            keys: ["游历"],
            content: "开启离宗历练与散修奇遇线。",
            enabled: false,
            constant: false,
            insertion_order: 21,
          },
          {
            id: 5,
            comment: "人物档案：沈清秋",
            keys: ["沈清秋", "大师姐"],
            content: "姓名：沈清秋\n身份：苍梧剑宗内门首席\n性格：外冷内热，佩剑青霜。",
            enabled: true,
            constant: false,
            insertion_order: 30,
          },
          {
            id: 6,
            comment: "人物档案：谢无咎",
            keys: ["谢无咎", "剑阁长老"],
            content: "姓名：谢无咎\n身份：剑阁守阁长老\n性格：沉默寡言，深藏不露。",
            enabled: true,
            constant: false,
            insertion_order: 31,
          },
          {
            id: 7,
            comment: "势力设定：苍梧剑宗",
            keys: ["苍梧剑宗", "三宗"],
            content: "苍梧三宗之首，以剑道立脉，分内外七峰。",
            enabled: true,
            constant: false,
            insertion_order: -10,
          },
        ],
      },
    },
  }
}

function makeSyntheticCompanionCard() {
  return {
    spec: "chara_card_v3",
    spec_version: "3.0",
    data: {
      name: "沈清秋",
      description: "内门大师姐，剑道天骄，暗中追查灵脉枯竭真相。",
      personality: "冷静、护短、言辞犀利",
      scenario: "外门执事堂外偶遇{{user}}。",
      first_mes: "沈清秋收剑入鞘，抬眸望向{{user}}：「你的剑步慢了半拍。」",
      alternate_greetings: [],
      tags: ["剑修", "同门"],
      character_book: {
        name: "沈清秋扩展世界书",
        entries: [
          // Identical fingerprint to World Card entry #2 -> should be deduplicated into 公共世界书
          {
            id: 10,
            comment: "核心世界观：灵脉法则",
            keys: ["剑意", "灵脉"],
            content: "苍梧界以九大灵脉为根基，剑修借灵脉淬炼本命剑骨。",
            enabled: true,
            constant: false,
            insertion_order: 10,
          },
          {
            id: 11,
            comment: "青霜剑诀残篇",
            keys: ["青霜剑"],
            content: "沈清秋独修的冰系剑诀，第三式可凝霜封脉。",
            enabled: true,
            constant: false,
            insertion_order: 40,
          },
        ],
      },
    },
  }
}

function makeSyntheticPreset() {
  return {
    name: "苍梧写手默认预设",
    temperature: 0.85,
    top_p: 0.92,
    openai_max_tokens: 4096,
    squash_system_messages: false,
    prompts: [
      {
        identifier: "main",
        name: "主系统指令",
        role: "system",
        content: "你是一名擅长古典仙侠节奏的长篇小说家。",
        system_prompt: true,
      },
      {
        identifier: "worldInfoBefore",
        name: "World Info (before)",
        marker: true,
      },
      {
        identifier: "charDescription",
        name: "Char Description",
        marker: true,
      },
      {
        identifier: "chatHistory",
        name: "Chat History",
        marker: true,
      },
      {
        identifier: "prose_rhythm",
        name: "竖屏短段节奏",
        role: "system",
        content: "保持短句快节奏，对话推动冲突。",
      },
    ],
    prompt_order: [
      {
        character_id: 100001,
        order: [
          { identifier: "main", enabled: true },
          { identifier: "worldInfoBefore", enabled: true },
          { identifier: "charDescription", enabled: true },
          { identifier: "chatHistory", enabled: true },
          { identifier: "prose_rhythm", enabled: true },
        ],
      },
    ],
    extensions: {
      regex_scripts: [
        {
          id: "preset-strip-meta",
          scriptName: "Strip Meta Notes",
          findRegex: "/<!--.*?-->/gs",
          replaceString: "",
          disabled: false,
          placement: [2],
        },
      ],
    },
  }
}

function makeSyntheticJsonlChat() {
  const header = {
    user_name: "陆沉",
    character_name: "沈清秋",
    create_date: "2026-12-11@10h00m00s",
    chat_metadata: {
      variables: {
        location: "青云演武场",
        trust: 15,
      },
    },
  }
  const floor1 = {
    name: "沈清秋",
    is_user: false,
    is_system: false,
    send_date: "2026-12-11 10:01",
    mes: "雨声渐密，沈清秋指尖轻点青霜剑柄，目光落在演武场中央的裂纹上。「灵脉异动比长老预料的早了整整三日。」",
    swipes: [
      "雨声渐密，沈清秋指尖轻点青霜剑柄，目光落在演武场中央的裂纹上。「灵脉异动比长老预料的早了整整三日。」",
      "夜风拂过山门，沈清秋皱眉看向石碑上的剑痕。「看来有人提前动了阵眼。」",
    ],
    swipe_id: 0,
  }
  const floor2 = {
    name: "陆沉",
    is_user: true,
    is_system: false,
    send_date: "2026-12-11 10:03",
    mes: "我迈步上前，将怀中温热的残缺玉简递给她，低声询问碑文里的剑意究竟指向何处。",
  }
  const floor3 = {
    name: "沈清秋",
    is_user: false,
    is_system: false,
    send_date: "2026-12-11 10:05",
    mes: "沈清秋接过玉简，瞳孔微缩。「这是百年前失落的断剑碑拓本。随我去后山禁地，今夜子时前必须封住外泄的灵气。」",
    swipes: [
      "沈清秋接过玉简，瞳孔微缩。「这是百年前失落的断剑碑拓本。随我去后山禁地，今夜子时前必须封住外泄的灵气。」",
    ],
    swipe_id: 0,
  }
  return [header, floor1, floor2, floor3].map((row) => JSON.stringify(row)).join("\n") + "\n"
}

describe("OpenTrope CLI help and registration", () => {
  test("registers all 5 writing commands in root help and renders each subcommand help", async () => {
    const [root, initHelp, cardHelp, presetHelp, chatHelp, exportHelp] = await Promise.all([
      renderHelp(["--help"]),
      renderHelp(["init", "--help"]),
      renderHelp(["import-card", "--help"]),
      renderHelp(["import-preset", "--help"]),
      renderHelp(["import-chat", "--help"]),
      renderHelp(["export-card", "--help"]),
    ])

    expect(root.exitCode).toBe(0)
    for (const cmd of ["init", "import-card", "import-preset", "import-chat", "export-card"]) {
      expect(root.stdout).toContain(cmd)
    }

    expect(initHelp.stdout).toContain("--genre")
    expect(initHelp.stdout).toContain("--platform")
    expect(initHelp.stdout).toContain("--mode")
    expect(initHelp.stdout).toContain("--dir")
    expect(initHelp.stdout).toContain("--server")

    expect(cardHelp.stdout).toContain("--dir")
    expect(cardHelp.stdout).toContain("--protagonist")
    expect(cardHelp.stdout).toContain("--route")
    expect(cardHelp.stdout).toContain("--dedup")
    expect(cardHelp.stdout).toContain("--json")

    expect(presetHelp.stdout).toContain("--provider")
    expect(presetHelp.stdout).toContain("--model-glob")
    expect(presetHelp.stdout).toContain("--dir")
    expect(presetHelp.stdout).toContain("--json")

    expect(chatHelp.stdout).toContain("--card")
    expect(chatHelp.stdout).toContain("--lorebook")
    expect(chatHelp.stdout).toContain("--mode")
    expect(chatHelp.stdout).toContain("literary_recast")
    expect(chatHelp.stdout).toContain("clean_split")
    expect(chatHelp.stdout).toContain("--dir")
    expect(chatHelp.stdout).toContain("--json")

    expect(exportHelp.stdout).toContain("character-or-dir")
    expect(exportHelp.stdout).toContain("--out")
    expect(exportHelp.stdout).toContain("--format")
    expect(exportHelp.stdout).toContain("--include-lorebook")
  })

  test("executes ./packages/cli/bin/opentrope.cjs --help cleanly", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "opentrope-bin-help-"))
    try {
      const res = await runCli(["--help"], { cwd: cliRoot, env: makeTestEnv(tmp), useBin: true })
      expect(res.exitCode).toBe(0)
      expect(res.stderr).toBe("")
      expect(res.stdout).toContain("init")
      expect(res.stdout).toContain("import-card")
      expect(res.stdout).toContain("import-preset")
      expect(res.stdout).toContain("import-chat")
      expect(res.stdout).toContain("export-card")
    } finally {
      await fs.rm(tmp, { recursive: true, force: true })
    }
  })
})

describe("OpenTrope CLI offline standalone end-to-end flow", () => {
  test(
    "init -> import-card (multi + dedup + route) -> import-preset -> export-card (JSON & PNG round-trip) -> import-chat",
    async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "opentrope-cli-e2e-"))
    const homeDir = path.join(tmp, "home")
    const fixturesDir = path.join(tmp, "fixtures")
    const bookDir = path.join(tmp, "book-long")
    const shortDir = path.join(tmp, "book-short")
    const chatDir = path.join(tmp, "book-chat")
    const roundTripDir = path.join(tmp, "book-roundtrip")
    const env = makeTestEnv(homeDir)

    try {
      await fs.mkdir(fixturesDir, { recursive: true })
      const worldCardPath = path.join(fixturesDir, "world-host.json")
      const companionCardPath = path.join(fixturesDir, "shen-qingqiu.json")
      const presetPath = path.join(fixturesDir, "cangwu.preset.json")
      const chatJsonlPath = path.join(fixturesDir, "tavern-session.jsonl")
      const chatTxtPath = path.join(fixturesDir, "tavern-session.txt")

      await fs.writeFile(worldCardPath, JSON.stringify(makeSyntheticWorldCard(), null, 2))
      await fs.writeFile(companionCardPath, JSON.stringify(makeSyntheticCompanionCard(), null, 2))
      await fs.writeFile(presetPath, JSON.stringify(makeSyntheticPreset(), null, 2))
      await fs.writeFile(chatJsonlPath, makeSyntheticJsonlChat())
      await fs.writeFile(
        chatTxtPath,
        [
          "沈清秋: 夜雨初歇，青霜剑上还带着寒气。",
          "陆沉: 师姐，我已查明外门灵脉异动的源头就在后山。",
          "沈清秋: 很好，今夜便随我同去查探，切记莫要打草惊蛇。",
        ].join("\n"),
      )

      // 1a. opentrope init (long mode, --json)
      const initRes = await runCli(
        [
          "init",
          "苍梧剑途",
          "--genre",
          "仙侠",
          "--platform",
          "番茄",
          "--mode",
          "long",
          "--protagonist",
          "陆沉",
          "--dir",
          bookDir,
          "--json",
        ],
        { cwd: tmp, env },
      )
      expect({ exitCode: initRes.exitCode, stderr: initRes.stderr }).toEqual({ exitCode: 0, stderr: "" })
      const initPayload = JSON.parse(initRes.stdout)
      expect(initPayload.ok).toBe(true)
      expect(initPayload.title).toBe("苍梧剑途")
      expect(initPayload.format).toBe("long")
      expect(initPayload.genre).toBe("仙侠")
      expect(initPayload.platform).toBe("番茄")
      expect(await Bun.file(path.join(bookDir, "opentrope.json")).exists()).toBe(true)
      expect(await Bun.file(path.join(bookDir, ".opentrope", "project.json")).exists()).toBe(true)
      expect(await Bun.file(path.join(bookDir, "追踪", "state.db")).exists()).toBe(true)
      expect(await Bun.file(path.join(bookDir, "追踪", "variables.current.json")).exists()).toBe(true)

      // 1b. opentrope init (short mode, human output)
      const shortRes = await runCli(
        ["init", "三日清算", "--genre", "都市", "--platform", "知乎", "--mode", "short", "--dir", shortDir],
        { cwd: tmp, env },
      )
      expect({ exitCode: shortRes.exitCode, stderr: shortRes.stderr }).toEqual({ exitCode: 0, stderr: "" })
      expect(shortRes.stdout).toContain("Initialized OpenTrope short book workspace: 三日清算")
      expect(await Bun.file(path.join(shortDir, "设定.md")).exists()).toBe(true)
      expect(await Bun.file(path.join(shortDir, "小节大纲.md")).exists()).toBe(true)
      expect(await Bun.file(path.join(shortDir, "正文.md")).exists()).toBe(true)

      // 2. opentrope import-card (multi-card + dedup + route + protagonist + --json)
      const cardRes = await runCli(
        [
          "import-card",
          worldCardPath,
          companionCardPath,
          "--dir",
          bookDir,
          "--protagonist",
          "陆沉",
          "--route",
          "1",
          "--dedup",
          "--json",
        ],
        { cwd: tmp, env },
      )
      expect({ exitCode: cardRes.exitCode, stderr: cardRes.stderr }).toEqual({ exitCode: 0, stderr: "" })
      const cardPayload = JSON.parse(cardRes.stdout)
      expect(cardPayload.ok).toBe(true)
      expect(cardPayload.cards).toHaveLength(2)
      expect(cardPayload.cards[0].cardKind).toBe("world_ensemble_host")
      expect(cardPayload.cards[0].greetings.length).toBe(3)
      expect(cardPayload.cards[0].switchGroups.length).toBeGreaterThanOrEqual(1)
      expect(cardPayload.deduplicated).toBe(true)
      expect(cardPayload.dedupStats.commonEntriesCount).toBe(1)
      expect(cardPayload.dedupStats.duplicatesRemoved).toBe(1)
      expect(cardPayload.selectedRouteIndex).toBe(1)
      expect(cardPayload.initVarApplied).toBe(true)
      expect(cardPayload.outlineSeedPath).toBeTruthy()
      expect(await Bun.file(path.join(bookDir, "设定", "世界观", "公共世界书.lorebook.json")).exists()).toBe(true)
      expect(await Bun.file(cardPayload.outlineSeedPath).exists()).toBe(true)

      // 3. opentrope import-preset with (provider_id, model_glob) binding
      const presetRes = await runCli(
        [
          "import-preset",
          presetPath,
          "--provider",
          "newapi",
          "--model-glob",
          "*glm-5*",
          "--dir",
          bookDir,
          "--json",
        ],
        { cwd: tmp, env },
      )
      expect({ exitCode: presetRes.exitCode, stderr: presetRes.stderr }).toEqual({ exitCode: 0, stderr: "" })
      const presetPayload = JSON.parse(presetRes.stdout)
      expect(presetPayload.ok).toBe(true)
      expect(presetPayload.presetName).toBe("苍梧写手默认预设")
      expect(presetPayload.promptCount).toBe(5)
      expect(presetPayload.binding).toMatchObject({
        provider_id: "newapi",
        model_glob: "*glm-5*",
        enabled: true,
      })
      expect(await Bun.file(presetPayload.savedPath).exists()).toBe(true)
      const cfg = await Bun.file(path.join(bookDir, "opentrope.json")).json()
      expect(cfg.opentrope.preset_bindings).toContainEqual(
        expect.objectContaining({ provider_id: "newapi", model_glob: "*glm-5*" }),
      )

      // 4a. opentrope export-card by workspace directory -> JSON with embedded lorebook
      const outJson = path.join(tmp, "exported-host.card.json")
      const expJsonRes = await runCli(
        ["export-card", bookDir, "--out", outJson, "--format", "json", "--include-lorebook", "--json"],
        { cwd: tmp, env },
      )
      expect({ exitCode: expJsonRes.exitCode, stderr: expJsonRes.stderr }).toEqual({ exitCode: 0, stderr: "" })
      const expJsonPayload = JSON.parse(expJsonRes.stdout)
      expect(expJsonPayload.ok).toBe(true)
      expect(expJsonPayload.format).toBe("json")
      expect(expJsonPayload.outPath).toBe(outJson)
      expect(expJsonPayload.includedLorebookEntries).toBeGreaterThanOrEqual(4)
      const exportedCardObj = await Bun.file(outJson).json()
      expect(exportedCardObj.spec).toBe("chara_card_v3")
      expect(exportedCardObj.data.character_book.entries.length).toBe(expJsonPayload.includedLorebookEntries)

      // 4b. opentrope export-card by character name -> PNG + round-trip re-import
      const outPng = path.join(tmp, "exported-shen.card.png")
      const expPngRes = await runCli(
        [
          "export-card",
          "沈清秋",
          "--dir",
          bookDir,
          "--out",
          outPng,
          "--format",
          "png",
          "--include-lorebook",
          "--json",
        ],
        { cwd: tmp, env },
      )
      expect({ exitCode: expPngRes.exitCode, stderr: expPngRes.stderr }).toEqual({ exitCode: 0, stderr: "" })
      const expPngPayload = JSON.parse(expPngRes.stdout)
      expect(expPngPayload.ok).toBe(true)
      expect(expPngPayload.characterName).toBe("沈清秋")
      expect(expPngPayload.format).toBe("png")
      const pngBytes = new Uint8Array(await Bun.file(outPng).arrayBuffer())
      // Standard PNG magic header
      expect(Array.from(pngBytes.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10])

      // Round-trip re-import the exported CCv3 PNG card!
      const rtRes = await runCli(["import-card", outPng, "--dir", roundTripDir, "--json"], { cwd: tmp, env })
      expect({ exitCode: rtRes.exitCode, stderr: rtRes.stderr }).toEqual({ exitCode: 0, stderr: "" })
      const rtPayload = JSON.parse(rtRes.stdout)
      expect(rtPayload.cards[0].name).toBe("沈清秋")
      expect(rtPayload.cards[0].lorebookEntryCount).toBe(expPngPayload.includedLorebookEntries)

      // 4c. opentrope export-card with --no-include-lorebook
      const outNoLore = path.join(tmp, "exported-shen-nolore.card.json")
      const expNoLoreRes = await runCli(
        [
          "export-card",
          "沈清秋",
          "--dir",
          bookDir,
          "--out",
          outNoLore,
          "--no-include-lorebook",
          "--json",
        ],
        { cwd: tmp, env },
      )
      expect({ exitCode: expNoLoreRes.exitCode, stderr: expNoLoreRes.stderr }).toEqual({ exitCode: 0, stderr: "" })
      const expNoLorePayload = JSON.parse(expNoLoreRes.stdout)
      expect(expNoLorePayload.includedLorebookEntries).toBeLessThan(expPngPayload.includedLorebookEntries)

      // 5a. opentrope import-chat (.jsonl, clean_split mode with accompanying card)
      const chatRes = await runCli(
        [
          "import-chat",
          chatJsonlPath,
          "--card",
          companionCardPath,
          "--mode",
          "clean_split",
          "--dir",
          chatDir,
          "--json",
        ],
        { cwd: tmp, env },
      )
      expect({ exitCode: chatRes.exitCode, stderr: chatRes.stderr }).toEqual({ exitCode: 0, stderr: "" })
      const chatPayload = JSON.parse(chatRes.stdout)
      expect(chatPayload.ok).toBe(true)
      expect(chatPayload.sourceFormat).toBe("jsonl")
      expect(chatPayload.proseMode).toBe("clean_split")
      expect(chatPayload.cardWasReverseGenerated).toBe(false)
      expect(chatPayload.characterName).toBe("沈清秋")
      expect(chatPayload.restoredFloorCount).toBe(3)
      expect(chatPayload.chapters.length).toBeGreaterThanOrEqual(1)
      expect(await Bun.file(path.join(chatDir, "追踪", "state.db")).exists()).toBe(true)

      // 5b. opentrope import-chat (.txt, literary_recast mode, human output)
      const txtChatDir = path.join(tmp, "book-chat-txt")
      const chatTxtRes = await runCli(
        ["import-chat", chatTxtPath, "--mode", "literary_recast", "--dir", txtChatDir],
        { cwd: tmp, env },
      )
      expect({ exitCode: chatTxtRes.exitCode, stderr: chatTxtRes.stderr }).toEqual({ exitCode: 0, stderr: "" })
      expect(chatTxtRes.stdout).toContain("Imported SillyTavern TXT chat")
      expect(chatTxtRes.stdout).toContain("Prose mode:     literary_recast")
      expect(chatTxtRes.stdout).toContain("3 floors in 追踪/")
    } finally {
      await fs.rm(tmp, { recursive: true, force: true })
    }
  }, 30_000)

  test("returns clear non-zero errors on missing files or conflicting flags", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "opentrope-cli-errors-"))
    const env = makeTestEnv(path.join(tmp, "home"))
    try {
      const missingCard = await runCli(["import-card", path.join(tmp, "does-not-exist.png")], { cwd: tmp, env })
      expect(missingCard.exitCode).toBe(1)
      expect(missingCard.stderr).toContain("Character card file not found")

      const conflict = await runCli(["init", "Demo", "--server", "http://127.0.0.1:49999", "--standalone"], {
        cwd: tmp,
        env,
      })
      expect(conflict.exitCode).toBe(1)
      expect(conflict.stderr).toContain("--server and --standalone cannot be combined")
    } finally {
      await fs.rm(tmp, { recursive: true, force: true })
    }
  })
})

describe("OpenTrope CLI HTTP --server & running service routing", () => {
  test(
    "routes all 5 commands through /api/experimental/opentrope/* when --server is provided",
    async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "opentrope-cli-http-"))
    const homeDir = path.join(tmp, "home")
    const bookDir = path.join(tmp, "book")
    const chatDir = path.join(tmp, "chat-book")
    const cardFile = path.join(tmp, "card.json")
    const presetFile = path.join(tmp, "preset.json")
    const chatFile = path.join(tmp, "chat.jsonl")
    const outFile = path.join(tmp, "out.card.json")
    const received: Array<{ path: string; auth: string | null }> = []
    const secret = "test-cli-secret-token"

    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url)
        received.push({ path: url.pathname, auth: req.headers.get("authorization") })
        const expectedAuth = `Basic ${Buffer.from(`opencode:${secret}`).toString("base64")}`
        if (req.headers.get("authorization") !== expectedAuth) {
          return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 })
        }
        const body = (await req.json()) as Record<string, unknown>
        try {
          if (url.pathname === OPENTROPE_ENDPOINTS.init) {
            return Response.json(await initStoryWorkspace(body as unknown as InitWorkspaceRequest))
          }
          if (url.pathname === OPENTROPE_ENDPOINTS.importCard) {
            return Response.json(await importStoryCards(body as unknown as ImportCardRequest))
          }
          if (url.pathname === OPENTROPE_ENDPOINTS.importPreset) {
            return Response.json(await importStoryPreset(body as unknown as ImportPresetRequest))
          }
          if (url.pathname === OPENTROPE_ENDPOINTS.importChat) {
            return Response.json(await importStoryChat(body as unknown as ImportChatRequest))
          }
          if (url.pathname === OPENTROPE_ENDPOINTS.exportCard) {
            return Response.json(await exportStoryCard(body as unknown as ExportCardRequest))
          }
          return Response.json({ ok: false, error: `Unknown path: ${url.pathname}` }, { status: 404 })
        } catch (err) {
          return Response.json(
            { ok: false, error: err instanceof Error ? err.message : String(err) },
            { status: 400 },
          )
        }
      },
    })

    try {
      await fs.writeFile(cardFile, JSON.stringify(makeSyntheticCompanionCard(), null, 2))
      await fs.writeFile(presetFile, JSON.stringify(makeSyntheticPreset(), null, 2))
      await fs.writeFile(chatFile, makeSyntheticJsonlChat())

      const env = makeTestEnv(homeDir, { OPENTROPE_PASSWORD: secret })
      const serverUrl = server.url.toString().replace(/\/$/, "")

      const r1 = await runCli(["init", "云端书目", "--dir", bookDir, "--server", serverUrl, "--json"], {
        cwd: tmp,
        env,
      })
      expect({ exitCode: r1.exitCode, stderr: r1.stderr }).toEqual({ exitCode: 0, stderr: "" })

      const r2 = await runCli(["import-card", cardFile, "--dir", bookDir, "--server", serverUrl, "--json"], {
        cwd: tmp,
        env,
      })
      expect({ exitCode: r2.exitCode, stderr: r2.stderr }).toEqual({ exitCode: 0, stderr: "" })

      const r3 = await runCli(
        ["import-preset", presetFile, "--provider", "newapi", "--model-glob", "*", "--dir", bookDir, "--server", serverUrl, "--json"],
        { cwd: tmp, env },
      )
      expect({ exitCode: r3.exitCode, stderr: r3.stderr }).toEqual({ exitCode: 0, stderr: "" })

      const r4 = await runCli(
        ["import-chat", chatFile, "--mode", "clean_split", "--dir", chatDir, "--server", serverUrl, "--json"],
        { cwd: tmp, env },
      )
      expect({ exitCode: r4.exitCode, stderr: r4.stderr }).toEqual({ exitCode: 0, stderr: "" })

      const r5 = await runCli(
        ["export-card", bookDir, "--out", outFile, "--format", "json", "--server", serverUrl, "--json"],
        { cwd: tmp, env },
      )
      expect({ exitCode: r5.exitCode, stderr: r5.stderr }).toEqual({ exitCode: 0, stderr: "" })

      expect(received.map((entry) => entry.path)).toEqual([
        OPENTROPE_ENDPOINTS.init,
        OPENTROPE_ENDPOINTS.importCard,
        OPENTROPE_ENDPOINTS.importPreset,
        OPENTROPE_ENDPOINTS.importChat,
        OPENTROPE_ENDPOINTS.exportCard,
      ])
      expect(await Bun.file(outFile).exists()).toBe(true)

      // Error propagation over HTTP (wrong password -> 401)
      const unauthorized = await runCli(
        ["init", "ShouldFail", "--dir", path.join(tmp, "unauth"), "--server", serverUrl],
        { cwd: tmp, env: makeTestEnv(homeDir, { OPENTROPE_PASSWORD: "wrong-password" }) },
      )
      expect(unauthorized.exitCode).toBe(1)
      expect(unauthorized.stderr).toContain("401")
    } finally {
      await server.stop(true)
      await fs.rm(tmp, { recursive: true, force: true })
    }
  }, 30_000)

  test("auto-discovers a running managed service and falls back to standalone when none or --standalone", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "opentrope-cli-discover-"))
    const server = Bun.serve({
      port: 0,
      fetch() {
        return Response.json({ version: OPENCODE_VERSION, pid: process.pid, urls: [] })
      },
    })
    const layer = Global.layerWith({
      config: path.join(tmp, "config"),
      state: path.join(tmp, "state"),
    })
    const runEffect = <A, E>(eff: Effect.Effect<A, E, Global.Service | FileSystem.FileSystem | Scope.Scope>) =>
      Effect.runPromise(eff.pipe(Effect.provide(layer), Effect.provide(NodeFileSystem.layer), Effect.scoped))

    try {
      // No registration file -> standalone offline target
      const offline = await runEffect(resolveOpenTropeTarget())
      expect(offline.mode).toBe("standalone")

      // Write live service registration -> auto-discovers HTTP target
      const regFile = path.join(tmp, "state", ServiceConfig.filename())
      await fs.mkdir(path.dirname(regFile), { recursive: true })
      await fs.writeFile(
        regFile,
        JSON.stringify({
          id: "opentrope-discover-test",
          version: OPENCODE_VERSION,
          url: server.url.toString(),
          pid: process.pid,
        }),
      )

      const discovered = await runEffect(resolveOpenTropeTarget())
      expect(discovered.mode).toBe("http")
      expect(discovered.baseUrl).toBe(server.url.toString())
      expect(discovered.isRemote).toBe(false)

      // Explicit --standalone bypasses running service
      const forcedOffline = await runEffect(resolveOpenTropeTarget({ standalone: true }))
      expect(forcedOffline.mode).toBe("standalone")
    } finally {
      await server.stop(true)
      await fs.rm(tmp, { recursive: true, force: true })
    }
  })

  test("resolves export-card targets for workspace dir, direct card path, and character name", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "opentrope-export-target-"))
    try {
      const charDir = path.join(tmp, "设定", "角色")
      await fs.mkdir(charDir, { recursive: true })
      const cardPath = path.join(charDir, "林月.card.json")
      await fs.writeFile(cardPath, "{}")

      expect(inferWorkspaceRootFromCardPath(cardPath, "/fallback")).toBe(tmp)
      expect(resolveExportTarget(tmp, Option.none(), "/elsewhere")).toEqual({
        dir: tmp,
        character: undefined,
      })
      expect(resolveExportTarget(cardPath, Option.none(), "/elsewhere")).toEqual({
        dir: tmp,
        character: cardPath,
      })
      expect(resolveExportTarget("林月", Option.some(tmp), "/elsewhere")).toEqual({
        dir: tmp,
        character: "林月",
      })
    } finally {
      await fs.rm(tmp, { recursive: true, force: true })
    }
  })

  test("forwards Bun preload/condition flags in selfCommand() so standalone child servers boot from external dirs", async () => {
    expect(
      bunFlags([
        "--preload",
        "/abs/preload.js",
        "--preload=/abs/extra.js",
        "-r",
        "/abs/req.js",
        "--conditions",
        "browser",
        "--conditions=solid",
        "--config=/abs/bunfig.toml",
        "--smol",
      ]),
    ).toEqual([
      "--preload",
      "/abs/preload.js",
      "--preload=/abs/extra.js",
      "-r",
      "/abs/req.js",
      "--conditions",
      "browser",
      "--conditions=solid",
      "--config=/abs/bunfig.toml",
    ])

    expect(
      selfCommand({
        execPath: "/usr/local/bin/bun",
        execArgv: ["--preload", "/abs/preload.js", "--smol"],
        entry: "/repo/packages/cli/src/index.ts",
      }),
    ).toEqual(["/usr/local/bin/bun", "--preload", "/abs/preload.js", "/repo/packages/cli/src/index.ts"])

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "opentrope-ext-standalone-"))
    const homeDir = path.join(tmp, "home")
    const workDir = path.join(tmp, "external-book")
    try {
      await fs.mkdir(workDir, { recursive: true })
      const res = await runCli(["debug", "config", "--standalone"], {
        cwd: workDir,
        env: makeTestEnv(homeDir),
        useBin: true,
      })
      expect({ exitCode: res.exitCode, stderr: res.stderr }).toEqual({ exitCode: 0, stderr: "" })
    } finally {
      await fs.rm(tmp, { recursive: true, force: true })
    }
  }, 30_000)
})
