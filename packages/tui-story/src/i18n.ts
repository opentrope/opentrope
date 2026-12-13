// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Zero-dependency EN/ZH localization registry for OpenTrope story panels and view-models.

import type {
  FloorConversionActionKind,
  OutlineNodeCategory,
  OverlayProfile,
  PrimaryMode,
  StoryLocale,
  StorySyncStatus,
  VariableMergeStrategy,
  VariableSchemaFlavor,
} from "./types"

export type { StoryLocale }

export function normalizeStoryLocale(value?: string | null): StoryLocale {
  return value === "zh" ? "zh" : "en"
}

export function tr(locale: StoryLocale | undefined, en: string, zh: string): string {
  return locale === "zh" ? zh : en
}

export function formatLocalizedCharCount(count: number, locale: StoryLocale = "en"): string {
  if (locale === "zh") {
    if (count >= 10000) return `${(count / 10000).toFixed(2)}万字`
    return `${count.toLocaleString("en-US")}字`
  }
  return `${count.toLocaleString("en-US")} chars`
}

const ZH_PROVIDER_NAMES: Readonly<Record<string, string>> = {
  siliconflow: "硅基流动",
  "volcengine-ark": "火山方舟",
  "zhipu-coding-plan": "智谱 Coding Plan",
  "bailian-coding-plan": "阿里云百炼 Coding Plan",
}

export function localizedProviderName(id: string, fallbackName: string, locale: StoryLocale = "en"): string {
  if (locale === "zh" && ZH_PROVIDER_NAMES[id]) {
    return `${fallbackName} (${ZH_PROVIDER_NAMES[id]})`
  }
  return fallbackName
}

export interface LocalizedModeCopy {
  readonly label: string
  readonly shortLabel: string
  readonly description: string
  readonly lockBadge: string | null
}

export function getLocalizedModeCopy(mode: PrimaryMode, locale: StoryLocale = "en"): LocalizedModeCopy {
  if (locale === "zh") {
    switch (mode) {
      case "plan":
        return {
          label: "策划排纲",
          shortLabel: "plan",
          description: "立项 · 角色卡 · 世界书 · 卷纲 · 细纲（物理只读保护 正文/）",
          lockBadge: "🔒 正文/ 只读",
        }
      case "write":
        return {
          label: "正文落盘",
          shortLabel: "write",
          description: "写章 · 日更 · 回炉 · 审稿 · 去AI味（Stream-to-Disk 推进主线）",
          lockBadge: null,
        }
      case "tavern":
        return {
          label: "剧场推演",
          shortLabel: "tavern",
          description: "CoW 快照分支 · 楼层扮演 · 试戏回滚 · 一键提炼细纲/收编正文",
          lockBadge: null,
        }
    }
  }

  switch (mode) {
    case "plan":
      return {
        label: "Plan",
        shortLabel: "plan",
        description: "Project setup, character cards, worldbooks & outlines (manuscript read-only)",
        lockBadge: "🔒 Body RO",
      }
    case "write":
      return {
        label: "Write",
        shortLabel: "write",
        description: "Drafting, revision & Stream-to-Disk canonical manuscript prose",
        lockBadge: null,
      }
    case "tavern":
      return {
        label: "Tavern",
        shortLabel: "tavern",
        description: "CoW branches, floor roleplay, rollback & 1-click outline/chapter conversion",
        lockBadge: null,
      }
  }
}

export function getVariableRootLabel(key: string, locale: StoryLocale = "en"): string | undefined {
  if (locale === "zh") {
    switch (key) {
      case "position":
        return "位置与时间锚点 (position)"
      case "characters":
        return "角色实时状态 (characters)"
      case "foreshadowing":
        return "伏笔生命周期 (foreshadowing)"
      case "timeline_events":
        return "时间线事件 (timeline_events)"
      case "long_term_constraints":
        return "长期设定约束 (long_term_constraints)"
      case "next_chapter_commitments":
        return "下章细纲承诺 (next_chapter_commitments)"
      case "reader_info_gap":
        return "读者信息差 (reader_info_gap)"
      case "stat_data":
        return "MVU 动态变量树 (stat_data)"
      default:
        return undefined
    }
  }

  switch (key) {
    case "position":
      return "Position & Time (position)"
    case "characters":
      return "Characters (characters)"
    case "foreshadowing":
      return "Foreshadowing (foreshadowing)"
    case "timeline_events":
      return "Timeline Events (timeline_events)"
    case "long_term_constraints":
      return "Long-Term Constraints (long_term_constraints)"
    case "next_chapter_commitments":
      return "Next-Chapter Commitments (next_chapter_commitments)"
    case "reader_info_gap":
      return "Reader Info Gap (reader_info_gap)"
    case "stat_data":
      return "MVU State Tree (stat_data)"
    default:
      return undefined
  }
}

export function getFlavorLabel(flavor: VariableSchemaFlavor, locale: StoryLocale = "en"): string {
  if (locale === "zh") {
    switch (flavor) {
      case "default_novel":
        return "默认网文变量树"
      case "mvu_stat_data":
        return "MVU stat_data"
      case "hybrid":
        return "网文 + MVU 混合"
      default:
        return "动态变量树"
    }
  }
  switch (flavor) {
    case "default_novel":
      return "Novel State Tree"
    case "mvu_stat_data":
      return "MVU stat_data"
    case "hybrid":
      return "Novel + MVU Hybrid"
    default:
      return "Variable Tree"
  }
}

export function getOutlineCategoryDirLabel(category: OutlineNodeCategory, locale: StoryLocale = "en"): string | null {
  if (locale === "zh") {
    switch (category) {
      case "settings_root":
        return "设定"
      case "settings_character":
        return "角色"
      case "settings_faction":
        return "势力"
      case "settings_world":
        return "世界观"
      case "settings_style":
        return "文风"
      case "settings_preset":
        return "预设"
      case "outline_root":
        return "大纲"
      case "chapters_root":
        return "正文"
      default:
        return null
    }
  }
  switch (category) {
    case "settings_root":
      return "Settings"
    case "settings_character":
      return "Characters"
    case "settings_faction":
      return "Factions"
    case "settings_world":
      return "Worldbuilding"
    case "settings_style":
      return "Style Guide"
    case "settings_preset":
      return "Presets"
    case "outline_root":
      return "Outline"
    case "chapters_root":
      return "Manuscript"
    default:
      return null
  }
}

export function getFloorConversionCopy(
  kind: FloorConversionActionKind,
  locale: StoryLocale = "en",
): { readonly label: string; readonly shortLabel: string; readonly description: string } {
  if (locale === "zh") {
    switch (kind) {
      case "extract_outline":
        return {
          label: "提炼为细纲",
          shortLabel: "提炼细纲",
          description: "将选中楼层提炼为章节细纲草稿（写入 大纲/）",
        }
      case "polish_chapter":
        return {
          label: "润色收编为正文",
          shortLabel: "收编正文",
          description: "剥离噪音并交由写手润色扩写为标准章节（写入 正文/）",
        }
      case "merge_variables":
        return {
          label: "合并变量回主线",
          shortLabel: "合并变量",
          description: "将当前分支动态变量变更合并回 main 主线快照",
        }
    }
  }

  switch (kind) {
    case "extract_outline":
      return {
        label: "Distill Outline",
        shortLabel: "Distill",
        description: "Distill selected floors into a chapter outline draft",
      }
    case "polish_chapter":
      return {
        label: "Polish Chapter",
        shortLabel: "Polish",
        description: "Strip RP noise and polish selected floors into canonical prose",
      }
    case "merge_variables":
      return {
        label: "Merge Variables",
        shortLabel: "Merge Vars",
        description: "Merge branch variable diffs back into the main snapshot",
      }
  }
}

export function getMergeStrategyLabel(strategy: VariableMergeStrategy, locale: StoryLocale = "en"): string {
  if (locale === "zh") {
    switch (strategy) {
      case "deep_merge":
        return "深度合并"
      case "overwrite":
        return "覆盖主线"
      case "patch_only":
        return "仅应用补丁"
    }
  }
  switch (strategy) {
    case "deep_merge":
      return "Deep Merge"
    case "overwrite":
      return "Overwrite Main"
    case "patch_only":
      return "Patch Only"
  }
}

export function getOverlayProfileLabel(mode: OverlayProfile, locale: StoryLocale = "en"): string {
  if (locale === "zh") {
    switch (mode) {
      case "plan":
        return "plan 策划档"
      case "write":
        return "write 写书档"
      case "tavern":
        return "tavern 推演档"
      case "build":
        return "build 工程档"
    }
  }
  return mode
}

export function getSyncBadgeCopy(
  status: StorySyncStatus,
  locale: StoryLocale = "en",
): { readonly label: string; readonly tone: "ok" | "warn" | "muted" } {
  if (locale === "zh") {
    switch (status) {
      case "connected":
        return { label: "● 实时同步", tone: "ok" }
      case "connecting":
        return { label: "◌ 连接中", tone: "warn" }
      case "reconnecting":
        return { label: "◌ 重连中", tone: "warn" }
      default:
        return { label: "○ 离线快照", tone: "muted" }
    }
  }
  switch (status) {
    case "connected":
      return { label: "● Live Sync", tone: "ok" }
    case "connecting":
      return { label: "◌ Connecting", tone: "warn" }
    case "reconnecting":
      return { label: "◌ Reconnecting", tone: "warn" }
    default:
      return { label: "○ Offline", tone: "muted" }
  }
}
