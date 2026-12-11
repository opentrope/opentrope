/**
 * OpenTrope Tavern Compatibility Engine — `extensions.tavern_helper` Security Interceptor
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 * Copyright (C) 2026 OpenTrope Contributors
 *
 * Detects and blocks untrusted remote CDN script imports (e.g. jsDelivr
 * `MagVarUpdate` bundles) inside character card `extensions.tavern_helper`,
 * translating recognized MVU and `injectPrompts(..., { should_scan: true })`
 * patterns into declarative native OpenTrope runtime hooks.
 */

import type {
  NativeRuntimeHook,
  TavernHelperInterceptResult,
  TavernHelperScript,
} from "../types.ts"

const REMOTE_URL_RE = /https?:\/\/[^\s'"`<>)]+/gi
const REMOTE_IMPORT_RE =
  /(?:import\s+(?:[\s\S]*?\s+from\s+)?['"]https?:\/\/[^'"]+['"]|import\s*\(\s*['"]https?:\/\/[^'"]+['"]\s*\)|importScripts\s*\(\s*['"]https?:\/\/[^'"]+['"]\s*\)|<script[^>]+src\s*=\s*['"]https?:\/\/[^'"]+['"])/i
const NETWORK_API_RE =
  /\b(?:fetch\s*\(|new\s+XMLHttpRequest|new\s+WebSocket|new\s+EventSource)\b/
const MVU_PATTERN_RE =
  /\b(?:MagVarUpdate|MagicalAstrogy|MVU|Mvu|updateVariablesWith|insertOrAssignVariables|getVariables)\b/i
const INJECT_PROMPTS_RE = /\binjectPrompts\s*\(/
const SHOULD_SCAN_RE = /\bshould_scan\s*:\s*true\b/
const DOM_UI_RE =
  /\b(?:document\.(?:getElementById|querySelector|createElement|body)|window\.addEventListener|innerHTML|\$\s*\(|jQuery)\b/

function normalizeTavernHelper(raw: unknown): {
  scripts: TavernHelperScript[]
  variables: Record<string, unknown>
} {
  let scriptsRaw: unknown = undefined
  let varsRaw: unknown = undefined

  if (Array.isArray(raw)) {
    // Serialized Map entry tuples: [['scripts', [...]], ['variables', {...}]]
    for (const entry of raw) {
      if (Array.isArray(entry) && entry.length >= 2) {
        const key = String(entry[0])
        if (key === "scripts") scriptsRaw = entry[1]
        if (key === "variables") varsRaw = entry[1]
      }
    }
  } else if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>
    scriptsRaw = obj.scripts
    varsRaw = obj.variables
  }

  const scripts: TavernHelperScript[] = Array.isArray(scriptsRaw)
    ? scriptsRaw
        .filter(
          (item): item is Record<string, unknown> =>
            Boolean(item && typeof item === "object"),
        )
        .map((item) => ({
          ...item,
          id: typeof item.id === "string" ? item.id : undefined,
          name: typeof item.name === "string" ? item.name : undefined,
          type: typeof item.type === "string" ? item.type : undefined,
          enabled: typeof item.enabled === "boolean" ? item.enabled : true,
          content: typeof item.content === "string" ? item.content : "",
        }))
    : []

  const variables: Record<string, unknown> =
    varsRaw && typeof varsRaw === "object" && !Array.isArray(varsRaw)
      ? { ...(varsRaw as Record<string, unknown>) }
      : {}

  return { scripts, variables }
}

function extractInjectPromptConfig(content: string): {
  promptId?: string
  position?: string
  depth?: number
  role?: string
  shouldScan: boolean
  variablePath?: string
} {
  const idMatch = content.match(/\bid\s*:\s*['"`]([^'"`]+)['"`]/)
  const posMatch = content.match(/\bposition\s*:\s*['"`]([^'"`]+)['"`]/)
  const depthMatch = content.match(/\bdepth\s*:\s*(-?\d+)/)
  const roleMatch = content.match(/\brole\s*:\s*['"`]([^'"`]+)['"`]/)
  const varPathMatch = content.match(
    /(?:_\.get|getvar|getVariables)\s*\([^)]*['"`](stat_data(?:\.[^'"`]+)?)['"`]/,
  )

  return {
    promptId: idMatch?.[1],
    position: posMatch?.[1],
    depth: depthMatch ? Number(depthMatch[1]) : undefined,
    role: roleMatch?.[1],
    shouldScan: SHOULD_SCAN_RE.test(content),
    variablePath: varPathMatch?.[1] ?? (content.includes("stat_data") ? "stat_data" : undefined),
  }
}

/**
 * Inspect `data.extensions.tavern_helper` statically (ZERO code execution),
 * block remote CDN/network imports, and emit declarative native OpenTrope
 * runtime hooks.
 */
export function inspectTavernHelper(
  rawTavernHelper: unknown,
): TavernHelperInterceptResult {
  const { scripts, variables } = normalizeTavernHelper(rawTavernHelper)
  const hooks: NativeRuntimeHook[] = []
  const blockedRemoteScripts: TavernHelperInterceptResult["blockedRemoteScripts"] = []
  const desktopOnlyScripts: string[] = []

  let requiresMvuEngine = false
  let requiresVariablePreScan = false

  for (let i = 0; i < scripts.length; i++) {
    const script = scripts[i]
    const content = script.content ?? ""
    const scriptName = script.name ?? script.id ?? `script_${i}`
    let translatedToNative = false

    // 1. Detect & strictly block remote CDN imports / network calls
    const urls = Array.from(new Set(content.match(REMOTE_URL_RE) ?? []))
    const hasRemoteImport = REMOTE_IMPORT_RE.test(content)
    const hasNetworkApi = NETWORK_API_RE.test(content)

    if (urls.length > 0 || hasRemoteImport || hasNetworkApi) {
      const reason = hasRemoteImport
        ? "Blocked remote ESM/CDN script import in CLI runtime"
        : hasNetworkApi
          ? "Blocked network API call (fetch/XHR/WebSocket) in card script"
          : "Blocked remote URL reference in card helper script"

      blockedRemoteScripts.push({
        scriptId: script.id,
        scriptName,
        urls,
        reason,
      })

      hooks.push({
        kind: "blocked_remote_script",
        sourceScriptId: script.id,
        sourceScriptName: scriptName,
        blockedUrls: urls,
        reason,
      })
    }

    // 2. Detect MVU (MagVarUpdate) and bind native clean-room MVU engine
    if (MVU_PATTERN_RE.test(content)) {
      requiresMvuEngine = true
      translatedToNative = true
      hooks.push({
        kind: "mvu_engine",
        sourceScriptId: script.id,
        sourceScriptName: scriptName,
        reason:
          "Mapped MagVarUpdate/MVU card script to native OpenTrope clean-room variable engine (offline, zero external JS)",
      })
    }

    // 3. Detect Variable-to-WorldInfo `injectPrompts(..., { should_scan: true })`
    if (INJECT_PROMPTS_RE.test(content) && SHOULD_SCAN_RE.test(content)) {
      requiresVariablePreScan = true
      translatedToNative = true
      const cfg = extractInjectPromptConfig(content)
      hooks.push({
        kind: "variable_worldinfo_prescan",
        sourceScriptId: script.id,
        sourceScriptName: scriptName,
        reason:
          "Mapped tavern_helper injectPrompts({ should_scan: true }) hook to native Variable-to-WorldInfo virtual pre-scan",
        config: cfg,
      })
    }

    // 4. Flag non-standard frontend / DOM scripts as Desktop CSP iframe only
    if (
      script.enabled !== false &&
      content.trim().length > 0 &&
      (!translatedToNative || DOM_UI_RE.test(content))
    ) {
      desktopOnlyScripts.push(scriptName)
      hooks.push({
        kind: "desktop_iframe_only",
        sourceScriptId: script.id,
        sourceScriptName: scriptName,
        reason:
          "Custom frontend/UI card script is disabled in headless CLI and restricted to Desktop CSP iframe sandbox",
      })
    }
  }

  return {
    hasScripts: scripts.length > 0,
    normalizedScripts: scripts,
    normalizedVariables: variables,
    hooks,
    blockedRemoteScripts,
    requiresMvuEngine,
    requiresVariablePreScan,
    desktopOnlyScripts,
  }
}
