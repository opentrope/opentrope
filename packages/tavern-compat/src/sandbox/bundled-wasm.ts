/**
 * OpenTrope Tavern Compatibility Engine — Bundled QuickJS WASM Hook
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Defaults to `undefined` during development and tests so `quickjs-emscripten`
 * loads `emscripten-module.wasm` directly from `node_modules`.
 * Replaced at compile time by `opentropeTemplatesPlugin` in `packages/cli/script/opentrope-templates.ts`
 * so standalone `bun build --compile` binaries embed and load QuickJS WASM offline.
 */
export const bundledQuickJsWasm: (() => ArrayBuffer) | undefined = undefined
