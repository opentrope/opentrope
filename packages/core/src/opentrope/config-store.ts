export * as OpenTropeConfigStore from "./config-store.js"

import * as fs from "node:fs"
import * as path from "node:path"
import { listSubagentDefinitions } from "@opentrope/story-core"
import { Global } from "@opencode/util/global"
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser"
import type {
  BuildPresetModeDto,
  ConfigPresetBindingsResponse,
  ConfigProvidersResponse,
  ConfigSettingsResponse,
  ConfigSlotsResponse,
  ConfigWriteScope,
  ConfiguredProviderEntryDto,
  ConfiguredProviderModelDto,
  DeleteConfigProviderRequest,
  DeletePresetBindingRequest,
  GatewayProtocolDto,
  GatewayTemplateSummaryDto,
  LocaleDto,
  MigratePlaintextProvidersRequest,
  MigratePlaintextProvidersResponse,
  MigratedProviderKeyItemDto,
  ModelSlotsDto,
  OpenTropeSettingsDto,
  PlaintextKeyProviderNoticeDto,
  PresetBindingConfigDto,
  PresetFileEntryDto,
  ProbeProviderRequest,
  ProbeProviderResponse,
  ResolvedAgentSlotPreviewDto,
  ScopedPresetBindingEntryDto,
  SettlementModeDto,
  UpdateConfigSettingsRequest,
  UpdateConfigSlotsRequest,
  UpsertConfigProviderRequest,
  UpsertPresetBindingRequest,
} from "./contract.js"
import {
  getProviderTemplate,
  inferProtocolFromPackage,
  listProviderTemplates,
  normalizeBaseURL,
  PROTOCOL_PACKAGES,
} from "./gateway.js"
import { openTropeEventHub } from "./service.js"
import { AGENT_SLOT_DEFAULTS, resolveSlotForAgent, slotForAgent, type ModelSelectionRef } from "./slots.js"

const JSONC_FORMAT = {
  insertSpaces: true,
  tabSize: 2,
  eol: "\n",
} as const

const ENV_SUBSTITUTION_RE = /^\{env:[A-Za-z0-9_]+\}$/
const ENV_CAPTURE_RE = /^\{env:([A-Za-z0-9_]+)\}$/

function resolveWorkspaceDir(dir?: string): string {
  return path.resolve(dir && dir.trim().length > 0 ? dir : process.cwd())
}

function resolveGlobalConfigDir(): string {
  return Global.Env.config() ?? Global.Path.config
}

export function resolveConfigFilePath(scope: ConfigWriteScope, dir?: string): string {
  const baseDir = scope === "global" ? resolveGlobalConfigDir() : resolveWorkspaceDir(dir)
  const jsonc = path.join(baseDir, "opentrope.jsonc")
  const json = path.join(baseDir, "opentrope.json")
  if (scope === "global") {
    if (fs.existsSync(jsonc)) return jsonc
    if (fs.existsSync(json)) return json
    return jsonc
  }
  if (fs.existsSync(json)) return json
  if (fs.existsSync(jsonc)) return jsonc
  return json
}

function readJsoncDocument(filePath: string): { readonly rawText: string; readonly data: Record<string, unknown> } {
  if (!fs.existsSync(filePath)) return { rawText: "{\n}\n", data: {} }
  const rawText = fs.readFileSync(filePath, "utf-8")
  if (!rawText.trim()) return { rawText: "{\n}\n", data: {} }
  const errors: ParseError[] = []
  const parsed: unknown = parse(rawText, errors, { allowTrailingComma: true })
  if (errors.length > 0 || !parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Invalid JSONC config file at ${filePath}`)
  }
  return { rawText, data: parsed as Record<string, unknown> }
}

function writeJsoncPaths(
  filePath: string,
  mutations: ReadonlyArray<{ readonly path: ReadonlyArray<string | number>; readonly value: unknown }>,
): void {
  const initial = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf-8") : "{\n}\n"
  let content = initial.trim() ? initial : "{\n}\n"
  for (const mutation of mutations) {
    const edits = modify(content, [...mutation.path], mutation.value, { formattingOptions: JSONC_FORMAT })
    content = applyEdits(content, edits)
  }
  if (!content.endsWith("\n")) content += "\n"
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, content, "utf-8")
  fs.renameSync(tmp, filePath)
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function maskApiKey(value: string | undefined): string | undefined {
  if (!value) return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (ENV_SUBSTITUTION_RE.test(trimmed)) return trimmed
  if (trimmed.length <= 8) return "****"
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`
}

function resolveEnvValue(value: string | undefined): string | undefined {
  if (!value) return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  const match = ENV_CAPTURE_RE.exec(trimmed)
  if (match?.[1]) {
    const resolved = process.env[match[1]]?.trim()
    return resolved || undefined
  }
  return trimmed
}

function redactSecret(text: string, secrets: ReadonlyArray<string | undefined>): string {
  let out = text
  for (const secret of secrets) {
    if (!secret || secret.length < 4) continue
    out = out.split(secret).join("***")
  }
  return out
}

function isPlaintextSecretValue(value: unknown): value is string {
  if (typeof value !== "string") return false
  const trimmed = value.trim()
  if (!trimmed) return false
  return !ENV_SUBSTITUTION_RE.test(trimmed)
}

function validateNoPlaintextSecrets(input: UpsertConfigProviderRequest): void {
  const candidates: Array<{ readonly field: string; readonly value: unknown }> = [
    { field: "apiKey", value: input.apiKey },
  ]
  if (input.headers) {
    for (const [k, v] of Object.entries(input.headers)) {
      if (/^(authorization|x-api-key|api-key)$/i.test(k.trim())) {
        candidates.push({ field: `headers.${k}`, value: v })
      }
    }
  }
  for (const item of candidates) {
    if (isPlaintextSecretValue(item.value)) {
      throw new Error(
        `Cannot write plaintext secret (${item.field}) to opentrope.json; store API keys in the credential store or use {env:VAR_NAME}.`,
      )
    }
  }
}

function normalizeProviderModels(rawModels: unknown): ConfiguredProviderModelDto[] {
  const obj = asRecord(rawModels)
  if (!obj) return []
  return Object.entries(obj).map(([id, rawVal]) => {
    const val = asRecord(rawVal)
    return {
      id,
      ...(typeof val?.name === "string" && val.name.trim() ? { name: val.name.trim() } : {}),
      ...(typeof val?.modelID === "string" && val.modelID.trim() ? { modelID: val.modelID.trim() } : {}),
    }
  })
}

function parseProviderEntry(
  id: string,
  raw: Record<string, unknown>,
  scope: ConfigWriteScope,
): ConfiguredProviderEntryDto {
  const templateId = typeof raw.template === "string" && raw.template.trim() ? raw.template.trim() : undefined
  const template = getProviderTemplate(templateId ?? id)
  const settings = asRecord(raw.settings)
  const rawProtocol = typeof raw.protocol === "string" ? (raw.protocol as GatewayProtocolDto) : undefined
  const rawPkg = typeof raw.package === "string" ? raw.package : undefined
  const protocol: GatewayProtocolDto =
    rawProtocol ?? inferProtocolFromPackage(rawPkg) ?? template?.protocol ?? "openai-compatible"
  const baseURL =
    typeof raw.baseURL === "string" && raw.baseURL.trim()
      ? raw.baseURL.trim()
      : typeof settings?.baseURL === "string" && settings.baseURL.trim()
        ? settings.baseURL.trim()
        : template?.defaultBaseURL
  const rawKey =
    typeof raw.apiKey === "string"
      ? raw.apiKey
      : typeof settings?.apiKey === "string"
        ? settings.apiKey
        : undefined
  const headersObj = asRecord(raw.headers)
  const headers = headersObj
    ? Object.fromEntries(
        Object.entries(headersObj).filter((pair): pair is [string, string] => typeof pair[1] === "string"),
      )
    : undefined
  const mapObj = asRecord(raw.modelMap)
  const modelMap = mapObj
    ? Object.fromEntries(Object.entries(mapObj).filter((pair): pair is [string, string] => typeof pair[1] === "string"))
    : undefined
  const env = Array.isArray(raw.env)
    ? raw.env.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : undefined

  return {
    id,
    scope,
    ...(typeof raw.name === "string" && raw.name.trim() ? { name: raw.name.trim() } : {}),
    ...(templateId ? { template: templateId } : {}),
    protocol,
    ...(baseURL ? { baseURL } : {}),
    hasApiKey: Boolean(rawKey && rawKey.trim().length > 0),
    ...(isPlaintextSecretValue(rawKey) ? { hasPlaintextKey: true } : {}),
    ...(maskApiKey(rawKey) ? { apiKeyHint: maskApiKey(rawKey) } : {}),
    ...(env && env.length > 0 ? { env } : {}),
    ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
    ...(modelMap && Object.keys(modelMap).length > 0 ? { modelMap } : {}),
    models: normalizeProviderModels(raw.models),
  }
}

function listTemplatesDto(): GatewayTemplateSummaryDto[] {
  return listProviderTemplates().map((tpl) => ({
    id: tpl.id,
    name: tpl.name,
    description: tpl.description,
    protocol: tpl.protocol,
    defaultBaseURL: tpl.defaultBaseURL,
    env: [...tpl.env],
    models: tpl.models.map((m) => ({
      id: m.id,
      name: m.name,
      ...(m.modelID ? { modelID: m.modelID } : {}),
    })),
  }))
}

export async function listConfiguredProviders(options?: { readonly dir?: string }): Promise<ConfigProvidersResponse> {
  const dir = resolveWorkspaceDir(options?.dir)
  const globalPath = resolveConfigFilePath("global", dir)
  const projectPath = resolveConfigFilePath("project", dir)
  const globalDoc = readJsoncDocument(globalPath).data
  const projectDoc = readJsoncDocument(projectPath).data

  const providers: ConfiguredProviderEntryDto[] = []
  for (const [scope, doc] of [
    ["global", globalDoc],
    ["project", projectDoc],
  ] as const) {
    const section = asRecord(doc.providers)
    if (!section) continue
    for (const [id, rawVal] of Object.entries(section)) {
      const val = asRecord(rawVal)
      if (!val) continue
      providers.push(parseProviderEntry(id, val, scope))
    }
  }

  const plaintextKeyProviders: PlaintextKeyProviderNoticeDto[] = providers
    .filter((entry) => entry.hasPlaintextKey === true)
    .map((entry) => ({
      id: entry.id,
      scope: entry.scope,
      ...(entry.apiKeyHint ? { apiKeyHint: entry.apiKeyHint } : {}),
    }))

  return {
    dir,
    globalPath,
    projectPath,
    providers,
    templates: listTemplatesDto(),
    ...(plaintextKeyProviders.length > 0 ? { plaintextKeyProviders } : {}),
  }
}

export async function upsertConfiguredProvider(request: UpsertConfigProviderRequest): Promise<ConfigProvidersResponse> {
  const id = request.id.trim()
  if (!id) throw new Error("Invalid provider ID: must be a non-empty string")
  const dir = resolveWorkspaceDir(request.dir)
  const scope: ConfigWriteScope = request.scope ?? "global"
  validateNoPlaintextSecrets(request)

  const filePath = resolveConfigFilePath(scope, dir)
  const normalizedBase = request.baseURL !== undefined && request.baseURL.trim()
    ? normalizeBaseURL(request.baseURL)
    : undefined
  const template = getProviderTemplate(request.template ?? id)
  const protocol: GatewayProtocolDto = request.protocol ?? template?.protocol ?? "openai-compatible"

  const existingDoc = readJsoncDocument(filePath).data
  const existingProvider = asRecord(asRecord(existingDoc.providers)?.[id])
  const existingModels = asRecord(existingProvider?.models)
  const modelsRecord: Record<string, unknown> = existingModels ? { ...existingModels } : {}
  if (request.models) {
    for (const model of request.models) {
      const mId = model.id.trim()
      if (!mId) continue
      modelsRecord[mId] = {
        ...(model.name?.trim() ? { name: model.name.trim() } : {}),
        ...(model.modelID?.trim() ? { modelID: model.modelID.trim() } : {}),
      }
    }
  }

  const nextProvider: Record<string, unknown> = {
    ...(existingProvider ?? {}),
    ...(request.name !== undefined ? { name: request.name.trim() || id } : {}),
    ...(request.template !== undefined ? { template: request.template.trim() || undefined } : {}),
    protocol,
    package: PROTOCOL_PACKAGES[protocol],
    ...(normalizedBase !== undefined ? { baseURL: normalizedBase } : {}),
    ...(request.clearApiKey ? { apiKey: undefined } : request.apiKey !== undefined ? { apiKey: request.apiKey.trim() || undefined } : {}),
    ...(request.env !== undefined ? { env: [...request.env] } : {}),
    ...(request.headers !== undefined ? { headers: { ...request.headers } } : {}),
    ...(request.modelMap !== undefined ? { modelMap: { ...request.modelMap } } : {}),
    ...(Object.keys(modelsRecord).length > 0 ? { models: modelsRecord } : {}),
  }

  for (const [k, v] of Object.entries(nextProvider)) {
    if (v === undefined) delete nextProvider[k]
  }
  if (request.clearApiKey) {
    const nextSettings = asRecord(nextProvider.settings)
    if (nextSettings && "apiKey" in nextSettings) {
      const cleaned = { ...nextSettings }
      delete cleaned.apiKey
      nextProvider.settings = cleaned
    }
  }

  writeJsoncPaths(filePath, [{ path: ["providers", id], value: nextProvider }])

  openTropeEventHub.emit({
    type: "opentrope.config.updated",
    dir,
    reason: "provider-upserted",
    payload: { scope, providerId: id },
  })

  return listConfiguredProviders({ dir })
}

export async function migratePlaintextProviderKeys(
  request: MigratePlaintextProvidersRequest,
  options?: {
    readonly storeCredential?: (input: {
      readonly providerId: string
      readonly apiKey: string
      readonly baseURL?: string
      readonly protocol?: GatewayProtocolDto
    }) => Promise<void>
  },
): Promise<MigratePlaintextProvidersResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const scopes: readonly ConfigWriteScope[] = request.scope ? [request.scope] : ["global", "project"]
  const migrated: MigratedProviderKeyItemDto[] = []

  for (const scope of scopes) {
    const filePath = resolveConfigFilePath(scope, dir)
    if (!fs.existsSync(filePath)) continue
    const doc = readJsoncDocument(filePath).data
    const section = asRecord(doc.providers)
    if (!section) continue
    const mutations: Array<{ readonly path: ReadonlyArray<string | number>; readonly value: unknown }> = []

    for (const [id, rawVal] of Object.entries(section)) {
      if (request.providerId && request.providerId !== id) continue
      const val = asRecord(rawVal)
      if (!val) continue
      const settings = asRecord(val.settings)
      const directKey = isPlaintextSecretValue(val.apiKey) ? val.apiKey.trim() : undefined
      const settingsKey = isPlaintextSecretValue(settings?.apiKey) ? settings.apiKey.trim() : undefined
      const plaintext = directKey ?? settingsKey
      if (!plaintext) continue

      const parsedEntry = parseProviderEntry(id, val, scope)
      if (request.mode === "credential" && options?.storeCredential) {
        await options.storeCredential({
          providerId: id,
          apiKey: plaintext,
          baseURL: parsedEntry.baseURL,
          protocol: parsedEntry.protocol,
        })
      }

      if (request.mode === "env") {
        const defaultEnv = `${id.replace(/[^A-Za-z0-9]+/g, "_").toUpperCase()}_API_KEY`
        const envName = request.envVarName?.trim().replace(/[^A-Za-z0-9_]/g, "") || defaultEnv
        const ref = `{env:${envName}}`
        mutations.push({ path: ["providers", id, "apiKey"], value: ref })
        if (settingsKey) mutations.push({ path: ["providers", id, "settings", "apiKey"], value: undefined })
        migrated.push({ id, scope, mode: "env", envVarName: envName })
      } else {
        if (directKey) mutations.push({ path: ["providers", id, "apiKey"], value: undefined })
        if (settingsKey) mutations.push({ path: ["providers", id, "settings", "apiKey"], value: undefined })
        migrated.push({
          id,
          scope,
          mode: request.mode,
          ...(request.mode === "credential" && !options?.storeCredential ? { migratedValue: plaintext } : {}),
        })
      }
    }

    if (mutations.length > 0) writeJsoncPaths(filePath, mutations)
  }

  if (migrated.length > 0) {
    openTropeEventHub.emit({
      type: "opentrope.config.updated",
      dir,
      reason: "provider-keys-migrated",
      payload: { count: migrated.length, mode: request.mode },
    })
  }

  return {
    ok: true,
    migrated,
    providers: await listConfiguredProviders({ dir }),
  }
}

export async function deleteConfiguredProvider(request: DeleteConfigProviderRequest): Promise<ConfigProvidersResponse> {
  const id = request.id.trim()
  if (!id) throw new Error("Invalid provider ID: must be non-empty string")
  const dir = resolveWorkspaceDir(request.dir)
  const filePath = resolveConfigFilePath(request.scope, dir)
  if (fs.existsSync(filePath)) {
    writeJsoncPaths(filePath, [{ path: ["providers", id], value: undefined }])
  }

  openTropeEventHub.emit({
    type: "opentrope.config.updated",
    dir,
    reason: "provider-deleted",
    payload: { scope: request.scope, providerId: id },
  })

  return listConfiguredProviders({ dir })
}

function buildProbeEndpoint(baseURL: string, protocol: GatewayProtocolDto): string {
  const clean = normalizeBaseURL(baseURL)
  if (protocol === "google") {
    if (/\/v\d+(?:alpha|beta)?$/i.test(clean)) return `${clean}/models`
    return `${clean}/v1beta/models`
  }
  if (/\/v\d+(?:alpha|beta)?$/i.test(clean) || /\/api\/paas\/v\d+$/i.test(clean) || /\/api\/coding\/paas\/v\d+$/i.test(clean)) {
    return `${clean}/models`
  }
  return `${clean}/v1/models`
}

function parseProbedModels(body: unknown, protocol: GatewayProtocolDto): ConfiguredProviderModelDto[] {
  const obj = asRecord(body)
  if (!obj) return []
  const list = protocol === "google" ? obj.models : obj.data
  if (!Array.isArray(list)) return []
  const seen = new Set<string>()
  const out: ConfiguredProviderModelDto[] = []
  for (const item of list) {
    const rec = asRecord(item)
    if (!rec) continue
    const rawId = typeof rec.id === "string" ? rec.id : typeof rec.name === "string" ? rec.name : ""
    const id = protocol === "google" ? rawId.replace(/^models\//, "").trim() : rawId.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    const displayName =
      typeof rec.displayName === "string" && rec.displayName.trim()
        ? rec.displayName.trim()
        : typeof rec.name === "string" && protocol !== "google" && rec.name.trim()
          ? rec.name.trim()
          : undefined
    out.push({ id, ...(displayName && displayName !== id ? { name: displayName } : {}) })
  }
  return out
}

export async function probeProviderEndpoint(
  request: ProbeProviderRequest,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<ProbeProviderResponse> {
  const protocol: GatewayProtocolDto = request.protocol ?? "openai-compatible"
  const rawBase = request.baseURL.trim()
  if (!rawBase) throw new Error("Invalid baseURL: must not be empty")
  const endpointUrl = buildProbeEndpoint(rawBase, protocol)
  const dir = resolveWorkspaceDir(request.dir)

  // Resolve fallback API key from existing configured provider if omitted in request
  let configuredKey: string | undefined
  if (request.providerId) {
    const current = await listConfiguredProviders({ dir })
    const match =
      current.providers.find((p) => p.id === request.providerId && p.scope === "project") ??
      current.providers.find((p) => p.id === request.providerId && p.scope === "global")
    if (match) {
      const fileDoc = readJsoncDocument(match.scope === "global" ? current.globalPath : current.projectPath).data
      const pObj = asRecord(asRecord(fileDoc.providers)?.[match.id])
      const raw = typeof pObj?.apiKey === "string" ? pObj.apiKey : asRecord(pObj?.settings)?.apiKey
      if (typeof raw === "string") configuredKey = raw
      if (!configuredKey && match.env) {
        for (const envName of match.env) {
          if (process.env[envName]?.trim()) {
            configuredKey = process.env[envName]
            break
          }
        }
      }
    }
  }

  const secretKey = resolveEnvValue(request.apiKey) ?? resolveEnvValue(configuredKey)
  const headers: Record<string, string> = { Accept: "application/json" }
  if (request.headers) {
    for (const [k, v] of Object.entries(request.headers)) {
      const resolved = resolveEnvValue(v)
      if (resolved !== undefined) headers[k] = resolved
    }
  }
  let targetUrl = endpointUrl
  if (secretKey) {
    if (protocol === "anthropic") {
      headers["x-api-key"] ??= secretKey
      headers["anthropic-version"] ??= "2023-06-01"
    } else if (protocol === "google") {
      const parsedUrl = new URL(endpointUrl)
      if (!parsedUrl.searchParams.has("key")) parsedUrl.searchParams.set("key", secretKey)
      targetUrl = parsedUrl.toString()
    } else {
      headers.Authorization ??= `Bearer ${secretKey}`
    }
  }

  const startedAt = Date.now()
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), Math.max(500, request.timeoutMs ?? 8000))
  try {
    const res = await fetchImpl(targetUrl, {
      method: "GET",
      headers,
      signal: controller.signal,
    })
    const latencyMs = Date.now() - startedAt
    const rawBody = await res.text()
    let parsed: unknown
    try {
      parsed = rawBody ? JSON.parse(rawBody) : undefined
    } catch {
      parsed = undefined
    }
    if (!res.ok) {
      const errObj = asRecord(asRecord(parsed)?.error)
      const detail =
        typeof errObj?.message === "string"
          ? errObj.message
          : typeof asRecord(parsed)?.message === "string"
            ? String(asRecord(parsed)!.message)
            : `HTTP ${res.status} ${res.statusText}`
      return {
        ok: false,
        protocol,
        endpointUrl,
        latencyMs,
        models: [],
        error: redactSecret(detail, [secretKey]),
      }
    }
    return {
      ok: true,
      protocol,
      endpointUrl,
      latencyMs,
      models: parseProbedModels(parsed, protocol),
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      protocol,
      endpointUrl,
      latencyMs: Date.now() - startedAt,
      models: [],
      error: redactSecret(message, [secretKey]),
    }
  } finally {
    clearTimeout(timeout)
  }
}

function slotStringToRef(raw: unknown): ModelSelectionRef | undefined {
  if (typeof raw === "string") {
    const idx = raw.indexOf("/")
    if (idx <= 0 || idx >= raw.length - 1) return undefined
    const providerID = raw.slice(0, idx).trim()
    const model = raw.slice(idx + 1).trim()
    if (!providerID || !model) return undefined
    return { providerID, model }
  }
  const obj = asRecord(raw)
  if (!obj) return undefined
  if (typeof obj.providerID === "string" && typeof obj.model === "string") {
    return { providerID: obj.providerID, model: obj.model }
  }
  return undefined
}

function readSlotsFromDoc(doc: Record<string, unknown>): ModelSlotsDto {
  const ot = asRecord(doc.opentrope)
  const models = asRecord(ot?.models)
  if (!models) return {}
  const toStr = (v: unknown) => {
    if (typeof v === "string" && v.trim()) return v.trim()
    const ref = slotStringToRef(v)
    return ref ? `${ref.providerID}/${ref.model}` : undefined
  }
  const main = toStr(models.main)
  const planner = toStr(models.planner)
  const logistics = toStr(models.logistics)
  return {
    ...(main ? { main } : {}),
    ...(planner ? { planner } : {}),
    ...(logistics ? { logistics } : {}),
  }
}

function buildSlotPreview(
  effectiveSlots: ModelSlotsDto,
  defaultModel: ModelSelectionRef | undefined,
): ResolvedAgentSlotPreviewDto[] {
  const slotInput = {
    ...(defaultModel ? { model: defaultModel } : {}),
    opentrope: {
      models: {
        ...(slotStringToRef(effectiveSlots.main) ? { main: slotStringToRef(effectiveSlots.main) } : {}),
        ...(slotStringToRef(effectiveSlots.planner) ? { planner: slotStringToRef(effectiveSlots.planner) } : {}),
        ...(slotStringToRef(effectiveSlots.logistics) ? { logistics: slotStringToRef(effectiveSlots.logistics) } : {}),
      },
    },
  }

  const entries: Array<{ readonly agentId: string; readonly role: "primary" | "subagent" | "utility" }> = [
    { agentId: "write", role: "primary" },
    { agentId: "plan", role: "primary" },
    { agentId: "tavern", role: "primary" },
    ...listSubagentDefinitions().map((s) => ({ agentId: s.name, role: "subagent" as const })),
    { agentId: "compaction", role: "utility" },
    { agentId: "title", role: "utility" },
    { agentId: "summary", role: "utility" },
  ]

  return entries.map((entry) => {
    const requestedSlot = AGENT_SLOT_DEFAULTS[entry.agentId] ?? slotForAgent(entry.agentId)
    const resolved = resolveSlotForAgent(slotInput, entry.agentId)
    return {
      agentId: entry.agentId,
      role: entry.role,
      requestedSlot,
      resolvedFrom: resolved?.resolvedFrom ?? "unset",
      modelKey: resolved ? `${resolved.selection.providerID}/${resolved.selection.model}` : "",
    }
  })
}

export async function getConfiguredSlots(options?: { readonly dir?: string }): Promise<ConfigSlotsResponse> {
  const dir = resolveWorkspaceDir(options?.dir)
  const globalPath = resolveConfigFilePath("global", dir)
  const projectPath = resolveConfigFilePath("project", dir)
  const globalDoc = readJsoncDocument(globalPath).data
  const projectDoc = readJsoncDocument(projectPath).data

  const globalSlots = readSlotsFromDoc(globalDoc)
  const projectSlots = readSlotsFromDoc(projectDoc)
  const effectiveSlots: ModelSlotsDto = {
    ...(projectSlots.main ?? globalSlots.main ? { main: projectSlots.main ?? globalSlots.main } : {}),
    ...(projectSlots.planner ?? globalSlots.planner ? { planner: projectSlots.planner ?? globalSlots.planner } : {}),
    ...(projectSlots.logistics ?? globalSlots.logistics
      ? { logistics: projectSlots.logistics ?? globalSlots.logistics }
      : {}),
  }
  const defaultModel = slotStringToRef(projectDoc.model) ?? slotStringToRef(globalDoc.model)

  return {
    dir,
    globalPath,
    projectPath,
    globalSlots,
    projectSlots,
    effectiveSlots,
    preview: buildSlotPreview(effectiveSlots, defaultModel),
  }
}

export async function updateConfiguredSlots(request: UpdateConfigSlotsRequest): Promise<ConfigSlotsResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const scope: ConfigWriteScope = request.scope ?? "global"
  const filePath = resolveConfigFilePath(scope, dir)

  const mutations: Array<{ readonly path: ReadonlyArray<string | number>; readonly value: unknown }> = []
  for (const key of ["main", "planner", "logistics"] as const) {
    if (!Object.hasOwn(request.models, key)) continue
    const val = request.models[key]
    if (val !== undefined && val.trim() && !slotStringToRef(val)) {
      throw new Error(`Invalid model slot '${key}': expected 'providerID/modelID'`)
    }
    mutations.push({
      path: ["opentrope", "models", key],
      value: val && val.trim() ? val.trim() : undefined,
    })
  }
  if (mutations.length > 0) writeJsoncPaths(filePath, mutations)

  openTropeEventHub.emit({
    type: "opentrope.config.updated",
    dir,
    reason: "slots-updated",
    payload: { scope },
  })

  return getConfiguredSlots({ dir })
}

function readPresetBindingsArray(doc: Record<string, unknown>): PresetBindingConfigDto[] {
  const ot = asRecord(doc.opentrope)
  if (!Array.isArray(ot?.preset_bindings)) return []
  return ot.preset_bindings
    .map((item) => asRecord(item))
    .filter((item): item is Record<string, unknown> => Boolean(item))
    .map((item) => ({
      ...(typeof item.id === "string" && item.id.trim() ? { id: item.id.trim() } : {}),
      provider_id: typeof item.provider_id === "string" ? item.provider_id : "*",
      model_glob: typeof item.model_glob === "string" ? item.model_glob : "*",
      preset: typeof item.preset === "string" ? item.preset : "",
      ...(typeof item.priority === "number" ? { priority: item.priority } : {}),
      ...(typeof item.enabled === "boolean" ? { enabled: item.enabled } : {}),
    }))
}

function scanPresetFilesForConfig(dir: string): PresetFileEntryDto[] {
  const results: PresetFileEntryDto[] = []
  const scan = (folder: string, scope: ConfigWriteScope) => {
    if (!fs.existsSync(folder)) return
    const files = fs
      .readdirSync(folder)
      .filter((f) => f.toLowerCase().endsWith(".preset.json") || f.toLowerCase().endsWith(".json"))
      .sort()
    for (const f of files) {
      const id = f.replace(/\.preset\.json$/i, "").replace(/\.json$/i, "")
      const p = path.join(folder, f)
      let name = id
      try {
        const parsed = JSON.parse(fs.readFileSync(p, "utf-8")) as { name?: unknown }
        if (typeof parsed.name === "string" && parsed.name.trim()) name = parsed.name.trim()
      } catch {
        // Keep id
      }
      results.push({ id, name, path: p, scope })
    }
  }
  scan(path.join(dir, "设定", "预设"), "project")
  scan(path.join(resolveGlobalConfigDir(), "presets"), "global")
  return results
}

export async function listConfiguredPresetBindings(options?: {
  readonly dir?: string
}): Promise<ConfigPresetBindingsResponse> {
  const dir = resolveWorkspaceDir(options?.dir)
  const globalPath = resolveConfigFilePath("global", dir)
  const projectPath = resolveConfigFilePath("project", dir)
  const globalBindings = readPresetBindingsArray(readJsoncDocument(globalPath).data)
  const projectBindings = readPresetBindingsArray(readJsoncDocument(projectPath).data)

  const bindings: ScopedPresetBindingEntryDto[] = [
    ...projectBindings.map((binding, index) => ({ scope: "project" as const, index, binding })),
    ...globalBindings.map((binding, index) => ({ scope: "global" as const, index, binding })),
  ]

  return {
    dir,
    globalPath,
    projectPath,
    bindings,
    availablePresets: scanPresetFilesForConfig(dir),
  }
}

export async function upsertConfiguredPresetBinding(
  request: UpsertPresetBindingRequest,
): Promise<ConfigPresetBindingsResponse> {
  if (!request.binding.preset.trim()) throw new Error("Invalid preset binding: preset path must not be empty")
  const dir = resolveWorkspaceDir(request.dir)
  const scope: ConfigWriteScope = request.scope ?? "project"
  const filePath = resolveConfigFilePath(scope, dir)
  const existing = readPresetBindingsArray(readJsoncDocument(filePath).data)
  const nextBinding: PresetBindingConfigDto = {
    ...(request.binding.id?.trim() ? { id: request.binding.id.trim() } : {}),
    provider_id: request.binding.provider_id.trim() || "*",
    model_glob: request.binding.model_glob.trim() || "*",
    preset: request.binding.preset.trim(),
    ...(request.binding.priority !== undefined ? { priority: request.binding.priority } : {}),
    ...(request.binding.enabled !== undefined ? { enabled: request.binding.enabled } : {}),
  }

  const nextList = [...existing]
  if (typeof request.index === "number" && request.index >= 0 && request.index < nextList.length) {
    nextList[request.index] = nextBinding
  } else {
    nextList.push(nextBinding)
  }

  writeJsoncPaths(filePath, [{ path: ["opentrope", "preset_bindings"], value: nextList }])

  openTropeEventHub.emit({
    type: "opentrope.config.updated",
    dir,
    reason: "preset-binding-upserted",
    payload: { scope },
  })

  return listConfiguredPresetBindings({ dir })
}

export async function deleteConfiguredPresetBinding(
  request: DeletePresetBindingRequest,
): Promise<ConfigPresetBindingsResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const filePath = resolveConfigFilePath(request.scope, dir)
  const existing = readPresetBindingsArray(readJsoncDocument(filePath).data)
  if (request.index < 0 || request.index >= existing.length) {
    throw new Error(`Invalid preset binding index: ${request.index}`)
  }
  const nextList = existing.filter((_, idx) => idx !== request.index)
  writeJsoncPaths(filePath, [{ path: ["opentrope", "preset_bindings"], value: nextList }])

  openTropeEventHub.emit({
    type: "opentrope.config.updated",
    dir,
    reason: "preset-binding-deleted",
    payload: { scope: request.scope, index: request.index },
  })

  return listConfiguredPresetBindings({ dir })
}

function readSettingsFromDoc(doc: Record<string, unknown>): Partial<OpenTropeSettingsDto> {
  const ot = asRecord(doc.opentrope)
  if (!ot) return {}
  const exp = asRecord(ot.experimental)
  const buildPreset =
    ot.build_preset === "off" || ot.build_preset === "light" || ot.build_preset === "full"
      ? (ot.build_preset as BuildPresetModeDto)
      : undefined
  const locale = ot.locale === "en" || ot.locale === "zh" ? (ot.locale as LocaleDto) : undefined
  const settlement =
    ot.settlement === "auto" || ot.settlement === "inline-only" || ot.settlement === "off"
      ? (ot.settlement as SettlementModeDto)
      : undefined
  const subLogins = typeof exp?.subscription_logins === "boolean" ? exp.subscription_logins : undefined
  return {
    ...(buildPreset ? { build_preset: buildPreset } : {}),
    ...(locale ? { locale } : {}),
    ...(settlement ? { settlement } : {}),
    ...(subLogins !== undefined ? { experimental: { subscription_logins: subLogins } } : {}),
  }
}

export async function getOpenTropeSettings(options?: { readonly dir?: string }): Promise<ConfigSettingsResponse> {
  const dir = resolveWorkspaceDir(options?.dir)
  const globalPath = resolveConfigFilePath("global", dir)
  const projectPath = resolveConfigFilePath("project", dir)
  const globalSettings = readSettingsFromDoc(readJsoncDocument(globalPath).data)
  const projectSettings = readSettingsFromDoc(readJsoncDocument(projectPath).data)

  const effective: OpenTropeSettingsDto = {
    build_preset: projectSettings.build_preset ?? globalSettings.build_preset ?? "off",
    locale: projectSettings.locale ?? globalSettings.locale ?? "en",
    settlement: projectSettings.settlement ?? globalSettings.settlement ?? "auto",
    experimental: {
      subscription_logins:
        projectSettings.experimental?.subscription_logins ?? globalSettings.experimental?.subscription_logins ?? false,
    },
  }

  return {
    dir,
    globalPath,
    projectPath,
    globalSettings,
    projectSettings,
    effective,
  }
}

export async function updateOpenTropeSettings(request: UpdateConfigSettingsRequest): Promise<ConfigSettingsResponse> {
  const dir = resolveWorkspaceDir(request.dir)
  const scope: ConfigWriteScope = request.scope ?? "global"
  const filePath = resolveConfigFilePath(scope, dir)

  const mutations: Array<{ readonly path: ReadonlyArray<string | number>; readonly value: unknown }> = []
  if (request.build_preset !== undefined) {
    mutations.push({ path: ["opentrope", "build_preset"], value: request.build_preset })
  }
  if (request.locale !== undefined) {
    mutations.push({ path: ["opentrope", "locale"], value: request.locale })
  }
  if (request.settlement !== undefined) {
    mutations.push({ path: ["opentrope", "settlement"], value: request.settlement })
  }
  if (request.experimental?.subscription_logins !== undefined) {
    mutations.push({
      path: ["opentrope", "experimental", "subscription_logins"],
      value: request.experimental.subscription_logins,
    })
  }

  if (mutations.length > 0) writeJsoncPaths(filePath, mutations)

  openTropeEventHub.emit({
    type: "opentrope.config.updated",
    dir,
    reason: "settings-updated",
    payload: { scope },
  })

  return getOpenTropeSettings({ dir })
}
