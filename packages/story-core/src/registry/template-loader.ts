/**
 * @opentrope/story-core — MIT Template Loader (Clean Separation from core TypeScript src/)
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Loads externalized methodology templates (agents, skills, genre-style packs)
 * from `packages/story-core/templates/oh-story/` without embedding third-party
 * prompt prose inside core TypeScript source code.
 */

import * as fs from "node:fs"
import * as path from "node:path"
import type { BookFormat, SkillName, SubagentName } from "../types.ts"
import { BUILTIN_SKILLS } from "./skills.ts"
import { BUILTIN_SUBAGENTS } from "./subagents.ts"

export interface TemplateLoadResult {
  path: string
  content: string
  attribution: "oh-story-claudecode (MIT)"
}

export class TemplateLoader {
  private readonly templateRoot: string
  private readonly cache = new Map<string, string>()

  constructor(templateRoot?: string) {
    this.templateRoot =
      templateRoot ?? path.resolve(import.meta.dir, "../../templates/oh-story")
  }

  getRoot(): string {
    return this.templateRoot
  }

  loadRelative(relativePath: string): TemplateLoadResult {
    const safeRel = relativePath.replace(/^\/+/, "")
    const resolved = path.resolve(this.templateRoot, safeRel)
    if (!resolved.startsWith(this.templateRoot)) {
      throw new Error(`Template path escapes template root: ${relativePath}`)
    }
    const cached = this.cache.get(resolved)
    if (cached !== undefined) {
      return {
        path: resolved,
        content: cached,
        attribution: "oh-story-claudecode (MIT)",
      }
    }
    if (!fs.existsSync(resolved)) {
      throw new Error(`Template file not found: ${resolved}`)
    }
    const content = fs.readFileSync(resolved, "utf-8")
    this.cache.set(resolved, content)
    return {
      path: resolved,
      content,
      attribution: "oh-story-claudecode (MIT)",
    }
  }

  loadSubagentTemplate(name: SubagentName): TemplateLoadResult {
    return this.loadRelative(BUILTIN_SUBAGENTS[name].templateRelativePath)
  }

  loadSkillTemplate(name: SkillName): TemplateLoadResult {
    return this.loadRelative(BUILTIN_SKILLS[name].templateRelativePath)
  }

  loadGenrePack(format: BookFormat, genreName: string): TemplateLoadResult {
    const folder = format === "long" ? "genre-styles/long" : "genre-styles/short"
    const fallback = format === "long" ? "通用长篇.md" : "通用短篇.md"
    const fileName = genreName.endsWith(".md") ? genreName : `${genreName}.md`
    const candidate = path.join(this.templateRoot, folder, fileName)
    if (fs.existsSync(candidate)) {
      return this.loadRelative(path.join(folder, fileName))
    }
    return this.loadRelative(path.join(folder, fallback))
  }

  listAvailableTemplates(): {
    agents: string[]
    skills: string[]
    longGenres: string[]
    shortGenres: string[]
  } {
    const readDirSafe = (sub: string): string[] => {
      const target = path.join(this.templateRoot, sub)
      if (!fs.existsSync(target)) return []
      return fs
        .readdirSync(target)
        .filter((f) => f.endsWith(".md"))
        .sort()
    }
    return {
      agents: readDirSafe("agents"),
      skills: readDirSafe("skills"),
      longGenres: readDirSafe("genre-styles/long"),
      shortGenres: readDirSafe("genre-styles/short"),
    }
  }

  clearCache(): void {
    this.cache.clear()
  }
}
