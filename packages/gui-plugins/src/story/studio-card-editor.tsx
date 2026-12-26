import type {
  CardDocumentDto,
  CardRegexScriptDto,
  ValidateRegexAssetResponse,
} from "@opencode/client/opentrope"
import { createKeyed, usePlugin } from "@opencode/plugin/gui"
import { uuid } from "@opencode/util/uuid"
import { createMemo, createSignal, For, Match, onMount, Show, Switch } from "solid-js"
import {
  buildCardSavePayload,
  CARD_REGEX_PLACEMENTS,
  createEmptyCardDraft,
  createEmptyRegexScript,
  formatCommaList,
  listPreservedExtensionKeys,
  reorderListItem,
  toggleRegexPlacement,
  validateAvatarFileMeta,
  type CardKindOption,
} from "./asset-studio-state"
import { arrayBufferToBase64, triggerBase64Download } from "./binary-transfer"
import type { StoryMessageKey } from "./i18n"
import { useStoryRuntime } from "./runtime"

type CardFormTab = "identity" | "prompts" | "greetings" | "regex"

function placementMessageKey(code: number): StoryMessageKey {
  if (code === 1) return "studio.cards.placement.user"

  if (code === 2) return "studio.cards.placement.ai"

  if (code === 3) return "studio.cards.placement.slash"

  return "studio.cards.placement.worldinfo"
}

export interface StudioCardEditorProps {
  readonly initialAssetPath?: string
  readonly onOpenLorebooks?: () => void
}

export function StudioCardEditor(props: StudioCardEditorProps) {
  const ctx = usePlugin()
  const runtime = useStoryRuntime()
  const ui = ctx.ui

  const [selectedPath, setSelectedPath] = createSignal<string | undefined>(props.initialAssetPath)
  const [formTab, setFormTab] = createSignal<CardFormTab>("identity")
  const [loading, setLoading] = createSignal(false)
  const [saving, setSaving] = createSignal(false)
  const [exporting, setExporting] = createSignal(false)

  const [creatingNew, setCreatingNew] = createSignal(false)
  const [newCardKind, setNewCardKind] = createSignal<CardKindOption>("single_character")
  const [newCardName, setNewCardName] = createSignal("")
  const [confirmDeletePath, setConfirmDeletePath] = createSignal<string | undefined>()

  const [draft, setDraft] = createSignal<CardDocumentDto | undefined>()
  const [rawExtensions, setRawExtensions] = createSignal<CardDocumentDto["extensions"]>({})
  const [tagsCsv, setTagsCsv] = createSignal("")
  const [avatarPreviewUrl, setAvatarPreviewUrl] = createSignal<string | undefined>()
  const [pendingAvatarBase64, setPendingAvatarBase64] = createSignal<string | undefined>()
  const [clearAvatar, setClearAvatar] = createSignal(false)

  const [selectedRegexIdx, setSelectedRegexIdx] = createSignal<number>(0)
  const [regexSampleText, setRegexSampleText] = createSignal("")
  const [regexTesting, setRegexTesting] = createSignal(false)
  const [regexTestResult, setRegexTestResult] = createSignal<ValidateRegexAssetResponse | undefined>()

  const [bundleLorebooks, setBundleLorebooks] = createSignal(true)
  const [selectedLorebookPaths, setSelectedLorebookPaths] = createSignal<readonly string[]>([])

  const cards = createMemo(() => runtime.data.assets?.cards ?? [])
  const workspaceLorebooks = createMemo(() => runtime.data.assets?.lorebooks ?? [])

  const preservedExtensionKeys = createMemo(() =>
    listPreservedExtensionKeys({ ...rawExtensions(), ...(draft()?.extensions ?? {}) }),
  )

  onMount(() => {
    void runtime.refreshAssets().then(() => {
      if (!selectedPath() && !draft()) {
        const first = runtime.data.assets?.cards[0]?.relativePath

        if (first) setSelectedPath(first)
      }
    })
  })

  // Sync default selected lorebook paths whenever workspace lorebooks list updates.
  createKeyed(
    () => workspaceLorebooks().map((item) => item.relativePath).join("\u0000"),
    () => {
      const paths = workspaceLorebooks().map((item) => item.relativePath)

      setSelectedLorebookPaths(paths)
    },
  )

  const showError = (cause: Error | string) => {
    const message = cause instanceof Error ? cause.message : cause

    ctx.toast.show({ variant: "error", title: runtime.t("common.requestFailed"), description: message })
  }

  // Load selected card from backend whenever selectedPath changes.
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
      setRegexTestResult(undefined)
      setPendingAvatarBase64(undefined)
      setClearAvatar(false)
      setConfirmDeletePath(undefined)

      void target.api
        .getCardAsset({ dir: target.dir, path: target.path })
        .then((res) => {
          if (cancelled || ctx.signal.aborted) return

          setDraft(res.card)
          setRawExtensions(res.rawExtensions)
          setTagsCsv(formatCommaList(res.card.tags))
          setAvatarPreviewUrl(res.avatarDataUrl)
          setSelectedRegexIdx(0)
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

  const updateDraft = (updater: (current: CardDocumentDto) => CardDocumentDto) => {
    setDraft((prev) => (prev ? updater(prev) : prev))
  }

  const startNewCard = () => {
    const fresh = createEmptyCardDraft(newCardKind(), newCardName().trim())

    setSelectedPath(undefined)
    setDraft(fresh)
    setRawExtensions(fresh.extensions)
    setTagsCsv(formatCommaList(fresh.tags))
    setAvatarPreviewUrl(undefined)
    setPendingAvatarBase64(undefined)
    setClearAvatar(false)
    setRegexTestResult(undefined)
    setCreatingNew(false)
    setNewCardName("")
    setFormTab("identity")
  }

  const duplicateCurrentCard = () => {
    const current = draft()

    if (!current) return

    const copyName = current.name ? `${current.name} (Copy)` : "Character (Copy)"

    setSelectedPath(undefined)
    setDraft({
      ...current,
      name: copyName,
      alternate_greetings: [...current.alternate_greetings],
      tags: [...current.tags],
      regexScripts: current.regexScripts.map((script) => ({
        ...script,
        id: uuid(),
        placement: [...script.placement],
      })),
      extensions: { ...current.extensions },
    })
    setPendingAvatarBase64(undefined)
    setClearAvatar(false)
  }

  const deleteCard = async (path: string, name: string) => {
    const api = runtime.client()

    if (!api) return
    setSaving(true)

    await api
      .deleteCardAsset({ dir: runtime.activeDirectory(), path, deleteAvatar: true })
      .then(async () => {
        setConfirmDeletePath(undefined)

        if (selectedPath() === path) {
          setSelectedPath(undefined)
          setDraft(undefined)
          setAvatarPreviewUrl(undefined)
        }

        await Promise.all([runtime.refreshAssets(), runtime.refreshOutline(), runtime.refreshSwitches()])
        ctx.toast.show({ variant: "success", title: runtime.t("studio.cards.deleted", { name }) })

        const remaining = runtime.data.assets?.cards[0]?.relativePath

        if (!selectedPath() && remaining) setSelectedPath(remaining)
      })
      .catch((cause) => showError(cause instanceof Error ? cause : String(cause)))
      .finally(() => setSaving(false))
  }

  const handleAvatarSelected = async (fileList: FileList | null) => {
    const file = fileList?.[0]

    if (!file) return

    const validation = validateAvatarFileMeta({ name: file.name, size: file.size, type: file.type })

    if (!validation.ok) {
      const msgKey =
        validation.reason === "too_large" ? "studio.cards.avatarTooLarge" : "studio.cards.avatarInvalidPng"

      ctx.toast.show({ variant: "error", title: runtime.t(msgKey) })

      return
    }

    const buffer = await file.arrayBuffer()
    const base64 = arrayBufferToBase64(buffer)

    setPendingAvatarBase64(base64)
    setClearAvatar(false)
    setAvatarPreviewUrl(`data:image/png;base64,${base64}`)
  }

  const removeAvatar = () => {
    setPendingAvatarBase64(undefined)
    setClearAvatar(true)
    setAvatarPreviewUrl(undefined)
  }

  const saveCard = async () => {
    const api = runtime.client()
    const current = draft()

    if (!api || !current) return

    if (!current.name.trim()) {
      ctx.toast.show({ variant: "error", title: runtime.t("studio.cards.nameRequired") })

      return
    }

    setSaving(true)

    const payload = buildCardSavePayload({
      draft: current,
      rawExtensions: rawExtensions(),
      tagsCsv: tagsCsv(),
    })

    await api
      .saveCardAsset({
        dir: runtime.activeDirectory(),
        path: selectedPath(),
        card: payload,
        avatarBase64: pendingAvatarBase64(),
        clearAvatar: clearAvatar() ? true : undefined,
      })
      .then(async (res) => {
        if (ctx.signal.aborted) return

        setSelectedPath(res.relativePath)
        setDraft(res.card)
        setRawExtensions(res.rawExtensions)
        setTagsCsv(formatCommaList(res.card.tags))
        setAvatarPreviewUrl(res.avatarDataUrl)
        setPendingAvatarBase64(undefined)
        setClearAvatar(false)
        await Promise.all([runtime.refreshAssets(), runtime.refreshOutline(), runtime.refreshSwitches()])
        ctx.toast.show({
          variant: "success",
          title: runtime.t("studio.cards.saved", { name: res.card.name, path: res.relativePath }),
        })
      })
      .catch((cause) => showError(cause instanceof Error ? cause : String(cause)))
      .finally(() => {
        if (!ctx.signal.aborted) setSaving(false)
      })
  }

  const exportCardFile = async (format: "json" | "png") => {
    const api = runtime.client()
    const cardPath = selectedPath()

    if (!api) return

    if (!cardPath) {
      ctx.toast.show({ variant: "error", title: runtime.t("studio.cards.saveBeforeExport") })

      return
    }

    setExporting(true)
    const allLorebookPaths = workspaceLorebooks().map((item) => item.relativePath)
    const chosenLorebookPaths = selectedLorebookPaths()

    const isCustomSubset =
      bundleLorebooks() &&
      allLorebookPaths.length > 1 &&
      chosenLorebookPaths.length !== allLorebookPaths.length

    await api
      .exportCard({
        dir: runtime.activeDirectory(),
        sourceCardPath: cardPath,
        format,
        bundleWorkspaceLorebooks: bundleLorebooks() && !isCustomSubset,
        bundleLorebookPaths: isCustomSubset ? chosenLorebookPaths : undefined,
        includeBase64: true,
      })
      .then((res) => {
        const fileName = res.suggestedFileName ?? `${res.characterName}.${format === "png" ? "png" : "card.json"}`
        const mimeType = format === "png" ? "image/png" : "application/json"

        if (res.contentBase64) {
          triggerBase64Download(fileName, res.contentBase64, mimeType)
        } else if (res.pngBase64) {
          triggerBase64Download(fileName, res.pngBase64, "image/png")
        }

        ctx.toast.show({
          variant: "success",
          title: runtime.t("studio.cards.exported", {
            file: fileName,
            entries: res.includedLorebookEntries,
          }),
        })
      })
      .catch((cause) => showError(cause instanceof Error ? cause : String(cause)))
      .finally(() => {
        if (!ctx.signal.aborted) setExporting(false)
      })
  }

  const updateAlternateGreeting = (index: number, value: string) => {
    updateDraft((current) => ({
      ...current,
      alternate_greetings: current.alternate_greetings.map((item, idx) => (idx === index ? value : item)),
    }))
  }

  const addAlternateGreeting = () => {
    updateDraft((current) => ({
      ...current,
      alternate_greetings: [...current.alternate_greetings, ""],
    }))
  }

  const removeAlternateGreeting = (index: number) => {
    updateDraft((current) => ({
      ...current,
      alternate_greetings: current.alternate_greetings.filter((_, idx) => idx !== index),
    }))
  }

  const moveAlternateGreeting = (index: number, delta: -1 | 1) => {
    updateDraft((current) => ({
      ...current,
      alternate_greetings: reorderListItem(current.alternate_greetings, index, delta),
    }))
  }

  const updateRegexScript = (index: number, updater: (script: CardRegexScriptDto) => CardRegexScriptDto) => {
    updateDraft((current) => ({
      ...current,
      regexScripts: current.regexScripts.map((script, idx) => (idx === index ? updater(script) : script)),
    }))
  }

  const addRegexScript = () => {
    const currentCount = draft()?.regexScripts.length ?? 0

    updateDraft((current) => ({
      ...current,
      regexScripts: [...current.regexScripts, createEmptyRegexScript(uuid(), currentCount)],
    }))
    setSelectedRegexIdx(currentCount)
    setRegexTestResult(undefined)
  }

  const removeRegexScript = (index: number) => {
    updateDraft((current) => ({
      ...current,
      regexScripts: current.regexScripts.filter((_, idx) => idx !== index),
    }))
    setSelectedRegexIdx((prev) => Math.max(0, prev >= index ? prev - 1 : prev))
    setRegexTestResult(undefined)
  }

  const activeRegexScript = createMemo(() => draft()?.regexScripts[selectedRegexIdx()])

  const runRegexSandboxTest = async () => {
    const api = runtime.client()
    const script = activeRegexScript()

    if (!api || !script) return
    setRegexTesting(true)

    await api
      .validateAsset({
        dir: runtime.activeDirectory(),
        kind: "regex",
        findRegex: script.findRegex,
        replaceString: script.replaceString,
        sampleText: regexSampleText(),
        trimStrings: script.trimStrings,
      })
      .then((res) => {
        if (res.kind === "regex") setRegexTestResult(res)
      })
      .catch((cause) => showError(cause instanceof Error ? cause : String(cause)))
      .finally(() => setRegexTesting(false))
  }

  const toggleBundleLorebookPath = (path: string) => {
    setSelectedLorebookPaths((prev) =>
      prev.includes(path) ? prev.filter((item) => item !== path) : [...prev, path],
    )
  }

  return (
    <div data-slot="story-studio-grid">
      {/* Left Asset List Sidebar */}
      <div data-slot="story-studio-sidebar">
        <div data-slot="story-row">
          <span class="font-medium text-12-medium">{runtime.t("studio.cards.heading")}</span>
          <ui.Button
            size="small"
            variant="contrast"
            icon="plus"
            onClick={() => setCreatingNew((prev) => !prev)}
          >
            {runtime.t("studio.cards.new")}
          </ui.Button>
        </div>

        <Show when={creatingNew()}>
          <div data-slot="story-card">
            <ui.Select<CardKindOption>
              label={runtime.t("studio.cards.new")}
              options={[
                { value: "single_character", label: runtime.t("studio.cards.newSingle") },
                { value: "world_ensemble_host", label: runtime.t("studio.cards.newEnsemble") },
              ]}
              value={newCardKind()}
              onChange={setNewCardKind}
            />
            <ui.TextInput
              label={runtime.t("studio.cards.name")}
              placeholder={runtime.t("studio.cards.newNamePlaceholder")}
              value={newCardName()}
              onInput={setNewCardName}
              onSubmit={startNewCard}
            />
            <div class="flex items-center gap-1.5">
              <ui.Button size="small" variant="contrast" onClick={startNewCard}>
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
            when={cards().length > 0}
            fallback={
              <div class="text-12-regular text-v2-text-text-muted">{runtime.t("studio.cards.empty")}</div>
            }
          >
            <For each={cards()}>
              {(card) => {
                const isSelected = () => selectedPath() === card.relativePath
                const isConfirming = () => confirmDeletePath() === card.relativePath

                return (
                  <div class="flex flex-col gap-1">
                    <button
                      type="button"
                      data-slot="story-asset-item"
                      data-active={isSelected() ? "true" : "false"}
                      onClick={() => setSelectedPath(card.relativePath)}
                    >
                      <div data-slot="story-row">
                        <span class="font-medium truncate">{card.name}</span>
                        <Show when={card.hasAvatar}>
                          <ui.Icon name="photo" size="small" />
                        </Show>
                      </div>
                      <div class="text-12-regular text-v2-text-text-muted truncate">{card.relativePath}</div>
                      <div class="flex flex-wrap gap-1">
                        <Show when={(card.tags?.length ?? 0) > 0}>
                          <span data-slot="story-badge">{card.tags?.length} tags</span>
                        </Show>
                        <Show when={(card.regexCount ?? 0) > 0}>
                          <span data-slot="story-badge">{card.regexCount} regex</span>
                        </Show>
                        <Show when={(card.entryCount ?? 0) > 0}>
                          <span data-slot="story-badge">{card.entryCount} lore</span>
                        </Show>
                      </div>
                    </button>

                    <Show when={isSelected()}>
                      <div class="flex items-center gap-1 px-1">
                        <ui.Button size="small" variant="ghost" icon="copy" onClick={duplicateCurrentCard}>
                          {runtime.t("studio.cards.duplicate")}
                        </ui.Button>
                        <Show
                          when={isConfirming()}
                          fallback={
                            <ui.Button
                              size="small"
                              variant="ghost"
                              icon="trash"
                              onClick={() => setConfirmDeletePath(card.relativePath)}
                            >
                              {runtime.t("common.delete")}
                            </ui.Button>
                          }
                        >
                          <ui.Button
                            size="small"
                            variant="danger"
                            busy={saving()}
                            onClick={() => void deleteCard(card.relativePath, card.name)}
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
                          {runtime.t("studio.cards.confirmDelete", { name: card.name })}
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

      {/* Right Structured Card Form */}
      <div data-slot="story-studio-main">
        <Show
          when={draft()}
          fallback={
            <div class="flex-1 flex items-center justify-center p-6 text-12-regular text-v2-text-text-muted">
              <Show when={!loading()} fallback={<ui.Loader />}>
                <span>{runtime.t("studio.cards.selectHint")}</span>
              </Show>
            </div>
          }
        >
          {(card) => (
            <>
              <div data-component="story-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  data-slot="story-tab"
                  data-active={formTab() === "identity" ? "true" : "false"}
                  onClick={() => setFormTab("identity")}
                >
                  {runtime.t("studio.cards.sub.identity")}
                </button>
                <button
                  type="button"
                  role="tab"
                  data-slot="story-tab"
                  data-active={formTab() === "prompts" ? "true" : "false"}
                  onClick={() => setFormTab("prompts")}
                >
                  {runtime.t("studio.cards.sub.prompts")}
                </button>
                <button
                  type="button"
                  role="tab"
                  data-slot="story-tab"
                  data-active={formTab() === "greetings" ? "true" : "false"}
                  onClick={() => setFormTab("greetings")}
                >
                  {runtime.t("studio.cards.sub.greetings", { count: card().alternate_greetings.length + 1 })}
                </button>
                <button
                  type="button"
                  role="tab"
                  data-slot="story-tab"
                  data-active={formTab() === "regex" ? "true" : "false"}
                  onClick={() => setFormTab("regex")}
                >
                  {runtime.t("studio.cards.sub.regex", { count: card().regexScripts.length })}
                </button>
              </div>

              <Switch>
                <Match when={formTab() === "identity"}>
                  <div class="flex flex-col gap-3">
                    <div data-slot="story-card">
                      <div class="flex items-start gap-3">
                        <div data-slot="story-avatar-box">
                          <Show
                            when={avatarPreviewUrl()}
                            fallback={
                              <span class="text-12-regular text-v2-text-text-muted text-center px-2">
                                {runtime.t("studio.cards.avatarEmpty")}
                              </span>
                            }
                          >
                            {(url) => (
                              <img
                                src={url()}
                                alt={card().name || "Avatar"}
                                data-slot="story-avatar-img"
                              />
                            )}
                          </Show>
                        </div>

                        <div class="flex flex-col gap-2 flex-1 min-w-0">
                          <span data-slot="story-field-label">{runtime.t("studio.cards.avatar")}</span>
                          <div class="flex flex-wrap items-center gap-2">
                            <input
                              data-slot="story-file-input"
                              type="file"
                              accept=".png,image/png"
                              onChange={(event) => void handleAvatarSelected(event.currentTarget.files)}
                            />
                            <Show when={avatarPreviewUrl()}>
                              <ui.Button size="small" variant="ghost" onClick={removeAvatar}>
                                {runtime.t("studio.cards.avatarClear")}
                              </ui.Button>
                            </Show>
                          </div>

                          <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                            <div data-slot="story-field">
                              <span data-slot="story-field-label">{runtime.t("studio.cards.name")}</span>
                              <ui.TextInput
                                label={runtime.t("studio.cards.name")}
                                value={card().name}
                                onInput={(value) => updateDraft((cur) => ({ ...cur, name: value }))}
                              />
                            </div>
                            <div data-slot="story-field">
                              <span data-slot="story-field-label">{runtime.t("studio.cards.nickname")}</span>
                              <ui.TextInput
                                label={runtime.t("studio.cards.nickname")}
                                value={card().nickname ?? ""}
                                onInput={(value) => updateDraft((cur) => ({ ...cur, nickname: value }))}
                              />
                            </div>
                          </div>
                        </div>
                      </div>

                      <div class="grid grid-cols-1 md:grid-cols-3 gap-2">
                        <div data-slot="story-field">
                          <span data-slot="story-field-label">{runtime.t("studio.cards.creator")}</span>
                          <ui.TextInput
                            label={runtime.t("studio.cards.creator")}
                            value={card().creator}
                            onInput={(value) => updateDraft((cur) => ({ ...cur, creator: value }))}
                          />
                        </div>
                        <div data-slot="story-field">
                          <span data-slot="story-field-label">{runtime.t("studio.cards.version")}</span>
                          <ui.TextInput
                            label={runtime.t("studio.cards.version")}
                            value={card().character_version}
                            onInput={(value) => updateDraft((cur) => ({ ...cur, character_version: value }))}
                          />
                        </div>
                        <div data-slot="story-field">
                          <span data-slot="story-field-label">{runtime.t("studio.cards.tags")}</span>
                          <ui.TextInput
                            label={runtime.t("studio.cards.tags")}
                            value={tagsCsv()}
                            onInput={setTagsCsv}
                          />
                        </div>
                      </div>

                      <div data-slot="story-field">
                        <span data-slot="story-field-label">{runtime.t("studio.cards.description")}</span>
                        <textarea
                          data-slot="story-textarea"
                          rows={4}
                          value={card().description}
                          onInput={(event) => {
                            const next = event.currentTarget.value

                            updateDraft((cur) => ({ ...cur, description: next }))
                          }}
                        />
                      </div>

                      <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                        <div data-slot="story-field">
                          <span data-slot="story-field-label">{runtime.t("studio.cards.personality")}</span>
                          <textarea
                            data-slot="story-textarea"
                            rows={3}
                            value={card().personality}
                            onInput={(event) => {
                              const next = event.currentTarget.value

                              updateDraft((cur) => ({ ...cur, personality: next }))
                            }}
                          />
                        </div>
                        <div data-slot="story-field">
                          <span data-slot="story-field-label">{runtime.t("studio.cards.scenario")}</span>
                          <textarea
                            data-slot="story-textarea"
                            rows={3}
                            value={card().scenario}
                            onInput={(event) => {
                              const next = event.currentTarget.value

                              updateDraft((cur) => ({ ...cur, scenario: next }))
                            }}
                          />
                        </div>
                      </div>

                      <div data-slot="story-field">
                        <span data-slot="story-field-label">{runtime.t("studio.cards.creatorNotes")}</span>
                        <textarea
                          data-slot="story-textarea"
                          rows={2}
                          value={card().creator_notes}
                          onInput={(event) => {
                            const next = event.currentTarget.value

                            updateDraft((cur) => ({ ...cur, creator_notes: next }))
                          }}
                        />
                      </div>
                    </div>

                    {/* Embedded character_book & Preserved Extensions Notice */}
                    <div data-slot="story-card">
                      <div data-slot="story-row">
                        <span class="font-medium text-12-medium">{runtime.t("studio.cards.embeddedBookHeading")}</span>
                        <Show when={props.onOpenLorebooks}>
                          <ui.Button
                            size="small"
                            variant="neutral"
                            icon="file-document"
                            onClick={() => props.onOpenLorebooks?.()}
                          >
                            {runtime.t("studio.cards.openWorkspaceLorebooks")}
                          </ui.Button>
                        </Show>
                      </div>

                      <div class="text-12-regular text-v2-text-text-muted">
                        <Show
                          when={card().characterBook}
                          fallback={runtime.t("studio.cards.embeddedBookNone")}
                        >
                          {(book) =>
                            runtime.t("studio.cards.embeddedBookCount", {
                              name: book().name,
                              count: book().entries.length,
                            })
                          }
                        </Show>
                      </div>

                      <div class="text-12-regular text-v2-text-text-muted">
                        <Show
                          when={preservedExtensionKeys().length > 0}
                          fallback={runtime.t("studio.cards.preservedExtensionsNone")}
                        >
                          {runtime.t("studio.cards.preservedExtensions", {
                            keys: preservedExtensionKeys().join(", "),
                          })}
                        </Show>
                      </div>
                    </div>
                  </div>
                </Match>

                <Match when={formTab() === "prompts"}>
                  <div data-slot="story-card">
                    <div data-slot="story-field">
                      <span data-slot="story-field-label">{runtime.t("studio.cards.systemPrompt")}</span>
                      <textarea
                        data-slot="story-textarea"
                        rows={4}
                        value={card().system_prompt}
                        onInput={(event) => {
                          const next = event.currentTarget.value

                          updateDraft((cur) => ({ ...cur, system_prompt: next }))
                        }}
                      />
                    </div>
                    <div data-slot="story-field">
                      <span data-slot="story-field-label">{runtime.t("studio.cards.postHistory")}</span>
                      <textarea
                        data-slot="story-textarea"
                        rows={4}
                        value={card().post_history_instructions}
                        onInput={(event) => {
                          const next = event.currentTarget.value

                          updateDraft((cur) => ({ ...cur, post_history_instructions: next }))
                        }}
                      />
                    </div>
                    <div data-slot="story-field">
                      <span data-slot="story-field-label">{runtime.t("studio.cards.mesExample")}</span>
                      <textarea
                        data-slot="story-textarea"
                        rows={6}
                        value={card().mes_example}
                        onInput={(event) => {
                          const next = event.currentTarget.value

                          updateDraft((cur) => ({ ...cur, mes_example: next }))
                        }}
                      />
                    </div>
                  </div>
                </Match>

                <Match when={formTab() === "greetings"}>
                  <div class="flex flex-col gap-3">
                    <div data-slot="story-card">
                      <span data-slot="story-field-label">{runtime.t("studio.cards.firstMes")}</span>
                      <textarea
                        data-slot="story-textarea"
                        rows={5}
                        value={card().first_mes}
                        onInput={(event) => {
                          const next = event.currentTarget.value

                          updateDraft((cur) => ({ ...cur, first_mes: next }))
                        }}
                      />
                    </div>

                    <div data-slot="story-card">
                      <div data-slot="story-row">
                        <span class="font-medium text-12-medium">{runtime.t("studio.cards.altGreetings")}</span>
                        <ui.Button size="small" variant="neutral" icon="plus" onClick={addAlternateGreeting}>
                          {runtime.t("studio.cards.addGreeting")}
                        </ui.Button>
                      </div>

                      <For each={card().alternate_greetings}>
                        {(greetingText, idx) => (
                          <div class="flex flex-col gap-1.5 border-t border-v2-border-border-base pt-2">
                            <div data-slot="story-row">
                              <span class="text-12-medium">
                                {runtime.t("studio.greetings.alternate", { index: idx() + 1 })}
                              </span>
                              <div class="flex items-center gap-1">
                                <ui.IconButton
                                  icon="arrow-up"
                                  size="small"
                                  label={runtime.t("studio.cards.moveUp")}
                                  disabled={idx() === 0}
                                  onClick={() => moveAlternateGreeting(idx(), -1)}
                                />
                                <ui.IconButton
                                  icon="chevron-down"
                                  size="small"
                                  label={runtime.t("studio.cards.moveDown")}
                                  disabled={idx() >= card().alternate_greetings.length - 1}
                                  onClick={() => moveAlternateGreeting(idx(), 1)}
                                />
                                <ui.IconButton
                                  icon="trash"
                                  size="small"
                                  label={runtime.t("common.delete")}
                                  onClick={() => removeAlternateGreeting(idx())}
                                />
                              </div>
                            </div>
                            <textarea
                              data-slot="story-textarea"
                              rows={3}
                              value={greetingText}
                              onInput={(event) => updateAlternateGreeting(idx(), event.currentTarget.value)}
                            />
                          </div>
                        )}
                      </For>
                    </div>
                  </div>
                </Match>

                <Match when={formTab() === "regex"}>
                  <div class="flex flex-col gap-3">
                    <div data-slot="story-card">
                      <div data-slot="story-row">
                        <span class="font-medium text-12-medium">
                          {runtime.t("studio.cards.sub.regex", { count: card().regexScripts.length })}
                        </span>
                        <ui.Button size="small" variant="neutral" icon="plus" onClick={addRegexScript}>
                          {runtime.t("studio.cards.regexAdd")}
                        </ui.Button>
                      </div>

                      <Show
                        when={card().regexScripts.length > 0}
                        fallback={
                          <div class="text-12-regular text-v2-text-text-muted">
                            {runtime.t("studio.cards.regexEmpty")}
                          </div>
                        }
                      >
                        <div class="flex flex-wrap gap-1.5">
                          <For each={card().regexScripts}>
                            {(script, idx) => (
                              <button
                                type="button"
                                data-slot="story-mode-btn"
                                data-active={selectedRegexIdx() === idx() ? "true" : "false"}
                                onClick={() => {
                                  setSelectedRegexIdx(idx())
                                  setRegexTestResult(undefined)
                                }}
                              >
                                {script.disabled ? "○ " : "● "}
                                {script.scriptName || script.id}
                              </button>
                            )}
                          </For>
                        </div>

                        <Show when={activeRegexScript()}>
                          {(script) => (
                            <div class="flex flex-col gap-2.5 pt-2 border-t border-v2-border-border-base">
                              <div data-slot="story-row">
                                <div class="flex-1 min-w-0" data-slot="story-field">
                                  <span data-slot="story-field-label">{runtime.t("studio.cards.regexName")}</span>
                                  <ui.TextInput
                                    label={runtime.t("studio.cards.regexName")}
                                    value={script().scriptName}
                                    onInput={(value) =>
                                      updateRegexScript(selectedRegexIdx(), (cur) => ({ ...cur, scriptName: value }))
                                    }
                                  />
                                </div>
                                <ui.Button
                                  size="small"
                                  variant="danger"
                                  icon="trash"
                                  onClick={() => removeRegexScript(selectedRegexIdx())}
                                >
                                  {runtime.t("common.delete")}
                                </ui.Button>
                              </div>

                              <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                                <div data-slot="story-field">
                                  <span data-slot="story-field-label">{runtime.t("studio.cards.regexFind")}</span>
                                  <ui.TextInput
                                    label={runtime.t("studio.cards.regexFind")}
                                    placeholder="/pattern/g"
                                    value={script().findRegex}
                                    onInput={(value) =>
                                      updateRegexScript(selectedRegexIdx(), (cur) => ({ ...cur, findRegex: value }))
                                    }
                                  />
                                </div>
                                <div data-slot="story-field">
                                  <span data-slot="story-field-label">{runtime.t("studio.cards.regexReplace")}</span>
                                  <ui.TextInput
                                    label={runtime.t("studio.cards.regexReplace")}
                                    value={script().replaceString}
                                    onInput={(value) =>
                                      updateRegexScript(selectedRegexIdx(), (cur) => ({ ...cur, replaceString: value }))
                                    }
                                  />
                                </div>
                              </div>

                              <div data-slot="story-field">
                                <span data-slot="story-field-label">{runtime.t("studio.cards.regexPlacement")}</span>
                                <div class="flex flex-wrap gap-3">
                                  <For each={CARD_REGEX_PLACEMENTS}>
                                    {(item) => {
                                      const checked = () => script().placement.includes(item.code)

                                      return (
                                        <label data-slot="story-check-label">
                                          <input
                                            type="checkbox"
                                            checked={checked()}
                                            onChange={(event) => {
                                              const nextChecked = event.currentTarget.checked

                                              updateRegexScript(selectedRegexIdx(), (cur) => ({
                                                ...cur,
                                                placement: toggleRegexPlacement(cur.placement, item.code, nextChecked),
                                              }))
                                            }}
                                          />
                                          <span>{runtime.t(placementMessageKey(item.code))}</span>
                                        </label>
                                      )
                                    }}
                                  </For>
                                </div>
                              </div>

                              <div class="flex flex-wrap gap-4">
                                <ui.Switch
                                  label={runtime.t("common.disabled")}
                                  checked={Boolean(script().disabled)}
                                  onChange={(checked) =>
                                    updateRegexScript(selectedRegexIdx(), (cur) => ({ ...cur, disabled: checked }))
                                  }
                                />
                                <ui.Switch
                                  label={runtime.t("studio.cards.regexMarkdownOnly")}
                                  checked={Boolean(script().markdownOnly)}
                                  onChange={(checked) =>
                                    updateRegexScript(selectedRegexIdx(), (cur) => ({ ...cur, markdownOnly: checked }))
                                  }
                                />
                                <ui.Switch
                                  label={runtime.t("studio.cards.regexPromptOnly")}
                                  checked={Boolean(script().promptOnly)}
                                  onChange={(checked) =>
                                    updateRegexScript(selectedRegexIdx(), (cur) => ({ ...cur, promptOnly: checked }))
                                  }
                                />
                              </div>

                              {/* Live Regex Sandbox Tester */}
                              <div class="flex flex-col gap-2 pt-2 border-t border-v2-border-border-base">
                                <div data-slot="story-row">
                                  <span class="font-medium text-12-medium">
                                    {runtime.t("studio.cards.regexTesterHeading")}
                                  </span>
                                  <ui.Button
                                    size="small"
                                    variant="neutral"
                                    icon="flask"
                                    busy={regexTesting()}
                                    onClick={() => void runRegexSandboxTest()}
                                  >
                                    {runtime.t("studio.cards.regexRunTest")}
                                  </ui.Button>
                                </div>

                                <div data-slot="story-field">
                                  <span data-slot="story-field-label">{runtime.t("studio.cards.regexSample")}</span>
                                  <textarea
                                    data-slot="story-textarea"
                                    rows={2}
                                    placeholder={runtime.t("studio.cards.regexSamplePlaceholder")}
                                    value={regexSampleText()}
                                    onInput={(event) => setRegexSampleText(event.currentTarget.value)}
                                  />
                                </div>

                                <Show when={regexTestResult()}>
                                  {(result) => (
                                    <div class="flex flex-col gap-1.5">
                                      <div class="flex items-center gap-2">
                                        <span
                                          data-slot="story-badge"
                                          data-tone={
                                            !result().ok ? "danger" : result().matched ? "success" : "warning"
                                          }
                                        >
                                          {!result().ok
                                            ? result().error ?? runtime.t("common.requestFailed")
                                            : result().matched
                                              ? runtime.t("studio.cards.regexMatched")
                                              : runtime.t("studio.cards.regexNoMatch")}
                                        </span>
                                      </div>
                                      <Show when={result().ok}>
                                        <span data-slot="story-field-label">
                                          {runtime.t("studio.cards.regexOutput")}
                                        </span>
                                        <div data-slot="story-sandbox-result">{result().output}</div>
                                      </Show>
                                    </div>
                                  )}
                                </Show>
                              </div>
                            </div>
                          )}
                        </Show>
                      </Show>
                    </div>
                  </div>
                </Match>
              </Switch>

              {/* Lossless Save & One-Click Tavern Export Bar */}
              <div data-slot="story-card">
                <div data-slot="story-row">
                  <ui.Button
                    variant="contrast"
                    icon="check"
                    busy={saving()}
                    onClick={() => void saveCard()}
                  >
                    {runtime.t("studio.cards.save")}
                  </ui.Button>

                  <div class="flex flex-wrap items-center gap-2">
                    <ui.Button
                      size="small"
                      variant="neutral"
                      icon="download"
                      busy={exporting()}
                      disabled={!selectedPath()}
                      onClick={() => void exportCardFile("json")}
                    >
                      {runtime.t("studio.cards.exportJson")}
                    </ui.Button>
                    <ui.Button
                      size="small"
                      variant="neutral"
                      icon="download"
                      busy={exporting()}
                      disabled={!selectedPath()}
                      onClick={() => void exportCardFile("png")}
                    >
                      {runtime.t("studio.cards.exportPng")}
                    </ui.Button>
                  </div>
                </div>

                <label data-slot="story-check-label">
                  <input
                    type="checkbox"
                    checked={bundleLorebooks()}
                    onChange={(event) => setBundleLorebooks(event.currentTarget.checked)}
                  />
                  <span>{runtime.t("studio.cards.exportBundleToggle")}</span>
                </label>

                <Show when={bundleLorebooks() && workspaceLorebooks().length > 1}>
                  <div class="flex flex-col gap-1.5 pl-4">
                    <span class="text-12-regular text-v2-text-text-muted">
                      {runtime.t("studio.cards.exportSelectLorebooks")}
                    </span>
                    <div class="flex flex-wrap gap-3">
                      <For each={workspaceLorebooks()}>
                        {(book) => (
                          <label data-slot="story-check-label">
                            <input
                              type="checkbox"
                              checked={selectedLorebookPaths().includes(book.relativePath)}
                              onChange={() => toggleBundleLorebookPath(book.relativePath)}
                            />
                            <span>
                              {book.name} ({book.entryCount ?? 0})
                            </span>
                          </label>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>
              </div>
            </>
          )}
        </Show>
      </div>
    </div>
  )
}
