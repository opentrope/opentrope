/**
 * @opentrope/tavern-compat
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 * Copyright (C) 2026 OpenTrope Contributors
 *
 * SillyTavern-compatible CCv2/CCv3 Character Card codec & importer, World Info
 * recursion engine, Preset PromptManager, Regex script engine, Macro/STscript
 * evaluator, offline QuickJS WASM EJS sandbox, and tavern_helper security
 * interceptor.
 */

export const PACKAGE_NAME = "@opentrope/tavern-compat" as const

// Shared types & SillyTavern-compatible enums
export * from "./types.ts"

// CCv2 / CCv3 Card PNG/JSON Codec, Classifier, Deduplicator & Workspace Projector
export {
  createMinimalPng,
  decodeCardFromJson,
  decodeCardFromPng,
  encodeCardToJson,
  encodeCardToPng,
  exportAsV2,
  normalizeToV3,
} from "./card/png-codec.ts"

export {
  classifyCard,
  classifyLorebookEntry,
  detectAlternateGreetings,
  detectSwitchGroups,
  hasEjsSyntax,
  isInitVarEntry,
  isXmlWrapperEntry,
} from "./card/classifier.ts"

export {
  computeEntryFingerprint,
  deduplicateMultiCardLorebooks,
  projectCardToWorkspace,
  writeProjectedWorkspace,
} from "./card/importer.ts"

// SillyTavern-Compatible World Info Engine
export {
  WorldInfoEngine,
  estimateTokens,
  scanWorldInfo,
} from "./world-info/engine.ts"

// Chat Completion Preset Parser, Overlay & PromptManager
export {
  DEFAULT_PROMPT_ORDER_CHARACTER_ID,
  KNOWN_MARKER_IDENTIFIERS,
  applyPresetOverlay,
  createWriteModeOverlay,
  extractSamplingParams,
  getOrderedPrompts,
  parsePreset,
  selectPromptOrderGroup,
} from "./preset/parser.ts"

export {
  PromptManager,
  assemblePrompt,
} from "./preset/prompt-manager.ts"

// SillyTavern Regex Engine & Prose Noise Stripper
export {
  applyRegexScript,
  compileRegexString,
  escapeRegExp,
  runRegexScripts,
  stripStatusBlocksAndThinking,
  type StripProseNoiseOptions,
  type StripProseNoiseResult,
} from "./regex/engine.ts"

// Macro & STscript Evaluator, QuickJS WASM EJS Sandbox, and TavernHelper Security Interceptor
export {
  evaluateDiceRoll,
  evaluateMacros,
  evaluateStScript,
  getPathValue,
  setPathValue,
} from "./sandbox/macros.ts"

export {
  QuickJsEjsSandbox,
  compileEjsToJs,
  renderEjsTemplate,
} from "./sandbox/quickjs-ejs.ts"

export { inspectTavernHelper } from "./sandbox/tavern-helper-interceptor.ts"
