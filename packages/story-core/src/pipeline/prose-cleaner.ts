/**
 * @opentrope/story-core — Stacked Preset + Card Prose Cleaner
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Executes stacked SillyTavern Regex scripts (Preset regex -> Card regex),
 * strips reasoning `<thinking>` tags, extracts inline `<UpdateVariable>` blocks,
 * strips legacy plain-text status blocks (`===【...】===`) and frontend HTML/script
 * noise from novel chapters, and runs deterministic prose hygiene checks.
 */

import type { PresetRegexScript, StoryMode, TavernCompatBridge } from "../types.ts"

export const REGEX_PLACEMENT_AI_OUTPUT = 2

export interface ProseCleaningOptions {
  mode: StoryMode
  presetRegexScripts?: PresetRegexScript[]
  cardRegexScripts?: PresetRegexScript[]
  stripThinking?: boolean
  stripInlineVariableTags?: boolean
  stripLegacyStatusBlocks?: boolean
  stripFrontendHtml?: boolean
  normalizeParagraphBreaks?: boolean
  tavernCompat?: TavernCompatBridge
}

export interface ProseCleaningResult {
  cleanedProse: string
  extractedThinking: string[]
  extractedVariableBlocks: string[]
  extractedLegacyStatusBlocks: string[]
  appliedRegexCount: number
  hygieneWarnings: string[]
}

function parseSlashRegex(pattern: string): RegExp | null {
  const trimmed = pattern.trim()
  if (!trimmed) return null
  if (trimmed.startsWith("/")) {
    const lastSlash = trimmed.lastIndexOf("/")
    if (lastSlash > 0) {
      const body = trimmed.slice(1, lastSlash)
      const flags = trimmed.slice(lastSlash + 1)
      try {
        return new RegExp(body, flags.includes("g") ? flags : `${flags}g`)
      } catch {
        return null
      }
    }
  }
  try {
    return new RegExp(trimmed, "g")
  } catch {
    return null
  }
}

function applyFallbackRegexScripts(text: string, scripts: PresetRegexScript[]): {
  output: string
  applied: number
} {
  let current = text
  let applied = 0
  for (const script of scripts) {
    if (script.disabled) continue
    if (script.promptOnly) continue
    if (Array.isArray(script.placement) && !script.placement.includes(REGEX_PLACEMENT_AI_OUTPUT)) {
      continue
    }
    const regex = parseSlashRegex(script.findRegex)
    if (!regex) continue
    const next = current.replace(regex, script.replaceString ?? "")
    if (next !== current) {
      applied += 1
      current = next
    }
  }
  return { output: current, applied }
}

const THINKING_PATTERNS: readonly RegExp[] = [
  /<think\b[^>]*>[\s\S]*?<\/think>/gi,
  /<thinking\b[^>]*>[\s\S]*?<\/thinking>/gi,
  /<thought\b[^>]*>[\s\S]*?<\/thought>/gi,
  /<cot\b[^>]*>[\s\S]*?<\/cot>/gi,
  /<reasoning\b[^>]*>[\s\S]*?<\/reasoning>/gi,
]

const INLINE_VARIABLE_PATTERNS: readonly RegExp[] = [
  /<UpdateVariable\b[^>]*>[\s\S]*?<\/UpdateVariable>/gi,
  /<update\b[^>]*>[\s\S]*?<\/update>/gi,
  /<json_patch\b[^>]*>[\s\S]*?<\/json_patch>/gi,
]

/**
 * Matches legacy plain-text RP status panels such as:
 *   ===【状态面板】=== ... ===【结束】===
 *   ===【角色状态】=== \n 生命：100 \n 位置：青云镇 \n ===
 *   【当前状态栏】\n ... \n【/当前状态栏】
 */
const LEGACY_STATUS_PATTERNS: readonly RegExp[] = [
  /={3,}\s*【[^】\n]+】\s*={0,}[\s\S]*?(?:={3,}\s*(?:【[^】\n]*】)?\s*={0,}|(?=\n\n[^\s【=])|$)/g,
  /【(?:状态面板|状态栏|属性面板|当前状态|角色状态|系统状态|人物面板)】[\s\S]*?(?:【\/(?:状态面板|状态栏|属性面板|当前状态|角色状态|系统状态|人物面板)】|={3,}|-{3,}\s*$|$)/g,
]

const FRONTEND_HTML_PATTERNS: readonly RegExp[] = [
  /<script\b[^>]*>[\s\S]*?<\/script>/gi,
  /<style\b[^>]*>[\s\S]*?<\/style>/gi,
  /<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi,
  /<details\b[^>]*>[\s\S]*?<\/details>/gi,
  /<div\b[^>]*class=["'][^"']*(?:status|panel|hud|card|options)[^"']*["'][^>]*>[\s\S]*?<\/div>/gi,
]

const META_ENGINEERING_WORDS = /(?:^|[^\u4e00-\u9fa5])(上一章|本章|前文提到|后文揭晓|细纲|伏笔回收|读者们)(?=[^\u4e00-\u9fa5]|$)/g

export class StackedProseCleaner {
  clean(rawOutput: string, options: ProseCleaningOptions): ProseCleaningResult {
    const isNovelWrite = options.mode === "write" || options.mode === "plan"
    const stripThinking = options.stripThinking ?? true
    const stripInlineVars = options.stripInlineVariableTags ?? true
    const stripLegacyStatus = options.stripLegacyStatusBlocks ?? isNovelWrite
    const stripFrontendHtml = options.stripFrontendHtml ?? isNovelWrite
    const normalizeBreaks = options.normalizeParagraphBreaks ?? isNovelWrite

    const extractedThinking: string[] = []
    const extractedVariableBlocks: string[] = []
    const extractedLegacyStatusBlocks: string[] = []

    let text = rawOutput

    // Step 1: Extract & strip thinking/reasoning tags before regex so thinking cannot leak
    if (stripThinking) {
      for (const pattern of THINKING_PATTERNS) {
        text = text.replace(pattern, (match) => {
          extractedThinking.push(match)
          return ""
        })
      }
    }

    // Step 2: Extract & strip inline variable mutation blocks (preserving raw text for state settlement)
    if (stripInlineVars) {
      for (const pattern of INLINE_VARIABLE_PATTERNS) {
        text = text.replace(pattern, (match) => {
          extractedVariableBlocks.push(match)
          return ""
        })
      }
    }

    // Step 3: Extract & strip legacy ===【...】=== plain-text status panels (always stripped from novel prose)
    if (stripLegacyStatus) {
      for (const pattern of LEGACY_STATUS_PATTERNS) {
        text = text.replace(pattern, (match) => {
          const trimmed = match.trim()
          if (trimmed) extractedLegacyStatusBlocks.push(trimmed)
          return ""
        })
      }
    } else {
      // Even in tavern mode, collect legacy status blocks non-destructively for logistics sync
      for (const pattern of LEGACY_STATUS_PATTERNS) {
        const matches = text.match(pattern)
        if (matches) {
          for (const m of matches) {
            const trimmed = m.trim()
            if (trimmed) extractedLegacyStatusBlocks.push(trimmed)
          }
        }
      }
    }

    // Step 4: Execute stacked Preset Regex -> Card Regex scripts
    const stackedScripts: PresetRegexScript[] = [
      ...(options.presetRegexScripts ?? []),
      ...(options.cardRegexScripts ?? []),
    ]
    let appliedRegexCount = 0
    if (stackedScripts.length > 0) {
      if (options.tavernCompat) {
        const before = text
        text = options.tavernCompat.applyRegexScripts(text, stackedScripts, {
          placement: REGEX_PLACEMENT_AI_OUTPUT,
          isMarkdown: !isNovelWrite,
          isPrompt: false,
          depth: 0,
        })
        if (text !== before) {
          appliedRegexCount = stackedScripts.filter((s) => !s.disabled && !s.promptOnly).length
        }
      } else {
        const res = applyFallbackRegexScripts(text, stackedScripts)
        text = res.output
        appliedRegexCount = res.applied
      }
    }

    // Step 5: Strip residual frontend HTML/script tags in novel write mode
    if (stripFrontendHtml) {
      for (const pattern of FRONTEND_HTML_PATTERNS) {
        text = text.replace(pattern, "")
      }
    }

    // Step 6: Normalize line endings & excessive blank lines
    text = text.replace(/\r\n/g, "\n").trim()
    if (normalizeBreaks) {
      text = text.replace(/\n{3,}/g, "\n\n")
      // Remove markdown horizontal dividers that should not appear in web-novel chapters
      text = text.replace(/^\s*[-*_]{3,}\s*$/gm, "").replace(/\n{3,}/g, "\n\n").trim()
    }

    // Step 7: Deterministic hygiene warnings (body prose excluding first heading line)
    const hygieneWarnings: string[] = []
    if (isNovelWrite) {
      const lines = text.split("\n")
      const bodyLines = lines[0]?.startsWith("#") ? lines.slice(1) : lines
      const bodyText = bodyLines.join("\n")
      const foundMeta = new Set<string>()
      let match: RegExpExecArray | null
      const metaRegex = new RegExp(META_ENGINEERING_WORDS.source, "g")
      while ((match = metaRegex.exec(bodyText)) !== null) {
        foundMeta.add(match[1])
      }
      if (foundMeta.size > 0) {
        hygieneWarnings.push(
          `Detected writing-meta terms in chapter prose body: ${[...foundMeta].join(", ")}`,
        )
      }
      if (/--/.test(bodyText)) {
        hygieneWarnings.push("Detected raw double-hyphen '--'; prefer Chinese em-dash '——'")
      }
    }

    return {
      cleanedProse: text,
      extractedThinking,
      extractedVariableBlocks,
      extractedLegacyStatusBlocks,
      appliedRegexCount,
      hygieneWarnings,
    }
  }
}

export const defaultProseCleaner = new StackedProseCleaner()
