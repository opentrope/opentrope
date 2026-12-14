/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * LittleWhiteBox-compatible `{{xbgetvar::<namespace>.<field>}}` semantic soft-linker
 * and unified VariableAccessor factory for macro/EJS runtimes.
 */

import fs from "node:fs"
import path from "node:path"
import { z } from "zod"
import { MAIN_BRANCH_ID, type StoryStateStore } from "../store/story-state-store.ts"
import { SummaryEngine } from "../summary/engine.ts"
import type {
  CharacterRelationship,
  CharacterStateRecord,
  ForeshadowingItem,
  NarrativePosition,
  PlotSummaryRecord,
  TimelineEvent,
  TimelineNode,
  VariableAccessor,
  VariableTree,
  XbSemanticCategory,
  XbVarResolutionDetail,
} from "../types.ts"
import { deepClone, isPlainObject, toJsonValue } from "../variables/clone.ts"
import { getVariableByPath, setVariableByPath } from "../variables/path.ts"

const xbSemanticCategorySchema = z.enum([
  "summary",
  "writing_style",
  "character_patch",
  "relationship_progress",
  "status_patch",
  "plot_suggestion",
])

export const xbGetVarStructuredTargetSchema = z.discriminatedUnion("source", [
  z.object({
    source: z.literal("variable"),
    path: z.string().min(1),
  }),
  z.object({
    source: z.literal("summary"),
    path: z.string().optional(),
  }),
  z.object({
    source: z.literal("style"),
    path: z.string().optional(),
  }),
  z.object({
    source: z.literal("file"),
    path: z.string().min(1),
  }),
  z.object({
    source: z.literal("literal"),
    value: z.string(),
  }),
  z.object({
    source: z.literal("semantic"),
    category: xbSemanticCategorySchema,
  }),
])

export const xbGetVarMappingTargetSchema = z.union([z.string().min(1), xbGetVarStructuredTargetSchema])
export type XbGetVarMappingTarget = z.infer<typeof xbGetVarMappingTargetSchema>

const xbGetVarMapWrappedSchema = z.object({
  version: z.union([z.string(), z.number()]).optional(),
  description: z.string().optional(),
  mappings: z.record(z.string(), xbGetVarMappingTargetSchema),
})

export const xbGetVarMapFileSchema = z.union([
  xbGetVarMapWrappedSchema,
  z.record(z.string(), xbGetVarMappingTargetSchema),
])

export type XbGetVarProjectMap = Record<string, XbGetVarMappingTarget>

export function parseProjectXbGetVarMap(raw: unknown): XbGetVarProjectMap {
  const parsed = xbGetVarMapFileSchema.parse(raw)
  if ("mappings" in parsed && isPlainObject(parsed.mappings)) {
    return { ...(parsed.mappings as XbGetVarProjectMap) }
  }
  return { ...(parsed as XbGetVarProjectMap) }
}

/**
 * Reads and validates optional `<projectRoot>/.opentrope/xbgetvar-map.json`.
 * Returns `{}` when absent or malformed so prompt assembly never crashes.
 */
export function loadProjectXbGetVarMap(projectRoot: string | undefined): XbGetVarProjectMap {
  if (!projectRoot) return {}
  const filePath = path.join(projectRoot, ".opentrope", "xbgetvar-map.json")
  if (!fs.existsSync(filePath)) return {}
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(filePath, "utf-8"))
    const parsed = xbGetVarMapFileSchema.safeParse(raw)
    if (!parsed.success) return {}
    if ("mappings" in parsed.data && isPlainObject(parsed.data.mappings)) {
      return { ...(parsed.data.mappings as XbGetVarProjectMap) }
    }
    return { ...(parsed.data as XbGetVarProjectMap) }
  } catch {
    return {}
  }
}

export interface XbVarContext {
  variables: VariableTree
  /** Explicit user/project custom overrides (checked before semantic soft-links). */
  customOverrides?: Record<string, string>
  /** Project-level `.opentrope/xbgetvar-map.json` mappings (higher precedence than built-in semantic mappings). */
  projectMappings?: XbGetVarProjectMap
  /** Optional workspace root used to auto-load `.opentrope/xbgetvar-map.json` and resolve `file` targets. */
  projectRoot?: string
  /** Pre-rendered hierarchical summary text or raw summary records. */
  recalledSummary?: string
  summaries?: readonly PlotSummaryRecord[]
  /** Optional StoryStateStore & branchId for live summary recall and persisted overrides. */
  store?: StoryStateStore
  summaryEngine?: SummaryEngine
  branchId?: string
  summaryMaxTokens?: number
  /** Project writing style anchor (`设定/预设/文风.md` or inline config). */
  writingStyle?: string
}

export interface ParsedXbGetVarKey {
  rawInput: string
  namespace: string | null
  field: string
  fullKey: string
}

interface SemanticRule {
  category: XbSemanticCategory
  exactTerms: readonly string[]
  containsTerms: readonly string[]
}

const SEMANTIC_RULES: readonly SemanticRule[] = [
  {
    category: "summary",
    exactTerms: [
      "summary",
      "plotsummary",
      "recap",
      "contextsummary",
      "memory",
      "前情提要",
      "剧情总结",
      "剧情摘要",
      "上文回顾",
      "历史总结",
      "摘要",
      "总结",
    ],
    containsTerms: ["summary", "recap", "前情提要", "剧情总结", "剧情摘要"],
  },
  {
    category: "writing_style",
    exactTerms: [
      "writingstyle",
      "style",
      "tone",
      "prosestyle",
      "文风",
      "写作风格",
      "文风锚点",
      "叙事风格",
      "行文风格",
    ],
    containsTerms: ["writingstyle", "文风", "写作风格"],
  },
  {
    category: "character_patch",
    exactTerms: [
      "characterpatch",
      "characterstatus",
      "charpatch",
      "characters",
      "角色补丁",
      "角色状态",
      "人物补丁",
      "人物状态",
      "角色档案",
    ],
    containsTerms: ["characterpatch", "charpatch", "角色补丁", "人物补丁", "角色状态"],
  },
  {
    category: "relationship_progress",
    exactTerms: [
      "relationshipprogress",
      "relationships",
      "relationship",
      "affinity",
      "bonds",
      "关系进展",
      "人物关系",
      "关系账本",
      "好感度",
      "关系变化",
    ],
    containsTerms: ["relationship", "affinity", "关系进展", "人物关系", "关系账本", "好感"],
  },
  {
    category: "status_patch",
    exactTerms: [
      "statuspatch",
      "currentstatus",
      "scenestatus",
      "status",
      "worldstate",
      "状态贴片",
      "当前状态",
      "场景状态",
      "状态栏",
      "状态面板",
    ],
    containsTerms: ["statuspatch", "状态贴片", "当前状态", "场景状态", "状态栏"],
  },
  {
    category: "plot_suggestion",
    exactTerms: [
      "plotsuggestion",
      "nextcommitments",
      "commitments",
      "foreshadowing",
      "plothooks",
      "hooks",
      "剧情建议",
      "下章承诺",
      "伏笔提醒",
      "剧情走向",
      "章节承诺",
    ],
    containsTerms: ["plotsuggestion", "commitment", "foreshadow", "剧情建议", "下章承诺", "伏笔"],
  },
]

const XBGETVAR_MACRO_REGEX = /\{\{\s*xbgetvar\s*::\s*([^}]+?)\s*\}\}/gi

/**
 * Parses either a full macro (`{{xbgetvar::ns.field}}`) or a bare key (`ns.field` / `field`).
 */
export function parseXbGetVarExpression(input: string): ParsedXbGetVarKey {
  const trimmed = input.trim()
  const macroMatch = trimmed.match(/^\{\{\s*xbgetvar\s*::\s*([\s\S]+?)\s*\}\}$/i)
  const fullKey = (macroMatch ? macroMatch[1] : trimmed).trim()
  const lastDot = fullKey.lastIndexOf(".")

  if (lastDot > 0 && lastDot < fullKey.length - 1) {
    return {
      rawInput: input,
      namespace: fullKey.slice(0, lastDot).trim(),
      field: fullKey.slice(lastDot + 1).trim(),
      fullKey,
    }
  }

  return {
    rawInput: input,
    namespace: null,
    field: fullKey,
    fullKey,
  }
}

function normalizeMatchToken(field: string): string {
  return field.trim().toLowerCase().replace(/[\s_-]+/g, "")
}

export function matchXbSemanticCategory(field: string): XbSemanticCategory | undefined {
  const normalized = normalizeMatchToken(field)
  if (!normalized) return undefined

  for (const rule of SEMANTIC_RULES) {
    if (rule.exactTerms.includes(normalized)) {
      return rule.category
    }
  }
  for (const rule of SEMANTIC_RULES) {
    if (rule.containsTerms.some((term) => normalized.includes(term))) {
      return rule.category
    }
  }
  return undefined
}

function findOverride(
  overrides: Record<string, string>,
  parsed: ParsedXbGetVarKey,
): string | undefined {
  // 1. Exact fullKey
  if (Object.prototype.hasOwnProperty.call(overrides, parsed.fullKey)) {
    return overrides[parsed.fullKey]
  }
  // 2. Exact field
  if (Object.prototype.hasOwnProperty.call(overrides, parsed.field)) {
    return overrides[parsed.field]
  }
  // 3. Case-insensitive fullKey then field
  const lowerFull = parsed.fullKey.toLowerCase()
  const lowerField = parsed.field.toLowerCase()
  let fieldFallback: string | undefined
  for (const [k, v] of Object.entries(overrides)) {
    const lk = k.toLowerCase()
    if (lk === lowerFull) {
      return v
    }
    if (lk === lowerField && fieldFallback === undefined) {
      fieldFallback = v
    }
  }
  return fieldFallback
}

function formatScalarOrJson(value: unknown): string {
  if (value === null || value === undefined) return ""
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  return JSON.stringify(value, null, 2)
}

function projectSummary(ctx: XbVarContext): string | undefined {
  if (ctx.recalledSummary && ctx.recalledSummary.trim().length > 0) {
    return ctx.recalledSummary.trim()
  }
  if (ctx.store) {
    const engine = ctx.summaryEngine ?? new SummaryEngine(ctx.store)
    const recalled = engine.recallSummaries(ctx.branchId ?? MAIN_BRANCH_ID, {
      maxTokens: ctx.summaryMaxTokens ?? 1500,
    })
    if (recalled.formattedText.trim().length > 0) {
      return recalled.formattedText.trim()
    }
  }
  if (ctx.summaries && ctx.summaries.length > 0) {
    return ctx.summaries
      .map((s) => `【${s.title}】${s.content.trim()}`)
      .join("\n\n")
  }
  return undefined
}

function projectWritingStyle(ctx: XbVarContext): string | undefined {
  if (ctx.writingStyle && ctx.writingStyle.trim().length > 0) {
    return ctx.writingStyle.trim()
  }
  const candidates = [
    getVariableByPath(ctx.variables, "writing_style"),
    getVariableByPath(ctx.variables, "WritingStyle"),
    getVariableByPath(ctx.variables, "stat_data.文风"),
    getVariableByPath(ctx.variables, "文风"),
  ]
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate.trim()
    }
  }
  return undefined
}

function projectCharacterPatch(ctx: XbVarContext): string | undefined {
  const chars = isPlainObject(ctx.variables.characters)
    ? ctx.variables.characters
    : isPlainObject(ctx.variables.stat_data) && isPlainObject(ctx.variables.stat_data["角色"])
      ? ctx.variables.stat_data["角色"]
      : null

  if (!chars || Object.keys(chars).length === 0) {
    return undefined
  }

  const lines: string[] = []
  for (const [name, raw] of Object.entries(chars)) {
    if (!isPlainObject(raw)) {
      lines.push(`- ${name}: ${formatScalarOrJson(raw)}`)
      continue
    }
    const ch = raw as unknown as Partial<CharacterStateRecord>
    const parts: string[] = []
    if (ch.identity) parts.push(`身份=${ch.identity}`)
    if (ch.location) parts.push(`位置=${ch.location}`)
    if (ch.state) parts.push(`状态=${ch.state}`)
    if (ch.goal) parts.push(`目标=${ch.goal}`)
    if (Array.isArray(ch.resources) && ch.resources.length > 0) {
      parts.push(`持有=${ch.resources.join("、")}`)
    }
    if (Array.isArray(ch.knowledge) && ch.knowledge.length > 0) {
      parts.push(`已知=${ch.knowledge.join("；")}`)
    }
    if (parts.length > 0) {
      lines.push(`- ${name}：${parts.join(" | ")}`)
    } else {
      // Custom MVU character sub-object
      const kv = Object.entries(raw)
        .filter(([k]) => !k.startsWith("$"))
        .map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
      lines.push(`- ${name}：${kv.join(" | ")}`)
    }
  }
  return lines.length > 0 ? lines.join("\n") : undefined
}

function formatRelItem(key: string, val: unknown): string {
  if (typeof val === "string") return `${key}(${val})`
  if (typeof val === "number") return `${key}(好感:${val})`
  if (isPlainObject(val)) {
    const r = val as unknown as Partial<CharacterRelationship>
    const target = r.target || key
    const bits: string[] = []
    if (r.relation) bits.push(r.relation)
    if (r.affinity !== undefined) bits.push(`好感:${r.affinity}`)
    if (r.tension) bits.push(`张力:${r.tension}`)
    if (r.notes) bits.push(r.notes)
    return `${target}(${bits.join(" / ")})`
  }
  return `${key}(${String(val)})`
}

function projectRelationshipProgress(ctx: XbVarContext): string | undefined {
  const lines: string[] = []
  if (isPlainObject(ctx.variables.characters)) {
    for (const [name, raw] of Object.entries(ctx.variables.characters)) {
      if (!isPlainObject(raw)) continue
      const rels = raw.relationships
      if (isPlainObject(rels) && Object.keys(rels).length > 0) {
        const formatted = Object.entries(rels).map(([rk, rv]) => formatRelItem(rk, rv))
        lines.push(`- ${name} -> ${formatted.join("；")}`)
      }
    }
  }

  // Fallback for MVU stat_data relationship/好感 nodes
  if (lines.length === 0 && isPlainObject(ctx.variables.stat_data)) {
    const relRoot =
      ctx.variables.stat_data["关系"] ??
      ctx.variables.stat_data["好感度"] ??
      ctx.variables.stat_data["relationships"]
    if (isPlainObject(relRoot)) {
      for (const [k, v] of Object.entries(relRoot)) {
        lines.push(`- ${formatRelItem(k, v)}`)
      }
    }
  }

  return lines.length > 0 ? lines.join("\n") : undefined
}

function projectStatusPatch(ctx: XbVarContext): string | undefined {
  const lines: string[] = []
  if (isPlainObject(ctx.variables.position)) {
    const pos = ctx.variables.position as unknown as Partial<NarrativePosition>
    const posParts = [
      `第${pos.volume ?? 1}卷·第${pos.chapter ?? 0}章`,
      pos.story_time ? `时间:${pos.story_time}` : "",
      pos.scene ? `场景:${pos.scene}` : "",
    ].filter(Boolean)
    lines.push(`坐标：${posParts.join(" | ")}`)
  }
  if (Array.isArray(ctx.variables.long_term_constraints) && ctx.variables.long_term_constraints.length > 0) {
    lines.push(`长期约束：${ctx.variables.long_term_constraints.map(String).join("；")}`)
  }
  if (isPlainObject(ctx.variables.stat_data)) {
    const scalarPairs: string[] = []
    for (const [k, v] of Object.entries(ctx.variables.stat_data)) {
      if (k.startsWith("$")) continue
      if (v === null || typeof v !== "object") {
        scalarPairs.push(`${k}=${String(v)}`)
      }
    }
    if (scalarPairs.length > 0) {
      lines.push(`动态状态：${scalarPairs.join(" | ")}`)
    }
  }
  return lines.length > 0 ? lines.join("\n") : undefined
}

function projectPlotSuggestion(ctx: XbVarContext): string | undefined {
  const lines: string[] = []
  if (Array.isArray(ctx.variables.next_chapter_commitments) && ctx.variables.next_chapter_commitments.length > 0) {
    lines.push("下章承诺：")
    for (const c of ctx.variables.next_chapter_commitments) {
      lines.push(`- ${String(c)}`)
    }
  }
  if (Array.isArray(ctx.variables.foreshadowing)) {
    const active = ctx.variables.foreshadowing
      .filter(isPlainObject)
      .map((item) => item as unknown as ForeshadowingItem)
      .filter((f) => f.status !== "已回收")
    if (active.length > 0) {
      lines.push("活跃伏笔：")
      for (const f of active) {
        const plan = f.planned_chapter ? `（计划第${f.planned_chapter}章）` : ""
        lines.push(`- [${f.status}] ${f.id}${plan}：${f.summary}`)
      }
    }
  }
  if (Array.isArray(ctx.variables.timeline_events)) {
    const unrevealed = ctx.variables.timeline_events
      .filter(isPlainObject)
      .map((item) => item as unknown as TimelineEvent)
      .filter((e) => e.reveal_status !== "已揭示")
    if (unrevealed.length > 0) {
      lines.push("未完全揭示信息差：")
      for (const e of unrevealed) {
        lines.push(`- [${e.reveal_status}] 事实：${e.objective_fact}（读者已知：${e.reader_knowledge || "无"}）`)
      }
    }
  }
  return lines.length > 0 ? lines.join("\n") : undefined
}

function resolveSemanticProjection(
  category: XbSemanticCategory,
  ctx: XbVarContext,
): string | undefined {
  switch (category) {
    case "summary":
      return projectSummary(ctx)
    case "writing_style":
      return projectWritingStyle(ctx)
    case "character_patch":
      return projectCharacterPatch(ctx)
    case "relationship_progress":
      return projectRelationshipProgress(ctx)
    case "status_patch":
      return projectStatusPatch(ctx)
    case "plot_suggestion":
      return projectPlotSuggestion(ctx)
  }
}

function findMappingTarget(
  mappings: XbGetVarProjectMap,
  parsed: ParsedXbGetVarKey,
): XbGetVarMappingTarget | undefined {
  if (Object.prototype.hasOwnProperty.call(mappings, parsed.fullKey)) {
    return mappings[parsed.fullKey]
  }
  if (Object.prototype.hasOwnProperty.call(mappings, parsed.field)) {
    return mappings[parsed.field]
  }
  const lowerFull = parsed.fullKey.toLowerCase()
  const lowerField = parsed.field.toLowerCase()
  let fieldFallback: XbGetVarMappingTarget | undefined
  for (const [k, v] of Object.entries(mappings)) {
    const lk = k.toLowerCase()
    if (lk === lowerFull) return v
    if (lk === lowerField && fieldFallback === undefined) fieldFallback = v
  }
  return fieldFallback
}

function readSafeProjectFile(projectRoot: string | undefined, relativeOrPath: string): string | undefined {
  if (!projectRoot) return undefined
  const resolvedRoot = path.resolve(projectRoot)
  const resolvedTarget = path.resolve(resolvedRoot, relativeOrPath)
  const rel = path.relative(resolvedRoot, resolvedTarget)
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return undefined
  if (!fs.existsSync(resolvedTarget)) return undefined
  try {
    return fs.readFileSync(resolvedTarget, "utf-8").trim()
  } catch {
    return undefined
  }
}

function resolveProjectMappingTarget(
  target: XbGetVarMappingTarget,
  ctx: XbVarContext,
): string | undefined {
  if (typeof target === "string") {
    const trimmed = target.trim()
    if (!trimmed) return undefined
    if (trimmed.startsWith("literal:")) {
      return trimmed.slice("literal:".length)
    }
    if (trimmed.startsWith("file:")) {
      return readSafeProjectFile(ctx.projectRoot, trimmed.slice("file:".length).trim())
    }
    if (trimmed === "summary") {
      return projectSummary(ctx)
    }
    if (trimmed === "style" || trimmed === "writing_style") {
      return projectWritingStyle(ctx)
    }
    const varPath = trimmed.startsWith("variable:") ? trimmed.slice("variable:".length).trim() : trimmed
    const val = getVariableByPath(ctx.variables, varPath)
    if (val !== undefined) {
      return formatScalarOrJson(val)
    }
    const semantic = matchXbSemanticCategory(varPath)
    if (semantic) {
      return resolveSemanticProjection(semantic, ctx)
    }
    return undefined
  }

  switch (target.source) {
    case "literal":
      return target.value
    case "summary":
      return projectSummary(ctx)
    case "style":
      return projectWritingStyle(ctx)
    case "file":
      return readSafeProjectFile(ctx.projectRoot, target.path)
    case "semantic":
      return resolveSemanticProjection(target.category, ctx)
    case "variable": {
      const val = getVariableByPath(ctx.variables, target.path)
      return val !== undefined ? formatScalarOrJson(val) : undefined
    }
  }
}

/**
 * Resolves `{{xbgetvar::<any_namespace>.<field>}}` (or bare key) with detailed provenance:
 * 1. Explicit custom overrides (store + context)
 * 2. Project-level `.opentrope/xbgetvar-map.json` overrides (takes precedence over built-in semantic soft-links)
 * 3. Exact namespaced path in `variables`
 * 4. Semantic soft-link to live summaries / writing style / characters / relationships / status / commitments
 * 5. Direct field fallback in `variables` (including `stat_data.*`)
 */
export function resolveXbGetVarDetailed(
  keyOrMacro: string,
  ctx: XbVarContext,
): XbVarResolutionDetail {
  const parsed = parseXbGetVarExpression(keyOrMacro)

  const mergedOverrides: Record<string, string> = {
    ...(ctx.store ? ctx.store.getCustomOverrides() : {}),
    ...(ctx.customOverrides ?? {}),
  }

  // 1. Explicit custom override takes highest precedence
  const overrideVal = findOverride(mergedOverrides, parsed)
  if (overrideVal !== undefined) {
    return {
      ...parsed,
      source: "override",
      value: overrideVal,
    }
  }

  // 2. Project-level `.opentrope/xbgetvar-map.json` overrides (higher precedence than built-in semantic mappings)
  const effectiveProjectRoot =
    ctx.projectRoot ?? (ctx.store?.trackingDir ? path.dirname(ctx.store.trackingDir) : undefined)
  const projectMappings = ctx.projectMappings ?? loadProjectXbGetVarMap(effectiveProjectRoot)
  if (Object.keys(projectMappings).length > 0) {
    const target = findMappingTarget(projectMappings, parsed)
    if (target !== undefined) {
      const resolved = resolveProjectMappingTarget(target, {
        ...ctx,
        projectRoot: effectiveProjectRoot,
      })
      if (resolved !== undefined) {
        return {
          ...parsed,
          source: "override",
          value: resolved,
        }
      }
    }
  }

  // 2. Direct namespaced path in live variables (when namespace was supplied)
  if (parsed.namespace !== null) {
    const directNamespaced = getVariableByPath(ctx.variables, parsed.fullKey, { strict: true })
    if (directNamespaced !== undefined) {
      return {
        ...parsed,
        source: "variable",
        value: formatScalarOrJson(directNamespaced),
      }
    }
  }

  // 3. Semantic soft-link projection across arbitrary third-party namespaces
  const category = matchXbSemanticCategory(parsed.field)
  if (category) {
    const projected = resolveSemanticProjection(category, ctx)
    if (projected !== undefined) {
      return {
        ...parsed,
        source: "semantic-link",
        semanticCategory: category,
        value: projected,
      }
    }
  }

  // 4. Direct field fallback in variable tree (supporting stat_data.* bridge)
  const fieldVal = getVariableByPath(ctx.variables, parsed.field)
  if (fieldVal !== undefined) {
    return {
      ...parsed,
      source: "variable",
      value: formatScalarOrJson(fieldVal),
    }
  }

  return {
    ...parsed,
    source: "miss",
    ...(category ? { semanticCategory: category } : {}),
    value: undefined,
  }
}

/**
 * Convenience string resolver for `{{xbgetvar::<any_namespace>.<field>}}`.
 */
export function resolveXbGetVar(
  keyOrMacro: string,
  ctx: XbVarContext,
  fallback = "",
): string {
  const detail = resolveXbGetVarDetailed(keyOrMacro, ctx)
  return detail.value ?? fallback
}

export interface DiscoveredXbMacro {
  macro: string
  fullKey: string
  namespace: string | null
  field: string
  semanticCategory?: XbSemanticCategory
}

/**
 * Scans a preset or prompt template string for all `{{xbgetvar::...}}` macro references
 * and annotates each with its inferred semantic soft-link category.
 */
export function extractXbGetVarMacros(templateText: string): DiscoveredXbMacro[] {
  const results: DiscoveredXbMacro[] = []
  const seen = new Set<string>()
  XBGETVAR_MACRO_REGEX.lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = XBGETVAR_MACRO_REGEX.exec(templateText)) !== null) {
    const macro = match[0]
    const parsed = parseXbGetVarExpression(macro)
    if (seen.has(parsed.fullKey)) continue
    seen.add(parsed.fullKey)
    results.push({
      macro,
      fullKey: parsed.fullKey,
      namespace: parsed.namespace,
      field: parsed.field,
      semanticCategory: matchXbSemanticCategory(parsed.field),
    })
  }
  return results
}

export interface XbVarBridgeOptions {
  store?: StoryStateStore
  summaryEngine?: SummaryEngine
  branchId?: string
  variables?: VariableTree
  customOverrides?: Record<string, string>
  projectMappings?: XbGetVarProjectMap
  projectRoot?: string
  writingStyle?: string
  summaryMaxTokens?: number
}

export class XbVarBridge {
  private readonly store?: StoryStateStore
  private readonly summaryEngine?: SummaryEngine
  private readonly branchId: string
  private readonly staticVariables?: VariableTree
  private readonly overrides: Record<string, string>
  private readonly projectMappings?: XbGetVarProjectMap
  private readonly projectRoot?: string
  private readonly writingStyle?: string
  private readonly summaryMaxTokens: number

  constructor(options: XbVarBridgeOptions) {
    this.store = options.store
    this.summaryEngine = options.summaryEngine ?? (options.store ? new SummaryEngine(options.store) : undefined)
    this.branchId = options.branchId ?? MAIN_BRANCH_ID
    this.staticVariables = options.variables ? deepClone(options.variables) : undefined
    this.overrides = { ...(options.customOverrides ?? {}) }
    this.projectMappings = options.projectMappings ? { ...options.projectMappings } : undefined
    this.projectRoot = options.projectRoot
    this.writingStyle = options.writingStyle
    this.summaryMaxTokens = options.summaryMaxTokens ?? 1500
  }

  private buildContext(): XbVarContext {
    const variables = this.store
      ? this.store.getBranchHead(this.branchId).variables
      : (this.staticVariables ?? {})
    return {
      variables,
      customOverrides: this.overrides,
      projectMappings: this.projectMappings,
      projectRoot: this.projectRoot,
      store: this.store,
      summaryEngine: this.summaryEngine,
      branchId: this.branchId,
      summaryMaxTokens: this.summaryMaxTokens,
      writingStyle: this.writingStyle,
    }
  }

  public setOverride(key: string, value: string): void {
    this.overrides[key] = value
    this.store?.setCustomOverride(key, value)
  }

  public resolveDetailed(keyOrMacro: string): XbVarResolutionDetail {
    return resolveXbGetVarDetailed(keyOrMacro, this.buildContext())
  }

  public resolve(keyOrMacro: string, fallback?: string): string | undefined {
    const detail = this.resolveDetailed(keyOrMacro)
    return detail.value ?? fallback
  }

  public replaceAllMacros(templateText: string, fallback = ""): string {
    return templateText.replace(XBGETVAR_MACRO_REGEX, (fullMatch) => {
      return this.resolve(fullMatch, fallback) ?? fallback
    })
  }
}

export interface CreateVariableAccessorOptions {
  store?: StoryStateStore
  summaryEngine?: SummaryEngine
  branchId?: string
  customOverrides?: Record<string, string>
  projectMappings?: XbGetVarProjectMap
  projectRoot?: string
  writingStyle?: string
  summaryMaxTokens?: number
  /** Optional callback invoked whenever `setVar` mutates the working variable tree. */
  onMutate?: (updatedTree: VariableTree) => void
}

/**
 * Creates a `VariableAccessor` compatible with `@opentrope/tavern-compat` macro, STscript,
 * and QuickJS EJS runtimes (`getVar`, `setVar`, `getMessageVar`, `getXbVar`).
 */
export function createVariableAccessor(
  snapshotOrTree: TimelineNode | VariableTree,
  options: CreateVariableAccessorOptions = {},
): VariableAccessor & { getSnapshotTree(): VariableTree } {
  let workingTree: VariableTree =
    "variables" in snapshotOrTree &&
    "branchId" in snapshotOrTree &&
    isPlainObject(snapshotOrTree.variables)
      ? deepClone(snapshotOrTree.variables)
      : deepClone(snapshotOrTree as VariableTree)

  return {
    getVar(path: string, defaultVal?: unknown): unknown {
      return getVariableByPath(workingTree, path, { defaultValue: defaultVal })
    },

    setVar(path: string, val: unknown): void {
      workingTree = setVariableByPath(workingTree, path, toJsonValue(val))
      options.onMutate?.(deepClone(workingTree))
    },

    getMessageVar(path: string, defaultVal?: unknown): unknown {
      return getVariableByPath(workingTree, path, { defaultValue: defaultVal })
    },

    getXbVar(key: string): string | undefined {
      const detail = resolveXbGetVarDetailed(key, {
        variables: workingTree,
        store: options.store,
        summaryEngine: options.summaryEngine,
        branchId: options.branchId,
        customOverrides: options.customOverrides,
        projectMappings: options.projectMappings,
        projectRoot: options.projectRoot,
        writingStyle: options.writingStyle,
        summaryMaxTokens: options.summaryMaxTokens,
      })
      return detail.value
    },

    getSnapshotTree(): VariableTree {
      return deepClone(workingTree)
    },
  }
}
