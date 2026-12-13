import { expect, test } from "bun:test"
import type { IntegrationInfo } from "@opencode/client"
import { loginChoices } from "../src/commands/handlers/auth/login"

const integration = (value: Partial<IntegrationInfo> & Pick<IntegrationInfo, "id" | "name">): IntegrationInfo => ({
  methods: [{ type: "key" }],
  connections: [],
  ...value,
})

test("groups the CLI choices with open providers prioritized and vendor-locked OpenCode auth stripped", () => {
  expect(
    loginChoices([
      integration({ id: "mistral", name: "Mistral" }),
      integration({ id: "deepseek", name: "DeepSeek" }),
      integration({ id: "newapi", name: "NewAPI Relay Gateway" }),
      integration({ id: "anthropic", name: "Anthropic" }),
      integration({ id: "openai", name: "OpenAI" }),
      integration({ id: "google", name: "Google" }),
      integration({ id: "linear", name: "Linear", metadata: { source: "mcp" } }),
      integration({ id: "github", name: "GitHub", metadata: { source: "mcp" } }),
      integration({ id: "opencode", name: "OpenCode Console" }),
      integration({
        id: "opencode-go",
        name: "OpenCode Go",
        connections: [{ type: "credential", id: "go", label: "Go", method: "key" }],
      }),
      integration({ id: "unused", name: "Unused", methods: [{ type: "env", names: ["UNUSED_KEY"] }] }),
    ]),
  ).toEqual([
    { value: "github", label: "GitHub", category: "MCP", connected: false },
    { value: "linear", label: "Linear", category: "MCP", connected: false },
    { value: "openai", label: "OpenAI", category: "Popular", connected: false },
    { value: "anthropic", label: "Anthropic", category: "Popular", connected: false },
    { value: "google", label: "Google", category: "Popular", connected: false },
    { value: "deepseek", label: "DeepSeek", category: "Popular", connected: false },
    { value: "newapi", label: "NewAPI Relay Gateway", category: "Popular", connected: false },
    { value: "mistral", label: "Mistral", category: "Services", connected: false },
    { value: "opencode-go", label: "OpenCode Go", category: "Services", connected: true },
  ])
})

test("strips vendor-locked opencode/zen integrations while keeping opencode-go available", () => {
  expect(
    loginChoices([
      integration({ id: "opencode", name: "OpenCode Console" }),
      integration({ id: "opencode-zen", name: "OpenCode Zen" }),
      integration({ id: "opencode-go", name: "OpenCode Go", connections: [{ type: "env", name: "OPENCODE_API_KEY" }] }),
      integration({ id: "zhipu-coding-plan", name: "Zhipu GLM Coding Plan" }),
    ]).map((choice) => choice.value),
  ).toEqual(["zhipu-coding-plan", "opencode-go"])
})
