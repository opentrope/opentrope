// OpenTrope — @opentrope/tui-story tests: HTML/iframe & status block degrader
import { describe, expect, test } from "bun:test"
import {
  containsRichOrStatusMarkup,
  decodeHtmlEntities,
  degradeRichTextForTerminal,
  degradeValuePreview,
  parseStatusBlockFields,
} from "../src/degrader"

describe("degrader: HTML/iframe and ===【...】=== terminal degradation", () => {
  test("decodes named, decimal, and hex HTML entities", () => {
    expect(decodeHtmlEntities("A&nbsp;&amp;&nbsp;&lt;B&gt; &quot;C&quot; &#39;D&#39; &#x2605;")).toBe(
      `A & <B> "C" 'D' ★`,
    )
  })

  test("folds <style>, <script>, and <iframe> cleanly in tavern mode while preserving prose", () => {
    const raw = [
      "<style>.card { color: red; } .box { display: flex; }</style>",
      "<p>夜雨敲打着青云峰的檐角，林尘收剑入鞘。</p>",
      '<iframe title="角色属性面板" srcdoc="<div>HP: 95</div>">fallback</iframe>',
      "<script>window.parent.postMessage({ type: 'ping' }, '*');\nconsole.log('hi');</script>",
      "<!-- internal card comment -->",
      "<div>远处传来一声鹤鸣。<br/>山门大开。</div>",
    ].join("\n")

    const result = degradeRichTextForTerminal(raw, { mode: "tavern" })
    expect(result.hadRichContent).toBe(true)
    expect(result.strippedCounts.style).toBe(1)
    expect(result.strippedCounts.script).toBe(1)
    expect(result.strippedCounts.iframe).toBe(1)
    expect(result.strippedCounts.comments).toBe(1)
    expect(result.strippedCounts.htmlTags).toBeGreaterThan(0)

    expect(result.text).toContain("夜雨敲打着青云峰的檐角，林尘收剑入鞘。")
    expect(result.text).toContain("远处传来一声鹤鸣。")
    expect(result.text).toContain("山门大开。")
    expect(result.text).not.toContain("<style")
    expect(result.text).not.toContain("<script")
    expect(result.text).not.toContain("<iframe")
    expect(result.text).not.toContain("postMessage")
    expect(result.text).toContain("[Folded:HTML Card/iframe")
    expect(result.text).toContain("角色属性面板")
    expect(result.text).toContain("[Folded:Script")

    const zhResult = degradeRichTextForTerminal(raw, { mode: "tavern", locale: "zh" })
    expect(zhResult.text).toContain("[折叠:HTML 卡片/iframe")
    expect(zhResult.text).toContain("[折叠:前端脚本")
  })

  test("strips status blocks and fold markers completely in write mode for clean manuscript prose", () => {
    const raw = [
      "林尘踏过残雪，抬头望向山巅。",
      "",
      "===【状态面板】===",
      "时间：大雪初霁",
      "地点：青云峰山门",
      "境界：筑基中期 | 灵石：120",
      "==================",
      "",
      '<iframe src="https://example.invalid/widget"></iframe>',
      "剑锋微微震颤。",
    ].join("\n")

    const writeResult = degradeRichTextForTerminal(raw, { mode: "write" })
    expect(writeResult.text).toBe("林尘踏过残雪，抬头望向山巅。\n\n剑锋微微震颤。")
    expect(writeResult.statusBlocks).toHaveLength(1)
    expect(writeResult.statusBlocks[0].title).toBe("状态面板")
    expect(writeResult.statusBlocks[0].fields).toEqual([
      { key: "时间", value: "大雪初霁" },
      { key: "地点", value: "青云峰山门" },
      { key: "境界", value: "筑基中期" },
      { key: "灵石", value: "120" },
    ])
    expect(writeResult.strippedCounts.statusPanels).toBe(1)
    expect(writeResult.strippedCounts.iframe).toBe(1)
  })

  test("folds <details><summary> blocks and parses key-value pairs", () => {
    const raw = "<details><summary>人物羁绊</summary><p>苏婉：信赖度 78<br/>沈默：敌意 40</p></details>\n正文继续。"
    const result = degradeRichTextForTerminal(raw, { mode: "tavern" })
    expect(result.foldedBlocks).toHaveLength(1)
    expect(result.foldedBlocks[0].kind).toBe("details")
    expect(result.foldedBlocks[0].title).toBe("人物羁绊")
    expect(result.foldedBlocks[0].fields).toEqual([
      { key: "苏婉", value: "信赖度 78" },
      { key: "沈默", value: "敌意 40" },
    ])
    expect(result.text).toContain("[Folded:人物羁绊")
    expect(result.text).toContain("正文继续。")
  })

  test("parses pipe-separated and bullet-prefixed status fields", () => {
    const fields = parseStatusBlockFields("• 气血：88/100 | 内力：60/100\n- 地点：长安西市")
    expect(fields).toEqual([
      { key: "气血", value: "88/100" },
      { key: "内力", value: "60/100" },
      { key: "地点", value: "长安西市" },
    ])
  })

  test("degradeValuePreview produces clean single-line cell preview for rich variable strings", () => {
    const preview = degradeValuePreview(
      "<style>body{margin:0}</style><iframe title='状态卡'></iframe>",
      40,
    )
    expect(preview.hadRichContent).toBe(true)
    expect(preview.foldedCount).toBe(2)
    expect(preview.preview).toContain("状态卡")
    expect(preview.preview).not.toContain("<iframe")
    expect(containsRichOrStatusMarkup("纯文本无标记")).toBe(false)
    expect(containsRichOrStatusMarkup("===【面板】===")).toBe(true)
  })
})
