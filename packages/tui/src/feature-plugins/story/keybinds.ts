// OpenTrope TUI keybind definitions spread into TuiKeybind.Definitions so users can
// customize every OpenTrope shortcut in tui.json without conflicting with upstream defaults.

export const OpenTropeKeybinds = {
  "opentrope.workbench.open": { default: "<leader>v", description: "Open Story Workbench" },
  "opentrope.config.open": { default: "<leader>h", description: "Open Providers & Models Hub" },
  "opentrope.studio.open": { default: "<leader>k", description: "Open Preset Studio" },
  "opentrope.sidebar.toggle": { default: "<leader>j", description: "Toggle story sidebar panels" },
  "opentrope.mode.picker": { default: "<leader>d", description: "Open story mode picker" },
  "opentrope.mode.plan": { default: "none", description: "Switch to Plan mode" },
  "opentrope.mode.write": { default: "none", description: "Switch to Write mode" },
  "opentrope.mode.tavern": { default: "none", description: "Switch to Tavern mode" },
  "opentrope.sync.refresh": { default: "none", description: "Refresh live story state" },
} as const

export const OpenTropeKeybindIds = Object.keys(OpenTropeKeybinds) as ReadonlyArray<keyof typeof OpenTropeKeybinds>
