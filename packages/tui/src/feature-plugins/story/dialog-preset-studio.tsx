import { createOpenTropeClient, type SwitchesStateResponse } from "@opencode/core/opentrope/contract"
import {
  createSwitchPanelController,
  PresetStudio,
  tr,
  type GreetingOption,
  type OverlayProfile,
  type PresetDefinition,
  type PresetOverlayBundle,
  type StoryLocale,
  type SwitchPanelController,
  type WorldbookSwitchGroup,
} from "@opentrope/tui-story"
import { createMemo, createSignal, onMount, Show, useContext } from "solid-js"
import { useLocale } from "../../config"
import { ClientContext } from "../../context/client"
import { DataContext } from "../../context/data"
import { LocationContext } from "../../context/location"
import { useTheme } from "../../context/theme"
import { DialogHeader, DialogLayout, useDialog } from "../../ui/dialog"
import { useToast } from "../../ui/toast"
import { adaptHostThemeToStoryPalette } from "./state"

function mapBundle(overlay: SwitchesStateResponse["overlay"]): Partial<PresetOverlayBundle> | undefined {
  if (!overlay) return undefined
  return {
    presetId: overlay.presetId,
    presetName: overlay.presetName,
    tavern: overlay.tavern,
    write: overlay.write,
    ...(overlay.plan ? { plan: overlay.plan } : {}),
    ...(overlay.build ? { build: overlay.build } : {}),
  }
}

export function DialogPresetStudio(props: {
  readonly controller?: SwitchPanelController
  readonly dir?: string
  readonly presetId?: string
  readonly locale?: StoryLocale
}) {
  const dialog = useDialog()
  const toast = useToast()
  const hostTheme = useTheme()
  const hostLocale = useLocale()
  const locale = () => props.locale ?? hostLocale()
  const clientCtx = useContext(ClientContext)
  const locationCtx = useContext(LocationContext)
  const dataCtx = useContext(DataContext)

  const dir =
    props.dir ??
    locationCtx?.current?.directory ??
    locationCtx?.ref?.directory ??
    dataCtx?.location.default().directory
  const client = clientCtx?.url
    ? createOpenTropeClient({
        baseUrl: clientCtx.url,
        headers: clientCtx.headers,
        defaultDir: dir,
      })
    : undefined

  const fallbackController = props.controller
    ? undefined
    : createSwitchPanelController({
        preset: { id: "default", name: "Workspace Preset", prompts: [], regexScripts: [] },
        initialMode: "write",
        onOverlayChange(bundle, detail) {
          if (!client || !detail) return
          const mode: OverlayProfile = detail.mode
          const modeOverlay = bundle[mode]
          if (!modeOverlay) return
          void client
            .updateSwitchOverlay({
              dir,
              presetId: bundle.presetId,
              mode,
              promptOverrides: modeOverlay.promptOverrides,
              regexOverrides: modeOverlay.regexOverrides,
              ...(modeOverlay.styleSectionOverrides
                ? { styleSectionOverrides: modeOverlay.styleSectionOverrides }
                : {}),
              replace: true,
            })
            .then(syncFromServer)
            .catch((cause) =>
              toast.show({ variant: "error", message: cause instanceof Error ? cause.message : String(cause) }),
            )
        },
        onWorldbookChange(groups, detail) {
          if (!client) return
          const wbOverrides: Record<string, boolean> = {}
          const target = detail ? groups.filter((g) => g.id === detail.groupId) : groups
          for (const g of target) {
            for (const o of g.options) wbOverrides[String(o.uid)] = o.enabled
          }
          void client
            .updateSwitchOverlay({ dir, worldbookOverrides: wbOverrides, replace: false })
            .then(syncFromServer)
            .catch((cause) =>
              toast.show({ variant: "error", message: cause instanceof Error ? cause.message : String(cause) }),
            )
        },
        onSaveAsGlobalDefault(bundle, mode) {
          if (!client) return
          const modeOverlay = bundle[mode]
          if (!modeOverlay) return
          void client
            .updateSwitchOverlay({
              dir,
              presetId: bundle.presetId,
              mode,
              scope: "global",
              promptOverrides: modeOverlay.promptOverrides,
              regexOverrides: modeOverlay.regexOverrides,
              ...(modeOverlay.styleSectionOverrides
                ? { styleSectionOverrides: modeOverlay.styleSectionOverrides }
                : {}),
              replace: true,
            })
            .then((res) => {
              syncFromServer(res)
              toast.show({ variant: "success", message: `Saved "${bundle.presetName}" (${mode}) as global default` })
            })
            .catch((cause) =>
              toast.show({ variant: "error", message: cause instanceof Error ? cause.message : String(cause) }),
            )
        },
        onResetDefaults(mode) {
          if (!client) return
          void client
            .updateSwitchOverlay({
              dir,
              presetId: activeCtrl().preset().id,
              mode,
              resetToDefaults: true,
            })
            .then((res) => {
              syncFromServer(res)
              toast.show({ variant: "info", message: `Reset "${mode}" overlay to recommended defaults` })
            })
            .catch((cause) =>
              toast.show({ variant: "error", message: cause instanceof Error ? cause.message : String(cause) }),
            )
        },
        onSelectPreset(presetId) {
          if (!client) return
          void client
            .getSwitches({ dir, presetId })
            .then(syncFromServer)
            .catch((cause) =>
              toast.show({ variant: "error", message: cause instanceof Error ? cause.message : String(cause) }),
            )
        },
      })

  const [loadError, setLoadError] = createSignal<string | null>(null)
  const activeCtrl = () => props.controller ?? fallbackController!

  function syncFromServer(res: SwitchesStateResponse) {
    const preset: PresetDefinition = res.preset ?? {
      id: "workspace-default",
      name: "Default Preset",
      prompts: [],
      regexScripts: [],
    }
    const worldbookGroups: readonly WorldbookSwitchGroup[] = res.worldbookGroups
    const greetings: readonly GreetingOption[] = res.greetings
    activeCtrl().syncState({
      preset,
      overlay: mapBundle(res.overlay),
      activeOverlayMode: res.activeOverlayMode,
      worldbookGroups,
      styleSections: res.styleSections ?? [],
      availablePresets: res.availablePresets ?? [],
      hasGlobalDefault: res.hasGlobalDefault ?? false,
      greetings,
      selectedGreetingIndex: res.selectedGreetingIndex,
    })
  }

  onMount(() => {
    dialog.setSize("xlarge")
    if (!props.controller && client) {
      void client
        .getSwitches({ dir, presetId: props.presetId })
        .then(syncFromServer)
        .catch((cause) => setLoadError(cause instanceof Error ? cause.message : String(cause)))
    }
  })

  const storyPalette = createMemo(() => adaptHostThemeToStoryPalette(hostTheme))

  return (
    <DialogLayout
      header={<DialogHeader title={tr(locale(), "Preset Studio", "预设工坊")} />}
      footer={{
        actions: {
          secondary: [{ title: tr(locale(), "close", "关闭"), key: "esc" }],
          primary: [{ title: tr(locale(), "toggle", "切换"), key: "click" }],
        },
      }}
    >
      <Show when={loadError()}>
        <text fg={storyPalette().diffRemoved}>
          {`${tr(locale(), "Failed to load Preset Studio", "加载预设工坊失败")}: ${loadError()}`}
        </text>
      </Show>
      <PresetStudio controller={activeCtrl()} theme={storyPalette()} locale={locale()} onClose={() => dialog.clear()} />
    </DialogLayout>
  )
}
