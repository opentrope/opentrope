import type {
  ImportCardFileInput,
  ManuscriptEncodingDto,
  OpenTropeBookFormat,
  PackLevelDto,
  UnpackWorkspaceResponse,
} from "@opencode/client/opentrope"
import { usePlugin, type DialogHandle } from "@opencode/plugin/gui"
import { createSignal, For, Match, Show, Switch } from "solid-js"
import { createStore } from "solid-js/store"
import { useStoryRuntime, type StoryWizardTab } from "./runtime"

type ImportSubTab = "card" | "preset" | "chat" | "manuscript"

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  const chunks: string[] = []

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize)
    chunks.push(String.fromCharCode(...slice))
  }

  return btoa(chunks.join(""))
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)

  for (let idx = 0; idx < binary.length; idx += 1) {
    bytes[idx] = binary.charCodeAt(idx)
  }

  return new Blob([bytes], { type: mimeType })
}

function triggerBinaryDownload(filename: string, base64: string) {
  const blob = base64ToBlob(base64, "application/octet-stream")
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")

  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function StoryWizardsDialog(props: {
  readonly dialog: DialogHandle
  readonly initialTab?: StoryWizardTab
}) {
  const ctx = usePlugin()
  const runtime = useStoryRuntime()
  const ui = ctx.ui

  const [tab, setTab] = createSignal<StoryWizardTab>(props.initialTab ?? "init")
  const [importSub, setImportSub] = createSignal<ImportSubTab>("manuscript")
  const [busy, setBusy] = createSignal(false)
  const [statusMessage, setStatusMessage] = createSignal<string | undefined>()

  // 1. New Book Workspace (init)
  const [initForm, setInitForm] = createStore<{
    title: string
    genre: string
    format: OpenTropeBookFormat
    protagonistName: string
    dir: string
    createdDir: string | undefined
  }>({
    title: "",
    genre: "",
    format: "long",
    protagonistName: "",
    dir: runtime.activeDirectory() ?? "",
    createdDir: undefined,
  })

  // 2. Import forms
  const [cardForm, setCardForm] = createStore<{
    files: ImportCardFileInput[]
    fileNames: string[]
    protagonistName: string
    routeIndex: string
    seedChapterOutline: boolean
    dedup: boolean
    applyInitVar: boolean
  }>({
    files: [],
    fileNames: [],
    protagonistName: "",
    routeIndex: "0",
    seedChapterOutline: false,
    dedup: true,
    applyInitVar: true,
  })

  const [presetForm, setPresetForm] = createStore({
    fileName: "",
    presetJson: "",
    providerId: "",
    modelGlob: "",
  })

  const [chatForm, setChatForm] = createStore<{
    fileName: string
    chatContent: string
    sourceFormat: "jsonl" | "txt"
    bookTitle: string
    proseMode: "literary_recast" | "clean_split"
    pov: "first" | "third"
    protagonistName: string
    deterministic: boolean
  }>({
    fileName: "",
    chatContent: "",
    sourceFormat: "jsonl",
    bookTitle: "",
    proseMode: "clean_split",
    pov: "third",
    protagonistName: "",
    deterministic: false,
  })

  const [manuscriptForm, setManuscriptForm] = createStore<{
    filename: string
    base64: string
    title: string
    encoding: ManuscriptEncodingDto
    append: boolean
    fromChapter: string
    deterministic: boolean
    protagonistName: string
    splitRegex: string
  }>({
    filename: "",
    base64: "",
    title: "",
    encoding: "auto",
    append: false,
    fromChapter: "",
    deterministic: false,
    protagonistName: "",
    splitRegex: "",
  })

  // 3. Pack / Unpack (.otpack)
  const [packLevel, setPackLevel] = createSignal<PackLevelDto>("share")

  const [unpackForm, setUnpackForm] = createStore<{
    fileName: string
    archiveBase64: string
    dryResult: UnpackWorkspaceResponse | undefined
    completedResult: UnpackWorkspaceResponse | undefined
  }>({
    fileName: "",
    archiveBase64: "",
    dryResult: undefined,
    completedResult: undefined,
  })

  const showError = (cause: Error | string) => {
    const message = cause instanceof Error ? cause.message : cause

    ctx.toast.show({ variant: "error", title: runtime.t("common.requestFailed"), description: message })
  }

  const pickInitDirectory = async () => {
    const [picked] = (await ctx.desktop?.pick({ directory: true, title: runtime.t("wizards.init.directory") })) ?? []

    if (picked) setInitForm("dir", picked)
  }

  const runInitWorkspace = async () => {
    const api = runtime.client()

    if (!api || !initForm.title.trim()) return
    setBusy(true)
    setStatusMessage(undefined)

    await api
      .init({
        dir: initForm.dir.trim() || runtime.activeDirectory(),
        title: initForm.title.trim(),
        genre: initForm.genre.trim() || undefined,
        mode: initForm.format,
        protagonistName: initForm.protagonistName.trim() || undefined,
      })
      .then(async (res) => {
        setInitForm("createdDir", res.dir)
        const msg = runtime.t("wizards.init.done", { title: res.title, count: res.createdFiles.length })
        setStatusMessage(msg)
        ctx.toast.show({ variant: "success", title: msg })
        await runtime.refreshAll()
      })
      .catch((cause) => showError(cause instanceof Error ? cause : String(cause)))
      .finally(() => setBusy(false))
  }

  const openCreatedDraft = () => {
    const server = runtime.activeServer()
    const targetDir = initForm.createdDir

    if (!server || !targetDir) return
    ctx.layout.draft({ server: server.id, directory: targetDir, prompt: "" })
    props.dialog.close()
  }

  const handleCardFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return

    const entries: ImportCardFileInput[] = []
    const names: string[] = []

    for (const file of Array.from(fileList)) {
      const buffer = await file.arrayBuffer()
      entries.push({ fileName: file.name, contentBase64: arrayBufferToBase64(buffer) })
      names.push(file.name)
    }

    setCardForm({ files: entries, fileNames: names })
  }

  const runImportCard = async () => {
    const api = runtime.client()

    if (!api || cardForm.files.length === 0) return
    const parsedRoute = Number.parseInt(cardForm.routeIndex, 10)
    setBusy(true)
    setStatusMessage(undefined)

    await api
      .importCard({
        dir: runtime.activeDirectory(),
        files: cardForm.files,
        protagonistName: cardForm.protagonistName.trim() || undefined,
        routeIndex: Number.isFinite(parsedRoute) && parsedRoute >= 0 ? parsedRoute : 0,
        seedChapterOutline: cardForm.seedChapterOutline,
        dedup: cardForm.dedup,
        applyInitVar: cardForm.applyInitVar,
      })
      .then(async (res) => {
        const msg = runtime.t("wizards.import.card.done", {
          count: res.cards.length,
          files: res.writtenFiles.length,
        })

        setStatusMessage(msg)
        ctx.toast.show({ variant: "success", title: msg })
        await runtime.refreshAll()
      })
      .catch((cause) => showError(cause instanceof Error ? cause : String(cause)))
      .finally(() => setBusy(false))
  }

  const handlePresetFileSelected = async (fileList: FileList | null) => {
    const file = fileList?.[0]

    if (!file) return
    const text = await file.text()
    setPresetForm({ fileName: file.name, presetJson: text })
  }

  const runImportPreset = async () => {
    const api = runtime.client()

    if (!api || !presetForm.presetJson.trim()) return
    setBusy(true)
    setStatusMessage(undefined)

    await api
      .importPreset({
        dir: runtime.activeDirectory(),
        fileName: presetForm.fileName || undefined,
        presetJson: presetForm.presetJson,
        providerId: presetForm.providerId.trim() || undefined,
        modelGlob: presetForm.modelGlob.trim() || undefined,
      })
      .then(async (res) => {
        const msg = runtime.t("wizards.import.preset.done", {
          name: res.presetName,
          prompts: res.promptCount,
          regex: res.regexScriptCount,
        })

        setStatusMessage(msg)
        ctx.toast.show({ variant: "success", title: msg })
        await runtime.refreshAll()
      })
      .catch((cause) => showError(cause instanceof Error ? cause : String(cause)))
      .finally(() => setBusy(false))
  }

  const handleChatFileSelected = async (fileList: FileList | null) => {
    const file = fileList?.[0]

    if (!file) return
    const text = await file.text()
    const format: "jsonl" | "txt" = file.name.toLowerCase().endsWith(".txt") ? "txt" : "jsonl"

    setChatForm({ fileName: file.name, chatContent: text, sourceFormat: format })
  }

  const runImportChat = async () => {
    const api = runtime.client()

    if (!api || !chatForm.chatContent.trim()) return
    setBusy(true)
    setStatusMessage(undefined)

    await api
      .importChat({
        dir: runtime.activeDirectory(),
        bookTitle: chatForm.bookTitle.trim() || undefined,
        chatContent: chatForm.chatContent,
        sourceFormat: chatForm.sourceFormat,
        proseMode: chatForm.proseMode,
        pov: chatForm.pov,
        protagonistName: chatForm.protagonistName.trim() || undefined,
        deterministic: chatForm.deterministic,
      })
      .then(async (res) => {
        const msg = runtime.t("wizards.import.chat.done", {
          floors: res.restoredFloorCount,
          chapters: res.chapters.length,
        })

        setStatusMessage(msg)
        ctx.toast.show({ variant: "success", title: msg })
        await runtime.refreshAll()
      })
      .catch((cause) => showError(cause instanceof Error ? cause : String(cause)))
      .finally(() => setBusy(false))
  }

  const handleManuscriptFileSelected = async (fileList: FileList | null) => {
    const file = fileList?.[0]

    if (!file) return
    const buffer = await file.arrayBuffer()
    setManuscriptForm({ filename: file.name, base64: arrayBufferToBase64(buffer) })
  }

  const runImportManuscript = async () => {
    const api = runtime.client()

    if (!api || !manuscriptForm.base64) return
    const parsedFrom = Number.parseInt(manuscriptForm.fromChapter, 10)
    setBusy(true)
    setStatusMessage(undefined)

    await api
      .importManuscript({
        dir: runtime.activeDirectory(),
        manuscriptBase64: manuscriptForm.base64,
        manuscriptFilename: manuscriptForm.filename,
        title: manuscriptForm.title.trim() || undefined,
        encoding: manuscriptForm.encoding,
        append: manuscriptForm.append,
        fromChapter: Number.isFinite(parsedFrom) && parsedFrom > 0 ? parsedFrom : undefined,
        deterministic: manuscriptForm.deterministic,
        protagonistName: manuscriptForm.protagonistName.trim() || undefined,
        splitRegex: manuscriptForm.splitRegex.trim() || undefined,
      })
      .then(async (res) => {
        const msg = runtime.t("wizards.import.manuscript.done", {
          chapters: res.chapters.length,
          skipped: res.skippedChapters?.length ?? 0,
          format: res.detectedFormat ?? "auto",
          encoding: res.detectedEncoding ?? manuscriptForm.encoding,
        })

        setStatusMessage(msg)
        ctx.toast.show({ variant: "success", title: msg })
        await runtime.refreshAll()
      })
      .catch((cause) => showError(cause instanceof Error ? cause : String(cause)))
      .finally(() => setBusy(false))
  }

  const runPack = async () => {
    const api = runtime.client()

    if (!api) return
    setBusy(true)
    setStatusMessage(undefined)

    await api
      .packWorkspace({
        dir: runtime.activeDirectory(),
        level: packLevel(),
        includePayload: true,
      })
      .then((res) => {
        if (res.archiveBase64) {
          const safeTitle = (res.manifest.title || "workspace").replace(/[^A-Za-z0-9_\-\u4e00-\u9fff]+/g, "-")
          triggerBinaryDownload(`${safeTitle}-${res.level}.otpack`, res.archiveBase64)
        }

        const msg = runtime.t("wizards.pack.done", {
          count: res.manifest.files.length,
          bytes: res.archiveBytes,
          path: res.outPath,
        })

        setStatusMessage(msg)
        ctx.toast.show({ variant: "success", title: msg })
      })
      .catch((cause) => showError(cause instanceof Error ? cause : String(cause)))
      .finally(() => setBusy(false))
  }

  const handleUnpackFileSelected = async (fileList: FileList | null) => {
    const file = fileList?.[0]

    if (!file) return
    const buffer = await file.arrayBuffer()

    setUnpackForm({
      fileName: file.name,
      archiveBase64: arrayBufferToBase64(buffer),
      dryResult: undefined,
      completedResult: undefined,
    })
  }

  const runUnpack = async (confirmedOverwrite: boolean) => {
    const api = runtime.client()

    if (!api || !unpackForm.archiveBase64) return
    setBusy(true)
    setStatusMessage(undefined)

    await api
      .unpackWorkspace({
        dir: runtime.activeDirectory(),
        archiveBase64: unpackForm.archiveBase64,
        failOnConflict: !confirmedOverwrite,
        yes: confirmedOverwrite,
      })
      .then(async (res) => {
        if (!confirmedOverwrite && res.conflicts.length > 0 && res.aborted) {
          setUnpackForm({ dryResult: res, completedResult: undefined })

          return
        }

        setUnpackForm({ dryResult: undefined, completedResult: res })

        const msg = runtime.t("wizards.unpack.done", {
          extracted: res.extractedFiles.length,
          overwritten: res.overwrittenFiles.length,
        })

        setStatusMessage(msg)
        ctx.toast.show({ variant: "success", title: msg })
        await runtime.refreshAll()
      })
      .catch((cause) => showError(cause instanceof Error ? cause : String(cause)))
      .finally(() => setBusy(false))
  }

  return (
    <ui.Dialog
      title={runtime.t("wizards.title")}
      description={runtime.t("wizards.description")}
      size="x-large"
      footer={
        <ui.Button variant="neutral" onClick={() => props.dialog.close()}>
          {runtime.t("common.close")}
        </ui.Button>
      }
    >
      <div class="flex flex-col gap-4">
        <div data-component="story-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            data-slot="story-tab"
            data-active={tab() === "init" ? "true" : "false"}
            onClick={() => setTab("init")}
          >
            {runtime.t("wizards.tab.init")}
          </button>
          <button
            type="button"
            role="tab"
            data-slot="story-tab"
            data-active={tab() === "import" ? "true" : "false"}
            onClick={() => setTab("import")}
          >
            {runtime.t("wizards.tab.import")}
          </button>
          <button
            type="button"
            role="tab"
            data-slot="story-tab"
            data-active={tab() === "pack" ? "true" : "false"}
            onClick={() => setTab("pack")}
          >
            {runtime.t("wizards.tab.pack")}
          </button>
        </div>

        <Show when={statusMessage()}>
          {(message) => (
            <div data-slot="story-card" class="text-12-regular text-v2-state-fg-success" role="status">
              {message()}
            </div>
          )}
        </Show>

        <Switch>
          <Match when={tab() === "init"}>
            <div data-slot="story-card">
              <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div data-slot="story-field">
                  <span data-slot="story-field-label">{runtime.t("wizards.init.bookTitle")}</span>
                  <ui.TextInput
                    label={runtime.t("wizards.init.bookTitle")}
                    placeholder={runtime.t("wizards.init.bookTitlePlaceholder")}
                    value={initForm.title}
                    onInput={(value) => setInitForm("title", value)}
                  />
                </div>
                <div data-slot="story-field">
                  <span data-slot="story-field-label">{runtime.t("wizards.init.genre")}</span>
                  <ui.TextInput
                    label={runtime.t("wizards.init.genre")}
                    placeholder={runtime.t("wizards.init.genrePlaceholder")}
                    value={initForm.genre}
                    onInput={(value) => setInitForm("genre", value)}
                  />
                </div>
              </div>

              <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div data-slot="story-field">
                  <span data-slot="story-field-label">{runtime.t("wizards.init.format")}</span>
                  <ui.Select<OpenTropeBookFormat>
                    label={runtime.t("wizards.init.format")}
                    options={[
                      { value: "long", label: runtime.t("wizards.init.formatLong") },
                      { value: "short", label: runtime.t("wizards.init.formatShort") },
                    ]}
                    value={initForm.format}
                    onChange={(value) => setInitForm("format", value)}
                  />
                </div>
                <div data-slot="story-field">
                  <span data-slot="story-field-label">{runtime.t("wizards.init.protagonist")}</span>
                  <ui.TextInput
                    label={runtime.t("wizards.init.protagonist")}
                    value={initForm.protagonistName}
                    onInput={(value) => setInitForm("protagonistName", value)}
                  />
                </div>
              </div>

              <div data-slot="story-field">
                <span data-slot="story-field-label">{runtime.t("wizards.init.directory")}</span>
                <div class="flex items-center gap-2">
                  <ui.TextInput
                    label={runtime.t("wizards.init.directory")}
                    value={initForm.dir}
                    onInput={(value) => setInitForm("dir", value)}
                    class="flex-1"
                  />
                  <Show when={ctx.desktop}>
                    <ui.Button size="small" variant="neutral" onClick={() => void pickInitDirectory()}>
                      {runtime.t("wizards.init.browse")}
                    </ui.Button>
                  </Show>
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-2 pt-1">
                <ui.Button
                  variant="contrast"
                  busy={busy()}
                  disabled={!initForm.title.trim()}
                  onClick={() => void runInitWorkspace()}
                >
                  {runtime.t("wizards.init.submit")}
                </ui.Button>
                <Show when={initForm.createdDir}>
                  <ui.Button variant="neutral" onClick={openCreatedDraft}>
                    {runtime.t("wizards.init.openDraft")}
                  </ui.Button>
                </Show>
              </div>
            </div>
          </Match>

          <Match when={tab() === "import"}>
            <div class="flex flex-col gap-3">
              <div data-slot="story-mode-group">
                <button
                  type="button"
                  data-slot="story-mode-btn"
                  data-active={importSub() === "card" ? "true" : "false"}
                  onClick={() => setImportSub("card")}
                >
                  {runtime.t("wizards.import.sub.card")}
                </button>
                <button
                  type="button"
                  data-slot="story-mode-btn"
                  data-active={importSub() === "preset" ? "true" : "false"}
                  onClick={() => setImportSub("preset")}
                >
                  {runtime.t("wizards.import.sub.preset")}
                </button>
                <button
                  type="button"
                  data-slot="story-mode-btn"
                  data-active={importSub() === "chat" ? "true" : "false"}
                  onClick={() => setImportSub("chat")}
                >
                  {runtime.t("wizards.import.sub.chat")}
                </button>
                <button
                  type="button"
                  data-slot="story-mode-btn"
                  data-active={importSub() === "manuscript" ? "true" : "false"}
                  onClick={() => setImportSub("manuscript")}
                >
                  {runtime.t("wizards.import.sub.manuscript")}
                </button>
              </div>

              <Switch>
                <Match when={importSub() === "card"}>
                  <div data-slot="story-card">
                    <div class="text-12-regular text-v2-text-text-muted">{runtime.t("wizards.import.card.hint")}</div>
                    <input
                      data-slot="story-file-input"
                      type="file"
                      accept=".png,.json"
                      multiple
                      onChange={(event) => void handleCardFilesSelected(event.currentTarget.files)}
                    />
                    <div class="text-12-regular text-v2-text-text-muted">
                      {cardForm.fileNames.length > 0 ? cardForm.fileNames.join(", ") : runtime.t("wizards.import.noFile")}
                    </div>

                    <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <div data-slot="story-field">
                        <span data-slot="story-field-label">{runtime.t("wizards.import.card.protagonist")}</span>
                        <ui.TextInput
                          label={runtime.t("wizards.import.card.protagonist")}
                          value={cardForm.protagonistName}
                          onInput={(value) => setCardForm("protagonistName", value)}
                        />
                      </div>
                      <div data-slot="story-field">
                        <span data-slot="story-field-label">{runtime.t("wizards.import.card.routeIndex")}</span>
                        <ui.TextInput
                          label={runtime.t("wizards.import.card.routeIndex")}
                          value={cardForm.routeIndex}
                          onInput={(value) => setCardForm("routeIndex", value)}
                        />
                      </div>
                    </div>

                    <ui.Switch
                      label={runtime.t("wizards.import.card.seedOutline")}
                      checked={cardForm.seedChapterOutline}
                      onChange={(checked) => setCardForm("seedChapterOutline", checked)}
                    />
                    <ui.Switch
                      label={runtime.t("wizards.import.card.dedup")}
                      checked={cardForm.dedup}
                      onChange={(checked) => setCardForm("dedup", checked)}
                    />
                    <ui.Switch
                      label={runtime.t("wizards.import.card.applyInitVar")}
                      checked={cardForm.applyInitVar}
                      onChange={(checked) => setCardForm("applyInitVar", checked)}
                    />

                    <div>
                      <ui.Button
                        variant="contrast"
                        busy={busy()}
                        disabled={cardForm.files.length === 0}
                        onClick={() => void runImportCard()}
                      >
                        {runtime.t("wizards.import.card.submit")}
                      </ui.Button>
                    </div>
                  </div>
                </Match>

                <Match when={importSub() === "preset"}>
                  <div data-slot="story-card">
                    <div class="text-12-regular text-v2-text-text-muted">{runtime.t("wizards.import.preset.hint")}</div>
                    <input
                      data-slot="story-file-input"
                      type="file"
                      accept=".json"
                      onChange={(event) => void handlePresetFileSelected(event.currentTarget.files)}
                    />
                    <div class="text-12-regular text-v2-text-text-muted">
                      {presetForm.fileName || runtime.t("wizards.import.noFile")}
                    </div>

                    <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <div data-slot="story-field">
                        <span data-slot="story-field-label">{runtime.t("wizards.import.preset.provider")}</span>
                        <ui.TextInput
                          label={runtime.t("wizards.import.preset.provider")}
                          placeholder="*"
                          value={presetForm.providerId}
                          onInput={(value) => setPresetForm("providerId", value)}
                        />
                      </div>
                      <div data-slot="story-field">
                        <span data-slot="story-field-label">{runtime.t("wizards.import.preset.model")}</span>
                        <ui.TextInput
                          label={runtime.t("wizards.import.preset.model")}
                          placeholder="*gemini*"
                          value={presetForm.modelGlob}
                          onInput={(value) => setPresetForm("modelGlob", value)}
                        />
                      </div>
                    </div>

                    <div>
                      <ui.Button
                        variant="contrast"
                        busy={busy()}
                        disabled={!presetForm.presetJson.trim()}
                        onClick={() => void runImportPreset()}
                      >
                        {runtime.t("wizards.import.preset.submit")}
                      </ui.Button>
                    </div>
                  </div>
                </Match>

                <Match when={importSub() === "chat"}>
                  <div data-slot="story-card">
                    <div class="text-12-regular text-v2-text-text-muted">{runtime.t("wizards.import.chat.hint")}</div>
                    <input
                      data-slot="story-file-input"
                      type="file"
                      accept=".jsonl,.txt"
                      onChange={(event) => void handleChatFileSelected(event.currentTarget.files)}
                    />
                    <div class="text-12-regular text-v2-text-text-muted">
                      {chatForm.fileName || runtime.t("wizards.import.noFile")}
                    </div>

                    <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <div data-slot="story-field">
                        <span data-slot="story-field-label">{runtime.t("wizards.import.chat.bookTitle")}</span>
                        <ui.TextInput
                          label={runtime.t("wizards.import.chat.bookTitle")}
                          value={chatForm.bookTitle}
                          onInput={(value) => setChatForm("bookTitle", value)}
                        />
                      </div>
                      <div data-slot="story-field">
                        <span data-slot="story-field-label">{runtime.t("wizards.import.card.protagonist")}</span>
                        <ui.TextInput
                          label={runtime.t("wizards.import.card.protagonist")}
                          value={chatForm.protagonistName}
                          onInput={(value) => setChatForm("protagonistName", value)}
                        />
                      </div>
                    </div>

                    <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <div data-slot="story-field">
                        <span data-slot="story-field-label">{runtime.t("wizards.import.chat.proseMode")}</span>
                        <ui.Select<"literary_recast" | "clean_split">
                          label={runtime.t("wizards.import.chat.proseMode")}
                          options={[
                            { value: "clean_split", label: runtime.t("wizards.import.chat.cleanSplit") },
                            { value: "literary_recast", label: runtime.t("wizards.import.chat.recast") },
                          ]}
                          value={chatForm.proseMode}
                          onChange={(value) => setChatForm("proseMode", value)}
                        />
                      </div>
                      <div data-slot="story-field">
                        <span data-slot="story-field-label">{runtime.t("wizards.import.chat.pov")}</span>
                        <ui.Select<"first" | "third">
                          label={runtime.t("wizards.import.chat.pov")}
                          options={[
                            { value: "third", label: runtime.t("wizards.import.chat.povThird") },
                            { value: "first", label: runtime.t("wizards.import.chat.povFirst") },
                          ]}
                          value={chatForm.pov}
                          onChange={(value) => setChatForm("pov", value)}
                        />
                      </div>
                    </div>

                    <ui.Switch
                      label={runtime.t("wizards.import.chat.deterministic")}
                      checked={chatForm.deterministic}
                      onChange={(checked) => setChatForm("deterministic", checked)}
                    />

                    <div>
                      <ui.Button
                        variant="contrast"
                        busy={busy()}
                        disabled={!chatForm.chatContent.trim()}
                        onClick={() => void runImportChat()}
                      >
                        {runtime.t("wizards.import.chat.submit")}
                      </ui.Button>
                    </div>
                  </div>
                </Match>

                <Match when={importSub() === "manuscript"}>
                  <div data-slot="story-card">
                    <div class="text-12-regular text-v2-text-text-muted">
                      {runtime.t("wizards.import.manuscript.hint")}
                    </div>
                    <input
                      data-slot="story-file-input"
                      type="file"
                      accept=".txt,.md,.epub,.docx"
                      onChange={(event) => void handleManuscriptFileSelected(event.currentTarget.files)}
                    />
                    <div class="text-12-regular text-v2-text-text-muted">
                      {manuscriptForm.filename || runtime.t("wizards.import.noFile")}
                    </div>

                    <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <div data-slot="story-field">
                        <span data-slot="story-field-label">{runtime.t("wizards.init.bookTitle")}</span>
                        <ui.TextInput
                          label={runtime.t("wizards.init.bookTitle")}
                          value={manuscriptForm.title}
                          onInput={(value) => setManuscriptForm("title", value)}
                        />
                      </div>
                      <div data-slot="story-field">
                        <span data-slot="story-field-label">{runtime.t("wizards.import.manuscript.encoding")}</span>
                        <ui.Select<ManuscriptEncodingDto>
                          label={runtime.t("wizards.import.manuscript.encoding")}
                          options={[
                            { value: "auto", label: runtime.t("wizards.import.manuscript.encodingAuto") },
                            { value: "utf-8", label: runtime.t("wizards.import.manuscript.encodingUtf8") },
                            { value: "gb18030", label: runtime.t("wizards.import.manuscript.encodingGb") },
                          ]}
                          value={manuscriptForm.encoding}
                          onChange={(value) => setManuscriptForm("encoding", value)}
                        />
                      </div>
                    </div>

                    <div class="grid grid-cols-1 md:grid-cols-3 gap-2">
                      <div data-slot="story-field">
                        <span data-slot="story-field-label">{runtime.t("wizards.import.manuscript.fromChapter")}</span>
                        <ui.TextInput
                          label={runtime.t("wizards.import.manuscript.fromChapter")}
                          placeholder="1"
                          value={manuscriptForm.fromChapter}
                          onInput={(value) => setManuscriptForm("fromChapter", value)}
                        />
                      </div>
                      <div data-slot="story-field">
                        <span data-slot="story-field-label">{runtime.t("wizards.import.manuscript.protagonist")}</span>
                        <ui.TextInput
                          label={runtime.t("wizards.import.manuscript.protagonist")}
                          value={manuscriptForm.protagonistName}
                          onInput={(value) => setManuscriptForm("protagonistName", value)}
                        />
                      </div>
                      <div data-slot="story-field">
                        <span data-slot="story-field-label">{runtime.t("wizards.import.manuscript.splitRegex")}</span>
                        <ui.TextInput
                          label={runtime.t("wizards.import.manuscript.splitRegex")}
                          value={manuscriptForm.splitRegex}
                          onInput={(value) => setManuscriptForm("splitRegex", value)}
                        />
                      </div>
                    </div>

                    <ui.Switch
                      label={runtime.t("wizards.import.manuscript.append")}
                      checked={manuscriptForm.append}
                      onChange={(checked) => setManuscriptForm("append", checked)}
                    />
                    <ui.Switch
                      label={runtime.t("wizards.import.manuscript.deterministic")}
                      checked={manuscriptForm.deterministic}
                      onChange={(checked) => setManuscriptForm("deterministic", checked)}
                    />

                    <div>
                      <ui.Button
                        variant="contrast"
                        busy={busy()}
                        disabled={!manuscriptForm.base64}
                        onClick={() => void runImportManuscript()}
                      >
                        {runtime.t("wizards.import.manuscript.submit")}
                      </ui.Button>
                    </div>
                  </div>
                </Match>
              </Switch>
            </div>
          </Match>

          <Match when={tab() === "pack"}>
            <div class="flex flex-col gap-3">
              <div data-slot="story-card">
                <div class="font-medium">{runtime.t("wizards.pack.heading")}</div>
                <div data-slot="story-field">
                  <span data-slot="story-field-label">{runtime.t("wizards.pack.level")}</span>
                  <ui.Select<PackLevelDto>
                    label={runtime.t("wizards.pack.level")}
                    options={[
                      { value: "share", label: runtime.t("wizards.pack.levelShare") },
                      { value: "manuscript", label: runtime.t("wizards.pack.levelManuscript") },
                      { value: "full", label: runtime.t("wizards.pack.levelFull") },
                    ]}
                    value={packLevel()}
                    onChange={setPackLevel}
                  />
                </div>
                <div>
                  <ui.Button variant="contrast" icon="download" busy={busy()} onClick={() => void runPack()}>
                    {runtime.t("wizards.pack.submit")}
                  </ui.Button>
                </div>
              </div>

              <div data-slot="story-card">
                <div class="font-medium">{runtime.t("wizards.unpack.heading")}</div>
                <input
                  data-slot="story-file-input"
                  type="file"
                  accept=".otpack,.zip"
                  onChange={(event) => void handleUnpackFileSelected(event.currentTarget.files)}
                />
                <div class="text-12-regular text-v2-text-text-muted">
                  {unpackForm.fileName || runtime.t("wizards.import.noFile")}
                </div>

                <div>
                  <ui.Button
                    variant="neutral"
                    icon="cloud-upload"
                    busy={busy()}
                    disabled={!unpackForm.archiveBase64}
                    onClick={() => void runUnpack(false)}
                  >
                    {runtime.t("wizards.unpack.check")}
                  </ui.Button>
                </div>

                <Show when={unpackForm.dryResult && unpackForm.dryResult.conflicts.length > 0}>
                  <div data-slot="story-card">
                    <div class="font-medium text-v2-state-fg-warning">
                      {runtime.t("wizards.unpack.conflictsTitle", {
                        count: unpackForm.dryResult?.conflicts.length ?? 0,
                      })}
                    </div>
                    <div class="text-12-regular text-v2-text-text-muted">{runtime.t("wizards.unpack.conflictsHint")}</div>
                    <div class="flex flex-col gap-1 max-h-[180px] overflow-y-auto" data-scrollable>
                      <For each={unpackForm.dryResult?.conflicts ?? []}>
                        {(conflictPath) => (
                          <div data-slot="story-mono" class="text-v2-text-text-base">
                            • {conflictPath}
                          </div>
                        )}
                      </For>
                    </div>
                    <div class="flex items-center gap-2">
                      <ui.Button variant="danger" busy={busy()} onClick={() => void runUnpack(true)}>
                        {runtime.t("wizards.unpack.confirmOverwrite")}
                      </ui.Button>
                      <ui.Button variant="ghost" onClick={() => setUnpackForm("dryResult", undefined)}>
                        {runtime.t("common.cancel")}
                      </ui.Button>
                    </div>
                  </div>
                </Show>

                <Show when={unpackForm.completedResult}>
                  {(completed) => (
                    <div data-slot="story-card">
                      <div class="text-12-regular text-v2-text-text-base">
                        {completed().hint || runtime.t("wizards.unpack.hubHint")}
                      </div>
                      <div>
                        <ui.Button
                          size="small"
                          variant="contrast"
                          icon="providers"
                          onClick={() => {
                            props.dialog.close()
                            runtime.openHub()
                          }}
                        >
                          {runtime.t("wizards.unpack.openHub")}
                        </ui.Button>
                      </div>
                    </div>
                  )}
                </Show>
              </div>
            </div>
          </Match>
        </Switch>
      </div>
    </ui.Dialog>
  )
}
