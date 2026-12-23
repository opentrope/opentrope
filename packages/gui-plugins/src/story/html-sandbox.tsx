import { makeEventListener } from "@solid-primitives/event-listener"
import { createMemo, createSignal, Show } from "solid-js"
import { usePlugin, type MountedSession } from "@opencode/plugin/gui"
import {
  buildSandboxedSrcdoc,
  parseSandboxMessage,
  SANDBOX_DEFAULT_HEIGHT,
  TAVERN_SANDBOX_ATTR,
  verifySandboxEventSource,
} from "./csp-bridge"
import { toSafeJsonVariables, useStoryRuntime } from "./runtime"

export interface TavernHtmlSandboxProps {
  readonly html: string
  readonly session?: MountedSession
  readonly characterName?: string
  readonly floorIndex?: number
}

/**
 * Opt-in strict-CSP `<iframe sandbox="allow-scripts">` renderer for Tavern HTML status bars and widgets.
 * Default OFF (`desktop_html_sandbox !== true`). Never grants `allow-same-origin`.
 */
export function TavernHtmlSandbox(props: TavernHtmlSandboxProps) {
  const ctx = usePlugin()
  const runtime = useStoryRuntime()
  const ui = ctx.ui
  const [viewRaw, setViewRaw] = createSignal(false)
  const [height, setHeight] = createSignal(SANDBOX_DEFAULT_HEIGHT)
  let iframeRef: HTMLIFrameElement | undefined

  const enabled = createMemo(() => runtime.sandboxEnabled())

  const srcdoc = createMemo(() =>
    buildSandboxedSrcdoc(props.html, {
      variables: toSafeJsonVariables(runtime.data.state),
      characterName: props.characterName ?? "",
      floorIndex: props.floorIndex ?? 0,
      branchName: runtime.data.state?.activeBranchName ?? "main",
      mode: runtime.data.state?.mode ?? "tavern",
      theme: ctx.appearance.mode(),
    }),
  )

  makeEventListener(window, "message", (event) => {
    if (!enabled() || viewRaw()) return

    if (!verifySandboxEventSource(event.source, iframeRef?.contentWindow ?? null)) return

    const parsed = parseSandboxMessage(event.data)

    if (!parsed.ok) return

    const message = parsed.message

    if (message.action === "opentrope:resize") {
      setHeight(message.height)

      return
    }

    if (message.action === "opentrope:fill_input") {
      void runtime.fillComposer(message.text)

      return
    }

    if (message.action === "opentrope:send_reply") {
      void runtime.sendSandboxReply(message.text, props.session)

      return
    }

    if (message.action === "opentrope:patch_variables") {
      void runtime.patchVariables(message.operations, "sandbox-widget")
    }
  })

  return (
    <div data-component="story-html-sandbox">
      <Show
        when={enabled()}
        fallback={
          <>
            <div data-slot="story-sandbox-bar">
              <div class="flex items-center gap-1.5 min-w-0">
                <ui.Icon name="shield-lock" size="small" />
                <span class="font-medium truncate">{runtime.t("sandbox.disabledTitle")}</span>
              </div>
              <ui.Button size="small" variant="neutral" onClick={() => runtime.openSettings()}>
                {runtime.t("sandbox.enableInSettings")}
              </ui.Button>
            </div>
            <div class="p-2.5 flex flex-col gap-2">
              <div class="text-12-regular text-v2-text-text-muted">{runtime.t("sandbox.disabledHint")}</div>
              <ui.Code content={props.html} language="html" />
            </div>
          </>
        }
      >
        <div data-slot="story-sandbox-bar">
          <div class="flex items-center gap-1.5 min-w-0">
            <ui.Icon name="shield-lock" size="small" />
            <span class="truncate text-v2-text-text-muted">{runtime.t("sandbox.badge")}</span>
          </div>
          <ui.Button size="small" variant="ghost" onClick={() => setViewRaw((prev) => !prev)}>
            {viewRaw() ? runtime.t("sandbox.viewRendered") : runtime.t("sandbox.viewRaw")}
          </ui.Button>
        </div>
        <Show
          when={!viewRaw()}
          fallback={
            <div class="p-2">
              <ui.Code content={props.html} language="html" />
            </div>
          }
        >
          <iframe
            ref={(el) => {
              iframeRef = el
            }}
            data-slot="story-sandbox-frame"
            title={runtime.t("sandbox.badge")}
            sandbox={TAVERN_SANDBOX_ATTR}
            referrerPolicy="no-referrer"
            srcdoc={srcdoc()}
            style={{ height: `${height()}px` }}
          />
        </Show>
      </Show>
    </div>
  )
}
