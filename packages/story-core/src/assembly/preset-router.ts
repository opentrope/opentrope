/**
 * @opentrope/story-core — Multi-Provider `(provider_id, model_glob)` Concurrent Preset Router
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Resolves per-`(provider_id, model_glob)` bound SillyTavern Presets concurrently
 * when multiple subagents from different providers/models execute simultaneously
 * (e.g., `newapi/*gemini*` + `zhipu/*glm*` + `deepseek/*deepseek*`).
 *
 * Guarantees per-call snapshot isolation (returns fresh deep-cloned documents or
 * immutable cached originals) so concurrent subagent turns never cross-contaminate
 * sampling parameters, system-squash modes, or regex pipelines.
 */

import * as fs from "node:fs"
import * as path from "node:path"
import type {
  PresetBindingRule,
  PresetOverlayConfig,
  PresetRegexScript,
  PresetSamplingParams,
  TavernPresetDocument,
} from "../types.ts"
import { computeBindingSpecificity, matchGlob } from "./glob.ts"

export interface ResolvedPresetRoute {
  providerId: string
  modelId: string
  matchedRule: PresetBindingRule | null
  presetKey: string
  preset: TavernPresetDocument
  sampling: PresetSamplingParams
  regexScripts: PresetRegexScript[]
  overlay?: PresetOverlayConfig
  specificity: number
}

export interface PresetLoaderFn {
  (presetRef: string): Promise<TavernPresetDocument> | TavernPresetDocument
}

interface CacheEntry {
  mtimeMs: number | null
  document: TavernPresetDocument
}

export function extractPresetSampling(preset: TavernPresetDocument): PresetSamplingParams {
  return {
    temperature: typeof preset.temperature === "number" ? preset.temperature : undefined,
    top_p: typeof preset.top_p === "number" ? preset.top_p : undefined,
    top_k: typeof preset.top_k === "number" ? preset.top_k : undefined,
    min_p: typeof preset.min_p === "number" ? preset.min_p : undefined,
    frequency_penalty:
      typeof preset.frequency_penalty === "number" ? preset.frequency_penalty : undefined,
    presence_penalty:
      typeof preset.presence_penalty === "number" ? preset.presence_penalty : undefined,
    repetition_penalty:
      typeof preset.repetition_penalty === "number" ? preset.repetition_penalty : undefined,
    max_tokens:
      typeof preset.openai_max_tokens === "number" ? preset.openai_max_tokens : undefined,
    squash_system_messages:
      typeof preset.squash_system_messages === "boolean"
        ? preset.squash_system_messages
        : undefined,
    function_calling:
      typeof preset.function_calling === "boolean" ? preset.function_calling : undefined,
  }
}

export class ConcurrentPresetRouter {
  private readonly bindings: PresetBindingRule[]
  private readonly baseDir: string
  private readonly defaultPresetRef?: string
  private readonly customLoader?: PresetLoaderFn
  private readonly memoryRegistry = new Map<string, TavernPresetDocument>()
  private readonly fileCache = new Map<string, CacheEntry>()
  private readonly inflightLoads = new Map<string, Promise<TavernPresetDocument>>()

  constructor(options: {
    bindings?: PresetBindingRule[]
    baseDir?: string
    defaultPreset?: string
    loader?: PresetLoaderFn
    presets?: Record<string, TavernPresetDocument>
  } = {}) {
    this.bindings = [...(options.bindings ?? [])]
    this.baseDir = options.baseDir ?? process.cwd()
    this.defaultPresetRef = options.defaultPreset
    this.customLoader = options.loader
    if (options.presets) {
      for (const [key, doc] of Object.entries(options.presets)) {
        this.memoryRegistry.set(key, structuredClone(doc))
      }
    }
  }

  registerPreset(key: string, document: TavernPresetDocument): void {
    this.memoryRegistry.set(key, structuredClone(document))
  }

  addBinding(rule: PresetBindingRule): void {
    this.bindings.push({ ...rule })
  }

  /**
   * Synchronously picks the highest-specificity matching binding rule for `(providerId, modelId)`.
   */
  matchBinding(providerId: string, modelId: string): {
    rule: PresetBindingRule | null
    specificity: number
  } {
    let bestRule: PresetBindingRule | null = null
    let bestScore = -Infinity

    for (const rule of this.bindings) {
      if (rule.enabled === false) continue
      if (!matchGlob(rule.provider_id, providerId)) continue
      if (!matchGlob(rule.model_glob, modelId)) continue

      const score = computeBindingSpecificity(rule.provider_id, rule.model_glob, rule.priority ?? 0)
      if (score > bestScore) {
        bestScore = score
        bestRule = rule
      }
    }

    return {
      rule: bestRule,
      specificity: bestRule ? bestScore : -1,
    }
  }

  /**
   * Concurrently resolves and loads the bound Preset for `(providerId, modelId)`.
   * Deduplicates simultaneous disk loads for the same preset file and returns an
   * isolated deep clone so concurrent callers can apply independent Overlays safely.
   */
  async resolve(providerId: string, modelId: string): Promise<ResolvedPresetRoute | null> {
    const { rule, specificity } = this.matchBinding(providerId, modelId)
    const presetRef = rule?.preset ?? this.defaultPresetRef
    if (!presetRef) {
      return null
    }

    const baseDoc = await this.loadPresetCached(presetRef)
    const isolatedPreset = structuredClone(baseDoc)
    const regexScripts = Array.isArray(isolatedPreset.extensions?.regex_scripts)
      ? structuredClone(isolatedPreset.extensions.regex_scripts)
      : []

    return {
      providerId,
      modelId,
      matchedRule: rule ? { ...rule } : null,
      presetKey: presetRef,
      preset: isolatedPreset,
      sampling: extractPresetSampling(isolatedPreset),
      regexScripts,
      overlay: rule?.overlay ? structuredClone(rule.overlay) : undefined,
      specificity,
    }
  }

  /**
   * Convenience batch resolver for concurrent multi-subagent fan-out.
   */
  async resolveMany(
    targets: Array<{ providerId: string; modelId: string }>,
  ): Promise<Array<ResolvedPresetRoute | null>> {
    return Promise.all(targets.map((t) => this.resolve(t.providerId, t.modelId)))
  }

  private async loadPresetCached(presetRef: string): Promise<TavernPresetDocument> {
    const inMem = this.memoryRegistry.get(presetRef)
    if (inMem) {
      return inMem
    }

    if (this.customLoader) {
      const existingInflight = this.inflightLoads.get(presetRef)
      if (existingInflight) return existingInflight

      const promise = Promise.resolve(this.customLoader(presetRef)).then((doc) => {
        const snapshot = structuredClone(doc)
        this.fileCache.set(presetRef, { mtimeMs: null, document: snapshot })
        return snapshot
      })
      this.inflightLoads.set(presetRef, promise)
      try {
        return await promise
      } finally {
        this.inflightLoads.delete(presetRef)
      }
    }

    const resolvedPath = path.isAbsolute(presetRef)
      ? presetRef
      : path.resolve(this.baseDir, presetRef)

    const stat = await fs.promises.stat(resolvedPath)
    const cached = this.fileCache.get(resolvedPath)
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      return cached.document
    }

    const existingInflight = this.inflightLoads.get(resolvedPath)
    if (existingInflight) return existingInflight

    const loadPromise = fs.promises.readFile(resolvedPath, "utf-8").then((raw) => {
      const parsed = JSON.parse(raw) as TavernPresetDocument
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.prompts)) {
        throw new Error(`Invalid SillyTavern preset JSON at ${resolvedPath}: missing prompts[]`)
      }
      this.fileCache.set(resolvedPath, { mtimeMs: stat.mtimeMs, document: parsed })
      return parsed
    })

    this.inflightLoads.set(resolvedPath, loadPromise)
    try {
      return await loadPromise
    } finally {
      this.inflightLoads.delete(resolvedPath)
    }
  }

  clearCache(): void {
    this.fileCache.clear()
  }
}
