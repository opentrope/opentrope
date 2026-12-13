// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Terminal HTML / iframe / <style> / <script> / ===【...】=== status panel degrader.
// Converts raw frontend tavern card output into clean, structured CLI prose and folded summaries.

import { tr } from "./i18n"
import type { DegradedTextResult, DegradeTextOptions, FoldedBlock, StoryLocale } from "./types"

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  copy: "©",
  middot: "·",
}

const STYLE_BLOCK_RE = /<style\b[^>]*>([\s\S]*?)<\/style>/gi
const SCRIPT_BLOCK_RE = /<script\b[^>]*>([\s\S]*?)<\/script>/gi
const IFRAME_PAIRED_RE = /<iframe\b([^>]*)>([\s\S]*?)<\/iframe>/gi
const IFRAME_SELF_CLOSING_RE = /<iframe\b([^>]*)\/?>/gi
const HTML_COMMENT_RE = /<!--([\s\S]*?)-->/g
const DETAILS_BLOCK_RE = /<details\b[^>]*>([\s\S]*?)<\/details>/gi
const SUMMARY_TAG_RE = /<summary\b[^>]*>([\s\S]*?)<\/summary>/i

// Matches legacy pure-text status blocks such as:
//   ===【状态面板】===
//   时间：夜半
//   地点：青云峰
//   ==================
// Or paired header/footer markers:
//   ===【状态栏】=== ... ===【状态栏结束】===
const LEGACY_STATUS_BLOCK_RE =
  /[ \t]*={2,}[ \t]*【([^】\n]{1,40})】[ \t]*={2,}[ \t]*\n([\s\S]*?)(?:\n[ \t]*={2,}[ \t]*(?:【[^】\n]{0,40}】)?[ \t]*={0,}[ \t]*(?=\n|$)|(?=\n{2,}|\s*$))/g

const INLINE_LEGACY_STATUS_RE = /={2,}[ \t]*【([^】\n]{1,40})】[ \t]*={2,}/g

const BLOCK_BREAK_TAG_RE = /<\/?(?:p|div|section|article|header|footer|aside|main|nav|blockquote|h[1-6]|tr|table|thead|tbody|ul|ol|dl|dt|dd|hr)\b[^>]*>/gi
const LINE_BREAK_TAG_RE = /<br\s*\/?>/gi
const LIST_ITEM_OPEN_RE = /<li\b[^>]*>/gi
const TABLE_CELL_CLOSE_RE = /<\/t[dh]>/gi
const ANY_HTML_TAG_RE = /<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s+[^<>]*?)?\/?>/g

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const codePoint = Number.parseInt(entity.slice(2), 16)
      return Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : full
    }
    if (entity.startsWith("#")) {
      const codePoint = Number.parseInt(entity.slice(1), 10)
      return Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : full
    }
    return NAMED_HTML_ENTITIES[entity.toLowerCase()] ?? full
  })
}

function extractHtmlAttr(attrString: string, attrName: string): string | undefined {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + "`" + `]+))`, "i")
  const match = re.exec(attrString)
  if (!match) return undefined
  return decodeHtmlEntities(match[1] ?? match[2] ?? match[3] ?? "").trim() || undefined
}

function truncateInline(value: string, maxLen: number): string {
  const compact = value.replace(/\s+/g, " ").trim()
  if (compact.length <= maxLen) return compact
  return `${compact.slice(0, Math.max(1, maxLen - 1))}…`
}

export function parseStatusBlockFields(body: string): Array<{ readonly key: string; readonly value: string }> {
  const fields: Array<{ readonly key: string; readonly value: string }> = []
  const lines = body.split(/\r?\n/)
  for (const rawLine of lines) {
    const cleaned = rawLine
      .replace(/^[\s•·\-*│|┌┐└┘├┤┬┴┼─═]+/, "")
      .replace(/[\s│|]+$/, "")
      .trim()
    if (!cleaned || /^[=\-─═~_]{3,}$/.test(cleaned)) continue

    // Support both Chinese full-width colon and ASCII colon, or pipe-separated k:v pairs
    const segments = cleaned.includes("|") && /[:：]/.test(cleaned) ? cleaned.split("|") : [cleaned]
    for (const seg of segments) {
      const trimmed = seg.trim()
      if (!trimmed) continue
      const sepMatch = /^([^:：]{1,24})[ \t]*[:：][ \t]*(.+)$/.exec(trimmed)
      if (sepMatch) {
        const key = sepMatch[1].replace(/^\[|\]$|^【|】$/g, "").trim()
        const value = sepMatch[2].trim()
        if (key && value) {
          fields.push({ key, value })
        }
      }
    }
  }
  return fields
}

function stripTagsToPlainText(fragment: string): { text: string; tagCount: number } {
  let tagCount = 0
  let out = fragment
    .replace(LINE_BREAK_TAG_RE, () => {
      tagCount += 1
      return "\n"
    })
    .replace(LIST_ITEM_OPEN_RE, () => {
      tagCount += 1
      return "\n• "
    })
    .replace(TABLE_CELL_CLOSE_RE, () => {
      tagCount += 1
      return " | "
    })
    .replace(BLOCK_BREAK_TAG_RE, () => {
      tagCount += 1
      return "\n"
    })
    .replace(ANY_HTML_TAG_RE, () => {
      tagCount += 1
      return ""
    })

  out = decodeHtmlEntities(out)
  return { text: out, tagCount }
}

function normalizeTerminalWhitespace(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, "").replace(/^[ \t]{2,}/, " "))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

export function formatFoldMarker(block: FoldedBlock, locale: StoryLocale = "en"): string {
  const prefix = tr(locale, "Folded", "折叠")
  return `[${prefix}:${block.title} | ${block.summary}]`
}

export function containsRichOrStatusMarkup(text: string): boolean {
  if (!text) return false
  return (
    /<(?:style|script|iframe|details|div|span|table|p|br)\b/i.test(text) ||
    /<!--/.test(text) ||
    /={2,}[ \t]*【[^】\n]+】/.test(text)
  )
}

/**
 * Cleanly folds or strips `<style>`, `<script>`, `<iframe>`, `<details>`, HTML comments,
 * generic HTML tags, and legacy `===【...】===` status panels for terminal TUI/CLI display.
 */
export function degradeRichTextForTerminal(raw: string, options?: DegradeTextOptions): DegradedTextResult {
  const mode = options?.mode ?? "tavern"
  const locale: StoryLocale = options?.locale ?? "en"
  const includeFoldMarkers = options?.includeFoldMarkers ?? mode !== "write"
  const maxSummaryLength = options?.maxSummaryLength ?? 72

  const foldedBlocks: FoldedBlock[] = []
  const statusBlocks: FoldedBlock[] = []
  const counts = {
    style: 0,
    script: 0,
    iframe: 0,
    htmlTags: 0,
    statusPanels: 0,
    comments: 0,
  }

  if (!raw) {
    return {
      text: "",
      foldedBlocks,
      statusBlocks,
      strippedCounts: counts,
      hadRichContent: false,
    }
  }

  let working = raw.replace(/\r\n?/g, "\n")

  // 1. Fold/strip <style> blocks
  working = working.replace(STYLE_BLOCK_RE, (full, inner: string) => {
    counts.style += 1
    const ruleCount = (inner.match(/\{[^}]*\}/g) ?? []).length
    const block: FoldedBlock = {
      kind: "style",
      title: tr(locale, "CSS Styles", "CSS 样式"),
      summary:
        ruleCount > 0
          ? tr(locale, `${ruleCount} rules (${full.length} chars)`, `${ruleCount} 条样式规则 (${full.length} 字符)`)
          : tr(locale, `${full.length} chars`, `${full.length} 字符`),
      charLength: full.length,
      rawText: full,
    }
    foldedBlocks.push(block)
    return includeFoldMarkers && mode === "tavern" ? `\n${formatFoldMarker(block, locale)}\n` : "\n"
  })

  // 2. Fold/strip <script> blocks
  working = working.replace(SCRIPT_BLOCK_RE, (full, inner: string) => {
    counts.script += 1
    const lineCount = inner.trim() ? inner.trim().split("\n").length : 0
    const block: FoldedBlock = {
      kind: "script",
      title: tr(locale, "Script", "前端脚本"),
      summary: tr(
        locale,
        `blocked · ${lineCount} lines (${full.length} chars)`,
        `已屏蔽执行 · ${lineCount} 行 (${full.length} 字符)`,
      ),
      charLength: full.length,
      rawText: full,
    }
    foldedBlocks.push(block)
    return includeFoldMarkers ? `\n${formatFoldMarker(block, locale)}\n` : "\n"
  })

  // 3. Fold/strip <iframe> blocks (paired and self-closing)
  const handleIframe = (full: string, attrs: string, inner = ""): string => {
    counts.iframe += 1
    const title = extractHtmlAttr(attrs, "title")
    const src = extractHtmlAttr(attrs, "src")
    const hasSrcdoc = /\bsrcdoc\s*=/i.test(attrs)
    const descriptor =
      title ??
      (src
        ? truncateInline(src, 42)
        : hasSrcdoc
          ? tr(locale, "embedded srcdoc card", "内嵌 srcdoc 卡片")
          : tr(locale, "embedded widget", "内嵌前端卡片"))
    const summaryText =
      locale === "zh"
        ? `${descriptor} (${full.length} 字符${inner.trim() ? ", 含后备内容" : ""})`
        : `${descriptor} (${full.length} chars${inner.trim() ? ", fallback" : ""})`
    const block: FoldedBlock = {
      kind: "iframe",
      title: tr(locale, "HTML Card/iframe", "HTML 卡片/iframe"),
      summary: truncateInline(summaryText, maxSummaryLength),
      charLength: full.length,
      rawText: full,
    }
    foldedBlocks.push(block)
    return includeFoldMarkers ? `\n${formatFoldMarker(block, locale)}\n` : "\n"
  }
  working = working.replace(IFRAME_PAIRED_RE, (full, attrs: string, inner: string) => handleIframe(full, attrs, inner))
  working = working.replace(IFRAME_SELF_CLOSING_RE, (full, attrs: string) => handleIframe(full, attrs, ""))

  // 4. Strip HTML comments
  working = working.replace(HTML_COMMENT_RE, (full, inner: string) => {
    counts.comments += 1
    const preview = truncateInline(inner, 48)
    const block: FoldedBlock = {
      kind: "html_comment",
      title: tr(locale, "HTML Comment", "HTML 注释"),
      summary: preview || tr(locale, `${full.length} chars`, `${full.length} 字符`),
      charLength: full.length,
      rawText: full,
    }
    foldedBlocks.push(block)
    return ""
  })

  // 5. Fold <details><summary>...</summary>...</details>
  working = working.replace(DETAILS_BLOCK_RE, (full, inner: string) => {
    const summaryMatch = SUMMARY_TAG_RE.exec(inner)
    const rawTitle = summaryMatch ? stripTagsToPlainText(summaryMatch[1]).text.trim() : tr(locale, "Details", "折叠详情")
    const bodyWithoutSummary = summaryMatch ? inner.replace(SUMMARY_TAG_RE, "") : inner
    const plainBody = normalizeTerminalWhitespace(stripTagsToPlainText(bodyWithoutSummary).text)
    const fields = parseStatusBlockFields(plainBody)
    const summaryText =
      fields.length > 0
        ? truncateInline(
            fields
              .slice(0, 3)
              .map((f) => `${f.key}:${f.value}`)
              .join(" · "),
            maxSummaryLength,
          )
        : truncateInline(plainBody || tr(locale, `${full.length} chars`, `${full.length} 字符`), maxSummaryLength)

    const block: FoldedBlock = {
      kind: "details",
      title: rawTitle || tr(locale, "Details", "折叠详情"),
      summary: summaryText,
      charLength: full.length,
      rawText: full,
      fields: fields.length > 0 ? fields : undefined,
    }
    foldedBlocks.push(block)
    return includeFoldMarkers ? `\n${formatFoldMarker(block, locale)}\n` : "\n"
  })

  // 6. Fold/strip legacy ===【...】=== status blocks
  working = working.replace(LEGACY_STATUS_BLOCK_RE, (full, title: string, body: string) => {
    counts.statusPanels += 1
    const cleanTitle = title.trim() || tr(locale, "Status Panel", "状态面板")
    const plainBody = normalizeTerminalWhitespace(stripTagsToPlainText(body).text)
    const fields = parseStatusBlockFields(plainBody)
    const summaryText =
      fields.length > 0
        ? truncateInline(
            `${fields.length} ${tr(locale, "fields", "项")} · ${fields
              .slice(0, 3)
              .map((f) => `${f.key}:${f.value}`)
              .join(" / ")}`,
            maxSummaryLength,
          )
        : truncateInline(plainBody || tr(locale, "Empty status block", "空状态块"), maxSummaryLength)

    const block: FoldedBlock = {
      kind: "status_panel",
      title: cleanTitle,
      summary: summaryText,
      charLength: full.length,
      rawText: full.trim(),
      fields,
    }
    foldedBlocks.push(block)
    statusBlocks.push(block)
    return includeFoldMarkers ? `\n${formatFoldMarker(block, locale)}\n` : "\n"
  })

  // Catch standalone single-line ===【...】=== markers if any remain
  working = working.replace(INLINE_LEGACY_STATUS_RE, (full, title: string) => {
    counts.statusPanels += 1
    const block: FoldedBlock = {
      kind: "status_panel",
      title: title.trim() || tr(locale, "Status Marker", "状态标记"),
      summary: tr(locale, "Inline status divider", "单行状态分隔标记"),
      charLength: full.length,
      rawText: full,
      fields: [],
    }
    foldedBlocks.push(block)
    statusBlocks.push(block)
    return includeFoldMarkers ? formatFoldMarker(block, locale) : ""
  })

  // 7. Strip remaining HTML tags cleanly into terminal lines
  const stripped = stripTagsToPlainText(working)
  counts.htmlTags = stripped.tagCount

  const finalText = normalizeTerminalWhitespace(stripped.text)
  const hadRichContent =
    counts.style > 0 ||
    counts.script > 0 ||
    counts.iframe > 0 ||
    counts.htmlTags > 0 ||
    counts.statusPanels > 0 ||
    counts.comments > 0

  return {
    text: finalText,
    foldedBlocks,
    statusBlocks,
    strippedCounts: counts,
    hadRichContent,
  }
}

/**
 * Compact single-line summary helper for variable table cells or floor list previews.
 */
export function degradeValuePreview(
  raw: string,
  maxLength = 80,
  locale: StoryLocale = "en",
): {
  readonly preview: string
  readonly foldedCount: number
  readonly hadRichContent: boolean
} {
  const result = degradeRichTextForTerminal(raw, {
    mode: "compact",
    includeFoldMarkers: false,
    maxSummaryLength: maxLength,
    locale,
  })
  const prioritizedBlocks = [...result.foldedBlocks].sort((a, b) => {
    const rank = (kind: FoldedBlock["kind"]) =>
      kind === "status_panel" ? 0 : kind === "iframe" ? 1 : kind === "details" ? 2 : kind === "script" ? 3 : 4
    return rank(a.kind) - rank(b.kind)
  })
  const baseText = result.text || prioritizedBlocks.map((b) => `[${b.title}: ${b.summary}]`).join(" ")
  const singleLine = baseText.replace(/\s+/g, " ").trim()
  const preview =
    singleLine.length > maxLength ? `${singleLine.slice(0, Math.max(1, maxLength - 1))}…` : singleLine
  return {
    preview,
    foldedCount: result.foldedBlocks.length,
    hadRichContent: result.hadRichContent,
  }
}
