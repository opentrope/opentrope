/**
 * OpenTrope Tavern Compatibility Engine — Offline QuickJS WASM EJS Sandbox
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 * Copyright (C) 2026 OpenTrope Contributors
 *
 * Safely compiles and evaluates World Info EJS templates (e.g.
 * `<%_ if (getvar('stat_data.天数') < 75) { _%>...<%_ } _%>`) inside an
 * isolated QuickJS WebAssembly runtime with strict execution timeout and
 * heap memory limits, zero network access, and zero host filesystem access.
 */

import {
  getQuickJS,
  newQuickJSWASMModuleFromVariant,
  newVariant,
  RELEASE_SYNC,
  shouldInterruptAfterDeadline,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSWASMModule,
} from "quickjs-emscripten"
import { bundledQuickJsWasm } from "./bundled-wasm.ts"
import type {
  EjsEvalOptions,
  EjsEvalResult,
  VariableMutation,
} from "../types.ts"
import { getPathValue, setPathValue } from "./macros.ts"

const DEFAULT_TIMEOUT_MS = 500
const DEFAULT_MEMORY_LIMIT_BYTES = 16 * 1024 * 1024 // 16 MB
const DEFAULT_MAX_STACK_BYTES = 512 * 1024 // 512 KB

let cachedModulePromise: Promise<QuickJSWASMModule> | null = null

function loadQuickJsModule(): Promise<QuickJSWASMModule> {
  if (!cachedModulePromise) {
    if (bundledQuickJsWasm) {
      const wasmBinary = bundledQuickJsWasm()
      cachedModulePromise = newQuickJSWASMModuleFromVariant(newVariant(RELEASE_SYNC, { wasmBinary }))
    } else {
      cachedModulePromise = getQuickJS()
    }
  }
  return cachedModulePromise
}

interface EjsToken {
  kind: "text" | "code" | "escaped" | "raw" | "comment"
  value: string
  slurpBefore?: boolean
  slurpAfter?: "whitespace" | "newline"
}

const EJS_TAG_RE = /<%([_=\-#]?)([\s\S]*?)([_-]?)%>/g

function tokenizeEjs(template: string): EjsToken[] {
  const tokens: EjsToken[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null

  EJS_TAG_RE.lastIndex = 0
  while ((match = EJS_TAG_RE.exec(template)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({
        kind: "text",
        value: template.slice(lastIndex, match.index),
      })
    }

    const openMod = match[1]
    const body = match[2]
    const closeMod = match[3]

    const slurpBefore = openMod === "_"
    const slurpAfter =
      closeMod === "_"
        ? "whitespace"
        : closeMod === "-"
          ? "newline"
          : undefined

    if (openMod === "#") {
      tokens.push({ kind: "comment", value: body, slurpBefore, slurpAfter })
    } else if (openMod === "=") {
      tokens.push({ kind: "escaped", value: body, slurpBefore, slurpAfter })
    } else if (openMod === "-") {
      tokens.push({ kind: "raw", value: body, slurpBefore, slurpAfter })
    } else {
      tokens.push({ kind: "code", value: body, slurpBefore, slurpAfter })
    }

    lastIndex = match.index + match[0].length
  }

  if (lastIndex < template.length) {
    tokens.push({ kind: "text", value: template.slice(lastIndex) })
  }

  // Apply EJS whitespace slurping cleanly across adjacent text tokens
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]
    if (tok.kind === "text") continue

    if (tok.slurpBefore && i > 0 && tokens[i - 1].kind === "text") {
      tokens[i - 1].value = tokens[i - 1].value.replace(/[ \t]+$/, "")
    }
    if (tok.slurpAfter && i + 1 < tokens.length && tokens[i + 1].kind === "text") {
      if (tok.slurpAfter === "whitespace") {
        tokens[i + 1].value = tokens[i + 1].value.replace(/^[ \t]*(?:\r?\n)?/, "")
      } else if (tok.slurpAfter === "newline") {
        tokens[i + 1].value = tokens[i + 1].value.replace(/^\r?\n/, "")
      }
    }
  }

  return tokens
}

/**
 * Compile an EJS template string into an IIFE JS program that returns the
 * rendered string via `__out.join("")`.
 */
export function compileEjsToJs(template: string): string {
  const tokens = tokenizeEjs(template)
  const lines: string[] = [
    "(function () {",
    "  const __out = [];",
    "  const __esc = (v) => v == null ? '' : String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;').replace(/'/g,'&#39;');",
  ]

  for (const tok of tokens) {
    switch (tok.kind) {
      case "text":
        if (tok.value.length > 0) {
          lines.push(`  __out.push(${JSON.stringify(tok.value)});`)
        }
        break
      case "escaped":
        lines.push(`  __out.push(__esc(${tok.value.trim()}));`)
        break
      case "raw":
        lines.push(`  __out.push(((${tok.value.trim()}) ?? '') + '');`)
        break
      case "code":
        lines.push(`  ${tok.value}`)
        break
      case "comment":
        break
    }
  }

  lines.push("  return __out.join('');")
  lines.push("})();")
  return lines.join("\n")
}

function jsValueToQuickJsHandle(vm: QuickJSContext, value: unknown): QuickJSHandle {
  if (value === undefined) return vm.undefined
  if (value === null) return vm.null
  if (typeof value === "boolean") return value ? vm.true : vm.false
  if (typeof value === "number") return vm.newNumber(value)
  if (typeof value === "string") return vm.newString(value)

  // Serialize structured objects/arrays safely across the WASM boundary via JSON.parse
  try {
    const serialized = JSON.stringify(value)
    if (serialized === undefined) return vm.undefined
    const parseResult = vm.evalCode(`(${serialized})`)
    if (parseResult.error) {
      parseResult.error.dispose()
      return vm.undefined
    }
    return parseResult.value
  } catch {
    return vm.newString(String(value))
  }
}

const LODASH_MINIMAL_SHIM = `
const _ = Object.freeze({
  get(obj, path, defaultValue) {
    if (obj == null || path == null) return defaultValue;
    const parts = Array.isArray(path)
      ? path
      : String(path).replace(/\\[(\\d+)\\]/g, '.$1').split('.').filter(Boolean);
    let cur = obj;
    for (let i = 0; i < parts.length; i++) {
      if (cur == null || typeof cur !== 'object' || !(parts[i] in cur)) {
        return defaultValue;
      }
      cur = cur[parts[i]];
    }
    return cur === undefined ? defaultValue : cur;
  },
  has(obj, path) {
    const sentinel = Symbol('missing');
    return this.get(obj, path, sentinel) !== sentinel;
  },
  isEmpty(v) {
    if (v == null) return true;
    if (typeof v === 'string' || Array.isArray(v)) return v.length === 0;
    if (typeof v === 'object') return Object.keys(v).length === 0;
    return false;
  },
  includes(col, val) {
    if (typeof col === 'string' || Array.isArray(col)) return col.includes(val);
    if (col && typeof col === 'object') return Object.values(col).includes(val);
    return false;
  },
  isNil(v) { return v === null || v === undefined; },
  clamp(n, lower, upper) { return Math.min(Math.max(Number(n), lower), upper); },
  toNumber(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; },
  toString(v) { return v == null ? '' : String(v); },
});
globalThis._ = _;
`

/**
 * Reusable offline QuickJS WASM sandbox for evaluating World Info EJS templates.
 */
export class QuickJsEjsSandbox {
  private readonly defaultTimeoutMs: number
  private readonly defaultMemoryLimitBytes: number
  private readonly defaultMaxStackSizeBytes: number

  constructor(opts?: {
    timeoutMs?: number
    memoryLimitBytes?: number
    maxStackSizeBytes?: number
  }) {
    this.defaultTimeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.defaultMemoryLimitBytes =
      opts?.memoryLimitBytes ?? DEFAULT_MEMORY_LIMIT_BYTES
    this.defaultMaxStackSizeBytes =
      opts?.maxStackSizeBytes ?? DEFAULT_MAX_STACK_BYTES
  }

  /**
   * Evaluate an EJS template string inside a fresh isolated QuickJS WASM realm.
   * Templates without `<%` short-circuit immediately with zero WASM overhead.
   */
  async render(
    template: string,
    opts: EjsEvalOptions = {},
  ): Promise<EjsEvalResult> {
    const start = performance.now()
    if (!template || !template.includes("<%")) {
      return {
        output: template ?? "",
        mutations: [],
        ok: true,
        durationMs: performance.now() - start,
      }
    }

    const timeoutMs = opts.timeoutMs ?? this.defaultTimeoutMs
    const memoryLimitBytes =
      opts.memoryLimitBytes ?? this.defaultMemoryLimitBytes
    const maxStackSizeBytes =
      opts.maxStackSizeBytes ?? this.defaultMaxStackSizeBytes

    const mutations: VariableMutation[] = []
    const localSnapshot: Record<string, unknown> = {
      ...(opts.variables?.getAllVars?.() ?? {}),
      ...(opts.initialVars ?? {}),
    }

    const qjs = await loadQuickJsModule()
    const runtime = qjs.newRuntime()
    runtime.setMemoryLimit(memoryLimitBytes)
    runtime.setMaxStackSize(maxStackSizeBytes)
    runtime.setInterruptHandler(
      shouldInterruptAfterDeadline(Date.now() + timeoutMs),
    )

    const vm = runtime.newContext()

    try {
      // Install minimal safe `_` helper inside isolated sandbox
      const shimRes = vm.evalCode(LODASH_MINIMAL_SHIM, "lodash-shim.js")
      if (shimRes.error) {
        shimRes.error.dispose()
      } else {
        shimRes.value.dispose()
      }

      // Bind `getvar(path, defaultVal?)`
      const getVarFn = vm.newFunction("getvar", (pathHandle, defaultHandle) => {
        const path = vm.getString(pathHandle)
        let val: unknown = opts.variables?.getVar(path)
        if (val === undefined) {
          val = getPathValue(localSnapshot, path)
        }
        if (val === undefined && defaultHandle) {
          return defaultHandle.dup()
        }
        return jsValueToQuickJsHandle(vm, val)
      })
      vm.setProp(vm.global, "getvar", getVarFn)
      getVarFn.dispose()

      // Bind `get_message_variable(path, defaultVal?)`
      const getMsgVarFn = vm.newFunction(
        "get_message_variable",
        (pathHandle, defaultHandle) => {
          const path = vm.getString(pathHandle)
          let val: unknown = opts.variables?.getMessageVar?.(path)
          if (val === undefined) {
            val = opts.variables?.getVar(path)
          }
          if (val === undefined) {
            val = getPathValue(localSnapshot, path)
          }
          if (val === undefined && defaultHandle) {
            return defaultHandle.dup()
          }
          return jsValueToQuickJsHandle(vm, val)
        },
      )
      vm.setProp(vm.global, "get_message_variable", getMsgVarFn)
      getMsgVarFn.dispose()

      // Bind `setvar(path, value)`
      const setVarFn = vm.newFunction("setvar", (pathHandle, valHandle) => {
        const path = vm.getString(pathHandle)
        const val = valHandle ? vm.dump(valHandle) : undefined
        setPathValue(localSnapshot, path, val)
        opts.variables?.setVar?.(path, val)
        mutations.push({ path, value: val, op: "set" })
        return vm.undefined
      })
      vm.setProp(vm.global, "setvar", setVarFn)
      setVarFn.dispose()

      // Bind `xbgetvar(key)`
      const xbGetVarFn = vm.newFunction("xbgetvar", (keyHandle) => {
        const key = vm.getString(keyHandle)
        const val = opts.variables?.getXbVar?.(key) ?? ""
        return vm.newString(val)
      })
      vm.setProp(vm.global, "xbgetvar", xbGetVarFn)
      xbGetVarFn.dispose()

      // Bind read-only context globals (`char`, `user`, `vars`, `stat_data`)
      const charHandle = vm.newString(opts.char ?? "")
      vm.setProp(vm.global, "char", charHandle)
      charHandle.dispose()

      const userHandle = vm.newString(opts.user ?? "")
      vm.setProp(vm.global, "user", userHandle)
      userHandle.dispose()

      const varsHandle = jsValueToQuickJsHandle(vm, localSnapshot)
      vm.setProp(vm.global, "vars", varsHandle)
      varsHandle.dispose()

      const statDataSource =
        localSnapshot.stat_data && typeof localSnapshot.stat_data === "object"
          ? localSnapshot.stat_data
          : localSnapshot
      const statDataHandle = jsValueToQuickJsHandle(vm, statDataSource)
      vm.setProp(vm.global, "stat_data", statDataHandle)
      statDataHandle.dispose()

      // Compile & evaluate EJS script inside QuickJS WASM
      const compiledJs = compileEjsToJs(template)
      const evalResult = vm.evalCode(compiledJs, "world-info-ejs.js")

      if (evalResult.error) {
        const errDump = vm.dump(evalResult.error)
        evalResult.error.dispose()
        const errMsg =
          typeof errDump === "string"
            ? errDump
            : errDump && typeof errDump === "object" && "message" in errDump
              ? String((errDump as { message: unknown }).message)
              : String(errDump)

        const timedOut = /interrupted/i.test(errMsg)
        const memoryExceeded = /out of memory|stack overflow/i.test(errMsg)
        return {
          output: "",
          mutations,
          ok: false,
          error: errMsg,
          timedOut,
          memoryExceeded,
          durationMs: performance.now() - start,
        }
      }

      const rawOutput = vm.dump(evalResult.value)
      evalResult.value.dispose()

      return {
        output: typeof rawOutput === "string" ? rawOutput : String(rawOutput ?? ""),
        mutations,
        ok: true,
        durationMs: performance.now() - start,
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return {
        output: "",
        mutations,
        ok: false,
        error: msg,
        timedOut: /interrupted/i.test(msg),
        memoryExceeded: /out of memory|stack overflow/i.test(msg),
        durationMs: performance.now() - start,
      }
    } finally {
      vm.dispose()
      runtime.dispose()
    }
  }
}

const defaultSandbox = new QuickJsEjsSandbox()

/**
 * Convenience helper to evaluate an EJS template in the offline QuickJS WASM sandbox.
 */
export function renderEjsTemplate(
  template: string,
  opts?: EjsEvalOptions,
): Promise<EjsEvalResult> {
  return defaultSandbox.render(template, opts)
}
