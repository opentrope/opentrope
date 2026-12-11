/**
 * @opentrope/story-core — Filesystem Write Guard (`plan` / `write` / `tavern`)
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Physically enforces mode-specific filesystem mutation boundaries:
 * - In `plan` mode: STRICTLY blocks any write/edit/delete/move/patch/shell
 *   mutation under `正文/`; explicitly permits `设定/`, `大纲/`, `.opentrope/`,
 *   `对标/`, and `参考资料/`.
 * - In `tavern` mode: protects `正文/` against accidental direct RP writes
 *   (only authorized promotion workflows may write to `正文/`); permits
 *   `追踪/branches/` and state snapshots.
 * - In `write` mode: permits full novel production under `正文/`, `设定/`,
 *   `大纲/`, and `追踪/`.
 */

import * as fs from "node:fs"
import * as path from "node:path"
import type { StoryMode } from "../types.ts"

export type GuardedOperation = "write" | "edit" | "delete" | "move" | "patch" | "shell"

export type WriteGuardErrorCode =
  | "PLAN_PROSE_WRITE_BLOCKED"
  | "TAVERN_PROSE_WRITE_BLOCKED"
  | "PATH_ESCAPE_BLOCKED"

export class WriteGuardError extends Error {
  readonly code: WriteGuardErrorCode
  readonly mode: StoryMode
  readonly targetPath: string
  readonly operation: GuardedOperation

  constructor(
    code: WriteGuardErrorCode,
    mode: StoryMode,
    targetPath: string,
    operation: GuardedOperation,
    message: string,
  ) {
    super(message)
    this.name = "WriteGuardError"
    this.code = code
    this.mode = mode
    this.targetPath = targetPath
    this.operation = operation
  }
}

export interface WriteGuardDecision {
  allowed: boolean
  code?: WriteGuardErrorCode
  reason: string
  resolvedPath: string
  relativeToBook: string
}

const PLAN_ALLOWED_TOP_DIRS = new Set([
  "设定",
  "大纲",
  ".opentrope",
  "对标",
  "参考资料",
  "拆文库",
  "扫榜",
  "封面",
])

function resolveWithExistingAncestorRealpath(targetPath: string): string {
  const abs = path.resolve(targetPath)
  try {
    return fs.realpathSync(abs)
  } catch {
    // Target does not exist yet: resolve the deepest existing ancestor so symlinks cannot bypass guard
    const trailingParts: string[] = []
    let cursor = abs
    while (true) {
      const parent = path.dirname(cursor)
      if (parent === cursor) {
        return abs
      }
      trailingParts.unshift(path.basename(cursor))
      cursor = parent
      try {
        const realAncestor = fs.realpathSync(cursor)
        return path.join(realAncestor, ...trailingParts)
      } catch {
        // continue climbing
      }
    }
  }
}

function normalizePosixRelative(bookRoot: string, candidatePath: string): {
  resolvedPath: string
  relativeToBook: string
  escapesRoot: boolean
} {
  const realRoot = resolveWithExistingAncestorRealpath(bookRoot)
  const rawAbs = path.isAbsolute(candidatePath)
    ? candidatePath
    : path.resolve(realRoot, candidatePath)
  const resolvedPath = resolveWithExistingAncestorRealpath(rawAbs)
  const rel = path.relative(realRoot, resolvedPath).split(path.sep).join("/")
  const escapesRoot = rel === ".." || rel.startsWith("../") || path.isAbsolute(rel)
  return { resolvedPath, relativeToBook: rel, escapesRoot }
}

function isUnderProseDirectory(relativePosix: string): boolean {
  return (
    relativePosix === "正文" ||
    relativePosix.startsWith("正文/") ||
    relativePosix === "正文.md"
  )
}

/**
 * Extracts target paths from unified/codex-style patch text (`*** Add/Update/Delete File:` and `*** Move to:`).
 */
export function extractPatchFileTargets(patchText: string): string[] {
  const targets = new Set<string>()
  const lines = patchText.split(/\r?\n/)
  for (const line of lines) {
    const m = line.match(/^\*\*\*\s+(?:Add|Update|Delete)\s+File:\s*(.+?)\s*$/)
    if (m && m[1]) targets.add(m[1].trim())
    const mv = line.match(/^\*\*\*\s+Move\s+to:\s*(.+?)\s*$/)
    if (mv && mv[1]) targets.add(mv[1].trim())
    const diffPlus = line.match(/^\+\+\+\s+(?:b\/)?(.+?)\s*$/)
    if (diffPlus && diffPlus[1] && diffPlus[1] !== "/dev/null") {
      targets.add(diffPlus[1].trim())
    }
  }
  return [...targets]
}

/**
 * Extracts potential filesystem mutation targets from a shell command string
 * (redirections `>`/`>>`, `tee`, `mv`, `cp`, `rm`, `touch`, `sed -i`, `install`).
 */
export function extractShellMutationTargets(command: string): string[] {
  const targets = new Set<string>()
  const stripQuotes = (s: string): string => s.replace(/^['"]|['"]$/g, "").trim()

  // Shell output redirections: > path, >> path, 1> path
  const redirRegex = /(?:^|[\s;|&])(?:\d*>>?)\s*(['"][^'"]+['"]|[^\s;|&><]+)/g
  let m: RegExpExecArray | null
  while ((m = redirRegex.exec(command)) !== null) {
    const candidate = stripQuotes(m[1])
    if (candidate && candidate !== "/dev/null") targets.add(candidate)
  }

  // Common file-mutating CLI utilities
  const cmdRegex =
    /(?:^|[;&|]\s*)(?:tee(?:\s+-[a-zA-Z]+)*|rm(?:\s+-[a-zA-Z]+)*|touch|mv(?:\s+-[a-zA-Z]+)*|cp(?:\s+-[a-zA-Z]+)*)\s+([^;&|\n]+)/g
  while ((m = cmdRegex.exec(command)) !== null) {
    const argString = m[1]
    const tokens = argString.match(/'[^']*'|"[^"]*"|\S+/g) ?? []
    for (const tok of tokens) {
      if (tok.startsWith("-")) continue
      const cleaned = stripQuotes(tok)
      if (cleaned) targets.add(cleaned)
    }
  }

  // Direct prose directory mention inside inline node/python/bun scripts writing files
  const prosePathLiteralRegex = /(['"])([^'"]*正文(?:\/[^'"]*)?)\1/g
  while ((m = prosePathLiteralRegex.exec(command)) !== null) {
    if (m[2]) targets.add(m[2])
  }

  return [...targets]
}

export class PlanWriteGuard {
  private readonly bookRoot: string
  private readonly allowOutsideBookRoot: boolean

  constructor(bookRoot: string, options?: { allowOutsideBookRoot?: boolean }) {
    this.bookRoot = bookRoot
    this.allowOutsideBookRoot = options?.allowOutsideBookRoot ?? false
  }

  evaluate(
    mode: StoryMode,
    targetPath: string,
    operation: GuardedOperation,
    options?: { authorizedPromotion?: boolean },
  ): WriteGuardDecision {
    const { resolvedPath, relativeToBook, escapesRoot } = normalizePosixRelative(
      this.bookRoot,
      targetPath,
    )

    if (escapesRoot && !this.allowOutsideBookRoot) {
      return {
        allowed: false,
        code: "PATH_ESCAPE_BLOCKED",
        reason: `Mutation target '${targetPath}' escapes active book root '${this.bookRoot}'`,
        resolvedPath,
        relativeToBook,
      }
    }

    if (mode === "plan") {
      if (isUnderProseDirectory(relativeToBook)) {
        return {
          allowed: false,
          code: "PLAN_PROSE_WRITE_BLOCKED",
          reason: `Blocked ${operation} to '${relativeToBook}': 'plan' mode strictly forbids mutations under 正文/. Switch to 'write' mode to draft or edit chapters.`,
          resolvedPath,
          relativeToBook,
        }
      }

      const topSegment = relativeToBook.split("/")[0]
      if (topSegment && PLAN_ALLOWED_TOP_DIRS.has(topSegment)) {
        return {
          allowed: true,
          reason: `Allowed ${operation} under '${topSegment}/' in 'plan' mode`,
          resolvedPath,
          relativeToBook,
        }
      }

      return {
        allowed: true,
        reason: `Allowed non-prose ${operation} to '${relativeToBook}' in 'plan' mode`,
        resolvedPath,
        relativeToBook,
      }
    }

    if (mode === "tavern") {
      if (isUnderProseDirectory(relativeToBook) && !options?.authorizedPromotion) {
        return {
          allowed: false,
          code: "TAVERN_PROSE_WRITE_BLOCKED",
          reason: `Blocked direct ${operation} to '${relativeToBook}' in 'tavern' mode. Use the 'polishFloorsToChapter' promotion workflow to publish tavern scenes into 正文/.`,
          resolvedPath,
          relativeToBook,
        }
      }

      return {
        allowed: true,
        reason: `Allowed ${operation} to '${relativeToBook}' in 'tavern' mode`,
        resolvedPath,
        relativeToBook,
      }
    }

    return {
      allowed: true,
      reason: `Allowed ${operation} to '${relativeToBook}' in 'write' mode`,
      resolvedPath,
      relativeToBook,
    }
  }

  assertAllowed(
    mode: StoryMode,
    targetPath: string,
    operation: GuardedOperation,
    options?: { authorizedPromotion?: boolean },
  ): WriteGuardDecision {
    const decision = this.evaluate(mode, targetPath, operation, options)
    if (!decision.allowed) {
      throw new WriteGuardError(
        decision.code ?? "PLAN_PROSE_WRITE_BLOCKED",
        mode,
        targetPath,
        operation,
        decision.reason,
      )
    }
    return decision
  }

  /**
   * Guards a host tool invocation (`write`, `edit`, `patch`, `shell`, `delete`, `move`).
   */
  guardToolInvocation(
    mode: StoryMode,
    toolName: string,
    input: Record<string, unknown>,
  ): WriteGuardDecision[] {
    const decisions: WriteGuardDecision[] = []
    const lowerTool = toolName.toLowerCase()

    if (lowerTool === "write" || lowerTool === "edit" || lowerTool === "delete") {
      const p =
        (typeof input.path === "string" && input.path) ||
        (typeof input.filePath === "string" && input.filePath) ||
        (typeof input.file_path === "string" && input.file_path) ||
        ""
      if (p) {
        decisions.push(this.assertAllowed(mode, p, lowerTool as GuardedOperation))
      }
    } else if (lowerTool === "move" || lowerTool === "rename") {
      for (const key of ["from", "source", "to", "destination", "target"]) {
        const val = input[key]
        if (typeof val === "string" && val.trim()) {
          decisions.push(this.assertAllowed(mode, val, "move"))
        }
      }
    } else if (lowerTool === "patch" || lowerTool === "apply_patch") {
      const patchText =
        (typeof input.patchText === "string" && input.patchText) ||
        (typeof input.patch === "string" && input.patch) ||
        ""
      for (const target of extractPatchFileTargets(patchText)) {
        decisions.push(this.assertAllowed(mode, target, "patch"))
      }
    } else if (lowerTool === "shell" || lowerTool === "bash") {
      const cmd = typeof input.command === "string" ? input.command : ""
      for (const target of extractShellMutationTargets(cmd)) {
        decisions.push(this.assertAllowed(mode, target, "shell"))
      }
    }

    return decisions
  }
}
