/**
 * OpenTrope Tavern Compatibility Engine — Macro & STscript Control-Flow Evaluator
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 * Copyright (C) 2026 OpenTrope Contributors
 *
 * Macro substitution (`{{char}}`, `{{user}}`, `{{getvar::...}}`, `{{setvar::...}}`,
 * `{{get_message_variable::...}}`, `{{xbgetvar::...}}`, `{{roll:...}}`) and
 * STscript pipe/control-flow evaluation are adapted for compatibility with
 * SillyTavern (AGPL-3.0).
 */

import type {
  MacroContext,
  MacroEvalResult,
  StScriptResult,
  VariableMutation,
} from "../types.ts"

/**
 * Resolve a dot/bracket path such as `stat_data.角色.好感` or `天气[0]` on a
 * plain record tree, with optional `stat_data.` prefix fallback.
 */
export function getPathValue(
  root: Record<string, unknown> | undefined,
  rawPath: string,
): unknown {
  if (!root || !rawPath) return undefined

  const lookup = (path: string): unknown => {
    // Support direct flat key first (e.g. localVars["stat_data.days"])
    if (Object.prototype.hasOwnProperty.call(root, path)) {
      return root[path]
    }
    const segments = parsePathSegments(path)
    let cur: unknown = root
    for (const seg of segments) {
      if (cur === null || cur === undefined) return undefined
      if (Array.isArray(cur)) {
        const idx = Number(seg)
        if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return undefined
        cur = cur[idx]
      } else if (typeof cur === "object") {
        const rec = cur as Record<string, unknown>
        if (!Object.prototype.hasOwnProperty.call(rec, seg)) return undefined
        cur = rec[seg]
      } else {
        return undefined
      }
    }
    return cur
  }

  const direct = lookup(rawPath)
  if (direct !== undefined) return direct

  if (rawPath.startsWith("stat_data.")) {
    return lookup(rawPath.slice("stat_data.".length))
  }
  return lookup(`stat_data.${rawPath}`)
}

export function setPathValue(
  root: Record<string, unknown>,
  rawPath: string,
  value: unknown,
): void {
  const segments = parsePathSegments(rawPath)
  if (segments.length === 0) return
  let cur: Record<string, unknown> = root
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]
    const next = cur[seg]
    if (!next || typeof next !== "object" || Array.isArray(next)) {
      cur[seg] = {}
    }
    cur = cur[seg] as Record<string, unknown>
  }
  cur[segments[segments.length - 1]] = value
}

function parsePathSegments(path: string): string[] {
  const segments: string[] = []
  const re = /[^.\[\]]+|\[(\d+|'[^']*'|"[^"]*")\]/g
  let m: RegExpExecArray | null
  while ((m = re.exec(path)) !== null) {
    if (m[1] !== undefined) {
      segments.push(m[1].replace(/^['"]|['"]$/g, ""))
    } else {
      segments.push(m[0])
    }
  }
  return segments
}

function stringifyMacroValue(val: unknown): string {
  if (val === undefined || val === null) return ""
  if (typeof val === "string") return val
  if (typeof val === "number" || typeof val === "boolean") return String(val)
  try {
    return JSON.stringify(val)
  } catch {
    return String(val)
  }
}

function parseScalarValue(raw: string): unknown {
  const trimmed = raw.trim()
  if (trimmed === "true") return true
  if (trimmed === "false") return false
  if (trimmed === "null") return null
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed)
    if (Number.isFinite(n)) return n
  }
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return raw
    }
  }
  return raw
}

/**
 * Evaluate SillyTavern dice roll syntax: `2d6+3`, `d20`, `1d100-5`, or `20` (== `1d20`).
 */
export function evaluateDiceRoll(
  expr: string,
  random: () => number = Math.random,
): number {
  const cleaned = expr.replace(/\s+/g, "").toLowerCase()
  if (!cleaned) return 0

  // Plain positive integer `N` => `1dN`
  if (/^\d+$/.test(cleaned)) {
    const sides = Math.max(1, Number(cleaned))
    return Math.floor(random() * sides) + 1
  }

  // Sum of signed terms: `2d6+1d4-2`
  const termRe = /([+-]?)(?:(\d*)d(\d+)|(\d+))/g
  let total = 0
  let matched = false
  let m: RegExpExecArray | null

  while ((m = termRe.exec(cleaned)) !== null) {
    if (!m[0]) break
    matched = true
    const sign = m[1] === "-" ? -1 : 1
    if (m[3] !== undefined) {
      const count = Math.min(1000, Math.max(1, m[2] ? Number(m[2]) : 1))
      const sides = Math.max(1, Number(m[3]))
      let subtotal = 0
      for (let i = 0; i < count; i++) {
        subtotal += Math.floor(random() * sides) + 1
      }
      total += sign * subtotal
    } else if (m[4] !== undefined) {
      total += sign * Number(m[4])
    }
  }

  return matched ? total : 0
}

function readVar(ctx: MacroContext, path: string): unknown {
  if (ctx.variables) {
    const val = ctx.variables.getVar(path)
    if (val !== undefined) return val
  }
  return getPathValue(ctx.localVars, path)
}

function readMessageVar(ctx: MacroContext, path: string): unknown {
  if (ctx.variables?.getMessageVar) {
    const val = ctx.variables.getMessageVar(path)
    if (val !== undefined) return val
  }
  return readVar(ctx, path)
}

function writeVar(
  ctx: MacroContext,
  mutations: VariableMutation[],
  path: string,
  value: unknown,
  op: VariableMutation["op"],
): void {
  if (ctx.variables?.setVar) {
    ctx.variables.setVar(path, value)
  }
  if (!ctx.localVars) {
    ctx.localVars = {}
  }
  setPathValue(ctx.localVars, path, value)
  mutations.push({ path, value, op })
}

/**
 * Evaluate SillyTavern macros in `text` (supporting nested macros up to 5 passes).
 */
export function evaluateMacros(
  text: string,
  ctx: MacroContext = {},
): MacroEvalResult {
  if (!text || !text.includes("{{")) {
    return { text, mutations: [] }
  }

  const mutations: VariableMutation[] = []
  const random = ctx.random ?? Math.random
  const now = ctx.now ?? new Date()

  let current = text

  // Strip comments `{{// ...}}` first
  current = current.replace(/\{\{\/\/[\s\S]*?\}\}/g, "")

  // Evaluate innermost `{{...}}` spans iteratively to handle nested macros
  const INNERMOST_MACRO_RE = /\{\{([^{}]+)\}\}/g
  const MAX_PASSES = 5

  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let changed = false
    const next = current.replace(
      INNERMOST_MACRO_RE,
      (fullMatch, rawInner: string) => {
        const inner = rawInner.trim()
        const lower = inner.toLowerCase()

        // Simple built-in identifiers
        if (lower === "char") {
          changed = true
          return ctx.char ?? ""
        }
        if (lower === "user") {
          changed = true
          return ctx.user ?? ""
        }
        if (lower === "persona") {
          changed = true
          return ctx.persona ?? ""
        }
        if (lower === "lastmessage") {
          changed = true
          return ctx.lastMessage ?? ""
        }
        if (lower === "lastusermessage") {
          changed = true
          return ctx.lastUserMessage ?? ""
        }
        if (lower === "lastcharmessage") {
          changed = true
          return ctx.lastCharMessage ?? ""
        }
        if (lower === "newline") {
          changed = true
          return "\n"
        }
        if (lower === "date") {
          changed = true
          return now.toISOString().slice(0, 10)
        }
        if (lower === "time") {
          changed = true
          return now.toISOString().slice(11, 16)
        }
        if (lower === "weekday") {
          changed = true
          const days = [
            "Sunday",
            "Monday",
            "Tuesday",
            "Wednesday",
            "Thursday",
            "Friday",
            "Saturday",
          ]
          return days[now.getDay()]
        }
        if (lower === "trim") {
          // Handled cleanly after loop
          return fullMatch
        }

        // `{{getvar::path}}` / `{{getglobalvar::path}}`
        const getVarMatch = inner.match(/^(?:getvar|getglobalvar)::([\s\S]+)$/i)
        if (getVarMatch) {
          changed = true
          const path = getVarMatch[1].trim()
          return stringifyMacroValue(readVar(ctx, path))
        }

        // `{{get_message_variable::path}}`
        const getMsgVarMatch = inner.match(/^get_message_variable::([\s\S]+)$/i)
        if (getMsgVarMatch) {
          changed = true
          const path = getMsgVarMatch[1].trim()
          return stringifyMacroValue(readMessageVar(ctx, path))
        }

        // `{{xbgetvar::namespace.field}}`
        const xbMatch = inner.match(/^xbgetvar::([\s\S]+)$/i)
        if (xbMatch) {
          changed = true
          const key = xbMatch[1].trim()
          if (ctx.variables?.getXbVar) {
            const val = ctx.variables.getXbVar(key)
            if (val !== undefined) return val
          }
          const fallback = readVar(ctx, key)
          return stringifyMacroValue(fallback)
        }

        // `{{setvar::path::value}}` / `{{setglobalvar::path::value}}`
        const setVarMatch = inner.match(
          /^(?:setvar|setglobalvar)::([^:]+)::([\s\S]*)$/i,
        )
        if (setVarMatch) {
          changed = true
          const path = setVarMatch[1].trim()
          const value = parseScalarValue(setVarMatch[2])
          writeVar(ctx, mutations, path, value, "set")
          return ""
        }

        // `{{addvar::path::delta}}`
        const addVarMatch = inner.match(
          /^(?:addvar|addglobalvar)::([^:]+)::([\s\S]*)$/i,
        )
        if (addVarMatch) {
          changed = true
          const path = addVarMatch[1].trim()
          const curVal = readVar(ctx, path)
          const deltaRaw = addVarMatch[2].trim()
          const curNum = Number(curVal ?? 0)
          const deltaNum = Number(deltaRaw)
          if (Number.isFinite(curNum) && Number.isFinite(deltaNum) && deltaRaw !== "") {
            writeVar(ctx, mutations, path, curNum + deltaNum, "add")
          } else {
            writeVar(
              ctx,
              mutations,
              path,
              `${stringifyMacroValue(curVal)}${deltaRaw}`,
              "add",
            )
          }
          return ""
        }

        // `{{incvar::path}}` / `{{decvar::path}}`
        const incDecMatch = inner.match(/^(incvar|decvar)::([\s\S]+)$/i)
        if (incDecMatch) {
          changed = true
          const isInc = incDecMatch[1].toLowerCase() === "incvar"
          const path = incDecMatch[2].trim()
          const curNum = Number(readVar(ctx, path) ?? 0)
          const nextNum = (Number.isFinite(curNum) ? curNum : 0) + (isInc ? 1 : -1)
          writeVar(ctx, mutations, path, nextNum, isInc ? "inc" : "dec")
          return String(nextNum)
        }

        // `{{roll:XdY+Z}}` or `{{roll::XdY+Z}}`
        const rollMatch = inner.match(/^roll::?([\s\S]+)$/i)
        if (rollMatch) {
          changed = true
          return String(evaluateDiceRoll(rollMatch[1], random))
        }

        // `{{random::a::b}}` / `{{random:a,b}}` / `{{pick::a::b}}`
        const randomMatch = inner.match(/^(?:random|pick)(::|:)([\s\S]+)$/i)
        if (randomMatch) {
          changed = true
          const sep = randomMatch[1] === "::" ? "::" : ","
          const choices = randomMatch[2]
            .split(sep)
            .map((s) => s.trim())
            .filter(Boolean)
          if (choices.length === 0) return ""
          const picked = choices[Math.floor(random() * choices.length)]
          return picked ?? ""
        }

        // Preserve unrecognized macro tokens intact
        return fullMatch
      },
    )

    current = next
    if (!changed) break
  }

  // Apply `{{trim}}` (strips adjacent whitespace around `{{trim}}`)
  if (current.includes("{{trim}}")) {
    current = current.replace(/[ \t\r\n]*\{\{trim\}\}[ \t\r\n]*/gi, "")
  }

  return { text: current, mutations }
}

// ---------------------------------------------------------------------------
// STscript Control-Flow Evaluator (Pipes, Variables, /if, /echo, /pass)
// ---------------------------------------------------------------------------

function splitPipeCommands(script: string): string[] {
  const parts: string[] = []
  let current = ""
  let braceDepth = 0
  let inQuote: string | null = null

  for (let i = 0; i < script.length; i++) {
    const ch = script[i]
    const next = script[i + 1]

    if (inQuote) {
      current += ch
      if (ch === "\\" && i + 1 < script.length) {
        current += script[++i]
      } else if (ch === inQuote) {
        inQuote = null
      }
      continue
    }

    if (ch === "{" && next === ":") {
      braceDepth++
      current += "{:"
      i++
      continue
    }
    if (ch === ":" && next === "}" && braceDepth > 0) {
      braceDepth--
      current += ":}"
      i++
      continue
    }

    if ((ch === '"' || ch === "'") && braceDepth === 0) {
      inQuote = ch
      current += ch
      continue
    }

    if (ch === "|" && braceDepth === 0) {
      const trimmed = current.trim()
      if (trimmed) parts.push(trimmed)
      current = ""
      continue
    }

    current += ch
  }

  const tail = current.trim()
  if (tail) parts.push(tail)
  return parts
}

interface ParsedSlashCommand {
  name: string
  namedArgs: Record<string, string>
  positional: string
  blocks: string[]
}

function parseSlashCommand(raw: string): ParsedSlashCommand {
  const trimmed = raw.trim()
  const cmdMatch = trimmed.match(/^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/)
  if (!cmdMatch) {
    return { name: "echo", namedArgs: {}, positional: trimmed, blocks: [] }
  }

  const name = cmdMatch[1].toLowerCase()
  const rest = (cmdMatch[2] ?? "").trim()
  const namedArgs: Record<string, string> = {}
  const blocks: string[] = []
  const positionalTokens: string[] = []

  let i = 0
  while (i < rest.length) {
    while (i < rest.length && /\s/.test(rest[i])) i++
    if (i >= rest.length) break

    // Closure block `{: ... :}`
    if (rest[i] === "{" && rest[i + 1] === ":") {
      const end = findClosingBlock(rest, i)
      blocks.push(rest.slice(i + 2, end).trim())
      i = end + 2
      continue
    }

    // Named argument `key=value` or `key={: ... :}` or `key="..."`
    const namedMatch = rest.slice(i).match(/^([a-zA-Z0-9_-]+)=/)
    if (namedMatch) {
      const argKey = namedMatch[1].toLowerCase()
      i += namedMatch[0].length
      if (rest[i] === "{" && rest[i + 1] === ":") {
        const end = findClosingBlock(rest, i)
        namedArgs[argKey] = rest.slice(i + 2, end).trim()
        i = end + 2
      } else if (rest[i] === '"' || rest[i] === "'") {
        const q = rest[i++]
        let val = ""
        while (i < rest.length && rest[i] !== q) {
          if (rest[i] === "\\" && i + 1 < rest.length) {
            val += rest[++i]
          } else {
            val += rest[i]
          }
          i++
        }
        i++ // skip closing quote
        namedArgs[argKey] = val
      } else {
        let val = ""
        while (i < rest.length && !/\s/.test(rest[i])) {
          val += rest[i++]
        }
        namedArgs[argKey] = val
      }
      continue
    }

    // Quoted or bare positional token
    if (rest[i] === '"' || rest[i] === "'") {
      const q = rest[i++]
      let val = ""
      while (i < rest.length && rest[i] !== q) {
        if (rest[i] === "\\" && i + 1 < rest.length) {
          val += rest[++i]
        } else {
          val += rest[i]
        }
        i++
      }
      i++
      positionalTokens.push(val)
    } else {
      let val = ""
      while (i < rest.length && !/\s/.test(rest[i])) {
        val += rest[i++]
      }
      positionalTokens.push(val)
    }
  }

  return {
    name,
    namedArgs,
    positional: positionalTokens.join(" "),
    blocks,
  }
}

function findClosingBlock(str: string, start: number): number {
  let depth = 0
  for (let i = start; i < str.length - 1; i++) {
    if (str[i] === "{" && str[i + 1] === ":") {
      depth++
      i++
    } else if (str[i] === ":" && str[i + 1] === "}") {
      depth--
      if (depth === 0) return i
      i++
    }
  }
  return str.length
}

function evaluateCondition(left: string, rule: string, right: string): boolean {
  const numL = Number(left)
  const numR = Number(right)
  const bothNumeric =
    left.trim() !== "" &&
    right.trim() !== "" &&
    Number.isFinite(numL) &&
    Number.isFinite(numR)

  switch (rule.toLowerCase()) {
    case "eq":
    case "==":
      return bothNumeric ? numL === numR : left === right
    case "neq":
    case "!=":
      return bothNumeric ? numL !== numR : left !== right
    case "gt":
    case ">":
      return bothNumeric ? numL > numR : left > right
    case "gte":
    case ">=":
      return bothNumeric ? numL >= numR : left >= right
    case "lt":
    case "<":
      return bothNumeric ? numL < numR : left < right
    case "lte":
    case "<=":
      return bothNumeric ? numL <= numR : left <= right
    case "in":
      return right.includes(left)
    case "nin":
      return !right.includes(left)
    default:
      return Boolean(left) && left !== "0" && left !== "false"
  }
}

/**
 * Evaluate a SillyTavern STscript pipe/control-flow snippet safely offline.
 * Supports `/setvar`, `/getvar`, `/addvar`, `/incvar`, `/decvar`, `/let`,
 * `/if ... {: then :} else={: else :}`, `/echo`, `/pass`, and `{{pipe}}`.
 */
export function evaluateStScript(
  script: string,
  ctx: MacroContext = {},
): StScriptResult {
  const localVars: Record<string, unknown> = { ...(ctx.localVars ?? {}) }
  const runtimeCtx: MacroContext = { ...ctx, localVars }
  const allMutations: VariableMutation[] = []
  let pipe = ""
  let executedCommands = 0

  const expandWithPipe = (input: string): string => {
    const withPipe = input.replace(/\{\{pipe\}\}/gi, pipe)
    const res = evaluateMacros(withPipe, runtimeCtx)
    allMutations.push(...res.mutations)
    return res.text
  }

  const runSequence = (seq: string): void => {
    const cmds = splitPipeCommands(seq)
    for (const rawCmd of cmds) {
      const cmd = parseSlashCommand(rawCmd)
      executedCommands++

      switch (cmd.name) {
        case "setvar":
        case "setglobalvar":
        case "let": {
          const key = expandWithPipe(cmd.namedArgs.key ?? "").trim()
          let targetKey = key
          let valueStr = cmd.positional
          if (!targetKey) {
            const sp = cmd.positional.indexOf(" ")
            if (sp > 0) {
              targetKey = expandWithPipe(cmd.positional.slice(0, sp)).trim()
              valueStr = cmd.positional.slice(sp + 1)
            } else {
              targetKey = expandWithPipe(cmd.positional).trim()
              valueStr = pipe
            }
          }
          const expandedVal = expandWithPipe(valueStr)
          const parsed = parseScalarValue(expandedVal)
          writeVar(runtimeCtx, allMutations, targetKey, parsed, "set")
          pipe = stringifyMacroValue(parsed)
          break
        }
        case "getvar":
        case "getglobalvar": {
          const key = expandWithPipe(
            cmd.namedArgs.key ?? cmd.positional,
          ).trim()
          pipe = stringifyMacroValue(readVar(runtimeCtx, key))
          break
        }
        case "addvar":
        case "addglobalvar": {
          const key = expandWithPipe(cmd.namedArgs.key ?? "").trim()
          const deltaStr = expandWithPipe(cmd.positional || pipe).trim()
          const curVal = readVar(runtimeCtx, key)
          const curNum = Number(curVal ?? 0)
          const deltaNum = Number(deltaStr)
          const nextVal =
            Number.isFinite(curNum) && Number.isFinite(deltaNum) && deltaStr !== ""
              ? curNum + deltaNum
              : `${stringifyMacroValue(curVal)}${deltaStr}`
          writeVar(runtimeCtx, allMutations, key, nextVal, "add")
          pipe = stringifyMacroValue(nextVal)
          break
        }
        case "incvar":
        case "decvar": {
          const key = expandWithPipe(
            cmd.namedArgs.key ?? cmd.positional,
          ).trim()
          const curNum = Number(readVar(runtimeCtx, key) ?? 0)
          const nextNum =
            (Number.isFinite(curNum) ? curNum : 0) +
            (cmd.name === "incvar" ? 1 : -1)
          writeVar(
            runtimeCtx,
            allMutations,
            key,
            nextNum,
            cmd.name === "incvar" ? "inc" : "dec",
          )
          pipe = String(nextNum)
          break
        }
        case "if": {
          const left = expandWithPipe(cmd.namedArgs.left ?? pipe)
          const rule = expandWithPipe(cmd.namedArgs.rule ?? "eq")
          const right = expandWithPipe(cmd.namedArgs.right ?? "")
          const matched = evaluateCondition(left, rule, right)
          if (matched && cmd.blocks[0]) {
            runSequence(cmd.blocks[0])
          } else if (!matched && cmd.namedArgs.else) {
            runSequence(cmd.namedArgs.else)
          }
          break
        }
        case "pass":
        case "echo": {
          pipe = expandWithPipe(cmd.positional || pipe)
          break
        }
        default: {
          // Unknown slash command: pass through macro-expanded positional text safely
          if (cmd.positional) {
            pipe = expandWithPipe(cmd.positional)
          }
        }
      }
    }
  }

  runSequence(script)

  return {
    output: pipe,
    mutations: allMutations,
    variables: localVars,
    executedCommands,
  }
}
