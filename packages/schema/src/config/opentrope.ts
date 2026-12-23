export * as ConfigOpenTrope from "./opentrope.js"

import { Schema } from "effect"
import { optional } from "../schema.js"
import { ConfigModel } from "./model.js"

export const PrimaryMode = Schema.Literals(["plan", "write", "tavern"]).annotate({
  identifier: "Config.OpenTrope.PrimaryMode",
  description: "OpenTrope primary working mode: plan (read-only 正文/), write (chapter drafting), or tavern (RP rehearsal)",
})
export type PrimaryMode = typeof PrimaryMode.Type

export const BuildPresetMode = Schema.Literals(["off", "light", "full"]).annotate({
  identifier: "Config.OpenTrope.BuildPresetMode",
  description:
    "How build mode handles OpenTrope presets: off (exempt, default), light (style guide + WorldInfo + variables), or full (Tool-Safe preset injection)",
})
export type BuildPresetMode = typeof BuildPresetMode.Type

export const Locale = Schema.Literals(["en", "zh"]).annotate({
  identifier: "Config.OpenTrope.Locale",
  description: "OpenTrope interface language (en or zh; defaults to en)",
})
export type Locale = typeof Locale.Type

export const SettlementMode = Schema.Literals(["auto", "inline-only", "off"]).annotate({
  identifier: "Config.OpenTrope.SettlementMode",
  description:
    "How story variables and summaries settle after turns: auto (inline tags or logistics fallback, default), inline-only (inline tags only, zero extra LLM calls), or off",
})
export type SettlementMode = typeof SettlementMode.Type

export const ModelSlotName = Schema.Literals(["main", "planner", "logistics"]).annotate({
  identifier: "Config.OpenTrope.ModelSlotName",
  description: "3-tier OpenTrope model routing slot",
})
export type ModelSlotName = typeof ModelSlotName.Type

export const GatewayProtocol = Schema.Literals([
  "openai-compatible",
  "openai-responses",
  "anthropic",
  "google",
]).annotate({
  identifier: "Config.OpenTrope.GatewayProtocol",
  description: "Underlying LLM HTTP protocol adapter",
})
export type GatewayProtocol = typeof GatewayProtocol.Type

export class ModelSlots extends Schema.Class<ModelSlots>("Config.OpenTrope.ModelSlots")({
  main: ConfigModel.Selection.pipe(optional).annotate({
    description: "Primary writer / RP model slot (narrative-writer, write, tavern)",
  }),
  planner: ConfigModel.Selection.pipe(optional).annotate({
    description: "Architect / character & plot planning model slot (story-architect, character-designer, plan)",
  }),
  logistics: ConfigModel.Selection.pipe(optional).annotate({
    description: "Low-cost background logistics model slot (variable patch extraction, summaries, consistency checks)",
  }),
}) {}

export class PresetOverlay extends Schema.Class<PresetOverlay>("Config.OpenTrope.PresetOverlay")({
  plan: Schema.Record(Schema.String, Schema.Boolean).pipe(optional).annotate({
    description: "Non-destructive prompt toggle overrides when running in plan mode",
  }),
  write: Schema.Record(Schema.String, Schema.Boolean).pipe(optional).annotate({
    description: "Non-destructive prompt toggle overrides when running in write mode",
  }),
  tavern: Schema.Record(Schema.String, Schema.Boolean).pipe(optional).annotate({
    description: "Non-destructive prompt toggle overrides when running in tavern mode",
  }),
  build: Schema.Record(Schema.String, Schema.Boolean).pipe(optional).annotate({
    description: "Non-destructive prompt toggle overrides when running in build mode",
  }),
}) {}

export class ExperimentalSettings extends Schema.Class<ExperimentalSettings>("Config.OpenTrope.Experimental")({
  subscription_logins: Schema.Boolean.pipe(optional).annotate({
    description:
      "Experimental: enable unofficial subscription/browser OAuth logins (legacy Codex, Copilot, SuperGrok, bundled GitLab PKCE, Claude Agent, OpenCode Go device login). Defaults to false.",
  }),
}) {}

export class PresetBinding extends Schema.Class<PresetBinding>("Config.OpenTrope.PresetBinding")({
  provider_id: Schema.String.annotate({
    description: "Provider ID or glob pattern (e.g. 'newapi', 'deepseek', '*')",
  }),
  model_glob: Schema.String.annotate({
    description: "Model ID glob pattern (e.g. '*gemini*', '*claude*', '*glm*', '*deepseek*')",
  }),
  preset: Schema.String.annotate({
    description: "Path or identifier of the Tavern/OpenTrope preset JSON file",
  }),
  overlay: PresetOverlay.pipe(optional),
  priority: Schema.Int.pipe(optional).annotate({
    description: "Optional tie-breaker priority (higher wins when specificity matches)",
  }),
  enabled: Schema.Boolean.pipe(optional).annotate({
    description: "Whether this binding is active (defaults to true)",
  }),
}) {}

export class StreamToDisk extends Schema.Class<StreamToDisk>("Config.OpenTrope.StreamToDisk")({
  enabled: Schema.Boolean.pipe(optional).annotate({
    description: "Decouple creative prose streaming from host file write/edit tool calls (defaults to true)",
  }),
  strip_host_tools: Schema.Boolean.pipe(optional).annotate({
    description: "Unmount host write/edit/patch tools during pure creative generation turns (defaults to true)",
  }),
  clamp_tool_turn_temperature: Schema.Finite.pipe(optional).annotate({
    description: "Upper temperature ceiling when running tool-calling orchestration turns (defaults to 0.7)",
  }),
  strip_prefill_on_tool_turns: Schema.Boolean.pipe(optional).annotate({
    description: "Strip trailing assistant prefill messages during tool-calling turns (defaults to true)",
  }),
}) {}

export class Info extends Schema.Class<Info>("Config.OpenTrope")({
  mode: PrimaryMode.pipe(optional).annotate({
    description: "Default OpenTrope primary mode (plan | write | tavern)",
  }),
  build_preset: BuildPresetMode.pipe(optional).annotate({
    description: "Preset behavior in build coding mode: off (default), light, or full",
  }),
  locale: Locale.pipe(optional).annotate({
    description: "Legacy UI localization preference (en | zh); TUI locale is the primary setting",
  }),
  settlement: SettlementMode.pipe(optional).annotate({
    description: "Variable & summary settlement mode: auto (default), inline-only, or off",
  }),
  desktop_html_sandbox: Schema.Boolean.pipe(optional).annotate({
    description:
      "Desktop only: enable strict offline CSP-sandboxed iframe rendering for SillyTavern HTML/status-bar blocks (defaults to false)",
  }),
  experimental: ExperimentalSettings.pipe(optional).annotate({
    description: "Experimental OpenTrope settings such as opt-in subscription logins",
  }),
  models: ModelSlots.pipe(optional).annotate({
    description: "3-tier model routing slots: main, planner, logistics",
  }),
  preset_bindings: PresetBinding.pipe(Schema.Array, optional).annotate({
    description: "Per-(provider_id, model_glob) concurrent preset bindings",
  }),
  stream_to_disk: StreamToDisk.pipe(optional).annotate({
    description: "Stream-to-Disk creative execution & tool-turn convergence settings",
  }),
}) {}
