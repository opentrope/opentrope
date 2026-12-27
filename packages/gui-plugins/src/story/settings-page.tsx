import type { BuildPresetModeDto, LocaleDto, SettlementModeDto } from "@opencode/client/opentrope"
import { usePlugin } from "@opencode/plugin/gui"
import { onMount, Show } from "solid-js"
import { STORY_LOCALE_OPTIONS } from "./i18n"
import { useStoryRuntime } from "./runtime"

export default function StorySettingsPage() {
  const ctx = usePlugin()
  const runtime = useStoryRuntime()
  const ui = ctx.ui

  onMount(() => {
    void runtime.refreshConfig()
  })

  const updateGlobalSetting = async (patch: {
    readonly build_preset?: BuildPresetModeDto
    readonly settlement?: SettlementModeDto
  }) => {
    const api = runtime.client()

    if (!api) return

    await api
      .updateConfigSettings({
        dir: runtime.activeDirectory(),
        scope: "global",
        ...patch,
      })
      .then(() => runtime.syncHostConfig())
      .catch((cause) => {
        ctx.toast.show({
          variant: "error",
          title: runtime.t("common.requestFailed"),
          description: cause instanceof Error ? cause.message : String(cause),
        })
      })
  }

  return (
    <ui.SettingsLayout title={runtime.t("settings.title")} description={runtime.t("settings.description")}>
      <ui.SettingsSection title={runtime.t("settings.section.shortcuts")}>
        <ui.SettingsRow
          id="opentrope-hub"
          title={runtime.t("settings.openHub.title")}
          description={runtime.t("settings.openHub.description")}
        >
          <ui.Button variant="contrast" icon="providers" onClick={() => runtime.openHub()}>
            {runtime.t("settings.openHub.action")}
          </ui.Button>
        </ui.SettingsRow>
        <ui.SettingsRow
          id="opentrope-studio"
          title={runtime.t("settings.openStudio.title")}
          description={runtime.t("settings.openStudio.description")}
        >
          <ui.Button variant="neutral" icon="sliders" onClick={() => runtime.openStudio()}>
            {runtime.t("settings.openStudio.action")}
          </ui.Button>
        </ui.SettingsRow>
        <ui.SettingsRow
          id="opentrope-wizards"
          title={runtime.t("settings.openWizards.title")}
          description={runtime.t("settings.openWizards.description")}
        >
          <ui.Button variant="neutral" icon="folder-add-left" onClick={() => runtime.openWizards("init")}>
            {runtime.t("settings.openWizards.action")}
          </ui.Button>
        </ui.SettingsRow>
      </ui.SettingsSection>

      <ui.SettingsSection title={runtime.t("settings.section.general")}>
        <ui.SettingsRow
          id="opentrope-locale"
          title={runtime.t("settings.locale.title")}
          description={runtime.t("settings.locale.description")}
        >
          <ui.Select<LocaleDto>
            label={runtime.t("settings.locale.title")}
            options={STORY_LOCALE_OPTIONS}
            value={runtime.locale()}
            onChange={(next) => void runtime.setLocale(next)}
          />
        </ui.SettingsRow>

        <ui.SettingsRow
          id="opentrope-build-preset"
          title={runtime.t("settings.buildPreset.title")}
          description={runtime.t("settings.buildPreset.description")}
        >
          <ui.Select<BuildPresetModeDto>
            label={runtime.t("settings.buildPreset.title")}
            options={[
              { value: "off", label: runtime.t("settings.buildPreset.off") },
              { value: "light", label: runtime.t("settings.buildPreset.light") },
              { value: "full", label: runtime.t("settings.buildPreset.full") },
            ]}
            value={runtime.data.settings?.effective.build_preset ?? "off"}
            onChange={(build_preset) => void updateGlobalSetting({ build_preset })}
          />
        </ui.SettingsRow>

        <ui.SettingsRow
          id="opentrope-settlement"
          title={runtime.t("settings.settlement.title")}
          description={runtime.t("settings.settlement.description")}
        >
          <ui.Select<SettlementModeDto>
            label={runtime.t("settings.settlement.title")}
            options={[
              { value: "auto", label: runtime.t("settings.settlement.auto") },
              { value: "inline-only", label: runtime.t("settings.settlement.inlineOnly") },
              { value: "off", label: runtime.t("settings.settlement.off") },
            ]}
            value={runtime.data.settings?.effective.settlement ?? "auto"}
            onChange={(settlement) => void updateGlobalSetting({ settlement })}
          />
        </ui.SettingsRow>
      </ui.SettingsSection>

      <ui.SettingsSection
        title={runtime.t("settings.section.experimental")}
        footer={
          <p class="text-12-regular text-v2-text-text-muted">{runtime.t("settings.subscriptionLogins.tosNotice")}</p>
        }
      >
        <ui.SettingsRow
          id="opentrope-subscription-logins"
          title={runtime.t("settings.subscriptionLogins.title")}
          description={runtime.t("settings.subscriptionLogins.description")}
        >
          <ui.Switch
            label={runtime.t("settings.subscriptionLogins.title")}
            hideLabel
            checked={runtime.data.settings?.effective.experimental.subscription_logins === true}
            onChange={(checked) => void runtime.setSubscriptionLoginsEnabled(checked)}
          />
        </ui.SettingsRow>
      </ui.SettingsSection>

      <ui.SettingsSection
        title={runtime.t("settings.section.sandbox")}
        footer={
          <p class="text-12-regular text-v2-text-text-muted">{runtime.t("settings.sandbox.securityNotice")}</p>
        }
      >
        <ui.SettingsRow
          id="opentrope-html-sandbox-global"
          title={runtime.t("settings.sandbox.globalTitle")}
          description={runtime.t("settings.sandbox.globalDescription")}
        >
          <ui.Switch
            label={runtime.t("settings.sandbox.globalTitle")}
            hideLabel
            checked={runtime.data.settings?.globalSettings.desktop_html_sandbox === true}
            onChange={(checked) => void runtime.setSandboxEnabled(checked, "global")}
          />
        </ui.SettingsRow>

        <Show when={runtime.activeDirectory()}>
          <ui.SettingsRow
            id="opentrope-html-sandbox-project"
            title={runtime.t("settings.sandbox.projectTitle")}
            description={runtime.t("settings.sandbox.projectDescription")}
          >
            <ui.Switch
              label={runtime.t("settings.sandbox.projectTitle")}
              hideLabel
              checked={
                runtime.data.settings?.projectSettings.desktop_html_sandbox ??
                runtime.data.settings?.effective.desktop_html_sandbox === true
              }
              onChange={(checked) => void runtime.setSandboxEnabled(checked, "project")}
            />
          </ui.SettingsRow>
        </Show>
      </ui.SettingsSection>
    </ui.SettingsLayout>
  )
}
