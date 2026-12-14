// Upstream coding-focused commands hidden from the command palette and slash autocomplete
// by default in OpenTrope. Users can reveal them anytime via Settings -> "Show advanced commands"
// (`show_advanced_commands: true`). Underlying command handlers and keybinds stay intact.

export const OPENTROPE_HIDDEN_COMMANDS: ReadonlySet<string> = new Set([
  "usage.show",
  "server.pair",
  "session.move",
  "session.terminal",
  "terminal.toggle",
  "terminal.select",
  "terminal.close",
  "mcp.list",
  "app.console",
  "app.toggle.file_context",
])

export function isCommandHiddenInOpenTrope(commandId: string | undefined, showAdvanced: boolean): boolean {
  if (showAdvanced || !commandId) return false
  return OPENTROPE_HIDDEN_COMMANDS.has(commandId)
}
