---
name: pull-request
description: Use when preparing, opening, or editing a GitHub pull request in OpenTrope (before running gh pr create or gh pr edit). Enforces branch targeting, conventional PR titles, the org-level PR checklist from opentrope/.github, PR sizing, and pre-push verification.
---

# Opening and Updating Pull Requests

Run this checklist before `gh pr create` (or when updating an existing PR with `gh pr edit`). Automated checks run in `.github/workflows/ci.yml`.

## 1. Branch and Base

- Base branches on `origin/main` and target `main` unless told otherwise. Never target `dev` — `dev` is an untouched mirror of upstream OpenCode.
- Branch name: at most three hyphen-separated words, with no slashes or type prefixes (`card-import-fix`, not `feat/card-import-fix`).

## 2. Size and Scope

Inspect `git diff --stat origin/main...HEAD` before opening:

- Keep each PR focused on one logical change.
- If a diff combines independent features across many files, split it into smaller PRs before opening.
- Never commit API keys, tokens, private gateway URLs, personal data, or third-party copyrighted cards/presets/excerpts. Use synthetic fixtures and `{env:NAME}` config placeholders.

## 3. Pre-Push Verification

- Run `bun typecheck` (or `bun run typecheck:tsc` when verifying against `tsc`) in the affected package directories, and run `bun run lint` when touching linted areas.
- After changing the public Protocol or Server `HttpApi`, run `bun run generate` from `packages/client`.
- Run relevant tests from each affected package directory (never from the repo root — `bun test` at root is guarded). For cross-package story changes, run `bun run test:e2e`.
- Reproduce the steps in `.github/workflows/ci.yml` locally before pushing.

## 4. PR Title

Use conventional commit format:

```regex
^(feat|fix|docs|chore|refactor|test|ci|build)\s*(\([a-zA-Z0-9-]+\))?\s*:
```

- Use a **single** `[a-zA-Z0-9-]+` scope (for example `story-core`, `tavern-compat`, `story-state`, `tui-story`, `core`, `cli`, `tui`, `server`, `release`) or omit the scope.
- Do not use comma-separated scopes like `feat(core,tui):`.

## 5. PR Description

This repository inherits its PR template from the organization repository [`opentrope/.github/PULL_REQUEST_TEMPLATE.md`](https://github.com/opentrope/.github/blob/main/PULL_REQUEST_TEMPLATE.md). Use its sections and checklists:

```markdown
## Summary

<!-- Describe what this pull request changes and why. Link related issues using `Closes #123`. -->

## Affected Package(s)

- [ ] **Story & Native TUI** (`packages/story-state`, `packages/story-core`, `packages/tui-story`)
- [ ] **Tavern Compatibility** (`packages/tavern-compat`)
- [ ] **Upstream-Trackable Base** (`packages/schema`, `packages/core`, `packages/cli`, `packages/tui`, `packages/app`)
- [ ] **Site / Documentation** (`opentrope-site`, EN & ZH)
- [ ] **Org / Governance** (`opentrope/.github`)

## Verification

<!-- Describe the tests or builds you ran (e.g., `bun test`, `bun typecheck`, `bun run test:e2e`). -->

- [ ] Unit / integration tests added or updated and passing locally
- [ ] TypeScript typecheck / production build passes cleanly

## Compliance & Hygiene Checklist

- [ ] Changes preserve upstream MIT/AGPL-3.0 notices where applicable and keep clean modular package boundaries.
- [ ] Clean-room rule upheld (no source code copied from unlicensed third-party repositories).
- [ ] Zero third-party copyrighted cards, novel excerpts, proprietary presets, or API credentials included in diffs or test fixtures.
- [ ] Bilingual documentation (EN `/` and ZH `/zh/`) updated if user-facing behavior or configuration changed.
```

Remove placeholder comments, check the applicable boxes, and include before/after screenshots or a short recording for UI changes when practical.

Verify all of the above before calling `gh pr create`.
