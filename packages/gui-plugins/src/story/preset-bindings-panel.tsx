import type { ConfigWriteScope, ScopedPresetBindingEntryDto } from "@opencode/client/opentrope"
import { usePlugin } from "@opencode/plugin/gui"
import { createSignal, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useStoryRuntime } from "./runtime"

export function StoryPresetBindingsPanel() {
  const ctx = usePlugin()
  const runtime = useStoryRuntime()
  const ui = ctx.ui

  const [busy, setBusy] = createSignal(false)

  const [form, setForm] = createStore<{
    scope: ConfigWriteScope
    editIndex: number | undefined
    providerId: string
    modelGlob: string
    preset: string
    priority: string
    enabled: boolean
  }>({
    scope: "project",
    editIndex: undefined,
    providerId: "*",
    modelGlob: "*",
    preset: "",
    priority: "100",
    enabled: true,
  })

  const resetForm = () => {
    setForm({
      editIndex: undefined,
      providerId: "*",
      modelGlob: "*",
      preset: "",
      priority: "100",
      enabled: true,
    })
  }

  const saveBinding = async () => {
    const api = runtime.client()

    if (!api || !form.preset.trim()) return

    const parsedPriority = Number.parseInt(form.priority, 10)
    setBusy(true)

    await api
      .upsertConfigPresetBinding({
        dir: runtime.activeDirectory(),
        scope: form.scope,
        index: form.editIndex,
        binding: {
          provider_id: form.providerId.trim() || "*",
          model_glob: form.modelGlob.trim() || "*",
          preset: form.preset.trim(),
          priority: Number.isFinite(parsedPriority) ? parsedPriority : 100,
          enabled: form.enabled,
        },
      })
      .then(async () => {
        resetForm()
        await runtime.syncHostConfig()
        ctx.toast.show({ variant: "success", title: runtime.t("studio.bindings.saved") })
      })
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const toggleBinding = async (entry: ScopedPresetBindingEntryDto, enabled: boolean) => {
    const api = runtime.client()

    if (!api) return

    setBusy(true)

    await api
      .upsertConfigPresetBinding({
        dir: runtime.activeDirectory(),
        scope: entry.scope,
        index: entry.index,
        binding: {
          ...entry.binding,
          enabled,
        },
      })
      .then(async () => {
        await runtime.syncHostConfig()
        ctx.toast.show({ variant: "success", title: runtime.t("studio.bindings.saved") })
      })
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  const editBinding = (entry: ScopedPresetBindingEntryDto) => {
    setForm({
      scope: entry.scope,
      editIndex: entry.index,
      providerId: entry.binding.provider_id,
      modelGlob: entry.binding.model_glob,
      preset: entry.binding.preset,
      priority: String(entry.binding.priority ?? 100),
      enabled: entry.binding.enabled !== false,
    })
  }

  const deleteBinding = async (entry: ScopedPresetBindingEntryDto) => {
    const api = runtime.client()

    if (!api) return

    setBusy(true)

    await api
      .deleteConfigPresetBinding({ dir: runtime.activeDirectory(), scope: entry.scope, index: entry.index })
      .then(async () => {
        if (form.editIndex === entry.index && form.scope === entry.scope) resetForm()
        await runtime.syncHostConfig()
        ctx.toast.show({ variant: "success", title: runtime.t("studio.bindings.deleted") })
      })
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => setBusy(false))
  }

  return (
    <div class="flex flex-col gap-3">
      <div data-slot="story-card">
        <div class="font-medium">{runtime.t("studio.bindings.heading")}</div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
          <div data-slot="story-field">
            <span data-slot="story-field-label">{runtime.t("common.scope")}</span>
            <ui.Select<ConfigWriteScope>
              label={runtime.t("common.scope")}
              options={[
                { value: "project", label: runtime.t("common.scopeProject") },
                { value: "global", label: runtime.t("common.scopeGlobal") },
              ]}
              value={form.scope}
              onChange={(scope) => setForm("scope", scope)}
            />
          </div>
          <div data-slot="story-field">
            <span data-slot="story-field-label">{runtime.t("studio.bindings.priority")}</span>
            <ui.TextInput
              label={runtime.t("studio.bindings.priority")}
              value={form.priority}
              onInput={(value) => setForm("priority", value)}
            />
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-2">
          <div data-slot="story-field">
            <span data-slot="story-field-label">{runtime.t("studio.bindings.provider")}</span>
            <ui.TextInput
              label={runtime.t("studio.bindings.provider")}
              placeholder="*"
              value={form.providerId}
              onInput={(value) => setForm("providerId", value)}
            />
          </div>
          <div data-slot="story-field">
            <span data-slot="story-field-label">{runtime.t("studio.bindings.model")}</span>
            <ui.TextInput
              label={runtime.t("studio.bindings.model")}
              placeholder="*gemini*"
              value={form.modelGlob}
              onInput={(value) => setForm("modelGlob", value)}
            />
          </div>
          <div data-slot="story-field">
            <span data-slot="story-field-label">{runtime.t("studio.bindings.preset")}</span>
            <ui.TextInput
              label={runtime.t("studio.bindings.preset")}
              placeholder="设定/预设/my.preset.json"
              value={form.preset}
              onInput={(value) => setForm("preset", value)}
            />
          </div>
        </div>

        <Show when={(runtime.data.presetBindings?.availablePresets.length ?? 0) > 0}>
          <div class="flex flex-wrap gap-1.5">
            <For each={runtime.data.presetBindings?.availablePresets ?? []}>
              {(entry) => (
                <ui.Button size="small" variant="ghost" onClick={() => setForm("preset", entry.path)}>
                  {entry.name} ({entry.scope})
                </ui.Button>
              )}
            </For>
          </div>
        </Show>

        <div data-slot="story-row">
          <ui.Switch
            label={runtime.t("common.enabled")}
            checked={form.enabled}
            onChange={(enabled) => setForm("enabled", enabled)}
          />
          <div class="flex items-center gap-2">
            <Show when={form.editIndex !== undefined}>
              <ui.Button size="small" variant="ghost" disabled={busy()} onClick={resetForm}>
                {runtime.t("common.cancel")}
              </ui.Button>
            </Show>
            <ui.Button variant="contrast" busy={busy()} disabled={!form.preset.trim()} onClick={() => void saveBinding()}>
              {form.editIndex !== undefined ? runtime.t("common.save") : runtime.t("studio.bindings.add")}
            </ui.Button>
          </div>
        </div>
      </div>

      <div data-slot="story-card">
        <Show
          when={(runtime.data.presetBindings?.bindings.length ?? 0) > 0}
          fallback={<div class="text-12-regular text-v2-text-text-muted">{runtime.t("studio.bindings.none")}</div>}
        >
          <For each={runtime.data.presetBindings?.bindings ?? []}>
            {(entry) => (
              <div data-slot="story-row">
                <div class="min-w-0 flex flex-col">
                  <span data-slot="story-mono" class="truncate">
                    ({entry.binding.provider_id}, {entry.binding.model_glob}) → {entry.binding.preset}
                  </span>
                  <span class="text-12-regular text-v2-text-text-muted">
                    {entry.scope === "global" ? runtime.t("common.scopeGlobal") : runtime.t("common.scopeProject")} · #
                    {entry.binding.priority ?? 100} ·{" "}
                    {entry.binding.enabled === false ? runtime.t("common.disabled") : runtime.t("common.enabled")}
                  </span>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  <ui.Switch
                    label={entry.binding.preset}
                    hideLabel
                    disabled={busy()}
                    checked={entry.binding.enabled !== false}
                    onChange={(enabled) => void toggleBinding(entry, enabled)}
                  />
                  <ui.Button size="small" variant="ghost" disabled={busy()} onClick={() => editBinding(entry)}>
                    {runtime.t("common.edit")}
                  </ui.Button>
                  <ui.IconButton
                    icon="trash"
                    size="small"
                    disabled={busy()}
                    label={runtime.t("common.delete")}
                    onClick={() => void deleteBinding(entry)}
                  />
                </div>
              </div>
            )}
          </For>
        </Show>
      </div>
    </div>
  )
}
