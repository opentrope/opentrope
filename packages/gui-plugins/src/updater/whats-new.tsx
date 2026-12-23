import { createSignal, Index, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Dialog } from "@opencode/ui/dialog"
import { usePlugin, type DialogHandle, type SetupContext } from "@opencode/plugin/gui"
import type definition from "./index"

export type Highlight = {
  title: string
  description: string
  media?: { type: "image" | "video"; src: string; alt?: string }
}

/**
 * OpenTrope Desktop does not fetch remote changelogs from upstream endpoints.
 * Release details are viewed directly on GitHub Releases when an update is available.
 */
export async function loadWhatsNewHighlights(_input: {
  readonly previous: string
  readonly current: string
  readonly signal: AbortSignal
}): Promise<readonly Highlight[]> {
  return []
}

/** Opens What's New above any open dialog. */
export function openWhatsNew(ctx: SetupContext<typeof definition>, highlights: readonly Highlight[]) {
  ctx.dialogs.open((dialog) => <DialogReleaseNotes highlights={highlights} dialog={dialog} />)
}

export function DialogReleaseNotes(props: { highlights: readonly Highlight[]; dialog: DialogHandle }) {
  const ctx = usePlugin<typeof definition>()
  const [index, setIndex] = createSignal(0)

  const total = () => props.highlights.length
  const last = () => Math.max(0, total() - 1)
  const feature = () => props.highlights[index()] ?? props.highlights[last()]
  const isFirst = () => index() === 0
  const isLast = () => index() >= last()
  const paged = () => total() > 1

  function handleNext() {
    if (isLast()) return

    setIndex(index() + 1)
  }

  function handleClose() {
    props.dialog.close()
  }

  function handleDisable() {
    ctx.stores.releaseNotes.update((draft) => {
      draft.enabled = false
    })
    handleClose()
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault()
      handleClose()

      return
    }

    if (!paged()) return

    if (e.key === "ArrowLeft" && !isFirst()) {
      e.preventDefault()
      setIndex(index() - 1)
    }

    if (e.key === "ArrowRight" && !isLast()) {
      e.preventDefault()
      setIndex(index() + 1)
    }
  }

  return (
    <Dialog size="large" class="min-h-0 overflow-hidden">
      {/* Keys reach this handler from the buttons inside, which take focus, so the wrapper itself is not a Tab stop. */}
      <div class="flex flex-1 min-w-0 min-h-0" onKeyDown={handleKeyDown}>
        {/* Left side - Text content */}
        <div class="flex flex-col flex-1 min-w-0 p-8">
          {/* Top section - feature content (fixed position from top) */}
          <div class="flex flex-col gap-2 pt-22">
            <div class="flex items-center gap-2">
              <h1 class="text-16-medium text-text-strong">{feature()?.title ?? ""}</h1>
            </div>
            <p class="text-14-regular text-text-base">{feature()?.description ?? ""}</p>
          </div>

          {/* Spacer to push buttons to bottom */}
          <div class="flex-1" />

          {/* Bottom section - buttons and indicators (fixed position) */}
          <div class="flex flex-col gap-12">
            <div class="flex flex-col items-start gap-3">
              {/* One button that becomes Get started on the last page, so focus stays on it. */}
              <Button
                variant={isLast() ? "contrast" : "neutral"}
                size="large"
                autofocus
                onClick={() => (isLast() ? handleClose() : handleNext())}
              >
                {isLast() ? ctx.t("releaseNotes.action.getStarted") : ctx.t("releaseNotes.action.next")}
              </Button>

              <Button variant="ghost" size="small" onClick={handleDisable}>
                {ctx.t("releaseNotes.action.hideFuture")}
              </Button>
            </div>

            <Show when={paged()}>
              <div class="flex items-center gap-1.5 -my-2.5">
                <Index each={props.highlights}>
                  {(_, i) => (
                    <button
                      type="button"
                      class="h-6 flex items-center cursor-pointer bg-transparent border-none p-0 transition-all duration-200"
                      classList={{
                        "w-8": i === index(),
                        "w-3": i !== index(),
                      }}
                      onClick={() => setIndex(i)}
                    >
                      <div
                        class="w-full h-0.5 rounded-[1px] transition-colors duration-200"
                        classList={{
                          "bg-icon-strong-base": i === index(),
                          "bg-icon-weak-base": i !== index(),
                        }}
                      />
                    </button>
                  )}
                </Index>
              </div>
            </Show>
          </div>
        </div>

        {/* Right side - Media content (edge to edge) */}
        <Show when={feature()?.media}>
          {(media) => (
            <div class="flex-1 min-w-0 bg-surface-base overflow-hidden rounded-r-xl">
              <Show
                when={media().type === "image"}
                fallback={
                  <video src={media().src} autoplay loop muted playsinline class="w-full h-full object-cover" />
                }
              >
                <img
                  src={media().src}
                  alt={media().alt ?? feature()?.title ?? ctx.t("releaseNotes.media.alt")}
                  class="w-full h-full object-cover"
                />
              </Show>
            </div>
          )}
        </Show>
      </div>
    </Dialog>
  )
}
