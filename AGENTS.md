# OpenTrope contributor and agent guide

This file is for humans and coding agents working in this repository. OpenTrope is an AGPL-3.0-only AI writing and interactive-roleplay agent built as a fork of OpenCode (MIT). Keep upstream attribution in `NOTICE` intact.

## Branches and upstream sync

- The default (and only long-lived) branch is `main`. Base branches and worktrees on `origin/main`, target PRs at `main`, and diff against `origin/main` unless told otherwise.
- Do not push an upstream `dev` mirror branch to `origin` (keeping upstream `.github/workflows/*` off the fork avoids accidental upstream workflow runs).
- To take upstream OpenCode changes, fetch directly from upstream locally (`git fetch https://github.com/anomalyco/opencode.git dev`) and merge `FETCH_HEAD` into `main` on a short-lived branch, resolving conflicts there and keeping `.github/workflows/` limited to OpenTrope's workflows. Prefer merges over rebases for upstream syncs so history stays traceable.
- Keep upstream code in its original paths and under its original `@opencode/*` package names, and keep OpenTrope changes to upstream files small. That is what keeps upstream merges cheap. Put new functionality in the OpenTrope packages instead.
- Use a short branch name of at most three words, separated by hyphens. Do not use slashes or type prefixes such as `feat/` or `fix/`. Examples: `card-import-fix`, `slot-fallback`, `regenerate-sdk`.

## Toolchain

- Bun `1.4.4`, pinned in the `packageManager` field of the root `package.json`. Install with `bun install` from the repository root.
- Run the CLI from source with `bun run dev [directory]`.
- The published npm package is `opentrope`, which installs the `opentrope` and `otr` commands. Native binaries ship as `@opentrope/cli-<platform>` optional dependencies.

## Package layout

OpenTrope packages (new code goes here):

- `packages/tavern-compat` (`@opentrope/tavern-compat`): SillyTavern compatibility. CCv2/CCv3 PNG/JSON cards, World Info recursion, Chat Completion presets (PromptManager), regex scripts, macros and the offline QuickJS sandbox. Ported SillyTavern logic is AGPL-3.0; keep its attribution.
- `packages/story-state` (`@opentrope/story-state`): MVU dynamic variable tree, copy-on-write snapshots and branches, dual-track settlement and layered summaries.
- `packages/story-core` (`@opentrope/story-core`): `plan` / `write` / `tavern` mode orchestration, preset routing, Stream-to-Disk pipeline, oh-story skills and subagents, and analyze/import workflows.
- `packages/tui-story` (`@opentrope/tui-story`): terminal panels for variables, outline/chapter trees, floor logs and preset/lorebook switches.

Upstream OpenCode packages (`packages/core`, `cli`, `tui`, `server`, `schema`, `protocol`, `client`, `sdk`, `plugin`, `util`, `app`, `desktop` and siblings) keep their original paths and `@opencode/*` names. OpenTrope integration code in them is kept in clearly named files where possible (for example `packages/core/src/opentrope/`, `packages/cli/src/commands/handlers/opentrope/`, and `opentrope-*.test.ts`). `services/site` is upstream's website and is frozen and unused.

Runtime isolation matters: OpenTrope reads only `opentrope.json(c)` / `.opentrope/` and uses the `opentrope` XDG directories (`OPENTROPE_*_DIR` overrides). Do not reintroduce reads of `opencode.json`, `~/.config/opencode`, or upstream vendor-locked auth and endpoints.

## Architecture rules kept from upstream

- After changing the public Protocol or Server `HttpApi`, run `bun run generate` from `packages/client`. Do not edit generated client files directly.
- Keep runtime dependencies directed from Schema to Core and Protocol, then from Core and Protocol to Server. Client runtime code may depend on Schema and Protocol but never Core or Server; `sdk` composes Client, Core, and Server.
- The four OpenTrope packages do not depend on any `@opencode/*` package (dependency direction: `tavern-compat` and `story-state` → `story-core` → `tui-story`). Upstream packages may depend on them, never the reverse. The bridge into the runtime lives in `packages/core/src/opentrope/` (plugins, LLM adapter, model slots, gateway, HTTP service).

## Commits and PRs

- Use conventional commit-style messages and PR titles: `type(scope): summary`.
- Valid types are `feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `ci` and `build`. Scopes are optional and must be a single `[a-zA-Z0-9-]+` package or area name (for example `story-core`, `tavern-compat`, `story-state`, `tui-story`, `core`, `cli`, `tui`, `server`, `release`). Do not use comma-separated or multi-package scopes; pick the primary package or omit the scope.
- Examples: `fix(tavern-compat): honor negative insertion order`, `feat(story-core): add clean_split chat import`, `docs: update agent guide`.
- This repository does not use Changesets. Do not add `.changeset` files.
- PR descriptions follow the organization template from `opentrope/.github`. Keep each PR focused on one logical change. For UI changes, include before/after screenshots or a short recording when practical.
- Never commit API keys, tokens, gateway URLs with embedded credentials, or personal data. Use `{env:NAME}` substitution in config and environment variables in tests. Live-provider smoke tests (`bun run smoke:live`) read credentials from the environment only and never run in CI.
- Do not commit third-party character cards, presets or chat logs unless their license allows redistribution. Test fixtures should be synthetic.

## Licensing

- The whole repository is `AGPL-3.0-only`. New packages must declare `"license": "AGPL-3.0-only"`.
- Upstream MIT code (OpenCode, oh-story-claudecode) and AGPL code (SillyTavern) keep their notices in `NOTICE`. Update `NOTICE` when you vendor or port code from another project.
- Projects without a license (for example LittleWhiteBox) must not be copied from. Features inspired by them are clean-room reimplementations.

## Style guide

### General principles

- Keep things in one function unless composable or reusable.
- Validate unknown values once at the boundary that owns them. Pass typed values inward instead of repeating `typeof value === "object"` and property-existence checks. Do not defensively revalidate values already guaranteed by a schema, constructor, or internal type.
- Do not extract single-use helpers preemptively. Inline the logic at the call site unless the helper is reused, hides a genuinely complex boundary, or has a clear independent name that improves the caller.
- Before adding complexity for a speculative or vanishingly unlikely race or security edge case, explain the concrete failure mode, likelihood, and complexity cost and get buy-in. Do not silently expand scope for theoretical robustness.
- Avoid `try`/`catch` where possible.
- Avoid using the `any` type.
- Use Bun APIs when possible, like `Bun.file()`.
- Rely on type inference when possible; avoid explicit type annotations or interfaces unless necessary for exports or clarity.
- Prefer functional array methods (flatMap, filter, map) over for loops; use type guards on filter to maintain type inference downstream.
- In `src/config`, follow the existing self-export pattern at the top of the file (for example `export * as ConfigAgent from "./agent.js"`) when adding a new config module.
- In Effect generators, bind services to named variables before calling methods. Do not use nested service yields such as `yield* (yield* Foo.Service).bar()`.
- Reduce total variable count by inlining when a value is only used once.

```ts
// Good
const journal = await Bun.file(path.join(dir, "journal.json")).json()

// Bad
const journalPath = path.join(dir, "journal.json")
const journal = await Bun.file(journalPath).json()
```

### Destructuring

Avoid unnecessary destructuring. Use dot notation to preserve context.

```ts
// Good
obj.a
obj.b

// Bad
const { a, b } = obj
```

### Imports

- Never alias imports. Do not use `import { foo as bar } from "..."` or renamed imports like `resolve as pathResolve`.
- Never use type-position `import("...")` references. Only when two imports genuinely collide on a name and no other option exists, an aliased type import (`import type { Plugin as PluginDefinition } from "..."`) is permitted as a last resort.
- Never use star imports. Do not use `import * as Foo from "..."` or `import type * as Foo from "..."`.
- If a namespace-style value is needed, import the module's own exported namespace by name, for example `import { Project } from "@opencode/core/project"`, then reference `Project.ID`.
- Prefer dynamic imports for heavy modules that are only needed in selected code paths, especially in startup-sensitive entrypoints. Destructure dynamic import bindings near the top of the narrowest scope that needs them. Avoid inline chains such as `(await import("./module")).value()`.

### Variables and control flow

Prefer `const` over `let`. Use ternaries or early returns instead of reassignment. Avoid `else` statements; prefer early returns.

```ts
// Good
const foo = condition ? 1 : 2

function bar() {
  if (condition) return 1
  return 2
}
```

### Complex logic

- When a function has several validation branches or supporting details, make the main function read as the happy path and move supporting details into small helpers below it.
- Do not over-abstract simple expressions into many single-use helpers; extract only when it names a real concept.
- Do not return `Effect` from helpers unless they actually perform effectful work. Synchronous parsing, validation, and option building should stay synchronous.
- Prefer Effect schema helpers such as `Schema.UnknownFromJsonString` and `Schema.decodeUnknownOption` over manual `JSON.parse` wrapped in `Effect.try` when parsing untrusted JSON strings.
- Add comments for non-obvious constraints and surprising behavior, not for obvious assignments or control flow.

### Schema definitions (Drizzle)

Use snake_case for field names so column names don't need to be redefined as strings.

```ts
const table = sqliteTable("session", {
  id: text().primaryKey(),
  project_id: text().notNull(),
  created_at: integer().notNull(),
})
```

### Experimental API

- An experimental endpoint lives at `/api/experimental/<group>/...`, its OpenAPI identifier is `experimental.<group>.<method>`, and it lands in the SDK as `client.experimental.<group>.<method>`. Its description says "Experimental: may change without compatibility guarantees." The OpenTrope service lives under `/api/experimental/opentrope`.
- `packages/protocol/test/experimental-identifiers.test.ts` enforces the path and identifier match in both directions.
- An experimental field or parameter on a stable endpoint goes under an `experimental` key (`experimental.<name>`), the same way config does (`config.experimental.*`).
- New endpoints and new default behaviors start experimental. Experimental HTTP routes change without aliases: rename or remove the route, then update the callers.

### Feature flags

- Gate risky behavior, or behavior that lands over several PRs, with a key and a description in `packages/schema/src/config/flag.ts`, and read it with `Flag.enabled("<key>")` from `@opencode/core/flag`.
- Flags default to on in local and dev builds and off in releases, except `optInOnly` flags, which require an explicit `OPENCODE_FLAGS=<key>` or `experimental.<key>: true` in every build. (The environment variable keeps its upstream name.)
- Ship a feature by deleting its flag and the checks that read it.

## TUI

- Choose theme tokens by semantic role, not by their current color. Do not use raw `theme.hue` values or borrow an unrelated semantic token to achieve a preferred appearance. If the theme lacks a token for the required role, extend the theme schema, defaults, resolution, and types first.
- Use `text.feedback` and `background.feedback` only for outcome or status feedback. Use `formfield` states for form-control text, ordinals, and selection markers, and `action` states for actions.
- When changing the public theme token surface, verify the built-in light and dark defaults and the custom-theme fallback path.
- For a TUI story, add a fixture-driven story under `packages/tui/src/feature-plugins/system/storybook`, register it in `index.tsx`, render the real production component, and keep side effects local to the story.
- User-visible branding is OpenTrope (`opentrope` / `otr`). Do not reintroduce "OpenCode" in banners, help text, or error screens.

## Plugin loading

- Plugins load asynchronously. Server handlers never wait for them, never retry until something appears, and never turn slow plugins into a timeout or 503.
- The server answers with what is loaded now. Clients make sure what they need is loaded before they call: long-lived clients refresh on the matching `*.updated` event, one-shot clients (CLI commands, ACP, SDK callers) wait on their side. See `packages/cli/src/services/plugin-startup.ts`.

## Session core

- Keep durable events minimal: record irreducible new facts and do not repeat state derivable by folding the ordered aggregate history.
- Keep durable prompt admission separate from model execution (`session.inbox.enqueued` / `session.inbox.delivered`).
- Each step is one explicit `llm.stream` call that continues from reloaded history. Do not add an in-memory tool loop. One step is one logical LLM call; do not call a single call a "turn".

## Testing

- Avoid mocks as much as possible; do not use `globalThis.*` unless it's the only option. Test actual implementation; do not duplicate logic into tests.
- Tests cannot run from the repository root (guarded by `[test] root = "./do-not-run-tests-from-root"` in `bunfig.toml`). Run them from package directories, for example `cd packages/story-core && bun test`.
- The end-to-end suite uses a scripted mock provider and needs no credentials: `bun run test:e2e`.
- Before writing or changing tests, read the matching skill in `.opencode/skills`: `unit-tests` (bun test), `tui-tests` (OpenTUI renderer tests), `app-e2e-tests` or `component-tests`.

## Checks

- During focused iteration, run `bun typecheck` from the affected package directory. Never run `tsc` directly; when `bun check` and `bun run typecheck:tsc` disagree, `tsc` is the source of truth.
- `bun run check` from the root runs the full lint and type-check.
- CI (`.github/workflows/ci.yml`) runs on pushes and PRs to `main`. Reproduce its steps locally before pushing.

## Releases

- Releases are cut by pushing a `v*` tag (for example `v0.1.0-alpha.1`). `.github/workflows/release.yml` builds the five platform binaries and publishes the npm packages with npm trusted publishing (provenance, no npm tokens) through the protected `npm-release` environment.
- Validate packaging locally with `bun run pack:opentrope --dry-run`.
- Never publish from a personal machine or account, and never add npm tokens to the repository or workflows.
