/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Store module barrel exports.
 */

export {
  atomicWriteFile,
  renderContextMarkdown,
  renderSummariesMarkdown,
  syncDerivedFiles,
  type DerivedFilePaths,
  type DerivedSyncPayload,
} from "./fs-sync.ts"

export { initializeDatabaseSchema, SCHEMA_VERSION } from "./sqlite-schema.ts"

export {
  MAIN_BRANCH_ID,
  MAIN_BRANCH_NAME,
  StoryStateStore,
  type InsertSnapshotRecord,
  type StoryStateStoreOptions,
  type UpsertSummaryInput,
} from "./story-state-store.ts"
