import { afterEach, describe, expect, setSystemTime, test } from "bun:test"
import {
  buildSandboxedSrcdoc,
  createSendReplyRateLimiter,
  extractHtmlFromFloorOutput,
  parseSandboxMessage,
  SANDBOX_MAX_HEIGHT,
  SANDBOX_MAX_PAYLOAD_BYTES,
  SANDBOX_MIN_HEIGHT,
  stripHostileHtmlTags,
  TAVERN_SANDBOX_ATTR,
  TAVERN_SANDBOX_CSP,
  verifySandboxEventSource,
} from "../src/story/csp-bridge"

describe("story CSP sandbox srcdoc builder", () => {
  test("never grants allow-same-origin on the iframe sandbox attribute", () => {
    expect(TAVERN_SANDBOX_ATTR).toBe("allow-scripts")
    expect(TAVERN_SANDBOX_ATTR.includes("allow-same-origin")).toBe(false)
  })

  test("injects strict offline CSP ahead of card markup and strips hostile meta/base tags", () => {
    const hostile = [
      '<base href="https://evil.example/">',
      '<meta http-equiv="refresh" content="0;url=https://evil.example/">',
      "<meta http-equiv='Content-Security-Policy' content=\"default-src *\">",
      "<div class='card'>Status Panel</div>",
    ].join("\n")

    const srcdoc = buildSandboxedSrcdoc(hostile, {
      variables: { hp: 90, hero: "Lin" },
      characterName: "Aria",
      floorIndex: 4,
      branchName: "main",
      mode: "tavern",
      theme: "dark",
    })

    const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${TAVERN_SANDBOX_CSP}">`

    expect(srcdoc.indexOf(cspMeta)).toBeGreaterThan(-1)
    expect(srcdoc.indexOf(cspMeta)).toBeLessThan(srcdoc.indexOf("<script>"))
    expect(srcdoc.indexOf(cspMeta)).toBeLessThan(srcdoc.indexOf("Status Panel"))
    expect(srcdoc).not.toContain("<base")
    expect(srcdoc).not.toContain('http-equiv="refresh"')
    expect(srcdoc).not.toContain("default-src *")
    expect(TAVERN_SANDBOX_CSP).toContain("default-src 'none'")
    expect(TAVERN_SANDBOX_CSP).toContain("connect-src 'none'")
    expect(TAVERN_SANDBOX_CSP).toContain("form-action 'none'")
    expect(TAVERN_SANDBOX_CSP).toContain("frame-src 'none'")
    expect(TAVERN_SANDBOX_CSP).toContain("base-uri 'none'")
  })

  test("escapes </script> sequences inside initial variables so card state cannot break out of bridge script", () => {
    const srcdoc = buildSandboxedSrcdoc("<p>Safe</p>", {
      variables: {
        note: "</script><script>alert(1)</script>",
        nested: { tag: "<!-- break -->" },
      },
      characterName: "</script><b>evil</b>",
    })

    expect(srcdoc).not.toContain("</script><script>alert(1)</script>")
    expect(srcdoc).toContain("\\u003c/script\\u003e\\u003cscript\\u003ealert(1)\\u003c/script\\u003e")
    expect(srcdoc).toContain("window.OpenTrope=Object.freeze(")
    expect(srcdoc).toContain("deepFreeze(")
  })

  test("stripHostileHtmlTags removes unquoted and multiline meta refresh/CSP and base tags", () => {
    const stripped = stripHostileHtmlTags(
      `<META\n  http-equiv=refresh content="1; url=https://a.test"><BASE target="_top"><p>keep</p>`,
    )

    expect(stripped).toBe("<p>keep</p>")
  })

  test("extractHtmlFromFloorOutput detects fenced tavern-html/html and standalone HTML blocks", () => {
    expect(extractHtmlFromFloorOutput("Hello\n```tavern-html\n<div>HP: 10</div>\n```")).toBe("<div>HP: 10</div>")
    expect(extractHtmlFromFloorOutput("Prose\n<style>.x{}</style><div class='x'>Card</div>")).toBe(
      "<style>.x{}</style><div class='x'>Card</div>",
    )
    expect(extractHtmlFromFloorOutput("Plain narrative text without HTML")).toBeUndefined()
  })
})

describe("story CSP sandbox postMessage validator", () => {
  afterEach(() => {
    setSystemTime()
  })

  test("accepts valid resize and clamps height to [40, 1200]", () => {
    expect(parseSandboxMessage({ action: "opentrope:resize", height: 10 })).toEqual({
      ok: true,
      message: { action: "opentrope:resize", height: SANDBOX_MIN_HEIGHT },
    })
    expect(parseSandboxMessage({ action: "opentrope:resize", height: 420.2 })).toEqual({
      ok: true,
      message: { action: "opentrope:resize", height: 421 },
    })
    expect(parseSandboxMessage({ action: "opentrope:resize", height: 99999 })).toEqual({
      ok: true,
      message: { action: "opentrope:resize", height: SANDBOX_MAX_HEIGHT },
    })
  })

  test("accepts valid fill_input, send_reply, and patch_variables messages", () => {
    expect(parseSandboxMessage({ action: "opentrope:fill_input", text: "Open the door" })).toEqual({
      ok: true,
      message: { action: "opentrope:fill_input", text: "Open the door" },
    })

    expect(parseSandboxMessage({ action: "opentrope:send_reply", text: "  Inspect the altar  " })).toEqual({
      ok: true,
      message: { action: "opentrope:send_reply", text: "Inspect the altar" },
    })

    const patchResult = parseSandboxMessage({
      action: "opentrope:patch_variables",
      operations: [
        { op: "replace", path: "/hero/hp", value: 85 },
        { op: "remove", path: "/hero/debuff" },
      ],
    })

    expect(patchResult.ok).toBe(true)

    if (patchResult.ok && patchResult.message.action === "opentrope:patch_variables") {
      expect(patchResult.message.operations).toHaveLength(2)
    }
  })

  test("rejects unknown actions, malformed patches, oversized payloads, and prototype pollution keys", () => {
    expect(parseSandboxMessage({ action: "opentrope:exec_shell", cmd: "rm -rf" }).ok).toBe(false)
    expect(parseSandboxMessage({ action: "opentrope:send_reply", text: "   " }).ok).toBe(false)
    expect(parseSandboxMessage({ action: "opentrope:fill_input", text: "" }).ok).toBe(false)
    expect(parseSandboxMessage({ action: "opentrope:resize", height: Number.NaN }).ok).toBe(false)

    // Missing leading slash in JSON pointer
    expect(
      parseSandboxMessage({
        action: "opentrope:patch_variables",
        operations: [{ op: "replace", path: "hero/hp", value: 1 }],
      }).ok,
    ).toBe(false)

    // Missing value for add/replace
    expect(
      parseSandboxMessage({
        action: "opentrope:patch_variables",
        operations: [{ op: "add", path: "/hero/hp" }],
      }).ok,
    ).toBe(false)

    // Prototype pollution in JSON pointer path
    expect(
      parseSandboxMessage({
        action: "opentrope:patch_variables",
        operations: [{ op: "replace", path: "/__proto__/polluted", value: true }],
      }).ok,
    ).toBe(false)

    expect(
      parseSandboxMessage({
        action: "opentrope:patch_variables",
        operations: [{ op: "replace", path: "/constructor/prototype/polluted", value: true }],
      }).ok,
    ).toBe(false)

    // Prototype pollution inside nested patch value
    const poisoned = JSON.parse(
      '{"action":"opentrope:patch_variables","operations":[{"op":"add","path":"/a","value":{"__proto__":{"x":1}}}]}',
    )

    expect(parseSandboxMessage(poisoned).ok).toBe(false)

    // Oversized payload
    const huge = "x".repeat(SANDBOX_MAX_PAYLOAD_BYTES + 100)
    expect(parseSandboxMessage({ action: "opentrope:fill_input", text: huge }).ok).toBe(false)
  })

  test("verifies exact iframe contentWindow source identity", () => {
    const frameA = document.createElement("iframe")
    const frameB = document.createElement("iframe")

    document.body.appendChild(frameA)
    document.body.appendChild(frameB)

    const winA = frameA.contentWindow
    const winB = frameB.contentWindow

    expect(winA).not.toBeNull()
    expect(winB).not.toBeNull()
    expect(verifySandboxEventSource(winA, winA)).toBe(true)
    expect(verifySandboxEventSource(winB, winA)).toBe(false)
    expect(verifySandboxEventSource(null, winA)).toBe(false)
    expect(verifySandboxEventSource(winA, null)).toBe(false)

    frameA.remove()
    frameB.remove()
  })

  test("rate-limits rapid send_reply actions deterministically", () => {
    setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
    const limiter = createSendReplyRateLimiter(1500)

    expect(limiter.allow()).toBe(true)
    expect(limiter.allow()).toBe(false)

    setSystemTime(new Date("2026-01-01T00:00:01.000Z"))
    expect(limiter.allow()).toBe(false)

    setSystemTime(new Date("2026-01-01T00:00:01.500Z"))
    expect(limiter.allow()).toBe(true)
  })
})
