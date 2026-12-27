import type { MountedSession } from "@opencode/plugin/gui"
import { createSignal, onMount, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { BranchDagView } from "./branch-dag-view"
import { useStoryRuntime } from "./runtime"

export default function StoryBranchDagPanel(props: { readonly session: MountedSession }) {
  const runtime = useStoryRuntime()
  const [fullScreen, setFullScreen] = createSignal(false)

  onMount(() => {
    void Promise.all([runtime.refreshBranches(), runtime.refreshState()])
  })

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && fullScreen()) {
      event.preventDefault()
      setFullScreen(false)
    }
  }

  const renderPanelShell = (isFullScreen: boolean) => (
    <div
      data-component="story-branch-dag-panel"
      data-fullscreen={isFullScreen ? "true" : "false"}
      onKeyDown={handleKeyDown}
    >
      <BranchDagView
        session={props.session}
        compact={false}
        fullScreen={isFullScreen}
        onToggleFullScreen={() => setFullScreen((prev) => !prev)}
      />
    </div>
  )

  return (
    <Show when={fullScreen()} fallback={renderPanelShell(false)}>
      <Portal>{renderPanelShell(true)}</Portal>
    </Show>
  )
}
