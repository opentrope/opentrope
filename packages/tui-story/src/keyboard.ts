// OpenTrope — @opentrope/tui-story (AGPL-3.0-only, clean-room implementation)
// Shared keyboard focus guards and modal coordination for OpenTUI story components.

import { TextareaRenderable, type KeyEvent, type Renderable } from "@opentui/core"
import { createSignal } from "solid-js"

const [activeModalCount, setActiveModalCount] = createSignal(0)

/**
 * Registers an active fullscreen/dialog story modal (such as PresetStudio) so underlying
 * StoryWorkbench / StorySidebar keyboard listeners pause while the modal is open.
 */
export function registerStoryModal(): () => void {
  setActiveModalCount((n) => n + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    setActiveModalCount((n) => Math.max(0, n - 1))
  }
}

export function isStoryModalOpen(): boolean {
  return activeModalCount() > 0
}

export function isNodeWithin(node: Renderable | null | undefined, ancestor: Renderable | undefined): boolean {
  if (!node || !ancestor) return false
  let current: Renderable | null | undefined = node
  while (current) {
    if (current === ancestor) return true
    current = current.parent
  }
  return false
}

export function isTextInputFocused(focused: Renderable | null | undefined): boolean {
  return focused instanceof TextareaRenderable
}

export function hasCommandModifier(evt: KeyEvent): boolean {
  return Boolean(evt.ctrl || evt.meta || evt.super || evt.hyper)
}

export function isKeyAlreadyHandled(evt: KeyEvent): boolean {
  return evt.defaultPrevented || evt.propagationStopped
}

export function consumeKeyEvent(evt: KeyEvent): void {
  evt.preventDefault()
  evt.stopPropagation()
}

/**
 * Determines whether a story panel or container should handle shortcut key events.
 * - Never intercepts when already handled or when a PresetStudio modal is open (unless `ignoreModalGuard`).
 * - Never intercepts while a text editor (`TextareaRenderable` / `InputRenderable`) is focused;
 *   inline editors handle `Enter`/`Esc` directly before consulting this guard.
 * - Respects explicit `explicitEnabled` boolean when provided.
 * - Otherwise activates when focus is inside the container, on an ancestor pane wrapper (e.g. PanelHost),
 *   or when nothing is focused (standalone / test renderer).
 */
export function shouldHandlePanelKeyboard(input: {
  readonly container: Renderable | undefined
  readonly currentFocused: Renderable | null | undefined
  readonly explicitEnabled?: boolean
  readonly ignoreModalGuard?: boolean
}): boolean {
  if (input.explicitEnabled === false) return false
  if (!input.ignoreModalGuard && isStoryModalOpen()) return false

  const focused = input.currentFocused
  if (isTextInputFocused(focused)) return false

  if (input.explicitEnabled === true) return true
  if (!focused) return true
  if (!input.container) return true
  return isNodeWithin(focused, input.container) || isNodeWithin(input.container, focused)
}

/**
 * Maps a digit keypress (`"1"`..`"4"`) to a 0-based index, or returns `-1` if not in range.
 */
export function digitKeyToIndex(evt: KeyEvent, maxCount: number): number {
  if (hasCommandModifier(evt) || evt.option) return -1
  const raw = evt.name.length === 1 ? evt.name : evt.sequence
  if (!raw || raw.length !== 1) return -1
  const code = raw.charCodeAt(0)
  if (code < 49 || code > 57) return -1
  const idx = code - 49
  return idx < maxCount ? idx : -1
}

export function cycleIndex(current: number, length: number, delta: 1 | -1): number {
  if (length <= 0) return 0
  return (current + delta + length) % length
}
