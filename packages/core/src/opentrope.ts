export * as OpenTrope from "./opentrope.js"

export {
  STRIPPED_VENDOR_PROVIDERS,
  PROTOCOL_PACKAGES,
  PROVIDER_TEMPLATES,
  VendorLockedEndpointError,
  isVendorLockedEndpoint,
  getProviderTemplate,
  listProviderTemplates,
  normalizeBaseURL,
  resolveMappedModelID,
  inferProtocolFromPackage,
  resolveGatewayProvider,
  buildGatewayRuntimeModel,
  type GatewayTemplateModel,
  type ProviderGatewayTemplate,
  type GatewayProviderConfig,
  type ResolvedGatewayProvider,
} from "./opentrope/gateway.js"

export {
  AGENT_SLOT_DEFAULTS,
  resolveModelSlot,
  slotForAgent,
  resolveSlotForAgent,
  globMatch,
  matchPresetBinding,
  mergeOpenTropeConfig,
  type ModelSlotName,
  type PrimaryMode,
  type PresetBinding,
  type StreamToDiskConfig,
  type ModelSelectionRef,
  type ResolvedModelSlot,
  type OpenTropeSlotConfigInput,
  type PresetBindingLike,
  type MergedOpenTropeConfig,
} from "./opentrope/slots.js"

export {
  HOST_FILE_MUTATION_TOOLS,
  PRIMARY_MODE_SPECS,
  resolvePrimaryMode,
  createOpenTropeHookBus,
  registry as OpenTropeHooks,
  applyCreativeTurnToSessionContext,
  type PrimaryModeSpec,
  type CreativeTurnContext,
  type SamplingOverrides,
  type CreativeTurnDirective,
  type PromptScopeContext,
  type ScopedPromptTransform,
  type OpenTropeHookHandlers,
  type OpenTropeHookBus,
  type MutableSessionHookView,
} from "./opentrope/hooks.js"

export { Plugin as OpenTropeGatewayPlugin } from "./opentrope/gateway-plugin.js"
export { Plugin as OpenTropeModesPlugin } from "./opentrope/modes-plugin.js"
