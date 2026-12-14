/** @jsxImportSource @opentui/solid */
import { createOpenTropeClient } from "@opencode/core/opentrope/contract"
import { tr, type PrimaryMode } from "@opentrope/tui-story"
import { useContext } from "solid-js"
import { useLocale } from "../../config"
import { ClientContext } from "../../context/client"
import { DataContext } from "../../context/data"
import { useLocal } from "../../context/local"
import { LocationContext } from "../../context/location"
import { DialogSelect, type DialogSelectOption } from "../../ui/dialog-select"
import { useToast } from "../../ui/toast"

export function DialogModelApplyScope(props: {
  readonly mode: PrimaryMode
  readonly providerID: string
  readonly modelID: string
  readonly onDone: () => void
  readonly onCancel?: () => void
}) {
  const local = useLocal()
  const toast = useToast()
  const locale = useLocale()
  const clientCtx = useContext(ClientContext)
  const dataCtx = useContext(DataContext)
  const locationCtx = useContext(LocationContext)

  const slot = props.mode === "plan" ? "planner" : "main"
  const slotLabel = () =>
    slot === "planner"
      ? tr(locale(), "planner slot (Plan / Design)", "planner 槽位（策划排纲）")
      : tr(locale(), "main slot (Write / Tavern)", "main 槽位（正文 / 剧场主写）")
  const modelKey = `${props.providerID}/${props.modelID}`

  const applySessionOnly = () => {
    local.model.set({ providerID: props.providerID, modelID: props.modelID }, { recent: true, explicit: true })
    props.onDone()
  }

  const saveAsSlot = () => {
    const dir = locationCtx?.current?.directory ?? locationCtx?.ref?.directory ?? dataCtx?.location.default().directory
    const otClient = clientCtx?.url
      ? createOpenTropeClient({
          baseUrl: clientCtx.url,
          headers: clientCtx.headers,
          defaultDir: dir,
        })
      : undefined
    if (!otClient) {
      toast.show({
        variant: "error",
        message: tr(
          locale(),
          "OpenTrope server is unavailable; applied to this session only",
          "OpenTrope 服务端不可用，已改为仅在当前会话生效",
        ),
      })
      applySessionOnly()
      return
    }

    const targets = slot === "planner" ? ["plan"] : ["write", "tavern"]
    for (const agentId of targets) {
      local.model.clearExplicitOverride(agentId)
    }
    local.model.set({ providerID: props.providerID, modelID: props.modelID }, { recent: true, explicit: false })

    void otClient
      .updateConfigSlots({
        dir,
        scope: "global",
        models: { [slot]: modelKey },
      })
      .then(() => {
        if (dataCtx) {
          const ref = locationCtx?.ref ?? dataCtx.location.default()
          dataCtx.location.config.invalidate(ref)
          dataCtx.location.agent.invalidate(ref)
          void dataCtx.location.sync(ref)
        }
        toast.show({
          variant: "success",
          message: tr(
            locale(),
            `Saved ${modelKey} as ${slot} slot`,
            `已将 ${modelKey} 保存为 ${slot} 槽位默认模型`,
          ),
        })
      })
      .catch((cause) => {
        toast.show({
          variant: "error",
          message: cause instanceof Error ? cause.message : String(cause),
        })
      })

    props.onDone()
  }

  const options = (): DialogSelectOption<"session" | "slot">[] => [
    {
      value: "session",
      title: tr(locale(), "This session only", "仅当前会话生效"),
      description: tr(
        locale(),
        "Override the model for this session without modifying slot defaults",
        "仅为当前会话设置临时模型覆盖，不修改全局槽位配置",
      ),
      onSelect: applySessionOnly,
    },
    {
      value: "slot",
      title: tr(locale(), `Save as ${slot} slot`, `保存为 ${slot} 槽位默认`),
      description: tr(
        locale(),
        `Write opentrope.models.${slot} (${slotLabel()}) and follow this slot`,
        `写入 opentrope.models.${slot}（${slotLabel()}）并使当前会话跟随槽位`,
      ),
      onSelect: saveAsSlot,
    },
  ]

  return (
    <DialogSelect<"session" | "slot">
      title={tr(locale(), `Apply ${modelKey}`, `应用模型 ${modelKey}`)}
      description={tr(
        locale(),
        `Active mode: ${props.mode}. Choose whether to override only this session or update the ${slot} slot.`,
        `当前模式：${props.mode}。选择仅覆盖当前会话，或更新 ${slot} 槽位默认模型。`,
      )}
      options={options()}
      onCancel={props.onCancel}
      renderFilter={false}
    />
  )
}
