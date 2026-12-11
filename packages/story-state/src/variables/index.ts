/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Dynamic variable engine barrel exports.
 */

export {
  assertSafeKey,
  canonicalJson,
  deepClone,
  deepEqual,
  hashVariableTree,
  isPlainObject,
  toJsonValue,
} from "./clone.ts"

export {
  deleteVariableByPath,
  dotPathToJsonPointer,
  encodeJsonPointer,
  escapePointerToken,
  flattenVariablePaths,
  formatVariablePath,
  getVariableByPath,
  hasVariablePath,
  parseJsonPointer,
  parseVariablePath,
  setVariableByPath,
  unescapePointerToken,
  type FlattenedVariableEntry,
  type PathLookupOptions,
  type PathSegment,
} from "./path.ts"

export {
  applyJsonPatch,
  diffVariableTrees,
  tryApplyJsonPatch,
  type TryApplyPatchResult,
} from "./patch.ts"

export {
  extractInitVarFromEntries,
  parseInitVar,
  parseSimpleYaml,
  sanitizeRelaxedJson,
  type LorebookInitEntry,
  type ParseInitVarOptions,
} from "./initvar.ts"

export { extractInlinePatches } from "./extractor.ts"

export {
  createDefaultNovelSchema,
  createForeshadowingItem,
  createTimelineEvent,
  ensureNovelSchemaDefaults,
  validateNovelState,
  type DefaultNovelInitOptions,
} from "./schema.ts"
