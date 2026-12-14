export * as OpenTropeWritingTools from "./writing-tools.js"

import { ToolFailure } from "@opencode/ai/effect"
import { optional } from "@opencode/schema/schema"
import {
  AnalyzeTavernExporter,
  checkChapterFile,
  checkChapterText,
  detectAiPatterns,
  detectAiPatternsFile,
  formatChapterCheckPlain,
  loadStyleWhitelist,
  sanitizeFileSegment,
  viewVolumeOutline,
  viewVolumeOutlineFile,
  type AnalyzedBookBundle,
  type ChapterCheckOptions,
  type OutlineViewOptions,
  type PlatformAlias,
} from "@opentrope/story-core"
import { Effect, Schema } from "effect"
import fs from "node:fs"
import path from "node:path"
import { Permission } from "../permission.js"
import type { Tool } from "../tool.js"
import { openTropeEventHub } from "./service.js"

export const STORY_CHAPTER_CHECK_TOOL = "story_chapter_check" as const
export const STORY_AI_PATTERNS_TOOL = "story_ai_patterns" as const
export const STORY_OUTLINE_VIEW_TOOL = "story_outline_view" as const
export const STORY_EXPORT_ANALYSIS_CARDS_TOOL = "story_export_analysis_cards" as const

export const OPENTROPE_WRITING_TOOL_NAMES = [
  STORY_CHAPTER_CHECK_TOOL,
  STORY_AI_PATTERNS_TOOL,
  STORY_OUTLINE_VIEW_TOOL,
  STORY_EXPORT_ANALYSIS_CARDS_TOOL,
] as const

const PlatformLiterals = Schema.Literals([
  "番茄",
  "七猫",
  "起点",
  "晋江",
  "短篇",
  "fanqie",
  "qimao",
  "qidian",
  "jinjiang",
  "short",
])

export const ChapterCheckInput = Schema.Struct({
  filePath: Schema.String.pipe(optional).annotate({
    description: "Path to a chapter markdown file relative to the workspace root (or absolute). Provide filePath or text.",
  }),
  text: Schema.String.pipe(optional).annotate({
    description: "Inline chapter markdown text to check when filePath is omitted.",
  }),
  platform: PlatformLiterals.pipe(optional).annotate({
    description: "Target platform wordcount band: 番茄/fanqie, 七猫/qimao, 起点/qidian, 晋江/jinjiang, 短篇/short.",
  }),
  mode: Schema.Literals(["long", "short"]).pipe(optional).annotate({
    description: "Story format mode: long (default) or short.",
  }),
  target: Schema.Number.pipe(optional).annotate({
    description: "Optional custom target visible character count.",
  }),
  quoteMode: Schema.Literals(["keep", "curly", "ascii", "yan"]).pipe(optional).annotate({
    description: "Dialogue quotation style check/normalization mode.",
  }),
  fixPunctuation: Schema.Boolean.pipe(optional).annotate({
    description: "When true and filePath is provided, normalize punctuation issues in place.",
  }),
  includeAiPatterns: Schema.Boolean.pipe(optional).annotate({
    description: "Include deterministic AI-pattern detection findings in the check report (default true).",
  }),
  expectedChapterNumber: Schema.Number.pipe(optional).annotate({
    description: "Expected chapter number for filename/heading consistency verification.",
  }),
})

export const AiPatternsInput = Schema.Struct({
  filePath: Schema.String.pipe(optional).annotate({
    description: "Path to a chapter or prose file relative to the workspace root (or absolute). Provide filePath or text.",
  }),
  text: Schema.String.pipe(optional).annotate({
    description: "Inline prose text to scan for AI-slop, banned words, and degeneration when filePath is omitted.",
  }),
  mode: Schema.Literals(["long", "short"]).pipe(optional).annotate({
    description: "Story format mode: long (default) or short.",
  }),
  whitelist: Schema.Array(Schema.String).pipe(optional).annotate({
    description: "Optional extra whitelist expressions to exempt alongside workspace .deslop-whitelist.",
  }),
  respectSkip: Schema.Boolean.pipe(optional).annotate({
    description: "Honor leading <!-- 去味:跳过 --> exemption marker (default true).",
  }),
  includeDegeneration: Schema.Boolean.pipe(optional).annotate({
    description: "Include repetition/degeneration checks (default true).",
  }),
})

export const OutlineViewInput = Schema.Struct({
  filePath: Schema.String.pipe(optional).annotate({
    description: "Path to a volume outline markdown file (e.g. 大纲/卷纲_第1卷.md). Provide filePath or text.",
  }),
  text: Schema.String.pipe(optional).annotate({
    description: "Inline volume outline markdown text when filePath is omitted.",
  }),
  mode: Schema.Literals(["toc", "unit", "chapter", "contract", "check"]).annotate({
    description: "Segmented view mode: toc, unit, chapter, contract, or check.",
  }),
  unit: Schema.String.pipe(optional).annotate({
    description: "Unit ID or label (e.g. L1-2, U3) when mode is unit.",
  }),
  chapter: Schema.Number.pipe(optional).annotate({
    description: "1-based chapter number when mode is chapter.",
  }),
  includeHistory: Schema.Boolean.pipe(optional).annotate({
    description: "Include retired sections when true (default false).",
  }),
  strict: Schema.Boolean.pipe(optional).annotate({
    description: "Treat warnings as errors when mode is check (default false).",
  }),
})

const CharacterRelationshipInput = Schema.Struct({
  targetName: Schema.String,
  tensionType: Schema.String,
  arcProgression: Schema.String,
})

const AnalyzedCharacterSchema = Schema.Struct({
  name: Schema.String,
  aliases: Schema.Array(Schema.String).pipe(optional),
  roleSlot: Schema.String,
  isProtagonist: Schema.Boolean.pipe(optional),
  description: Schema.String,
  personality: Schema.String,
  motivationChain: Schema.Array(Schema.String),
  speechStyle: Schema.String.pipe(optional),
  speechTaboos: Schema.Array(Schema.String).pipe(optional),
  characterArc: Schema.String.pipe(optional),
  openingGreeting: Schema.String.pipe(optional),
  exampleDialogue: Schema.String.pipe(optional),
  conflictHooks: Schema.Array(Schema.String).pipe(optional),
  payoffMechanisms: Schema.Array(Schema.String).pipe(optional),
  relationships: Schema.Array(CharacterRelationshipInput).pipe(optional),
})

const AnalyzedWorldEntrySchema = Schema.Struct({
  title: Schema.String,
  category: Schema.Literals(["faction", "rule", "location", "system", "event", "style"]),
  keys: Schema.Array(Schema.String),
  content: Schema.String,
  constant: Schema.Boolean.pipe(optional),
  insertionOrder: Schema.Number.pipe(optional),
})

const AnalyzedStyleProfileSchema = Schema.Struct({
  pov: Schema.Literals(["first", "third", "mixed"]),
  pacingNotes: Schema.String,
  dialogueRatioNotes: Schema.String.pipe(optional),
  paragraphRhythm: Schema.String.pipe(optional),
  signatureDirectives: Schema.Array(Schema.String),
  tabooList: Schema.Array(Schema.String).pipe(optional),
  recommendedTemperature: Schema.Number.pipe(optional),
})

export const ExportAnalysisCardsInput = Schema.Struct({
  bookTitle: Schema.String.annotate({
    description: "Analyzed book title (used to build 拆文库/{bookTitle}/tavern/ when analysisDir is omitted).",
  }),
  genre: Schema.String.annotate({ description: "Story genre / trope classification." }),
  platform: Schema.String.pipe(optional).annotate({ description: "Source or target publishing platform." }),
  corePremise: Schema.String.annotate({ description: "Core premise / conflict hook summary." }),
  worldOverview: Schema.String.annotate({ description: "High-level worldbuilding overview." }),
  characters: Schema.Array(AnalyzedCharacterSchema).annotate({
    description: "Analyzed characters to export as dual-layer CCv3 character cards + anonymized archetypes.",
  }),
  worldEntries: Schema.Array(AnalyzedWorldEntrySchema).annotate({
    description: "Worldbuilding / faction / rule / system lorebook entries.",
  }),
  styleProfile: AnalyzedStyleProfileSchema.annotate({
    description: "Narrative pacing, POV, and style directives profile.",
  }),
  properNounsToAnonymize: Schema.Array(Schema.String).pipe(optional).annotate({
    description: "Extra copyrighted proper nouns to replace with abstract tokens in the anonymized archetype layer.",
  }),
  analysisDir: Schema.String.pipe(optional).annotate({
    description: "Optional output directory relative to workspace root (defaults to 拆文库/{bookTitle}).",
  }),
})

export interface RegisterOpenTropeWritingToolsOptions {
  readonly getDirectory: () => string
  readonly permission?: Permission.Interface
}

function resolveContainedPath(rootDir: string, rawPath: string): string {
  const resolvedRoot = path.resolve(rootDir)
  const candidate = path.isAbsolute(rawPath) ? path.resolve(rawPath) : path.resolve(resolvedRoot, rawPath)
  const rel = path.relative(resolvedRoot, candidate)
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Path "${rawPath}" escapes workspace directory "${resolvedRoot}"`)
  }
  return candidate
}

function loadWorkspaceWhitelist(rootDir: string, extra?: readonly string[]): string[] | undefined {
  const whitelistPath = path.join(rootDir, ".deslop-whitelist")
  const fromDisk = fs.existsSync(whitelistPath) ? loadStyleWhitelist(whitelistPath) : []
  const merged = [...fromDisk, ...(extra ?? [])].filter((item) => item.trim().length > 0)
  return merged.length > 0 ? merged : undefined
}

function formatAiPatternsSummary(report: ReturnType<typeof detectAiPatterns>): string {
  const lines = [
    `AI Patterns Report (mode=${report.mode}): ${report.passed ? "PASS" : "FAIL"}${report.exemptedBySkipMarker ? " [skip-marker]" : ""}`,
    `Chars: total=${report.totalChars}, narrative=${report.narrativeChars}`,
    `Counts: blocking=${report.counts.blocking}, review_required=${report.counts.review_required}, advisory=${report.counts.advisory}, total=${report.counts.total}`,
  ]
  for (const finding of report.findings.slice(0, 40)) {
    lines.push(
      `- [${finding.severity}/${finding.type}] L${finding.line}:${finding.column} ${finding.message}${finding.excerpt ? ` | "${finding.excerpt}"` : ""}`,
    )
  }
  if (report.findings.length > 40) {
    lines.push(`... (${report.findings.length - 40} additional findings omitted; inspect structured metadata)`)
  }
  return lines.join("\n")
}

function toPosixRel(rootDir: string, targetPath: string): string {
  return path.relative(path.resolve(rootDir), path.resolve(targetPath)).split(path.sep).join("/")
}

function assertPermissionIfPresent(
  permission: Permission.Interface | undefined,
  action: string,
  resources: readonly string[],
  context: Parameters<typeof Permission.invocation>[0],
) {
  if (!permission) return Effect.void
  return permission.assert({
    action,
    resources: [...resources],
    save: ["*"],
    ...Permission.invocation(context),
  })
}

const ToolReportOutput = Schema.Unknown

export function registerOpenTropeWritingTools(
  editor: Tool.Editor,
  options: RegisterOpenTropeWritingToolsOptions,
): void {
  // 1. story_chapter_check
  editor.add({
    name: STORY_CHAPTER_CHECK_TOOL,
    options: { codemode: false },
    description:
      "Deterministic web-novel chapter quality check: verifies platform wordcount band (番茄/七猫/起点/晋江/短篇), Chinese punctuation rules (with optional in-place normalization), duplicate headings, vertical-screen paragraph rhythm, disk integrity, and AI-pattern findings.",
    input: ChapterCheckInput,
    output: ToolReportOutput,
    execute: (input, context) =>
      Effect.gen(function* () {
        const rootDir = options.getDirectory()
        const targetPath = input.filePath ? resolveContainedPath(rootDir, input.filePath) : undefined
        const permAction = input.fixPunctuation ? "edit" : STORY_CHAPTER_CHECK_TOOL
        yield* assertPermissionIfPresent(
          options.permission,
          permAction,
          [targetPath ? toPosixRel(rootDir, targetPath) : "*"],
          context,
        )

        const checkOptions: ChapterCheckOptions = {
          ...(input.platform ? { platform: input.platform as PlatformAlias } : {}),
          ...(input.mode ? { mode: input.mode } : {}),
          ...(input.target !== undefined ? { target: input.target } : {}),
          ...(input.quoteMode ? { quoteMode: input.quoteMode } : {}),
          ...(input.fixPunctuation !== undefined ? { fixPunctuation: input.fixPunctuation } : {}),
          ...(input.includeAiPatterns !== undefined ? { includeAiPatterns: input.includeAiPatterns } : {}),
          ...(input.expectedChapterNumber !== undefined
            ? { expectedChapterNumber: input.expectedChapterNumber }
            : {}),
          whitelist: loadWorkspaceWhitelist(rootDir),
        }

        const report = targetPath
          ? checkChapterFile(targetPath, checkOptions)
          : input.text !== undefined
            ? checkChapterText(input.text, checkOptions)
            : yield* Effect.fail(new Error("story_chapter_check requires either `filePath` or `text`"))

        const content = formatChapterCheckPlain(report)
        return {
          output: report,
          content,
          metadata: {
            status: report.status,
            chapterNumber: report.chapterNumber,
            visibleChars: report.wordcount.actual,
            blockingCount: report.blockingIssues.length,
            ...(targetPath ? { filePath: targetPath } : {}),
          },
        }
      }).pipe(
        Effect.mapError(
          (error) =>
            new ToolFailure({
              message: error instanceof Error ? error.message : String(error),
              error,
            }),
        ),
      ),
  })

  // 2. story_ai_patterns
  editor.add({
    name: STORY_AI_PATTERNS_TOOL,
    options: { codemode: false },
    description:
      "Deterministic AI-slop, banned-words, cliche density, prose rhythm, and repetition/degeneration detector for Chinese web-novel prose. Automatically loads workspace `.deslop-whitelist` and respects `<!-- 去味:跳过 -->`.",
    input: AiPatternsInput,
    output: ToolReportOutput,
    execute: (input, context) =>
      Effect.gen(function* () {
        const rootDir = options.getDirectory()
        const targetPath = input.filePath ? resolveContainedPath(rootDir, input.filePath) : undefined
        yield* assertPermissionIfPresent(
          options.permission,
          STORY_AI_PATTERNS_TOOL,
          [targetPath ? toPosixRel(rootDir, targetPath) : "*"],
          context,
        )

        const detectOptions = {
          ...(input.mode ? { mode: input.mode } : {}),
          ...(input.respectSkip !== undefined ? { respectSkip: input.respectSkip } : {}),
          ...(input.includeDegeneration !== undefined ? { includeDegeneration: input.includeDegeneration } : {}),
          whitelist: loadWorkspaceWhitelist(rootDir, input.whitelist),
        }

        const report = targetPath
          ? detectAiPatternsFile(targetPath, detectOptions)
          : input.text !== undefined
            ? detectAiPatterns(input.text, detectOptions)
            : yield* Effect.fail(new Error("story_ai_patterns requires either `filePath` or `text`"))

        return {
          output: report,
          content: formatAiPatternsSummary(report),
          metadata: {
            passed: report.passed,
            counts: report.counts,
            exemptedBySkipMarker: report.exemptedBySkipMarker,
            ...(targetPath ? { filePath: targetPath } : {}),
          },
        }
      }).pipe(
        Effect.mapError(
          (error) =>
            new ToolFailure({
              message: error instanceof Error ? error.message : String(error),
              error,
            }),
        ),
      ),
  })

  // 3. story_outline_view
  editor.add({
    name: STORY_OUTLINE_VIEW_TOOL,
    options: { codemode: false },
    description:
      "Segmented volume outline reader and structure validator (`toc` | `unit` | `chapter` | `contract` | `check`). Reads only the requested unit/chapter slice so huge volume outlines never bloat context.",
    input: OutlineViewInput,
    output: ToolReportOutput,
    execute: (input, context) =>
      Effect.gen(function* () {
        const rootDir = options.getDirectory()
        const targetPath = input.filePath ? resolveContainedPath(rootDir, input.filePath) : undefined
        yield* assertPermissionIfPresent(
          options.permission,
          STORY_OUTLINE_VIEW_TOOL,
          [targetPath ? toPosixRel(rootDir, targetPath) : "*"],
          context,
        )

        const viewOptions: OutlineViewOptions = {
          mode: input.mode,
          ...(input.unit !== undefined ? { unit: input.unit } : {}),
          ...(input.chapter !== undefined ? { chapter: input.chapter } : {}),
          ...(input.includeHistory !== undefined ? { includeHistory: input.includeHistory } : {}),
          ...(input.strict !== undefined ? { strict: input.strict } : {}),
        }

        const result = targetPath
          ? viewVolumeOutlineFile(targetPath, viewOptions)
          : input.text !== undefined
            ? viewVolumeOutline(input.text, viewOptions)
            : yield* Effect.fail(new Error("story_outline_view requires either `filePath` or `text`"))

        const headerNotes = result.notes.length > 0 ? `[Notes]\n${result.notes.join("\n")}\n\n` : ""
        const content = result.ok
          ? `${headerNotes}${result.content}`.trim()
          : `Outline view error: ${result.error ?? "failed"}\n${result.content}`.trim()

        return {
          output: result,
          content,
          metadata: {
            ok: result.ok,
            mode: result.mode,
            resolvedUnit: result.resolvedUnit ?? null,
            totalSectionCount: result.totalSectionCount,
            ...(targetPath ? { filePath: targetPath } : {}),
          },
        }
      }).pipe(
        Effect.mapError(
          (error) =>
            new ToolFailure({
              message: error instanceof Error ? error.message : String(error),
              error,
            }),
        ),
      ),
  })

  // 4. story_export_analysis_cards
  editor.add({
    name: STORY_EXPORT_ANALYSIS_CARDS_TOOL,
    options: { codemode: false },
    description:
      "Validates and exports dual-layer book analysis Tavern assets under `拆文库/{书名}/tavern/`: Layer 1 playable CCv3 character cards, world ensemble host card, original Lorebook, and style preset; Layer 2 anonymized `extensions.opentrope.archetype` prototypes verified against proper-noun leakage.",
    input: ExportAnalysisCardsInput,
    output: ToolReportOutput,
    execute: (input, context) =>
      Effect.gen(function* () {
        const rootDir = options.getDirectory()
        const bookTitle = input.bookTitle.trim()
        if (!bookTitle) {
          return yield* Effect.fail(new Error("bookTitle must not be empty"))
        }
        if (input.characters.length === 0) {
          return yield* Effect.fail(new Error("characters must contain at least one analyzed character"))
        }

        const safeBook = sanitizeFileSegment(bookTitle) || "analyzed_book"
        const defaultRelDir = path.join("拆文库", safeBook)
        const analysisDir = resolveContainedPath(rootDir, input.analysisDir?.trim() || defaultRelDir)
        const relTavernDir = toPosixRel(rootDir, path.join(analysisDir, "tavern"))

        yield* assertPermissionIfPresent(
          options.permission,
          STORY_EXPORT_ANALYSIS_CARDS_TOOL,
          [`${relTavernDir}/**`],
          context,
        )

        const bundle: AnalyzedBookBundle = {
          bookTitle,
          genre: input.genre.trim(),
          ...(input.platform?.trim() ? { platform: input.platform.trim() } : {}),
          corePremise: input.corePremise.trim(),
          worldOverview: input.worldOverview.trim(),
          characters: input.characters.map((ch) => ({
            name: ch.name.trim(),
            ...(ch.aliases ? { aliases: [...ch.aliases] } : {}),
            roleSlot: ch.roleSlot.trim(),
            ...(ch.isProtagonist !== undefined ? { isProtagonist: ch.isProtagonist } : {}),
            description: ch.description,
            personality: ch.personality,
            motivationChain: [...ch.motivationChain],
            ...(ch.speechStyle ? { speechStyle: ch.speechStyle } : {}),
            ...(ch.speechTaboos ? { speechTaboos: [...ch.speechTaboos] } : {}),
            ...(ch.characterArc ? { characterArc: ch.characterArc } : {}),
            ...(ch.openingGreeting ? { openingGreeting: ch.openingGreeting } : {}),
            ...(ch.exampleDialogue ? { exampleDialogue: ch.exampleDialogue } : {}),
            ...(ch.conflictHooks ? { conflictHooks: [...ch.conflictHooks] } : {}),
            ...(ch.payoffMechanisms ? { payoffMechanisms: [...ch.payoffMechanisms] } : {}),
            ...(ch.relationships ? { relationships: ch.relationships.map((r) => ({ ...r })) } : {}),
          })),
          worldEntries: input.worldEntries.map((entry) => ({
            title: entry.title.trim(),
            category: entry.category,
            keys: [...entry.keys],
            content: entry.content,
            ...(entry.constant !== undefined ? { constant: entry.constant } : {}),
            ...(entry.insertionOrder !== undefined ? { insertionOrder: entry.insertionOrder } : {}),
          })),
          styleProfile: {
            pov: input.styleProfile.pov,
            pacingNotes: input.styleProfile.pacingNotes,
            ...(input.styleProfile.dialogueRatioNotes
              ? { dialogueRatioNotes: input.styleProfile.dialogueRatioNotes }
              : {}),
            ...(input.styleProfile.paragraphRhythm ? { paragraphRhythm: input.styleProfile.paragraphRhythm } : {}),
            signatureDirectives: [...input.styleProfile.signatureDirectives],
            ...(input.styleProfile.tabooList ? { tabooList: [...input.styleProfile.tabooList] } : {}),
            ...(input.styleProfile.recommendedTemperature !== undefined
              ? { recommendedTemperature: input.styleProfile.recommendedTemperature }
              : {}),
          },
          ...(input.properNounsToAnonymize ? { properNounsToAnonymize: [...input.properNounsToAnonymize] } : {}),
        }

        const exporter = new AnalyzeTavernExporter()
        const exported = exporter.exportDualLayer(bundle, analysisDir)

        // Validate exported CCv3 structure and anonymized archetype hygiene
        const validationWarnings: string[] = []
        const sensitiveNames = [
          bookTitle,
          ...bundle.characters.map((c) => c.name).filter((n) => n.length >= 2),
        ]
        for (const card of exported.characterCards) {
          if (card.spec !== "chara_card_v3" || card.spec_version !== "3.0") {
            validationWarnings.push(`Card "${card.data.name}" has unexpected CCv3 spec header`)
          }
          const archetype = card.data.extensions?.opentrope?.archetype
          if (!archetype || !archetype.anonymized) {
            validationWarnings.push(`Card "${card.data.name}" is missing anonymized archetype layer`)
            continue
          }
          const archetypeBlob = JSON.stringify(archetype)
          for (const literal of sensitiveNames) {
            if (literal && archetypeBlob.includes(literal)) {
              validationWarnings.push(
                `Anonymized archetype on "${card.data.name}" retained proper noun "${literal}"`,
              )
            }
          }
        }

        const relativeFiles = exported.writtenFiles.map((file) => toPosixRel(rootDir, file))
        openTropeEventHub.emit({
          type: "opentrope.outline.updated",
          dir: rootDir,
          reason: "analysis-cards-exported",
          payload: {
            bookTitle,
            tavernDir: relTavernDir,
            fileCount: relativeFiles.length,
          },
        })

        const summary = {
          valid: validationWarnings.length === 0,
          bookTitle,
          tavernDir: relTavernDir,
          manifestPath: toPosixRel(rootDir, exported.manifestPath),
          characterCardCount: exported.characterCards.length,
          lorebookEntryCount: exported.lorebook.entries.length,
          writtenFiles: relativeFiles,
          validationWarnings,
        }

        const lines = [
          `Exported dual-layer Tavern analysis assets for 《${bookTitle}》 to ${relTavernDir}/`,
          `Character cards: ${summary.characterCardCount} (+ 1 world host card)`,
          `Lorebook entries: ${summary.lorebookEntryCount}`,
          `Validation: ${summary.valid ? "PASS" : `WARN (${validationWarnings.length})`}`,
          "Written files:",
          ...relativeFiles.map((file) => `- ${file}`),
        ]
        if (validationWarnings.length > 0) {
          lines.push("Warnings:", ...validationWarnings.map((w) => `- ${w}`))
        }

        return {
          output: summary,
          content: lines.join("\n"),
          metadata: {
            bookTitle,
            tavernDir: relTavernDir,
            fileCount: relativeFiles.length,
            valid: summary.valid,
          },
        }
      }).pipe(
        Effect.mapError(
          (error) =>
            new ToolFailure({
              message: error instanceof Error ? error.message : String(error),
              error,
            }),
        ),
      ),
  })
}
