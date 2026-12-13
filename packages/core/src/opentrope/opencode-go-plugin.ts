export * as OpenCodeGoPlugin from "./opencode-go-plugin.js"

import type { IntegrationOAuthMethodRegistration } from "@opencode/plugin/effect/integration"
import { define } from "@opencode/plugin/effect/plugin"
import { Duration, Effect, Option, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { ConsoleAccess } from "../console-access.js"
import { Credential } from "../credential.js"
import { Integration } from "../integration.js"
import { Provider } from "../provider.js"
import type { PluginInternal } from "../plugin/internal.js"
import { subscriptionLoginsEnabled, watchSubscriptionLogins } from "./slots.js"

const clientID = "opencode-cli"
const integrationID = Integration.ID.make("opencode-go")
const providerID = Provider.ID.make("opencode-go")
const methodID = Integration.MethodID.make("device")

const Device = Schema.Struct({
  device_code: Schema.String,
  user_code: Schema.String,
  verification_uri_complete: Schema.String,
  expires_in: Schema.Number,
  interval: Schema.Number,
})

const Token = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.String,
  expires_in: Schema.Number,
  org_id: Schema.optional(Schema.NullOr(Schema.String)),
})

const TokenPending = Schema.Struct({ error: Schema.String })
const DeviceToken = Schema.Union([Token, TokenPending])
const User = Schema.Struct({ id: Schema.String, email: Schema.String })
const Org = Schema.Struct({ id: Schema.String, name: Schema.String })
const InvalidGrant = Schema.Struct({ error: Schema.Literal("invalid_grant") })

const recordSchema = Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Boolean]))

function oauth(http: HttpClient.HttpClient) {
  return {
    integrationID,
    method: {
      id: methodID,
      type: "oauth",
      label: "OpenCode account",
      form: [
        {
          key: "server",
          type: "string",
          format: "uri",
          hidden: true,
          default: ConsoleAccess.defaultServer,
        },
      ],
    },
    label: (value) =>
      typeof value.metadata?.orgName === "string"
        ? value.metadata.orgName
        : typeof value.metadata?.email === "string"
          ? value.metadata.email
          : undefined,
    authorize: (answer) =>
      Effect.gen(function* () {
        const server = yield* normalizeServer(
          typeof answer.server === "string" && answer.server.trim() ? answer.server : ConsoleAccess.defaultServer,
        )
        const device = yield* post(
          http,
          `${server}/auth/device/code`,
          { client_id: clientID, supports_org_scope: true },
          Device,
        )
        const verification = yield* resolveVerificationURL(device.verification_uri_complete, server)
        return {
          mode: "auto" as const,
          url: verification.href,
          instructions: `Enter code: ${device.user_code}`,
          callback: poll(http, server, device.device_code, Duration.seconds(Math.max(device.interval, 1))),
        }
      }),
    refresh: (value) =>
      Effect.gen(function* () {
        const response = yield* send(http, `${ConsoleAccess.server(value)}/auth/device/token`, {
          grant_type: "refresh_token",
          refresh_token: value.refresh,
          client_id: clientID,
        })
        if (response.status === 400) {
          const invalid = yield* HttpClientResponse.schemaBodyJson(InvalidGrant)(response).pipe(Effect.option)
          if (Option.isSome(invalid)) {
            return yield* Effect.fail(new Error("OpenCode Go sign-in expired. Reconnect in /connect."))
          }
        }
        const token = yield* HttpClientResponse.filterStatusOk(response).pipe(
          Effect.flatMap(HttpClientResponse.schemaBodyJson(Token)),
        )
        return Credential.OAuth.make({
          ...value,
          access: token.access_token,
          refresh: token.refresh_token,
          expires: Date.now() + token.expires_in * 1000,
          metadata:
            token.org_id == null
              ? value.metadata
              : {
                  ...value.metadata,
                  orgID: token.org_id,
                },
        })
      }),
  } satisfies IntegrationOAuthMethodRegistration
}

/**
 * Slim OpenCode Go provider plugin: always supports OpenCode Go API keys and `OPENCODE_API_KEY`,
 * and optionally enables OpenCode Console device-code OAuth under `opentrope.experimental.subscription_logins`.
 * Console Skills, policies, artifacts, watches, and free-model fallbacks are intentionally excluded.
 */
export const Plugin = define({
  id: "opentrope.provider.opencode-go",
  effect: Effect.fn("OpenCodeGoPlugin")(function* (ctx) {
    const http = yield* HttpClient.HttpClient
    const credentials = yield* Credential.Service
    let allowSubscriptionLogins = yield* subscriptionLoginsEnabled()
    yield* watchSubscriptionLogins(ctx, allowSubscriptionLogins, (next) => {
      allowSubscriptionLogins = next
    })

    yield* ctx.integration.transform((editor) => {
      editor.update(integrationID, (integration) => {
        integration.name = "OpenCode Go"
      })
      editor.method.update({
        integrationID,
        method: { type: "key", label: "OpenCode Go API Key" },
      })
      editor.method.update({
        integrationID,
        method: { type: "env", names: ["OPENCODE_API_KEY"] },
      })
      if (allowSubscriptionLogins) {
        editor.method.update(oauth(http))
      }
    })

    yield* ctx.session.hook(
      "model.request",
      (evt) =>
        Effect.gen(function* () {
          const connection = yield* ctx.integration.connection.active(integrationID)
          if (connection?.type !== "credential") return
          const stored = yield* credentials.get(Credential.ID.make(connection.id))
          const orgID = stored?.value.metadata?.orgID
          if (typeof orgID === "string" && orgID && evt.headers["x-org-id"] === undefined) {
            evt.headers["x-org-id"] = orgID
          }
        }),
      { providerID },
    )
  }),
}) satisfies PluginInternal.InternalPlugin

function normalizeServer(raw: string) {
  const trimmed = raw.trim().replace(/\/+$/, "")
  if (!URL.canParse(trimmed)) return Effect.fail(new Error(`Invalid OpenCode server URL: ${raw}`))
  const url = new URL(trimmed)
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return Effect.fail(new Error(`Invalid OpenCode server URL: ${raw}`))
  }
  return Effect.succeed(url.href.replace(/\/+$/, ""))
}

function resolveVerificationURL(raw: string, server: string) {
  if (!URL.canParse(raw, `${server}/`)) {
    return Effect.fail(new Error(`Invalid device verification URL: ${raw}`))
  }
  const url = new URL(raw, `${server}/`)
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return Effect.fail(new Error(`Invalid device verification URL: expected HTTP(S)`))
  }
  return Effect.succeed(url)
}

function poll(http: HttpClient.HttpClient, server: string, deviceCode: string, interval: Duration.Duration) {
  const loop = (wait: Duration.Duration): Effect.Effect<Credential.OAuth, unknown> =>
    Effect.gen(function* () {
      yield* Effect.sleep(wait)
      const result = yield* post(
        http,
        `${server}/auth/device/token`,
        {
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          device_code: deviceCode,
          client_id: clientID,
        },
        DeviceToken,
        false,
      )
      if ("access_token" in result) return yield* toCredential(http, server, result)
      if (result.error === "authorization_pending") return yield* loop(wait)
      if (result.error === "slow_down") return yield* loop(Duration.sum(wait, Duration.seconds(5)))
      return yield* Effect.fail(new Error(`Device authorization failed: ${result.error}`))
    })
  return loop(interval)
}

function toCredential(http: HttpClient.HttpClient, server: string, token: typeof Token.Type) {
  return Effect.gen(function* () {
    const [user, orgs] = yield* Effect.all(
      [
        get(http, `${server}/api/user`, token.access_token, User),
        get(http, `${server}/api/orgs`, token.access_token, Schema.Array(Org)),
      ],
      { concurrency: 2 },
    )
    const org =
      token.org_id == null
        ? orgs.toSorted((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))[0]
        : orgs.find((item) => item.id === token.org_id)
    if (token.org_id != null && !org) {
      return yield* Effect.fail(new Error(`OpenCode organization not found: ${token.org_id}`))
    }
    return Credential.OAuth.make({
      type: "oauth",
      methodID,
      access: token.access_token,
      refresh: token.refresh_token,
      expires: Date.now() + token.expires_in * 1000,
      metadata: {
        server,
        accountID: user.id,
        email: user.email,
        orgID: org?.id,
        orgName: org?.name,
      },
    })
  })
}

function get<S extends Schema.Top>(http: HttpClient.HttpClient, url: string, token: string, schema: S) {
  return HttpClient.filterStatusOk(http)
    .execute(HttpClientRequest.get(url).pipe(HttpClientRequest.acceptJson, HttpClientRequest.bearerToken(token)))
    .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(schema)))
}

function post<S extends Schema.Top>(
  http: HttpClient.HttpClient,
  url: string,
  body: Record<string, string | boolean>,
  schema: S,
  statusOk = true,
) {
  return send(http, url, body).pipe(
    Effect.flatMap((response) => (statusOk ? HttpClientResponse.filterStatusOk(response) : Effect.succeed(response))),
    Effect.flatMap(HttpClientResponse.schemaBodyJson(schema)),
  )
}

function send(http: HttpClient.HttpClient, url: string, body: Record<string, string | boolean>) {
  return HttpClientRequest.post(url).pipe(
    HttpClientRequest.acceptJson,
    HttpClientRequest.schemaBodyJson(recordSchema)(body),
    Effect.flatMap((request) => http.execute(request)),
  )
}
