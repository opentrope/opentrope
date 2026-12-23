export * as ConfigProviderPlugin from "./provider.js"

import type { ModelEditor } from "@opencode/plugin/effect/model"
import type { ProviderEditor } from "@opencode/plugin/effect/provider"
import { define } from "@opencode/plugin/effect/plugin"
import { Document, type Entry } from "@opencode/schema/config"
import { ConfigProvider } from "@opencode/schema/config/provider"
import { Money } from "@opencode/schema/money"
import { Effect, Option, Stream } from "effect"
import { Bus } from "../../bus.js"
import { Config } from "../../config.js"
import { Credential } from "../../credential.js"
import { Flag } from "../../flag.js"
import { Model } from "../../model.js"
import { Provider } from "../../provider.js"
import { Variant } from "../../variant.js"
import { ConfigIntegration } from "../integration.js"
import { ConfigEntryObserver } from "./entry-observer.js"
import { decodeGatewaySecretHeaders } from "../../opentrope/config-store.js"
import {
  inferBuiltinProviderProtocol,
  isGatewayHeadersIntegrationID,
  isVendorLockedEndpoint,
  normalizeOfficialProviderBaseURL,
  providerIdFromGatewayHeadersIntegrationID,
  resolveGatewayProvider,
  resolveMappedModelID,
  STRIPPED_VENDOR_PROVIDERS,
} from "../../opentrope/gateway.js"

export const Plugin = define({
  id: "opencode.config.provider",
  effect: Effect.fn(function* (ctx) {
    const config = yield* Config.Service
    const flags = yield* Flag.Service
    const credentials = Option.getOrUndefined(yield* Effect.serviceOption(Credential.Service))
    const bus = Option.getOrUndefined(yield* Effect.serviceOption(Bus.Service))
    const secretHeadersByProvider = new Map<string, Record<string, string>>()
    const loadSecretHeaders = Effect.fn("ConfigProviderPlugin.loadSecretHeaders")(function* () {
      secretHeadersByProvider.clear()
      if (!credentials) return
      const all = yield* credentials.all().pipe(Effect.orElseSucceed(() => []))
      for (const item of all) {
        const providerID = providerIdFromGatewayHeadersIntegrationID(item.integrationID)
        if (!providerID) continue
        const decoded = decodeGatewaySecretHeaders(item.value)
        if (decoded) secretHeadersByProvider.set(providerID, decoded)
      }
    })
    yield* loadSecretHeaders()
    const loaded = yield* ConfigEntryObserver.observe(
      config,
      ctx.event,
      ctx.integration.reload().pipe(Effect.andThen(ctx.provider.reload())),
    )
    if (credentials && bus) {
      yield* bus.subscribe([Credential.Event.Updated, Credential.Event.Switched]).pipe(
        Stream.filter((event) => isGatewayHeadersIntegrationID(event.data.integrationID)),
        Stream.runForEach(() => loadSecretHeaders().pipe(Effect.andThen(ctx.provider.reload()))),
        Effect.forkScoped({ startImmediately: true }),
      )
    }
    yield* flags.changes().pipe(
      Stream.filter((changed) => changed.has("identities")),
      Stream.runForEach(() => ctx.integration.reload().pipe(Effect.andThen(ctx.provider.reload()))),
      Effect.forkScoped({ startImmediately: true }),
    )
    // A provider that names an identity sends that identity's token. Its sign-in is the identity's (see
    // ConfigIdentityPlugin), so it gets no key method of its own, and no entry when it has no integration of its own.
    const identity = (item: ConfigProvider.Info) => (flags.current().identities.enabled ? item.identity : undefined)
    yield* ctx.integration.transform((integrations) => {
      for (const [id, provider] of configuredProviders(loaded.entries)) {
        const integrationID = id
        if (identity(provider) && !integrations.get(integrationID)) continue
        if (!integrations.get(integrationID)) {
          integrations.method.update({
            integrationID,
            method: { type: "key", label: "Manually enter API Key" },
          })
        }
        integrations.update(integrationID, (integration) => {
          integration.name = provider.name || integration.name
        })
        if (provider.env !== undefined) {
          integrations.method.update({
            integrationID,
            method: { type: "env", names: [...provider.env] },
          })
        }
      }
    })

    const sources = {
      defaultModel: undefined as Document["info"]["model"],
      models: new Map<
        ConfigProvider.Info,
        {
          readonly providerID: string
          readonly models: ReadonlyMap<string, { readonly inherit: boolean; readonly base?: Model.Info }>
        }
      >(),
    }
    yield* ctx.provider.transform((providers) => {
      const next: typeof sources.models = new Map()
      for (const [id, item] of configuredProviders(loaded.entries)) {
        const providerID = id
        const { current, source, changed } = overlayProvider(providers, providerID, item)
        const named = identity(item)
        if (named)
          providers.update(providerID, (provider) => {
            provider.experimental = { ...provider.experimental, identity: named }
          })
        const definitions = new Map<string, { readonly inherit: boolean; readonly base?: Model.Info }>()
        for (const [id, config] of Object.entries(item.models ?? {})) {
          const base = source?.models.get(config.modelID ?? id) ?? source?.models.get(id)
          const inherit = changed || !current?.models.has(id)
          // Bind the source at this point in the provider fold. Later source edits/removal
          // and its credential availability must not change an already-defined alias.
          definitions.set(id, { inherit, base: base && structuredClone(base) })
          if (!inherit) continue
          providers.models.update(providerID, id, (model) => {
            if (base) Object.assign(model, structuredClone(base))
            if (item.package !== undefined) model.package = undefined
          })
        }
        // A configured provider baseURL replaces every catalog per-model endpoint, not only those of configured
        // models. Configured per-model settings are applied later and still win.
        const effectiveBaseURL = item.baseURL ?? item.settings?.baseURL
        if (effectiveBaseURL !== undefined)
          for (const [id, model] of providers.get(providerID)?.models ?? [])
            if (model.settings?.baseURL !== undefined)
              providers.models.update(providerID, id, (model) => {
                delete model.settings?.baseURL
              })
        // Register aliases declared in `modelMap` so custom gateway model ID mappings work out of the box.
        if (item.modelMap) {
          for (const [aliasID, remoteID] of Object.entries(item.modelMap)) {
            if (!remoteID) continue
            providers.models.update(providerID, aliasID, (model) => {
              model.modelID = Model.ID.make(remoteID)
              if (item.package !== undefined || item.protocol !== undefined || item.template !== undefined) {
                model.package = undefined
              }
            })
          }
        }
        next.set(item, { providerID, models: definitions })
      }
      for (const [item, definition] of next) {
        for (const [id, config] of Object.entries(item.models ?? {})) {
          if (config.limit === undefined) continue
          providers.models.update(definition.providerID, id, (model) => {
            model.limit = { ...model.limit, ...config.limit }
          })
        }
      }
      for (const [providerID, secretHeaders] of secretHeadersByProvider) {
        if (!providers.get(providerID)) continue
        providers.update(providerID, (provider) => {
          provider.headers = Provider.mergeHeaders(provider.headers, secretHeaders)
        })
      }
      sources.defaultModel = Config.latest(loaded.entries, "model")
      sources.models = next
    })

    // Keep explicit model overrides in their late registration position, after external
    // model transforms. They can recreate or re-enable a model within an available provider.
    yield* ctx.model.transform((models) => {
      const configuredDefault = sources.defaultModel
      if (configuredDefault !== undefined) models.default.set(configuredDefault.providerID, configuredDefault.model)
      // The provider transform already seeded each alias from its base, so only start again from the base when an
      // earlier transform removed the model, or when a later document resets a model an earlier one configured.
      // Otherwise edits from external model transforms would be lost.
      const configured = new Set<string>()
      for (const [item, definition] of sources.models) {
        const providerID = definition.providerID
        for (const [id, config] of Object.entries(item.models ?? {})) {
          const source = definition.models.get(id)
          const existing = models.get(providerID, id)
          const hadVariants = (existing?.variants.length ?? 0) > 0
          const key = JSON.stringify([providerID, id])
          const inherit = !existing || (source?.inherit === true && configured.has(key))
          configured.add(key)
          overlay(
            models,
            models.provider.get(providerID)?.provider.package,
            item,
            providerID,
            id,
            config,
            inherit && source?.base ? { base: source.base } : undefined,
          )
          // Inherited variants are spelled for the base model's package, so a package override needs fresh ones.
          // A base without variants has no reasoning support to respell.
          const repackaged =
            source?.base !== undefined &&
            source.base.variants.length > 0 &&
            models.get(providerID, id)?.package !== source.base.package
          if (
            config.variants === undefined &&
            config.capabilities?.reasoning === undefined &&
            // Custom models start without variants, so non-empty variants here came from an earlier transform.
            ((!source?.base && !hadVariants) || repackaged)
          )
            models.update(providerID, id, (model) => {
              model.variants = [
                ...Variant.resolve({
                  ...model,
                  package: model.package ?? models.provider.get(providerID)?.provider.package,
                }),
              ]
            })
        }
      }
    })
  }),
})

// Integration documents are left out: their providers authenticate with the integration's connection, so they add no
// integration or method, and the integration's own plugin applies them earlier in the provider chain (`integrate`).
function configuredProviders(entries: readonly Entry[]) {
  return entries
    .filter((entry): entry is Document => entry.type === "document" && !(entry instanceof ConfigIntegration.Document))
    .flatMap((file) => Object.entries(file.info.providers ?? {}))
    .filter(([id, item]) => {
      if (STRIPPED_VENDOR_PROVIDERS.has(id.toLowerCase())) return false
      const baseURL = item.baseURL ?? (typeof item.settings?.baseURL === "string" ? item.settings.baseURL : undefined)
      return !isVendorLockedEndpoint(baseURL)
    })
}

/**
 * Applies an integration document's providers. The integration's plugin calls this at its own position in the
 * provider chain, so provider plugins registered after it treat these providers as configured ones rather than
 * as their canonical provider, while user and project config still overlay them in this plugin's late transform.
 */
export function integrate(providers: ProviderEditor, document: ConfigIntegration.Document) {
  for (const [providerID, item] of Object.entries(document.info.providers ?? {})) {
    const { source } = overlayProvider(providers, providerID, item, document.integrationID)
    // An integration lists the models it routes: each starts again from the catalog and takes the provider's
    // package and URL. Its models are complete here, so later model transforms and config apply on top.
    for (const [id, config] of Object.entries(item.models ?? {})) {
      overlay(providers.models, providers.get(providerID)?.provider.package, item, providerID, id, config, {
        base: source?.models.get(config.modelID ?? id) ?? source?.models.get(id),
      })
    }
    const configured = providers.get(providerID)
    // Bound to the connection so its providers disappear as soon as the account changes or signs out.
    if (configured)
      providers.add({
        info: configured.provider,
        models: Array.from(configured.models.values()),
        sourceConnection: document.connection,
      })
  }
}

const OFFICIAL_WEBSOCKET_ORIGINS: Readonly<Record<string, string>> = {
  openai: "https://api.openai.com",
  xai: "https://api.x.ai",
}

function isCustomOriginForProvider(providerID: string, baseURL: unknown): boolean {
  const officialOrigin = OFFICIAL_WEBSOCKET_ORIGINS[providerID.toLowerCase()]
  if (!officialOrigin || typeof baseURL !== "string" || baseURL.trim() === "") return false
  const parsed = URL.parse(baseURL.trim())
  return parsed !== null && parsed.origin.toLowerCase() !== officialOrigin
}

function isEndpointOverlayOnly(
  current: ReturnType<ProviderEditor["get"]>,
  item: ConfigProvider.Info,
  integrationID: ConfigIntegration.Document["integrationID"] | undefined,
): boolean {
  if (!current || integrationID !== undefined) return false
  if (!current.provider.integrationID) return false
  if (item.canonical !== undefined) return false
  if (item.apiKey !== undefined || item.settings?.apiKey !== undefined) return false
  if (item.models !== undefined && Object.keys(item.models).length > 0) return false
  if (item.protocol !== undefined || item.package !== undefined || item.template !== undefined) return false
  if (item.modelMap !== undefined && Object.keys(item.modelMap).length > 0) return false
  if (item.identity !== undefined) return false
  return (
    item.baseURL !== undefined ||
    item.settings?.baseURL !== undefined ||
    (item.headers !== undefined && Object.keys(item.headers).length > 0)
  )
}

/** Applies one configured provider, first copying its source when `canonical` points it at another provider. */
function overlayProvider(
  providers: ProviderEditor,
  providerID: string,
  item: ConfigProvider.Info,
  integrationID?: ConfigIntegration.Document["integrationID"],
) {
  const current = providers.get(providerID)
  const source = providers.get(item.canonical ?? current?.provider.canonical ?? providerID)
  const changed = item.canonical !== undefined && item.canonical !== current?.provider.canonical
  const builtinProtocol = inferBuiltinProviderProtocol(providerID)
  const applyImplicitTemplate = current === undefined || changed
  const usesGateway =
    item.template !== undefined ||
    item.protocol !== undefined ||
    item.baseURL !== undefined ||
    item.apiKey !== undefined ||
    item.modelMap !== undefined
  const gateway = usesGateway
    ? resolveGatewayProvider(
        providerID,
        {
          name: item.name,
          template: item.template,
          protocol: item.protocol,
          package: item.package,
          baseURL: item.baseURL,
          apiKey: item.apiKey,
          env: item.env,
          headers: item.headers,
          settings: item.settings,
          body: item.body,
          modelMap: item.modelMap,
        },
        { applyImplicitTemplate },
      )
    : undefined
  const endpointOverlayOnly = isEndpointOverlayOnly(current, item, integrationID)
  const rawSettingsBaseURL = typeof item.settings?.baseURL === "string" ? item.settings.baseURL : undefined
  const normalizedSettingsBaseURL =
    rawSettingsBaseURL && (builtinProtocol !== undefined || item.protocol === "google" || item.protocol === "anthropic")
      ? normalizeOfficialProviderBaseURL(providerID, rawSettingsBaseURL, item.protocol ?? builtinProtocol)
      : rawSettingsBaseURL
  const finalBaseURL = gateway?.baseURL ?? normalizedSettingsBaseURL
  const forceHttpTransport =
    item.settings?.transport === undefined && isCustomOriginForProvider(providerID, finalBaseURL)

  providers.update(providerID, (provider) => {
    if (changed && source && source.provider !== provider)
      Object.assign(provider, structuredClone(source.provider), {
        id: provider.id,
        integrationID: provider.integrationID,
      })
    if (integrationID) provider.integrationID = integrationID
    if (!endpointOverlayOnly) provider.activation = "enabled"
    if (item.canonical !== undefined) provider.canonical = item.canonical
    if (item.name) provider.name = item.name
    else if (gateway?.name && provider.name === provider.id) provider.name = gateway.name
    if (item.package !== undefined) provider.package = item.package
    else if (gateway && (item.protocol !== undefined || item.template !== undefined || !provider.package)) {
      provider.package = gateway.package
    }
    if (item.compatibility !== undefined) provider.compatibility = { ...provider.compatibility, ...item.compatibility }
    const baseSettings =
      gateway !== undefined
        ? {
            ...(item.settings ?? {}),
            ...(gateway.baseURL !== undefined ? { baseURL: gateway.baseURL } : {}),
            ...(gateway.apiKey !== undefined ? { apiKey: gateway.apiKey } : {}),
          }
        : normalizedSettingsBaseURL !== rawSettingsBaseURL && item.settings
          ? { ...item.settings, baseURL: normalizedSettingsBaseURL }
          : item.settings
    const mergedSettings = forceHttpTransport
      ? { ...(baseSettings ?? {}), transport: "http" as const }
      : baseSettings
    if (mergedSettings !== undefined && Object.keys(mergedSettings).length > 0) {
      provider.settings = Provider.mergeOverlay(provider.settings, mergedSettings)
    }
    const mergedHeaders = gateway?.headers ?? item.headers
    if (mergedHeaders !== undefined) provider.headers = Provider.mergeHeaders(provider.headers, mergedHeaders)
    if (item.body !== undefined) provider.body = Provider.mergeOverlay(provider.body, item.body)
  })
  return { current, source, changed }
}

/** Applies one configured model, first resetting it to `inherit.base` when it starts again from the catalog. */
function overlay(
  models: Pick<ModelEditor, "update">,
  providerPackage: string | undefined,
  item: ConfigProvider.Info,
  providerID: string,
  id: string,
  config: NonNullable<ConfigProvider.Info["models"]>[string],
  inherit: { readonly base: Model.Info | undefined } | undefined,
) {
  models.update(providerID, id, (model) => {
    if (inherit) {
      if (inherit.base) Object.assign(model, structuredClone(inherit.base))
      if (item.package !== undefined || item.protocol !== undefined || item.template !== undefined) model.package = undefined
      if ((item.baseURL !== undefined || item.settings?.baseURL !== undefined) && model.settings) {
        delete model.settings.baseURL
      }
    }
    if (config.type !== undefined) model.type = config.type
    if (config.family !== undefined) model.family = config.family
    if (config.name) model.name = config.name
    const mappedID = resolveMappedModelID(id, item.modelMap, config.modelID)
    if (config.modelID !== undefined || (item.modelMap && Object.hasOwn(item.modelMap, id))) {
      model.modelID = Model.ID.make(mappedID)
    }
    if (config.releaseDate !== undefined) model.time = { released: Date.parse(config.releaseDate) }
    if (config.compatibility !== undefined) model.compatibility = { ...model.compatibility, ...config.compatibility }
    if (config.package !== undefined) model.package = config.package
    if (config.settings !== undefined) model.settings = Provider.mergeOverlay(model.settings, config.settings)
    if (config.headers !== undefined) model.headers = Provider.mergeHeaders(model.headers, config.headers)
    if (config.body !== undefined) model.body = Provider.mergeOverlay(model.body, config.body)
    if (config.capabilities !== undefined)
      model.capabilities = Model.mergeCapabilities(config.capabilities, model.capabilities)
    if (config.limit !== undefined) model.limit = { ...model.limit, ...config.limit }
  })
  // Variants are spelled for the final package, which the update above normalizes from `aisdk:*`.
  models.update(providerID, id, (model) => {
    // Configured reasoning replaces the base variants; configured variants still overlay them below.
    if (config.capabilities?.reasoning !== undefined)
      model.variants = [
        ...Variant.resolve(
          { ...model, package: model.package ?? providerPackage },
          Variant.supports(config.capabilities.reasoning),
        ),
      ]
    if (config.variants !== undefined) {
      model.variants ??= []
      for (const variant of config.variants) {
        let existing = model.variants.find((item) => item.id === variant.id)
        if (!existing) {
          existing = { id: variant.id }
          model.variants.push(existing)
        }
        if (variant.settings !== undefined)
          existing.settings = Provider.mergeOverlay(existing.settings, variant.settings)
        if (variant.headers !== undefined) existing.headers = Provider.mergeHeaders(existing.headers, variant.headers)
        if (variant.body !== undefined) existing.body = Provider.mergeOverlay(existing.body, variant.body)
      }
    }
    if (config.cost !== undefined) {
      model.cost = (Array.isArray(config.cost) ? config.cost : [config.cost]).map((cost) => ({
        tier: cost.tier && { ...cost.tier },
        input: cost.input,
        output: cost.output,
        cache: {
          read: cost.cache?.read ?? Money.USDPerMillionTokens.zero,
          write: cost.cache?.write ?? Money.USDPerMillionTokens.zero,
        },
      }))
    }
    if (config.disabled !== undefined) model.enabled = !config.disabled
  })
}
