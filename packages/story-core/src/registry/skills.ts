/**
 * @opentrope/story-core — Built-in 14 Writing Skills Registry & Intent Router
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Maps OpenTrope's 14 refactored writing skills, their Tavern scope gate
 * eligibility, applicable book formats, default primary mode, and template paths.
 */

import type { BookFormat, SkillName, StoryMode } from "../types.ts"

export interface SkillDefinition {
  name: SkillName
  displayName: string
  defaultMode: StoryMode
  formats: BookFormat[]
  /**
   * True ONLY for main-session writing orchestration skills that should trigger
   * Tavern Preset + World Info + Variable assembly (`story`, `story-long-write`).
   * `story-short-write` stays intentionally lean (false) with zero tavern overhead.
   */
  activatesTavernScope: boolean
  triggers: string[]
  summary: string
  templateRelativePath: string
}

export const BUILTIN_SKILLS: Readonly<Record<SkillName, SkillDefinition>> = Object.freeze({
  story: {
    name: "story",
    displayName: "Story Toolbox Router",
    defaultMode: "plan",
    formats: ["long", "short"],
    activatesTavernScope: true,
    triggers: ["/story", "/网文", "我想写小说", "切换书目", "查进度"],
    summary: "Main router dispatching writing, analysis, review, import, and tavern rehearsal workflows.",
    templateRelativePath: "skills/story.md",
  },
  "story-long-write": {
    name: "story-long-write",
    displayName: "Long-Form Novel Writing",
    defaultMode: "write",
    formats: ["long"],
    activatesTavernScope: true,
    triggers: ["/story-long-write", "/写长篇", "开书", "写大纲", "出卷纲", "补细纲", "日更", "续写", "写第"],
    summary: "End-to-end serialized web-novel planning, Stream-to-Disk chapter drafting, revision, and state tracking.",
    templateRelativePath: "skills/story-long-write.md",
  },
  "story-short-write": {
    name: "story-short-write",
    displayName: "Short-Story Slim Writing",
    defaultMode: "write",
    formats: ["short"],
    activatesTavernScope: false,
    triggers: ["/story-short-write", "/写短篇", "写一篇短篇", "写个盐言故事", "短故事"],
    summary: "Lean 3-file commercial short-story pipeline (设定.md / 小节大纲.md / 正文.md) with zero tavern overhead.",
    templateRelativePath: "skills/story-short-write.md",
  },
  "story-long-analyze": {
    name: "story-long-analyze",
    displayName: "Long-Form Analysis & Dual-Layer Tavern Export",
    defaultMode: "plan",
    formats: ["long"],
    activatesTavernScope: false,
    triggers: ["/story-long-analyze", "/长篇拆文", "拆这本书", "黄金三章", "长篇拆文"],
    summary: "Deconstructs reference novels and exports dual-layer playable cards + anonymized archetypes under 拆文库/{书名}/tavern/.",
    templateRelativePath: "skills/story-long-analyze.md",
  },
  "story-short-analyze": {
    name: "story-short-analyze",
    displayName: "Short-Story Analysis",
    defaultMode: "plan",
    formats: ["short"],
    activatesTavernScope: false,
    triggers: ["/story-short-analyze", "/短篇拆文", "拆短篇", "分析这篇短篇"],
    summary: "Analyzes commercial short stories with optional opt-in Tavern card export toggle.",
    templateRelativePath: "skills/story-short-analyze.md",
  },
  "story-long-scan": {
    name: "story-long-scan",
    displayName: "Long-Form Market Trend Scan",
    defaultMode: "plan",
    formats: ["long"],
    activatesTavernScope: false,
    triggers: ["/story-long-scan", "/长篇扫榜", "长篇什么火", "起点排行", "番茄排行"],
    summary: "Analyzes serialized novel platform rankings to surface market trends and viable tropes.",
    templateRelativePath: "skills/story-long-scan.md",
  },
  "story-short-scan": {
    name: "story-short-scan",
    displayName: "Short-Story Market Trend Scan",
    defaultMode: "plan",
    formats: ["short"],
    activatesTavernScope: false,
    triggers: ["/story-short-scan", "/短篇扫榜", "短篇什么火", "知乎故事排行", "番茄短故事排行"],
    summary: "Tracks commercial short-story market trends across Zhihu, Fanqie, Qimao, Heiyan, and Dianzhong.",
    templateRelativePath: "skills/story-short-scan.md",
  },
  "story-import": {
    name: "story-import",
    displayName: "Novel & SillyTavern Chat Importer",
    defaultMode: "plan",
    formats: ["long", "short"],
    activatesTavernScope: false,
    triggers: ["/story-import", "导入小说", "导入酒馆聊天", "反向解析", "把我的书导进来"],
    summary: "Imports existing manuscripts or SillyTavern .jsonl/.txt chat exports into resumable OpenTrope projects.",
    templateRelativePath: "skills/story-import.md",
  },
  "story-review": {
    name: "story-review",
    displayName: "Multi-Perspective Adversarial Review",
    defaultMode: "write",
    formats: ["long", "short"],
    activatesTavernScope: false,
    triggers: ["/story-review", "/审查", "审查一下", "帮我审一下", "审稿"],
    summary: "Dispatches adversarial review across structure, character, prose, and factual consistency (full/lean/solo).",
    templateRelativePath: "skills/story-review.md",
  },
  "story-deslop": {
    name: "story-deslop",
    displayName: "3-Layer Narrative Deslopping",
    defaultMode: "write",
    formats: ["long", "short"],
    activatesTavernScope: false,
    triggers: ["/story-deslop", "/去AI味", "去AI味", "这篇太AI了"],
    summary: "Diagnoses and repairs AI-isms across expression, craft, and narrative causality while preserving voice.",
    templateRelativePath: "skills/story-deslop.md",
  },
  "story-cover": {
    name: "story-cover",
    displayName: "Cover Prompt & Image Designer",
    defaultMode: "plan",
    formats: ["long", "short"],
    activatesTavernScope: false,
    triggers: ["/story-cover", "/封面", "帮我做个封面", "封面提示词"],
    summary: "Designs genre-matched book cover prompts and platform-aspect artwork exports.",
    templateRelativePath: "skills/story-cover.md",
  },
  "story-publish": {
    name: "story-publish",
    displayName: "Platform Publishing Sheet Builder",
    defaultMode: "plan",
    formats: ["long", "short"],
    activatesTavernScope: false,
    triggers: ["/story-publish", "/发布资料", "建书表单", "建书资料", "上架准备"],
    summary: "Prepares structured publishing sheets (title, pen name, tags, blurb) validated against platform rules.",
    templateRelativePath: "skills/story-publish.md",
  },
  "story-setup": {
    name: "story-setup",
    displayName: "OpenTrope Project Setup",
    defaultMode: "plan",
    formats: ["long", "short"],
    activatesTavernScope: false,
    triggers: ["/story-setup", "准备写书", "配置写作项目", "检查写作环境"],
    summary: "Initializes .opentrope/ configuration, 3-tier model slots, preset bindings, and book workspaces.",
    templateRelativePath: "skills/story-setup.md",
  },
  "browser-cdp": {
    name: "browser-cdp",
    displayName: "Chrome CDP Session Helper",
    defaultMode: "plan",
    formats: ["long", "short"],
    activatesTavernScope: false,
    triggers: ["/browser-cdp", "浏览器操作", "Chrome CDP"],
    summary: "Optional browser session helper for ranking data acquisition and factual research.",
    templateRelativePath: "skills/browser-cdp.md",
  },
} satisfies Record<SkillName, SkillDefinition>)

export const TAVERN_SCOPE_SKILLS: ReadonlySet<SkillName> = new Set([
  "story",
  "story-long-write",
])

export function getSkillDefinition(name: SkillName): SkillDefinition {
  return BUILTIN_SKILLS[name]
}

export function listSkillDefinitions(): SkillDefinition[] {
  return Object.values(BUILTIN_SKILLS)
}

export function isTavernScopeSkill(name: string | undefined): name is SkillName {
  return typeof name === "string" && TAVERN_SCOPE_SKILLS.has(name as SkillName)
}

/**
 * Deterministic intent router mapping raw user prompts or slash commands to a SkillName.
 */
export function routeSkillIntent(userInput: string): SkillName | null {
  const normalized = userInput.trim()
  if (!normalized) return null

  const lower = normalized.toLowerCase()
  const skills = listSkillDefinitions()

  // Exact slash command prefix match takes highest precedence (longest first to avoid /story swallowing /story-long-write)
  const slashSorted = [...skills].sort((a, b) => b.name.length - a.name.length)
  for (const skill of slashSorted) {
    if (lower.startsWith(`/${skill.name}`) || lower.startsWith(`$${skill.name}`)) {
      return skill.name
    }
  }

  // Trigger phrase match (prefer more specific skills over generic "story")
  for (const skill of slashSorted) {
    if (skill.name === "story") continue
    for (const trigger of skill.triggers) {
      if (lower.includes(trigger.toLowerCase())) {
        return skill.name
      }
    }
  }

  for (const trigger of BUILTIN_SKILLS.story.triggers) {
    if (lower.includes(trigger.toLowerCase())) {
      return "story"
    }
  }

  return null
}
