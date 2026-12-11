/**
 * @opentrope/story-core
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * OpenTrope 3-mode orchestrator (`plan` / `write` / `tavern`), multi-provider
 * `(provider_id, model_glob)` concurrent preset router, scoped prompt assembly
 * guard, non-destructive Dual-Mode Overlay filter, `Stream-to-Disk` creative
 * execution pipeline, flywheel workflows (dual-layer analyze exporter,
 * short-story slim mode, SillyTavern `.jsonl`/`.txt` chat importer), and
 * built-in 7 subagent / 14 skill registries.
 */

export const PACKAGE_NAME = "@opentrope/story-core" as const

export * from "./types.ts"
export * from "./registry/index.ts"
export * from "./assembly/index.ts"
export * from "./pipeline/index.ts"
export * from "./modes/index.ts"
export * from "./workflows/index.ts"
export * from "./adapters/index.ts"
export * from "./tools/index.ts"
