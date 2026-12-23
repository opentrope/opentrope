import type { JsonPatchOperationDto } from "@opencode/client/opentrope"
import { Option, Schema } from "effect"

/**
 * Strict offline Content-Security-Policy for Tavern HTML cards.
 * Blocks all network requests (`connect-src 'none'`), nested frames, form posts, and `<base>` overrides.
 */
export const TAVERN_SANDBOX_CSP =
  "default-src 'none'; connect-src 'none'; img-src data: blob:; media-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; frame-src 'none'; base-uri 'none'"

/**
 * Sandbox attribute value for the `<iframe />`.
 * NEVER includes `allow-same-origin` so the card executes in an opaque origin isolated from `oc://renderer`
 * and Electron main never injects sidecar `Authorization` headers into subframe requests.
 */
export const TAVERN_SANDBOX_ATTR = "allow-scripts"

export const SANDBOX_MIN_HEIGHT = 40

export const SANDBOX_MAX_HEIGHT = 1200

export const SANDBOX_DEFAULT_HEIGHT = 200

export const SANDBOX_MAX_PAYLOAD_BYTES = 32_768

export const SANDBOX_MAX_TEXT_LENGTH = 8_000

export const SANDBOX_MAX_PATCH_OPS = 50

export const SANDBOX_SEND_REPLY_COOLDOWN_MS = 1_500

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"])

const HOSTILE_META_RE =
  /<meta\b[^>]*\bhttp-equiv\s*=\s*(?:"(?:content-security-policy|refresh)"|'(?:content-security-policy|refresh)'|(?:content-security-policy|refresh)\b)[^>]*>/gi

const BASE_TAG_RE = /<base\b[^>]*>/gi

export interface SandboxInitialState {
  readonly variables: Readonly<Record<string, Schema.Json>>
  readonly characterName?: string
  readonly floorIndex?: number
  readonly branchName?: string
  readonly mode?: string
  readonly theme?: "light" | "dark"
}

export type SandboxActionMessage =
  | { readonly action: "opentrope:resize"; readonly height: number }
  | { readonly action: "opentrope:fill_input"; readonly text: string }
  | { readonly action: "opentrope:send_reply"; readonly text: string }
  | { readonly action: "opentrope:patch_variables"; readonly operations: readonly JsonPatchOperationDto[] }

export type SandboxParseResult =
  | { readonly ok: true; readonly message: SandboxActionMessage }
  | { readonly ok: false; readonly reason: string }

export interface SandboxRateLimiter {
  allow(): boolean
  reset(): void
}

const ResizeSchema = Schema.Struct({
  action: Schema.Literal("opentrope:resize"),
  height: Schema.Finite,
})

const FillInputSchema = Schema.Struct({
  action: Schema.Literal("opentrope:fill_input"),
  text: Schema.String,
})

const SendReplySchema = Schema.Struct({
  action: Schema.Literal("opentrope:send_reply"),
  text: Schema.String,
})

const PatchOpSchema = Schema.Struct({
  op: Schema.Literals(["add", "remove", "replace", "move", "copy", "test"]),
  path: Schema.String,
  value: Schema.optionalKey(Schema.Json),
  from: Schema.optionalKey(Schema.String),
})

const PatchVariablesSchema = Schema.Struct({
  action: Schema.Literal("opentrope:patch_variables"),
  operations: Schema.Array(PatchOpSchema),
})

const EnvelopeSchema = Schema.Struct({
  action: Schema.String,
})

const decodeEnvelope = Schema.decodeUnknownOption(EnvelopeSchema)

const decodeResize = Schema.decodeUnknownOption(ResizeSchema)

const decodeFillInput = Schema.decodeUnknownOption(FillInputSchema)

const decodeSendReply = Schema.decodeUnknownOption(SendReplySchema)

const decodePatchVariables = Schema.decodeUnknownOption(PatchVariablesSchema)

const isJsonObject = Schema.is(Schema.Record(Schema.String, Schema.Json))

const isNonNullRecord = Schema.is(Schema.Record(Schema.String, Schema.Unknown))

/**
 * Strips hostile `<meta http-equiv="content-security-policy|refresh">` and `<base>` tags
 * from untrusted card HTML before embedding inside `srcdoc`.
 */
export function stripHostileHtmlTags(rawHtml: string): string {
  return rawHtml.replace(HOSTILE_META_RE, "").replace(BASE_TAG_RE, "")
}

/**
 * Escapes `<`, `>`, `&`, U+2028, and U+2029 so embedded JSON can never close a `<script>` tag.
 */
export function serializeSafeInlineJson(value: Schema.Json): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029")
}

function sanitizeJsonValue(value: Schema.Json): Schema.Json {
  if (Array.isArray(value)) return value.map(sanitizeJsonValue)

  if (!isJsonObject(value)) return value

  const clean: Record<string, Schema.Json> = {}

  for (const [key, entry] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key)) continue
    clean[key] = sanitizeJsonValue(entry)
  }

  return clean
}

function buildBridgeScript(initialState: SandboxInitialState): string {
  const payload: Schema.Json = {
    variables: sanitizeJsonValue(initialState.variables),
    characterName: initialState.characterName ?? "",
    floorIndex: initialState.floorIndex ?? 0,
    branchName: initialState.branchName ?? "main",
    mode: initialState.mode ?? "tavern",
  }

  const serialized = serializeSafeInlineJson(payload)

  return `(function(){
"use strict";
function deepFreeze(v){if(!v||typeof v!=="object")return v;Object.freeze(v);var k=Object.keys(v);for(var i=0;i<k.length;i++){deepFreeze(v[k[i]]);}return v;}
var state=deepFreeze(${serialized});
var forbidden={"__proto__":true,"constructor":true,"prototype":true};
function getVar(path){
  if(typeof path!=="string"||!path)return undefined;
  var segs=path.charAt(0)==="/"?path.slice(1).split("/"):path.split(".");
  var cur=state.variables;
  for(var i=0;i<segs.length;i++){
    var seg=segs[i].replace(/~1/g,"/").replace(/~0/g,"~");
    if(!seg||forbidden[seg]||cur===null||cur===undefined||typeof cur!=="object")return undefined;
    if(!Object.prototype.hasOwnProperty.call(cur,seg))return undefined;
    cur=cur[seg];
  }
  return cur;
}
function post(msg){try{window.parent.postMessage(msg,"*");}catch(_){}}
window.OpenTrope=Object.freeze({
  state:state,
  getVar:getVar,
  fillInput:function(text){post({action:"opentrope:fill_input",text:String(text===undefined||text===null?"":text)});},
  sendReply:function(text){post({action:"opentrope:send_reply",text:String(text===undefined||text===null?"":text)});},
  patchVariables:function(operations){post({action:"opentrope:patch_variables",operations:Array.isArray(operations)?operations:[]});}
});
function reportHeight(){
  var body=document.body;
  var doc=document.documentElement;
  var h=Math.max(body?body.scrollHeight:0,doc?doc.scrollHeight:0);
  if(h>0)post({action:"opentrope:resize",height:h});
}
window.addEventListener("load",reportHeight);
document.addEventListener("DOMContentLoaded",function(){
  reportHeight();
  if(typeof ResizeObserver==="function"&&document.body){
    new ResizeObserver(reportHeight).observe(document.body);
  }
});
})();`
}

/**
 * Wraps untrusted Tavern HTML in a strict offline-CSP `srcdoc` document with the read-only
 * `window.OpenTrope` bridge injected ahead of card scripts.
 */
export function buildSandboxedSrcdoc(rawHtml: string, initialState: SandboxInitialState): string {
  const sanitizedHtml = stripHostileHtmlTags(rawHtml)
  const themeClass = initialState.theme === "light" ? "ot-light" : "ot-dark"

  const baseStyle =
    initialState.theme === "light"
      ? "html,body{margin:0;padding:8px;background:#ffffff;color:#1b1d22;font-family:sans-serif;font-size:13px;line-height:1.5;box-sizing:border-box;overflow-x:hidden;}"
      : "html,body{margin:0;padding:8px;background:#16181d;color:#e6e8ee;font-family:sans-serif;font-size:13px;line-height:1.5;box-sizing:border-box;overflow-x:hidden;}"

  return [
    "<!doctype html>",
    `<html class="${themeClass}">`,
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${TAVERN_SANDBOX_CSP}">`,
    `<style>${baseStyle}</style>`,
    `<script>${buildBridgeScript(initialState)}</script>`,
    "</head>",
    "<body>",
    sanitizedHtml,
    "</body>",
    "</html>",
  ].join("")
}

/**
 * Verifies that a `MessageEvent` originated from the exact sandboxed iframe's `contentWindow`.
 */
export function verifySandboxEventSource(
  eventSource: MessageEventSource | null,
  iframeWindow: Window | null,
): boolean {
  return iframeWindow !== null && eventSource === iframeWindow
}

function hasForbiddenObjectKeys(value: Schema.Json, depth = 0): boolean {
  if (depth > 20) return false

  if (Array.isArray(value)) return value.some((item) => hasForbiddenObjectKeys(item, depth + 1))

  if (!isJsonObject(value)) return false

  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) return true

    const descriptor = Object.getOwnPropertyDescriptor(value, key)

    if (descriptor && hasForbiddenObjectKeys(descriptor.value, depth + 1)) return true
  }

  return false
}

function hasForbiddenRawKey(raw: string): boolean {
  return /"(?:__proto__|constructor|prototype)"\s*:/i.test(raw)
}

function isSafeJsonPointer(pointer: string): boolean {
  if (!pointer.startsWith("/") || pointer.length > 512) return false

  const segments = pointer.slice(1).split("/")

  return segments.every((segment) => {
    const decoded = segment.replace(/~1/g, "/").replace(/~0/g, "~")

    return !FORBIDDEN_KEYS.has(decoded)
  })
}

/**
 * Strictly validates an untrusted `postMessage` payload from the Tavern HTML sandbox.
 * Enforces max payload size, prototype-pollution key rejection, strict action allowlist,
 * bounded resize heights (`40..1200`), non-empty bounded strings, and RFC 6902 patch validation.
 */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- SAFETY: MessageEvent.data is untrusted wire input validated here via Effect Schema.
export function parseSandboxMessage(raw: unknown): SandboxParseResult {
  if (!isNonNullRecord(raw) || Array.isArray(raw)) {
    return { ok: false, reason: "invalid_payload" }
  }

  let serialized: string

  try {
    serialized = JSON.stringify(raw)
  } catch {
    return { ok: false, reason: "unserializable_payload" }
  }

  if (new TextEncoder().encode(serialized).byteLength > SANDBOX_MAX_PAYLOAD_BYTES) {
    return { ok: false, reason: "payload_too_large" }
  }

  if (hasForbiddenRawKey(serialized)) {
    return { ok: false, reason: "forbidden_key" }
  }

  const envelope = Option.getOrUndefined(decodeEnvelope(raw))

  if (!envelope) return { ok: false, reason: "missing_action" }

  if (envelope.action === "opentrope:resize") {
    const parsed = Option.getOrUndefined(decodeResize(raw))

    if (!parsed) return { ok: false, reason: "invalid_resize" }

    const clamped = Math.min(Math.max(Math.ceil(parsed.height), SANDBOX_MIN_HEIGHT), SANDBOX_MAX_HEIGHT)

    return { ok: true, message: { action: "opentrope:resize", height: clamped } }
  }

  if (envelope.action === "opentrope:fill_input") {
    const parsed = Option.getOrUndefined(decodeFillInput(raw))

    if (!parsed || parsed.text.length === 0 || parsed.text.length > SANDBOX_MAX_TEXT_LENGTH) {
      return { ok: false, reason: "invalid_fill_input" }
    }

    return { ok: true, message: { action: "opentrope:fill_input", text: parsed.text } }
  }

  if (envelope.action === "opentrope:send_reply") {
    const parsed = Option.getOrUndefined(decodeSendReply(raw))

    if (!parsed) return { ok: false, reason: "invalid_send_reply" }

    const trimmed = parsed.text.trim()

    if (trimmed.length === 0 || trimmed.length > SANDBOX_MAX_TEXT_LENGTH) {
      return { ok: false, reason: "invalid_send_reply" }
    }

    return { ok: true, message: { action: "opentrope:send_reply", text: trimmed } }
  }

  if (envelope.action === "opentrope:patch_variables") {
    const parsed = Option.getOrUndefined(decodePatchVariables(raw))

    if (!parsed || parsed.operations.length === 0 || parsed.operations.length > SANDBOX_MAX_PATCH_OPS) {
      return { ok: false, reason: "invalid_patch_operations" }
    }

    for (const op of parsed.operations) {
      if (!isSafeJsonPointer(op.path)) return { ok: false, reason: "invalid_patch_path" }

      if ((op.op === "move" || op.op === "copy") && (!op.from || !isSafeJsonPointer(op.from))) {
        return { ok: false, reason: "invalid_patch_from" }
      }

      if ((op.op === "add" || op.op === "replace" || op.op === "test") && op.value === undefined) {
        return { ok: false, reason: "missing_patch_value" }
      }

      if (op.value !== undefined && hasForbiddenObjectKeys(op.value)) {
        return { ok: false, reason: "forbidden_key" }
      }
    }

    return { ok: true, message: { action: "opentrope:patch_variables", operations: parsed.operations } }
  }

  return { ok: false, reason: "unknown_action" }
}

export function createSendReplyRateLimiter(cooldownMs = SANDBOX_SEND_REPLY_COOLDOWN_MS): SandboxRateLimiter {
  let lastSentAt = -Infinity

  return {
    allow() {
      const current = Date.now()

      if (current - lastSentAt < cooldownMs) return false
      lastSentAt = current

      return true
    },
    reset() {
      lastSentAt = -Infinity
    },
  }
}

const FENCED_HTML_RE = /```(?:tavern-html|st-html|html)\s*\r?\n([\s\S]*?)```/i

const STANDALONE_HTML_RE =
  /<(?:style|div|table|section|article|details|aside|header)\b[\s\S]*<\/(?:style|div|table|section|article|details|aside|header)>/i

/**
 * Extracts a renderable HTML block from a floor message's output when present (either fenced
 * `html`/`tavern-html`/`st-html` or a standalone HTML widget block).
 */
export function extractHtmlFromFloorOutput(text: string): string | undefined {
  const fenced = FENCED_HTML_RE.exec(text)

  if (fenced?.[1]?.trim()) return fenced[1].trim()

  const inline = STANDALONE_HTML_RE.exec(text)

  if (inline?.[0]?.trim()) return inline[0].trim()

  return undefined
}
