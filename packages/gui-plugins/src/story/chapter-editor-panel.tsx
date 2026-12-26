import type {
  ManuscriptCheckResponse,
  ManuscriptDiagnosticDto,
  ManuscriptHistoryEntryDto,
  ManuscriptOutlineOptionDto,
} from "@opencode/client/opentrope"
import { createKeyed, usePlugin, type MountedSession, type UiMenuEntry } from "@opencode/plugin/gui"
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { Portal } from "solid-js/web"
import {
  applyExternalDiskChange,
  applyLocalEdit,
  applySaveConflict,
  applySaveSuccess,
  buildLineSeverityIndex,
  buildPolishPrompt,
  collectEditableManuscriptFiles,
  computeLineSelectionRange,
  computeLiveManuscriptStats,
  createLoadedBuffer,
  formatHistoryTimestamp,
  groupDiagnosticsBySource,
  isChapterFilePath,
  resolveConflictReloadFromDisk,
  type ChapterDraftEntry,
} from "./chapter-editor-state"
import { useStoryRuntime } from "./runtime"

type RightPaneTab = "outline" | "check"

const EDITOR_LINE_HEIGHT_PX = 22

export default function StoryChapterEditorPanel(props: { readonly session: MountedSession }) {
  const ctx = usePlugin()
  const runtime = useStoryRuntime()
  const ui = ctx.ui

  const [fullScreen, setFullScreen] = createSignal(false)
  const [rightTab, setRightTab] = createSignal<RightPaneTab>("outline")
  const [loadingFile, setLoadingFile] = createSignal(false)
  const [savingChapter, setSavingChapter] = createSignal(false)
  const [restoringHistory, setRestoringHistory] = createSignal(false)
  const [showDiskPreview, setShowDiskPreview] = createSignal(false)

  const [chapterBuffer, setChapterBuffer] = createSignal<ChapterDraftEntry | undefined>()
  const [history, setHistory] = createSignal<readonly ManuscriptHistoryEntryDto[]>([])
  const [availableOutlines, setAvailableOutlines] = createSignal<readonly ManuscriptOutlineOptionDto[]>([])
  const [activeLine, setActiveLine] = createSignal<number>(1)

  const [selectedOutlinePath, setSelectedOutlinePath] = createSignal<string | undefined>()
  const [outlineBuffer, setOutlineBuffer] = createSignal<ChapterDraftEntry | undefined>()
  const [loadingOutlineFile, setLoadingOutlineFile] = createSignal(false)
  const [savingOutline, setSavingOutline] = createSignal(false)

  const [checking, setChecking] = createSignal(false)
  const [checkResult, setCheckResult] = createSignal<ManuscriptCheckResponse | undefined>()
  const [selectedIssueIds, setSelectedIssueIds] = createSignal<readonly string[]>([])

  let chapterTextarea: HTMLTextAreaElement | undefined
  let chapterGutter: HTMLDivElement | undefined

  const workspaceFiles = createMemo(() => collectEditableManuscriptFiles(runtime.data.outline?.roots ?? []))

  const activePath = createMemo(() => {
    const requested = runtime.activeEditorPath()

    if (requested) return requested

    const files = workspaceFiles()

    return files.find((item) => item.group === "chapter")?.relativePath ?? files[0]?.relativePath
  })

  const fileSelectOptions = createMemo(() => {
    const files = workspaceFiles()
    const current = activePath()

    const baseOptions = files.map((file) => ({
      value: file.relativePath,
      label: `${file.group === "chapter" ? "¶ " : "§ "}${file.title} (${file.relativePath})`,
    }))

    if (current && !files.some((item) => item.relativePath === current)) {
      return [{ value: current, label: current }, ...baseOptions]
    }

    return baseOptions
  })

  const liveStats = createMemo(() => computeLiveManuscriptStats(chapterBuffer()?.content ?? ""))
  const outlineStats = createMemo(() => computeLiveManuscriptStats(outlineBuffer()?.content ?? ""))
  const lineCount = createMemo(() => Math.max(1, (chapterBuffer()?.content.split("\n").length ?? 1)))
  const lineNumbers = createMemo(() => Array.from({ length: lineCount() }, (_, idx) => idx + 1))
  const lineSeverityIndex = createMemo(() => buildLineSeverityIndex(checkResult()?.diagnostics ?? []))
  const groupedDiagnostics = createMemo(() => groupDiagnosticsBySource(checkResult()?.diagnostics ?? []))

  const showError = (cause: Error | string) => {
    const message = cause instanceof Error ? cause.message : cause

    ctx.toast.show({ variant: "error", title: runtime.t("common.requestFailed"), description: message })
  }

  const updateChapterBuffer = (dir: string, next: ChapterDraftEntry) => {
    setChapterBuffer(next)
    runtime.setChapterDraft(dir, next.relativePath, next)
  }

  const updateOutlineBuffer = (dir: string, next: ChapterDraftEntry) => {
    setOutlineBuffer(next)
    runtime.setChapterDraft(dir, next.relativePath, next)
  }

  // Load the active manuscript file whenever directory or activePath changes.
  createKeyed(
    () => {
      const api = runtime.client()
      const dir = props.session.directory
      const path = activePath()

      if (!api || !dir || !path) return undefined

      return { api, dir, path }
    },
    (target) => {
      let cancelled = false
      setLoadingFile(true)
      setShowDiskPreview(false)
      setCheckResult(undefined)
      setSelectedIssueIds([])

      void target.api
        .getManuscriptFile({ dir: target.dir, path: target.path })
        .then((res) => {
          if (cancelled || ctx.signal.aborted) return

          const cached = runtime.getChapterDraft(target.dir, res.relativePath)

          if (cached && cached.dirty) {
            const synced = applyExternalDiskChange(cached, {
              content: res.content,
              sha256: res.sha256,
              mtimeMs: res.mtimeMs,
            })

            updateChapterBuffer(target.dir, synced.buffer)
          } else {
            updateChapterBuffer(target.dir, createLoadedBuffer(res.relativePath, res.content, res.sha256))
          }

          setHistory(res.history)
          setAvailableOutlines(res.availableOutlines)

          const nextOutline =
            res.pairedOutlinePath ??
            res.availableOutlines.find((item) => item.relativePath !== res.relativePath)?.relativePath ??
            res.availableOutlines[0]?.relativePath

          setSelectedOutlinePath(nextOutline)
        })
        .catch((cause) => {
          if (!cancelled && !ctx.signal.aborted) showError(cause instanceof Error ? cause : String(cause))
        })
        .finally(() => {
          if (!cancelled && !ctx.signal.aborted) setLoadingFile(false)
        })

      return () => {
        cancelled = true
      }
    },
    {
      equals: (prev, next) => prev.dir === next.dir && prev.path === next.path && prev.api === next.api,
      otherwise: () => {
        setChapterBuffer(undefined)
        setHistory([])
        setAvailableOutlines([])
        setSelectedOutlinePath(undefined)
      },
    },
  )

  // Load the selected right-hand outline file whenever it changes.
  createKeyed(
    () => {
      const api = runtime.client()
      const dir = props.session.directory
      const path = selectedOutlinePath()

      if (!api || !dir || !path) return undefined

      return { api, dir, path }
    },
    (target) => {
      let cancelled = false
      setLoadingOutlineFile(true)

      void target.api
        .getManuscriptFile({ dir: target.dir, path: target.path })
        .then((res) => {
          if (cancelled || ctx.signal.aborted) return

          const cached = runtime.getChapterDraft(target.dir, res.relativePath)

          if (cached && cached.dirty) {
            const synced = applyExternalDiskChange(cached, {
              content: res.content,
              sha256: res.sha256,
              mtimeMs: res.mtimeMs,
            })

            updateOutlineBuffer(target.dir, synced.buffer)
          } else {
            updateOutlineBuffer(target.dir, createLoadedBuffer(res.relativePath, res.content, res.sha256))
          }
        })
        .catch((cause) => {
          if (!cancelled && !ctx.signal.aborted) showError(cause instanceof Error ? cause : String(cause))
        })
        .finally(() => {
          if (!cancelled && !ctx.signal.aborted) setLoadingOutlineFile(false)
        })

      return () => {
        cancelled = true
      }
    },
    {
      equals: (prev, next) => prev.dir === next.dir && prev.path === next.path && prev.api === next.api,
      otherwise: () => setOutlineBuffer(undefined),
    },
  )

  // React to external SSE disk updates for both the active chapter and the paired outline.
  createKeyed(
    () => {
      const event = runtime.data.lastOutlineEvent
      const api = runtime.client()
      const dir = props.session.directory

      if (!event || !api || !dir) return undefined

      return { seq: event.seq, relativePath: event.relativePath, sha256: event.sha256, api, dir }
    },
    (target) => {
      let cancelled = false

      const syncExternalPath = async (
        current: ChapterDraftEntry | undefined,
        onUpdate: (next: ChapterDraftEntry) => void,
        isPrimary: boolean,
      ) => {
        if (!current) return

        if (target.relativePath && target.relativePath !== current.relativePath) return

        if (target.sha256 && target.sha256 === current.baseSha256) return

        await target.api
          .getManuscriptFile({ dir: target.dir, path: current.relativePath })
          .then((res) => {
            if (cancelled || ctx.signal.aborted) return

            const latest = isPrimary ? chapterBuffer() : outlineBuffer()

            if (!latest || latest.relativePath !== res.relativePath) return

            const outcome = applyExternalDiskChange(latest, {
              content: res.content,
              sha256: res.sha256,
              mtimeMs: res.mtimeMs,
            })

            if (isPrimary) {
              setHistory(res.history)
              setAvailableOutlines(res.availableOutlines)
            }

            if (outcome.action === "unchanged") return

            onUpdate(outcome.buffer)

            if (outcome.action === "reloaded") {
              ctx.toast.show({
                variant: "default",
                title: runtime.t("editor.reloadedExternal", { path: res.relativePath }),
              })
            }
          })
          .catch(() => undefined)
      }

      void syncExternalPath(chapterBuffer(), (next) => updateChapterBuffer(target.dir, next), true)
      void syncExternalPath(outlineBuffer(), (next) => updateOutlineBuffer(target.dir, next), false)

      return () => {
        cancelled = true
      }
    },
    {
      equals: (prev, next) => prev.seq === next.seq && prev.dir === next.dir,
    },
  )

  const handleChapterInput = (nextContent: string) => {
    const current = chapterBuffer()
    const dir = props.session.directory

    if (!current || !dir) return

    updateChapterBuffer(dir, applyLocalEdit(current, nextContent))
  }

  const handleOutlineInput = (nextContent: string) => {
    const current = outlineBuffer()
    const dir = props.session.directory

    if (!current || !dir) return

    updateOutlineBuffer(dir, applyLocalEdit(current, nextContent))
  }

  const saveChapter = async (force = false) => {
    const api = runtime.client()
    const current = chapterBuffer()
    const dir = props.session.directory

    if (!api || !current || !dir) return
    setSavingChapter(true)

    const submittedContent = current.content

    await api
      .saveManuscriptFile({
        dir,
        path: current.relativePath,
        content: submittedContent,
        expectedSha256: force ? undefined : current.baseSha256,
        force,
        createHistorySnapshot: true,
      })
      .then((res) => {
        if (ctx.signal.aborted) return

        const latest = chapterBuffer()

        if (!latest || latest.relativePath !== current.relativePath) return

        if (!res.ok && res.conflict) {
          updateChapterBuffer(dir, applySaveConflict(latest, res))

          return
        }

        updateChapterBuffer(dir, applySaveSuccess(latest, { content: submittedContent, sha256: res.sha256 }))
        setHistory(res.history)
        setShowDiskPreview(false)
        ctx.toast.show({
          variant: "success",
          title: res.snapshotCreated
            ? runtime.t("editor.savedWithSnapshot", { path: res.relativePath })
            : runtime.t("editor.saved", { path: res.relativePath }),
        })
      })
      .catch((cause) => showError(cause instanceof Error ? cause : String(cause)))
      .finally(() => {
        if (!ctx.signal.aborted) setSavingChapter(false)
      })
  }

  const saveOutline = async (force = false) => {
    const api = runtime.client()
    const current = outlineBuffer()
    const dir = props.session.directory

    if (!api || !current || !dir) return
    setSavingOutline(true)

    const submittedContent = current.content

    await api
      .saveManuscriptFile({
        dir,
        path: current.relativePath,
        content: submittedContent,
        expectedSha256: force ? undefined : current.baseSha256,
        force,
        createHistorySnapshot: false,
      })
      .then((res) => {
        if (ctx.signal.aborted) return

        const latest = outlineBuffer()

        if (!latest || latest.relativePath !== current.relativePath) return

        if (!res.ok && res.conflict) {
          updateOutlineBuffer(dir, applySaveConflict(latest, res))

          return
        }

        updateOutlineBuffer(dir, applySaveSuccess(latest, { content: submittedContent, sha256: res.sha256 }))
        ctx.toast.show({
          variant: "success",
          title: runtime.t("editor.outline.saved", { path: res.relativePath }),
        })
      })
      .catch((cause) => showError(cause instanceof Error ? cause : String(cause)))
      .finally(() => {
        if (!ctx.signal.aborted) setSavingOutline(false)
      })
  }

  const reloadChapterFromDisk = () => {
    const current = chapterBuffer()
    const dir = props.session.directory

    if (!current || !dir || !current.conflict) return

    updateChapterBuffer(dir, resolveConflictReloadFromDisk(current))
    setShowDiskPreview(false)
  }

  const reloadOutlineFromDisk = () => {
    const current = outlineBuffer()
    const dir = props.session.directory

    if (!current || !dir || !current.conflict) return

    updateOutlineBuffer(dir, resolveConflictReloadFromDisk(current))
  }

  const restoreHistorySnapshot = async (entry: ManuscriptHistoryEntryDto) => {
    const api = runtime.client()
    const current = chapterBuffer()
    const dir = props.session.directory

    if (!api || !current || !dir) return

    const confirmed = await ctx.dialogs.confirm({
      title: runtime.t("editor.historyRestoreTitle"),
      description: runtime.t("editor.historyRestoreBody", {
        path: current.relativePath,
        time: formatHistoryTimestamp(entry.createdAt),
        chars: entry.stats.totalChars,
      }),
      confirm: runtime.t("editor.historyRestoreConfirm"),
    })

    if (!confirmed) return
    setRestoringHistory(true)

    await api
      .restoreManuscriptHistory({
        dir,
        path: current.relativePath,
        historyPath: entry.historyPath,
      })
      .then((res) => {
        if (ctx.signal.aborted) return

        updateChapterBuffer(dir, createLoadedBuffer(res.relativePath, res.content, res.sha256))
        setHistory(res.history)
        setShowDiskPreview(false)
        ctx.toast.show({
          variant: "success",
          title: runtime.t("editor.historyRestored", { path: res.relativePath }),
        })
      })
      .catch((cause) => showError(cause instanceof Error ? cause : String(cause)))
      .finally(() => {
        if (!ctx.signal.aborted) setRestoringHistory(false)
      })
  }

  const historyMenuItems = createMemo<readonly UiMenuEntry[]>(() => {
    const list = history()

    if (list.length === 0) {
      return [
        {
          label: runtime.t("editor.historyEmpty"),
          disabled: true,
          onSelect: () => undefined,
        },
      ]
    }

    return list.map((item) => ({
      label: `${formatHistoryTimestamp(item.createdAt)} · ${item.stats.totalChars}`,
      icon: "outline-undo",
      onSelect: () => void restoreHistorySnapshot(item),
    }))
  })

  const runCheck = async () => {
    const api = runtime.client()
    const current = chapterBuffer()
    const dir = props.session.directory

    if (!api || !current || !dir) return
    setChecking(true)

    await api
      .checkManuscript({
        dir,
        path: current.relativePath,
        content: current.content,
      })
      .then((res) => {
        if (ctx.signal.aborted) return

        setCheckResult(res)
        setSelectedIssueIds(
          res.diagnostics.flatMap((item) => (item.severity === "error" || item.severity === "warning" ? [item.id] : [])),
        )
      })
      .catch((cause) => showError(cause instanceof Error ? cause : String(cause)))
      .finally(() => {
        if (!ctx.signal.aborted) setChecking(false)
      })
  }

  const jumpToLine = (line: number, column?: number) => {
    const content = chapterBuffer()?.content ?? ""
    const range = computeLineSelectionRange(content, line, column)

    setActiveLine(range.line)

    if (!chapterTextarea) return

    chapterTextarea.focus()
    chapterTextarea.setSelectionRange(range.start, range.end)
    const targetScrollTop = Math.max(0, (range.line - 4) * EDITOR_LINE_HEIGHT_PX)

    chapterTextarea.scrollTop = targetScrollTop

    if (chapterGutter) chapterGutter.scrollTop = targetScrollTop
  }

  const toggleIssueSelection = (id: string) => {
    setSelectedIssueIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const sendSelectedIssuesToChat = async () => {
    const current = chapterBuffer()
    const report = checkResult()

    if (!current || !report) return

    const chosen = report.diagnostics.filter((item) => selectedIssueIds().includes(item.id))

    if (chosen.length === 0) return

    const prompt = buildPolishPrompt({
      locale: runtime.locale(),
      relativePath: current.relativePath,
      diagnostics: chosen,
    })

    if (fullScreen()) setFullScreen(false)
    await runtime.fillComposer(prompt)
    ctx.toast.show({
      variant: "success",
      title: runtime.t("editor.check.sentToComposer", { count: chosen.length }),
    })
  }

  const handleEditorKeyDown = (event: KeyboardEvent, target: "chapter" | "outline") => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault()

      if (target === "chapter") void saveChapter(false)
      else void saveOutline(false)

      return
    }

    if (event.key === "Escape" && fullScreen()) {
      event.preventDefault()
      setFullScreen(false)
    }
  }

  const severityTone = (severity: ManuscriptDiagnosticDto["severity"]): "danger" | "warning" | "accent" => {
    if (severity === "error") return "danger"

    if (severity === "warning") return "warning"

    return "accent"
  }

  const renderDiagnosticRow = (item: ManuscriptDiagnosticDto) => {
    const selected = () => selectedIssueIds().includes(item.id)

    return (
      <div data-slot="story-diag-card" data-selected={selected() ? "true" : "false"}>
        <div data-slot="story-row">
          <label data-slot="story-check-label" class="min-w-0 flex-1">
            <input
              type="checkbox"
              checked={selected()}
              onChange={() => toggleIssueSelection(item.id)}
            />
            <span data-slot="story-badge" data-tone={severityTone(item.severity)}>
              {item.severity}
            </span>
            <span class="text-12-medium truncate">{item.category}</span>
          </label>

          <Show when={item.line !== undefined}>
            <ui.Button
              size="small"
              variant="ghost"
              onClick={() => jumpToLine(item.line ?? 1, item.column)}
            >
              {runtime.t("editor.check.jumpLine", { line: item.line ?? 1 })}
            </ui.Button>
          </Show>
        </div>

        <div class="text-12-regular text-v2-text-text-base">{item.message}</div>

        <Show when={item.excerpt}>
          {(excerpt) => (
            <div data-slot="story-mono" class="text-v2-text-text-muted truncate">
              {excerpt()}
            </div>
          )}
        </Show>

        <Show when={item.suggestion}>
          {(suggestion) => <div class="text-12-regular text-v2-text-text-accent">{suggestion()}</div>}
        </Show>
      </div>
    )
  }

  const renderEditorShell = (isFullScreen: boolean) => (
    <div data-component="story-chapter-editor" data-fullscreen={isFullScreen ? "true" : "false"}>
      {/* Header Toolbar */}
      <div data-slot="story-editor-header">
        <div class="flex items-center gap-2 min-w-0 flex-1">
          <Show when={chapterBuffer()?.dirty}>
            <span data-slot="story-dirty-dot" title={runtime.t("editor.dirtyBadge")} />
          </Show>

          <Show
            when={fileSelectOptions().length > 0}
            fallback={
              <span class="text-12-regular text-v2-text-text-muted">{runtime.t("editor.emptyWorkspace")}</span>
            }
          >
            <ui.Select
              label={runtime.t("editor.selectFile")}
              placeholder={runtime.t("editor.selectFile")}
              options={fileSelectOptions()}
              value={activePath()}
              onChange={(nextPath) => runtime.setActiveEditorPath(nextPath)}
              class="min-w-0 max-w-xs"
            />
          </Show>

          <Show when={chapterBuffer()}>
            <span data-slot="story-badge" data-wide="true">
              {runtime.t("editor.statsBadge", {
                cjk: liveStats().cjkChars,
                en: liveStats().enWords,
                total: liveStats().totalChars,
              })}
            </span>
          </Show>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          <Show when={activePath() && isChapterFilePath(activePath() ?? "")}>
            <ui.Menu
              label={runtime.t("editor.history")}
              icon="clock"
              trigger="button"
              disabled={restoringHistory() || loadingFile()}
              items={historyMenuItems()}
            />
          </Show>

          <ui.Button
            size="small"
            variant="contrast"
            icon="check"
            busy={savingChapter()}
            disabled={!chapterBuffer() || (!chapterBuffer()?.dirty && !chapterBuffer()?.conflict)}
            onClick={() => void saveChapter(false)}
          >
            {runtime.t("editor.save")}
          </ui.Button>

          <ui.Tooltip value={isFullScreen ? runtime.t("editor.fullscreenExit") : runtime.t("editor.fullscreenEnter")}>
            <ui.IconButton
              icon={isFullScreen ? "collapse" : "expand"}
              size="small"
              variant="neutral"
              label={isFullScreen ? runtime.t("editor.fullscreenExit") : runtime.t("editor.fullscreenEnter")}
              onClick={() => setFullScreen((prev) => !prev)}
            />
          </ui.Tooltip>
        </div>
      </div>

      {/* External Disk Change / Conflict Banner */}
      <Show when={chapterBuffer()?.conflict}>
        {(conflict) => (
          <div data-slot="story-conflict-banner" role="alert">
            <div class="flex items-center gap-2 text-12-medium text-v2-state-fg-warning">
              <ui.Icon name="warning" size="small" />
              <span>
                {conflict().reason === "save_conflict"
                  ? runtime.t("editor.conflictSaveTitle")
                  : runtime.t("editor.conflictExternalTitle")}
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <ui.Button size="small" variant="neutral" onClick={reloadChapterFromDisk}>
                {runtime.t("editor.conflictReload")}
              </ui.Button>
              <ui.Button size="small" variant="danger" busy={savingChapter()} onClick={() => void saveChapter(true)}>
                {runtime.t("editor.conflictForceSave")}
              </ui.Button>
              <ui.Button size="small" variant="ghost" onClick={() => setShowDiskPreview((prev) => !prev)}>
                {showDiskPreview()
                  ? runtime.t("editor.conflictPreviewHide")
                  : runtime.t("editor.conflictPreviewShow")}
              </ui.Button>
            </div>
          </div>
        )}
      </Show>

      {/* Main Split Workspace */}
      <Show
        when={chapterBuffer()}
        fallback={
          <div class="flex-1 flex items-center justify-center p-6 text-12-regular text-v2-text-text-muted">
            <Show when={!loadingFile()} fallback={<ui.Loader />}>
              <span>{runtime.t("editor.noFileSelected")}</span>
            </Show>
          </div>
        }
      >
        {(buffer) => (
          <div data-slot="story-editor-split">
            {/* Left Pane: Line-Numbered Markdown Editor (+ optional Disk Preview) */}
            <div data-slot="story-editor-pane">
              <div
                data-slot={
                  showDiskPreview() && buffer().conflict ? "story-editor-disk-split" : "story-editor-surface-wrap"
                }
              >
                <div data-slot="story-editor-surface-wrap">
                  <div
                    ref={(el) => {
                      chapterGutter = el
                    }}
                    data-slot="story-editor-gutter"
                    aria-hidden="true"
                  >
                    <For each={lineNumbers()}>
                      {(lineNo) => {
                        const severity = () => lineSeverityIndex().get(lineNo)

                        return (
                          <div
                            data-slot="story-gutter-line"
                            data-active={activeLine() === lineNo ? "true" : "false"}
                            onClick={() => jumpToLine(lineNo)}
                          >
                            <Show when={severity()}>
                              {(sev) => <span data-slot="story-gutter-marker" data-severity={sev()} />}
                            </Show>
                            <span>{lineNo}</span>
                          </div>
                        )
                      }}
                    </For>
                  </div>

                  <textarea
                    ref={(el) => {
                      chapterTextarea = el
                    }}
                    data-slot="story-editor-textarea"
                    spellcheck={false}
                    placeholder={runtime.t("editor.placeholder")}
                    value={buffer().content}
                    onInput={(event) => handleChapterInput(event.currentTarget.value)}
                    onScroll={(event) => {
                      if (chapterGutter) chapterGutter.scrollTop = event.currentTarget.scrollTop
                    }}
                    onKeyDown={(event) => handleEditorKeyDown(event, "chapter")}
                  />
                </div>

                <Show when={showDiskPreview() && buffer().conflict}>
                  <div data-slot="story-editor-disk-preview">
                    <div data-slot="story-sandbox-bar">
                      <span class="font-medium">{runtime.t("editor.conflictDiskHeading")}</span>
                    </div>
                    <textarea
                      data-slot="story-editor-textarea"
                      readOnly
                      value={buffer().conflict?.diskContent ?? ""}
                    />
                  </div>
                </Show>
              </div>
            </div>

            {/* Right Pane: Switchable Outline Reference & Deslop/Chapter Check */}
            <div data-slot="story-editor-pane">
              <div data-component="story-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  data-slot="story-tab"
                  data-active={rightTab() === "outline" ? "true" : "false"}
                  onClick={() => setRightTab("outline")}
                >
                  {runtime.t("editor.rightTab.outline")}
                </button>
                <button
                  type="button"
                  role="tab"
                  data-slot="story-tab"
                  data-active={rightTab() === "check" ? "true" : "false"}
                  onClick={() => setRightTab("check")}
                >
                  {runtime.t("editor.rightTab.check")}
                  <Show when={checkResult()}>
                    {(report) => (
                      <span class="ml-1.5 text-12-regular text-v2-text-text-muted">({report().issueCount})</span>
                    )}
                  </Show>
                </button>
              </div>

              <Switch>
                <Match when={rightTab() === "outline"}>
                  <div class="flex flex-col flex-1 min-h-0">
                    <div data-slot="story-editor-header">
                      <div class="flex items-center gap-1.5 min-w-0 flex-1">
                        <Show when={outlineBuffer()?.dirty}>
                          <span data-slot="story-dirty-dot" title={runtime.t("editor.dirtyBadge")} />
                        </Show>
                        <Show
                          when={availableOutlines().length > 0}
                          fallback={
                            <span class="text-12-regular text-v2-text-text-muted">
                              {runtime.t("editor.outline.empty")}
                            </span>
                          }
                        >
                          <ui.Select
                            label={runtime.t("editor.outline.select")}
                            options={availableOutlines().map((item) => ({
                              value: item.relativePath,
                              label: `${item.title} (${item.relativePath})`,
                            }))}
                            value={selectedOutlinePath()}
                            onChange={setSelectedOutlinePath}
                            class="min-w-0 flex-1"
                          />
                        </Show>
                      </div>

                      <ui.Button
                        size="small"
                        variant="neutral"
                        icon="check"
                        busy={savingOutline()}
                        disabled={!outlineBuffer() || (!outlineBuffer()?.dirty && !outlineBuffer()?.conflict)}
                        onClick={() => void saveOutline(false)}
                      >
                        {runtime.t("editor.save")}
                      </ui.Button>
                    </div>

                    <Show when={outlineBuffer()?.conflict}>
                      <div data-slot="story-conflict-banner" role="alert">
                        <div class="text-12-medium text-v2-state-fg-warning">
                          {runtime.t("editor.conflictExternalTitle")}
                        </div>
                        <div class="flex flex-wrap gap-1.5">
                          <ui.Button size="small" variant="neutral" onClick={reloadOutlineFromDisk}>
                            {runtime.t("editor.conflictReload")}
                          </ui.Button>
                          <ui.Button
                            size="small"
                            variant="danger"
                            busy={savingOutline()}
                            onClick={() => void saveOutline(true)}
                          >
                            {runtime.t("editor.conflictForceSave")}
                          </ui.Button>
                        </div>
                      </div>
                    </Show>

                    <Show
                      when={outlineBuffer()}
                      fallback={
                        <div class="flex-1 flex items-center justify-center p-4 text-12-regular text-v2-text-text-muted">
                          <Show when={!loadingOutlineFile()} fallback={<ui.Loader />}>
                            <span>{runtime.t("editor.outline.empty")}</span>
                          </Show>
                        </div>
                      }
                    >
                      {(outBuf) => (
                        <>
                          <textarea
                            data-slot="story-outline-textarea"
                            spellcheck={false}
                            placeholder={runtime.t("editor.outline.placeholder")}
                            value={outBuf().content}
                            onInput={(event) => handleOutlineInput(event.currentTarget.value)}
                            onKeyDown={(event) => handleEditorKeyDown(event, "outline")}
                          />
                          <div data-slot="story-editor-footer">
                            <span class="text-12-regular text-v2-text-text-muted">
                              {runtime.t("editor.statsBadge", {
                                cjk: outlineStats().cjkChars,
                                en: outlineStats().enWords,
                                total: outlineStats().totalChars,
                              })}
                            </span>
                          </div>
                        </>
                      )}
                    </Show>
                  </div>
                </Match>

                <Match when={rightTab() === "check"}>
                  <div class="flex flex-col flex-1 min-h-0">
                    <div data-slot="story-editor-header">
                      <ui.Button
                        size="small"
                        variant="contrast"
                        icon="checklist"
                        busy={checking()}
                        onClick={() => void runCheck()}
                      >
                        {runtime.t("editor.check.run")}
                      </ui.Button>

                      <Show when={checkResult()}>
                        {(report) => (
                          <div class="flex flex-wrap items-center gap-1.5">
                            <span
                              data-slot="story-badge"
                              data-tone={report().passed ? "success" : "warning"}
                            >
                              {runtime.t("editor.check.score", { score: report().score })}
                            </span>
                            <span class="text-12-regular text-v2-text-text-muted">
                              {runtime.t("editor.check.summary", {
                                errors: report().counts.error,
                                warnings: report().counts.warning,
                                info: report().counts.info,
                              })}
                            </span>
                          </div>
                        )}
                      </Show>
                    </div>

                    <div data-slot="story-panel-body" data-scrollable>
                      <Show
                        when={checkResult()}
                        fallback={
                          <div class="text-12-regular text-v2-text-text-muted">
                            {runtime.t("editor.check.emptyHint")}
                          </div>
                        }
                      >
                        {(report) => (
                          <>
                            <div data-slot="story-row">
                              <span class="text-12-regular text-v2-text-text-muted">
                                {runtime.t("editor.check.wordcount", {
                                  actual: report().visibleChars,
                                  target: report().wordcountTarget,
                                  status: report().wordcountStatus,
                                })}
                              </span>

                              <Show when={report().diagnostics.length > 0}>
                                <div class="flex items-center gap-1">
                                  <ui.Button
                                    size="small"
                                    variant="ghost"
                                    onClick={() => setSelectedIssueIds(report().diagnostics.map((item) => item.id))}
                                  >
                                    {runtime.t("editor.check.selectAll")}
                                  </ui.Button>
                                  <ui.Button
                                    size="small"
                                    variant="ghost"
                                    onClick={() => setSelectedIssueIds([])}
                                  >
                                    {runtime.t("editor.check.clearSelection")}
                                  </ui.Button>
                                </div>
                              </Show>
                            </div>

                            <Show
                              when={report().diagnostics.length > 0}
                              fallback={
                                <div data-slot="story-card" class="text-12-regular text-v2-state-fg-success">
                                  {runtime.t("editor.check.noIssues")}
                                </div>
                              }
                            >
                              <Show when={groupedDiagnostics().aiPatterns.length > 0}>
                                <div class="flex flex-col gap-2">
                                  <div class="text-12-medium text-v2-text-text-muted">
                                    {runtime.t("editor.check.groupAi", {
                                      count: groupedDiagnostics().aiPatterns.length,
                                    })}
                                  </div>
                                  <For each={groupedDiagnostics().aiPatterns}>{renderDiagnosticRow}</For>
                                </div>
                              </Show>

                              <Show when={groupedDiagnostics().chapterCheck.length > 0}>
                                <div class="flex flex-col gap-2">
                                  <div class="text-12-medium text-v2-text-text-muted">
                                    {runtime.t("editor.check.groupChapter", {
                                      count: groupedDiagnostics().chapterCheck.length,
                                    })}
                                  </div>
                                  <For each={groupedDiagnostics().chapterCheck}>{renderDiagnosticRow}</For>
                                </div>
                              </Show>
                            </Show>
                          </>
                        )}
                      </Show>
                    </div>

                    <div data-slot="story-editor-footer">
                      <ui.Button
                        size="small"
                        variant="contrast"
                        icon="speech-bubble"
                        disabled={selectedIssueIds().length === 0}
                        onClick={() => void sendSelectedIssuesToChat()}
                      >
                        {runtime.t("editor.check.sendToChat", { count: selectedIssueIds().length })}
                      </ui.Button>
                    </div>
                  </div>
                </Match>
              </Switch>
            </div>
          </div>
        )}
      </Show>
    </div>
  )

  return (
    <Show when={fullScreen()} fallback={renderEditorShell(false)}>
      <Portal>{renderEditorShell(true)}</Portal>
    </Show>
  )
}
