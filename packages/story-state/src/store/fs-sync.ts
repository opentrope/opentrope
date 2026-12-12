/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Atomic filesystem synchronization for variables.current.json, summaries.md, 上下文.md, and branch archives.
 */

import { randomBytes } from "node:crypto"
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, unlinkSync, writeSync } from "node:fs"
import { dirname, join } from "node:path"
import type {
  BranchRecord,
  CharacterRelationship,
  CharacterStateRecord,
  ForeshadowingItem,
  NarrativePosition,
  PlotSummaryRecord,
  TimelineEvent,
  VariableTree,
} from "../types.ts"
import { isPlainObject } from "../variables/clone.ts"

/**
 * Atomically writes UTF-8 text to disk using a unique sibling temp file and rename.
 * Set `fsync: false` for regenerable derived views whose durable source of truth is SQLite,
 * avoiding repeated synchronous disk barriers on virtualized Linux filesystems.
 */
export function atomicWriteFile(filePath: string, content: string, options?: { fsync?: boolean }): void {
  const dir = dirname(filePath)
  mkdirSync(dir, { recursive: true })
  const suffix = `${process.pid}.${randomBytes(6).toString("hex")}`
  const tempPath = `${filePath}.tmp.${suffix}`
  let fd: number | null = null

  try {
    fd = openSync(tempPath, "w", 0o644)
    writeSync(fd, content, 0, "utf8")
    if (options?.fsync ?? true) {
      fsyncSync(fd)
    }
    closeSync(fd)
    fd = null
    renameSync(tempPath, filePath)
  } catch (err) {
    if (fd !== null) {
      try {
        closeSync(fd)
      } catch {
        // Ignore close errors during cleanup
      }
    }
    try {
      unlinkSync(tempPath)
    } catch {
      // Ignore cleanup errors
    }
    throw err
  }
}

export function renderSummariesMarkdown(
  summaries: readonly PlotSummaryRecord[],
  options?: { branchName?: string; updatedAt?: string },
): string {
  const lines: string[] = [
    "# 剧情分层总结（自动派生）",
    "",
    `> 分支：\`${options?.branchName ?? "main"}\` | 更新时间：${options?.updatedAt ?? new Date().toISOString()}`,
    "",
  ]

  const volumes = summaries
    .filter((s) => s.level === "volume")
    .sort((a, b) => (a.volumeNumber ?? 0) - (b.volumeNumber ?? 0))
  const chapters = summaries
    .filter((s) => s.level === "chapter")
    .sort((a, b) => (a.chapterNumber ?? 0) - (b.chapterNumber ?? 0))
  const micros = summaries
    .filter((s) => s.level === "floor_micro")
    .sort((a, b) => (a.fromFloor ?? 0) - (b.fromFloor ?? 0))

  if (volumes.length === 0 && chapters.length === 0 && micros.length === 0) {
    lines.push("_尚无已记录的剧情总结。_")
    lines.push("")
    return lines.join("\n")
  }

  if (volumes.length > 0) {
    lines.push("## 全卷记忆摘要")
    lines.push("")
    for (const vol of volumes) {
      const range =
        vol.fromChapter !== null && vol.toChapter !== null ? `（第 ${vol.fromChapter}–${vol.toChapter} 章）` : ""
      lines.push(`### 第 ${vol.volumeNumber ?? "?"} 卷：${vol.title}${range}`)
      lines.push("")
      lines.push(vol.content.trim())
      if (vol.keyFacts.length > 0) {
        lines.push("")
        for (const fact of vol.keyFacts) {
          lines.push(`- ${fact}`)
        }
      }
      lines.push("")
    }
  }

  if (chapters.length > 0) {
    lines.push("## 逐章剧情摘要")
    lines.push("")
    for (const ch of chapters) {
      const chLabel = ch.chapterNumber !== null ? `第 ${ch.chapterNumber} 章` : ch.title
      lines.push(`### ${chLabel}：${ch.title}`)
      lines.push("")
      lines.push(ch.content.trim())
      if (ch.keyFacts.length > 0) {
        lines.push("")
        for (const fact of ch.keyFacts) {
          lines.push(`- ${fact}`)
        }
      }
      lines.push("")
    }
  }

  if (micros.length > 0) {
    lines.push("## 剧场楼层分段摘要")
    lines.push("")
    for (const micro of micros) {
      const range =
        micro.fromFloor !== null && micro.toFloor !== null ? `[楼层 #${micro.fromFloor}–#${micro.toFloor}] ` : ""
      lines.push(`### ${range}${micro.title}`)
      lines.push("")
      lines.push(micro.content.trim())
      if (micro.keyFacts.length > 0) {
        lines.push("")
        for (const fact of micro.keyFacts) {
          lines.push(`- ${fact}`)
        }
      }
      lines.push("")
    }
  }

  return lines.join("\n")
}

function formatRelationshipEntry(key: string, rel: string | CharacterRelationship): string {
  if (typeof rel === "string") {
    return `${key}: ${rel}`
  }
  const parts = [`${rel.target || key}（${rel.relation}）`]
  if (rel.affinity !== undefined) parts.push(`好感 ${rel.affinity}`)
  if (rel.tension) parts.push(`张力：${rel.tension}`)
  if (rel.notes) parts.push(rel.notes)
  return parts.join(" · ")
}

export function renderContextMarkdown(
  variables: VariableTree,
  summaries: readonly PlotSummaryRecord[],
  branch: BranchRecord,
  options?: { updatedAt?: string },
): string {
  const updatedAt = options?.updatedAt ?? new Date().toISOString()
  const lines: string[] = [
    "# 当前叙事上下文面板（自动派生）",
    "",
    `> 分支：\`${branch.name}\`（${branch.mode}） | 快照：\`${branch.headSnapshotId}\` | 更新时间：${updatedAt}`,
    "",
  ]

  // 1. Narrative Position
  const pos = isPlainObject(variables.position) ? (variables.position as unknown as Partial<NarrativePosition>) : null
  if (pos) {
    lines.push("## 一、当前叙事坐标")
    lines.push("")
    lines.push(`- **卷 / 章**：第 ${pos.volume ?? 1} 卷 · 第 ${pos.chapter ?? 0} 章`)
    if (pos.story_time) lines.push(`- **故事时间**：${pos.story_time}`)
    if (pos.scene) lines.push(`- **当前场景**：${pos.scene}`)
    lines.push("")
  }

  // 2. Characters
  if (isPlainObject(variables.characters) && Object.keys(variables.characters).length > 0) {
    lines.push("## 二、活跃角色状态")
    lines.push("")
    for (const [name, rawChar] of Object.entries(variables.characters)) {
      if (!isPlainObject(rawChar)) continue
      const ch = rawChar as unknown as Partial<CharacterStateRecord>
      lines.push(`### ${name}${ch.identity ? `（${ch.identity}）` : ""}`)
      if (ch.location) lines.push(`- **位置**：${ch.location}`)
      if (ch.state) lines.push(`- **当前状态**：${ch.state}`)
      if (ch.goal) lines.push(`- **当前目标**：${ch.goal}`)
      if (Array.isArray(ch.resources) && ch.resources.length > 0) {
        lines.push(`- **资产/道具**：${ch.resources.join("、")}`)
      }
      if (isPlainObject(ch.relationships) && Object.keys(ch.relationships).length > 0) {
        const rels = Object.entries(ch.relationships).map(([rk, rv]) =>
          formatRelationshipEntry(rk, rv as string | CharacterRelationship),
        )
        lines.push(`- **关系账本**：${rels.join("；")}`)
      }
      if (Array.isArray(ch.knowledge) && ch.knowledge.length > 0) {
        lines.push(`- **已知情报**：${ch.knowledge.join("；")}`)
      }
      lines.push("")
    }
  }

  // 3. Foreshadowing
  if (Array.isArray(variables.foreshadowing) && variables.foreshadowing.length > 0) {
    lines.push("## 三、伏笔生命周期追踪")
    lines.push("")
    const items = variables.foreshadowing.filter(isPlainObject) as unknown as ForeshadowingItem[]
    const active = items.filter((f) => f.status !== "已回收")
    const resolved = items.filter((f) => f.status === "已回收")

    if (active.length > 0) {
      lines.push("### 活跃伏笔（未回收）")
      for (const f of active) {
        const plan = f.planned_chapter ? ` -> 预计第 ${f.planned_chapter} 章` : ""
        lines.push(`- [${f.status}] \`${f.id}\`（第 ${f.planted_chapter} 章埋设${plan}）：${f.summary}`)
      }
      lines.push("")
    }
    if (resolved.length > 0) {
      lines.push("### 已回收伏笔")
      for (const f of resolved) {
        lines.push(`- [已回收] \`${f.id}\`：${f.summary}`)
      }
      lines.push("")
    }
  }

  // 4. Timeline Events & Reader Information Gap
  if (Array.isArray(variables.timeline_events) && variables.timeline_events.length > 0) {
    lines.push("## 四、时间线与读者信息差")
    lines.push("")
    const events = variables.timeline_events.filter(isPlainObject) as unknown as TimelineEvent[]
    for (const ev of events) {
      lines.push(`- [${ev.reveal_status}] \`${ev.id}\``)
      lines.push(`  - 客观事实：${ev.objective_fact}`)
      lines.push(`  - 读者已知：${ev.reader_knowledge || "（尚未揭示）"}`)
    }
    lines.push("")
  }

  // 5. Long-term Constraints & Next Chapter Commitments
  const constraints = Array.isArray(variables.long_term_constraints) ? variables.long_term_constraints.map(String) : []
  const commitments = Array.isArray(variables.next_chapter_commitments)
    ? variables.next_chapter_commitments.map(String)
    : []

  if (constraints.length > 0 || commitments.length > 0) {
    lines.push("## 五、长期约束与下章承诺")
    lines.push("")
    if (constraints.length > 0) {
      lines.push("### 长期约束")
      for (const c of constraints) {
        lines.push(`- ${c}`)
      }
      lines.push("")
    }
    if (commitments.length > 0) {
      lines.push("### 下章承诺")
      for (const c of commitments) {
        lines.push(`- ${c}`)
      }
      lines.push("")
    }
  }

  // 6. Custom MVU stat_data Snapshot (for imported Tavern Variable Cards)
  if (isPlainObject(variables.stat_data) && Object.keys(variables.stat_data).length > 0) {
    lines.push("## 六、动态变量树（stat_data）")
    lines.push("")
    lines.push("```json")
    lines.push(JSON.stringify(variables.stat_data, null, 2))
    lines.push("```")
    lines.push("")
  }

  // 7. Recent Summary Highlight
  const latestChapter = [...summaries]
    .filter((s) => s.level === "chapter")
    .sort((a, b) => (b.chapterNumber ?? 0) - (a.chapterNumber ?? 0))[0]
  if (latestChapter) {
    lines.push("## 最近章节回顾")
    lines.push("")
    lines.push(`**第 ${latestChapter.chapterNumber ?? "?"} 章：${latestChapter.title}**`)
    lines.push("")
    lines.push(latestChapter.content.trim())
    lines.push("")
  }

  return lines.join("\n")
}

export interface DerivedSyncPayload {
  trackingDir: string
  mainBranch: BranchRecord
  mainVariables: VariableTree
  mainSummaries: readonly PlotSummaryRecord[]
  nonMainBranches?: Array<{ branch: BranchRecord; headVariables: VariableTree }>
}

export interface DerivedFilePaths {
  variablesJsonPath: string
  summariesMdPath: string
  contextMdPath: string
  branchFiles: string[]
}

function sanitizeBranchFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9_\u4e00-\u9fff-]/g, "_")
}

/**
 * Atomically writes `variables.current.json`, `summaries.md`, `上下文.md`, and
 * optional branch snapshots under `追踪/branches/`.
 */
export function syncDerivedFiles(payload: DerivedSyncPayload): DerivedFilePaths {
  const { trackingDir, mainBranch, mainVariables, mainSummaries, nonMainBranches } = payload
  const now = new Date().toISOString()

  const variablesJsonPath = join(trackingDir, "variables.current.json")
  const summariesMdPath = join(trackingDir, "summaries.md")
  const contextMdPath = join(trackingDir, "上下文.md")

  // Derived views are regenerated from SQLite (`state.db` WAL is the durable source of truth);
  // temp-file + rename keeps readers atomic without blocking on repeated fsync barriers.
  const derivedWriteOptions = { fsync: false }

  atomicWriteFile(variablesJsonPath, `${JSON.stringify(mainVariables, null, 2)}\n`, derivedWriteOptions)
  atomicWriteFile(
    summariesMdPath,
    renderSummariesMarkdown(mainSummaries, { branchName: mainBranch.name, updatedAt: now }),
    derivedWriteOptions,
  )
  atomicWriteFile(
    contextMdPath,
    renderContextMarkdown(mainVariables, mainSummaries, mainBranch, { updatedAt: now }),
    derivedWriteOptions,
  )

  const branchFiles: string[] = []
  if (nonMainBranches && nonMainBranches.length > 0) {
    const branchesDir = join(trackingDir, "branches")
    mkdirSync(branchesDir, { recursive: true })
    for (const entry of nonMainBranches) {
      const safeName = sanitizeBranchFilename(entry.branch.name)
      const branchFile = join(branchesDir, `${safeName}.json`)
      atomicWriteFile(
        branchFile,
        `${JSON.stringify(
          {
            branch: entry.branch,
            variables: entry.headVariables,
            syncedAt: now,
          },
          null,
          2,
        )}\n`,
        derivedWriteOptions,
      )
      branchFiles.push(branchFile)
    }
  }

  return {
    variablesJsonPath,
    summariesMdPath,
    contextMdPath,
    branchFiles,
  }
}
