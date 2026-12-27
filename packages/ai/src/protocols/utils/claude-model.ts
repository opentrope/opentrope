import type { LLMRequest } from "../../schema/index.js"

export const THINKING_BINDING_BETA = "thinking-binding-controls-2026-08-01"
export const THINKING_UPDATES_BETA = "thinking-display-updates-2026-08-18"

// Accept gateway namespaces and Vertex suffixes without treating a snapshot date as a minor version.
export const claudeVersion = (id: string) => {
  const match = /(?:^|[./])claude-(?<family>[a-z]+)-(?<major>\d+)(?:[.-](?<minor>\d{1,2}))?(?:$|[-:@])/.exec(
    id.toLowerCase(),
  )?.groups
  if (!match) return undefined
  return { family: match.family, major: Number(match.major), minor: Number(match.minor ?? 0) }
}

export const supportsThinkingBlockBinding = (model: LLMRequest["model"]) => {
  const override = model.capabilities?.reasoning?.blockBinding
  if (override !== undefined) return override
  const version = claudeVersion(model.id)
  return version !== undefined && (version.major > 5 || (version.major === 5 && version.minor >= 1))
}

// Anthropic rejects `effort: null` on mid-conversation resets, so resolve the model's actual default.
export const defaultClaudeEffort = (model: LLMRequest["model"]): string => {
  const configured = model.capabilities?.reasoning?.default
  if (configured?.type === "effort") return configured.value
  const version = claudeVersion(model.id)
  if (!version) return "high"
  if (version.family === "opus" || version.family === "haiku")
    return version.major > 5 || (version.major === 5 && version.minor >= 5) ? "medium" : "high"
  if (version.family === "sonnet")
    return version.major > 5 || (version.major === 5 && version.minor >= 6) ? "medium" : "high"
  return "high"
}
