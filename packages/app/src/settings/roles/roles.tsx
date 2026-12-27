import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Icon } from "@opencode/ui/icon"
import { Slash } from "@opencode/ui/slash"
import { type Component, createMemo, For, type JSX, Show } from "solid-js"

import { useModels } from "@/providers/models/models"
import { DialogSelectModel } from "@/providers/models/select-dialog"
import { hasOpenTropeHubCommand, openTropeLocaleText, triggerOpenTropeHub } from "@/providers/opentrope-hub"
import { useLanguage } from "@/runtime/i18n/language"
import { useServer } from "@/runtime/server/current"
import { useCommand } from "@/shell/commands/command"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import { SettingsServerDataScope } from "@/settings/server-scope"
import { LocationProvider } from "@/workspaces/location"
import {
  createAgentModelSelection,
  createAgentModelsController,
  parseAgentModelRef,
  type BuiltinSubagentID,
  type SubagentEntry,
} from "./agent-models"

import "@/settings/settings.css"

const BUILTIN_SUBAGENT_COPY: Record<
  BuiltinSubagentID,
  {
    readonly title: "settings.roles.subagent.general.title" | "settings.roles.subagent.explore.title"
    readonly description: "settings.roles.subagent.general.description" | "settings.roles.subagent.explore.description"
  }
> = {
  general: {
    title: "settings.roles.subagent.general.title",
    description: "settings.roles.subagent.general.description",
  },
  explore: {
    title: "settings.roles.subagent.explore.title",
    description: "settings.roles.subagent.explore.description",
  },
}

function RoleModelRow(rowProps: {
  directory?: string
  agentID: string
  agentModels: ReturnType<typeof createAgentModelsController>
  title: string
  description: string
  clampDescription?: boolean
  defaultLabel: string
  action: string
  selectLabel: string
  resetLabel: string
}) {
  const dialog = useDialog()
  const language = useLanguage()
  const models = useModels()
  const server = useServer()
  const controller = rowProps.agentModels.createAgent(rowProps.agentID)
  const selection = createAgentModelSelection(models, controller)
  const parsed = createMemo(() => parseAgentModelRef(controller.current()))

  const selected = createMemo(() => {
    const ref = parsed()

    return ref ? models.find({ providerID: ref.providerID, modelID: ref.modelID }) : undefined
  })

  const label = createMemo(() => {
    const raw = controller.current()

    if (!raw) return rowProps.defaultLabel
    const item = selected()

    return item ? item.name : raw
  })

  const openPicker = () => {
    void dialog.show(() => (
      <SettingsServerDataScope server={server.conn} directory={rowProps.directory}>
        <LocationProvider directory={rowProps.directory ?? ""}>
          <DialogSelectModel model={selection} />
        </LocationProvider>
      </SettingsServerDataScope>
    ))
  }

  return (
    <SettingsRow
      title={rowProps.title}
      description={
        rowProps.clampDescription ? <span class="line-clamp-2">{rowProps.description}</span> : rowProps.description
      }
    >
      <div class="settings-roles-control" data-focus-scope>
        <Show when={controller.current()}>
          <Button
            size="normal"
            variant="ghost-muted"
            aria-label={rowProps.resetLabel}
            onClick={() => controller.select("")}
          >
            {language.t("common.reset")}
          </Button>
        </Show>
        <Button data-action={rowProps.action} size="normal" variant="ghost-muted" onClick={openPicker}>
          <span class="sr-only">{`${rowProps.selectLabel}: `}</span>
          <span class="flex min-w-0 items-center whitespace-nowrap leading-4">
            <Show when={selected()}>
              {(item) => (
                <>
                  <bdi class="min-w-0 shrink-[2] truncate text-v2-text-text-faint">{item().provider.name}</bdi>
                  <Slash />
                  <span class="sr-only">{" / "}</span>
                </>
              )}
            </Show>
            <bdi class="min-w-0 truncate">{label()}</bdi>
          </span>
          <Show when={selected() && parsed()?.variant}>
            {(variant) => <span class="text-v2-text-text-faint capitalize">{variant()}</span>}
          </Show>
          <Icon name="chevron-down" />
        </Button>
      </div>
    </SettingsRow>
  )
}

/** Fallback title generation row shown on Settings → Models while the Model roles experiment is off. */
export const TitleModelPreference: Component<{ directory?: string }> = (props) => {
  const language = useLanguage()
  const agentModels = createAgentModelsController()

  return (
    <section class="settings-section settings-models-preferences">
      <SettingsList>
        <RoleModelRow
          directory={props.directory}
          agentID="title"
          agentModels={agentModels}
          title={language.t("settings.models.titleModel.title")}
          description={language.t("settings.models.titleModel.description")}
          defaultLabel={language.t("settings.models.titleModel.automatic")}
          action="settings-title-model"
          selectLabel={language.t("settings.models.titleModel.title")}
          resetLabel={language.t("settings.models.titleModel.resetLabel")}
        />
      </SettingsList>
    </section>
  )
}

export const SettingsRoles: Component<{
  directory?: string
  headerAction?: JSX.Element
}> = (props) => {
  const language = useLanguage()
  const command = useCommand()
  const agentModels = createAgentModelsController()

  const subagentTitle = (entry: SubagentEntry) =>
    entry.builtin ? language.t(BUILTIN_SUBAGENT_COPY[entry.id].title) : entry.id

  const subagentDescription = (entry: SubagentEntry) => {
    if (entry.description) return entry.description

    if (entry.builtin) return language.t(BUILTIN_SUBAGENT_COPY[entry.id].description)

    return language.t("settings.roles.subagent.custom.description")
  }

  return (
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <div class="flex min-w-0 flex-col gap-1">
            <h2 class="settings-tab-title">{language.t("settings.roles.title")}</h2>
            <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.roles.description")}</span>
          </div>
          <div class="settings-tab-header-actions">{props.headerAction}</div>
        </div>
      </div>

      <div class="settings-tab-body settings-tab-body--sectioned settings-roles">
        <div class="flex flex-col gap-2 rounded-lg border border-v2-border-border-base bg-v2-background-bg-layer-01 p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div class="flex min-w-0 flex-col gap-0.5">
            <span class="text-13-medium text-v2-text-text-base">
              {openTropeLocaleText(
                language.locale(),
                "Precedence with OpenTrope Model Slots (main / planner / logistics)",
                "与 OpenTrope 三层模型槽（main / planner / logistics）的优先级说明",
              )}
            </span>
            <span class="text-12-regular text-v2-text-text-muted">
              {openTropeLocaleText(
                language.locale(),
                "Explicit per-role models configured below override OpenTrope's 3-tier slots. Leave roles unset to automatically follow main, planner, and logistics defaults from OpenTrope Hub.",
                "在此设置的单角色显式模型优先级高于 OpenTrope 三层模型槽；留空时将自动跟随渠道与模型中心中的 main / planner / logistics 默认槽位。",
              )}
            </span>
          </div>
          <Show when={hasOpenTropeHubCommand(command)}>
            <Button
              size="normal"
              variant="neutral"
              icon="providers"
              class="shrink-0"
              onClick={() => triggerOpenTropeHub(command)}
            >
              {openTropeLocaleText(language.locale(), "Open OpenTrope Hub (/hub)", "打开渠道与模型中心 (/hub)")}
            </Button>
          </Show>
        </div>

        <Show when={agentModels.subagentIds().length > 0}>
          <section class="settings-section">
            <h3 class="settings-section-title">{language.t("settings.roles.section.subagents")}</h3>
            <SettingsList>
              <For each={agentModels.subagentIds()}>
                {(id) => {
                  const entry = () => agentModels.subagent(id)

                  const name = () => {
                    const current = entry()

                    return current ? subagentTitle(current) : id
                  }

                  return (
                    <RoleModelRow
                      directory={props.directory}
                      agentID={id}
                      agentModels={agentModels}
                      title={name()}
                      description={entry() ? subagentDescription(entry()!) : ""}
                      clampDescription={!entry()?.builtin}
                      defaultLabel={language.t("settings.roles.sameAsSession")}
                      action={`settings-subagent-model-${id}`}
                      selectLabel={language.t("settings.roles.subagent.selectLabel", { agent: name() })}
                      resetLabel={language.t("settings.roles.subagent.resetLabel", { agent: name() })}
                    />
                  )
                }}
              </For>
            </SettingsList>
          </section>
        </Show>

        <section class="settings-section">
          <h3 class="settings-section-title">{language.t("settings.roles.section.background")}</h3>
          <SettingsList>
            <RoleModelRow
              directory={props.directory}
              agentID="title"
              agentModels={agentModels}
              title={language.t("settings.models.titleModel.title")}
              description={language.t("settings.models.titleModel.description")}
              defaultLabel={language.t("settings.models.titleModel.automatic")}
              action="settings-title-model"
              selectLabel={language.t("settings.models.titleModel.title")}
              resetLabel={language.t("settings.models.titleModel.resetLabel")}
            />
          </SettingsList>
        </section>
      </div>
    </>
  )
}
