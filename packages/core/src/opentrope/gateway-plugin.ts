export * as OpenTropeGatewayPlugin from "./gateway-plugin.js"

import { define } from "@opencode/plugin/effect/plugin"
import type { GatewayProtocol } from "@opencode/schema/config/opentrope"
import { Form } from "@opencode/schema/form"
import { Integration } from "@opencode/schema/integration"
import { Effect, Option, Schema } from "effect"
import { Model } from "../model.js"
import { Provider } from "../provider.js"
import {
  listProviderTemplates,
  normalizeBaseURL,
  PROTOCOL_PACKAGES,
} from "./gateway.js"

const decodeGatewayMetadata = Schema.decodeUnknownOption(
  Schema.Struct({
    baseURL: Schema.optional(Schema.String),
    protocol: Schema.optional(Schema.Literals(["openai-compatible", "openai-responses", "anthropic", "google"])),
  }),
)

function buildGatewayForm(defaultBaseURL: string, defaultProtocol: GatewayProtocol): Form.Fields {
  return Form.Fields.make([
    Form.StringField.make({
      type: "string",
      key: "baseURL",
      title: "Base URL",
      description: `Endpoint root URL (default: ${defaultBaseURL})`,
      placeholder: defaultBaseURL,
      format: "uri",
      default: defaultBaseURL,
      required: false,
    }),
    Form.StringField.make({
      type: "string",
      key: "protocol",
      title: "Protocol",
      description: "API wire protocol for this gateway",
      default: defaultProtocol,
      required: false,
      options: [
        Form.Option.make({ value: "openai-compatible", label: "OpenAI Compatible (/v1)" }),
        Form.Option.make({ value: "openai-responses", label: "OpenAI Responses (/v1/responses)" }),
        Form.Option.make({ value: "anthropic", label: "Anthropic Messages (/v1/messages)" }),
        Form.Option.make({ value: "google", label: "Google Gemini (/v1beta)" }),
      ],
    }),
  ])
}

/**
 * Registers OpenTrope's built-in open gateway quick templates (NewAPI, OneAPI, DeepSeek,
 * SiliconFlow, Volcano/Ark, Zhipu GLM Coding Plan, Qwen/Bailian Coding Plan) as first-class
 * integrations & providers with custom baseURL/protocol form & header support.
 */
export const Plugin = define({
  id: "opentrope.gateway",
  effect: Effect.fn(function* (ctx) {
    const templates = listProviderTemplates()

    yield* ctx.integration.transform((integrations) => {
      for (const template of templates) {
        const integrationID = template.id
        if (!integrations.get(integrationID)) {
          integrations.update(integrationID, (integration) => {
            integration.name = template.name
          })
          integrations.method.update({
            integrationID,
            method: {
              type: "key",
              label: `API Key (${template.name})`,
              form: buildGatewayForm(template.defaultBaseURL, template.protocol),
            },
          })
          if (template.env.length > 0) {
            integrations.method.update({
              integrationID,
              method: { type: "env", names: [...template.env] },
            })
          }
        }
      }
    })

    const activeOverrides = new Map<string, { readonly baseURL?: string; readonly protocol?: GatewayProtocol }>()
    for (const template of templates) {
      const connection = yield* ctx.integration
        .connection.active(template.id)
        .pipe(Effect.orElseSucceed(() => undefined))
      if (!connection) continue
      const cred = yield* ctx.integration.connection.resolve(connection).pipe(Effect.orElseSucceed(() => undefined))
      const parsed = Option.getOrUndefined(decodeGatewayMetadata(cred?.metadata))
      if (parsed?.baseURL || parsed?.protocol) {
        let safeBaseURL: string | undefined
        if (parsed.baseURL?.trim()) {
          try {
            safeBaseURL = normalizeBaseURL(parsed.baseURL)
          } catch {
            safeBaseURL = undefined
          }
        }
        activeOverrides.set(template.id, {
          ...(safeBaseURL ? { baseURL: safeBaseURL } : {}),
          ...(parsed.protocol ? { protocol: parsed.protocol } : {}),
        })
      }
    }

    yield* ctx.provider.transform((providers) => {
      for (const template of templates) {
        const providerID = Provider.ID.make(template.id)
        if (providers.get(providerID)) continue
        const override = activeOverrides.get(template.id)
        const effectiveProtocol = override?.protocol ?? template.protocol
        const effectiveBaseURL = override?.baseURL ?? template.defaultBaseURL
        const pkg = PROTOCOL_PACKAGES[effectiveProtocol]
        const models: Model.Info[] = template.models.map((item) => {
          const base = Model.Info.default(providerID, Model.ID.make(item.id))
          return {
            ...base,
            name: item.name,
            ...(item.modelID ? { modelID: Model.ID.make(item.modelID) } : {}),
            ...(item.family ? { family: Model.Family.make(item.family) } : {}),
            limit: {
              context: item.contextLimit ?? base.limit.context,
              output: item.outputLimit ?? base.limit.output,
            },
          }
        })
        providers.add({
          info: {
            id: providerID,
            integrationID: Integration.ID.make(template.id),
            name: template.name,
            activation: "auto",
            package: pkg,
            settings: { baseURL: effectiveBaseURL },
            ...(template.defaultHeaders ? { headers: { ...template.defaultHeaders } } : {}),
          },
          models,
        })
      }
    })
  }),
})
