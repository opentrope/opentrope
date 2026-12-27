export const OPENTROPE_HUB_COMMAND_ID = "story.hub"

export interface OpenTropeCommandRegistry {
  title(id: string): string | undefined
  trigger(id: string): void | false | Promise<void>
}

export type OpenTropeStoryMode = "write" | "tavern" | "plan"

export type OpenTropeModelSlot = "main" | "planner"

export interface OpenTropeSlotTarget {
  readonly mode: OpenTropeStoryMode
  readonly slot: OpenTropeModelSlot
}

export function hasOpenTropeHubCommand(command: Pick<OpenTropeCommandRegistry, "title">): boolean {
  return command.title(OPENTROPE_HUB_COMMAND_ID) !== undefined
}

export function triggerOpenTropeHub(command: OpenTropeCommandRegistry): boolean {
  if (!hasOpenTropeHubCommand(command)) return false

  void command.trigger(OPENTROPE_HUB_COMMAND_ID)

  return true
}

/**
 * Resolves the OpenTrope model slot prompt target for the active agent mode:
 * - `write` / `tavern` -> `main` slot
 * - `plan` (only when story modes exist on this server) -> `planner` slot
 * - `build` or non-story coding agents -> undefined (apply directly to session)
 */
export function resolveOpenTropeModelSlotForAgent(
  activeAgentName: string | undefined,
  availableAgents: readonly { readonly name: string }[],
): OpenTropeSlotTarget | undefined {
  const normalized = activeAgentName?.trim().toLowerCase()

  if (normalized === "write" || normalized === "tavern") {
    return { mode: normalized, slot: "main" }
  }

  if (normalized === "plan") {
    const hasStoryModes = availableAgents.some((agent) => {
      const name = agent.name.trim().toLowerCase()

      return name === "write" || name === "tavern"
    })

    if (hasStoryModes) return { mode: "plan", slot: "planner" }
  }

  return undefined
}

export function openTropeLocaleText(locale: string, en: string, zh: string): string {
  return locale.toLowerCase().startsWith("zh") ? zh : en
}
