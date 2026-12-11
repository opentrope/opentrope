/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Bridge module barrel exports (xbgetvar soft-linker, VariableAccessor, WorldInfo Pre-Scan Projector).
 */

export {
  createVariableAccessor,
  extractXbGetVarMacros,
  matchXbSemanticCategory,
  parseXbGetVarExpression,
  resolveXbGetVar,
  resolveXbGetVarDetailed,
  XbVarBridge,
  type CreateVariableAccessorOptions,
  type DiscoveredXbMacro,
  type ParsedXbGetVarKey,
  type XbVarBridgeOptions,
  type XbVarContext,
} from "./xbgetvar.ts"

export {
  serializeForWorldInfoScan,
  type WorldInfoScanOptions,
} from "./worldinfo-projector.ts"
