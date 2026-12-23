import { Argument, Flag, GlobalFlag } from "effect/cli"
import { Schema } from "effect"
import { CliFlag } from "../framework/flag"
import { Spec } from "../framework/spec"
import { inferServerURL, parseServerURL } from "../services/service-urls"
import { Updater } from "../services/updater"

export const PrintLogs = GlobalFlag.Setting("print-logs")({
  flag: Flag.Boolean("print-logs").pipe(
    Flag.withDescription("Print logs to stderr (server logs require --standalone)"),
    Flag.withDefault(false),
  ),
})

export const Standalone = GlobalFlag.Setting("standalone")({
  flag: Flag.Boolean("standalone").pipe(
    Flag.withDescription("Run with a private server instead of the background service"),
    Flag.withDefault(false),
  ),
})

export const Server = GlobalFlag.Setting("server")({
  flag: Flag.String("server").pipe(
    Flag.withDescription("Connect to a server URL instead of the background service"),
    Flag.mapTryCatch(inferServerURL, () => "Expected an http(s) server URL or a host such as example.com"),
    Flag.optional,
  ),
})

const ServerFlags = [Standalone, Server] as const

declare const OPENCODE_CLI_NAME: string | undefined

const ServerParams = {
  standalone: Standalone.flag,
  server: Server.flag,
}

const serverURLFlag = (description: string) =>
  Flag.String("url").pipe(
    Flag.withDescription(description),
    Flag.mapTryCatch(
      parseServerURL,
      () => "Expected an HTTP(S) server URL without credentials, query parameters, or a fragment",
    ),
    Flag.optional,
  )

const PermissionParams = {
  auto: Flag.Boolean("auto").pipe(
    Flag.withDescription("Auto-approve permissions that are not explicitly denied"),
    Flag.withDefault(false),
  ),
  yolo: Flag.Boolean("yolo").pipe(Flag.withDefault(false), Flag.withHidden),
  dangerouslySkipPermissions: Flag.Boolean("dangerously-skip-permissions").pipe(
    Flag.withDefault(false),
    Flag.withHidden,
  ),
}

const LoginParams = {
  target: Argument.String("target").pipe(
    Argument.withDescription("Integration ID, name, or well-known provider URL"),
    Argument.optional,
  ),
  method: Flag.String("method").pipe(Flag.withDescription("Authentication method ID"), Flag.optional),
  answer: Flag.String("answer").pipe(
    Flag.withDescription("Provider form answer (key=value; repeat for multiple fields)"),
    Flag.atMost(100),
  ),
}

const cliName =
  process.env.OPENTROPE_CLI_NAME || (typeof OPENCODE_CLI_NAME === "string" ? OPENCODE_CLI_NAME : "opentrope")

const Root = Spec.make(cliName, {
  description: "OpenTrope — Open-source AI writing & interactive roleplay agent CLI (opentrope / otr)",
  params: {
    ...ServerParams,
    ...PermissionParams,
    directory: Argument.String("directory").pipe(
      Argument.withDescription("Directory to start OpenTrope in"),
      Argument.optional,
    ),
    continue: Flag.Boolean("continue").pipe(
      Flag.withAlias("c"),
      Flag.withDescription("Continue the last session"),
      Flag.withDefault(false),
    ),
    session: Flag.String("session").pipe(
      Flag.withAlias("s"),
      Flag.withDescription("Session ID to continue, or to create if it does not exist"),
      Flag.optional,
    ),
    prompt: Flag.String("prompt").pipe(Flag.withAlias("p"), Flag.withDescription("Prompt to use"), Flag.optional),
  },
  commands: [
    Spec.make("upgrade", {
      description: "Upgrade OpenTrope to the latest or a specific version",
      aliases: ["update"],
      params: {
        target: Argument.String("target").pipe(
          Argument.withDescription("Version to upgrade to (with or without a leading v)"),
          Argument.optional,
        ),
        method: Flag.Literals("method", Updater.methods).pipe(
          Flag.withAlias("m"),
          Flag.withDescription("Installation method to use"),
          Flag.optional,
        ),
      },
    }),
    Spec.make("uninstall", {
      description: "Uninstall OpenTrope, keeping session data, configuration, and state",
      params: {
        dryRun: Flag.Boolean("dry-run").pipe(
          Flag.withDescription("Show what would be removed without removing"),
          Flag.withDefault(false),
        ),
        force: Flag.Boolean("force").pipe(
          Flag.withAlias("f"),
          Flag.withDescription("Skip confirmation prompts"),
          Flag.withDefault(false),
        ),
      },
    }),
    Spec.make("acp", {
      description: "Start an Agent Client Protocol server",
      params: {
        login: Flag.Boolean("login").pipe(
          Flag.withDescription("Run auth login instead of starting the server"),
          Flag.withDefault(false),
        ),
      },
    }),
    Spec.make("api", {
      description: "Make a request to the running server",
      globalFlags: ServerFlags,
      params: {
        request: Argument.String("operation | method path").pipe(
          Argument.withDescription("OpenAPI operation ID, or an HTTP method followed by a path"),
          Argument.variadic({ min: 1, max: 2 }),
        ),
        data: Flag.String("data").pipe(Flag.withAlias("d"), Flag.withDescription("Request body"), Flag.optional),
        header: Flag.String("header").pipe(
          Flag.withAlias("H"),
          Flag.withDescription("Request header in name:value form"),
          Flag.atMost(100),
        ),
        param: Flag.KeyValuePair("param").pipe(Flag.withDescription("OpenAPI path or query parameter"), Flag.optional),
      },
    }),
    Spec.make("debug", {
      description: "Debugging and troubleshooting tools",
      commands: [
        Spec.make("agents", { description: "List all agents", globalFlags: ServerFlags }),
        Spec.make("config", { description: "List configuration sources", globalFlags: ServerFlags }),
        Spec.make("heap-dump", {
          description: "Write a heap snapshot of the running server and print its path",
          globalFlags: [Server],
          params: {
            directory: Flag.String("directory").pipe(
              Flag.withDescription("Directory to write the snapshot into instead of the server's log directory"),
              Flag.optional,
            ),
          },
        }),
        Spec.make("paths", {
          description: "Show global paths (data, config, cache, state)",
          params: {
            name: Argument.Literals("name", [
              "db",
              "home",
              "data",
              "config",
              "cache",
              "state",
              "tmp",
              "bin",
              "log",
              "repos",
            ]).pipe(
              Argument.withDescription(
                "Print only one path: db, home, data, config, cache, state, tmp, bin, log, repos",
              ),
              Argument.optional,
            ),
          },
        }),
      ],
    }),
    Spec.make("auth", {
      description: "manage integrations and credentials",
      globalFlags: ServerFlags,
      commands: [
        Spec.make("list", {
          description: "list integrations and credentials",
          params: {
            format: Flag.Literals("format", ["default", "json"]).pipe(
              Flag.withDescription("Output format"),
              Flag.withDefault("default"),
            ),
          },
        }),
        Spec.make("login", {
          description: "connect an integration",
          params: LoginParams,
        }),
        Spec.make("logout", {
          description: "log out of a saved account",
          params: {
            target: Argument.String("target").pipe(
              Argument.withDescription("Integration ID or name"),
              Argument.optional,
            ),
            credential: Argument.String("credential").pipe(
              Argument.withDescription("Credential ID or label (opens an account picker when omitted)"),
              Argument.optional,
            ),
          },
        }),
        Spec.make("export", {
          description: "print stored credentials, including secrets, as JSON",
          params: {
            target: Argument.String("target").pipe(
              Argument.withDescription("Integration ID or name (exports every integration when omitted)"),
              Argument.optional,
            ),
          },
        }),
        Spec.make("import", {
          description: "import credentials exported by auth export",
          params: {
            file: Argument.String("file").pipe(
              Argument.withDescription("JSON file to import (reads stdin when omitted)"),
              Argument.optional,
            ),
          },
        }),
        Spec.make("switch", {
          description: "switch the active account for an integration",
          params: {
            target: Argument.String("target").pipe(
              Argument.withDescription("Integration ID or name"),
              Argument.optional,
            ),
            credential: Argument.String("credential").pipe(
              Argument.withDescription("Credential ID or label (opens an account picker when omitted)"),
              Argument.optional,
            ),
          },
        }),
      ],
    }),
    Spec.make("login", {
      description: "Connect an integration (alias for auth login)",
      hidden: true,
      globalFlags: ServerFlags,
      params: LoginParams,
    }),
    Spec.make("mcp", {
      description: "Manage MCP (Model Context Protocol) servers",
      commands: [
        Spec.make("list", {
          description: "List configured MCP servers and their status",
          globalFlags: ServerFlags,
        }),
        Spec.make("add", {
          description: "Add an MCP server to your configuration",
          params: {
            name: Argument.String("name").pipe(Argument.withDescription("Name of the MCP server")),
            command: Argument.String("command").pipe(
              Argument.withDescription("Command and arguments for a local server, passed after --"),
              Argument.variadic({ min: 0 }),
            ),
            url: Flag.String("url").pipe(Flag.withDescription("URL for a remote MCP server"), Flag.optional),
            header: Flag.KeyValuePair("header").pipe(
              Flag.withDescription("HTTP header for a remote server, as name=value"),
              Flag.optional,
            ),
            env: Flag.KeyValuePair("env").pipe(
              Flag.withDescription("Environment variable for a local server, as name=value"),
              Flag.optional,
            ),
            global: Flag.Boolean("global").pipe(
              Flag.withDescription("Write to the global config instead of the project config"),
              Flag.withDefault(false),
            ),
          },
        }),
        Spec.make("auth", {
          description: "Authenticate with an OAuth-capable remote MCP server",
          globalFlags: ServerFlags,
          params: {
            name: Argument.String("name").pipe(Argument.withDescription("Name of the MCP server"), Argument.optional),
          },
        }),
        Spec.make("logout", {
          description: "Remove stored OAuth credentials for an MCP server",
          globalFlags: ServerFlags,
          params: { name: Argument.String("name").pipe(Argument.withDescription("Name of the MCP server")) },
        }),
      ],
    }),
    Spec.make("plugin", {
      description: "Manage plugins",
      commands: [
        Spec.make("list", {
          description: "List plugins",
          globalFlags: ServerFlags,
          params: {
            builtin: Flag.Boolean("builtin").pipe(
              Flag.withDescription("Include built-in server plugins"),
              Flag.withDefault(false),
            ),
          },
        }),
        Spec.make("add", {
          description: "Install a plugin and add it to the global configuration",
          params: {
            package: Argument.String("package").pipe(Argument.withDescription("npm registry or Git package specifier")),
          },
        }),
        Spec.make("check", {
          description: "Check package plugins for updates",
          globalFlags: ServerFlags,
          params: {
            target: Argument.String("target").pipe(
              Argument.withDescription("Configured package target"),
              Argument.optional,
            ),
          },
        }),
        Spec.make("update", {
          description: "Update package plugins",
          globalFlags: ServerFlags,
          params: {
            target: Argument.String("target").pipe(
              Argument.withDescription("Configured package target; omit to update all outdated plugins"),
              Argument.optional,
            ),
          },
        }),
        Spec.make("remove", {
          description: "Remove a plugin from global configuration",
          params: {
            package: Argument.String("package").pipe(Argument.withDescription("configured package specifier")),
          },
        }),
      ],
    }),
    Spec.make("models", {
      description: "List all available models",
      globalFlags: ServerFlags,
    }),
    Spec.make("stats", {
      description: "Show shareable usage statistics",
      globalFlags: ServerFlags,
      params: {
        days: Flag.Int("days").pipe(
          Flag.withSchema(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
          Flag.withDescription("Show the last N days; 0 means today"),
          Flag.optional,
        ),
        year: Flag.Int("year").pipe(
          Flag.withSchema(Schema.Int.check(Schema.isBetween({ minimum: 1970, maximum: 9_999 }))),
          Flag.withDescription("Show a calendar year"),
          Flag.optional,
        ),
        all: Flag.Boolean("all").pipe(Flag.withDescription("Show lifetime statistics"), Flag.withDefault(false)),
        project: Flag.String("project").pipe(
          Flag.withDescription('Filter by project ID, or use "." for the current project'),
          Flag.optional,
        ),
        models: Flag.Boolean("models").pipe(Flag.withDescription("Show model usage"), Flag.withDefault(false)),
        tools: Flag.Boolean("tools").pipe(Flag.withDescription("Show tool reliability"), Flag.withDefault(false)),
        cost: Flag.Boolean("cost").pipe(Flag.withDescription("Show cost and token details"), Flag.withDefault(false)),
        full: Flag.Boolean("full").pipe(Flag.withDescription("Show every detailed section"), Flag.withDefault(false)),
        limit: Flag.Int("limit").pipe(
          Flag.withSchema(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
          Flag.withDescription("Number of rows in detailed sections"),
          Flag.withDefault(5),
        ),
        json: Flag.Boolean("json").pipe(Flag.withDescription("Output statistics as JSON"), Flag.withDefault(false)),
      },
    }),
    Spec.make("mini", {
      description: "Start the minimal interactive interface",
      globalFlags: ServerFlags,
      params: {
        continue: Flag.Boolean("continue").pipe(
          Flag.withAlias("c"),
          Flag.withDescription("Continue the last session"),
          Flag.withDefault(false),
        ),
        session: Flag.String("session").pipe(
          Flag.withAlias("s"),
          Flag.withDescription("Session ID to continue, or to create if it does not exist"),
          Flag.optional,
        ),
        fork: Flag.Boolean("fork").pipe(
          Flag.withDescription("Fork the session when continuing"),
          Flag.withDefault(false),
        ),
        replay: Flag.Boolean("replay").pipe(
          Flag.withDescription("Restore session history on resume and resize (disable with --no-replay)"),
          Flag.optional,
        ),
        replayLimit: Flag.Int("replay-limit").pipe(
          Flag.withDescription("Limit replay to the newest N messages (default: 200)"),
          Flag.optional,
        ),
        model: Flag.String("model").pipe(
          Flag.withAlias("m"),
          Flag.withDescription("Model to use in the format provider/model"),
          Flag.optional,
        ),
        agent: Flag.String("agent").pipe(Flag.withDescription("Agent to use"), Flag.optional),
        prompt: Flag.String("prompt").pipe(Flag.withAlias("p"), Flag.withDescription("Prompt to use"), Flag.optional),
        demo: Flag.Boolean("demo").pipe(Flag.withDefault(false), Flag.withHidden),
      },
    }),
    Spec.make("run", {
      description: "Run OpenTrope with a message",
      globalFlags: ServerFlags,
      params: {
        message: Argument.String("message").pipe(
          Argument.withDescription("Message to send"),
          Argument.variadic({ min: 0 }),
        ),
        continue: Flag.Boolean("continue").pipe(
          Flag.withAlias("c"),
          Flag.withDescription("Continue the last session"),
          Flag.withDefault(false),
        ),
        session: Flag.String("session").pipe(
          Flag.withAlias("s"),
          Flag.withDescription("Session ID to continue, or to create if it does not exist"),
          Flag.optional,
        ),
        fork: Flag.Boolean("fork").pipe(
          Flag.withDescription("Fork the session before continuing"),
          Flag.withDefault(false),
        ),
        worktree: CliFlag.optionalValue("worktree", "name").pipe(
          Flag.withAlias("w"),
          Flag.withDescription("Start a new session in a new git worktree, optionally with this name"),
        ),
        model: Flag.String("model").pipe(
          Flag.withAlias("m"),
          Flag.withDescription("Model to use in the format provider/model#variant"),
          Flag.optional,
        ),
        agent: Flag.String("agent").pipe(Flag.withDescription("Agent to use"), Flag.optional),
        format: Flag.Literals("format", ["default", "json"]).pipe(
          Flag.withDescription("Output format"),
          Flag.withDefault("default"),
        ),
        file: Flag.String("file").pipe(
          Flag.withAlias("f"),
          Flag.withDescription("File to attach to the message"),
          Flag.atMost(100),
        ),
        title: Flag.String("title").pipe(Flag.withDescription("Session title"), Flag.optional),
        archived: Flag.Boolean("archived").pipe(
          Flag.withDescription(
            "Create the session archived so it stays out of session lists (useful for scripted or CI runs)",
          ),
          Flag.withDefault(false),
        ),
        thinking: Flag.Boolean("thinking").pipe(Flag.withDescription("Show thinking blocks"), Flag.withDefault(false)),
        ...PermissionParams,
      },
    }),
    Spec.make("session", {
      description: "Manage sessions",
      globalFlags: ServerFlags,
      commands: [
        Spec.make("list", {
          description: "List top-level sessions in the current project, newest first",
          params: {
            maxCount: Flag.Int("max-count").pipe(
              Flag.withAlias("n"),
              Flag.withSchema(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
              Flag.withDescription("Limit to N most recent sessions (default: 100)"),
              Flag.optional,
            ),
            format: Flag.Literals("format", ["table", "json"]).pipe(
              Flag.withDescription("Output format"),
              Flag.withDefault("table"),
            ),
          },
        }),
        Spec.make("delete", {
          description: "Delete a session and its child sessions",
          params: {
            sessionID: Argument.String("sessionID").pipe(Argument.withDescription("Session ID to delete")),
          },
        }),
        Spec.make("export", {
          description: "Export session data as JSON",
          params: {
            session: Argument.String("session").pipe(
              Argument.withDescription("Session ID to export"),
              Argument.optional,
            ),
            sanitize: Flag.Boolean("sanitize").pipe(
              Flag.withDescription("Redact sensitive transcript and file data"),
              Flag.withDefault(false),
            ),
          },
        }),
        Spec.make("import", {
          description: "Import session data from a JSON file or URL",
          params: {
            file: Argument.String("file").pipe(Argument.withDescription("JSON file or URL to import")),
            directory: Flag.String("directory").pipe(
              Flag.withDescription("Directory in which to import the session"),
              Flag.optional,
            ),
          },
        }),
      ],
    }),
    Spec.make("service", {
      description: "Manage the background server",
      commands: [
        Spec.make("start", { description: "Start the background server" }),
        Spec.make("restart", { description: "Restart the background server" }),
        Spec.make("status", { description: "Show background server status" }),
        Spec.make("stop", { description: "Stop the background server" }),
        Spec.make("get", {
          description: "Get service configuration",
          params: {
            key: Argument.String("key").pipe(Argument.withDescription("Service setting or env"), Argument.optional),
            name: Argument.String("name").pipe(
              Argument.withDescription("Environment variable name"),
              Argument.optional,
            ),
          },
        }),
        Spec.make("set", {
          description: "Set service configuration",
          params: {
            key: Argument.String("key").pipe(Argument.withDescription("Service setting or env")),
            value: Argument.String("value").pipe(
              Argument.withDescription("Setting value or environment variable name"),
            ),
            nestedValue: Argument.String("env-value").pipe(
              Argument.withDescription("Environment variable value"),
              Argument.optional,
            ),
          },
        }),
        Spec.make("unset", {
          description: "Unset service configuration",
          params: {
            key: Argument.String("key").pipe(Argument.withDescription("Service setting or env")),
            name: Argument.String("name").pipe(
              Argument.withDescription("Environment variable name"),
              Argument.optional,
            ),
          },
        }),
      ],
    }),
    Spec.make("reload", {
      description: "Reload configuration",
      globalFlags: ServerFlags,
    }),
    Spec.make("machine", {
      description: "Manage remote machines",
      globalFlags: ServerFlags,
      commands: [
        Spec.make("add", {
          description: "Add a machine and print a one-time join string",
          params: {
            name: Argument.String("name").pipe(Argument.withDescription("Name of the machine")),
            url: serverURLFlag("Use an external HTTP(S) server URL in the join string"),
            replace: Flag.Boolean("replace").pipe(
              Flag.withDescription("Replace the key of an already-paired machine"),
              Flag.withDefault(false),
            ),
          },
        }),
        Spec.make("list", {
          description: "List machines",
        }),
        Spec.make("remove", {
          description: "Remove a machine",
          params: {
            name: Argument.String("name").pipe(Argument.withDescription("Name of the machine")),
          },
        }),
        Spec.make("update", {
          description: "Update a machine's worker",
          params: {
            name: Argument.String("name").pipe(Argument.withDescription("Name of the machine"), Argument.optional),
            all: Flag.Boolean("all").pipe(Flag.withDescription("Update every online machine"), Flag.withDefault(false)),
            to: Flag.String("to").pipe(
              Flag.withDescription(
                "Worker version to update to, such as 0.2.0 (default: the one this server recommends)",
              ),
              Flag.optional,
            ),
            force: Flag.Boolean("force").pipe(
              Flag.withDescription("Stop running commands and port forwards instead of waiting for them"),
              Flag.withDefault(false),
            ),
            wait: Flag.Boolean("wait").pipe(
              Flag.withDescription("Wait until each machine reconnects on the new version"),
              Flag.withDefault(false),
            ),
          },
        }),
      ],
    }),
    Spec.make("pair", {
      description: "Print one-time links to connect a browser or app",
      params: {
        url: serverURLFlag("Use an external HTTP(S) server URL in pairing links"),
        remote: Flag.Boolean("remote").pipe(
          Flag.withDescription(
            "Pair through the OpenTunnel remote address, enabling remote access if needed (exposes the server to the internet)",
          ),
          Flag.withDefault(false),
        ),
        yes: Flag.Boolean("yes").pipe(
          Flag.withAlias("y"),
          Flag.withDescription(
            "Accept exposing the server to the internet when --remote enables remote access for the first time (required without an interactive terminal)",
          ),
          Flag.withDefault(false),
        ),
      },
    }),
    Spec.make("serve", {
      description: "Start the v2 API and web server",
      params: {
        hostname: Flag.String("hostname").pipe(Flag.optional),
        port: Flag.Int("port").pipe(
          Flag.withSchema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 65_535 }))),
          Flag.optional,
        ),
        cors: Flag.String("cors").pipe(
          Flag.withSchema(Schema.NonEmptyString),
          Flag.withDescription("Additional allowed CORS origin (repeat for multiple origins)"),
          Flag.atLeast(0),
        ),
        service: Flag.Boolean("service").pipe(Flag.withDefault(false)),
        stdio: Flag.Boolean("stdio").pipe(Flag.withDefault(false)),
      },
    }),
    Spec.make("alias-ot", {
      description: "Check whether `ot` is unused and optionally configure `alias ot=\"opentrope\"`",
      params: {
        check: Flag.Boolean("check").pipe(
          Flag.withDescription("Only check availability and print recommendation without editing shell config"),
          Flag.withDefault(false),
        ),
        apply: Flag.Boolean("apply").pipe(
          Flag.withDescription("Write the `ot` alias into your shell rc file when unused"),
          Flag.withDefault(false),
        ),
        yes: Flag.Boolean("yes").pipe(
          Flag.withAlias("y"),
          Flag.withDescription("Skip interactive confirmation when writing the `ot` alias"),
          Flag.withDefault(false),
        ),
        shell: Flag.Literals("shell", ["zsh", "bash", "fish"]).pipe(
          Flag.withDescription("Target shell syntax (auto-detected from $SHELL by default)"),
          Flag.optional,
        ),
        rc: Flag.String("rc").pipe(
          Flag.withDescription("Explicit shell rc file path to inspect or update"),
          Flag.optional,
        ),
      },
    }),
    Spec.make("init", {
      description: "Initialize an OpenTrope novel workspace, variable store, and config",
      globalFlags: ServerFlags,
      params: {
        bookTitle: Argument.String("book-title").pipe(
          Argument.withDescription("Title of the book workspace to initialize"),
          Argument.optional,
        ),
        genre: Flag.String("genre").pipe(
          Flag.withDescription("Story genre / style pack (e.g. 玄幻, 都市, 科幻)"),
          Flag.optional,
        ),
        platform: Flag.String("platform").pipe(
          Flag.withDescription("Target publishing platform (e.g. 番茄, 起点, 七猫, 晋江, 知乎)"),
          Flag.optional,
        ),
        mode: Flag.Literals("mode", ["long", "short"]).pipe(
          Flag.withDescription("Novel workspace format: long (full scaffold) or short (3-file slim)"),
          Flag.withDefault("long"),
        ),
        dir: Flag.String("dir").pipe(
          Flag.withDescription("Target book workspace directory (defaults to current working directory)"),
          Flag.optional,
        ),
        protagonist: Flag.String("protagonist").pipe(
          Flag.withDescription("Default protagonist name for initial variable schema"),
          Flag.optional,
        ),
        force: Flag.Boolean("force").pipe(
          Flag.withDescription("Overwrite existing scaffold files if already present"),
          Flag.withDefault(false),
        ),
        json: Flag.Boolean("json").pipe(Flag.withDescription("Output result as JSON"), Flag.withDefault(false)),
      },
    }),
    Spec.make("import-card", {
      description: "Import one or more SillyTavern CCv2/CCv3 (.png/.json) character cards into a workspace",
      globalFlags: ServerFlags,
      params: {
        files: Argument.String("file").pipe(
          Argument.withDescription("One or more CCv2/CCv3 .png or .json character card files"),
          Argument.variadic({ min: 1 }),
        ),
        dir: Flag.String("dir").pipe(
          Flag.withDescription("Target book workspace directory (defaults to current working directory)"),
          Flag.optional,
        ),
        protagonist: Flag.String("protagonist").pipe(
          Flag.withDescription("Protagonist name override for card projection and {{user}} replacement"),
          Flag.optional,
        ),
        route: Flag.Int("route").pipe(
          Flag.withSchema(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
          Flag.withDescription("Alternate greeting / opening route index (0 = first_mes, 1+ = alternate_greetings)"),
          Flag.optional,
        ),
        dedup: Flag.Boolean("dedup").pipe(
          Flag.withDescription(
            "Deduplicate shared Lorebook entries across multiple cards (default: true for multiple cards; disable with --no-dedup)",
          ),
          Flag.optional,
        ),
        seedOutline: Flag.Boolean("seed-outline").pipe(
          Flag.withDescription("Generate a Chapter 1 outline seed from the selected opening greeting"),
          Flag.optional,
        ),
        json: Flag.Boolean("json").pipe(Flag.withDescription("Output import summary as JSON"), Flag.withDefault(false)),
      },
    }),
    Spec.make("import-preset", {
      description: "Import a SillyTavern Chat Completion Preset JSON and optionally bind it to a provider/model",
      globalFlags: ServerFlags,
      params: {
        file: Argument.String("file").pipe(
          Argument.withDescription("Path to a SillyTavern Chat Completion Preset JSON file"),
        ),
        provider: Flag.String("provider").pipe(
          Flag.withDescription("Provider ID to bind this preset to in opentrope.json (e.g. newapi, openai, *)"),
          Flag.optional,
        ),
        modelGlob: Flag.String("model-glob").pipe(
          Flag.withDescription("Model glob pattern to bind this preset to in opentrope.json (e.g. *glm-5*, *claude*)"),
          Flag.optional,
        ),
        dir: Flag.String("dir").pipe(
          Flag.withDescription("Target book workspace directory (defaults to current working directory)"),
          Flag.optional,
        ),
        json: Flag.Boolean("json").pipe(Flag.withDescription("Output import summary as JSON"), Flag.withDefault(false)),
      },
    }),
    Spec.make("import-chat", {
      description: "Import a SillyTavern .jsonl or .txt chat export into chapters and restore floor history",
      globalFlags: ServerFlags,
      params: {
        file: Argument.String("file").pipe(
          Argument.withDescription("Path to a SillyTavern .jsonl or .txt chat export file"),
        ),
        card: Flag.String("card").pipe(
          Flag.withDescription("Optional accompanying CCv2/CCv3 .png or .json character card"),
          Flag.optional,
        ),
        lorebook: Flag.String("lorebook").pipe(
          Flag.withDescription("Optional accompanying SillyTavern Lorebook JSON file"),
          Flag.optional,
        ),
        mode: Flag.Literals("mode", ["literary_recast", "clean_split"]).pipe(
          Flag.withDescription("Chapter conversion mode: literary_recast or clean_split"),
          Flag.withDefault("literary_recast"),
        ),
        dir: Flag.String("dir").pipe(
          Flag.withDescription("Target book workspace directory (defaults to current working directory)"),
          Flag.optional,
        ),
        title: Flag.String("title").pipe(
          Flag.withDescription("Book title override for the imported workspace"),
          Flag.optional,
        ),
        protagonist: Flag.String("protagonist").pipe(
          Flag.withDescription("Protagonist name override"),
          Flag.optional,
        ),
        deterministic: Flag.Boolean("deterministic").pipe(
          Flag.withDescription("Force local deterministic conversion without calling an LLM"),
          Flag.withDefault(false),
        ),
        json: Flag.Boolean("json").pipe(Flag.withDescription("Output import summary as JSON"), Flag.withDefault(false)),
      },
    }),
    Spec.make("export-card", {
      description: "Export OpenTrope character(s) and Worldbook back to SillyTavern CCv3 JSON or PNG",
      globalFlags: ServerFlags,
      params: {
        target: Argument.String("character-or-dir").pipe(
          Argument.withDescription("Character name, .card.json file path, or book workspace directory to export"),
        ),
        out: Flag.String("out").pipe(
          Flag.withDescription("Output file path for the exported CCv3 card"),
          Flag.optional,
        ),
        format: Flag.Literals("format", ["png", "json"]).pipe(
          Flag.withDescription("Export format: png or json (auto-inferred from --out extension when omitted)"),
          Flag.optional,
        ),
        includeLorebook: Flag.Boolean("include-lorebook").pipe(
          Flag.withDescription(
            "Embed workspace Worldbook/Lorebook entries into the exported card (default: true; disable with --no-include-lorebook)",
          ),
          Flag.optional,
        ),
        dir: Flag.String("dir").pipe(
          Flag.withDescription("Book workspace directory (defaults to target dir or current working directory)"),
          Flag.optional,
        ),
        cover: Flag.String("cover").pipe(
          Flag.withDescription("Optional cover PNG image path when exporting to PNG format"),
          Flag.optional,
        ),
        json: Flag.Boolean("json").pipe(Flag.withDescription("Output export summary as JSON"), Flag.withDefault(false)),
      },
    }),
    Spec.make("import-manuscript", {
      description:
        "Import a novel manuscript (.txt/.md/.epub/.docx file or directory) into chapters with encoding auto-detection and incremental updates",
      globalFlags: ServerFlags,
      params: {
        source: Argument.String("file-or-dir").pipe(
          Argument.withDescription("Path to a .txt/.md/.epub/.docx manuscript file or directory of chapter files"),
        ),
        dir: Flag.String("dir").pipe(
          Flag.withDescription("Target book workspace directory (defaults to current working directory)"),
          Flag.optional,
        ),
        title: Flag.String("title").pipe(
          Flag.withDescription("Book title override for the imported workspace"),
          Flag.optional,
        ),
        splitRegex: Flag.String("split-regex").pipe(
          Flag.withDescription("Custom regular expression pattern for chapter heading lines"),
          Flag.optional,
        ),
        encoding: Flag.Literals("encoding", ["auto", "utf-8", "gb18030"]).pipe(
          Flag.withDescription("Text encoding for .txt/.md files: auto (UTF-8/UTF-16/GB18030), utf-8, or gb18030"),
          Flag.withDefault("auto"),
        ),
        append: Flag.Boolean("append").pipe(
          Flag.withDescription("Append imported chapters starting after the highest existing chapter number"),
          Flag.withDefault(false),
        ),
        fromChapter: Flag.Int("from-chapter").pipe(
          Flag.withSchema(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
          Flag.withDescription("Start importing from chapter number N onward (1-based)"),
          Flag.optional,
        ),
        deterministic: Flag.Boolean("deterministic").pipe(
          Flag.withDescription("Skip LLM reverse-engineering and only split/import chapters locally"),
          Flag.withDefault(false),
        ),
        protagonist: Flag.String("protagonist").pipe(
          Flag.withDescription("Protagonist name override for workspace init and reverse-engineered character cards"),
          Flag.optional,
        ),
        json: Flag.Boolean("json").pipe(Flag.withDescription("Output import summary as JSON"), Flag.withDefault(false)),
      },
    }),
    Spec.make("pack", {
      description: "Package an OpenTrope workspace into a portable .otpack archive (never includes API keys or providers)",
      globalFlags: ServerFlags,
      params: {
        dir: Argument.String("dir").pipe(
          Argument.withDescription("Workspace directory to pack (defaults to current working directory)"),
          Argument.optional,
        ),
        includeManuscript: Flag.Boolean("include-manuscript").pipe(
          Flag.withDescription("Include 正文/ manuscript chapters (excluding 正文/.history/)"),
          Flag.withDefault(false),
        ),
        full: Flag.Boolean("full").pipe(
          Flag.withDescription("Create a full backup including 正文/ and 追踪/state.db (still excludes keys, providers, and history)"),
          Flag.withDefault(false),
        ),
        out: Flag.String("out").pipe(
          Flag.withDescription("Output .otpack archive file path (defaults to <title>.otpack in current directory)"),
          Flag.optional,
        ),
        json: Flag.Boolean("json").pipe(Flag.withDescription("Output pack summary and manifest as JSON"), Flag.withDefault(false)),
      },
    }),
    Spec.make("unpack", {
      description: "Verify and extract an .otpack archive into a workspace directory",
      globalFlags: ServerFlags,
      params: {
        file: Argument.String("file").pipe(
          Argument.withDescription("Path to the .otpack archive file to unpack"),
        ),
        dir: Flag.String("dir").pipe(
          Flag.withDescription("Target workspace directory (defaults to current working directory)"),
          Flag.optional,
        ),
        yes: Flag.Boolean("yes").pipe(
          Flag.withAlias("y"),
          Flag.withDescription("Overwrite existing conflicting files without prompting"),
          Flag.withDefault(false),
        ),
        json: Flag.Boolean("json").pipe(Flag.withDescription("Output unpack summary as JSON"), Flag.withDefault(false)),
      },
    }),
  ],
})

export const Commands = Root
