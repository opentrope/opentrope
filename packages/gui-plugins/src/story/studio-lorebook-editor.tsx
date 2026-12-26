import type {
  LorebookDocumentDto,
  LorebookEntryDto,
  ValidateEjsAssetResponse,
} from "@opencode/client/opentrope"
import { createKeyed, usePlugin } from "@opencode/plugin/gui"
import { createMemo, createSignal, For, onMount, Show } from "solid-js"
import {
  buildLorebookSavePayload,
  createEmptyLorebookDraft,
  createEmptyLorebookEntry,
  duplicateLorebookEntry,
  filterLorebookEntries,
  formatCommaList,
  listPreservedExtensionKeys,
  LOREBOOK_POSITION_CODES,
  LOREBOOK_ROLE_CODES,
  LOREBOOK_SELECTIVE_LOGIC_CODES,
  nextLorebookEntryId,
  normalizeLorebookEntryForSave,
  normalizeLorebookPositionCode,
  parseClampedInteger,
  parseCommaList,
  parseSignedInteger,
  type LorebookFilterKind,
  type LorebookPositionCode,
} from "./asset-studio-state"
import type { StoryMessageKey } from "./i18n"
import { useStoryRuntime } from "./runtime"

export interface StudioLorebookEditorProps {
  readonly initialAssetPath?: string
}

const FILTER_KINDS: readonly LorebookFilterKind[] = ["all", "constant", "keyword", "disabled"]

function positionMessageKey(code: LorebookPositionCode): StoryMessageKey {
  if (code === "after_char") return "studio.worldbook.pos.after_char"

  if (code === "an_top") return "studio.worldbook.pos.an_top"

  if (code === "an_bottom") return "studio.worldbook.pos.an_bottom"

  if (code === "at_depth") return "studio.worldbook.pos.at_depth"

  if (code === "em_top") return "studio.worldbook.pos.em_top"

  if (code === "em_bottom") return "studio.worldbook.pos.em_bottom"

  if (code === "outlet") return "studio.worldbook.pos.outlet"

  return "studio.worldbook.pos.before_char"
}

function selectiveLogicMessageKey(code: number): StoryMessageKey {
  if (code === 1) return "studio.worldbook.logic.1"

  if (code === 2) return "studio.worldbook.logic.2"

  if (code === 3) return "studio.worldbook.logic.3"

  return "studio.worldbook.logic.0"
}

function roleMessageKey(code: number): StoryMessageKey {
  if (code === 1) return "studio.worldbook.role.1"

  if (code === 2) return "studio.worldbook.role.2"

  return "studio.worldbook.role.0"
}

function filterMessageKey(kind: LorebookFilterKind): StoryMessageKey {
  if (kind === "constant") return "studio.worldbook.filter.constant"

  if (kind === "keyword") return "studio.worldbook.filter.keyword"

  if (kind === "disabled") return "studio.worldbook.filter.disabled"

  return "studio.worldbook.filter.all"
}

export function StudioLorebookEditor(props: StudioLorebookEditorProps) {
  const ctx = usePlugin()
  const runtime = useStoryRuntime()
  const ui = ctx.ui

  const [selectedPath, setSelectedPath] = createSignal<string | undefined>(props.initialAssetPath)
  const [loading, setLoading] = createSignal(false)
  const [saving, setSaving] = createSignal(false)

  const [creatingNew, setCreatingNew] = createSignal(false)
  const [newBookName, setNewBookName] = createSignal("")
  const [confirmDeletePath, setConfirmDeletePath] = createSignal<string | undefined>()

  const [draft, setDraft] = createSignal<LorebookDocumentDto | undefined>()
  const [rawExtensions, setRawExtensions] = createSignal<LorebookDocumentDto["extensions"]>({})

  const [searchQuery, setSearchQuery] = createSignal("")
  const [filterKind, setFilterKind] = createSignal<LorebookFilterKind>("all")
  const [selectedEntryIdx, setSelectedEntryIdx] = createSignal<number>(0)

  const [keysInput, setKeysInput] = createSignal("")
  const [secondaryKeysInput, setSecondaryKeysInput] = createSignal("")
  const [insertionOrderInput, setInsertionOrderInput] = createSignal("100")
  const [depthInput, setDepthInput] = createSignal("4")
  const [probabilityInput, setProbabilityInput] = createSignal("100")

  const [ejsChecking, setEjsChecking] = createSignal(false)
  const [ejsResult, setEjsResult] = createSignal<ValidateEjsAssetResponse | undefined>()

  const lorebooks = createMemo(() => runtime.data.assets?.lorebooks ?? [])

  const filteredEntries = createMemo(() =>
    filterLorebookEntries(draft()?.entries ?? [], searchQuery(), filterKind()),
  )

  const selectedEntry = createMemo(() => draft()?.entries[selectedEntryIdx()])

  const syncEntryInputs = (entry: LorebookEntryDto | undefined) => {
    setKeysInput(entry ? formatCommaList(entry.keys) : "")
    setSecondaryKeysInput(entry ? formatCommaList(entry.secondary_keys) : "")
    setInsertionOrderInput(entry ? String(entry.insertion_order) : "100")
    setDepthInput(entry ? String(entry.depth ?? 4) : "4")
    setProbabilityInput(entry ? String(entry.probability ?? 100) : "100")
    setEjsResult(undefined)
  }

  onMount(() => {
    void runtime.refreshAssets().then(() => {
      if (!selectedPath() && !draft()) {
        const first = runtime.data.assets?.lorebooks[0]?.relativePath

        if (first) setSelectedPath(first)
      }
    })
  })

  const showError = (cause: Error | string) => {
    const message = cause instanceof Error ? cause.message : cause

    ctx.toast.show({ variant: "error", title: runtime.t("common.requestFailed"), description: message })
  }

  // Load selected lorebook whenever selectedPath changes.
  createKeyed(
    () => {
      const api = runtime.client()
      const dir = runtime.activeDirectory()
      const path = selectedPath()

      if (!api || !path) return undefined

      return { api, dir, path }
    },
    (target) => {
      let cancelled = false
      setLoading(true)
      setConfirmDeletePath(undefined)

      void target.api
        .getLorebookAsset({ dir: target.dir, path: target.path })
        .then((res) => {
          if (cancelled || ctx.signal.aborted) return

          setDraft(res.lorebook)
          setRawExtensions(res.rawExtensions)
          setSelectedEntryIdx(0)
          syncEntryInputs(res.lorebook.entries[0])
        })
        .catch((cause) => {
          if (!cancelled && !ctx.signal.aborted) showError(cause instanceof Error ? cause : String(cause))
        })
        .finally(() => {
          if (!cancelled && !ctx.signal.aborted) setLoading(false)
        })

      return () => {
        cancelled = true
      }
    },
    {
      equals: (prev, next) => prev.dir === next.dir && prev.path === next.path && prev.api === next.api,
    },
  )

  const commitCurrentEntryTextFields = () => {
    const current = draft()
    const idx = selectedEntryIdx()
    const entry = current?.entries[idx]

    if (!current || !entry) return

    const normalized = normalizeLorebookEntryForSave(entry, {
      keysCsv: keysInput(),
      secondaryKeysCsv: secondaryKeysInput(),
      insertionOrderRaw: insertionOrderInput(),
      depthRaw: depthInput(),
      probabilityRaw: probabilityInput(),
    })

    setDraft({
      ...current,
      entries: current.entries.map((item, itemIdx) => (itemIdx === idx ? normalized : item)),
    })
  }

  const selectEntry = (index: number) => {
    commitCurrentEntryTextFields()
    setSelectedEntryIdx(index)
    syncEntryInputs(draft()?.entries[index])
  }

  const updateDraft = (updater: (current: LorebookDocumentDto) => LorebookDocumentDto) => {
    setDraft((prev) => (prev ? updater(prev) : prev))
  }

  const updateEntry = (index: number, updater: (entry: LorebookEntryDto) => LorebookEntryDto) => {
    updateDraft((current) => ({
      ...current,
      entries: current.entries.map((item, idx) => (idx === index ? updater(item) : item)),
    }))
  }

  const startNewWorldbook = () => {
    const firstEntry = createEmptyLorebookEntry(0)

    const fresh: LorebookDocumentDto = {
      ...createEmptyLorebookDraft(newBookName().trim() || "New Worldbook"),
      entries: [firstEntry],
    }

    setSelectedPath(undefined)
    setDraft(fresh)
    setRawExtensions({})
    setSelectedEntryIdx(0)
    syncEntryInputs(firstEntry)
    setCreatingNew(false)
    setNewBookName("")
  }

  const deleteWorldbook = async (path: string, name: string) => {
    const api = runtime.client()

    if (!api) return
    setSaving(true)

    await api
      .deleteLorebookAsset({ dir: runtime.activeDirectory(), path })
      .then(async () => {
        setConfirmDeletePath(undefined)

        if (selectedPath() === path) {
          setSelectedPath(undefined)
          setDraft(undefined)
          syncEntryInputs(undefined)
        }

        await Promise.all([runtime.refreshAssets(), runtime.refreshOutline(), runtime.refreshSwitches()])
        ctx.toast.show({ variant: "success", title: runtime.t("studio.worldbook.deleted", { name }) })

        const remaining = runtime.data.assets?.lorebooks[0]?.relativePath

        if (!selectedPath() && remaining) setSelectedPath(remaining)
      })
      .catch((cause) => showError(cause instanceof Error ? cause : String(cause)))
      .finally(() => setSaving(false))
  }

  const addEntry = () => {
    commitCurrentEntryTextFields()
    const current = draft()

    if (!current) return

    const fresh = createEmptyLorebookEntry(nextLorebookEntryId(current.entries))
    const nextIdx = current.entries.length

    setDraft({
      ...current,
      entries: [...current.entries, fresh],
    })
    setSelectedEntryIdx(nextIdx)
    syncEntryInputs(fresh)
  }

  const duplicateEntry = (index: number) => {
    commitCurrentEntryTextFields()
    const current = draft()
    const source = current?.entries[index]

    if (!current || !source) return

    const copy = duplicateLorebookEntry(source, nextLorebookEntryId(current.entries))
    const nextEntries = [...current.entries.slice(0, index + 1), copy, ...current.entries.slice(index + 1)]

    setDraft({ ...current, entries: nextEntries })
    setSelectedEntryIdx(index + 1)
    syncEntryInputs(copy)
  }

  const removeEntry = (index: number) => {
    const current = draft()

    if (!current) return

    const nextEntries = current.entries.filter((_, idx) => idx !== index)
    const nextIdx = Math.max(0, Math.min(selectedEntryIdx(), nextEntries.length - 1))

    setDraft({ ...current, entries: nextEntries })
    setSelectedEntryIdx(nextIdx)
    syncEntryInputs(nextEntries[nextIdx])
  }

  const checkEjsSandbox = async () => {
    const api = runtime.client()
    const entry = selectedEntry()

    if (!api || !entry) return
    setEjsChecking(true)

    await api
      .validateAsset({
        dir: runtime.activeDirectory(),
        kind: "ejs",
        template: entry.content,
      })
      .then((res) => {
        if (res.kind === "ejs") setEjsResult(res)
      })
      .catch((cause) => showError(cause instanceof Error ? cause : String(cause)))
      .finally(() => setEjsChecking(false))
  }

  const saveWorldbook = async () => {
    const api = runtime.client()

    if (!api) return

    commitCurrentEntryTextFields()
    const current = draft()

    if (!current) return

    setSaving(true)

    const payload = buildLorebookSavePayload({
      draft: current,
      rawExtensions: rawExtensions(),
    })

    await api
      .saveLorebookAsset({
        dir: runtime.activeDirectory(),
        path: selectedPath(),
        lorebook: payload,
      })
      .then(async (res) => {
        if (ctx.signal.aborted) return

        setSelectedPath(res.relativePath)
        setDraft(res.lorebook)
        setRawExtensions(res.rawExtensions)
        syncEntryInputs(res.lorebook.entries[selectedEntryIdx()] ?? res.lorebook.entries[0])
        await Promise.all([runtime.refreshAssets(), runtime.refreshOutline(), runtime.refreshSwitches()])
        ctx.toast.show({
          variant: "success",
          title: runtime.t("studio.worldbook.saved", {
            name: res.lorebook.name,
            count: res.lorebook.entries.length,
          }),
        })
      })
      .catch((cause) => showError(cause instanceof Error ? cause : String(cause)))
      .finally(() => {
        if (!ctx.signal.aborted) setSaving(false)
      })
  }

  const preservedBookExtensions = createMemo(() =>
    listPreservedExtensionKeys({ ...rawExtensions(), ...(draft()?.extensions ?? {}) }),
  )

  const preservedEntryExtensions = createMemo(() =>
    listPreservedExtensionKeys(selectedEntry()?.extensions),
  )

  return (
    <div data-slot="story-studio-grid">
      {/* Left Worldbooks Sidebar */}
      <div data-slot="story-studio-sidebar">
        <div data-slot="story-row">
          <span class="font-medium text-12-medium">{runtime.t("studio.worldbook.heading")}</span>
          <ui.Button
            size="small"
            variant="contrast"
            icon="plus"
            onClick={() => setCreatingNew((prev) => !prev)}
          >
            {runtime.t("studio.worldbook.new")}
          </ui.Button>
        </div>

        <Show when={creatingNew()}>
          <div data-slot="story-card">
            <ui.TextInput
              label={runtime.t("studio.worldbook.name")}
              placeholder={runtime.t("studio.worldbook.newNamePlaceholder")}
              value={newBookName()}
              onInput={setNewBookName}
              onSubmit={startNewWorldbook}
            />
            <div class="flex items-center gap-1.5">
              <ui.Button size="small" variant="contrast" onClick={startNewWorldbook}>
                {runtime.t("studio.cards.create")}
              </ui.Button>
              <ui.Button size="small" variant="ghost" onClick={() => setCreatingNew(false)}>
                {runtime.t("common.cancel")}
              </ui.Button>
            </div>
          </div>
        </Show>

        <div class="flex flex-col gap-1.5 overflow-y-auto flex-1 min-h-0">
          <Show
            when={lorebooks().length > 0}
            fallback={
              <div class="text-12-regular text-v2-text-text-muted">{runtime.t("studio.worldbook.empty")}</div>
            }
          >
            <For each={lorebooks()}>
              {(book) => {
                const isSelected = () => selectedPath() === book.relativePath
                const isConfirming = () => confirmDeletePath() === book.relativePath

                return (
                  <div class="flex flex-col gap-1">
                    <button
                      type="button"
                      data-slot="story-asset-item"
                      data-active={isSelected() ? "true" : "false"}
                      onClick={() => setSelectedPath(book.relativePath)}
                    >
                      <div data-slot="story-row">
                        <span class="font-medium truncate">{book.name}</span>
                        <span data-slot="story-badge">{book.entryCount ?? 0}</span>
                      </div>
                      <div class="text-12-regular text-v2-text-text-muted truncate">{book.relativePath}</div>
                    </button>

                    <Show when={isSelected()}>
                      <div class="flex items-center gap-1 px-1">
                        <Show
                          when={isConfirming()}
                          fallback={
                            <ui.Button
                              size="small"
                              variant="ghost"
                              icon="trash"
                              onClick={() => setConfirmDeletePath(book.relativePath)}
                            >
                              {runtime.t("common.delete")}
                            </ui.Button>
                          }
                        >
                          <ui.Button
                            size="small"
                            variant="danger"
                            busy={saving()}
                            onClick={() => void deleteWorldbook(book.relativePath, book.name)}
                          >
                            {runtime.t("common.confirm")}
                          </ui.Button>
                          <ui.Button
                            size="small"
                            variant="ghost"
                            onClick={() => setConfirmDeletePath(undefined)}
                          >
                            {runtime.t("common.cancel")}
                          </ui.Button>
                        </Show>
                      </div>
                      <Show when={isConfirming()}>
                        <div class="text-12-regular text-v2-state-fg-danger px-1">
                          {runtime.t("studio.worldbook.confirmDelete", { name: book.name })}
                        </div>
                      </Show>
                    </Show>
                  </div>
                )
              }}
            </For>
          </Show>
        </div>
      </div>

      {/* Right Worldbook Metadata + Entry Master-Detail */}
      <div data-slot="story-studio-main">
        <Show
          when={draft()}
          fallback={
            <div class="flex-1 flex items-center justify-center p-6 text-12-regular text-v2-text-text-muted">
              <Show when={!loading()} fallback={<ui.Loader />}>
                <span>{runtime.t("studio.worldbook.selectHint")}</span>
              </Show>
            </div>
          }
        >
          {(book) => (
            <>
              {/* Worldbook Metadata Header */}
              <div data-slot="story-card">
                <div class="grid grid-cols-1 md:grid-cols-4 gap-2">
                  <div data-slot="story-field" class="md:col-span-2">
                    <span data-slot="story-field-label">{runtime.t("studio.worldbook.name")}</span>
                    <ui.TextInput
                      label={runtime.t("studio.worldbook.name")}
                      value={book().name}
                      onInput={(value) => updateDraft((cur) => ({ ...cur, name: value }))}
                    />
                  </div>
                  <div data-slot="story-field">
                    <span data-slot="story-field-label">{runtime.t("studio.worldbook.scanDepth")}</span>
                    <ui.TextInput
                      label={runtime.t("studio.worldbook.scanDepth")}
                      value={String(book().scan_depth ?? 4)}
                      onInput={(value) =>
                        updateDraft((cur) => ({
                          ...cur,
                          scan_depth: parseClampedInteger(value, cur.scan_depth ?? 4, 0, 999),
                        }))
                      }
                    />
                  </div>
                  <div data-slot="story-field">
                    <span data-slot="story-field-label">{runtime.t("studio.worldbook.tokenBudget")}</span>
                    <ui.TextInput
                      label={runtime.t("studio.worldbook.tokenBudget")}
                      value={String(book().token_budget ?? 2048)}
                      onInput={(value) =>
                        updateDraft((cur) => ({
                          ...cur,
                          token_budget: parseClampedInteger(value, cur.token_budget ?? 2048, 0, 100000),
                        }))
                      }
                    />
                  </div>
                </div>

                <div data-slot="story-field">
                  <span data-slot="story-field-label">{runtime.t("studio.worldbook.description")}</span>
                  <ui.TextInput
                    label={runtime.t("studio.worldbook.description")}
                    value={book().description ?? ""}
                    onInput={(value) => updateDraft((cur) => ({ ...cur, description: value }))}
                  />
                </div>

                <Show when={preservedBookExtensions().length > 0}>
                  <div class="text-12-regular text-v2-text-text-muted">
                    {runtime.t("studio.cards.preservedExtensions", {
                      keys: preservedBookExtensions().join(", "),
                    })}
                  </div>
                </Show>

                <div data-slot="story-row">
                  <ui.Switch
                    label={runtime.t("studio.worldbook.recursiveScanning")}
                    checked={book().recursive_scanning !== false}
                    onChange={(checked) => updateDraft((cur) => ({ ...cur, recursive_scanning: checked }))}
                  />
                  <ui.Button variant="contrast" icon="check" busy={saving()} onClick={() => void saveWorldbook()}>
                    {runtime.t("studio.worldbook.save")}
                  </ui.Button>
                </div>
              </div>

              {/* Search, Filter & Master-Detail Entries */}
              <div data-slot="story-lorebook-split">
                {/* Master Entry List */}
                <div class="flex flex-col gap-2 min-w-0">
                  <ui.TextInput
                    label={runtime.t("studio.worldbook.searchPlaceholder")}
                    type="search"
                    placeholder={runtime.t("studio.worldbook.searchPlaceholder")}
                    value={searchQuery()}
                    onInput={setSearchQuery}
                  />

                  <div class="flex flex-wrap items-center justify-between gap-1.5">
                    <div data-slot="story-mode-group">
                      <For each={FILTER_KINDS}>
                        {(kind) => (
                          <button
                            type="button"
                            data-slot="story-mode-btn"
                            data-active={filterKind() === kind ? "true" : "false"}
                            onClick={() => setFilterKind(kind)}
                          >
                            {runtime.t(filterMessageKey(kind))}
                          </button>
                        )}
                      </For>
                    </div>

                    <ui.Button size="small" variant="neutral" icon="plus" onClick={addEntry}>
                      {runtime.t("studio.worldbook.addEntry")}
                    </ui.Button>
                  </div>

                  <div class="flex flex-col gap-1.5 overflow-y-auto max-h-80">
                    <Show
                      when={filteredEntries().length > 0}
                      fallback={
                        <div class="text-12-regular text-v2-text-text-muted">
                          {runtime.t("studio.worldbook.entriesEmpty")}
                        </div>
                      }
                    >
                      <For each={filteredEntries()}>
                        {(item) => {
                          const isSelected = () => selectedEntryIdx() === item.index

                          const displayTitle = () =>
                            item.entry.comment || item.entry.keys[0] || runtime.t("studio.worldbook.entryUntitled")

                          return (
                            <div
                              data-slot="story-asset-item"
                              data-active={isSelected() ? "true" : "false"}
                              onClick={() => selectEntry(item.index)}
                            >
                              <div data-slot="story-row">
                                <div class="flex items-center gap-1.5 min-w-0 flex-1">
                                  <input
                                    type="checkbox"
                                    checked={item.entry.enabled}
                                    onClick={(event) => event.stopPropagation()}
                                    onChange={(event) => {
                                      const enabled = event.currentTarget.checked

                                      updateEntry(item.index, (cur) => ({ ...cur, enabled }))
                                    }}
                                  />
                                  <span class="font-medium truncate">{displayTitle()}</span>
                                </div>
                                <span
                                  data-slot="story-badge"
                                  data-tone={item.entry.insertion_order < 0 ? "accent" : undefined}
                                >
                                  #{item.entry.insertion_order}
                                </span>
                              </div>

                              <div class="flex flex-wrap items-center justify-between gap-1">
                                <div class="flex flex-wrap gap-1">
                                  <Show when={item.entry.constant}>
                                    <span data-slot="story-badge" data-tone="success">
                                      {runtime.t("studio.worldbook.filter.constant")}
                                    </span>
                                  </Show>
                                  <Show when={!item.entry.enabled}>
                                    <span data-slot="story-badge" data-tone="warning">
                                      {runtime.t("studio.worldbook.filter.disabled")}
                                    </span>
                                  </Show>
                                </div>

                                <div class="flex items-center gap-0.5" onClick={(event) => event.stopPropagation()}>
                                  <ui.IconButton
                                    icon="copy"
                                    size="small"
                                    label={runtime.t("studio.worldbook.duplicateEntry")}
                                    onClick={() => duplicateEntry(item.index)}
                                  />
                                  <ui.IconButton
                                    icon="trash"
                                    size="small"
                                    label={runtime.t("common.delete")}
                                    onClick={() => removeEntry(item.index)}
                                  />
                                </div>
                              </div>
                            </div>
                          )
                        }}
                      </For>
                    </Show>
                  </div>
                </div>

                {/* Selected Entry Detail Form */}
                <div class="flex flex-col gap-2.5 min-w-0">
                  <Show
                    when={selectedEntry()}
                    fallback={
                      <div data-slot="story-card" class="text-12-regular text-v2-text-text-muted">
                        {runtime.t("studio.worldbook.selectEntryHint")}
                      </div>
                    }
                  >
                    {(entry) => (
                      <div data-slot="story-card">
                        <div data-slot="story-field">
                          <span data-slot="story-field-label">{runtime.t("studio.worldbook.entryComment")}</span>
                          <ui.TextInput
                            label={runtime.t("studio.worldbook.entryComment")}
                            value={entry().comment}
                            onInput={(value) => updateEntry(selectedEntryIdx(), (cur) => ({ ...cur, comment: value }))}
                          />
                        </div>

                        <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                          <div data-slot="story-field">
                            <span data-slot="story-field-label">{runtime.t("studio.worldbook.entryKeys")}</span>
                            <ui.TextInput
                              label={runtime.t("studio.worldbook.entryKeys")}
                              value={keysInput()}
                              onInput={(value) => {
                                setKeysInput(value)
                                updateEntry(selectedEntryIdx(), (cur) => ({ ...cur, keys: parseCommaList(value) }))
                              }}
                            />
                          </div>
                          <div data-slot="story-field">
                            <span data-slot="story-field-label">
                              {runtime.t("studio.worldbook.entrySecondaryKeys")}
                            </span>
                            <ui.TextInput
                              label={runtime.t("studio.worldbook.entrySecondaryKeys")}
                              value={secondaryKeysInput()}
                              onInput={(value) => {
                                setSecondaryKeysInput(value)
                                updateEntry(selectedEntryIdx(), (cur) => ({
                                  ...cur,
                                  secondary_keys: parseCommaList(value),
                                }))
                              }}
                            />
                          </div>
                        </div>

                        <div class="grid grid-cols-1 md:grid-cols-3 gap-2">
                          <div data-slot="story-field">
                            <span data-slot="story-field-label">{runtime.t("studio.worldbook.selectiveLogic")}</span>
                            <ui.Select
                              label={runtime.t("studio.worldbook.selectiveLogic")}
                              options={LOREBOOK_SELECTIVE_LOGIC_CODES.map((code) => ({
                                value: String(code),
                                label: runtime.t(selectiveLogicMessageKey(code)),
                              }))}
                              value={String(entry().selectiveLogic ?? 0)}
                              onChange={(value) => {
                                const parsed = parseClampedInteger(value, 0, 0, 3)

                                updateEntry(selectedEntryIdx(), (cur) => ({ ...cur, selectiveLogic: parsed }))
                              }}
                            />
                          </div>

                          <div data-slot="story-field">
                            <span data-slot="story-field-label">{runtime.t("studio.worldbook.position")}</span>
                            <ui.Select<LorebookPositionCode>
                              label={runtime.t("studio.worldbook.position")}
                              options={LOREBOOK_POSITION_CODES.map((code) => ({
                                value: code,
                                label: runtime.t(positionMessageKey(code)),
                              }))}
                              value={normalizeLorebookPositionCode(entry().position)}
                              onChange={(nextPos) =>
                                updateEntry(selectedEntryIdx(), (cur) => ({ ...cur, position: nextPos }))
                              }
                            />
                          </div>

                          <div data-slot="story-field">
                            <span data-slot="story-field-label">{runtime.t("studio.worldbook.role")}</span>
                            <ui.Select
                              label={runtime.t("studio.worldbook.role")}
                              options={LOREBOOK_ROLE_CODES.map((code) => ({
                                value: String(code),
                                label: runtime.t(roleMessageKey(code)),
                              }))}
                              value={String(entry().role ?? 0)}
                              onChange={(value) => {
                                const parsed = parseClampedInteger(value, 0, 0, 2)

                                updateEntry(selectedEntryIdx(), (cur) => ({ ...cur, role: parsed }))
                              }}
                            />
                          </div>
                        </div>

                        <div class="grid grid-cols-2 md:grid-cols-4 gap-2">
                          <div data-slot="story-field">
                            <span data-slot="story-field-label">{runtime.t("studio.worldbook.insertionOrder")}</span>
                            <ui.TextInput
                              label={runtime.t("studio.worldbook.insertionOrder")}
                              placeholder="-100"
                              value={insertionOrderInput()}
                              onInput={(value) => {
                                setInsertionOrderInput(value)
                                updateEntry(selectedEntryIdx(), (cur) => ({
                                  ...cur,
                                  insertion_order: parseSignedInteger(value, cur.insertion_order),
                                }))
                              }}
                            />
                          </div>
                          <div data-slot="story-field">
                            <span data-slot="story-field-label">{runtime.t("studio.worldbook.depth")}</span>
                            <ui.TextInput
                              label={runtime.t("studio.worldbook.depth")}
                              value={depthInput()}
                              onInput={(value) => {
                                setDepthInput(value)
                                updateEntry(selectedEntryIdx(), (cur) => ({
                                  ...cur,
                                  depth: parseClampedInteger(value, cur.depth ?? 4, 0, 999),
                                }))
                              }}
                            />
                          </div>
                          <div data-slot="story-field">
                            <span data-slot="story-field-label">{runtime.t("studio.worldbook.probability")}</span>
                            <ui.TextInput
                              label={runtime.t("studio.worldbook.probability")}
                              value={probabilityInput()}
                              onInput={(value) => {
                                setProbabilityInput(value)
                                updateEntry(selectedEntryIdx(), (cur) => ({
                                  ...cur,
                                  probability: parseClampedInteger(value, cur.probability ?? 100, 0, 100),
                                }))
                              }}
                            />
                          </div>
                          <div data-slot="story-field">
                            <span data-slot="story-field-label">{runtime.t("studio.worldbook.group")}</span>
                            <ui.TextInput
                              label={runtime.t("studio.worldbook.group")}
                              value={entry().group ?? ""}
                              onInput={(value) => updateEntry(selectedEntryIdx(), (cur) => ({ ...cur, group: value }))}
                            />
                          </div>
                        </div>

                        {/* Content Textarea + One-Click QuickJS EJS Sandbox Check */}
                        <div data-slot="story-field">
                          <div data-slot="story-row">
                            <span data-slot="story-field-label">{runtime.t("studio.worldbook.entryContent")}</span>
                            <ui.Button
                              size="small"
                              variant="neutral"
                              icon="flask"
                              busy={ejsChecking()}
                              onClick={() => void checkEjsSandbox()}
                            >
                              {runtime.t("studio.worldbook.ejsCheck")}
                            </ui.Button>
                          </div>
                          <textarea
                            data-slot="story-textarea"
                            rows={5}
                            value={entry().content}
                            onInput={(event) => {
                              const next = event.currentTarget.value

                              updateEntry(selectedEntryIdx(), (cur) => ({ ...cur, content: next }))
                            }}
                          />
                        </div>

                        <Show when={ejsResult()}>
                          {(result) => (
                            <div class="flex flex-col gap-1.5">
                              <div class="flex flex-wrap items-center gap-2">
                                <span
                                  data-slot="story-badge"
                                  data-wide="true"
                                  data-tone={result().ok ? "success" : "danger"}
                                >
                                  {result().ok
                                    ? runtime.t("studio.worldbook.ejsOk", { ms: result().durationMs })
                                    : runtime.t("studio.worldbook.ejsError", {
                                        error: result().error ?? runtime.t("common.requestFailed"),
                                      })}
                                </span>
                              </div>

                              <For each={result().warnings}>
                                {(warning) => (
                                  <div class="text-12-regular text-v2-state-fg-warning">{warning}</div>
                                )}
                              </For>

                              <Show when={result().ok}>
                                <span data-slot="story-field-label">{runtime.t("studio.worldbook.ejsOutput")}</span>
                                <div data-slot="story-sandbox-result">{result().rendered}</div>
                              </Show>
                            </div>
                          )}
                        </Show>

                        {/* Trigger & Recursion Toggles */}
                        <div class="grid grid-cols-2 md:grid-cols-3 gap-2 pt-1">
                          <ui.Switch
                            label={runtime.t("common.enabled")}
                            checked={entry().enabled}
                            onChange={(checked) => updateEntry(selectedEntryIdx(), (cur) => ({ ...cur, enabled: checked }))}
                          />
                          <ui.Switch
                            label={runtime.t("studio.worldbook.constant")}
                            checked={entry().constant}
                            onChange={(checked) =>
                              updateEntry(selectedEntryIdx(), (cur) => ({ ...cur, constant: checked }))
                            }
                          />
                          <ui.Switch
                            label={runtime.t("studio.worldbook.caseSensitive")}
                            checked={Boolean(entry().case_sensitive)}
                            onChange={(checked) =>
                              updateEntry(selectedEntryIdx(), (cur) => ({ ...cur, case_sensitive: checked }))
                            }
                          />
                          <ui.Switch
                            label={runtime.t("studio.worldbook.matchWholeWords")}
                            checked={Boolean(entry().match_whole_words)}
                            onChange={(checked) =>
                              updateEntry(selectedEntryIdx(), (cur) => ({ ...cur, match_whole_words: checked }))
                            }
                          />
                          <ui.Switch
                            label={runtime.t("studio.worldbook.excludeRecursion")}
                            checked={Boolean(entry().exclude_recursion)}
                            onChange={(checked) =>
                              updateEntry(selectedEntryIdx(), (cur) => ({ ...cur, exclude_recursion: checked }))
                            }
                          />
                          <ui.Switch
                            label={runtime.t("studio.worldbook.preventRecursion")}
                            checked={Boolean(entry().prevent_recursion)}
                            onChange={(checked) =>
                              updateEntry(selectedEntryIdx(), (cur) => ({ ...cur, prevent_recursion: checked }))
                            }
                          />
                          <ui.Switch
                            label={runtime.t("studio.worldbook.delayUntilRecursion")}
                            checked={Boolean(entry().delay_until_recursion)}
                            onChange={(checked) =>
                              updateEntry(selectedEntryIdx(), (cur) => ({ ...cur, delay_until_recursion: checked }))
                            }
                          />
                        </div>

                        <Show when={preservedEntryExtensions().length > 0}>
                          <div class="text-12-regular text-v2-text-text-muted pt-1">
                            {runtime.t("studio.cards.preservedExtensions", {
                              keys: preservedEntryExtensions().join(", "),
                            })}
                          </div>
                        </Show>
                      </div>
                    )}
                  </Show>
                </div>
              </div>
            </>
          )}
        </Show>
      </div>
    </div>
  )
}
