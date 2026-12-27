import { createOpenTropeClient } from "@opencode/client/opentrope"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { batch, createSignal } from "solid-js"
import {
  openTropeLocaleText,
  type OpenTropeModelSlot,
  type OpenTropeStoryMode,
} from "@/providers/opentrope-hub"
import type { ModelSelection } from "@/providers/models/selection"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { useData } from "@/runtime/server/current"
import { showToast } from "@/shell/notifications/toast"
import { useWorkspaceLocation } from "@/workspaces/location"

export function DialogOpenTropeModelScope(props: {
  readonly mode: OpenTropeStoryMode
  readonly slot: OpenTropeModelSlot
  readonly providerID: string
  readonly modelID: string
  readonly modelName: string
  readonly variant?: string | null
  readonly model: ModelSelection
}) {
  const dialog = useDialog()
  const language = useLanguage()
  const data = useData()
  const serverSDK = useServerSDK()
  const location = useWorkspaceLocation()
  const [saving, setSaving] = createSignal(false)

  const modelKey = `${props.providerID}/${props.modelID}`

  const text = (en: string, zh: string) => openTropeLocaleText(language.locale(), en, zh)

  const slotSummary = () =>
    props.slot === "planner"
      ? text("planner slot (Plan / Outline)", "planner 槽位（策划排纲）")
      : text("main slot (Write / Tavern)", "main 槽位（正文 / 酒馆主写）")

  const applyToSession = () => {
    batch(() => {
      props.model.set({ providerID: props.providerID, modelID: props.modelID }, { recent: true })

      if (props.variant !== undefined) props.model.variant.set(props.variant ?? undefined)
    })
  }

  const applySessionOnly = () => {
    if (dialog.closing) return

    applyToSession()
    dialog.close()
  }

  const saveAsSlot = async () => {
    if (dialog.closing || saving()) return

    setSaving(true)
    applyToSession()

    const directory = location().directory || data.location.default().directory

    const client = createOpenTropeClient({
      baseUrl: serverSDK.url,
      auth: serverSDK.http.password ? { password: serverSDK.http.password } : undefined,
      defaultDir: directory || undefined,
    })

    await client
      .updateConfigSlots({
        dir: directory || undefined,
        scope: "global",
        models: props.slot === "planner" ? { planner: modelKey } : { main: modelKey },
      })
      .then(async () => {
        await serverSDK.api.location.reload().catch(() => undefined)
        const ref = directory ? { directory } : data.location.default()

        data.location.config.invalidate(ref)
        data.location.agent.invalidate(ref)
        await Promise.all([data.location.config.sync(ref), data.location.agent.sync(ref)]).catch(() => undefined)
        showToast({
          variant: "success",
          icon: "circle-check",
          title: text(
            `Saved ${modelKey} as ${props.slot} slot`,
            `已将 ${modelKey} 保存为 ${props.slot} 槽位默认模型`,
          ),
        })
      })
      .catch((cause) => {
        showToast({
          variant: "error",
          title: text(
            "Could not update OpenTrope slot; applied to this session only",
            "更新 OpenTrope 槽位失败，已仅在当前会话生效",
          ),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => {
        setSaving(false)
        dialog.close()
      })
  }

  return (
    <Dialog fit>
      <DialogHeader hideClose>
        <DialogTitleGroup
          title={text(`Apply ${props.modelName}`, `应用模型 ${props.modelName}`)}
          description={text(
            `Active mode: ${props.mode}. Choose whether ${modelKey} applies only to this session or updates the ${slotSummary()}.`,
            `当前模式：${props.mode}。选择让 ${modelKey} 仅对当前会话生效，或更新为 ${slotSummary()} 默认模型。`,
          )}
        />
      </DialogHeader>
      <DialogFooter>
        <Button variant="ghost" disabled={saving()} onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </Button>
        <Button variant="neutral" disabled={saving()} onClick={applySessionOnly}>
          {text("This session only", "仅当前会话生效")}
        </Button>
        <Button variant="contrast" autofocus disabled={saving()} onClick={() => void saveAsSlot()}>
          {text(`Save as ${props.slot} slot`, `保存为 ${props.slot} 槽位默认`)}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
