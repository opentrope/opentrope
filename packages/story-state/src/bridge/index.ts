/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * Bridge module barrel exports (xbgetvar soft-linker, VariableAccessor, WorldInfo Pre-Scan Projector).
 */

export {
  createVariableAccessor,
  extractXbGetVarMacros,
  loadProjectXbGetVarMap,
  matchXbSemanticCategory,
  parseProjectXbGetVarMap,
  parseXbGetVarExpression,
  resolveXbGetVar,
  resolveXbGetVarDetailed,
  xbGetVarMapFileSchema,
  xbGetVarMappingTargetSchema,
  xbGetVarStructuredTargetSchema,
  XbVarBridge,
  type CreateVariableAccessorOptions,
  type DiscoveredXbMacro,
  type ParsedXbGetVarKey,
  type XbGetVarMappingTarget,
  type XbGetVarProjectMap,
  type XbVarBridgeOptions,
  type XbVarContext,
} from "./xbgetvar.ts"

export {
  serializeForWorldInfoScan,
  type WorldInfoScanOptions,
} from "./worldinfo-projector.ts"
