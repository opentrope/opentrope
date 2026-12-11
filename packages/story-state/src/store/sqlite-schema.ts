/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * SQLite schema definitions and initialization for versioned CoW narrative state.
 */

import type { Database } from "bun:sqlite"

export const SCHEMA_VERSION = 1

const DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS schema_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS variable_blobs (
    hash TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS branches (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    head_snapshot_id TEXT NOT NULL,
    forked_from_snapshot_id TEXT,
    forked_from_branch_id TEXT,
    mode TEXT NOT NULL,
    status TEXT NOT NULL,
    metadata_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS snapshots (
    id TEXT PRIMARY KEY,
    branch_id TEXT NOT NULL,
    parent_id TEXT,
    kind TEXT NOT NULL,
    sequence INTEGER NOT NULL,
    chapter_number INTEGER,
    volume_number INTEGER,
    title TEXT,
    role TEXT,
    swipes_json TEXT NOT NULL,
    active_swipe_index INTEGER NOT NULL,
    variables_hash TEXT NOT NULL,
    patch_from_parent_json TEXT NOT NULL,
    metadata_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (variables_hash) REFERENCES variable_blobs(hash)
  )`,

  `CREATE INDEX IF NOT EXISTS idx_snapshots_branch_seq
    ON snapshots(branch_id, sequence)`,

  `CREATE INDEX IF NOT EXISTS idx_snapshots_parent
    ON snapshots(parent_id)`,

  `CREATE TABLE IF NOT EXISTS summaries (
    id TEXT PRIMARY KEY,
    branch_id TEXT NOT NULL,
    level TEXT NOT NULL,
    volume_number INTEGER,
    chapter_number INTEGER,
    from_chapter INTEGER,
    to_chapter INTEGER,
    from_floor INTEGER,
    to_floor INTEGER,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    key_facts_json TEXT NOT NULL,
    token_estimate INTEGER NOT NULL,
    source_snapshot_ids_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  `CREATE INDEX IF NOT EXISTS idx_summaries_branch_level
    ON summaries(branch_id, level, volume_number, chapter_number, to_floor)`,

  `CREATE TABLE IF NOT EXISTS custom_overrides (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
]

export function initializeDatabaseSchema(db: Database, isInMemory: boolean): void {
  if (!isInMemory) {
    db.exec("PRAGMA journal_mode = WAL;")
    db.exec("PRAGMA synchronous = NORMAL;")
  }
  db.exec("PRAGMA foreign_keys = ON;")

  db.transaction(() => {
    for (const stmt of DDL_STATEMENTS) {
      db.exec(stmt)
    }
    db.query(
      `INSERT INTO schema_meta (key, value) VALUES ('schema_version', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(String(SCHEMA_VERSION))
  })()
}
