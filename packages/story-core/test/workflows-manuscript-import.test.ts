/**
 * Unit tests for `opentrope import-manuscript`:
 * - Chapter splitting: Arabic `第N章`, Chinese numerals (`一`..`一百二十三`, `两`, `零`),
 *   Markdown `#`/`##` headings (ignoring fenced code blocks), custom `--split-regex`,
 *   single-chapter fallback, UTF-8 BOM & CRLF normalization.
 * - Directory input natural filename sorting (`ch2.txt` < `ch10.txt`, `第2章.md` < `第10章.md`).
 * - Long-mode workspace auto-init, `正文/第XXX章_标题.md` output, per-chapter SQLite snapshots.
 * - `--deterministic` skipping LLM & graceful fallback when LLM returns malformed JSON.
 * - `@story-import` skill overlay guidance for `opentrope import-manuscript`.
 */

import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { MAIN_BRANCH_ID, StoryStateStore } from "@opentrope/story-state"
import {
  TemplateLoader,
  compareNaturalFilenames,
  createZipArchive,
  decodeManuscriptBytes,
  importManuscript,
  parseDocxManuscript,
  parseEpubManuscript,
  splitManuscriptText,
} from "../src/index.ts"

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe("Manuscript splitting & natural filename sorting", () => {
  test("splits Arabic and Chinese numerals (including 十, 十一, 二十三, 一百零五, 两百, 一百二十三) with BOM and CRLF", () => {
    const raw =
      "\uFEFF# 苍梧剑途\r\n\r\n" +
      "第一章 初入山门\r\n清晨雾气笼罩山道。\r\n\r\n" +
      "第2章：剑阁试锋\r\n木剑相击之声回荡广场。\r\n\r\n" +
      "第十章、灵脉异动\r\n地底传来隐约龙吟。\r\n\r\n" +
      "第十一章 暗夜追踪\r\n雨滴落在青瓦上。\r\n\r\n" +
      "第二十三章 残图现世\r\n半卷古图指向北闸。\r\n\r\n" +
      "第一百零五章 霜夜渡河\r\n寒风卷起苇叶。\r\n\r\n" +
      "第一百二十三章 孤城对峙\r\n城楼火把连成一线。\r\n\r\n" +
      "第两百章 终局伏笔\r\n钟声九响，风云再起。\r\n"

    const res = splitManuscriptText(raw)
    expect(res.matchedRule).toBe("chinese_chapter")
    expect(res.inferredTitle).toBe("苍梧剑途")
    expect(res.chapters.map((c) => [c.chapterNumber, c.chapterTitle])).toEqual([
      [1, "初入山门"],
      [2, "剑阁试锋"],
      [10, "灵脉异动"],
      [11, "暗夜追踪"],
      [23, "残图现世"],
      [105, "霜夜渡河"],
      [123, "孤城对峙"],
      [200, "终局伏笔"],
    ])
    expect(res.chapters[0].body).toBe("清晨雾气笼罩山道。")
    expect(res.chapters[7].body).toBe("钟声九响，风云再起。")
  })

  test("splits Markdown # / ## headings while ignoring headings inside fenced code blocks", () => {
    const md = [
      "# 雾都档案",
      "",
      "## 序幕：失踪的钟表匠",
      "雾气弥漫在码头尽头。",
      "```markdown",
      "# 代码块里的伪标题不应触发分章",
      "## 同样不应触发",
      "```",
      "钟声再次敲响。",
      "",
      "## 暗账线索",
      "账本夹层里掉出一枚铜钥。",
    ].join("\n")

    const res = splitManuscriptText(md)
    expect(res.matchedRule).toBe("markdown_heading")
    expect(res.inferredTitle).toBe("雾都档案")
    expect(res.chapters).toHaveLength(2)
    expect(res.chapters[0].chapterNumber).toBe(1)
    expect(res.chapters[0].chapterTitle).toBe("序幕：失踪的钟表匠")
    expect(res.chapters[0].body).toContain("# 代码块里的伪标题不应触发分章")
    expect(res.chapters[1].chapterNumber).toBe(2)
    expect(res.chapters[1].chapterTitle).toBe("暗账线索")
  })

  test("supports custom --split-regex and rejects invalid regex clearly", () => {
    const raw = [
      "=== Episode 1: Rain ===",
      "First scene under neon rain.",
      "=== Episode 2: Vault ===",
      "Second scene inside the vault.",
    ].join("\n")

    const res = splitManuscriptText(raw, { splitRegex: "^===\\s*Episode\\s+(\\d+):\\s*(.+?)\\s*===$" })
    expect(res.matchedRule).toBe("custom_regex")
    expect(res.chapters.map((c) => [c.chapterNumber, c.chapterTitle])).toEqual([
      [1, "Rain"],
      [2, "Vault"],
    ])
    expect(res.chapters[0].body).toBe("First scene under neon rain.")
    expect(res.chapters[1].body).toBe("Second scene inside the vault.")

    expect(() => splitManuscriptText(raw, { splitRegex: "[unclosed(" })).toThrow(/Invalid --split-regex/i)
  })

  test("falls back cleanly to a single chapter when no headings match", () => {
    const res = splitManuscriptText("一段没有任何章节标题的纯文本小说草稿。", { fallbackTitle: "未分章草稿" })
    expect(res.matchedRule).toBe("single_fallback")
    expect(res.chapters).toHaveLength(1)
    expect(res.chapters[0].chapterNumber).toBe(1)
    expect(res.chapters[0].chapterTitle).toBe("未分章草稿")
    expect(res.chapters[0].body).toBe("一段没有任何章节标题的纯文本小说草稿。")
  })

  test("sorts directory filenames in natural order for both ASCII and Chinese numerals", () => {
    expect(["ch10.txt", "ch2.txt", "ch1.txt"].sort(compareNaturalFilenames)).toEqual(["ch1.txt", "ch2.txt", "ch10.txt"])
    expect(["第10章.md", "第2章.md", "第1章.md"].sort(compareNaturalFilenames)).toEqual([
      "第1章.md",
      "第2章.md",
      "第10章.md",
    ])
    expect(["第十章.txt", "第二章.txt", "第一章.txt"].sort(compareNaturalFilenames)).toEqual([
      "第一章.txt",
      "第二章.txt",
      "第十章.txt",
    ])
  })
})

describe("importManuscript workspace auto-init, directory import, snapshots, and deterministic mode", () => {
  test("imports directory of chapter files in natural order, auto-initializes long workspace, and commits chapter snapshots", async () => {
    const srcDir = makeTempDir("ms-dir-src-")
    const workspaceDir = makeTempDir("ms-dir-ws-")

    // Unsorted filenames including hidden/non-text files that must be ignored
    fs.writeFileSync(path.join(srcDir, "ch10.txt"), "第十段正文：终局对决。")
    fs.writeFileSync(path.join(srcDir, "ch2.txt"), "第二段正文：雨夜交锋。")
    fs.writeFileSync(path.join(srcDir, "ch1.txt"), "第一段正文：初到云州。")
    fs.writeFileSync(path.join(srcDir, ".hidden.txt"), "应被忽略")
    fs.writeFileSync(path.join(srcDir, "notes.json"), '{"ignore":true}')

    let llmCalled = false
    const result = await importManuscript({
      sourcePath: srcDir,
      targetDir: workspaceDir,
      title: "云州卷",
      protagonistName: "陆知秋",
      deterministic: true,
      chapterExtractor: async () => {
        llmCalled = true
        return "{}"
      },
      resolvedModel: "mock/logistics",
    })

    expect(llmCalled).toBe(false)
    expect(result.usedLlm).toBe(false)
    expect(result.resolvedModel).toBeUndefined()
    expect(result.reverseEngineered).toBe(false)
    expect(result.initializedWorkspace).toBe(true)
    expect(result.sourceKind).toBe("directory")
    expect(result.chapters).toHaveLength(3)

    // Natural order: ch1 -> ch2 -> ch10
    expect(result.chapters.map((c) => c.chapterTitle)).toEqual(["ch1", "ch2", "ch10"])
    expect(result.chapters.map((c) => c.relativePath)).toEqual([
      "正文/第001章_ch1.md",
      "正文/第002章_ch2.md",
      "正文/第003章_ch10.md",
    ])
    expect(fs.readFileSync(result.chapters[0].filePath, "utf-8")).toContain("第一段正文")
    expect(fs.readFileSync(result.chapters[1].filePath, "utf-8")).toContain("第二段正文")
    expect(fs.readFileSync(result.chapters[2].filePath, "utf-8")).toContain("第十段正文")

    // Long workspace scaffold + per-chapter SQLite snapshots
    expect(fs.existsSync(path.join(workspaceDir, "opentrope.json"))).toBe(true)
    expect(fs.existsSync(path.join(workspaceDir, "追踪", "state.db"))).toBe(true)
    expect(fs.existsSync(path.join(workspaceDir, "追踪", "variables.current.json"))).toBe(true)

    const store = new StoryStateStore({ projectRoot: workspaceDir, autoSyncFiles: false })
    const chapterSnaps = store
      .getBranchTimeline(MAIN_BRANCH_ID)
      .filter((node) => node.kind === "chapter")
    expect(chapterSnaps).toHaveLength(3)
    expect(chapterSnaps.map((s) => s.chapterNumber)).toEqual([1, 2, 3])
    store.close()
  })

  test("preserves imported chapters and records warning when chapter-extractor returns malformed JSON", async () => {
    const srcFile = path.join(makeTempDir("ms-badllm-src-"), "draft.txt")
    const workspaceDir = makeTempDir("ms-badllm-ws-")
    fs.writeFileSync(srcFile, "第一章 初雪\n雪落青石阶。\n\n第二章 破晓\n晨钟唤醒长街。\n")

    const result = await importManuscript({
      sourcePath: srcFile,
      targetDir: workspaceDir,
      resolvedModel: "mock/logistics-bad",
      chapterExtractor: async () => "not valid json at all",
    })

    expect(result.usedLlm).toBe(true)
    expect(result.resolvedModel).toBe("mock/logistics-bad")
    expect(result.reverseEngineered).toBe(false)
    expect(result.chapters).toHaveLength(2)
    expect(result.warnings.length).toBeGreaterThanOrEqual(1)
    expect(fs.existsSync(result.chapters[0].filePath)).toBe(true)
    expect(fs.existsSync(result.chapters[1].filePath)).toBe(true)
  })

  test("@story-import skill overlay documents opentrope import-manuscript", () => {
    const loader = new TemplateLoader()
    const skill = loader.loadSkillTemplate("story-import")
    expect(skill.overlayApplied).toBe(true)
    expect(skill.content).toContain("opentrope import-manuscript")
    expect(skill.content).toContain("chapter-extractor")
    expect(skill.content).toContain("--deterministic")
  })
})

const encoder = new TextEncoder()

// Authentic GB18030/GBK bytes for:
// "第一章 踏雪寻梅\r\n寒风凛冽，梅香暗动。\r\n\r\n第二章 孤灯听雨\r\n细雨敲打青瓦。\r\n"
const GBK_SAMPLE_BYTES = new Uint8Array([
  0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xcc, 0xa4, 0xd1, 0xa9, 0xd1, 0xb0, 0xc3, 0xb7, 0x0d, 0x0a,
  0xba, 0xae, 0xb7, 0xe7, 0xc1, 0xdd, 0xd9, 0xfd, 0xa3, 0xac, 0xc3, 0xb7, 0xcf, 0xe3, 0xb0, 0xb5, 0xb6, 0xaf, 0xa1, 0xa3, 0x0d, 0x0a, 0x0d, 0x0a,
  0xb5, 0xda, 0xb6, 0xfe, 0xd5, 0xc2, 0x20, 0xb9, 0xc2, 0xb5, 0xc6, 0xcc, 0xfd, 0xd3, 0xea, 0x0d, 0x0a,
  0xcf, 0xb8, 0xd3, 0xea, 0xc7, 0xc3, 0xb4, 0xf2, 0xc7, 0xe0, 0xcd, 0xdf, 0xa1, 0xa3, 0x0d, 0x0a,
])

function buildSyntheticEpubBytes(options?: { readonly multiChapterSingleFile?: boolean }): Uint8Array {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`

  if (options?.multiChapterSingleFile) {
    const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>合卷奇谈</dc:title>
  </metadata>
  <manifest>
    <item id="all" href="Text/all.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="all"/>
  </spine>
</package>`

    const allXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <body>
    <h2>第一章 雪夜入关</h2>
    <p>北风呼啸，关门紧闭。</p>
    <h2>第二章 孤城灯火</h2>
    <p>城头灯火映照长夜。</p>
  </body>
</html>`

    return createZipArchive([
      { name: "mimetype", data: encoder.encode("application/epub+zip") },
      { name: "META-INF/container.xml", data: encoder.encode(containerXml) },
      { name: "OEBPS/content.opf", data: encoder.encode(opf) },
      { name: "OEBPS/Text/all.xhtml", data: encoder.encode(allXhtml) },
    ])
  }

  // Spine order intentionally reverses alphabetical filenames (z_ch1 before a_ch2)
  // and includes cover/nav pages that must be skipped cleanly.
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>霜雪剑谱</dc:title>
  </metadata>
  <manifest>
    <item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="Text/z_ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="Text/a_ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="cover"/>
    <itemref idref="nav"/>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`

  const coverXhtml = `<html><body><div class="cover"><img src="cover.jpg" alt="Cover"/></div></body></html>`
  const navXhtml = `<html><body><nav><h1>目录</h1><ol><li><a href="Text/z_ch1.xhtml">第一章</a></li></ol></nav></body></html>`
  const ch1Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第一章 踏雪寻梅</title><style>p { color: #111; }</style></head>
  <body>
    <script>console.log("ignore me")</script>
    <h1>第一章 踏雪寻梅</h1>
    <p>寒风凛冽，梅香暗动。</p>
    <p>剑影&amp;霜花交错&#xFF0C;&ldquo;来者何人？&rdquo;</p>
  </body>
</html>`
  const ch2Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第二章 剑鸣青霄</title></head>
  <body>
    <h1>第二章 剑鸣青霄</h1>
    <p>长剑出鞘，清越如龙吟。<br/>残雪随风散尽。</p>
  </body>
</html>`

  return createZipArchive([
    { name: "mimetype", data: encoder.encode("application/epub+zip") },
    { name: "META-INF/container.xml", data: encoder.encode(containerXml) },
    { name: "OEBPS/content.opf", data: encoder.encode(opf) },
    { name: "OEBPS/cover.xhtml", data: encoder.encode(coverXhtml) },
    { name: "OEBPS/nav.xhtml", data: encoder.encode(navXhtml) },
    { name: "OEBPS/Text/z_ch1.xhtml", data: encoder.encode(ch1Xhtml) },
    { name: "OEBPS/Text/a_ch2.xhtml", data: encoder.encode(ch2Xhtml) },
  ])
}

function buildSyntheticDocxBytes(): Uint8Array {
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="Title"/></w:pPr>
      <w:r><w:t>青冥玉简</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
      <w:r><w:t>第一章 问剑青冥</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>少年负剑登梯，云海翻涌&amp;松涛阵阵。</w:t></w:r>
      <w:del><w:r><w:t>已删除的旧稿句子</w:t></w:r></w:del>
      <mc:Fallback><w:r><w:t>重复回退文本应被忽略</w:t></w:r></mc:Fallback>
    </w:p>
    <w:p/>
    <w:p>
      <w:pPr><w:outlineLvl w:val="0"/></w:pPr>
      <w:r><w:t>第二章 玉简微光</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>袖中玉简微微发热</w:t><w:br/><w:t>指向山巅石碑。</w:t></w:r>
    </w:p>
  </w:body>
</w:document>`

  return createZipArchive([
    { name: "[Content_Types].xml", data: encoder.encode("<Types/>") },
    { name: "word/document.xml", data: encoder.encode(documentXml) },
  ])
}

/**
 * Rewrites the first local file header in a ZIP buffer to use PKWARE bit-3
 * Data Descriptor mode (local header sizes zeroed, real sizes kept in Central Directory)
 * to verify standard streaming EPUB/DOCX archive compatibility.
 */
function convertFirstEntryToBit3DataDescriptor(zipBytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(zipBytes)
  const view = new DataView(copy.buffer, copy.byteOffset, copy.byteLength)
  const flags = view.getUint16(6, true)
  view.setUint16(6, flags | 0x0008, true)
  view.setUint32(14, 0, true) // local CRC = 0
  view.setUint32(18, 0, true) // local compressedSize = 0
  view.setUint32(22, 0, true) // local uncompressedSize = 0
  return copy
}

describe("Encoding auto-detection (GB18030/GBK, UTF-8/UTF-16 BOM) & .epub/.docx parsers", () => {
  test("auto-detects GB18030/GBK Chinese novel bytes cleanly without mojibake", async () => {
    const decoded = decodeManuscriptBytes(GBK_SAMPLE_BYTES, "auto")
    expect(decoded.encoding).toBe("gb18030")
    expect(decoded.text).toContain("第一章 踏雪寻梅")
    expect(decoded.text).toContain("寒风凛冽，梅香暗动。")
    expect(decoded.text).toContain("第二章 孤灯听雨")
    expect(decoded.text).not.toContain("\uFFFD")

    // UTF-16 LE & BE BOM detection
    const utf16Le = new Uint8Array([0xff, 0xfe, 0x2d, 0x4e, 0x87, 0x65]) // "中文"
    expect(decodeManuscriptBytes(utf16Le, "auto")).toEqual({ text: "中文", encoding: "utf-16le" })
    const utf16Be = new Uint8Array([0xfe, 0xff, 0x4e, 0x2d, 0x65, 0x87]) // "中文"
    expect(decodeManuscriptBytes(utf16Be, "auto")).toEqual({ text: "中文", encoding: "utf-16be" })

    // End-to-end file import with GBK bytes
    const srcFile = path.join(makeTempDir("ms-gbk-src-"), "legacy-gbk.txt")
    const wsDir = makeTempDir("ms-gbk-ws-")
    fs.writeFileSync(srcFile, GBK_SAMPLE_BYTES)

    const result = await importManuscript({
      sourcePath: srcFile,
      targetDir: wsDir,
      deterministic: true,
    })

    expect(result.detectedFormat).toBe("txt")
    expect(result.detectedEncoding).toBe("gb18030")
    expect(result.chapters).toHaveLength(2)
    expect(result.chapters.map((c) => c.relativePath)).toEqual([
      "正文/第001章_踏雪寻梅.md",
      "正文/第002章_孤灯听雨.md",
    ])
    expect(fs.readFileSync(result.chapters[0].filePath, "utf-8")).toContain("寒风凛冽，梅香暗动。")
    expect(fs.readFileSync(result.chapters[1].filePath, "utf-8")).toContain("细雨敲打青瓦。")
  })

  test("imports synthetic .epub archive in spine order, skips cover/nav, decodes entities, and commits snapshots", async () => {
    const epubBytes = buildSyntheticEpubBytes()
    const parsed = parseEpubManuscript(epubBytes)
    expect(parsed.title).toBe("霜雪剑谱")
    expect(parsed.sections).toHaveLength(2)

    const srcFile = path.join(makeTempDir("ms-epub-src-"), "frost-sword.epub")
    const wsDir = makeTempDir("ms-epub-ws-")
    fs.writeFileSync(srcFile, epubBytes)

    const result = await importManuscript({
      sourcePath: srcFile,
      targetDir: wsDir,
      deterministic: true,
    })

    expect(result.detectedFormat).toBe("epub")
    expect(result.detectedEncoding).toBe("utf-8")
    expect(result.title).toBe("霜雪剑谱")
    expect(result.chapters).toHaveLength(2)
    expect(result.chapters.map((c) => c.relativePath)).toEqual([
      "正文/第001章_踏雪寻梅.md",
      "正文/第002章_剑鸣青霄.md",
    ])

    const ch1Text = fs.readFileSync(result.chapters[0].filePath, "utf-8")
    expect(ch1Text).toContain("剑影&霜花交错，“来者何人？”")
    expect(ch1Text).not.toContain("console.log")

    const ch2Text = fs.readFileSync(result.chapters[1].filePath, "utf-8")
    expect(ch2Text).toContain("长剑出鞘，清越如龙吟。\n残雪随风散尽。")

    const store = new StoryStateStore({ projectRoot: wsDir, autoSyncFiles: false })
    expect(store.getBranchTimeline(MAIN_BRANCH_ID).filter((n) => n.kind === "chapter")).toHaveLength(2)
    store.close()

    // Multi-chapter single-XHTML EPUB via manuscriptBase64 HTTP payload
    const multiWs = makeTempDir("ms-epub-multi-ws-")
    const multiResult = await importManuscript({
      manuscriptBase64: Buffer.from(buildSyntheticEpubBytes({ multiChapterSingleFile: true })).toString("base64"),
      manuscriptFilename: "combined.epub",
      targetDir: multiWs,
      deterministic: true,
    })
    expect(multiResult.detectedFormat).toBe("epub")
    expect(multiResult.title).toBe("合卷奇谈")
    expect(multiResult.chapters.map((c) => c.chapterTitle)).toEqual(["雪夜入关", "孤城灯火"])
  })

  test("imports synthetic .docx archive (including bit-3 Data Descriptor ZIP) with Heading1/outlineLvl and commits snapshots", async () => {
    const docxBytes = convertFirstEntryToBit3DataDescriptor(buildSyntheticDocxBytes())
    const parsed = parseDocxManuscript(docxBytes)
    expect(parsed.title).toBe("青冥玉简")
    expect(parsed.markdown).not.toContain("已删除的旧稿句子")
    expect(parsed.markdown).not.toContain("重复回退文本应被忽略")

    const srcFile = path.join(makeTempDir("ms-docx-src-"), "jade-slip.docx")
    const wsDir = makeTempDir("ms-docx-ws-")
    fs.writeFileSync(srcFile, docxBytes)

    const result = await importManuscript({
      sourcePath: srcFile,
      targetDir: wsDir,
      deterministic: true,
    })

    expect(result.detectedFormat).toBe("docx")
    expect(result.title).toBe("青冥玉简")
    expect(result.chapters).toHaveLength(2)
    expect(result.chapters.map((c) => c.relativePath)).toEqual([
      "正文/第001章_问剑青冥.md",
      "正文/第002章_玉简微光.md",
    ])
    expect(fs.readFileSync(result.chapters[0].filePath, "utf-8")).toContain("云海翻涌&松涛阵阵。")
    expect(fs.readFileSync(result.chapters[1].filePath, "utf-8")).toContain("袖中玉简微微发热\n指向山巅石碑。")

    const store = new StoryStateStore({ projectRoot: wsDir, autoSyncFiles: false })
    expect(store.getBranchTimeline(MAIN_BRANCH_ID).filter((n) => n.kind === "chapter")).toHaveLength(2)
    store.close()
  })
})

describe("Smart idempotent incremental import, --append, --from-chapter, and non-destructive incremental LLM", () => {
  test("skips existing chapters (preserving user edits), writes only new chapter + snapshot, and supports --append & --from-chapter", async () => {
    const srcDir = makeTempDir("ms-inc-src-")
    const wsDir = makeTempDir("ms-inc-ws-")

    const initialDraft = path.join(srcDir, "draft-v1.txt")
    fs.writeFileSync(initialDraft, "第一章 初入山门\n清晨雾气笼罩山道。\n\n第二章 剑阁试锋\n木剑相击回荡广场。\n")

    const first = await importManuscript({
      sourcePath: initialDraft,
      targetDir: wsDir,
      title: "苍梧剑途",
      deterministic: true,
    })
    expect(first.incremental).toBe(false)
    expect(first.chapters).toHaveLength(2)
    expect(first.skippedChapters).toEqual([])

    // User manually edits Chapter 1 on disk
    const ch1Path = first.chapters[0].filePath
    fs.writeFileSync(ch1Path, "## 第1章 初入山门\n清晨雾气笼罩山道。【用户手改保留段】\n", "utf-8")

    // Re-import manuscript containing Ch.1, Ch.2, and NEW Ch.3
    const updatedDraft = path.join(srcDir, "draft-v2.txt")
    fs.writeFileSync(
      updatedDraft,
      [
        "第一章 初入山门",
        "清晨雾气笼罩山道。",
        "",
        "第二章 剑阁试锋",
        "木剑相击回荡广场。",
        "",
        "第三章 灵脉异动",
        "地底传来隐约龙吟。",
      ].join("\n"),
    )

    const second = await importManuscript({
      sourcePath: updatedDraft,
      targetDir: wsDir,
      title: "苍梧剑途",
      deterministic: true,
    })

    expect(second.incremental).toBe(true)
    expect(second.chapters).toHaveLength(1)
    expect(second.chapters[0].chapterNumber).toBe(3)
    expect(second.chapters[0].relativePath).toBe("正文/第003章_灵脉异动.md")
    expect(second.skippedChapters).toEqual([
      {
        chapterNumber: 1,
        chapterTitle: "初入山门",
        relativePath: "正文/第001章_初入山门.md",
        reason: "existing_chapter_preserved",
      },
      {
        chapterNumber: 2,
        chapterTitle: "剑阁试锋",
        relativePath: "正文/第002章_剑阁试锋.md",
        reason: "already_imported_identical",
      },
    ])
    // User's manual edit in Chapter 1 MUST remain untouched
    expect(fs.readFileSync(ch1Path, "utf-8")).toContain("【用户手改保留段】")

    // Re-importing the exact same draft a third time is a clean no-op
    let llmCalledOnNoop = false
    const third = await importManuscript({
      sourcePath: updatedDraft,
      targetDir: wsDir,
      chapterExtractor: async () => {
        llmCalledOnNoop = true
        return "{}"
      },
    })
    expect(llmCalledOnNoop).toBe(false)
    expect(third.chapters).toEqual([])
    expect(third.skippedChapters).toHaveLength(3)
    expect(third.usedLlm).toBe(false)

    // --append renumbers incoming chapters starting at maxExisting + 1 (4, 5)
    const extraDraft = path.join(srcDir, "extra.txt")
    fs.writeFileSync(extraDraft, "第一章 暗夜追踪\n雨滴落在青瓦。\n\n第二章 残图现世\n半卷古图指向北闸。\n")
    const appended = await importManuscript({
      sourcePath: extraDraft,
      targetDir: wsDir,
      append: true,
      deterministic: true,
    })
    expect(appended.incremental).toBe(true)
    expect(appended.chapters.map((c) => c.chapterNumber)).toEqual([4, 5])
    expect(appended.chapters.map((c) => c.relativePath)).toEqual([
      "正文/第004章_暗夜追踪.md",
      "正文/第005章_残图现世.md",
    ])

    const store = new StoryStateStore({ projectRoot: wsDir, autoSyncFiles: false })
    expect(store.getBranchTimeline(MAIN_BRANCH_ID).filter((n) => n.kind === "chapter").map((n) => n.chapterNumber)).toEqual([
      1, 2, 3, 4, 5,
    ])
    store.close()

    // --from-chapter 2 skips chapter 1 cleanly
    const fromWs = makeTempDir("ms-fromch-ws-")
    const fromRes = await importManuscript({
      sourcePath: updatedDraft,
      targetDir: fromWs,
      fromChapter: 2,
      deterministic: true,
    })
    expect(fromRes.chapters.map((c) => c.chapterNumber)).toEqual([2, 3])
    expect(fromRes.skippedChapters).toHaveLength(1)
    expect(fromRes.skippedChapters[0].chapterNumber).toBe(1)
    expect(fromRes.skippedChapters[0].reason).toBe("before_from_chapter")
  })

  test("non-destructive incremental LLM reverse-engineering preserves edited cards, deduplicates lorebook, appends outlines, and merges variables additively", async () => {
    const srcDir = makeTempDir("ms-incllm-src-")
    const wsDir = makeTempDir("ms-incllm-ws-")

    const draftV1 = path.join(srcDir, "book-v1.txt")
    fs.writeFileSync(
      draftV1,
      "第一章 夜访钟表行\n陆知秋携北闸铜钥拜访温南枝。\n\n第二章 仪卫封街\n巡夜仪卫封锁南市石桥。\n",
    )

    // Initial full import with Ch.1–2
    const initRes = await importManuscript({
      sourcePath: draftV1,
      targetDir: wsDir,
      title: "霜灯秘录",
      protagonistName: "陆知秋",
      resolvedModel: "mock/logistics",
      chapterExtractor: async () =>
        JSON.stringify({
          genre: "悬疑权谋",
          premise: "揭开河工暗账。",
          characters: [
            { name: "陆知秋", roleSlot: "主角", isProtagonist: true, description: "年轻书生" },
            { name: "温南枝", roleSlot: "搭档", description: "初始温南枝设定" },
          ],
          worldEntries: [
            {
              title: "北闸铜钥",
              category: "rule",
              keys: ["北闸铜钥", "副钥"],
              content: "开启北闸旧档库房的双合铜钥。",
              constant: true,
            },
          ],
          chapterOutlines: [
            { chapterNumber: 1, chapterTitle: "夜访钟表行", summary: "陆知秋与温南枝接头。" },
            { chapterNumber: 2, chapterTitle: "仪卫封街", summary: "仪卫封锁南市。" },
          ],
          initialVariables: {
            storyTime: "霜降初夜",
            scene: "南市钟表行",
            characters: {
              陆知秋: { identity: "书生", location: "钟表行", goal: "查明暗账", state: "警觉" },
              温南枝: { identity: "钟表匠", location: "钟表行", goal: "护档", state: "冷静" },
            },
            extra: { custom_user_flag: "preserve_me" },
          },
        }),
    })
    expect(initRes.reverseEngineered).toBe(true)

    // Simulate user hand-editing existing character card `温南枝.card.json` and variable state
    const wenCardPath = path.join(wsDir, "设定", "角色", "温南枝.card.json")
    const userEditedWenCard = JSON.parse(fs.readFileSync(wenCardPath, "utf-8")) as {
      data: { description: string }
    }
    userEditedWenCard.data.description = "用户手改温南枝终极人设 — 严禁被增量导入覆盖"
    fs.writeFileSync(wenCardPath, `${JSON.stringify(userEditedWenCard, null, 2)}\n`, "utf-8")

    const editStore = new StoryStateStore({ projectRoot: wsDir, autoSyncFiles: true })
    const headVars = editStore.getBranchHead(MAIN_BRANCH_ID).variables as Record<string, unknown>
    const headChars = headVars.characters as Record<string, Record<string, unknown>>
    headChars.温南枝.state = "用户手动修改后的状态"
    editStore.commitVariableCheckpoint(MAIN_BRANCH_ID, {
      title: "User manual edit",
      variables: headVars as Parameters<StoryStateStore["commitVariableCheckpoint"]>[1]["variables"],
    })
    editStore.close()

    // Now run incremental import with Ch.1–3; LLM intentionally returns duplicate existing character/entry + new ones!
    const draftV2 = path.join(srcDir, "book-v2.txt")
    fs.writeFileSync(
      draftV2,
      [
        "第一章 夜访钟表行",
        "陆知秋携北闸铜钥拜访温南枝。",
        "",
        "第二章 仪卫封街",
        "巡夜仪卫封锁南市石桥。",
        "",
        "第三章 水门暗渡",
        "水门守将谢青崖悄然放行，二人潜入东城水门。",
      ].join("\n"),
    )

    const capturedPrompts: string[] = []
    const incRes = await importManuscript({
      sourcePath: draftV2,
      targetDir: wsDir,
      title: "霜灯秘录",
      protagonistName: "陆知秋",
      resolvedModel: "mock/logistics",
      chapterExtractor: async (prompt) => {
        capturedPrompts.push(prompt)
        return JSON.stringify({
          characters: [
            { name: "温南枝", roleSlot: "搭档", description: "LLM试图覆盖的温南枝描述" },
            { name: "谢青崖", roleSlot: "配角", description: "东城水门守将，暗中相助" },
          ],
          worldEntries: [
            {
              title: "北闸铜钥",
              category: "rule",
              keys: ["北闸铜钥", "副钥"],
              content: "开启北闸旧档库房的双合铜钥。",
              constant: true,
            },
            {
              title: "东城水门",
              category: "location",
              keys: ["东城水门", "水门"],
              content: "云州城东通往运河的隐秘水关。",
              constant: false,
            },
          ],
          chapterOutlines: [
            { chapterNumber: 3, chapterTitle: "水门暗渡", summary: "谢青崖暗中打开东城水门放行。" },
          ],
          initialVariables: {
            storyTime: "霜降子时",
            scene: "东城水门",
            characters: {
              温南枝: { identity: "试图覆盖", location: "水门", goal: "覆盖", state: "覆盖状态" },
              谢青崖: { identity: "水门守将", location: "东城水门", goal: "掩护过关", state: "戒备" },
            },
            extra: { custom_user_flag: "should_not_overwrite", new_additive_key: 42 },
          },
        })
      },
    })

    expect(incRes.incremental).toBe(true)
    expect(incRes.reverseEngineered).toBe(true)
    expect(incRes.chapters).toHaveLength(1)
    expect(incRes.chapters[0].chapterNumber).toBe(3)
    expect(incRes.skippedChapters).toHaveLength(2)

    // Verify prompt ONLY contained Ch.3 (NOT Ch.1/Ch.2 body) and passed existing context
    expect(capturedPrompts).toHaveLength(1)
    expect(capturedPrompts[0]).toContain("第3章 水门暗渡")
    expect(capturedPrompts[0]).not.toContain("陆知秋携北闸铜钥拜访温南枝")
    expect(capturedPrompts[0]).toContain("温南枝")
    expect(capturedPrompts[0]).toContain("北闸铜钥")

    // Existing user-edited character card MUST be untouched!
    const afterWenCard = JSON.parse(fs.readFileSync(wenCardPath, "utf-8")) as {
      data: { description: string }
    }
    expect(afterWenCard.data.description).toBe("用户手改温南枝终极人设 — 严禁被增量导入覆盖")

    // Brand-new character card MUST be created
    const xieCardPath = path.join(wsDir, "设定", "角色", "谢青崖.card.json")
    expect(fs.existsSync(xieCardPath)).toBe(true)
    expect(JSON.parse(fs.readFileSync(xieCardPath, "utf-8")).data.name).toBe("谢青崖")

    // Lorebook MUST deduplicate existing `北闸铜钥` while merging new `东城水门` and `谢青崖`
    const lorePath = path.join(wsDir, "设定", "世界观", "霜灯秘录.lorebook.json")
    const mergedLore = JSON.parse(fs.readFileSync(lorePath, "utf-8")) as {
      entries: Array<{ name?: string }>
    }
    expect(mergedLore.entries.filter((e) => e.name === "北闸铜钥")).toHaveLength(1)
    expect(mergedLore.entries.filter((e) => e.name === "温南枝")).toHaveLength(1)
    expect(mergedLore.entries.some((e) => e.name === "东城水门")).toBe(true)
    expect(mergedLore.entries.some((e) => e.name === "谢青崖")).toBe(true)

    // Master outline preserves Ch.1–2 and appends Ch.3; Ch.3 outline file written
    const masterOutline = fs.readFileSync(path.join(wsDir, "大纲", "大纲.md"), "utf-8")
    expect(masterOutline).toContain("第1章 夜访钟表行")
    expect(masterOutline).toContain("第2章 仪卫封街")
    expect(masterOutline).toContain("第3章 水门暗渡")
    expect(fs.existsSync(path.join(wsDir, "大纲", "细纲_第003章.md"))).toBe(true)

    // Variables merged additively without overwriting existing character or custom flag
    const vars = JSON.parse(fs.readFileSync(path.join(wsDir, "追踪", "variables.current.json"), "utf-8"))
    expect(vars.position.chapter).toBe(3)
    expect(vars.characters.温南枝.state).toBe("用户手动修改后的状态")
    expect(vars.characters.谢青崖.identity).toBe("水门守将")
    expect(vars.custom_user_flag).toBe("preserve_me")
    expect(vars.new_additive_key).toBe(42)
  })
})
