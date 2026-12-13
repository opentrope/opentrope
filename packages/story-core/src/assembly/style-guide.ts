/**
 * @opentrope/story-core — Markdown Style Guide (`文风.md`) H2 Section Parser
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Splits `设定/文风.md` (and `设定/预设/文风.md`) on H2 (`## `) headings into
 * independently toggleable style blocks while ignoring H2 markers inside fenced
 * code blocks and preserving any leading H1/intro preamble.
 */

export interface StyleGuideSection {
  readonly id: string
  readonly heading: string
  readonly isPreamble: boolean
  readonly content: string
}

export interface ParsedStyleGuide {
  readonly title?: string
  readonly sections: readonly StyleGuideSection[]
}

export interface FilteredStyleGuide {
  readonly text: string
  readonly enabledIds: readonly string[]
  readonly disabledIds: readonly string[]
  readonly sections: ReadonlyArray<StyleGuideSection & { readonly enabled: boolean }>
}

export function parseStyleGuideMarkdown(markdown: string): ParsedStyleGuide {
  const normalized = markdown.replace(/\r\n/g, "\n")
  if (!normalized.trim()) return { sections: [] }

  const lines = normalized.split("\n")
  let title: string | undefined
  let inFence = false
  let currentHeading: string | undefined
  let currentLines: string[] = []
  const rawBlocks: Array<{ heading: string; isPreamble: boolean; content: string }> = []

  const flush = () => {
    const content = currentLines.join("\n").trim()
    if (!content) return
    rawBlocks.push({
      heading: currentHeading ?? "Preamble",
      isPreamble: currentHeading === undefined,
      content,
    })
  }

  for (const line of lines) {
    const trimmedStart = line.trimStart()
    if (trimmedStart.startsWith("```")) {
      inFence = !inFence
    }

    if (!inFence && currentHeading === undefined && title === undefined) {
      const h1Match = /^#\s+(.+?)\s*$/.exec(line)
      if (h1Match?.[1]) {
        title = h1Match[1].trim()
      }
    }

    if (!inFence) {
      const h2Match = /^##(?!#)\s+(.+?)\s*$/.exec(line)
      if (h2Match?.[1]) {
        flush()
        currentHeading = h2Match[1].trim()
        currentLines = [line]
        continue
      }
    }

    currentLines.push(line)
  }
  flush()

  const seenCounts = new Map<string, number>()
  const sections: StyleGuideSection[] = rawBlocks.map((block) => {
    if (block.isPreamble) {
      return {
        id: "sec:preamble",
        heading: block.heading,
        isPreamble: true,
        content: block.content,
      }
    }
    const baseKey = `h2:${block.heading}`
    const count = (seenCounts.get(baseKey) ?? 0) + 1
    seenCounts.set(baseKey, count)
    const id = count === 1 ? baseKey : `${baseKey}#${count}`
    return {
      id,
      heading: block.heading,
      isPreamble: false,
      content: block.content,
    }
  })

  return {
    ...(title ? { title } : {}),
    sections,
  }
}

export function filterStyleGuideSections(
  parsed: ParsedStyleGuide,
  overrides?: Readonly<Record<string, boolean>>,
): FilteredStyleGuide {
  const sections = parsed.sections.map((section) => {
    const enabled = overrides && Object.hasOwn(overrides, section.id) ? overrides[section.id] !== false : true
    return { ...section, enabled }
  })
  const enabledSections = sections.filter((section) => section.enabled)
  const disabledSections = sections.filter((section) => !section.enabled)
  return {
    text: enabledSections.map((section) => section.content).join("\n\n").trim(),
    enabledIds: enabledSections.map((section) => section.id),
    disabledIds: disabledSections.map((section) => section.id),
    sections,
  }
}
