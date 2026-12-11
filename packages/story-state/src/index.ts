/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Unified Narrative State & Memory Engine:
 * - Versioned SQLite + atomic JSON/Markdown derived views (`store/`)
 * - Dynamic variable tree, MVU `[initvar]`, RFC 6902 JSON Patch, inline extractors (`variables/`)
 * - Copy-on-Write Snapshot DAG, floor/swipe logs, branching & 3-way merge (`branches/`)
 * - Adaptive dual-track settlement (`settlement/`) & hierarchical plot summaries (`summary/`)
 * - `xbgetvar` semantic soft-linker & WorldInfo pre-scan projector (`bridge/`)
 */

export const PACKAGE_NAME = "@opentrope/story-state" as const

export * from "./types.ts"
export * from "./variables/index.ts"
export * from "./store/index.ts"
export * from "./branches/index.ts"
export * from "./summary/index.ts"
export * from "./settlement/index.ts"
export * from "./bridge/index.ts"
