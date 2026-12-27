import type { IntegrationAttempt, IntegrationCommandAttempt, IntegrationInfo } from "@opencode/client/promise"
import { usePlugin } from "@opencode/plugin/gui"
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import {
  connectMethodsForIntegration,
  credentialConnectionsForIntegration,
  isExperimentalSubscriptionOAuth,
  sortIntegrationsForHub,
  type IntegrationConnectMethod,
  type IntegrationCredentialAccount,
} from "./hub-state"
import { useStoryRuntime } from "./runtime"

interface PendingOAuthState {
  readonly integrationID: string
  readonly methodLabel: string
  readonly attempt: IntegrationAttempt
}

interface PendingCommandState {
  readonly integrationID: string
  readonly methodLabel: string
  readonly attempt: IntegrationCommandAttempt
  readonly output: string
}

export function HubIntegrationPanel(props: {
  readonly selectedIntegrationId: string | undefined
  readonly onSelectIntegration: (id: string | undefined) => void
  readonly onJumpToOverride: (id: string) => void
  readonly onChanged: () => Promise<void>
}) {
  const ctx = usePlugin()
  const runtime = useStoryRuntime()
  const ui = ctx.ui

  const [search, setSearch] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [apiKeyInput, setApiKeyInput] = createSignal("")
  const [accountLabelInput, setAccountLabelInput] = createSignal("")
  const [renamingId, setRenamingId] = createSignal<string | undefined>(undefined)
  const [renameText, setRenameText] = createSignal("")
  const [pendingOAuth, setPendingOAuth] = createSignal<PendingOAuthState | undefined>(undefined)
  const [oauthCode, setOAuthCode] = createSignal("")
  const [pendingCommand, setPendingCommand] = createSignal<PendingCommandState | undefined>(undefined)

  let pollTimer: ReturnType<typeof setInterval> | undefined

  const stopPolling = () => {
    if (pollTimer === undefined) return

    clearInterval(pollTimer)
    pollTimer = undefined
  }

  onCleanup(() => {
    stopPolling()
  })

  const locationArg = () => {
    const dir = runtime.activeDirectory()

    return dir ? { directory: dir } : undefined
  }

  const integrations = createMemo<readonly IntegrationInfo[]>(() => {
    const server = runtime.activeServer()

    if (!server) return []

    const ref = locationArg() ?? server.data.location.default()
    const items = server.data.location.integration.list(ref) ?? []

    return sortIntegrationsForHub(items)
  })

  const filteredIntegrations = createMemo(() => {
    const query = search().trim().toLowerCase()

    if (!query) return integrations()

    return integrations().filter(
      (item) => item.name.toLowerCase().includes(query) || item.id.toLowerCase().includes(query),
    )
  })

  const selectedIntegration = createMemo(() => {
    const id = props.selectedIntegrationId

    if (!id) return undefined

    return integrations().find((item) => item.id === id)
  })

  const accounts = createMemo<readonly IntegrationCredentialAccount[]>(() => {
    const current = selectedIntegration()

    return current ? credentialConnectionsForIntegration(current) : []
  })

  const hasSharedIdentity = createMemo(() =>
    accounts().some((account) => account.experimental?.identity !== undefined),
  )

  const methods = createMemo<readonly IntegrationConnectMethod[]>(() => {
    const current = selectedIntegration()

    return current ? connectMethodsForIntegration(current) : []
  })

  const subscriptionLoginsOn = createMemo(
    () => runtime.data.settings?.effective.experimental.subscription_logins === true,
  )

  const showError = (cause: Error | string | number | boolean | null | undefined) => {
    ctx.toast.show({
      variant: "error",
      title: runtime.t("common.requestFailed"),
      description: cause instanceof Error ? cause.message : String(cause),
    })
  }

  const cancelPendingAuth = async () => {
    stopPolling()
    const server = runtime.activeServer()
    const oauth = pendingOAuth()
    const command = pendingCommand()

    setPendingOAuth(undefined)
    setOAuthCode("")
    setPendingCommand(undefined)

    if (!server) return

    if (oauth) {
      await server.client.integration.oauth
        .cancel({
          integrationID: oauth.integrationID,
          attemptID: oauth.attempt.attemptID,
          location: locationArg(),
        })
        .catch(() => undefined)
    }

    if (command) {
      await server.client.integration.command
        .cancel({
          integrationID: command.integrationID,
          attemptID: command.attempt.attemptID,
          location: locationArg(),
        })
        .catch(() => undefined)
    }
  }

  const selectIntegration = (id: string | undefined) => {
    void cancelPendingAuth()
    setApiKeyInput("")
    setAccountLabelInput("")
    setRenamingId(undefined)
    setRenameText("")
    props.onSelectIntegration(id)
  }

  const connectApiKey = async (integration: IntegrationInfo) => {
    const server = runtime.activeServer()
    const key = apiKeyInput().trim()

    if (!server || !key) return

    setBusy(true)

    await server.client.integration.connect
      .key({
        integrationID: integration.id,
        location: locationArg(),
        key,
        label: accountLabelInput().trim() || undefined,
      })
      .then(async () => {
        setApiKeyInput("")
        setAccountLabelInput("")
        await props.onChanged()
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.integrations.connected", { provider: integration.name }),
        })
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  const startOAuth = async (integration: IntegrationInfo, method: Extract<IntegrationConnectMethod, { type: "oauth" }>) => {
    const server = runtime.activeServer()

    if (!server) return

    await cancelPendingAuth()
    setBusy(true)

    await server.client.integration.oauth
      .connect({
        integrationID: integration.id,
        methodID: method.id,
        location: locationArg(),
        label: accountLabelInput().trim() || undefined,
      })
      .then((res) => {
        const attempt = res.data

        setPendingOAuth({
          integrationID: integration.id,
          methodLabel: method.label,
          attempt,
        })
        ctx.system.openExternal(attempt.url)

        if (attempt.mode === "auto") {
          pollTimer = setInterval(() => {
            void server.client.integration.oauth
              .status({
                integrationID: integration.id,
                attemptID: attempt.attemptID,
                location: locationArg(),
              })
              .then(async (statusRes) => {
                const status = statusRes.data

                if (status.status === "pending") return

                stopPolling()
                setPendingOAuth(undefined)

                if (status.status === "complete") {
                  await props.onChanged()
                  ctx.toast.show({
                    variant: "success",
                    title: runtime.t("hub.integrations.connected", { provider: integration.name }),
                  })

                  return
                }

                showError(status.status === "failed" ? status.message : "OAuth sign-in expired")
              })
              .catch(() => {
                // Keep polling until user cancels or attempt expires.
              })
          }, 1_000)
        }
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  const submitOAuthCode = async (integration: IntegrationInfo) => {
    const server = runtime.activeServer()
    const current = pendingOAuth()
    const code = oauthCode().trim()

    if (!server || !current || !code) return

    setBusy(true)

    await server.client.integration.oauth
      .complete({
        integrationID: integration.id,
        attemptID: current.attempt.attemptID,
        location: locationArg(),
        code,
      })
      .then(async () => {
        stopPolling()
        setPendingOAuth(undefined)
        setOAuthCode("")
        await props.onChanged()
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.integrations.connected", { provider: integration.name }),
        })
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  const connectExternal = async (
    integration: IntegrationInfo,
    method: Extract<IntegrationConnectMethod, { type: "external" }>,
  ) => {
    const server = runtime.activeServer()

    if (!server) return

    setBusy(true)

    await server.client.integration.connect
      .external({
        integrationID: integration.id,
        methodID: method.id,
        location: locationArg(),
        label: accountLabelInput().trim() || undefined,
      })
      .then(async () => {
        await props.onChanged()
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.integrations.connected", { provider: integration.name }),
        })
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  const startCommand = async (
    integration: IntegrationInfo,
    method: Extract<IntegrationConnectMethod, { type: "command" }>,
  ) => {
    const server = runtime.activeServer()

    if (!server) return

    await cancelPendingAuth()
    setBusy(true)

    await server.client.integration.command
      .connect({
        integrationID: integration.id,
        methodID: method.id,
        location: locationArg(),
        label: accountLabelInput().trim() || undefined,
      })
      .then((res) => {
        const attempt = res.data

        setPendingCommand({
          integrationID: integration.id,
          methodLabel: method.label,
          attempt,
          output: "",
        })

        pollTimer = setInterval(() => {
          void server.client.integration.command
            .status({
              integrationID: integration.id,
              attemptID: attempt.attemptID,
              location: locationArg(),
            })
            .then(async (statusRes) => {
              const status = statusRes.data

              if (status.status === "pending") {
                setPendingCommand((prev) => (prev ? { ...prev, output: status.message ?? prev.output } : prev))

                return
              }

              stopPolling()
              setPendingCommand(undefined)

              if (status.status === "complete") {
                await props.onChanged()
                ctx.toast.show({
                  variant: "success",
                  title: runtime.t("hub.integrations.connected", { provider: integration.name }),
                })

                return
              }

              showError(status.status === "failed" ? status.message : "Sign-in command expired")
            })
            .catch(() => {
              // Keep polling until user cancels or attempt expires.
            })
        }, 700)
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  const activateAccount = async (integration: IntegrationInfo, account: IntegrationCredentialAccount) => {
    const server = runtime.activeServer()

    if (!server) return

    setBusy(true)

    await server.client.credential
      .activate({ credentialID: account.id })
      .then(async () => {
        await props.onChanged()
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.integrations.activated", { provider: integration.name }),
        })
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  const saveAccountRename = async (account: IntegrationCredentialAccount) => {
    const server = runtime.activeServer()
    const label = renameText().trim()

    if (!server || !label) return

    setBusy(true)

    await server.client.credential
      .update({ credentialID: account.id, label })
      .then(async () => {
        setRenamingId(undefined)
        setRenameText("")
        await props.onChanged()
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.integrations.renamed", { label }),
        })
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  const removeAccount = async (integration: IntegrationInfo, account: IntegrationCredentialAccount) => {
    const server = runtime.activeServer()

    if (!server) return

    const confirmed = await ctx.dialogs.confirm({
      title: runtime.t("hub.integrations.removeConfirm", { label: account.label, provider: integration.name }),
      confirm: runtime.t("hub.integrations.remove"),
      danger: true,
    })

    if (!confirmed) return

    setBusy(true)

    await server.client.credential
      .remove({ credentialID: account.id })
      .then(async () => {
        await props.onChanged()
        ctx.toast.show({
          variant: "success",
          title: runtime.t("hub.integrations.removed", { provider: integration.name }),
        })
      })
      .catch((cause) => showError(cause))
      .finally(() => setBusy(false))
  }

  return (
    <div data-slot="story-card">
      <div data-slot="story-row">
        <div class="flex flex-col min-w-0">
          <span class="font-medium">{runtime.t("hub.integrations.heading")}</span>
          <span class="text-12-regular text-v2-text-text-muted">{runtime.t("hub.integrations.hint")}</span>
        </div>
        <Show when={selectedIntegration()}>
          <ui.Button size="small" variant="ghost" onClick={() => selectIntegration(undefined)}>
            {runtime.t("common.cancel")}
          </ui.Button>
        </Show>
      </div>

      <Show when={!subscriptionLoginsOn()}>
        <div class="text-12-regular text-v2-text-text-muted">{runtime.t("hub.integrations.subscriptionHint")}</div>
      </Show>

      <Show
        when={selectedIntegration()}
        fallback={
          <div class="flex flex-col gap-2">
            <ui.TextInput
              type="search"
              label={runtime.t("hub.integrations.searchPlaceholder")}
              placeholder={runtime.t("hub.integrations.searchPlaceholder")}
              value={search()}
              onInput={setSearch}
            />
            <div data-slot="story-scroll-list">
              <Show
                when={filteredIntegrations().length > 0}
                fallback={
                  <div class="text-12-regular text-v2-text-text-muted">{runtime.t("hub.integrations.empty")}</div>
                }
              >
                <For each={filteredIntegrations()}>
                  {(integration) => {
                    const creds = () => credentialConnectionsForIntegration(integration)
                    const hasConnection = () => integration.connections.length > 0
                    const needsAuth = () => Boolean(integration.connections[0]?.status)
                    const connectOptions = () => connectMethodsForIntegration(integration)

                    return (
                      <div data-slot="story-row">
                        <div class="flex items-center gap-2 min-w-0">
                          <Show when={hasConnection()}>
                            <span data-slot="story-badge" data-tone={needsAuth() ? "warning" : "success"}>
                              {needsAuth() ? "!" : "✓"}
                            </span>
                          </Show>
                          <div class="min-w-0 flex flex-col">
                            <span class="font-medium truncate">{integration.name}</span>
                            <span data-slot="story-mono" class="text-v2-text-text-muted truncate">
                              {integration.id}
                              {connectOptions().length === 0 && creds().length === 0
                                ? ` · ${runtime.t("hub.integrations.envOnly")}`
                                : ""}
                            </span>
                          </div>
                        </div>
                        <ui.Button
                          size="small"
                          variant={hasConnection() ? "neutral" : "contrast"}
                          disabled={connectOptions().length === 0 && creds().length === 0}
                          onClick={() => selectIntegration(integration.id)}
                        >
                          {creds().length > 0
                            ? runtime.t("hub.integrations.manageAccounts")
                            : runtime.t("hub.integrations.addAccount")}
                        </ui.Button>
                      </div>
                    )
                  }}
                </For>
              </Show>
            </div>
          </div>
        }
      >
        {(integration) => (
          <div class="flex flex-col gap-3">
            <div data-slot="story-row">
              <div class="flex items-center gap-2 min-w-0">
                <span class="font-medium truncate">{integration().name}</span>
                <span data-slot="story-mono" class="text-v2-text-text-muted">
                  ({integration().id})
                </span>
              </div>
              <ui.Button size="small" variant="ghost" onClick={() => props.onJumpToOverride(integration().id)}>
                {runtime.t("hub.integrations.proxyOverride")}
              </ui.Button>
            </div>

            <Show when={accounts().length > 0}>
              <div data-slot="story-card">
                <div class="font-medium text-12-medium">
                  {runtime.t("hub.integrations.connectedAccounts", { count: accounts().length })}
                </div>
                <For each={accounts()}>
                  {(account, index) => {
                    const isActive = () => index() === 0
                    const isRenaming = () => renamingId() === account.id

                    return (
                      <div data-slot="story-row">
                        <Show
                          when={isRenaming()}
                          fallback={
                            <div class="flex items-center gap-2 min-w-0">
                              <Show when={isActive()}>
                                <span data-slot="story-badge" data-tone="success">
                                  ✓ {runtime.t("hub.integrations.active")}
                                </span>
                              </Show>
                              <span class="truncate font-medium">{account.label}</span>
                              <span data-slot="story-badge">{account.method}</span>
                              <Show when={account.status}>
                                <span data-slot="story-badge" data-tone="warning">
                                  {runtime.t("hub.integrations.needsSignIn")}
                                </span>
                              </Show>
                            </div>
                          }
                        >
                          <div class="flex items-center gap-1.5 flex-1 min-w-0">
                            <ui.TextInput
                              label={runtime.t("hub.integrations.rename")}
                              placeholder={runtime.t("hub.integrations.renamePlaceholder")}
                              value={renameText()}
                              onInput={setRenameText}
                              onSubmit={() => void saveAccountRename(account)}
                            />
                            <ui.Button
                              size="small"
                              variant="contrast"
                              disabled={busy()}
                              onClick={() => void saveAccountRename(account)}
                            >
                              {runtime.t("common.save")}
                            </ui.Button>
                            <ui.Button
                              size="small"
                              variant="ghost"
                              disabled={busy()}
                              onClick={() => setRenamingId(undefined)}
                            >
                              {runtime.t("common.cancel")}
                            </ui.Button>
                          </div>
                        </Show>

                        <Show when={!isRenaming()}>
                          <div class="flex items-center gap-1 shrink-0">
                            <Show when={!isActive() && !account.status}>
                              <ui.Button
                                size="small"
                                variant="neutral"
                                disabled={busy()}
                                onClick={() => void activateAccount(integration(), account)}
                              >
                                {runtime.t("hub.integrations.activate")}
                              </ui.Button>
                            </Show>
                            <Show when={!account.experimental?.identity}>
                              <ui.Button
                                size="small"
                                variant="ghost"
                                disabled={busy()}
                                onClick={() => {
                                  setRenamingId(account.id)
                                  setRenameText(account.label)
                                }}
                              >
                                {runtime.t("hub.integrations.rename")}
                              </ui.Button>
                            </Show>
                            <ui.IconButton
                              icon="trash"
                              size="small"
                              disabled={busy()}
                              label={runtime.t("hub.integrations.remove")}
                              onClick={() => void removeAccount(integration(), account)}
                            />
                          </div>
                        </Show>
                      </div>
                    )
                  }}
                </For>
              </div>
            </Show>

            <Show when={!hasSharedIdentity() && methods().length > 0}>
              <div data-slot="story-card">
                <div class="font-medium text-12-medium">{runtime.t("hub.integrations.addAccount")}</div>
                <div data-slot="story-field">
                  <span data-slot="story-field-label">{runtime.t("hub.integrations.accountLabel")}</span>
                  <ui.TextInput
                    label={runtime.t("hub.integrations.accountLabel")}
                    placeholder={runtime.t("hub.integrations.accountLabelPlaceholder")}
                    value={accountLabelInput()}
                    onInput={setAccountLabelInput}
                  />
                </div>

                <For each={methods()}>
                  {(method) => {
                    const experimentalOAuth = () => isExperimentalSubscriptionOAuth(integration().id, method)

                    return (
                      <div class="flex flex-col gap-2 pt-1">
                        <Show when={method.type === "key"}>
                          <div class="flex flex-col gap-2">
                            <span class="text-12-medium">{method.label ?? runtime.t("hub.integrations.apiKeyLabel")}</span>
                            <div class="flex items-center gap-2">
                              <ui.TextInput
                                type="password"
                                label={runtime.t("hub.integrations.apiKeyLabel")}
                                placeholder={runtime.t("hub.integrations.apiKeyPlaceholder")}
                                value={apiKeyInput()}
                                onInput={setApiKeyInput}
                                onSubmit={() => void connectApiKey(integration())}
                              />
                              <ui.Button
                                variant="contrast"
                                busy={busy()}
                                disabled={!apiKeyInput().trim()}
                                onClick={() => void connectApiKey(integration())}
                              >
                                {runtime.t("hub.integrations.connectKey")}
                              </ui.Button>
                            </div>
                          </div>
                        </Show>

                        <Show when={method.type === "oauth"}>
                          <div data-slot="story-row">
                            <div class="flex flex-col min-w-0 gap-0.5">
                              <div class="flex items-center gap-2 flex-wrap">
                                <span class="text-12-medium">{method.label}</span>
                                <Show when={experimentalOAuth()}>
                                  <span data-slot="story-badge" data-tone="warning" data-wide="true">
                                    {runtime.t("hub.integrations.tosRiskBadge")}
                                  </span>
                                </Show>
                              </div>
                              <Show when={experimentalOAuth()}>
                                <span class="text-12-regular text-v2-text-text-muted">
                                  {runtime.t("hub.integrations.tosRiskHint")}
                                </span>
                              </Show>
                            </div>
                            <ui.Button
                              size="small"
                              variant="contrast"
                              busy={busy()}
                              onClick={() => {
                                if (method.type === "oauth") void startOAuth(integration(), method)
                              }}
                            >
                              {runtime.t("hub.integrations.connectOAuth")}
                            </ui.Button>
                          </div>
                        </Show>

                        <Show when={method.type === "external"}>
                          <div data-slot="story-row">
                            <span class="text-12-medium">{method.label}</span>
                            <ui.Button
                              size="small"
                              variant="neutral"
                              busy={busy()}
                              onClick={() => {
                                if (method.type === "external") void connectExternal(integration(), method)
                              }}
                            >
                              {runtime.t("hub.integrations.connectExternal")}
                            </ui.Button>
                          </div>
                        </Show>

                        <Show when={method.type === "command"}>
                          <div data-slot="story-row">
                            <span class="text-12-medium">{method.label}</span>
                            <ui.Button
                              size="small"
                              variant="neutral"
                              busy={busy()}
                              onClick={() => {
                                if (method.type === "command") void startCommand(integration(), method)
                              }}
                            >
                              {runtime.t("hub.integrations.connectCommand")}
                            </ui.Button>
                          </div>
                        </Show>
                      </div>
                    )
                  }}
                </For>

                <Show when={pendingOAuth()}>
                  {(oauth) => (
                    <div data-slot="story-card">
                      <div class="font-medium text-12-medium">{oauth().methodLabel}</div>
                      <div class="text-12-regular text-v2-text-text-muted">
                        {oauth().attempt.instructions || runtime.t("hub.integrations.oauthPending")}
                      </div>
                      <Show when={oauth().attempt.notice}>
                        {(notice) => <div class="text-12-regular text-v2-state-fg-warning">{notice()}</div>}
                      </Show>
                      <div class="flex flex-wrap items-center gap-2">
                        <ui.Button
                          size="small"
                          variant="neutral"
                          onClick={() => ctx.system.openExternal(oauth().attempt.url)}
                        >
                          {runtime.t("hub.integrations.oauthOpenBrowser")}
                        </ui.Button>
                        <ui.Button
                          size="small"
                          variant="ghost"
                          onClick={() => {
                            void ctx.system.copy(oauth().attempt.url).then(() => {
                              ctx.toast.show({ variant: "default", title: runtime.t("hub.integrations.oauthCopied") })
                            })
                          }}
                        >
                          {runtime.t("hub.integrations.oauthCopyLink")}
                        </ui.Button>
                        <ui.Button size="small" variant="ghost" onClick={() => void cancelPendingAuth()}>
                          {runtime.t("common.cancel")}
                        </ui.Button>
                      </div>
                      <Show when={oauth().attempt.mode === "code" || oauth().attempt.paste}>
                        <div class="flex items-center gap-2">
                          <ui.TextInput
                            label={runtime.t("hub.integrations.oauthCodeLabel")}
                            placeholder={runtime.t("hub.integrations.oauthCodePlaceholder")}
                            value={oauthCode()}
                            onInput={setOAuthCode}
                            onSubmit={() => void submitOAuthCode(integration())}
                          />
                          <ui.Button
                            size="small"
                            variant="contrast"
                            busy={busy()}
                            disabled={!oauthCode().trim()}
                            onClick={() => void submitOAuthCode(integration())}
                          >
                            {runtime.t("hub.integrations.oauthSubmitCode")}
                          </ui.Button>
                        </div>
                      </Show>
                    </div>
                  )}
                </Show>

                <Show when={pendingCommand()}>
                  {(command) => (
                    <div data-slot="story-card">
                      <div data-slot="story-row">
                        <span class="font-medium text-12-medium">{command().methodLabel}</span>
                        <ui.Button size="small" variant="ghost" onClick={() => void cancelPendingAuth()}>
                          {runtime.t("common.cancel")}
                        </ui.Button>
                      </div>
                      <div class="text-12-regular text-v2-text-text-muted">
                        {command().output || runtime.t("hub.integrations.oauthPending")}
                      </div>
                    </div>
                  )}
                </Show>
              </div>
            </Show>
          </div>
        )}
      </Show>
    </div>
  )
}
