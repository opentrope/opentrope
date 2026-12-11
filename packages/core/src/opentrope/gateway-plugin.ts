export * as OpenTropeGatewayPlugin from "./gateway-plugin.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Integration } from "@opencode/schema/integration"
import { Effect } from "effect"
import { Model } from "../model.js"
import { Provider } from "../provider.js"
import { listProviderTemplates, PROTOCOL_PACKAGES } from "./gateway.js"

/**
 * Registers OpenTrope's built-in open gateway quick templates (NewAPI, OneAPI, DeepSeek,
 * SiliconFlow, Volcano/Ark, Zhipu GLM Coding Plan, Qwen/Bailian Coding Plan) as first-class
 * integrations & providers with custom baseURL/header support.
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
            method: { type: "key", label: `API Key (${template.name})` },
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

    yield* ctx.provider.transform((providers) => {
      for (const template of templates) {
        const providerID = Provider.ID.make(template.id)
        if (providers.get(providerID)) continue
        const pkg = PROTOCOL_PACKAGES[template.protocol]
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
            settings: { baseURL: template.defaultBaseURL },
            ...(template.defaultHeaders ? { headers: { ...template.defaultHeaders } } : {}),
          },
          models,
        })
      }
    })
  }),
})
