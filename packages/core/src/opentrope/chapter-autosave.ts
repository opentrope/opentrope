export * as OpenTropeChapterAutoSave from "./chapter-autosave.js"

import fs from "node:fs"
import path from "node:path"
import { parse, type ParseError } from "jsonc-parser"
import {
  createTavernCompatBridge,
  formatNarrativeWriterAutoSaveReport,
  persistNarrativeWriterDraft,
  type PresetRegexScript,
  type TavernCompatBridge,
  type TavernPresetDocument,
} from "@opentrope/story-core"
import { parsePreset } from "@opentrope/tavern-compat"
import type { Job } from "../job.js"
import type { SessionSchema } from "../session/schema.js"
import { SubagentCompletion } from "../session/subagent-completion.js"
import {
  registry as OpenTropeHookRegistry,
  type SubagentCompletedContext,
  type SubagentCompletedResult,
} from "./hooks.js"
import { loadWorkspaceRuntimeAssets, openTropeEventHub } from "./service.js"
import { matchPresetBinding, type MergedOpenTropeConfig, type PresetBindingLike } from "./slots.js"

const NARRATIVE_WRITER_AGENT_ID = "narrative-writer"
const NARRATIVE_WRITER_DISPLAY_NAME = "Narrative Writer"

interface ProjectOpenTropeFallbackConfig {
  readonly hasOpenTropeBlock: boolean
  readonly streamToDiskEnabled: boolean
  readonly presetBindings: readonly PresetBindingLike[]
}

function readProjectConfigObject(directory: string): Record<string, unknown> | undefined {
  const candidates = [
    path.join(directory, "opentrope.json"),
    path.join(directory, "opentrope.jsonc"),
    path.join(directory, ".opentrope", "opentrope.json"),
    path.join(directory, ".opentrope", "opentrope.jsonc"),
  ]
  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue
    const raw = fs.readFileSync(filePath, "utf-8")
    if (!raw.trim()) continue
    const errors: ParseError[] = []
    const parsed: unknown = parse(raw, errors, { allowTrailingComma: true })
    if (errors.length === 0 && parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  }
  return undefined
}

function readProjectFallbackConfig(directory: string): ProjectOpenTropeFallbackConfig {
  const doc = readProjectConfigObject(directory)
  const ot = doc?.opentrope
  if (!ot || typeof ot !== "object" || Array.isArray(ot)) {
    return { hasOpenTropeBlock: false, streamToDiskEnabled: true, presetBindings: [] }
  }
  const otObj = ot as Record<string, unknown>
  const std =
    otObj.stream_to_disk && typeof otObj.stream_to_disk === "object" && !Array.isArray(otObj.stream_to_disk)
      ? (otObj.stream_to_disk as Record<string, unknown>)
      : undefined
  const streamToDiskEnabled = std?.enabled !== false
  const rawBindings = Array.isArray(otObj.preset_bindings) ? otObj.preset_bindings : []
  const presetBindings: PresetBindingLike[] = rawBindings.filter((item): item is PresetBindingLike => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false
    const rec = item as Record<string, unknown>
    return (
      typeof rec.provider_id === "string" &&
      typeof rec.model_glob === "string" &&
      typeof rec.preset === "string"
    )
  })
  return { hasOpenTropeBlock: true, streamToDiskEnabled, presetBindings }
}

export function isStoryWorkspaceForAutoSave(directory: string): boolean {
  if (!directory || !fs.existsSync(directory)) return false
  if (fs.existsSync(path.join(directory, "设定"))) return true
  if (fs.existsSync(path.join(directory, "正文"))) return true
  return readProjectFallbackConfig(directory).hasOpenTropeBlock
}

function resolveBoundPresetForAutoSave(
  directory: string,
  binding?: PresetBindingLike,
  fallbackDoc?: TavernPresetDocument,
): TavernPresetDocument | undefined {
  if (binding?.preset) {
    const abs = path.isAbsolute(binding.preset) ? binding.preset : path.resolve(directory, binding.preset)
    if (fs.existsSync(abs)) {
      try {
        return parsePreset(fs.readFileSync(abs, "utf-8")) as unknown as TavernPresetDocument
      } catch {
        // Fall through to workspace fallback preset
      }
    }
  }
  return fallbackDoc
}

function applyRegexOverrides(
  scripts: readonly PresetRegexScript[],
  overrides?: Readonly<Record<string, boolean>>,
): PresetRegexScript[] {
  if (!overrides || Object.keys(overrides).length === 0) {
    return scripts.map((script) => ({ ...script }))
  }
  return scripts.map((script, idx) => {
    const key = script.id || script.scriptName || `regex_${idx}`
    if (!Object.hasOwn(overrides, key)) return { ...script }
    return { ...script, disabled: !overrides[key] }
  })
}

export function runNarrativeWriterAutoSave(
  ctx: SubagentCompletedContext,
  options?: {
    readonly otConfig?: Pick<MergedOpenTropeConfig, "preset_bindings" | "stream_to_disk">
    readonly tavernCompat?: TavernCompatBridge
    readonly now?: Date
  },
): SubagentCompletedResult | undefined {
  if (ctx.status !== "completed") return undefined
  if (ctx.agentID !== NARRATIVE_WRITER_AGENT_ID) return undefined
  if (!ctx.directory || !fs.existsSync(ctx.directory)) return undefined

  const fallback = options?.otConfig ? undefined : readProjectFallbackConfig(ctx.directory)
  const streamEnabled = options?.otConfig
    ? options.otConfig.stream_to_disk.enabled !== false
    : (fallback?.streamToDiskEnabled ?? true)

  if (!streamEnabled) {
    return { handled: true, saved: false }
  }

  if (!isStoryWorkspaceForAutoSave(ctx.directory)) {
    return { handled: true, saved: false }
  }

  if (!ctx.output.trim() || ctx.output === SubagentCompletion.NO_TEXT) {
    return { handled: true, saved: false }
  }

  const bindings = options?.otConfig?.preset_bindings ?? fallback?.presetBindings ?? []
  const binding =
    ctx.providerID && ctx.modelID
      ? matchPresetBinding(bindings, ctx.providerID, ctx.modelID)
      : undefined

  const runtimeAssets = loadWorkspaceRuntimeAssets(ctx.directory, {
    mode: "write",
    bindingOverlay: binding?.overlay,
  })
  const presetDoc = resolveBoundPresetForAutoSave(ctx.directory, binding, runtimeAssets.preset)
  const presetRegexScripts = applyRegexOverrides(
    presetDoc?.extensions?.regex_scripts ?? [],
    runtimeAssets.overlayOverride?.regexOverrides,
  )
  const cardRegexScripts: PresetRegexScript[] =
    (runtimeAssets.characterCard?.data.extensions?.regex_scripts as PresetRegexScript[] | undefined) ?? []

  const saved = persistNarrativeWriterDraft({
    bookRoot: ctx.directory,
    rawOutput: ctx.output,
    presetRegexScripts,
    cardRegexScripts,
    tavernCompat: options?.tavernCompat ?? createTavernCompatBridge(),
    now: options?.now,
  })

  if (saved.saved) {
    openTropeEventHub.emit({
      type: "opentrope.outline.updated",
      dir: ctx.directory,
      reason: "chapter-autosaved",
      payload: {
        relativePath: saved.relativePath,
        chapterNumber: saved.chapterNumber,
        charCount: saved.charCount,
        ...(saved.relativeBackupPath ? { relativeBackupPath: saved.relativeBackupPath } : {}),
      },
    })

    return {
      handled: true,
      saved: true,
      appendReport: formatNarrativeWriterAutoSaveReport(saved),
      outputPath: saved.outputPath,
      relativePath: saved.relativePath,
      ...(saved.relativeBackupPath ? { relativeBackupPath: saved.relativeBackupPath } : {}),
      charCount: saved.charCount,
    }
  }

  return {
    handled: true,
    saved: false,
    ...(saved.reason === "empty_after_cleaning"
      ? { appendReport: formatNarrativeWriterAutoSaveReport(saved) }
      : {}),
  }
}

export function isNarrativeWriterCompletion(
  report: Pick<Job.SubagentOutboxReport, "recovery">,
  child?: Pick<SessionSchema.Info, "agent">,
): boolean {
  const childAgent = child?.agent ? String(child.agent).trim() : ""
  if (childAgent) return childAgent === NARRATIVE_WRITER_AGENT_ID
  return (
    report.recovery.agent === NARRATIVE_WRITER_AGENT_ID ||
    report.recovery.agent === NARRATIVE_WRITER_DISPLAY_NAME
  )
}

export async function enrichSubagentCompletionReport(
  report: Job.SubagentOutboxReport,
  child?: Pick<SessionSchema.Info, "agent" | "location" | "model">,
): Promise<Job.SubagentOutboxReport> {
  if (report.status !== "completed") return report
  if (!isNarrativeWriterCompletion(report, child)) return report
  if (!report.output || !report.output.trim() || report.output === SubagentCompletion.NO_TEXT) return report

  const directory = child?.location.directory ? String(child.location.directory) : undefined
  if (!directory) return report

  const ctx: SubagentCompletedContext = {
    childSessionID: String(report.recovery.childSessionID),
    parentSessionID: String(report.recovery.parentSessionID),
    agentID: NARRATIVE_WRITER_AGENT_ID,
    directory,
    ...(child?.model ? { providerID: String(child.model.providerID), modelID: String(child.model.id) } : {}),
    status: report.status,
    output: report.output,
  }

  const hookResult = await OpenTropeHookRegistry.runOnSubagentCompleted(ctx)
  const result = hookResult?.handled ? hookResult : runNarrativeWriterAutoSave(ctx)
  if (!result?.appendReport) return report

  return {
    ...report,
    output: `${report.output}\n\n${result.appendReport}`,
  }
}
