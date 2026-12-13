/**
 * @opentrope/story-core — Compiled-Binary Bundled Templates Slot
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Development and unit tests read `templates/oh-story/` directly from disk.
 * Compiled CLI release builds replace this module via `opentropeTemplatesPlugin`
 * in `packages/cli/script/build.ts` so standalone native binaries ship all 14
 * built-in skills, 7 subagent templates, genre packs, references, and overlays.
 */

export interface BundledTemplatesArchive {
  readonly encoding: "gzip-json-base64"
  readonly data: string
}

export const bundledTemplates: BundledTemplatesArchive | undefined = undefined
