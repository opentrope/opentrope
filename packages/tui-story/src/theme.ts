// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Terminal color tokens for @opentrope/tui-story components.

import { RGBA } from "@opentui/core"

export interface StoryThemePalette {
  readonly bgBase: RGBA
  readonly bgSurface: RGBA
  readonly bgSelected: RGBA
  readonly bgBadge: RGBA
  readonly border: RGBA
  readonly textPrimary: RGBA
  readonly textMuted: RGBA
  readonly textInverted: RGBA
  readonly accentPlan: RGBA
  readonly accentWrite: RGBA
  readonly accentTavern: RGBA
  readonly accentInfo: RGBA
  readonly diffAdded: RGBA
  readonly diffModified: RGBA
  readonly diffRemoved: RGBA
  readonly badgeLock: RGBA
  readonly badgeWarn: RGBA
}

export const DEFAULT_STORY_THEME: StoryThemePalette = {
  bgBase: RGBA.fromHex("#12151c"),
  bgSurface: RGBA.fromHex("#1a1f2b"),
  bgSelected: RGBA.fromHex("#283247"),
  bgBadge: RGBA.fromHex("#222938"),
  border: RGBA.fromHex("#334155"),
  textPrimary: RGBA.fromHex("#e2e8f0"),
  textMuted: RGBA.fromHex("#94a3b8"),
  textInverted: RGBA.fromHex("#0f172a"),
  accentPlan: RGBA.fromHex("#38bdf8"),
  accentWrite: RGBA.fromHex("#34d399"),
  accentTavern: RGBA.fromHex("#c084fc"),
  accentInfo: RGBA.fromHex("#60a5fa"),
  diffAdded: RGBA.fromHex("#4ade80"),
  diffModified: RGBA.fromHex("#fbbf24"),
  diffRemoved: RGBA.fromHex("#f87171"),
  badgeLock: RGBA.fromHex("#fb923c"),
  badgeWarn: RGBA.fromHex("#facc15"),
}

export function resolveStoryTheme(partial?: Partial<StoryThemePalette>): StoryThemePalette {
  if (!partial) return DEFAULT_STORY_THEME
  return { ...DEFAULT_STORY_THEME, ...partial }
}
