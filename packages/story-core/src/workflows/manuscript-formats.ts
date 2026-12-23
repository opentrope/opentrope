/**
 * @opentrope/story-core — Multi-Format Manuscript Decoder & Parsers
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Zero-dependency encoding auto-detection (`UTF-8` / `UTF-16` BOM / `GB18030`
 * superset of `GBK`/`GB2312`) and native `.epub` & `.docx` parsers built on
 * our in-repo PKWARE ZIP reader (`zip-archive.ts`).
 */

import path from "node:path"
import { readZipArchive } from "./zip-archive.ts"

export type ManuscriptEncodingOption = "auto" | "utf-8" | "gb18030"
export type ManuscriptDetectedEncoding = "utf-8" | "utf-16le" | "utf-16be" | "gb18030"
export type ManuscriptFormatKind = "txt" | "md" | "epub" | "docx"
export type ManuscriptDetectedFormat = ManuscriptFormatKind | "directory" | "inline"

export const MANUSCRIPT_SUPPORTED_EXT_RE = /\.(?:txt|md|epub|docx)$/i
export const MANUSCRIPT_BINARY_EXT_RE = /\.(?:epub|docx)$/i

export interface DecodedManuscriptText {
  readonly text: string
  readonly encoding: ManuscriptDetectedEncoding
}

export interface ParsedDocumentSection {
  readonly title: string
  readonly markdown: string
  readonly sourceEntry: string
}

export interface ParsedEpubDocument {
  readonly title?: string
  readonly sections: readonly ParsedDocumentSection[]
  readonly encoding: ManuscriptDetectedEncoding
}

export interface ParsedDocxDocument {
  readonly title?: string
  readonly markdown: string
  readonly encoding: ManuscriptDetectedEncoding
}

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ensp: " ",
  emsp: "\u3000",
  thinsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
}

const AUXILIARY_PATH_RE =
  /(?:^|[/_-])(?:cover|toc|nav|contents|titlepage|copyright|colophon|imprint|frontmatter)(?:[._-]|$)/i
const AUXILIARY_ID_RE = /^(?:cover|toc|nav|contents|titlepage|copyright|colophon|imprint)$/i
const AUXILIARY_HEADING_RE =
  /^(?:封面|目录|目\s*录|版权页?|版权信息|扉页|contents|table\s+of\s+contents|cover|copyright|title\s+page)$/i
const SENTENCE_PUNCT_RE = /[。！？.!?]/

/**
 * Decodes raw manuscript bytes into UTF-16 JS string with automatic BOM and
 * strict UTF-8 -> GB18030 (full superset of GBK/GB2312) fallback detection.
 */
export function decodeManuscriptBytes(
  bytes: Uint8Array,
  encoding: ManuscriptEncodingOption = "auto",
): DecodedManuscriptText {
  if (encoding === "utf-8") {
    return {
      text: new TextDecoder("utf-8").decode(bytes),
      encoding: "utf-8",
    }
  }

  if (encoding === "gb18030") {
    return {
      text: new TextDecoder("gb18030").decode(bytes),
      encoding: "gb18030",
    }
  }

  // 1. UTF-8 BOM (EF BB BF)
  if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return {
      text: new TextDecoder("utf-8").decode(bytes),
      encoding: "utf-8",
    }
  }

  // 2. UTF-16 LE BOM (FF FE)
  if (bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return {
      text: new TextDecoder("utf-16le").decode(bytes),
      encoding: "utf-16le",
    }
  }

  // 3. UTF-16 BE BOM (FE FF)
  if (bytes.byteLength >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return {
      text: new TextDecoder("utf-16be").decode(bytes),
      encoding: "utf-16be",
    }
  }

  // 4. Strict UTF-8 validation; fall back to GB18030 on invalid UTF-8 sequences
  try {
    return {
      text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      encoding: "utf-8",
    }
  } catch {
    return {
      text: new TextDecoder("gb18030").decode(bytes),
      encoding: "gb18030",
    }
  }
}

function isZipMagic(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06)
  )
}

/**
 * Infers manuscript format from filename extension, falling back to ZIP archive
 * structure inspection when a binary payload is supplied without a recognized extension.
 */
export function detectManuscriptFormat(filename?: string, bytes?: Uint8Array): ManuscriptFormatKind {
  const lower = filename?.trim().toLowerCase() ?? ""
  if (lower.endsWith(".epub")) return "epub"
  if (lower.endsWith(".docx")) return "docx"
  if (lower.endsWith(".md")) return "md"
  if (lower.endsWith(".txt")) return "txt"

  if (bytes && isZipMagic(bytes)) {
    try {
      const names = new Set(readZipArchive(bytes).map((entry) => entry.name.toLowerCase()))
      if (names.has("word/document.xml")) return "docx"
      if (names.has("meta-inf/container.xml") || names.has("mimetype") || [...names].some((n) => n.endsWith(".opf"))) {
        return "epub"
      }
    } catch {
      // Fall through to plain text if archive cannot be read
    }
  }

  return "txt"
}

/**
 * Single-pass HTML/XML entity decoder covering named entities and decimal/hex
 * numeric character references without double-unescaping.
 */
export function decodeHtmlEntities(raw: string): string {
  if (!raw.includes("&")) return raw
  return raw.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));/g, (full, hex, dec, named) => {
    if (hex) {
      const code = Number.parseInt(hex, 16)
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full
    }
    if (dec) {
      const code = Number.parseInt(dec, 10)
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full
    }
    if (named) {
      const mapped = NAMED_HTML_ENTITIES[named.toLowerCase()]
      return mapped ?? full
    }
    return full
  })
}

function buildZipLookup(bytes: Uint8Array): {
  readonly entries: ReadonlyArray<{ readonly name: string; readonly data: Uint8Array }>
  readonly find: (entryPath: string) => Uint8Array | undefined
} {
  const entries = readZipArchive(bytes)
  const exact = new Map<string, Uint8Array>()
  const lower = new Map<string, Uint8Array>()
  for (const entry of entries) {
    exact.set(entry.name, entry.data)
    lower.set(entry.name.toLowerCase(), entry.data)
  }

  const find = (entryPath: string): Uint8Array | undefined => {
    const direct = exact.get(entryPath)
    if (direct) return direct
    const lowerDirect = lower.get(entryPath.toLowerCase())
    if (lowerDirect) return lowerDirect
    try {
      const decoded = decodeURIComponent(entryPath)
      if (decoded !== entryPath) {
        return exact.get(decoded) ?? lower.get(decoded.toLowerCase())
      }
    } catch {
      // Ignore malformed percent-encoding
    }
    return undefined
  }

  return { entries, find }
}

function readXmlAttribute(attrSource: string, attrName: string): string | undefined {
  const re = new RegExp(`(?:^|\\s)${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i")
  const match = re.exec(attrSource)
  const val = match?.[1] ?? match?.[2]
  return val !== undefined ? decodeHtmlEntities(val).trim() : undefined
}

function stripInlineTagsAndDecode(fragment: string): string {
  return decodeHtmlEntities(
    fragment
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/\s+/g, " ")
    .trim()
}

function resolveOpfRelativePath(opfPath: string, rawHref: string): string | null {
  const cleanHref = rawHref.split("#")[0].split("?")[0].trim()
  if (!cleanHref) return null
  const opfDir = path.posix.dirname(opfPath)
  const joined = opfDir === "." ? cleanHref : path.posix.join(opfDir, cleanHref)
  const normalized = path.posix.normalize(joined).replace(/^\/+/, "")
  if (!normalized || normalized === ".." || normalized.startsWith("../")) {
    return null
  }
  return normalized
}

function isHtmlManifestItem(href: string, mediaType?: string): boolean {
  const mt = mediaType?.toLowerCase() ?? ""
  if (mt.includes("xhtml") || mt.includes("html")) return true
  if (mt.includes("ncx") || mt.includes("dtbncx") || mt.includes("css") || mt.includes("image/") || mt.includes("font")) {
    return false
  }
  return /\.(?:xhtml|html|htm)$/i.test(href)
}

function extractEpubHtmlSection(
  rawHtml: string,
  resolvedPath: string,
  idref: string,
): ParsedDocumentSection | null {
  const withoutComments = rawHtml.replace(/<!--[\s\S]*?-->/g, "")
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(withoutComments)
  const htmlTitle = titleMatch ? stripInlineTagsAndDecode(titleMatch[1]) : ""

  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(withoutComments)
  const rawBody = bodyMatch ? bodyMatch[1] : withoutComments.replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, "")

  const cleanedBody = rawBody
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, "")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, "")
    .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, "")

  const anchorCount = (cleanedBody.match(/<a\b/gi) ?? []).length
  const hasH1OrH2 = /<h[12]\b/i.test(cleanedBody)
  const firstHeadingMatch = /<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/i.exec(cleanedBody)
  const firstHeading = firstHeadingMatch ? stripInlineTagsAndDecode(firstHeadingMatch[2]) : ""

  const withHeadings = cleanedBody
    .replace(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, (_, inner: string) => {
      const text = stripInlineTagsAndDecode(inner)
      return text ? `\n\n# ${text}\n\n` : "\n\n"
    })
    .replace(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi, (_, inner: string) => {
      const text = stripInlineTagsAndDecode(inner)
      return text ? `\n\n## ${text}\n\n` : "\n\n"
    })
    .replace(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi, (_, inner: string) => {
      const text = stripInlineTagsAndDecode(inner)
      const prefix = hasH1OrH2 ? "###" : "##"
      return text ? `\n\n${prefix} ${text}\n\n` : "\n\n"
    })
    .replace(/<h[4-6]\b[^>]*>([\s\S]*?)<\/h[4-6]>/gi, (_, inner: string) => {
      const text = stripInlineTagsAndDecode(inner)
      return text ? `\n\n${text}\n\n` : "\n\n"
    })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|blockquote|tr|section|article|header|footer|pre)>/gi, "\n\n")
    .replace(/<hr\b[^>]*\/?>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")

  const decoded = decodeHtmlEntities(withHeadings)
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()

  if (!decoded) return null

  const proseWithoutHeadings = decoded
    .split("\n")
    .filter((line) => line.length > 0 && !/^#{1,6}\s+/.test(line))
    .join("\n")
    .trim()

  // Skip image-only covers or empty title divider pages with no prose body
  if (!proseWithoutHeadings) return null

  const isAuxiliary =
    AUXILIARY_PATH_RE.test(resolvedPath) ||
    AUXILIARY_ID_RE.test(idref) ||
    AUXILIARY_HEADING_RE.test(firstHeading) ||
    AUXILIARY_HEADING_RE.test(htmlTitle)

  if (isAuxiliary) {
    const proseCharLen = proseWithoutHeadings.replace(/\s+/g, "").length
    const hasSentence = SENTENCE_PUNCT_RE.test(proseWithoutHeadings)
    if (proseCharLen < 80 || (anchorCount >= 2 && !hasSentence)) {
      return null
    }
  }

  const fallbackStem = path.posix.basename(resolvedPath).replace(/\.(?:xhtml|html|htm)$/i, "")
  return {
    title: firstHeading || htmlTitle || fallbackStem,
    markdown: decoded,
    sourceEntry: resolvedPath,
  }
}

/**
 * Parses a standard `.epub` archive (EPUB 2 / EPUB 3) in spine reading order
 * using zero external dependencies.
 */
export function parseEpubManuscript(
  bytes: Uint8Array,
  options?: { readonly encoding?: ManuscriptEncodingOption },
): ParsedEpubDocument {
  const zip = buildZipLookup(bytes)
  const encodingOption = options?.encoding ?? "auto"

  // 1. Locate OPF package path from META-INF/container.xml (or fallback scan)
  let opfPath: string | undefined
  const containerBytes = zip.find("META-INF/container.xml")
  if (containerBytes) {
    const containerXml = decodeManuscriptBytes(containerBytes, "auto").text
    const rootfileMatch = /<rootfile\b([^>]*?)\/?>/i.exec(containerXml)
    if (rootfileMatch?.[1]) {
      opfPath = readXmlAttribute(rootfileMatch[1], "full-path")
    }
  }
  if (!opfPath) {
    opfPath = zip.entries.find((entry) => entry.name.toLowerCase().endsWith(".opf"))?.name
  }
  if (!opfPath) {
    throw new Error("Invalid .epub archive: missing META-INF/container.xml rootfile or .opf manifest")
  }

  const normalizedOpfPath = path.posix.normalize(opfPath).replace(/^\/+/, "")
  const opfBytes = zip.find(normalizedOpfPath)
  if (!opfBytes) {
    throw new Error(`Invalid .epub archive: OPF package not found at "${normalizedOpfPath}"`)
  }

  const opfDecoded = decodeManuscriptBytes(opfBytes, encodingOption)
  const opfXml = opfDecoded.text

  // 2. Extract book title from <dc:title>
  const dcTitleMatch = /<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i.exec(opfXml)
  const opfTitle = dcTitleMatch ? stripInlineTagsAndDecode(dcTitleMatch[1]) : undefined

  // 3. Parse <manifest> items (id -> { href, mediaType, properties })
  const manifestSection = /<manifest\b[^>]*>([\s\S]*?)<\/manifest>/i.exec(opfXml)?.[1] ?? opfXml
  const manifest = new Map<
    string,
    { readonly href: string; readonly mediaType?: string; readonly properties?: string }
  >()
  const itemRe = /<item\b([^>]*?)\/?>/gi
  let itemMatch: RegExpExecArray | null
  while ((itemMatch = itemRe.exec(manifestSection)) !== null) {
    const attrs = itemMatch[1]
    const id = readXmlAttribute(attrs, "id")
    const href = readXmlAttribute(attrs, "href")
    if (!id || !href) continue
    manifest.set(id, {
      href,
      mediaType: readXmlAttribute(attrs, "media-type"),
      properties: readXmlAttribute(attrs, "properties"),
    })
  }

  // 4. Parse <spine> itemrefs in exact reading order
  const spineSection = /<spine\b[^>]*>([\s\S]*?)<\/spine>/i.exec(opfXml)?.[1] ?? ""
  const rawSpineRefs: Array<{ readonly idref: string; readonly linear: boolean }> = []
  const itemrefRe = /<itemref\b([^>]*?)\/?>/gi
  let refMatch: RegExpExecArray | null
  while ((refMatch = itemrefRe.exec(spineSection)) !== null) {
    const attrs = refMatch[1]
    const idref = readXmlAttribute(attrs, "idref")
    if (!idref) continue
    const linearAttr = readXmlAttribute(attrs, "linear")?.toLowerCase()
    rawSpineRefs.push({ idref, linear: linearAttr !== "no" })
  }

  const hasLinearRefs = rawSpineRefs.some((ref) => ref.linear)
  const spineRefs = hasLinearRefs ? rawSpineRefs.filter((ref) => ref.linear) : rawSpineRefs

  // 5. Decode and extract readable Markdown sections per spine entry
  const sections: ParsedDocumentSection[] = []
  let detectedEncoding: ManuscriptDetectedEncoding = opfDecoded.encoding

  for (const ref of spineRefs) {
    const item = manifest.get(ref.idref)
    if (!item) continue
    const propTokens = (item.properties ?? "").toLowerCase().split(/\s+/).filter(Boolean)
    if (propTokens.includes("nav")) continue
    if (!isHtmlManifestItem(item.href, item.mediaType)) continue

    const resolvedPath = resolveOpfRelativePath(normalizedOpfPath, item.href)
    if (!resolvedPath) continue

    const htmlBytes = zip.find(resolvedPath)
    if (!htmlBytes) continue

    const decodedHtml = decodeManuscriptBytes(htmlBytes, encodingOption)
    if (decodedHtml.encoding !== "utf-8" && detectedEncoding === "utf-8") {
      detectedEncoding = decodedHtml.encoding
    }

    const section = extractEpubHtmlSection(decodedHtml.text, resolvedPath, ref.idref)
    if (section) {
      sections.push(section)
    }
  }

  if (sections.length === 0) {
    throw new Error("No readable chapter content found in .epub archive")
  }

  return {
    ...(opfTitle ? { title: opfTitle } : {}),
    sections,
    encoding: detectedEncoding,
  }
}

type DocxHeadingKind = "title" | 1 | 2

function classifyDocxStyleName(rawName: string): DocxHeadingKind | null {
  const normalized = rawName.trim()
  if (!normalized) return null
  if (/^(?:title|标题|文档标题)$/i.test(normalized)) return "title"
  if (/^(?:heading\s*1|h1|1|标题\s*1|一级标题|章标题)$/i.test(normalized)) return 1
  if (/^(?:heading\s*2|h2|2|标题\s*2|二级标题|节标题)$/i.test(normalized)) return 2
  return null
}

function parseDocxStylesMap(stylesXml: string): Map<string, DocxHeadingKind> {
  const map = new Map<string, DocxHeadingKind>()
  const styleRe = /<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g
  let match: RegExpExecArray | null
  while ((match = styleRe.exec(stylesXml)) !== null) {
    const styleId = readXmlAttribute(match[1], "w:styleId")
    if (!styleId) continue
    const direct = classifyDocxStyleName(styleId)
    if (direct !== null) {
      map.set(styleId, direct)
      continue
    }

    const body = match[2]
    const nameVal = /<w:name\b[^>]*w:val=["']([^"']+)["']/i.exec(body)?.[1]
    if (nameVal) {
      const fromName = classifyDocxStyleName(decodeHtmlEntities(nameVal))
      if (fromName !== null) {
        map.set(styleId, fromName)
        continue
      }
    }

    const outlineVal = /<w:outlineLvl\b[^>]*w:val=["'](\d+)["']/i.exec(body)?.[1]
    if (outlineVal === "0") map.set(styleId, 1)
    else if (outlineVal === "1") map.set(styleId, 2)
  }
  return map
}

function resolveDocxParagraphHeading(
  pPrXml: string | undefined,
  stylesMap: ReadonlyMap<string, DocxHeadingKind>,
): DocxHeadingKind | null {
  if (!pPrXml) return null

  const styleVal = /<w:pStyle\b[^>]*w:val=["']([^"']+)["']/i.exec(pPrXml)?.[1]
  if (styleVal) {
    const decodedStyle = decodeHtmlEntities(styleVal)
    const direct = classifyDocxStyleName(decodedStyle)
    if (direct !== null) return direct
    const fromMap = stylesMap.get(decodedStyle)
    if (fromMap !== undefined) return fromMap
  }

  const outlineVal = /<w:outlineLvl\b[^>]*w:val=["'](\d+)["']/i.exec(pPrXml)?.[1]
  if (outlineVal === "0") return 1
  if (outlineVal === "1") return 2

  return null
}

function extractDocxParagraphText(paragraphXml: string): string {
  const tokenRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:br(?:\s[^>]*)?\/>|<w:cr(?:\s[^>]*)?\/>|<w:tab(?:\s[^>]*)?\/>/g
  const parts: string[] = []
  let match: RegExpExecArray | null
  while ((match = tokenRe.exec(paragraphXml)) !== null) {
    if (match[1] !== undefined) {
      parts.push(decodeHtmlEntities(match[1]))
    } else if (match[0].startsWith("<w:tab")) {
      parts.push("\t")
    } else {
      parts.push("\n")
    }
  }
  return parts
    .join("")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .trim()
}

/**
 * Parses a standard `.docx` OOXML archive (`word/document.xml`) into clean
 * Markdown headings and paragraphs using zero external dependencies.
 */
export function parseDocxManuscript(bytes: Uint8Array): ParsedDocxDocument {
  const zip = buildZipLookup(bytes)
  const docBytes = zip.find("word/document.xml")
  if (!docBytes) {
    throw new Error("Invalid .docx archive: missing word/document.xml")
  }

  const docDecoded = decodeManuscriptBytes(docBytes, "auto")

  let coreTitle: string | undefined
  const coreBytes = zip.find("docProps/core.xml")
  if (coreBytes) {
    const coreXml = decodeManuscriptBytes(coreBytes, "auto").text
    const dcTitle = /<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i.exec(coreXml)
    if (dcTitle?.[1]) {
      const cleaned = stripInlineTagsAndDecode(dcTitle[1])
      if (cleaned) coreTitle = cleaned
    }
  }

  const stylesBytes = zip.find("word/styles.xml")
  const stylesMap = stylesBytes
    ? parseDocxStylesMap(decodeManuscriptBytes(stylesBytes, "auto").text)
    : new Map<string, DocxHeadingKind>()

  // Strip Office alternate-content fallbacks and tracked deletions before extracting paragraphs
  const cleanedXml = docDecoded.text
    .replace(/<mc:Fallback\b[^>]*>[\s\S]*?<\/mc:Fallback>/gi, "")
    .replace(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/gi, "")

  const blocks: string[] = []
  let inferredTitle: string | undefined

  const paragraphRe = /<w:p(?:\s+[^>]*?)?(?:\/>|>([\s\S]*?)<\/w:p>)/g
  let pMatch: RegExpExecArray | null
  while ((pMatch = paragraphRe.exec(cleanedXml)) !== null) {
    const inner = pMatch[1]
    if (!inner) continue

    const text = extractDocxParagraphText(inner)
    if (!text) continue

    const pPrMatch = /<w:pPr\b[^>]*>([\s\S]*?)<\/w:pPr>/.exec(inner)
    const headingKind = resolveDocxParagraphHeading(pPrMatch?.[1], stylesMap)

    if (headingKind === "title" && !inferredTitle && blocks.length === 0 && !/^第\s*(?:\d+|[零〇一二两三四五六七八九十百千万]+)\s*章/.test(text)) {
      inferredTitle = text.replace(/\n+/g, " ")
      continue
    }

    if (headingKind === 1) {
      blocks.push(`# ${text.replace(/\n+/g, " ")}`)
      continue
    }
    if (headingKind === 2) {
      blocks.push(`## ${text.replace(/\n+/g, " ")}`)
      continue
    }
    blocks.push(text)
  }

  const markdown = blocks.join("\n\n").trim()
  if (!markdown) {
    throw new Error("No readable text content found in .docx archive")
  }

  return {
    ...(inferredTitle || coreTitle ? { title: inferredTitle ?? coreTitle } : {}),
    markdown,
    encoding: docDecoded.encoding,
  }
}
