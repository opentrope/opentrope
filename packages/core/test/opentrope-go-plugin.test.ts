import { Agent } from "@opencode/schema/agent"
import { Model } from "@opencode/core/model"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginHost } from "@opencode/core/plugin/host"
import { Config } from "@opencode/core/config"
import { Bus } from "@opencode/core/bus"
import { Event } from "@opencode/schema/config"
import { Credential } from "@opencode/core/credential"
import { Integration } from "@opencode/core/integration"
import { Provider } from "@opencode/core/provider"
import { ProviderPlugins } from "@opencode/core/plugin/provider"
import { OpenCodeGoPlugin } from "@opencode/core/opentrope/opencode-go-plugin"
import { Session } from "@opencode/core/session"
import { describe, expect } from "bun:test"
import { Effect, Option } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { drain } from "./lib/clock"
import { testEffect } from "./lib/effect"
import { PluginTestLayer } from "./plugin/fixture"

const it = testEffect(PluginTestLayer)
const integrationID = Integration.ID.make("opencode-go")
const providerID = Provider.ID.make("opencode-go")

describe("OpenCodeGoPlugin", () => {
  it.effect("registers API key and OPENCODE_API_KEY env by default and gates device OAuth behind subscription_logins", () =>
    Effect.gen(function* () {
      expect(ProviderPlugins).toContain(OpenCodeGoPlugin.Plugin)
      const integrations = yield* Integration.Service
      const plugin = yield* Plugin.Service
      const host = yield* PluginHost.make(plugin, "test")
      yield* OpenCodeGoPlugin.Plugin.effect(host)

      const initial = yield* integrations.get(integrationID)
      expect(initial?.name).toBe("OpenCode Go")
      expect(initial?.methods).toEqual([
        { type: "key", label: "OpenCode Go API Key" },
        { type: "env", names: ["OPENCODE_API_KEY"] },
      ])

      const config = yield* Config.Test
      const bus = yield* Bus.Service
      yield* config.setEntries([
        Option.getOrThrow(
          Config.parseInline(JSON.stringify({ opentrope: { experimental: { subscription_logins: true } } })),
        ),
      ])
      yield* bus.publish(Event.Updated, {})
      yield* drain

      const updated = yield* integrations.get(integrationID)
      expect(updated?.methods).toEqual([
        { type: "key", label: "OpenCode Go API Key" },
        { type: "env", names: ["OPENCODE_API_KEY"] },
        {
          id: Integration.MethodID.make("device"),
          type: "oauth",
          label: "OpenCode account",
          form: [
            {
              key: "server",
              type: "string",
              format: "uri",
              hidden: true,
              default: "https://opencode.ai/console",
            },
          ],
        },
      ])
    }),
  )

  it.effect("stamps x-org-id on model.request when an OpenCode Go OAuth credential carries orgID", () =>
    Effect.gen(function* () {
      const credentials = yield* Credential.Service
      const hooks = yield* PluginHooks.Service
      yield* credentials.create({
        integrationID,
        value: Credential.OAuth.make({
          type: "oauth",
          methodID: Integration.MethodID.make("device"),
          access: "go-access",
          refresh: "go-refresh",
          expires: Date.now() + 60_000,
          metadata: { server: "https://opencode.ai/console", orgID: "org_go_123", orgName: "Writers Guild" },
        }),
      })
      const plugin = yield* Plugin.Service
      const host = yield* PluginHost.make(plugin, "test")
      yield* OpenCodeGoPlugin.Plugin.effect(host)

      const goReq = yield* hooks.trigger("session", "model.request", {
        sessionID: Session.ID.make("ses_go"),
        agent: Agent.ID.make("write"),
        model: Model.Ref.make({ providerID, id: Model.ID.make("glm-5.3") }),
        kind: "primary",
        headers: {},
      })
      expect(goReq.headers["x-org-id"]).toBe("org_go_123")

      const otherReq = yield* hooks.trigger("session", "model.request", {
        sessionID: Session.ID.make("ses_other"),
        agent: Agent.ID.make("write"),
        model: Model.Ref.make({ providerID: Provider.ID.openai, id: Model.ID.make("gpt-5.4") }),
        kind: "primary",
        headers: {},
      })
      expect(otherReq.headers["x-org-id"]).toBeUndefined()
    }),
  )

  it.live("completes device-code OAuth flow when subscription_logins is enabled", () =>
    Effect.gen(function* () {
      const requests: Array<{ url: string; body?: unknown }> = []
      const http = HttpClient.make((request) =>
        Effect.gen(function* () {
          const web = yield* HttpClientRequest.toWeb(request).pipe(Effect.orDie)
          const body = web.method === "POST" ? yield* Effect.promise(() => web.json().catch(() => undefined)) : undefined
          requests.push({ url: web.url, body })
          if (web.url.endsWith("/auth/device/code")) {
            return HttpClientResponse.fromWeb(
              request,
              Response.json({
                device_code: "dev_code_1",
                user_code: "GO-1234",
                verification_uri_complete: "https://opencode.ai/console/device?code=GO-1234",
                expires_in: 600,
                interval: 0.01,
              }),
            )
          }
          if (web.url.endsWith("/auth/device/token")) {
            return HttpClientResponse.fromWeb(
              request,
              Response.json({
                access_token: "acc_go",
                refresh_token: "ref_go",
                expires_in: 3600,
                org_id: "org_1",
              }),
            )
          }
          if (web.url.endsWith("/api/user")) {
            return HttpClientResponse.fromWeb(request, Response.json({ id: "usr_1", email: "writer@example.com" }))
          }
          if (web.url.endsWith("/api/orgs")) {
            return HttpClientResponse.fromWeb(
              request,
              Response.json([{ id: "org_1", name: "Fiction Studio" }]),
            )
          }
          return HttpClientResponse.fromWeb(request, new Response("Not found", { status: 404 }))
        }),
      )

      const config = yield* Config.Test
      yield* config.setEntries([
        Option.getOrThrow(
          Config.parseInline(JSON.stringify({ opentrope: { experimental: { subscription_logins: true } } })),
        ),
      ])
      const plugin = yield* Plugin.Service
      const host = yield* PluginHost.make(plugin, "test")
      yield* OpenCodeGoPlugin.Plugin.effect(host).pipe(Effect.provideService(HttpClient.HttpClient, http))

      const integrations = yield* Integration.Service
      const attempt = yield* integrations.oauth.connect({
        integrationID,
        methodID: Integration.MethodID.make("device"),
      })
      expect(attempt.url).toBe("https://opencode.ai/console/device?code=GO-1234")
      expect(attempt.instructions).toContain("GO-1234")

      let state = yield* integrations.oauth.status({ integrationID, attemptID: attempt.attemptID })
      while (state.status === "pending") {
        yield* Effect.sleep("5 millis")
        state = yield* integrations.oauth.status({ integrationID, attemptID: attempt.attemptID })
      }
      expect(state.status).toBe("complete")

      const creds = yield* Credential.Service
      const saved = (yield* creds.list(integrationID))[0]?.value
      expect(saved?.type).toBe("oauth")
      if (saved?.type === "oauth") {
        expect(saved.access).toBe("acc_go")
        expect(saved.metadata).toMatchObject({ orgID: "org_1", orgName: "Fiction Studio", email: "writer@example.com" })
      }
      expect(requests.some((r) => r.url.endsWith("/auth/device/code"))).toBe(true)
    }),
  )
})
