/**
 * @opentrope/story-core — Deterministic AI-Pattern, Banned-Words & Degeneration Detector
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * TypeScript implementation synced with `zenstory-ai/oh-story` (MIT) v0.14.0+:
 * `ai-patterns-long.js`, `ai-patterns-short.js`, `check-ai-patterns.js`,
 * `check-degeneration.js`, `style-whitelist.js`, `banned-words.md`, and `signal-index.md`.
 * Returns structured findings with 1-based line/column and 0-based character offset
 * plus severity, signal-index classification, and mechanical/semantic review class.
 */

import fs from "node:fs"
import path from "node:path"

export type AiPatternSeverity = "blocking" | "review_required" | "advisory"
export type AiPatternReviewClass = "mechanical" | "semantic"
export type AiPatternMode = "long" | "short"
export type AiPatternModeOption = AiPatternMode | "auto"
export type AiPatternCategory = "tier1_rhetoric" | "tier2_density" | "cliche" | "prose_rhythm" | "degeneration"
export type SignalIndexTier = "tier1A_template" | "tier1B_contextual" | "tier2_density" | "rhythm_structure" | "degeneration"

export type AiPatternType =
  | "not-is-comparison"
  | "reverse-not-is"
  | "voice-contrast"
  | "calm-simile"
  | "negation-parade"
  | "trailer-ending"
  | "trailer-summary"
  | "em-dash"
  | "long-paragraph"
  | "period-stutter"
  | "micro-action-tic"
  | "negation-pair-tic"
  | "cliche-density-tic"
  | "stock-reaction-tic"
  | "action-list-tic"
  | "abstract-summary-tic"
  | "metaphor-density-tic"
  | "reasoning-chain-tic"
  | "system-notice-formality-tic"
  | "overcompressed-prose-tic"
  | "low-connective-density-tic"
  | "idle-prop-decoration-tic"
  | "quote-emphasis-tic"
  | "formulaic-parallelism"
  | "ellipsis-density-tic"
  | "exclamation-density-tic"
  | "dramatic-cliche-tic"
  | "romance-cliche-tic"
  | "short-plastic-reaction-tic"
  | "staccato-paragraph-tic"
  | "dialectic-hedging-tic"
  | "ai-stock-name-cluster"
  | "verbatim-repeat"
  | "near-repeat"
  | "truncated"
  | "placeholder-leak"
  | "markdown-leak"
  | "censored-pinyin-leak"
  | "author-meta-header"
  | "meta-leak"

export interface AiPatternFinding {
  line: number
  column: number
  offset: number
  type: AiPatternType
  category: AiPatternCategory
  severity: AiPatternSeverity
  review: AiPatternReviewClass
  message: string
  excerpt: string
  exempted?: string
}

export interface AiPatternOptions {
  /** Story format mode ("long" | "short" | "auto"). Auto-inferred when omitted. */
  mode?: AiPatternModeOption
  /** Alias for `mode` ("long" | "short") for callers using book format terminology. */
  format?: AiPatternMode
  whitelist?: string[]
  respectSkip?: boolean
  includeDegeneration?: boolean
}

export interface AiPatternReport {
  mode: AiPatternMode
  totalChars: number
  narrativeChars: number
  /** Number of closed `【...】` status/system panels (single-line or multi-line) masked during scanning. */
  panelCount: number
  findings: AiPatternFinding[]
  counts: {
    blocking: number
    review_required: number
    advisory: number
    total: number
  }
  passed: boolean
  needsReview: boolean
  exemptedBySkipMarker: boolean
}

export interface SignalIndexEntry {
  tier: SignalIndexTier
  review: AiPatternReviewClass
  highPriority: boolean
  guidance: string
}

export const AI_PATTERN_REVIEW_CLASSES: Readonly<Record<AiPatternType, AiPatternReviewClass>> = Object.freeze({
  "not-is-comparison": "mechanical",
  "reverse-not-is": "mechanical",
  "voice-contrast": "mechanical",
  "calm-simile": "mechanical",
  "negation-parade": "mechanical",
  "trailer-ending": "mechanical",
  "trailer-summary": "mechanical",
  "em-dash": "mechanical",
  "long-paragraph": "mechanical",
  "period-stutter": "mechanical",
  "micro-action-tic": "mechanical",
  "negation-pair-tic": "semantic",
  "cliche-density-tic": "mechanical",
  "stock-reaction-tic": "semantic",
  "action-list-tic": "semantic",
  "abstract-summary-tic": "semantic",
  "metaphor-density-tic": "semantic",
  "reasoning-chain-tic": "semantic",
  "system-notice-formality-tic": "semantic",
  "overcompressed-prose-tic": "semantic",
  "low-connective-density-tic": "semantic",
  "idle-prop-decoration-tic": "semantic",
  "quote-emphasis-tic": "semantic",
  "formulaic-parallelism": "semantic",
  "ellipsis-density-tic": "semantic",
  "exclamation-density-tic": "semantic",
  "dramatic-cliche-tic": "semantic",
  "romance-cliche-tic": "semantic",
  "short-plastic-reaction-tic": "semantic",
  "staccato-paragraph-tic": "semantic",
  "dialectic-hedging-tic": "semantic",
  "ai-stock-name-cluster": "semantic",
  "verbatim-repeat": "mechanical",
  "near-repeat": "semantic",
  truncated: "mechanical",
  "placeholder-leak": "mechanical",
  "markdown-leak": "mechanical",
  "censored-pinyin-leak": "mechanical",
  "author-meta-header": "mechanical",
  "meta-leak": "mechanical",
})

/**
 * Signal semantic guidance aligned with oh-story v0.14.0+ `signal-index.md` & `banned-words.md`.
 */
export const AI_PATTERN_SIGNAL_INDEX: Readonly<Record<AiPatternType, SignalIndexEntry>> = Object.freeze({
  "not-is-comparison": {
    tier: "tier1B_contextual",
    review: "mechanical",
    highPriority: true,
    guidance: "无靶子否定铺垫；明确纠错/辩解可留，密集连刷直写后项。",
  },
  "reverse-not-is": {
    tier: "tier1B_contextual",
    review: "mechanical",
    highPriority: true,
    guidance: "反序否定翻转；无明确靶子时删掉后置否定直写具体表现。",
  },
  "negation-parade": {
    tier: "tier1B_contextual",
    review: "mechanical",
    highPriority: true,
    guidance: "否定排比铺垫；明确对比可留，否则删否定清单直接写现场实景。",
  },
  "negation-pair-tic": {
    tier: "tier1B_contextual",
    review: "semantic",
    highPriority: false,
    guidance: "「没A，也没B」高频否定对偶；优先写人物实际动作。",
  },
  "voice-contrast": {
    tier: "tier1B_contextual",
    review: "mechanical",
    highPriority: true,
    guidance: "「声音不大…却」；删音量铺垫直接写台词分量或反应。",
  },
  "calm-simile": {
    tier: "tier1A_template",
    review: "mechanical",
    highPriority: true,
    guidance: "「平静/平淡得好像/像是…」生造比喻；删比喻写台词或当下判断。",
  },
  "em-dash": {
    tier: "tier1B_contextual",
    review: "mechanical",
    highPriority: true,
    guidance: "叙述旁白 `——` 过密改逗号/冒号，保留关键转折或系统拍。",
  },
  "ellipsis-density-tic": {
    tier: "tier2_density",
    review: "semantic",
    highPriority: false,
    guidance: "禁旁白省略号刷屏，保留关键停顿。",
  },
  "exclamation-density-tic": {
    tier: "tier2_density",
    review: "semantic",
    highPriority: false,
    guidance: "旁白默认用句号，`！` 只留给真正情绪高潮。",
  },
  "trailer-ending": {
    tier: "tier1A_template",
    review: "mechanical",
    highPriority: true,
    guidance: "删空泛预告腔，结尾落到具体动作、决定或台词；短篇信息差钩子可留。",
  },
  "trailer-summary": {
    tier: "tier1A_template",
    review: "mechanical",
    highPriority: true,
    guidance: "删命运/注定/鸡汤升华盖章，收在最后一个具体动作或后果上。",
  },
  "formulaic-parallelism": {
    tier: "tier1B_contextual",
    review: "semantic",
    highPriority: false,
    guidance: "工整栏目与同动词否定并列是否机械。",
  },
  "quote-emphasis-tic": {
    tier: "tier1B_contextual",
    review: "semantic",
    highPriority: false,
    guidance: "叙述里给普通短词滥加引号强调；无反讽或引用意图就去引号直写。",
  },
  "cliche-density-tic": {
    tier: "tier2_density",
    review: "mechanical",
    highPriority: false,
    guidance: "高频模板副词/过渡词扎堆，回归具体动作与直白表达。",
  },
  "metaphor-density-tic": {
    tier: "tier2_density",
    review: "semantic",
    highPriority: false,
    guidance: "明喻修辞标记成片复现，保留必要比喻其余回具体画面。",
  },
  "dramatic-cliche-tic": {
    tier: "tier2_density",
    review: "semantic",
    highPriority: false,
    guidance: "「死寂/轰然/骤然/猛地/瞬间」刷屏，只留最有冲击力的一处。",
  },
  "romance-cliche-tic": {
    tier: "tier1A_template",
    review: "semantic",
    highPriority: false,
    guidance: "言情油腻/爹味生理标签堆叠（豁免「轻笑/低笑」），换具体行动与托底。",
  },
  "stock-reaction-tic": {
    tier: "tier2_density",
    review: "semantic",
    highPriority: false,
    guidance: "敷衍生理模板反应成片出现，做删除测试留改局细节。",
  },
  "micro-action-tic": {
    tier: "tier2_density",
    review: "mechanical",
    highPriority: false,
    guidance: "「了下/了一下」微动作补语高频复读。",
  },
  "action-list-tic": {
    tier: "rhythm_structure",
    review: "semantic",
    highPriority: false,
    guidance: "监控摄像头式动作清单，合并琐碎步骤并补角色盘算。",
  },
  "short-plastic-reaction-tic": {
    tier: "tier2_density",
    review: "semantic",
    highPriority: false,
    guidance: "短篇高频塑料反应套词聚集，换物件动作与台词反击。",
  },
  "idle-prop-decoration-tic": {
    tier: "tier1B_contextual",
    review: "semantic",
    highPriority: false,
    guidance: "无功能材质/服饰/光影空镜摆设过密，只留改变局势的关键道具。",
  },
  "period-stutter": {
    tier: "rhythm_structure",
    review: "mechanical",
    highPriority: false,
    guidance: "连续极短叙述句无呼吸，按行动主干适当合句。",
  },
  "overcompressed-prose-tic": {
    tier: "rhythm_structure",
    review: "semantic",
    highPriority: false,
    guidance: "长篇过度精炼短段像提纲，补断裂处与必要结构虚词，禁机械注水。",
  },
  "low-connective-density-tic": {
    tier: "rhythm_structure",
    review: "semantic",
    highPriority: false,
    guidance: "极碎电报体或抽干内心的剧本报幕体，补角色盘算与口语连接。",
  },
  "staccato-paragraph-tic": {
    tier: "rhythm_structure",
    review: "semantic",
    highPriority: false,
    guidance: "纯叙述段过碎，确认非有意快切后恢复自然呼吸。",
  },
  "long-paragraph": {
    tier: "rhythm_structure",
    review: "mechanical",
    highPriority: false,
    guidance: "段落过长影响竖屏阅读，按镜头/动作/对话切换断段。",
  },
  "abstract-summary-tic": {
    tier: "tier1A_template",
    review: "semantic",
    highPriority: false,
    guidance: "高抽象命运/意义盖章复读，回到当下可见后果。",
  },
  "reasoning-chain-tic": {
    tier: "tier1A_template",
    review: "semantic",
    highPriority: false,
    guidance: "论文式公文推导链过密，改口语利害权衡。",
  },
  "dialectic-hedging-tic": {
    tier: "tier1A_template",
    review: "semantic",
    highPriority: false,
    guidance: "删「与其说…不如说… / 一方面…另一方面… / 换言之 / 某种程度上」辩证腔。",
  },
  "system-notice-formality-tic": {
    tier: "tier2_density",
    review: "semantic",
    highPriority: false,
    guidance: "系统公告公文腔过密，确认语气是否贴合设定。",
  },
  "ai-stock-name-cluster": {
    tier: "tier1B_contextual",
    review: "semantic",
    highPriority: false,
    guidance: "高频 AI 套名扎堆（仅在立项建卡时拦截，正文去味不擅改已有角色名）。",
  },
  "verbatim-repeat": {
    tier: "degeneration",
    review: "mechanical",
    highPriority: true,
    guidance: "逐行或长句复读，硬退化必须重写受损段。",
  },
  "near-repeat": {
    tier: "degeneration",
    review: "semantic",
    highPriority: false,
    guidance: "近距高度重复句段，确认非刻意回扣则改写推进。",
  },
  truncated: {
    tier: "degeneration",
    review: "mechanical",
    highPriority: true,
    guidance: "文末未以收尾标点结束，疑似截断。",
  },
  "placeholder-leak": {
    tier: "degeneration",
    review: "mechanical",
    highPriority: true,
    guidance: "正文混入 AI 自指、拒绝语、乱码或占位符。",
  },
  "markdown-leak": {
    tier: "degeneration",
    review: "mechanical",
    highPriority: true,
    guidance: "正文非标题行残留 Markdown `**...**` 粗体符号。",
  },
  "censored-pinyin-leak": {
    tier: "degeneration",
    review: "mechanical",
    highPriority: true,
    guidance: "规避审查的拼音替代残片，改为正常中文表达。",
  },
  "author-meta-header": {
    tier: "degeneration",
    review: "mechanical",
    highPriority: true,
    guidance: "开篇作者元声明泄漏，移至简介或作话。",
  },
  "meta-leak": {
    tier: "degeneration",
    review: "mechanical",
    highPriority: true,
    guidance: "写作流水线工程词混入正文。",
  },
})

export interface AiPatternProfile {
  readonly mode: AiPatternMode
  readonly longParagraphLimit: (para: string) => number
  readonly stutterMinRun: number
  readonly staccatoMaxMedian: number
  readonly metaphorMinHits: number
  readonly emDash: {
    readonly advisoryMinHits: number
    readonly advisoryPerKilo: number
    readonly allowReviewRequired: boolean
    readonly reviewMinHits: number
    readonly reviewPerKilo: number
    readonly advisoryPrefix: string
  }
  readonly ellipsis: {
    readonly minHits: number
    readonly perKilo: number
  }
  readonly stockReaction: {
    readonly minHits: number
    readonly perKilo: number
  }
  readonly exclamation: {
    readonly narPerKilo: number
    readonly totalMinHits: number
    readonly totalPerKilo: number
  }
  readonly dramatic: {
    readonly sijiMinHits: (scale: number) => number
    readonly coreMinHits: number
    readonly corePerKilo: number
    readonly actionMinHits: number
    readonly actionPerKilo: number
  }
  readonly negationPairMinHits: (scale: number) => number
  readonly notIsAdvisoryMinHits: number
  readonly voiceContrastAdvisoryMinHits: number
  readonly negationParadeAdvisoryMinHits: number
  readonly notIsBlockingThreshold: (scale: number) => number
  readonly romance: {
    readonly weibuMinHits: (scale: number) => number
    readonly weibuMessage: (hits: number) => string
  }
  readonly trailer: {
    readonly scanSpoilerAsReview: boolean
    readonly spoilerMessage?: string
    readonly endingMessage: string
    readonly summaryMessage: string
  }
}

const DESLOP_SKIP_PATTERN = /<!--[ \t]*去味[ \t]*(?:：|:)[ \t]*跳过[ \t]*-->/

const STOP_CHARS = new Set(["。", "！", "？", "!", "?", "\n"])
const SOFT_SEPARATORS = new Set(["，", ",", "、", "；", ";", "：", ":"])
const HARD_SEPARATORS = new Set(["。", ".", "！", "!", "？", "?"])
const MAX_NEGATIVE_SPAN = 80
const MAX_POSITIVE_SPAN = 80
const STUTTER_MAX_SENTENCE = 5

const PANEL_MAX_FILLED_LINES = 40

const ONOMATOPOEIA_BEFORE_DASH_RE =
  /(?:^|[\s，,。！？!?：:；;、—]|[声响一阵])[轰砰咚咔嗡吱嘟哗铮啪叮滴嘶呼唰呜嗷吼哒嚓啦咯嘎哐咣隆]{1,4}$/
const ONOMATOPOEIA_PAIR_BEFORE_DASH_RE =
  /(?:轰隆隆?|铮铮|咔嚓|咔哒|哗啦|叮咚|嘎吱|哐当|哐啷|咣当|咕噜|嗡嗡|嘶嘶|呼呼|嘟嘟|滴滴|滋啦|刺啦|砰砰|咚咚|啪啪|嗷呜)$/

const DENSITY_SCALE_UNIT_CHARS = 4500
const VOICE_CONTRAST_BLOCKING_MIN_HITS = 2
const CALM_SIMILE_BLOCKING_MIN_HITS = 2
const NEGATION_PARADE_BLOCKING_MIN_HITS = 2
const TRAILER_ENDING_BLOCKING_MIN_HITS = 2

const TRAILER_ENDING_WINDOW_CHARS = 350
const TRAILER_ENDING_WINDOW_MAX_LINES = 8
const TRAILER_ENDING_LINE_CAP_MIN_DOC_CHARS = 500

const QUOTE_EMPHASIS_MIN_HITS = 8
const QUOTE_EMPHASIS_PER_KILO = 1.5
const QUOTE_EMPHASIS_MAX_VISIBLE = 4
const QUOTE_EMPHASIS_SPEECH_VERB_RE =
  /[说道问喊答念叫回吼骂写读唱笑叹应哼嗤啐呸嘀咕]|开口|摇头|点头|出声|冷笑|苦笑|轻声|低声|沉声/
const QUOTE_EMPHASIS_PROPER_SUFFIX_RE = /[氏府堂号铺庄坊印匾]$/
const QUOTE_EMPHASIS_INSCRIPTION_BEFORE_RE = /刻着|写着|印着|挂着|贴着/
const QUOTE_EMPHASIS_ONOMATOPOEIA_RE =
  /^(?:啪|噼啪|咔哒|咔嚓|咣当|砰|咚|哗啦|哗|哇|嗡|嘶|滴答|叮|叮咚|哐当|哐啷|轰隆|呼啦|嘎吱)$/

// Long-only profile constants (ai-patterns-long.js)
const OVERCOMPRESSED_PROSE_PARTICLE_RE = /[的了就着过呢吧啊呀嘛]/g
const OVERCOMPRESSED_PROSE_MIN_CHARS = 1200
const OVERCOMPRESSED_PROSE_MIN_PARAS = 45
const OVERCOMPRESSED_PROSE_SHORT_MAX_CHARS = 10
const OVERCOMPRESSED_PROSE_SHORT_RATIO = 0.55
const OVERCOMPRESSED_PROSE_PARTICLE_PER_KILO = 50

const LOW_CONNECTIVE_FUNCTION_TERMS = [
  "的", "了", "就", "在", "是", "也", "都", "还", "又", "把", "被", "给", "这个", "那个",
  "里面", "以后", "时候", "现在", "因为", "所以", "但是", "不过", "然后", "已经", "还是", "起来", "出来", "下去",
] as const
const LOW_CONNECTIVE_PLAIN_TERMS = [
  "的", "了", "就", "也", "还", "又", "这个", "那个", "东西", "事情", "时候", "里面", "以后", "一下", "一点", "有点", "还是",
] as const
const LOW_CONNECTIVE_MIN_CHARS = 800
const LOW_CONNECTIVE_FUNCTION_PER_KILO = 55
const LOW_CONNECTIVE_PLAIN_PER_KILO = 30
const LOW_CONNECTIVE_TINY_SENTENCE_CHARS = 10
const LOW_CONNECTIVE_TINY_SENTENCE_RATIO = 0.5
const LOW_CONNECTIVE_LONG_SENTENCE_CHARS = 25
const LOW_CONNECTIVE_LONG_SENTENCE_RATIO = 0.05

const DRY_NARRATION_MIN_CHARS = 400
const DRY_NARRATION_MIN_UNIQUE_PARAS = 8
const DRY_NARRATION_MAX_CONN_PER_KILO = 7.5
const DRY_NARRATION_MAX_DE_PER_KILO = 25.0
const DRY_NARRATION_MIN_PURE_MEDIAN = 28
const PURE_NARRATION_QUOTE_RE = /[“”「」『』"]/

const IDLE_PROP_MIN_CHARS = 400
const IDLE_PROP_MIN_UNIQUE = 3
const IDLE_PROP_MIN_UNIQUE_PER_KILO = 1.8
const IDLE_PROP_MAX_CONN_PER_KILO = 9.5

// Short-only profile constants (ai-patterns-short.js)
const SHORT_PLASTIC_REACTION_MIN_HITS = 4
const SHORT_PLASTIC_REACTION_PER_KILO = 0.6

const COMPACT_EITHER_OR_PREV = new Set([
  "不", "就", "也", "还", "只", "可", "但", "于", "倒", "像", "若", "要", "正", "便", "总", "老",
  "更", "最", "算", "怕", "凡", "或", "即", "自", "竟", "原", "本", "仍", "许", "净", "光", "单",
  "尽", "又", "才", "都", "真", "你", "我", "他", "她", "它", "这", "那",
])
const COMPACT_NOT_IS_CLAUSE_PREFIX_RE = /^不是(?:因为|说|听说|以为|觉得|认为)/
const COMPACT_NOT_IS_TAIL_EXCLUDE_RE = /^是(?:什么|假的|真的|错的|对的|谁|哪|怎么)/
const TAG_PARTICLES = new Set(["吗", "吧", "嘛"])
const AFFIRMATION_TAG_PARTICLES = new Set(["的", "啊", "呀", "呢"])
const AFFIRMATION_TAG_BOUNDARY = new Set([
  "", "，", ",", "。", ".", "！", "!", "？", "?", "、", "；", ";", "：", ":", "\n", "\r", "\t", " ",
])

const QUOTE_PAIRS: ReadonlyArray<[string, string]> = [
  ["「", "」"],
  ["『", "』"],
  ["【", "】"],
  ["“", "”"],
  ["‘", "’"],
  ['"', '"'],
  ["'", "'"],
]

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function escapeRegExpCharClass(text: string): string {
  return text.replace(/[\\\]^-]/g, "\\$&")
}

const QUOTE_SOURCES = QUOTE_PAIRS.map(
  ([open, close]) => `${escapeRegExp(open)}[^${escapeRegExpCharClass(close)}\\n]*${escapeRegExp(close)}`,
)
const DIALOGUE_SOURCES = QUOTE_SOURCES.filter((_, idx) => QUOTE_PAIRS[idx]![0] !== "【")

// Patterns aligned with oh-story v0.14.0+ `banned-words.md`, `deslop-guide.md`, and `check-ai-patterns.js`
const VOICE_CONTRAST_RE = /(?:声音|嗓音|语调|语气)(?:(?:并)?不[大高响亮]|很淡)[^。！？!?\n]{0,16}[却但偏]/g

// 平静比喻腔 (v0.14.0+): excludes natural scenery subjects (湖面/海面/水面/...)
const CALM_SIMILE_DE_RE =
  /(?:平静|冷静|平淡|冷淡|淡漠|淡然|淡定|镇定|平直|轻描淡写)得(?:好像|像是|仿佛|如同|犹如|好似|宛如|就像|像)[^。！？!?\n]{0,20}/g
const CALM_SIMILE_VOICE_RE =
  /(?:语气|声音|语调|神色|神情|眼神|脸色|表情|态度|口吻)[^。！？!?\n]{0,8}(?:平静|冷静|平淡|冷淡|淡漠|淡然|淡定|平直)[，,、]?\s*(?:好像|像是|仿佛|如同|犹如|好似|宛如|就像|像在)[^。！？!?\n]{0,20}/g
const CALM_SIMILE_SCENERY_PRE_RE =
  /(?:海面|湖面|水面|江面|河面|池水|湖水|海水|江水|河水|大河|大海|溪水|潭水|池塘|夜空|天色|风浪|浪涛|草原|大地|荒原|的水)[^。！？!?\n]{0,8}$/

const NEGATION_PARADE_RES = [
  /(?:没有[^。！？!?\n，,]{1,12}[，,]){2}/g,
  /(?<![沉淹埋出隐湮吞覆漫泯])没(?!有?过?多久)(?:有)?[^。！？!?\n，,]{1,12}[，,]\s*没(?!有?过?多久)(?:有)?[^。！？!?\n，,]{1,16}[，,。.][^。！？!?\n，,]{0,6}只(?:是|会|有)/g,
]
const REVERSE_NOT_IS_RE = /是([^。！？!?\n，,]{1,12})[，,]\s*(?:而)?不是([^。！？!?\n]{1,20})/g

const TRAILER_SPOILER_RE =
  /没人知道(?!怎么|哪|谁|啥|什么|的)|谁也不知道(?!怎么|哪|谁|啥|什么|的)|谁也没想到|[他她它]们?不知道的是|殊不知/g
const TRAILER_CLICHE_RE =
  /(?:这)?才刚刚开(?:始|头)|正(?:朝着|向着)[^。！？!?\n]{0,24}(?:压|涌|袭|逼)(?:了?过去|了?过来|来)|(?<!正式)拉开(?:序幕|帷幕)|即将(?:开始|来临|降临)/g
const TRAILER_ENDING_RE = new RegExp(`${TRAILER_SPOILER_RE.source}|${TRAILER_CLICHE_RE.source}`, "g")
const TRAILER_SUMMARY_RE =
  /这一(?:夜|天|刻|战|年|局|役)[，,]?[^。！？!?，,\n]{0,6}(?<!命中)(?<!是)注定[^。！？!?\n]{0,8}[。！]|就这样[，,][^。！？!?，,\n]{0,8}(?:一切|全部)[^。！？!?，,\n]{0,4}(?:结束了|落幕|收场)[。！]|这一切[，,]?[^。！？!?，,\n]{0,6}(?:都)?(?:说明|意味着|结束了)(?!的)(?:(?!什么)[^。！？!?\n]){0,6}[。！]|(?:新的篇章|新的旅程|崭新的篇章|新的人生)[^。！？!?\n]{0,6}(?:开始|拉开|展开)|命运[^。！？!?\n]{0,6}齿轮|(?:这就是|这才是)[^。！？!?\n]{1,10}(?:最大的)?意义|活下来的[，,]?是一个更|花了[一二三四五六七八九十百千万0-9]+年[，,]?才明白这个道理|获得了[^。！？!?\n]{0,12}(?:真正的自由|解脱)/g

const DECISION_FRAME_RE = /至于([\u3400-\u9fff]{1,3})不\1[，,]\s*怎么\1/g
const REPEATED_NEGATIVE_VERB_RE = /不([\u3400-\u9fff]{1,2})([\u3400-\u9fff]{2,8})[，,]\s*不\1([\u3400-\u9fff]{2,8})/g
const PERIOD_NEGATION_ONLY_RE =
  /没有[^。！？!?\n，,]{1,14}[。！？!?]\s*(?:也)?没有[^。！？!?\n，,]{1,14}[。！？!?]\s*[^。！？!?\n，,]{0,6}只有/g
const CROSS_NEGATION_START = /^不是[^。！？!?\n]{1,24}[。！？!?]?$/
const CROSS_NEGATION_MIDDLE = /^(?:也|还)不是[^。！？!?\n]{1,24}[。！？!?]?$/
const CROSS_NEGATION_END = /^只是[^。！？!?\n]{1,32}[。！？!?]?$/
const PARALLELISM_EXCLUDED_STEMS = new Set([
  "管", "论", "是", "用", "要", "想", "会", "能", "敢", "准", "许", "必", "可", "得",
  "知", "知道", "愿", "愿意", "肯", "再", "仅", "但", "只", "止", "够", "配", "值", "值得",
  "顾", "顾及", "停", "断", "该", "让", "怕", "缺", "需要",
])

const MICRO_TIC_RE = /了(?:[一两三几半])?(?:口气|[下阵圈道声眼气会])/g
const NEGATION_PAIR_RE = /(?:没有|没|不)[^，。！？；,!?\n]{1,10}[，,；]\s*[^，。！？；,!?\n]{0,6}?也(?:没有|没|不)/g

const STOCK_REACTION_RES = [
  /(?:指尖|指腹|手指|指节|手背|掌心|拳头|袖口|衣角|裙角|下唇|嘴唇|唇角|嘴角|眉头|眼底|眸光|目光|视线|肩膀|呼吸)[^。！？!?\n]{0,16}(?:轻轻|微微|缓缓|慢慢|悄然|不自觉|无意识|下意识|攥紧|握紧|收紧|绞紧|拢住|按住|压住|扣住|捻(?!起)|泛白|发白|叩|敲|摩挲|抿紧|抿成|移开|垂下|躲开|落[在到][^，。！？!?\n]{1,10}(?:停|顿)|一颤|颤了?一下|停了?一下|顿了?一下)/g,
  /(?:手|指尖|手指)往(?:袖口?|怀|兜|口袋|身后|背后)里?一?(?:缩|揣|收|藏)/g,
  /(?:语气|声音)[^。！？!?\n]{0,12}(?:平静|冷静|平淡|冷淡|淡漠|平直)[^。！？!?\n]{0,12}(?:像|仿佛|如同|好像)[^。！？!?\n]{0,16}(?:念|读|报|说|陈述|宣判|背诵)/g,
  /(?:胸口|心口)[^。！？!?\n]{0,16}(?:像|仿佛|如同|好像)[^。！？!?\n]{0,16}(?:撞|锤|压|攥|堵)[^。！？!?\n]{0,8}(?:一下|一记|一拳)?|(?:心跳|心头)漏跳?了?一拍/g,
  /(?:声音|嗓音|语气)[^。！？!?\n]{0,12}(?:放轻|压低|发紧|发颤|很轻|轻了些)/g,
  /(?:喉结|喉头|喉咙)[^。！？!?\n]{0,10}(?:滚|动|紧|堵|发涩|发干)/g,
  /(?:眼眶|眼圈|鼻子)[^。！？!?\n]{0,8}(?:发红|红了|发热|发酸|一酸)/g,
  /(?:抿了?下唇|抿了?抿唇|抿了?下嘴|抿着笑)/g,
]

const ACTION_LIST_VERB_RE =
  /伸手|抬手|探手|拿起|拿过|取出|取过|掏出|摸出|抓起|攥住|握住|捏住|按住|推开|拉开|打开|关上|放下|递给|挑开|掀开|扯开|拧开|倒出|端起|转身|回头|抬头|低头|弯腰|俯身|走到|走向|坐下|站起|看向|看着|盯着|扫过/g

const ABSTRACT_SUMMARY_RES = [
  /这一刻[，,]?[^\n。！？!?]{0,24}(?:终于|才)(?:明白|意识到)/g,
  /从这一刻开始/g,
  /(?:命运|宿命)[^\n。！？!?]{0,28}(?:齿轮|棋局|獠牙|改写|推向|安排)/g,
  /早已[^\n。！？!?]{0,8}(?:布好|安排好)[^\n。！？!?]{0,8}(?:棋局|局)/g,
  /前所未有的(?:决意|清醒|勇气|力量|恐惧|平静|信念)/g,
  /(?:反击|复仇|战争|较量|故事|命运)[^\n。！？!?]{0,12}才刚刚开始/g,
  /(?:新的开始|全新的开始)/g,
]

const CLICHE_RES = [
  /仿佛|犹如|宛若|如同/g,
  /一丝|一抹|些许|几分|隐约/g,
  /深吸一口气|缓缓|微微|轻轻|淡淡/g,
  /眼中闪过|嘴角勾起|眸光微微一闪|指节泛白|目光锐利|眼神锐利/g,
  /心中涌起一股|心头一震|心中一动|心下了然|心中暗道|心中一凛/g,
  /不容置疑|不容置喙|不易察觉|微不可察|显而易见|毫无疑问|不可否认/g,
  /声音不大[，,]?却带着|语气平静无波|平静无波|声音平直|听不出情绪/g,
  /不知何时|唾手可得|无声翻涌|沉默(?:在[^。！？!?\n]{0,16})?蔓延|难以言说/g,
  /散发着一股|冰冷的光|格外刺眼|深邃而冰冷/g,
  /与此同时|话音刚落|话音未落|空气(?:仿佛|瞬间)?凝固|眼神复杂|神色复杂|下意识|不由得|不禁/g,
]

// Dialectic hedging & academic transitions (v0.14.0+)
const DIALECTIC_HEDGING_STRONG_RE = /换言之|(?:从|在)?某种程度上(?:来说|而言|来讲)?|不可否认的是/g
const DIALECTIC_HEDGING_PAIR_RE = /与其说[^。！？!?\n]{1,24}(?:倒)?不如说|一方面[^。！？!?\n]{1,30}另一方面/g
const DIALECTIC_HEDGING_MIN_HITS = 2

// Excludes 好像 (epistemic vs simile) per v0.14.0+ calibration, per-kilo raised to 5.0
const METAPHOR_MARKER_RE = /(?<!好)像是|仿佛|宛如|如同|犹如|(?<![不好头图画影录摄肖])像(?![头像素样话])/g
const METAPHOR_COMPOUND_NOUN_RE =
  /遗像|炭精像|画像|雕像|铜像|佛像|塑像|神像|头像|人像|肖像|蜡像|录像|影像|偶像|假像|表像|现象|印象|迹象|气象|星象|万象/g
const METAPHOR_LIKE_PHRASE_RE = /(?:死|水|冰|火|潮水|石头|木头|机器|纸|铁|鬼|死人|刀|针|网|墙)一样/g
const METAPHOR_DENSITY_PER_KILO = 5.0

const REASONING_CHAIN_RES: ReadonlyArray<{ key: string; core: boolean; pattern: RegExp }> = [
  {
    key: "connector",
    core: true,
    pattern: /这意味着|也就是说|换句话说|真正的问题(?:在于)?|问题在于|关键在于|在这种情况下|按照这个逻辑|由此可见|综上所述/g,
  },
  {
    key: "modal",
    core: true,
    pattern:
      /(?:(?<!不)(?:必须|需要|应该|只要|就会|可能|无法)|不能)[^。！？!?\n]{0,16}(?:判断|确认|承担|维持|稳住|控制|扩大|失控|带来|造成|默认|核对|筛选|减少|建立|风险|结果|秩序|责任)/g,
  },
  {
    key: "mental",
    core: true,
    pattern: /(?<![不没未无])(?:他|她|我)?(?:知道|明白|意识到|清楚|判断|确认|分析)/g,
  },
  {
    key: "abstract",
    core: false,
    pattern: /(?:任务|条件|风险|来源|逻辑|局面|结果|责任|秩序|规则|信息不足|决策能力)/g,
  },
]

const NOTICE_FORMAL_RES = [
  /不得|必须|不可|禁止|严禁|应当|须|需|务必/g,
  /当前|本公告|本规则|本系统|提示|任务失败|临时权限|权限|状态|等级/g,
  /维持|公共区域|秩序|优先|惩罚|处罚|违规|指令|执行/g,
  /被视为|同样计入|计入|承担|责任|单位|撤回|转发|截图/g,
]
const NOTICE_FORMAL_CORE_RE = /不得|必须|不可|禁止|严禁|应当|须|需|务必|被视为|同样计入|计入/g

const COLLOQUIAL_CONN_RE =
  /但是|可是|不过|虽然|因为|所以|偏偏|干脆|其实|毕竟|竟然|居然|好在|幸好|倒也|哪知道|省得|免得|结果|反正|关键是|要不然|怪不得|难怪|只是|倒是|反倒|反而|索性|压根|谁知|谁料|原本|本来|终究|总归|哪怕|就算|只好|只得|愣是|硬是|却|才|便|正要|已经/g

const IDLE_PROP_DECORATION_RE =
  /磨砂|骨瓷|紫檀|红木|黄铜|青漆|红漆(?!封条|官印|火漆)|黑漆(?!漆)|漆面|太师椅|酸枝|花梨|珐琅|青砖|青石板|玻璃幕墙|落地窗|百叶窗|大理石|胡桃木|亚光|鎏金|描金|雕花|算盘珠|水渍|茶渍|烟炱|(?:深灰|藏青|炭黑|烟灰|定制|高定)(?:西装|西服|大衣|羊绒|风衣|旗袍|礼服)|熨得|一丝不苟|袖扣|领带夹|鳄鱼皮|公文包|腕表|表盘|白炽灯|日光灯|吸顶灯|冷白光|暖黄光|咖啡机|嗡鸣|低鸣|空调外机|淅淅沥沥|滴答作响|钟摆|窗霜|瓷盏|茶盏|折扇|油灯/g

const ELLIPSIS_DENSITY_RE = /…+|\.{3,}|。{3,}/g
const EXCLAMATION_RE = /[！!]/g
const DRAMATIC_SIJI_RE = /死寂/g
const DRAMATIC_CORE_RE = /死寂|轰然|骤然|骇然|色变|倒吸/g
const DRAMATIC_ACTION_RE = /猛地|瞬间/g

// Strictly exempts 「轻笑/低笑」 per empirical calibration in oh-story banned-words.md
const ROMANCE_CLICHE_NARRATION_RE =
  /指节泛白|眸色一暗|眸光一暗|喉结(?:轻)?滚|声音低(?:沉)?沙哑|声音低哑|耳尖(?:泛红|发烫|微红)|(?:眼神|满眼|语气|带着[^，。\n]{0,4})宠溺|骨节分明的大手|骨节分明|(?:心跳|心头)漏跳?了?一拍|微不可察|拆吞入腹|暧昧流转|木质雪松|眼底(?:掠过|闪过)一丝(?:难以察觉|不易察觉|微不可察)/g
const ROMANCE_CLICHE_PATERNAL_RE = /小女人|香香软软|小白兔|(?:^|[“「『"：:\s])女人[，,]你(?!们)/g
const ROMANCE_CLICHE_HIGH_RISK_RE =
  /骨节分明的大手|眼底(?:掠过|闪过)一丝(?:难以察觉|不易察觉|微不可察)|(?:心跳|心头)漏跳?了?一拍|拆吞入腹/g
const ROMANCE_CLICHE_WEIBUKECHA_RE = /微不可察/g
const MONSTER_DEVOUR_CTX_RE = /异兽|丧尸|魔兽|妖兽|巨兽|虫族|怪物|荒兽|猛兽|凶兽|血口|獠牙|利齿|吞噬|啃食|咬碎|尸潮|兽潮/

const SHORT_PLASTIC_REACTION_RE =
  /眼底闪过一丝|瞳孔(?:骤缩|猛地?一缩|失焦)|喉结[^，。！？!?\n]{0,3}滚|指节[^，。！？!?\n]{0,3}泛白|气得浑身发抖|死一般(?:的)?寂静/g

// High-frequency AI stock character names from banned-words.md (advisory only; never rename in deslop)
const AI_STOCK_NAMES = [
  "陆砚深", "周砚深", "周砚礼", "沈砚", "林砚", "林知微", "温知微",
  "林晚", "林婉清", "苏婉清", "苏晚晴", "顾沉舟", "陆沉舟", "周明远", "陈默", "苏晚",
] as const

// Degeneration & meta-leak patterns synced with oh-story v0.14.0+ `check-degeneration.js`
const MARKDOWN_BOLD_RE = /\*\*[^*\n]{2,80}\*\*/
const PLACEHOLDER_RES: ReadonlyArray<{ re: RegExp; label: string; hard: boolean }> = [
  {
    re: /作为(一个)?(AI|人工智能|大?语言模型|智能助手|聊天助手)(?:语言模型|大?模型|助手|机器人)?(?=[，,。、；;：:！!？?\s）)」』"】]|我|无法|不能|没法|$)/,
    label: "元信息泄漏（AI 自指）",
    hard: false,
  },
  { re: /\uFFFD/, label: "乱码（替换字符 U+FFFD）", hard: true },
  { re: /^(Sure|Certainly|Here'?s|As an AI|I (?:cannot|can't|am unable|apologize))/, label: "元信息泄漏（英文 AI 腔）", hard: true },
  {
    re: /[（(](?:(?:此处|以下|这里|下文|后续)\s*(?:省略|略(?:去|过)?)|(?:省略|略去|略过|下略)|略(?=[）)]|[\s。，,、]))[^）)]{0,12}[）)]/,
    label: "占位符（括号省略）",
    hard: true,
  },
  { re: /(未完待续|TODO|占位符|placeholder|待补充|此处待填|此处待补)/, label: "占位符", hard: true },
  {
    re: /我(无法|不能)(继续(写|创作|生成|下去)|生成(内容|文本|正文)?|创作|续写|完成(这个|本)?(章|篇|创作|请求))/,
    label: "元信息泄漏（生成拒绝语）",
    hard: false,
  },
]

const META_TIER1_RE =
  /细纲|(?<!剧)情节点|卷纲|功能标签|目标情绪|字数目标|字数口径|章首钩子|章尾钩子|这章不能说破|本章禁止提前释放|排纲笔记|排纲底稿|节尾停在哪|结尾承接/
const META_TIER2_RE =
  /第[一二三四五六七八九十百千万两0-9]+章|本章|这一章|上一章|下一章|上章|下章|前一章|后一章|(?<![天日月年周秒此目之])(?<!小时|分钟)前文(?!创|物|件|化|字|书|学|章|稿|档|艺|博|旅)|(?<![往以日之然随而最背太皇课餐术婚战雨午夜])后文(?!创|物|件|化|字|书|学|章|稿|档|艺|博|旅|远|武|官|人|明|士|臣|脉|房|雅|静|弱|秀|华|昌|轩|渊)|伏笔|读者|任务描述|(?<![男女])主角|(?<!大)男主(?!播|持|唱|厨|任|治|委|管|编|笔|席|讲|人|角)|(?<!大)女主(?!播|持|唱|厨|任|治|委|管|编|笔|席|讲|人|角)|反派/g
// v0.14.0+ tightened book-world context: removed generic words (系统/剧本/攻略/弹幕/暴君/霸总/书里)
const BOOK_WORLD_CTX_RE = /穿书|快穿|穿成|原书|原著|原剧情|话本|炮灰|救赎任务|甜宠文|虐文|爽文/
const BOOK_WORLD_EXEMPT_META_RE = /^(?:主角|反派|男主|女主|读者|第[零〇一二三四五六七八九十百千万两0-9]+章)$/
const REAL_WORLD_ROLE_PREFIX_RE =
  /(?:人家|别人|别家|今晚|今夜|今天|今日|全场|聚会|宴会|庆功宴|拍卖会|婚礼|寿宴|话题|热搜|绯闻|八卦|传闻|新闻|报道|采访|镜头|舞台|电影|短剧|戏剧|闹剧|剧组|演戏|拍戏|戏里|故事|小说|世界|众星捧月|上面|绝对|真正|唯一|换个|当个|成了|成为|就是)[^，。！？!?\n]{0,8}$/
const REAL_WORLD_ROLE_SUFFIX_RE = /^(?:光环|模板|待遇|戏份|人设|女二|男二|角色|演出|演技|戏|正是)/
const CENSORED_PINYIN_RE =
  /(?:身ti|亲wen|大tui|小tui|胸kou|胸bu|裤dang|屁gu|腰zhi|锁gu|肚qi|大xiong|小fu|私chu|下ti|敏gan|诱huo|娇chuan|喘xi|暧mei|缠mian|情yu|欲wang|性gan|裸lu|春guang|赤luo|失shen|破chu|怀yun|流chan|堕tai|强bao|强jian|猥xie|轮jian|嫖chang|卖yin|杀si|杀ren|杀lu|自sha|死wang|死shi|尸ti|血xing|鲜xue|血rou|暴li|虐dai|毒pin|吸du|赌bo|诈pian|走si|贪wu|贿lu|黑bang|枪zhi|子dan|炸dan|军huo|政zhi|官chang|造fan|谋fan|反pan|腐bai|警cha|法ting|监yu|看shou所|脑can|傻bi|妈de|草ni|滚dan|贱ren|婊zi|狗ri|卧cao|他ma)(?![A-Za-z0-9_])/
const AUTHOR_META_HEADER_RE =
  /脑子寄存处|大脑寄存处|交出你的大脑|作者有话说|作者说[:：]|(?:^|[【\[（(])作者说(?=\s|$)|作者菌|求(?:五星|一点)?好评|求催更|求(?:推荐票|月票|打赏|收藏|追读)|本书又名|新书求(?:支持|收藏|追读)|评分刚出|不爱看就划走|介意者?慎入/
const END_SIGNOFF_RE =
  /^[-—~～＜<【\[（(《\s]*(?:全文完|正文完|全书完|本卷完|完结|完|END|The\s+End)[-—~～＞>】\]）)》.。！!\s]*$/i

const NEAR_REPEAT_WINDOW = 30
const NEAR_REPEAT_MIN_LEN = 18
const NEAR_REPEAT_SHORT_SKIP_LINES = 35
const ADJACENT_MIN_LEN = 8
const SHORT_SECTION_MARKER_RE = /^(?:###\s*(?:\d+\.?|第\s*[零〇一二三四五六七八九十百千万两0-9]+\s*章)|\d+\.)\s*$/

export interface ProseLine {
  text: string
  stripped: string
  lineNo: number
  lineOffset: number
}

export const LONG_AI_PATTERN_PROFILE: AiPatternProfile = Object.freeze({
  mode: "long",
  longParagraphLimit: () => 200,
  stutterMinRun: 6,
  staccatoMaxMedian: 10,
  metaphorMinHits: 7,
  emDash: Object.freeze({
    advisoryMinHits: 4,
    advisoryPerKilo: 1.5,
    allowReviewRequired: true,
    reviewMinHits: 8,
    reviewPerKilo: 2.5,
    advisoryPrefix: "",
  }),
  ellipsis: Object.freeze({
    minHits: 10,
    perKilo: 6.0,
  }),
  stockReaction: Object.freeze({
    minHits: 4,
    perKilo: 1.5,
  }),
  exclamation: Object.freeze({
    narPerKilo: 15.0,
    totalMinHits: 25,
    totalPerKilo: 22.0,
  }),
  dramatic: Object.freeze({
    sijiMinHits: () => 2,
    coreMinHits: 4,
    corePerKilo: 2.5,
    actionMinHits: 10,
    actionPerKilo: 5.5,
  }),
  negationPairMinHits: () => 3,
  notIsAdvisoryMinHits: 1,
  voiceContrastAdvisoryMinHits: 1,
  negationParadeAdvisoryMinHits: 1,
  notIsBlockingThreshold: (scale: number) => 3 * scale,
  romance: Object.freeze({
    weibuMinHits: () => 2,
    weibuMessage: (hits: number) =>
      `高危言情 AI 套词聚集：「微不可察」同章出现 ${hits} 处；保留必要一处，其余改写为具体动作、视线停顿或手边物象。`,
  }),
  trailer: Object.freeze({
    scanSpoilerAsReview: true,
    endingMessage:
      "预告式总结收尾：「没人知道/才刚刚开始/正朝着…压了过去」是 AI 章尾预告腔；结尾停在具体决定、动作、画面或一句台词上，悬念让事件自己挂住，别替读者预告下一章。",
    summaryMessage:
      "章尾状态总结体：「这一夜注定…/这一切都结束了/新的人生才刚刚开始/命运的齿轮」是把细纲的结尾设定原样写成了总结句；结尾设定要落成最后一个具体决定、动作、画面或台词，别替读者盖章。",
  }),
})

export const SHORT_AI_PATTERN_PROFILE: AiPatternProfile = Object.freeze({
  mode: "short",
  longParagraphLimit: (para: string) => (isQuotedMonologueParagraph(para) ? 150 : 100),
  stutterMinRun: 9,
  staccatoMaxMedian: 9,
  metaphorMinHits: 12,
  emDash: Object.freeze({
    advisoryMinHits: 6,
    advisoryPerKilo: 1.5,
    allowReviewRequired: false,
    reviewMinHits: Number.POSITIVE_INFINITY,
    reviewPerKilo: Number.POSITIVE_INFINITY,
    advisoryPrefix: "短篇",
  }),
  ellipsis: Object.freeze({
    minHits: 6,
    perKilo: 3.5,
  }),
  stockReaction: Object.freeze({
    minHits: 8,
    perKilo: 3.0,
  }),
  exclamation: Object.freeze({
    narPerKilo: 12.0,
    totalMinHits: 28,
    totalPerKilo: 21.0,
  }),
  dramatic: Object.freeze({
    sijiMinHits: (scale: number) => Math.max(3, Math.round(1.5 * scale)),
    coreMinHits: 6,
    corePerKilo: 2.5,
    actionMinHits: 16,
    actionPerKilo: 6.0,
  }),
  negationPairMinHits: (scale: number) => Math.max(6, Math.round(3 * scale)),
  notIsAdvisoryMinHits: 3,
  voiceContrastAdvisoryMinHits: 2,
  negationParadeAdvisoryMinHits: 2,
  notIsBlockingThreshold: (scale: number) => Math.max(6, Math.round(3 * scale)),
  romance: Object.freeze({
    weibuMinHits: () => 2,
    weibuMessage: (hits: number) =>
      `高危言情 AI 套词聚集：「微不可察」全篇出现 ${hits} 处；保留必要一处，其余改写为具体动作、视线停顿或手边物象。`,
  }),
  trailer: Object.freeze({
    scanSpoilerAsReview: false,
    spoilerMessage: "短篇文末信息差/剧透钩子提示：确属后文兑现或火葬场预告可保留，无具体事件支撑则删改。",
    endingMessage:
      "预告式总结收尾：「才刚刚开始/拉开序幕/正朝着…压了过去」是 AI 结尾预告腔；短篇结尾停在具体决定、动作、画面或首尾呼应的台词上，别用空泛预告收束。",
    summaryMessage:
      "结尾状态总结体：「这一夜注定…/这一切都结束了/新的人生才刚刚开始/命运的齿轮」是把大纲结尾意图原样写成了总结句；收尾落到具体动作、清算画面或台词，别替读者盖章。",
  }),
})

export function getAiPatternProfile(mode: AiPatternMode): AiPatternProfile {
  return mode === "short" ? SHORT_AI_PATTERN_PROFILE : LONG_AI_PATTERN_PROFILE
}

export function loadStyleWhitelist(filePath: string): string[] {
  const parent = path.dirname(path.resolve(filePath))
  const bookDir = path.basename(parent) === "正文" ? path.dirname(parent) : parent
  const wlPath = path.join(bookDir, ".deslop-whitelist")
  if (!fs.existsSync(wlPath)) return []
  return fs
    .readFileSync(wlPath, "utf-8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .sort((a, b) => b.length - a.length)
}

export function maskStyleWhitelist(text: string, whitelist: readonly string[]): string {
  if (!whitelist || whitelist.length === 0) return text
  const chars = text.split("")
  for (const literal of whitelist) {
    if (!literal) continue
    let at = text.indexOf(literal)
    while (at !== -1) {
      for (let i = at; i < at + literal.length; i += 1) {
        chars[i] = "？"
      }
      at = text.indexOf(literal, at + 1)
    }
  }
  return chars.join("")
}

export function hasDeslopSkipMarker(input: string): boolean {
  const head = String(input || "")
    .replace(/^\ufeff/, "")
    .split(/\r?\n/)
    .slice(0, 6)
    .join("\n")
  return DESLOP_SKIP_PATTERN.test(head)
}

function compact(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim()
  return normalized.length > 80 ? `${normalized.slice(0, 77)}...` : normalized
}

function visibleLength(text: string): number {
  const m = text.match(/[\u4e00-\u9fff\uff21-\uff5aA-Za-z0-9]/g)
  return m ? m.length : 0
}

function isDivider(trimmed: string): boolean {
  const compactDiv = trimmed.replace(/\s+/g, "")
  if (compactDiv.length < 2) return false
  return /^(?:-{3,}|—{2,}|─{3,}|={3,}|[*_]{3,}|[·•.~～]{3,})$/.test(compactDiv)
}

function isStructural(trimmed: string): boolean {
  if (/^#[^\s#]+#$/.test(trimmed)) return false
  return (
    /^(#{1,6}(?:\s|\d|第\s*[零〇一二三四五六七八九十百千万两\d]+\s*[章节回]|导语|楔子|尾声|番外)|>\s?|[-*+]\s|\d+[.)](?:\s|$)|\|)/.test(
      trimmed,
    ) ||
    /^(?:[1-9]|[1-5]\d|60)$/.test(trimmed) ||
    /^第\s*[零〇一二三四五六七八九十百千万两\d]+\s*[章节回](?:$|[\s_：:——\-]+[^\n；;]{0,36}$)/.test(trimmed)
  )
}

function stripQuoted(text: string): string {
  let out = text
  for (const src of QUOTE_SOURCES) {
    out = out.replace(new RegExp(src, "g"), "")
  }
  return out
}

function stripQuotedWithUnclosed(text: string): string {
  const out = stripQuoted(text)
  const unclosed = /[“「『"]/.exec(out)
  return unclosed ? out.slice(0, unclosed.index) : out
}

function maskQuoted(text: string, sources: readonly string[] = QUOTE_SOURCES): string {
  let out = text
  for (const src of sources) {
    out = out.replace(new RegExp(src, "g"), (m) => "？".repeat(m.length))
  }
  return out
}

function maskQuotedWithUnclosed(text: string): string {
  const out = maskQuoted(text)
  const unclosed = /[“「『"]/.exec(out)
  if (!unclosed) return out
  return out.slice(0, unclosed.index) + "？".repeat(out.length - unclosed.index)
}

function quotedRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  for (const src of QUOTE_SOURCES) {
    const re = new RegExp(src, "g")
    let match: RegExpExecArray | null
    while ((match = re.exec(text)) !== null) {
      ranges.push([match.index, match.index + match[0].length])
    }
  }
  return ranges
}

function insideRanges(pos: number, ranges: ReadonlyArray<[number, number]>): boolean {
  return ranges.some(([start, end]) => pos >= start && pos < end)
}

function splitSentences(text: string): string[] {
  return text
    .split(/[。！？!?]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function countTerms(text: string, terms: readonly string[]): number {
  let total = 0
  for (const term of terms) {
    let at = text.indexOf(term)
    while (at !== -1) {
      total += 1
      at = text.indexOf(term, at + term.length)
    }
  }
  return total
}

function sentenceAround(text: string, index: number): string {
  let start = index
  while (start > 0 && !STOP_CHARS.has(text[start - 1]!)) start -= 1
  let end = index
  while (end < text.length && !STOP_CHARS.has(text[end]!)) end += 1
  return compact(text.slice(start, end).trim())
}

function hasYamlFrontMatter(lines: readonly string[]): boolean {
  if (!lines[0] || lines[0].trim() !== "---") return false
  let sawField = false
  for (let i = 1; i < Math.min(lines.length, 40); i += 1) {
    const trimmed = lines[i]!.trim()
    if (trimmed === "---") return sawField
    if (/^[A-Za-z0-9_\u3400-\u9fff-]+:\s*/.test(trimmed)) sawField = true
  }
  return false
}

function maskHtmlComments(
  line: string,
  openBefore: boolean,
): { text: string; stripped: string; open: boolean } {
  let out = ""
  let stripped = ""
  let open = openBefore
  let cursor = 0

  while (cursor < line.length) {
    if (open) {
      const close = line.indexOf("-->", cursor)
      const end = close === -1 ? line.length : close + 3
      out += " ".repeat(end - cursor)
      cursor = end
      if (close !== -1) open = false
      continue
    }
    const start = line.indexOf("<!--", cursor)
    if (start === -1) {
      const rest = line.slice(cursor)
      out += rest
      stripped += rest
      break
    }
    const before = line.slice(cursor, start)
    out += `${before}    `
    stripped += before
    cursor = start + 4
    open = true
  }
  return { text: out, stripped, open }
}

/**
 * Pairs and masks closed single-line and multi-line `【...】` status/system panels
 * (v0.14.0+ `maskClosedPanels`). Unclosed outer brackets never swallow following narration;
 * brackets inside separate dialogue lines never pair across lines; stale opens beyond
 * `PANEL_MAX_FILLED_LINES` (40) non-empty lines are evicted.
 */
export function maskClosedPanels(lines: readonly ProseLine[]): { maskedLines: ProseLine[]; panelCount: number } {
  if (!lines.some((entry) => entry.text.includes("【"))) {
    return { maskedLines: [...lines], panelCount: 0 }
  }
  const stack: Array<{ row: number; column: number; prior: number; filled: number }> = []
  const spans: Array<{ open: { row: number; column: number }; row: number; end: number }> = []
  let filled = 0

  for (let row = 0; row < lines.length; row += 1) {
    const entry = lines[row]!
    const trimmed = entry.text.trim()
    if (trimmed) filled += 1
    if (row > 0 && entry.lineNo !== lines[row - 1]!.lineNo + 1) stack.length = 0
    if (isStructural(trimmed) || isDivider(trimmed)) {
      stack.length = 0
      continue
    }
    if (!/[【】]/.test(entry.text)) continue

    let stale = 0
    while (stale < stack.length && filled - stack[stale]!.filled >= PANEL_MAX_FILLED_LINES) stale += 1
    if (stale > 0) stack.splice(0, stale)

    const visible = maskQuoted(entry.text, DIALOGUE_SOURCES)
    const bracketRe = /[【】]/g
    let match: RegExpExecArray | null
    while ((match = bracketRe.exec(visible)) !== null) {
      if (match[0] === "【") {
        stack.push({ row, column: match.index, prior: spans.length, filled })
      } else if (stack.length > 0) {
        const open = stack.pop()!
        spans.length = open.prior
        spans.push({ open: { row: open.row, column: open.column }, row, end: match.index + 1 })
      }
    }
  }

  if (spans.length === 0) {
    return { maskedLines: [...lines], panelCount: 0 }
  }

  const masked = lines.map((line) => ({ ...line }))
  for (const span of spans) {
    for (let i = span.open.row; i <= span.row; i += 1) {
      const original = masked[i]!.text
      const start = i === span.open.row ? span.open.column : 0
      const stop = i === span.row ? span.end : original.length
      masked[i]!.text = original.slice(0, start) + " ".repeat(Math.max(0, stop - start)) + original.slice(stop)
    }
  }

  return { maskedLines: masked, panelCount: spans.length }
}

/**
 * Counts closed single-line and multi-line `【...】` status/system panels in raw prose text.
 */
export function countClosedPanels(input: string): number {
  const lines = String(input || "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .split(/\r?\n/)
  const proseLines: ProseLine[] = lines.map((text, idx) => ({
    text,
    stripped: text,
    lineNo: idx + 1,
    lineOffset: 0,
  }))
  return maskClosedPanels(proseLines).panelCount
}

function isAffirmationTagAt(text: string, index: number): boolean {
  if (text[index] !== "是") return false
  const particle = text[index + 1]
  if (!particle || !AFFIRMATION_TAG_PARTICLES.has(particle)) return false
  const boundary = text[index + 2] ?? ""
  return AFFIRMATION_TAG_BOUNDARY.has(boundary)
}

function skipGap(text: string, index: number): number {
  let idx = index
  while (idx < text.length && (text[idx] === " " || text[idx] === "\t" || text[idx] === "\r" || text[idx] === "\n")) {
    idx += 1
  }
  return idx
}

function findPositiveFlipEnd(candidate: string): number {
  let index = 2
  let scanned = 0
  let crossedSeparator = false

  while (index < candidate.length && scanned <= MAX_NEGATIVE_SPAN) {
    const char = candidate[index]!
    if (candidate.startsWith("而是", index)) return index + 2

    if (SOFT_SEPARATORS.has(char)) {
      const next = skipGap(candidate, index + 1)
      if (candidate.startsWith("而是", next)) return next + 2
      if (
        candidate[next] === "是" &&
        !TAG_PARTICLES.has(candidate[next + 1] ?? "") &&
        !isAffirmationTagAt(candidate, next)
      ) {
        return next + 1
      }
      crossedSeparator = true
    }

    if (HARD_SEPARATORS.has(char)) {
      const next = skipGap(candidate, index + 1)
      if (
        candidate[next] === "是" &&
        !TAG_PARTICLES.has(candidate[next + 1] ?? "") &&
        !isAffirmationTagAt(candidate, next)
      ) {
        return next + 1
      }
      if (char !== ".") break
      crossedSeparator = true
    }

    if (STOP_CHARS.has(char)) break

    if (
      char === "是" &&
      !COMPACT_EITHER_OR_PREV.has(candidate[index - 1] ?? "") &&
      !crossedSeparator &&
      !COMPACT_NOT_IS_CLAUSE_PREFIX_RE.test(candidate) &&
      !COMPACT_NOT_IS_TAIL_EXCLUDE_RE.test(candidate.slice(index)) &&
      !TAG_PARTICLES.has(candidate[index + 1] ?? "") &&
      !isAffirmationTagAt(candidate, index)
    ) {
      return index + 1
    }

    index += 1
    scanned += 1
  }

  return -1
}

function findNotIsComparisons(proseLines: readonly ProseLine[]): AiPatternFinding[] {
  if (proseLines.length === 0) return []
  const findings: AiPatternFinding[] = []
  const text = proseLines.map((entry) => entry.text).join("\n")
  const starts: Array<{ localOffset: number; lineNo: number; docOffset: number }> = []
  let cursor = 0
  for (const entry of proseLines) {
    starts.push({ localOffset: cursor, lineNo: entry.lineNo, docOffset: entry.lineOffset })
    cursor += entry.text.length + 1
  }

  const locate = (localOffset: number): { line: number; column: number; offset: number } => {
    let low = 0
    let high = starts.length - 1
    while (low <= high) {
      const mid = Math.floor((low + high) / 2)
      const cur = starts[mid]!
      const next = starts[mid + 1]
      if (localOffset < cur.localOffset) {
        high = mid - 1
      } else if (next && localOffset >= next.localOffset) {
        low = mid + 1
      } else {
        const colDelta = localOffset - cur.localOffset
        return { line: cur.lineNo, column: colDelta + 1, offset: cur.docOffset + colDelta }
      }
    }
    return { line: starts[0]!.lineNo, column: 1, offset: starts[0]!.docOffset }
  }

  const quoted = quotedRanges(text)
  let offset = 0
  while (offset < text.length) {
    const start = text.indexOf("不是", offset)
    if (start === -1) break

    if (insideRanges(start, quoted)) {
      offset = start + 2
      continue
    }
    if (start > 0 && (text[start - 1] === "是" || text[start - 1] === "要" || text[start - 1] === "若")) {
      offset = start + 2
      continue
    }
    if (
      start >= 2 &&
      (text.slice(start - 2, start) === "如果" ||
        text.slice(start - 2, start) === "倘若" ||
        text.slice(start - 2, start) === "假如")
    ) {
      offset = start + 2
      continue
    }

    const candidate = text.slice(start)
    const markerEnd = findPositiveFlipEnd(candidate)
    if (markerEnd === -1) {
      offset = start + 2
      continue
    }

    let end = markerEnd
    const limit = Math.min(candidate.length, markerEnd + MAX_POSITIVE_SPAN)
    while (end < limit && !STOP_CHARS.has(candidate[end]!)) end += 1
    const raw = candidate.slice(0, end).replace(/[\s|）)】\]]+$/u, "")

    if (raw.length >= 4) {
      const pos = locate(start)
      findings.push({
        line: pos.line,
        column: pos.column,
        offset: pos.offset,
        type: "not-is-comparison",
        category: "tier1_rhetoric",
        severity: "review_required",
        review: "mechanical",
        message: "高频 AI 对比句式（「不是A，而是B」）；删掉无靶子否定铺垫，直接写后项。",
        excerpt: compact(raw),
      })
    }

    offset = start + Math.max(raw.length, 2)
  }

  return findings
}

function findCalmSimile(proseLines: readonly ProseLine[]): AiPatternFinding[] {
  const findings: AiPatternFinding[] = []

  for (const entry of proseLines) {
    const trimmed = entry.text.trim()
    if (!trimmed || isDivider(trimmed) || isStructural(trimmed)) continue
    const masked = maskQuoted(entry.text)
    const spans: Array<[number, number]> = []

    CALM_SIMILE_DE_RE.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = CALM_SIMILE_DE_RE.exec(masked)) !== null) {
      const pre = masked.slice(Math.max(0, match.index - 16), match.index)
      if (CALM_SIMILE_SCENERY_PRE_RE.test(pre)) continue
      spans.push([match.index, match.index + match[0]!.length])
    }

    CALM_SIMILE_VOICE_RE.lastIndex = 0
    while ((match = CALM_SIMILE_VOICE_RE.exec(masked)) !== null) {
      const start = match.index
      const end = start + match[0]!.length
      if (spans.some(([s, e]) => start < e && end > s)) continue
      spans.push([start, end])
    }

    spans.sort((a, b) => a[0] - b[0])
    for (const [start, end] of spans) {
      findings.push({
        line: entry.lineNo,
        column: start + 1,
        offset: entry.lineOffset + start,
        type: "calm-simile",
        category: "tier1_rhetoric",
        severity: "review_required",
        review: "mechanical",
        message:
          "平静比喻腔：「平静/平淡得好像/像是…」后接疏离或生造比喻是高频 AI 模板；删掉硬凑的比喻，直接写角色说的话、神情反应或当下利害判断。",
        excerpt: compact(entry.text.slice(start, end)),
      })
    }
  }

  return findings
}

function findQuoteEmphasisTic(proseLines: readonly ProseLine[], scale: number): AiPatternFinding[] {
  let hits = 0
  let narrativeChars = 0
  let firstEntry: ProseLine | null = null
  const samples: string[] = []

  for (const entry of proseLines) {
    const trimmed = entry.text.trim()
    if (!trimmed || isDivider(trimmed) || isStructural(trimmed)) continue
    const strippedVis = visibleLength(stripQuoted(trimmed))
    if (strippedVis === 0) continue
    narrativeChars += strippedVis

    for (const [start, end] of quotedRanges(entry.text)) {
      const openChar = entry.text[start]
      if (openChar === "【") continue
      const inner = entry.text.slice(start + 1, end - 1).trim()
      const vis = visibleLength(inner)
      if (vis < 1 || vis > QUOTE_EMPHASIS_MAX_VISIBLE) continue
      if (/[。！？!?，,]/.test(inner)) continue
      if (QUOTE_EMPHASIS_ONOMATOPOEIA_RE.test(inner)) continue
      if (QUOTE_EMPHASIS_PROPER_SUFFIX_RE.test(inner)) continue

      const before = entry.text.slice(Math.max(0, start - 10), start)
      const after = entry.text.slice(end, Math.min(entry.text.length, end + 10))
      if (QUOTE_EMPHASIS_SPEECH_VERB_RE.test(before) || QUOTE_EMPHASIS_SPEECH_VERB_RE.test(after)) continue
      if (QUOTE_EMPHASIS_INSCRIPTION_BEFORE_RE.test(before)) continue
      if (/[：:]$/.test(before.trimEnd())) continue

      hits += 1
      if (!firstEntry) firstEntry = entry
      const token = entry.text.slice(start, end)
      if (samples.length < 6 && !samples.includes(token)) samples.push(token)
    }
  }

  const minHits = Math.max(QUOTE_EMPHASIS_MIN_HITS, Math.round(4 * scale))
  if (!firstEntry || narrativeChars === 0 || hits < minHits) return []
  const perKilo = (hits / narrativeChars) * 1000
  if (perKilo < QUOTE_EMPHASIS_PER_KILO) return []

  return [
    {
      line: firstEntry.lineNo,
      column: 1,
      offset: firstEntry.lineOffset,
      type: "quote-emphasis-tic",
      category: "tier2_density",
      severity: "advisory",
      review: "semantic",
      message: `引号强调滥用：叙述里 1-4 字短词加引号强调 ${hits} 处（${perKilo.toFixed(1)}/千字）；只留真正反讽/转述必要的一两处，其余去掉引号直写原意。`,
      excerpt: compact(samples.join(" ")),
    },
  ]
}

function findDialecticHedgingTic(proseLines: readonly ProseLine[]): AiPatternFinding[] {
  let totalHits = 0
  let firstEntry: ProseLine | null = null
  const samples: string[] = []

  for (const entry of proseLines) {
    const trimmed = entry.text.trim()
    if (!trimmed || isDivider(trimmed) || isStructural(trimmed)) continue
    const narrative = stripQuoted(trimmed)
    for (const pattern of [DIALECTIC_HEDGING_STRONG_RE, DIALECTIC_HEDGING_PAIR_RE]) {
      pattern.lastIndex = 0
      let match: RegExpExecArray | null
      while ((match = pattern.exec(narrative)) !== null) {
        totalHits += 1
        if (!firstEntry) firstEntry = entry
        const sample = compact(match[0]!)
        if (samples.length < 6 && !samples.includes(sample)) samples.push(sample)
      }
    }
  }

  if (!firstEntry || totalHits < DIALECTIC_HEDGING_MIN_HITS) return []
  return [
    {
      line: firstEntry.lineNo,
      column: 1,
      offset: firstEntry.lineOffset,
      type: "dialectic-hedging-tic",
      category: "cliche",
      severity: "advisory",
      review: "semantic",
      message: `辩证腔与论文过渡（${totalHits} 处）：叙述里出现「与其说…不如说… / 一方面…另一方面… / 换言之 / 某种程度上 / 不可否认的是」等评述腔；删掉居中权衡，直接落到角色当下最直白的念头、选择或动作上。`,
      excerpt: compact(samples.join(" | ")),
    },
  ]
}

// Long-only scanner 1 (ai-patterns-long.js)
function findOvercompressedProseTic(proseLines: readonly ProseLine[]): AiPatternFinding[] {
  let narrativeChars = 0
  let narrativeParas = 0
  let shortParas = 0
  let particles = 0
  let firstEntry: ProseLine | null = null
  const samples: string[] = []

  for (const entry of proseLines) {
    const trimmed = entry.text.trim()
    if (!trimmed || isDivider(trimmed) || isStructural(trimmed) || /^【[^】]+】$/.test(trimmed)) continue
    const narrative = stripQuoted(trimmed).trim()
    const len = visibleLength(narrative)
    if (len === 0) continue

    if (!firstEntry) firstEntry = entry
    narrativeParas += 1
    narrativeChars += len
    if (len <= OVERCOMPRESSED_PROSE_SHORT_MAX_CHARS) {
      shortParas += 1
      if (samples.length < 6) samples.push(narrative)
    }

    OVERCOMPRESSED_PROSE_PARTICLE_RE.lastIndex = 0
    while (OVERCOMPRESSED_PROSE_PARTICLE_RE.exec(narrative) !== null) particles += 1
  }

  if (!firstEntry || narrativeChars < OVERCOMPRESSED_PROSE_MIN_CHARS || narrativeParas < OVERCOMPRESSED_PROSE_MIN_PARAS) {
    return []
  }
  const shortRatio = shortParas / narrativeParas
  if (shortRatio < OVERCOMPRESSED_PROSE_SHORT_RATIO) return []
  const particlePerKilo = (particles / narrativeChars) * 1000
  if (particlePerKilo >= OVERCOMPRESSED_PROSE_PARTICLE_PER_KILO) return []

  return [
    {
      line: firstEntry.lineNo,
      column: 1,
      offset: firstEntry.lineOffset,
      type: "overcompressed-prose-tic",
      category: "prose_rhythm",
      severity: "advisory",
      review: "semantic",
      message: `过度精炼短段：叙述段 ${narrativeParas} 个，其中 ${shortParas} 个≤${OVERCOMPRESSED_PROSE_SHORT_MAX_CHARS}字（${(shortRatio * 100).toFixed(0)}%），自然连接 ${particlePerKilo.toFixed(1)}/千字偏少；确有提纲感再补断裂处和必要结构虚词，别机械注水。`,
      excerpt: compact(samples.join(" | ")),
    },
  ]
}

// Long-only scanner 2 (ai-patterns-long.js): telegram fragments + dry camera-report narration
function findLowConnectiveDensityTic(proseLines: readonly ProseLine[]): AiPatternFinding[] {
  let bodyChars = 0
  let functionHits = 0
  let plainHits = 0
  let connHits = 0
  let deHits = 0
  let firstEntry: ProseLine | null = null
  const sentences: number[] = []
  const samples: string[] = []
  const pureNarrLens: number[] = []
  const uniquePureNarr = new Set<string>()
  const drySamples: string[] = []

  for (const entry of proseLines) {
    const trimmed = entry.text.trim()
    if (!trimmed || isDivider(trimmed) || isStructural(trimmed)) continue

    if (!/^【[^】]+】$/.test(trimmed) && !PURE_NARRATION_QUOTE_RE.test(trimmed)) {
      const compactPara = trimmed.replace(/\s+/g, "")
      const paraLen = Array.from(compactPara).length
      if (paraLen > 0) {
        pureNarrLens.push(paraLen)
        uniquePureNarr.add(compactPara)
        if (drySamples.length < 4 && paraLen >= DRY_NARRATION_MIN_PURE_MEDIAN) {
          drySamples.push(compact(trimmed.slice(0, 36)))
        }
      }
    }

    const narrative = stripQuoted(trimmed).trim()
    const narrativeLen = visibleLength(narrative)
    if (narrativeLen === 0) continue

    if (!firstEntry) firstEntry = entry
    bodyChars += narrativeLen
    functionHits += countTerms(narrative, LOW_CONNECTIVE_FUNCTION_TERMS)
    plainHits += countTerms(narrative, LOW_CONNECTIVE_PLAIN_TERMS)
    COLLOQUIAL_CONN_RE.lastIndex = 0
    while (COLLOQUIAL_CONN_RE.exec(narrative) !== null) connHits += 1
    for (let i = 0; i < narrative.length; i += 1) {
      if (narrative[i] === "的") deHits += 1
    }

    for (const sentence of splitSentences(narrative)) {
      const len = visibleLength(sentence)
      if (len === 0) continue
      sentences.push(len)
      if (len <= 12 && samples.length < 6) samples.push(sentence)
    }
  }

  if (!firstEntry || bodyChars === 0 || sentences.length === 0) return []

  if (bodyChars >= LOW_CONNECTIVE_MIN_CHARS) {
    const functionPerKilo = (functionHits / bodyChars) * 1000
    const plainPerKilo = (plainHits / bodyChars) * 1000
    const tinySentenceRatio = sentences.filter((len) => len <= LOW_CONNECTIVE_TINY_SENTENCE_CHARS).length / sentences.length
    const longSentenceRatio = sentences.filter((len) => len >= LOW_CONNECTIVE_LONG_SENTENCE_CHARS).length / sentences.length
    if (
      functionPerKilo < LOW_CONNECTIVE_FUNCTION_PER_KILO &&
      plainPerKilo < LOW_CONNECTIVE_PLAIN_PER_KILO &&
      tinySentenceRatio >= LOW_CONNECTIVE_TINY_SENTENCE_RATIO &&
      longSentenceRatio < LOW_CONNECTIVE_LONG_SENTENCE_RATIO
    ) {
      return [
        {
          line: firstEntry.lineNo,
          column: 1,
          offset: firstEntry.lineOffset,
          type: "low-connective-density-tic",
          category: "prose_rhythm",
          severity: "advisory",
          review: "semantic",
          message: `疑似大纲电报体：引号外叙述≤${LOW_CONNECTIVE_TINY_SENTENCE_CHARS}字碎句占比 ${(tinySentenceRatio * 100).toFixed(0)}%、功能词 ${functionPerKilo.toFixed(1)}/千字、白话连接 ${plainPerKilo.toFixed(1)}/千字；通读检查是否有动作跳跃或主语/因果残缺，别机械注水。`,
          excerpt: compact(samples.join(" | ")),
        },
      ]
    }
  }

  if (bodyChars >= DRY_NARRATION_MIN_CHARS && uniquePureNarr.size >= DRY_NARRATION_MIN_UNIQUE_PARAS && pureNarrLens.length > 0) {
    const sorted = [...pureNarrLens].sort((a, b) => a - b)
    const mid = Math.floor(sorted.length / 2)
    const pureNarrMedian = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
    const connPerKilo = (connHits / bodyChars) * 1000
    const dePerKilo = (deHits / bodyChars) * 1000
    if (
      pureNarrMedian >= DRY_NARRATION_MIN_PURE_MEDIAN &&
      connPerKilo <= DRY_NARRATION_MAX_CONN_PER_KILO &&
      dePerKilo <= DRY_NARRATION_MAX_DE_PER_KILO
    ) {
      return [
        {
          line: firstEntry.lineNo,
          column: 1,
          offset: firstEntry.lineOffset,
          type: "low-connective-density-tic",
          category: "prose_rhythm",
          severity: "advisory",
          review: "semantic",
          message: `疑似抽干内心的剧本报幕体：纯叙述段中位 ${pureNarrMedian} 字，但口语连接词仅 ${connPerKilo.toFixed(1)}/千字、「的」${dePerKilo.toFixed(1)}/千字；通读补回人物当下利害盘算与自然口语转折，别机械注水。`,
          excerpt: compact((drySamples.length ? drySamples : samples).join(" | ")),
        },
      ]
    }
  }

  return []
}

// Long-only scanner 3 (ai-patterns-long.js)
function findIdlePropDecorationTic(proseLines: readonly ProseLine[]): AiPatternFinding[] {
  let narrativeChars = 0
  let connHits = 0
  let firstEntry: ProseLine | null = null
  const uniqueProps = new Set<string>()

  for (const entry of proseLines) {
    const trimmed = entry.text.trim()
    if (!trimmed || isDivider(trimmed) || isStructural(trimmed) || /^【[^】]+】$/.test(trimmed)) continue
    const narrative = stripQuoted(trimmed).trim()
    const narrativeLen = visibleLength(narrative)
    if (narrativeLen === 0) continue

    narrativeChars += narrativeLen
    COLLOQUIAL_CONN_RE.lastIndex = 0
    while (COLLOQUIAL_CONN_RE.exec(narrative) !== null) connHits += 1

    IDLE_PROP_DECORATION_RE.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = IDLE_PROP_DECORATION_RE.exec(narrative)) !== null) {
      if (!firstEntry) firstEntry = entry
      uniqueProps.add(match[0]!)
    }
  }

  if (!firstEntry || narrativeChars < IDLE_PROP_MIN_CHARS || uniqueProps.size < IDLE_PROP_MIN_UNIQUE) return []
  const uniquePerKilo = (uniqueProps.size / narrativeChars) * 1000
  const connPerKilo = (connHits / narrativeChars) * 1000
  if (uniquePerKilo < IDLE_PROP_MIN_UNIQUE_PER_KILO || connPerKilo > IDLE_PROP_MAX_CONN_PER_KILO) return []

  return [
    {
      line: firstEntry.lineNo,
      column: 1,
      offset: firstEntry.lineOffset,
      type: "idle-prop-decoration-tic",
      category: "cliche",
      severity: "advisory",
      review: "semantic",
      message: `闲笔材质/道具摆设过密：引号外叙述出现 ${uniqueProps.size} 种材质/服饰/光影/声效摆设（${uniquePerKilo.toFixed(1)}/千字），且口语连接仅 ${connPerKilo.toFixed(1)}/千字；只留改变局势的关键道具，删掉没用的环境摆设并补足人物盘算。`,
      excerpt: compact([...uniqueProps].slice(0, 8).join(" | ")),
    },
  ]
}

// Short-only scanner (ai-patterns-short.js)
function findShortPlasticReactionTic(proseLines: readonly ProseLine[], scale: number): AiPatternFinding[] {
  let hits = 0
  let narrativeChars = 0
  let firstEntry: ProseLine | null = null
  const samples: string[] = []

  for (const entry of proseLines) {
    const trimmed = entry.text.trim()
    if (!trimmed || isDivider(trimmed) || isStructural(trimmed)) continue
    const narrative = stripQuoted(trimmed)
    narrativeChars += visibleLength(narrative)
    SHORT_PLASTIC_REACTION_RE.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = SHORT_PLASTIC_REACTION_RE.exec(narrative)) !== null) {
      hits += 1
      if (!firstEntry) firstEntry = entry
      const sample = compact(match[0]!)
      if (samples.length < 6 && !samples.includes(sample)) samples.push(sample)
    }
  }

  const minHits = Math.max(SHORT_PLASTIC_REACTION_MIN_HITS, Math.round(2 * scale))
  if (!firstEntry || narrativeChars === 0 || hits < minHits) return []
  const perKilo = (hits / narrativeChars) * 1000
  if (perKilo < SHORT_PLASTIC_REACTION_PER_KILO) return []

  return [
    {
      line: firstEntry.lineNo,
      column: 1,
      offset: firstEntry.lineOffset,
      type: "short-plastic-reaction-tic",
      category: "cliche",
      severity: "advisory",
      review: "semantic",
      message: `短篇高频塑料反应套词聚集（${hits} 处，${perKilo.toFixed(1)}/千字）：眼底闪过一丝/瞳孔骤缩/喉结滚/指节泛白/气得浑身发抖/死一般寂静等易显 AI 腔；保留必要体感，其余改写为具体物件动作、台词反击或可核验细节。`,
      excerpt: compact(samples.join(" | ")),
    },
  ]
}

function computeDensityScale(proseChars: number): number {
  return Math.max(1, Math.floor((proseChars + Math.floor(DENSITY_SCALE_UNIT_CHARS / 2)) / DENSITY_SCALE_UNIT_CHARS))
}

function isQuotedMonologueParagraph(para: string): boolean {
  if (/^[“「『"【]/.test(para)) return true
  const totalVis = visibleLength(para)
  if (totalVis === 0) return false
  const narVis = visibleLength(stripQuotedWithUnclosed(para))
  return narVis <= 20 || (totalVis - narVis) / totalVis >= 0.7
}

function isRealWorldRole(text: string, index: number, word: string): boolean {
  const before = text.slice(Math.max(0, index - 12), index)
  const after = text.slice(index + word.length)
  if (word === "读者") {
    return /现场提问[^。！？!?\n]{0,6}$/.test(before) || /^(?:现场提问|互动|见面|签售|来信|留言)/.test(after)
  }
  return (
    REAL_WORLD_ROLE_PREFIX_RE.test(before) ||
    (word === "主角" && /大戏[^。！？!?\n]{0,10}$/.test(before)) ||
    ((word === "主角" || word === "反派") &&
      (REAL_WORLD_ROLE_SUFFIX_RE.test(after) || /^[^，,；;。！？!?\n]{0,16}(?:主角|反派)(?:光环|模板)/.test(after)))
  )
}

function buildBigrams(s: string): Set<string> {
  const set = new Set<string>()
  for (let k = 0; k < s.length - 1; k += 1) {
    set.add(s.slice(k, k + 2))
  }
  return set
}

function jaccardSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let inter = 0
  for (const x of a) {
    if (b.has(x)) inter += 1
  }
  return inter / (a.size + b.size - inter)
}

function detectDegeneration(proseLines: readonly ProseLine[]): AiPatternFinding[] {
  const findings: AiPatternFinding[] = []
  const body = proseLines.filter((entry) => {
    const t = entry.text.trim()
    return t.length > 0 && !t.startsWith("#") && !/^-{3,}$/.test(t)
  })

  const reportedLines = new Set<number>()

  // 1. Back-to-back verbatim repeat
  for (let i = 1; i < body.length; i += 1) {
    const cur = body[i]!
    const prev = body[i - 1]!
    if (cur.text.trim() === prev.text.trim() && visibleLength(stripQuoted(cur.text.trim())) >= ADJACENT_MIN_LEN) {
      findings.push({
        line: cur.lineNo,
        column: 1,
        offset: cur.lineOffset,
        type: "verbatim-repeat",
        category: "degeneration",
        severity: "blocking",
        review: "mechanical",
        message: "逐行复读（紧邻整行重复）：疑似模型打转，重写本段并删掉重复。",
        excerpt: compact(cur.text.trim()),
      })
      reportedLines.add(cur.lineNo)
    }
  }

  // 2. Long sentence repeated >= 3 times
  const sentenceCounts = new Map<string, { count: number; lineNo: number; offset: number }>()
  for (const entry of body) {
    for (const sentence of stripQuoted(entry.text.trim()).split(/[。！？!?]/)) {
      const s = sentence.trim()
      if (visibleLength(s) < 12) continue
      const existing = sentenceCounts.get(s)
      if (existing) {
        existing.count += 1
      } else {
        sentenceCounts.set(s, { count: 1, lineNo: entry.lineNo, offset: entry.lineOffset })
      }
    }
  }
  const flaggedSentences = new Set<string>()
  for (const [sentence, meta] of sentenceCounts) {
    if (meta.count >= 3) {
      flaggedSentences.add(sentence)
      findings.push({
        line: meta.lineNo,
        column: 1,
        offset: meta.offset,
        type: "verbatim-repeat",
        category: "degeneration",
        severity: "blocking",
        review: "mechanical",
        message: `长句复读（同句出现 ${meta.count} 次）：疑似模型打转，重写并只保留一处。`,
        excerpt: compact(sentence),
      })
    }
  }
  if (flaggedSentences.size > 0) {
    for (const entry of body) {
      for (const sentence of stripQuoted(entry.text.trim()).split(/[。！？!?]/)) {
        if (flaggedSentences.has(sentence.trim())) reportedLines.add(entry.lineNo)
      }
    }
  }

  // 3. Non-adjacent near-repeat within NEAR_REPEAT_WINDOW body lines (v0.14.0+ tightened short-doc lead exemption)
  const firstShortMarker =
    body.length > 100 ? proseLines.find((entry) => SHORT_SECTION_MARKER_RE.test(entry.text.trim())) : undefined
  const isShortDoc = Boolean(firstShortMarker)
  let leadEndIdx = 0
  if (isShortDoc && firstShortMarker) {
    let bodyBeforeMarker = 0
    for (const item of body) {
      if (item.lineNo < firstShortMarker.lineNo) bodyBeforeMarker += 1
      else break
    }
    leadEndIdx =
      bodyBeforeMarker > 0
        ? Math.min(NEAR_REPEAT_SHORT_SKIP_LINES, bodyBeforeMarker)
        : Math.min(NEAR_REPEAT_SHORT_SKIP_LINES, 20)
  }

  const norms = body.map((entry) => {
    const trimmed = entry.text.trim()
    if (/^[-—─=*·•.~～…\s]+$/.test(trimmed) || trimmed.startsWith("【")) return null
    if (visibleLength(stripQuoted(trimmed)) < ADJACENT_MIN_LEN) return null
    const vis = (trimmed.match(/[\u4e00-\u9fff\uff21-\uff5aA-Za-z0-9]/g) ?? []).join("")
    if (vis.length < NEAR_REPEAT_MIN_LEN) return null
    return { norm: vis, bg: buildBigrams(vis) }
  })

  for (let i = 2; i < body.length; i += 1) {
    const curEntry = body[i]!
    if (reportedLines.has(curEntry.lineNo)) continue
    const cur = norms[i]
    if (!cur) continue
    const startIdx = Math.max(0, i - NEAR_REPEAT_WINDOW)
    for (let j = i - 2; j >= startIdx; j -= 1) {
      if (isShortDoc && j < leadEndIdx && i >= leadEndIdx) continue
      const prevEntry = body[j]!
      if (reportedLines.has(prevEntry.lineNo)) continue
      const prev = norms[j]
      if (!prev) continue
      if (cur.norm === prev.norm || jaccardSimilarity(cur.bg, prev.bg) >= 0.85) {
        findings.push({
          line: curEntry.lineNo,
          column: 1,
          offset: curEntry.lineOffset,
          type: "near-repeat",
          category: "degeneration",
          severity: "advisory",
          review: "semantic",
          message: `近距复读（与第 ${prevEntry.lineNo} 行高度重复）：疑似中段复制打转，确认非刻意回扣则改写推进。`,
          excerpt: compact(curEntry.text.trim()),
        })
        reportedLines.add(curEntry.lineNo)
        break
      }
    }
  }

  // 4. Mid-sentence truncation
  const nonSignoffBody = body.filter((entry) => !END_SIGNOFF_RE.test(entry.text.trim()))
  if (nonSignoffBody.length > 0) {
    const last = nonSignoffBody[nonSignoffBody.length - 1]!
    const lastTrimmed = last.text.trim()
    if (!/[。！？!?…~～—”"’'』」）)】］\]}》.]$/.test(lastTrimmed)) {
      findings.push({
        line: last.lineNo,
        column: Math.max(1, lastTrimmed.length),
        offset: last.lineOffset + Math.max(0, last.text.length - 1),
        type: "truncated",
        category: "degeneration",
        severity: "blocking",
        review: "mechanical",
        message: "疑似截断：正文末尾未以句末/收尾标点结束，可能被模型中途切断。",
        excerpt: compact(lastTrimmed.slice(-24)),
      })
    }
  }

  // 5. Placeholders, markdown bold leak, censored pinyin, author meta header, engineering meta-leak
  const fullBody = body.map((b) => b.text.trim()).join("\n")
  const hasBookWorldCtx = BOOK_WORLD_CTX_RE.test(fullBody)
  let scannedHeaderChars = 0

  for (const entry of body) {
    const trimmed = entry.text.trim()
    const leadingSpaces = entry.text.length - entry.text.trimStart().length
    const outsideQuotes = maskQuoted(trimmed)

    for (const { re, label, hard } of PLACEHOLDER_RES) {
      const m = re.exec(hard ? trimmed : outsideQuotes)
      if (m) {
        findings.push({
          line: entry.lineNo,
          column: leadingSpaces + m.index + 1,
          offset: entry.lineOffset + leadingSpaces + m.index,
          type: "placeholder-leak",
          category: "degeneration",
          severity: "blocking",
          review: "mechanical",
          message: `${label}：正文混入元信息/拒绝语/占位符，重写本段干净落地。`,
          excerpt: compact(trimmed.slice(Math.max(0, m.index - 4), m.index + 24)),
        })
        break
      }
    }

    if (!/^[*-\s]+$/.test(trimmed)) {
      const boldMatch = MARKDOWN_BOLD_RE.exec(trimmed)
      if (boldMatch) {
        findings.push({
          line: entry.lineNo,
          column: leadingSpaces + boldMatch.index + 1,
          offset: entry.lineOffset + leadingSpaces + boldMatch.index,
          type: "markdown-leak",
          category: "degeneration",
          severity: "blocking",
          review: "mechanical",
          message: "Markdown 粗体残留：正文非标题行出现 **...** 装饰符，去掉星号回归纯文本正文。",
          excerpt: compact(boldMatch[0]!),
        })
      }
    }

    const pinyinMatch = CENSORED_PINYIN_RE.exec(trimmed)
    if (pinyinMatch) {
      findings.push({
        line: entry.lineNo,
        column: leadingSpaces + pinyinMatch.index + 1,
        offset: entry.lineOffset + leadingSpaces + pinyinMatch.index,
        type: "censored-pinyin-leak",
        category: "degeneration",
        severity: "review_required",
        review: "mechanical",
        message: `审查拼音泄漏：「${pinyinMatch[0]}」疑似规避审查的拼音替代残片，改为正常中文表达。`,
        excerpt: compact(trimmed.slice(Math.max(0, pinyinMatch.index - 6), pinyinMatch.index + 16)),
      })
    }

    if (scannedHeaderChars < 500) {
      const headerMatch = AUTHOR_META_HEADER_RE.exec(trimmed)
      if (headerMatch) {
        findings.push({
          line: entry.lineNo,
          column: leadingSpaces + headerMatch.index + 1,
          offset: entry.lineOffset + leadingSpaces + headerMatch.index,
          type: "author-meta-header",
          category: "degeneration",
          severity: "review_required",
          review: "mechanical",
          message: `开篇作者元声明泄漏：「${headerMatch[0]}」不应留在正文首 500 字内，移至简介或作话。`,
          excerpt: compact(trimmed.slice(Math.max(0, headerMatch.index - 4), headerMatch.index + 24)),
        })
      }
      scannedHeaderChars += visibleLength(trimmed)
    }

    if (!isStructural(trimmed)) {
      let tier1Match = META_TIER1_RE.exec(outsideQuotes)
      let quotedTier1 = false
      if (!tier1Match) {
        tier1Match = META_TIER1_RE.exec(trimmed)
        quotedTier1 = Boolean(tier1Match)
      }
      if (tier1Match) {
        findings.push({
          line: entry.lineNo,
          column: leadingSpaces + tier1Match.index + 1,
          offset: entry.lineOffset + leadingSpaces + tier1Match.index,
          type: "meta-leak",
          category: "degeneration",
          severity: quotedTier1 ? "advisory" : "blocking",
          review: "mechanical",
          message: `工程词泄漏：「${tier1Match[0]}」是写作流水线术语，正文里不应出现。`,
          excerpt: compact(trimmed.slice(Math.max(0, tier1Match.index - 6), tier1Match.index + 18)),
        })
      } else {
        const outsideDanmu = trimmed.replace(/【[^】\n]*】/g, (seg) => " ".repeat(seg.length))
        const outsideQuoteSpaces = maskQuoted(outsideDanmu).replace(/？/g, " ")
        META_TIER2_RE.lastIndex = 0
        let tier2Match: RegExpExecArray | null
        while ((tier2Match = META_TIER2_RE.exec(outsideDanmu)) !== null) {
          const word = tier2Match[0]!
          if (hasBookWorldCtx && BOOK_WORLD_EXEMPT_META_RE.test(word)) continue
          if (word === "主角" || word === "反派" || word === "男主" || word === "女主" || word === "读者") {
            if (outsideQuoteSpaces[tier2Match.index] === " ") continue
            if (isRealWorldRole(outsideQuoteSpaces, tier2Match.index, word)) continue
          }
          findings.push({
            line: entry.lineNo,
            column: leadingSpaces + tier2Match.index + 1,
            offset: entry.lineOffset + leadingSpaces + tier2Match.index,
            type: "meta-leak",
            category: "degeneration",
            severity: "advisory",
            review: "semantic",
            message: `元信息提示：「${word}」疑似章节结构/工程词混入正文，改成故事内时间或事件锚点。`,
            excerpt: compact(trimmed.slice(Math.max(0, tier2Match.index - 6), tier2Match.index + 18)),
          })
          break
        }
      }
    }
  }

  return findings
}

/**
 * Infers `"short"` vs `"long"` when neither `mode` nor `format` is explicitly supplied.
 * Defaults to `"long"` unless unmistakable short-story structural markers are present
 * (keeping backwards compatibility with all existing short-snippet callers).
 */
export function inferAiPatternMode(input: string, filePath?: string): AiPatternMode {
  if (filePath) {
    const fullPath = path.resolve(filePath)
    if (path.basename(fullPath) === "正文.md") {
      const dir = path.dirname(fullPath)
      if (
        fs.existsSync(path.join(dir, "设定.md")) ||
        fs.existsSync(path.join(dir, "小节大纲.md")) ||
        fs.existsSync(path.join(dir, "题材与大纲.md"))
      ) {
        return "short"
      }
    }
  }

  const lines = String(input || "").split(/\r?\n/)
  let chapterHeadings = 0
  let shortLeadHeading = false
  let shortSectionCount = 0

  for (const raw of lines) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    if (/^(?:#{1,6}\s+)?第\s*[零〇一二三四五六七八九十百千万两\d]+\s*[章节回](?:$|[\s_：:——\-])/.test(trimmed)) {
      chapterHeadings += 1
      continue
    }
    if (/^#{1,4}\s*导语\s*$/.test(trimmed)) {
      shortLeadHeading = true
      continue
    }
    if (/^(?:###\s*\d+\.?|\d+\.)\s*$/.test(trimmed)) {
      shortSectionCount += 1
    }
  }

  if (chapterHeadings > 0) return "long"
  if (shortLeadHeading || shortSectionCount >= 2) return "short"
  return "long"
}

function resolveRequestedMode(input: string, options: AiPatternOptions, filePath?: string): AiPatternMode {
  if (options.mode === "long" || options.mode === "short") return options.mode
  if (options.format === "long" || options.format === "short") return options.format
  return inferAiPatternMode(input, filePath)
}

export function detectAiPatterns(input: string, options: AiPatternOptions = {}): AiPatternReport {
  const mode = resolveRequestedMode(input, options)
  const profile = getAiPatternProfile(mode)
  const whitelist = options.whitelist ?? []
  const includeDegeneration = options.includeDegeneration ?? true
  const exempt = Boolean(options.respectSkip && hasDeslopSkipMarker(input))

  const cleanedRaw = String(input || "").replace(/[\u200B-\u200D\uFEFF]/g, "")
  const maskedInput = maskStyleWhitelist(cleanedRaw, whitelist)
  const rawLines = maskedInput.split(/\r?\n/)

  const lineOffsets: number[] = []
  let runningOffset = 0
  const nlParts = maskedInput.split("\n")
  for (let i = 0; i < nlParts.length; i += 1) {
    lineOffsets.push(runningOffset)
    runningOffset += nlParts[i]!.length + 1
  }

  const proseLines: ProseLine[] = []
  let inFrontMatter = hasYamlFrontMatter(rawLines)
  let fence: { char: string; length: number } | null = null
  let commentOpen = false

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i]!
    const trimmed = line.trim()
    if (inFrontMatter) {
      if (i > 0 && trimmed === "---") inFrontMatter = false
      continue
    }
    const fenceMatch = /^(?:`{3,}|~{3,})/.exec(trimmed)
    if (fence) {
      if (fenceMatch && fenceMatch[0]![0] === fence.char && fenceMatch[0]!.length >= fence.length) {
        fence = null
      }
      continue
    }
    if (fenceMatch && !commentOpen) {
      fence = { char: fenceMatch[0]![0]!, length: fenceMatch[0]!.length }
      continue
    }

    const masked = maskHtmlComments(line, commentOpen)
    commentOpen = masked.open
    if (masked.text !== line && !masked.text.trim()) continue

    proseLines.push({
      text: masked.text,
      stripped: masked.stripped,
      lineNo: i + 1,
      lineOffset: lineOffsets[i] ?? 0,
    })
  }

  let totalChars = 0
  let narrativeChars = 0
  for (const entry of proseLines) {
    const trimmed = entry.text.trim()
    if (!trimmed || isDivider(trimmed) || isStructural(trimmed)) continue
    totalChars += visibleLength(trimmed)
    narrativeChars += visibleLength(stripQuoted(trimmed))
  }

  const { maskedLines: outsidePanels, panelCount } = maskClosedPanels(proseLines)
  const scale = computeDensityScale(totalChars)
  const findings: AiPatternFinding[] = []
  const shortSpoilerSet = new WeakSet<AiPatternFinding>()

  // 1. Not-is comparisons & calm-simile
  findings.push(...findNotIsComparisons(proseLines))
  findings.push(...findCalmSimile(proseLines))

  // 2. Per-line rhetoric, long-paragraph, em-dash & density accumulation
  let dashHits = 0
  let dashNarChars = 0
  let dashFirst: { line: number; col: number; offset: number } | null = null
  const dashSamples: string[] = []

  let microHits = 0
  let microFirst: ProseLine | null = null
  const microSamples: string[] = []

  let negPairHits = 0
  let negPairFirst: ProseLine | null = null
  const negPairSamples: string[] = []

  let stockHits = 0
  let stockFirst: ProseLine | null = null
  const stockSamples: string[] = []

  let abstractHits = 0
  let abstractFirst: ProseLine | null = null
  const abstractSamples: string[] = []

  let clicheHits = 0
  let clicheFirst: ProseLine | null = null
  const clicheSamples: string[] = []

  let metaphorHits = 0
  let metaphorFirst: ProseLine | null = null
  const metaphorSamples: string[] = []

  let reasonHits = 0
  let reasonCore = 0
  let reasonLinks = 0
  let reasonFirst: ProseLine | null = null
  const reasonBuckets = new Set<string>()
  const reasonSamples: string[] = []

  let noticeLines = 0
  let noticeChars = 0
  let noticeHits = 0
  let noticeCore = 0
  let noticeFirst: ProseLine | null = null
  const noticeSamples: string[] = []

  let ellipsisHits = 0
  let ellipsisNarChars = 0
  let ellipsisFirst: ProseLine | null = null
  const ellipsisSamples: string[] = []

  let sijiHits = 0
  let dramCoreHits = 0
  let dramActHits = 0
  let dramFirst: ProseLine | null = null
  const dramSamples: string[] = []

  const pureNarrLens: number[] = []
  let staccatoFirst: ProseLine | null = null
  const staccatoSamples: string[] = []

  const stockNamesFound = new Map<string, ProseLine>()

  let stutterRun = 0
  let stutterStart: ProseLine | null = null
  const stutterSamples: string[] = []
  const flushStutter = (): void => {
    if (stutterRun >= profile.stutterMinRun && stutterStart) {
      findings.push({
        line: stutterStart.lineNo,
        column: 1,
        offset: stutterStart.lineOffset,
        type: "period-stutter",
        category: "prose_rhythm",
        severity: "advisory",
        review: "mechanical",
        message: `碎句号：连续 ${stutterRun} 个极短叙述句无呼吸，按行动主干适当合句。`,
        excerpt: compact(stutterSamples.join(" ")),
      })
    }
    stutterRun = 0
    stutterStart = null
    stutterSamples.length = 0
  }

  const crossWin: Array<{ text: string; original: string; line: ProseLine }> = []

  for (const entry of proseLines) {
    const trimmed = entry.text.trim()
    if (!trimmed) continue
    if (isDivider(trimmed) || isStructural(trimmed)) {
      flushStutter()
      crossWin.length = 0
      continue
    }

    const masked = maskQuoted(entry.text)
    const narrative = stripQuoted(trimmed)
    const narrativeUnclosed = stripQuotedWithUnclosed(trimmed)
    const narLen = visibleLength(narrative)

    for (const stockName of AI_STOCK_NAMES) {
      if (trimmed.includes(stockName) && !stockNamesFound.has(stockName)) {
        stockNamesFound.set(stockName, entry)
      }
    }

    const effectivePara = entry.stripped.trim()
    const longLimit = profile.longParagraphLimit(effectivePara)
    if (effectivePara.length > longLimit) {
      findings.push({
        line: entry.lineNo,
        column: 1,
        offset: entry.lineOffset,
        type: "long-paragraph",
        category: "prose_rhythm",
        severity: "advisory",
        review: "mechanical",
        message: `段落过长（${effectivePara.length} 字）：按镜头/动作/对话切换断段，适应竖屏阅读。`,
        excerpt: compact(effectivePara.slice(0, 40)),
      })
    }

    const dashScanText = maskQuotedWithUnclosed(entry.text)
    dashNarChars += visibleLength(narrativeUnclosed)
    const dashRe = /——+|—|--+/g
    let dm: RegExpExecArray | null
    while ((dm = dashRe.exec(dashScanText)) !== null) {
      if (dm[0]!.length >= 3 && /^—+$/.test(dm[0]!)) continue
      const before = dashScanText.slice(Math.max(0, dm.index - 6), dm.index)
      if (ONOMATOPOEIA_BEFORE_DASH_RE.test(before) || ONOMATOPOEIA_PAIR_BEFORE_DASH_RE.test(before)) continue
      dashHits += 1
      if (!dashFirst) dashFirst = { line: entry.lineNo, col: dm.index + 1, offset: entry.lineOffset + dm.index }
      if (dashSamples.length < 5) {
        dashSamples.push(compact(entry.text.slice(Math.max(0, dm.index - 6), dm.index + dm[0]!.length + 6)))
      }
    }

    VOICE_CONTRAST_RE.lastIndex = 0
    let vm: RegExpExecArray | null
    while ((vm = VOICE_CONTRAST_RE.exec(masked)) !== null) {
      findings.push({
        line: entry.lineNo,
        column: vm.index + 1,
        offset: entry.lineOffset + vm.index,
        type: "voice-contrast",
        category: "tier1_rhetoric",
        severity: "review_required",
        review: "mechanical",
        message: "音量反差腔（「声音不大/不高…却/但…」）：删掉音量铺垫，直接写台词分量或在场者反应。",
        excerpt: compact(entry.text.slice(vm.index, vm.index + vm[0]!.length)),
      })
    }

    const paradeSpans: Array<[number, number]> = []
    for (const re of NEGATION_PARADE_RES) {
      re.lastIndex = 0
      let nm: RegExpExecArray | null
      while ((nm = re.exec(masked)) !== null) {
        paradeSpans.push([nm.index, nm.index + nm[0]!.length])
      }
    }
    paradeSpans.sort((a, b) => a[0] - b[0])
    let lastParadeEnd = -1
    for (const [start, end] of paradeSpans) {
      if (start < lastParadeEnd) {
        lastParadeEnd = Math.max(lastParadeEnd, end)
        continue
      }
      lastParadeEnd = end
      findings.push({
        line: entry.lineNo,
        column: start + 1,
        offset: entry.lineOffset + start,
        type: "negation-parade",
        category: "tier1_rhetoric",
        severity: "review_required",
        review: "mechanical",
        message: "否定排比（「没有X，没有Y…」/「没X…只是Z」）：删掉否定清单，直接写现场实景。",
        excerpt: compact(entry.text.slice(start, end)),
      })
    }

    REVERSE_NOT_IS_RE.lastIndex = 0
    let rm: RegExpExecArray | null
    while ((rm = REVERSE_NOT_IS_RE.exec(masked)) !== null) {
      const idx = rm.index
      if (COMPACT_EITHER_OR_PREV.has(masked[idx - 1] ?? "")) continue
      if (masked[idx + 1] === "不") continue
      if (isAffirmationTagAt(masked, idx)) continue
      if (/^[吗么吧]/.test(rm[2] ?? "")) continue
      findings.push({
        line: entry.lineNo,
        column: idx + 1,
        offset: entry.lineOffset + idx,
        type: "reverse-not-is",
        category: "tier1_rhetoric",
        severity: "review_required",
        review: "mechanical",
        message: "反序对比腔（「是A，不是B」）：删掉后置否定，直接写 A 的具体表现。",
        excerpt: compact(entry.text.slice(idx, idx + rm[0]!.length)),
      })
    }

    DECISION_FRAME_RE.lastIndex = 0
    let fm: RegExpExecArray | null
    while ((fm = DECISION_FRAME_RE.exec(entry.text)) !== null) {
      findings.push({
        line: entry.lineNo,
        column: fm.index + 1,
        offset: entry.lineOffset + fm.index,
        type: "formulaic-parallelism",
        category: "tier2_density",
        severity: "advisory",
        review: "semantic",
        message: "工整栏目句（「至于X不X，怎么X」）：压成角色当下一次判断或直接动作。",
        excerpt: compact(fm[0]!),
      })
    }
    REPEATED_NEGATIVE_VERB_RE.lastIndex = 0
    while ((fm = REPEATED_NEGATIVE_VERB_RE.exec(entry.text)) !== null) {
      const stem = fm[1] ?? ""
      if (PARALLELISM_EXCLUDED_STEMS.has(stem) || (stem.length === 2 && PARALLELISM_EXCLUDED_STEMS.has(stem[0]!))) {
        continue
      }
      findings.push({
        line: entry.lineNo,
        column: fm.index + 1,
        offset: entry.lineOffset + fm.index,
        type: "formulaic-parallelism",
        category: "tier2_density",
        severity: "advisory",
        review: "semantic",
        message: "同动词否定并列（「不V A，不V B」）：确认非必要清单则只保留最有功能的一项。",
        excerpt: compact(fm[0]!),
      })
    }
    PERIOD_NEGATION_ONLY_RE.lastIndex = 0
    while ((fm = PERIOD_NEGATION_ONLY_RE.exec(masked)) !== null) {
      findings.push({
        line: entry.lineNo,
        column: fm.index + 1,
        offset: entry.lineOffset + fm.index,
        type: "formulaic-parallelism",
        category: "tier2_density",
        severity: "advisory",
        review: "semantic",
        message: "跨句「没有A。没有B。只有C。」属于否定铺排对比腔，直接写现场实景。",
        excerpt: compact(entry.text.slice(fm.index, fm.index + fm[0]!.length + 8)),
      })
    }

    if (crossWin.length > 0 && entry.lineNo - crossWin[crossWin.length - 1]!.line.lineNo > 2) {
      crossWin.length = 0
    }
    crossWin.push({ text: maskQuoted(trimmed), original: trimmed, line: entry })
    if (crossWin.length > 3) crossWin.shift()
    if (
      crossWin.length === 3 &&
      CROSS_NEGATION_START.test(crossWin[0]!.text) &&
      CROSS_NEGATION_MIDDLE.test(crossWin[1]!.text) &&
      CROSS_NEGATION_END.test(crossWin[2]!.text)
    ) {
      findings.push({
        line: crossWin[0]!.line.lineNo,
        column: 1,
        offset: crossWin[0]!.line.lineOffset,
        type: "formulaic-parallelism",
        category: "tier2_density",
        severity: "advisory",
        review: "semantic",
        message: "跨段「不是… / 也不是… / 只是…」否定铺排，通读确认是否拖慢画面。",
        excerpt: compact(crossWin.map((w) => w.original).join(" / ")),
      })
    }

    if (narrative.trim().length > 0) {
      ACTION_LIST_VERB_RE.lastIndex = 0
      const verbs: string[] = []
      let am: RegExpExecArray | null
      while ((am = ACTION_LIST_VERB_RE.exec(narrative)) !== null) verbs.push(am[0]!)
      const seps = (narrative.match(/[，、；;]/g) ?? []).length
      if (verbs.length >= 5 && seps >= 4) {
        findings.push({
          line: entry.lineNo,
          column: 1,
          offset: entry.lineOffset,
          type: "action-list-tic",
          category: "prose_rhythm",
          severity: "advisory",
          review: "semantic",
          message: `监控摄像头式动作清单（连续 ${verbs.length} 个通用动作动词）：合并琐碎步骤，补入视角情绪或利害判断。`,
          excerpt: compact(verbs.slice(0, 8).join(" ")),
        })
      }
    }

    if (narLen === 0) {
      flushStutter()
    } else if (!/[。！？!?]/.test(narrative) && narLen <= 8) {
      flushStutter()
    } else {
      for (const s of splitSentences(narrative)) {
        if (visibleLength(s) <= STUTTER_MAX_SENTENCE) {
          if (stutterRun === 0) stutterStart = entry
          stutterRun += 1
          if (stutterSamples.length < 6) stutterSamples.push(s)
        } else {
          flushStutter()
        }
      }
    }

    if (!/^【[^】]+】$/.test(trimmed) && quotedRanges(trimmed).length === 0) {
      const vis = visibleLength(trimmed)
      if (vis > 0) {
        if (!staccatoFirst) staccatoFirst = entry
        pureNarrLens.push(vis)
        if (vis <= profile.staccatoMaxMedian && staccatoSamples.length < 5) {
          staccatoSamples.push(trimmed)
        }
      }
    }

    MICRO_TIC_RE.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = MICRO_TIC_RE.exec(narrative)) !== null) {
      microHits += 1
      if (!microFirst) microFirst = entry
      if (microSamples.length < 6 && !microSamples.includes(m[0]!)) microSamples.push(m[0]!)
    }

    NEGATION_PAIR_RE.lastIndex = 0
    while ((m = NEGATION_PAIR_RE.exec(narrative)) !== null) {
      negPairHits += 1
      if (!negPairFirst) negPairFirst = entry
      if (negPairSamples.length < 4) negPairSamples.push(m[0]!)
    }

    for (const re of STOCK_REACTION_RES) {
      re.lastIndex = 0
      while ((m = re.exec(narrative)) !== null) {
        stockHits += 1
        if (!stockFirst) stockFirst = entry
        const s = sentenceAround(narrative, m.index)
        if (stockSamples.length < 5 && s && !stockSamples.includes(s)) stockSamples.push(s)
      }
    }

    for (const re of ABSTRACT_SUMMARY_RES) {
      re.lastIndex = 0
      while ((m = re.exec(narrative)) !== null) {
        abstractHits += 1
        if (!abstractFirst) abstractFirst = entry
        if (abstractSamples.length < 6 && !abstractSamples.includes(m[0]!)) abstractSamples.push(m[0]!)
      }
    }

    for (const re of CLICHE_RES) {
      re.lastIndex = 0
      while ((m = re.exec(narrative)) !== null) {
        clicheHits += 1
        if (!clicheFirst) clicheFirst = entry
        if (clicheSamples.length < 8 && !clicheSamples.includes(m[0]!)) clicheSamples.push(m[0]!)
      }
    }

    const metaScan = narrative.replace(METAPHOR_COMPOUND_NOUN_RE, (seg) => " ".repeat(seg.length))
    METAPHOR_MARKER_RE.lastIndex = 0
    while ((m = METAPHOR_MARKER_RE.exec(metaScan)) !== null) {
      metaphorHits += 1
      if (!metaphorFirst) metaphorFirst = entry
      const s = sentenceAround(narrative, m.index)
      if (metaphorSamples.length < 5 && s && !metaphorSamples.includes(s)) metaphorSamples.push(s)
    }
    METAPHOR_LIKE_PHRASE_RE.lastIndex = 0
    while ((m = METAPHOR_LIKE_PHRASE_RE.exec(metaScan)) !== null) {
      metaphorHits += 1
      if (!metaphorFirst) metaphorFirst = entry
      const s = sentenceAround(narrative, m.index)
      if (metaphorSamples.length < 5 && s && !metaphorSamples.includes(s)) metaphorSamples.push(s)
    }

    const acceptedSpans: Array<[number, number]> = []
    for (const { key, core, pattern } of REASONING_CHAIN_RES) {
      pattern.lastIndex = 0
      while ((m = pattern.exec(narrative)) !== null) {
        const s = m.index
        const e = s + m[0]!.length
        if (acceptedSpans.some(([a, b]) => s < b && e > a)) continue
        acceptedSpans.push([s, e])
        reasonHits += 1
        if (core) reasonCore += 1
        if (key === "connector" || key === "modal") reasonLinks += 1
        reasonBuckets.add(key)
        if (!reasonFirst) reasonFirst = entry
        if (reasonSamples.length < 8 && !reasonSamples.includes(m[0]!)) reasonSamples.push(m[0]!)
      }
    }

    if (/^【[^】]+】$/.test(trimmed)) {
      noticeLines += 1
      noticeChars += visibleLength(trimmed)
      NOTICE_FORMAL_CORE_RE.lastIndex = 0
      while (NOTICE_FORMAL_CORE_RE.exec(trimmed) !== null) noticeCore += 1
      for (const re of NOTICE_FORMAL_RES) {
        re.lastIndex = 0
        while ((m = re.exec(trimmed)) !== null) {
          noticeHits += 1
          if (!noticeFirst) noticeFirst = entry
          if (noticeSamples.length < 8 && !noticeSamples.includes(m[0]!)) noticeSamples.push(m[0]!)
        }
      }
    }

    ellipsisNarChars += visibleLength(narrativeUnclosed)
    ELLIPSIS_DENSITY_RE.lastIndex = 0
    while ((m = ELLIPSIS_DENSITY_RE.exec(narrativeUnclosed)) !== null) {
      ellipsisHits += 1
      if (!ellipsisFirst) ellipsisFirst = entry
      const s = sentenceAround(narrativeUnclosed, m.index)
      if (ellipsisSamples.length < 5 && s && !ellipsisSamples.includes(s)) ellipsisSamples.push(s)
    }

    DRAMATIC_SIJI_RE.lastIndex = 0
    while (DRAMATIC_SIJI_RE.exec(narrative) !== null) {
      sijiHits += 1
      if (!dramFirst) dramFirst = entry
    }
    DRAMATIC_CORE_RE.lastIndex = 0
    while ((m = DRAMATIC_CORE_RE.exec(narrative)) !== null) {
      dramCoreHits += 1
      if (!dramFirst) dramFirst = entry
      if (dramSamples.length < 6) dramSamples.push(m[0]!)
    }
    DRAMATIC_ACTION_RE.lastIndex = 0
    while ((m = DRAMATIC_ACTION_RE.exec(narrative)) !== null) {
      dramActHits += 1
      if (!dramFirst) dramFirst = entry
      if (dramSamples.length < 6) dramSamples.push(m[0]!)
    }
  }

  flushStutter()

  // 2b. Panel-excluded scans (v0.14.0+): exclamation density, romance cliches, dialectic hedging
  let narExclHits = 0
  let narExclChars = 0
  let totalExclHits = 0
  let totalExclChars = 0
  let exclFirstNar: ProseLine | null = null
  let exclFirstTotal: ProseLine | null = null

  let romHits = 0
  let romHighRisk = 0
  let romWeibuHits = 0
  let romTotalChars = 0
  let romFirst: ProseLine | null = null
  let romHighFirst: ProseLine | null = null
  let romWeibuFirst: ProseLine | null = null
  const romSamples: string[] = []
  const romHighSamples: string[] = []

  for (const entry of outsidePanels) {
    const trimmed = entry.text.trim()
    if (!trimmed || isDivider(trimmed) || isStructural(trimmed)) continue

    const narrative = stripQuoted(trimmed)
    const narrativeUnclosed = stripQuotedWithUnclosed(trimmed)
    narExclChars += visibleLength(narrativeUnclosed)
    totalExclChars += visibleLength(trimmed)
    romTotalChars += visibleLength(trimmed)

    EXCLAMATION_RE.lastIndex = 0
    while (EXCLAMATION_RE.exec(narrativeUnclosed) !== null) {
      narExclHits += 1
      if (!exclFirstNar) exclFirstNar = entry
    }
    EXCLAMATION_RE.lastIndex = 0
    while (EXCLAMATION_RE.exec(trimmed) !== null) {
      totalExclHits += 1
      if (!exclFirstTotal) exclFirstTotal = entry
    }

    const isMonsterCtx = MONSTER_DEVOUR_CTX_RE.test(narrative)
    let m: RegExpExecArray | null
    ROMANCE_CLICHE_NARRATION_RE.lastIndex = 0
    while ((m = ROMANCE_CLICHE_NARRATION_RE.exec(narrative)) !== null) {
      if (m[0] === "拆吞入腹" && isMonsterCtx) continue
      romHits += 1
      if (!romFirst) romFirst = entry
      if (romSamples.length < 6) romSamples.push(m[0]!)
    }
    ROMANCE_CLICHE_PATERNAL_RE.lastIndex = 0
    while ((m = ROMANCE_CLICHE_PATERNAL_RE.exec(trimmed)) !== null) {
      const cleanMatch = m[0]!.replace(/^[“「『"：:\s]+/, "")
      romHits += 1
      if (!romFirst) romFirst = entry
      if (romSamples.length < 6) romSamples.push(cleanMatch)
      if (cleanMatch !== "小白兔") {
        romHighRisk += 1
        if (!romHighFirst) romHighFirst = entry
        if (romHighSamples.length < 6) romHighSamples.push(cleanMatch)
      }
    }
    ROMANCE_CLICHE_HIGH_RISK_RE.lastIndex = 0
    while ((m = ROMANCE_CLICHE_HIGH_RISK_RE.exec(narrative)) !== null) {
      if (m[0] === "拆吞入腹" && isMonsterCtx) continue
      romHighRisk += 1
      if (!romHighFirst) romHighFirst = entry
      if (romHighSamples.length < 6) romHighSamples.push(m[0]!)
    }
    ROMANCE_CLICHE_WEIBUKECHA_RE.lastIndex = 0
    while (ROMANCE_CLICHE_WEIBUKECHA_RE.exec(narrative) !== null) {
      romWeibuHits += 1
      if (!romWeibuFirst) romWeibuFirst = entry
    }
  }

  findings.push(...findQuoteEmphasisTic(proseLines, scale))
  findings.push(...findDialecticHedgingTic(outsidePanels))

  // Profile-specific extra scanners (physical long vs short split)
  if (mode === "long") {
    findings.push(...findOvercompressedProseTic(proseLines))
    findings.push(...findLowConnectiveDensityTic(proseLines))
    findings.push(...findIdlePropDecorationTic(proseLines))
  } else {
    findings.push(...findShortPlasticReactionTic(proseLines, scale))
  }

  // 3. Trailer ending & trailer summary (v0.14.0+ widened window: min(8 lines, 350 chars))
  const maxWinLines = totalChars >= TRAILER_ENDING_LINE_CAP_MIN_DOC_CHARS ? TRAILER_ENDING_WINDOW_MAX_LINES : Number.POSITIVE_INFINITY
  const windowLines: ProseLine[] = []
  let accWinChars = 0
  for (let i = proseLines.length - 1; i >= 0 && accWinChars < TRAILER_ENDING_WINDOW_CHARS && windowLines.length < maxWinLines; i -= 1) {
    const entry = proseLines[i]!
    const trimmed = entry.text.trim()
    if (!trimmed || isDivider(trimmed) || isStructural(trimmed)) continue
    windowLines.unshift(entry)
    accWinChars += visibleLength(stripQuoted(trimmed))
  }

  for (const entry of windowLines) {
    const masked = maskQuoted(entry.text)
    if (!profile.trailer.scanSpoilerAsReview) {
      TRAILER_SPOILER_RE.lastIndex = 0
      let sm: RegExpExecArray | null
      while ((sm = TRAILER_SPOILER_RE.exec(masked)) !== null) {
        const f: AiPatternFinding = {
          line: entry.lineNo,
          column: sm.index + 1,
          offset: entry.lineOffset + sm.index,
          type: "trailer-ending",
          category: "tier1_rhetoric",
          severity: "advisory",
          review: "semantic",
          message:
            profile.trailer.spoilerMessage ??
            "短篇文末信息差/剧透钩子提示：确属后文兑现或火葬场预告可保留，无具体事件支撑则删改。",
          excerpt: compact(entry.text.slice(sm.index, sm.index + sm[0]!.length)),
        }
        shortSpoilerSet.add(f)
        findings.push(f)
      }
      TRAILER_CLICHE_RE.lastIndex = 0
      let cm: RegExpExecArray | null
      while ((cm = TRAILER_CLICHE_RE.exec(masked)) !== null) {
        findings.push({
          line: entry.lineNo,
          column: cm.index + 1,
          offset: entry.lineOffset + cm.index,
          type: "trailer-ending",
          category: "tier1_rhetoric",
          severity: "review_required",
          review: "mechanical",
          message: profile.trailer.endingMessage,
          excerpt: compact(entry.text.slice(cm.index, cm.index + cm[0]!.length)),
        })
      }
    } else {
      TRAILER_ENDING_RE.lastIndex = 0
      let tm: RegExpExecArray | null
      while ((tm = TRAILER_ENDING_RE.exec(masked)) !== null) {
        findings.push({
          line: entry.lineNo,
          column: tm.index + 1,
          offset: entry.lineOffset + tm.index,
          type: "trailer-ending",
          category: "tier1_rhetoric",
          severity: "review_required",
          review: "mechanical",
          message: profile.trailer.endingMessage,
          excerpt: compact(entry.text.slice(tm.index, tm.index + tm[0]!.length)),
        })
      }
    }

    TRAILER_SUMMARY_RE.lastIndex = 0
    let sumMatch: RegExpExecArray | null
    while ((sumMatch = TRAILER_SUMMARY_RE.exec(masked)) !== null) {
      findings.push({
        line: entry.lineNo,
        column: sumMatch.index + 1,
        offset: entry.lineOffset + sumMatch.index,
        type: "trailer-summary",
        category: "tier1_rhetoric",
        severity: "review_required",
        review: "mechanical",
        message: profile.trailer.summaryMessage,
        excerpt: compact(entry.text.slice(sumMatch.index, sumMatch.index + sumMatch[0]!.length)),
      })
    }
  }

  // 4. Aggregate profile-calibrated density findings
  if (dashHits >= profile.emDash.advisoryMinHits && dashFirst) {
    const perKilo = dashNarChars > 0 ? (dashHits / dashNarChars) * 1000 : Number.POSITIVE_INFINITY
    if (
      profile.emDash.allowReviewRequired &&
      dashHits >= profile.emDash.reviewMinHits &&
      perKilo >= profile.emDash.reviewPerKilo
    ) {
      findings.push({
        line: dashFirst.line,
        column: dashFirst.col,
        offset: dashFirst.offset,
        type: "em-dash",
        category: "tier1_rhetoric",
        severity: "review_required",
        review: "mechanical",
        message: `叙述旁白破折号过密（${dashHits} 处，${perKilo.toFixed(1)}/千字）：保留关键转折/系统拍，其余改逗号或冒号。`,
        excerpt: compact(dashSamples.join(" | ")),
      })
    } else if (perKilo >= profile.emDash.advisoryPerKilo) {
      findings.push({
        line: dashFirst.line,
        column: dashFirst.col,
        offset: dashFirst.offset,
        type: "em-dash",
        category: "tier2_density",
        severity: "advisory",
        review: "semantic",
        message: `${profile.emDash.advisoryPrefix}旁白破折号偏密（${dashHits} 处，${perKilo.toFixed(1)}/千字）：减少刷屏。`,
        excerpt: compact(dashSamples.join(" | ")),
      })
    }
  }

  if (narrativeChars > 0 && microFirst && microHits >= 5 && (microHits / narrativeChars) * 1000 >= 6) {
    findings.push({
      line: microFirst.lineNo,
      column: 1,
      offset: microFirst.lineOffset,
      type: "micro-action-tic",
      category: "cliche",
      severity: "advisory",
      review: "mechanical",
      message: `微动作复读：「了下/了一下」补语 ${microHits} 处（${((microHits / narrativeChars) * 1000).toFixed(1)}/千字）。`,
      excerpt: compact(microSamples.join(" ")),
    })
  }

  if (negPairFirst && negPairHits >= profile.negationPairMinHits(scale)) {
    findings.push({
      line: negPairFirst.lineNo,
      column: 1,
      offset: negPairFirst.lineOffset,
      type: "negation-pair-tic",
      category: "tier2_density",
      severity: "advisory",
      review: "semantic",
      message: `否定对偶偏多（「没A，也没B」${negPairHits} 处）：直接写人物做了什么。`,
      excerpt: compact(negPairSamples.join(" | ")),
    })
  }

  if (
    narrativeChars > 0 &&
    stockFirst &&
    stockHits >= profile.stockReaction.minHits &&
    (stockHits / narrativeChars) * 1000 >= profile.stockReaction.perKilo
  ) {
    findings.push({
      line: stockFirst.lineNo,
      column: 1,
      offset: stockFirst.lineOffset,
      type: "stock-reaction-tic",
      category: "cliche",
      severity: "advisory",
      review: "semantic",
      message: `套式反应细节聚集（${stockHits} 处，${((stockHits / narrativeChars) * 1000).toFixed(1)}/千字）：做删除测试，删掉不改变结果的微动作。`,
      excerpt: compact(stockSamples.join(" | ")),
    })
  }

  if (narrativeChars > 0 && abstractFirst && abstractHits >= 3 && (abstractHits / narrativeChars) * 1000 >= 4) {
    findings.push({
      line: abstractFirst.lineNo,
      column: 1,
      offset: abstractFirst.lineOffset,
      type: "abstract-summary-tic",
      category: "cliche",
      severity: "advisory",
      review: "semantic",
      message: `抽象总结复读（${abstractHits} 处）：删掉作者大词盖章，回到角色当下处境与后果。`,
      excerpt: compact(abstractSamples.join(" | ")),
    })
  }

  if (narrativeChars > 0 && clicheFirst && clicheHits >= 8 && (clicheHits / narrativeChars) * 1000 >= 12) {
    findings.push({
      line: clicheFirst.lineNo,
      column: 1,
      offset: clicheFirst.lineOffset,
      type: "cliche-density-tic",
      category: "cliche",
      severity: "advisory",
      review: "mechanical",
      message: `高危禁用套词密度过高（${clicheHits} 处，${((clicheHits / narrativeChars) * 1000).toFixed(1)}/千字）：直接删除或改为具体动作与直白情绪。`,
      excerpt: compact(clicheSamples.join(" ")),
    })
  }

  if (
    narrativeChars > 0 &&
    metaphorFirst &&
    metaphorHits >= profile.metaphorMinHits &&
    (metaphorHits / narrativeChars) * 1000 >= METAPHOR_DENSITY_PER_KILO
  ) {
    findings.push({
      line: metaphorFirst.lineNo,
      column: 1,
      offset: metaphorFirst.lineOffset,
      type: "metaphor-density-tic",
      category: "tier2_density",
      severity: "advisory",
      review: "semantic",
      message: `比喻密度过高：像/像是/仿佛/如同等比喻标记 ${metaphorHits} 处（${((metaphorHits / narrativeChars) * 1000).toFixed(1)}/千字）；删到必要数量并回到具体画面。`,
      excerpt: compact(metaphorSamples.join(" | ")),
    })
  }

  if (
    narrativeChars > 0 &&
    reasonFirst &&
    reasonHits >= 8 &&
    reasonCore >= 4 &&
    reasonLinks >= 3 &&
    reasonBuckets.size >= 2 &&
    (reasonHits / narrativeChars) * 1000 >= 18
  ) {
    findings.push({
      line: reasonFirst.lineNo,
      column: 1,
      offset: reasonFirst.lineOffset,
      type: "reasoning-chain-tic",
      category: "cliche",
      severity: "advisory",
      review: "semantic",
      message: `公文推导解释链过密（${reasonHits} 处）：删掉报告式推演，保留角色口语利害权衡。`,
      excerpt: compact(reasonSamples.join(" | ")),
    })
  }

  if (
    noticeLines >= 4 &&
    noticeChars > 0 &&
    noticeFirst &&
    noticeHits >= 12 &&
    noticeCore >= 5 &&
    (noticeHits / noticeChars) * 1000 >= 60
  ) {
    findings.push({
      line: noticeFirst.lineNo,
      column: 1,
      offset: noticeFirst.lineOffset,
      type: "system-notice-formality-tic",
      category: "tier2_density",
      severity: "advisory",
      review: "semantic",
      message: `系统公告公文腔过密（${noticeHits} 处）：适当白话化或补角色当场后果。`,
      excerpt: compact(noticeSamples.join(" | ")),
    })
  }

  if (
    ellipsisNarChars > 0 &&
    ellipsisFirst &&
    ellipsisHits >= profile.ellipsis.minHits &&
    (ellipsisHits / ellipsisNarChars) * 1000 >= profile.ellipsis.perKilo
  ) {
    findings.push({
      line: ellipsisFirst.lineNo,
      column: 1,
      offset: ellipsisFirst.lineOffset,
      type: "ellipsis-density-tic",
      category: "tier2_density",
      severity: "advisory",
      review: "semantic",
      message: `叙述省略号过密（${ellipsisHits} 处，${((ellipsisHits / ellipsisNarChars) * 1000).toFixed(1)}/千字）。`,
      excerpt: compact(ellipsisSamples.join(" | ")),
    })
  }

  const narExclPerKilo = narExclChars > 0 ? (narExclHits / narExclChars) * 1000 : 0
  const totalExclPerKilo = totalExclChars > 0 ? (totalExclHits / totalExclChars) * 1000 : 0
  if (
    (narExclChars > 0 && narExclHits >= 12 && narExclPerKilo >= profile.exclamation.narPerKilo) ||
    (totalExclChars > 0 &&
      totalExclHits >= profile.exclamation.totalMinHits &&
      totalExclPerKilo >= profile.exclamation.totalPerKilo)
  ) {
    const first = exclFirstNar ?? exclFirstTotal!
    findings.push({
      line: first.lineNo,
      column: 1,
      offset: first.lineOffset,
      type: "exclamation-density-tic",
      category: "tier2_density",
      severity: "advisory",
      review: "semantic",
      message: `感叹号过密（旁白 ${narExclHits} 处 / 全文 ${totalExclHits} 处）：旁白默认用句号，只留给真正爆点。`,
      excerpt: compact(first.text.trim()),
    })
  }

  const dramCorePerKilo = narrativeChars > 0 ? (dramCoreHits / narrativeChars) * 1000 : 0
  const dramActPerKilo = narrativeChars > 0 ? (dramActHits / narrativeChars) * 1000 : 0
  if (
    dramFirst &&
    (sijiHits >= profile.dramatic.sijiMinHits(scale) ||
      (narrativeChars > 0 && dramCoreHits >= profile.dramatic.coreMinHits && dramCorePerKilo >= profile.dramatic.corePerKilo) ||
      (narrativeChars > 0 && dramActHits >= profile.dramatic.actionMinHits && dramActPerKilo >= profile.dramatic.actionPerKilo))
  ) {
    findings.push({
      line: dramFirst.lineNo,
      column: 1,
      offset: dramFirst.lineOffset,
      type: "dramatic-cliche-tic",
      category: "cliche",
      severity: "advisory",
      review: "semantic",
      message: `戏剧套词刷屏（死寂 ${sijiHits} / 核心词 ${dramCoreHits} / 猛地瞬间 ${dramActHits}）：保留最有冲击力的一处。`,
      excerpt: compact([...new Set(dramSamples)].join(" ")),
    })
  }

  if (romTotalChars > 0) {
    const romPerKilo = (romHits / romTotalChars) * 1000
    if (romFirst && romHits >= 3 && romPerKilo >= 1.5) {
      findings.push({
        line: romFirst.lineNo,
        column: 1,
        offset: romFirst.lineOffset,
        type: "romance-cliche-tic",
        category: "cliche",
        severity: "advisory",
        review: "semantic",
        message: `女频油腻/言情套词聚集（${romHits} 处，${romPerKilo.toFixed(1)}/千字）：删掉壁咚标签与物化称呼（已豁免轻笑/低笑）。`,
        excerpt: compact([...new Set(romSamples)].join(" ")),
      })
    } else if (romHighFirst && romHighRisk >= 1) {
      findings.push({
        line: romHighFirst.lineNo,
        column: 1,
        offset: romHighFirst.lineOffset,
        type: "romance-cliche-tic",
        category: "cliche",
        severity: "advisory",
        review: "semantic",
        message: `高危言情 AI 套词提示（${romHighRisk} 处）：改写为具体动作或边界尊重（已豁免轻笑/低笑）。`,
        excerpt: compact([...new Set(romHighSamples)].join(" ")),
      })
    } else if (romWeibuFirst && romWeibuHits >= profile.romance.weibuMinHits(scale)) {
      findings.push({
        line: romWeibuFirst.lineNo,
        column: 1,
        offset: romWeibuFirst.lineOffset,
        type: "romance-cliche-tic",
        category: "cliche",
        severity: "advisory",
        review: "semantic",
        message: profile.romance.weibuMessage(romWeibuHits),
        excerpt: "微不可察",
      })
    }
  }

  if (staccatoFirst && pureNarrLens.length >= 15 && totalChars >= 350) {
    const sorted = [...pureNarrLens].sort((a, b) => a - b)
    const mid = Math.floor(sorted.length / 2)
    const med = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
    if (med <= profile.staccatoMaxMedian) {
      findings.push({
        line: staccatoFirst.lineNo,
        column: 1,
        offset: staccatoFirst.lineOffset,
        type: "staccato-paragraph-tic",
        category: "prose_rhythm",
        severity: "advisory",
        review: "semantic",
        message: `极碎电报体：纯叙述段 ${pureNarrLens.length} 段，段长中位数仅 ${med} 字（≤${profile.staccatoMaxMedian} 字）。`,
        excerpt: compact(staccatoSamples.join(" | ")),
      })
    }
  }

  if (stockNamesFound.size >= 2) {
    const entries = [...stockNamesFound.entries()]
    const first = entries[0]![1]
    findings.push({
      line: first.lineNo,
      column: 1,
      offset: first.lineOffset,
      type: "ai-stock-name-cluster",
      category: "cliche",
      severity: "advisory",
      review: "semantic",
      message: `高频 AI 套名扎堆（${entries.map(([n]) => n).join("、")}）：立项建卡时建议更换更有辨识度的姓名（正文去味禁擅改已有角色名）。`,
      excerpt: compact(entries.map(([n]) => n).join(" / ")),
    })
  }

  // 5. Apply profile-calibrated density severity gates (including short-mode advisory noise floors)
  const countsByType = new Map<AiPatternType, number>()
  let trailerClicheCount = 0
  for (const f of findings) {
    countsByType.set(f.type, (countsByType.get(f.type) ?? 0) + 1)
    if (f.type === "trailer-ending" && !shortSpoilerSet.has(f)) {
      trailerClicheCount += 1
    }
  }
  const notIsCombined = (countsByType.get("not-is-comparison") ?? 0) + (countsByType.get("reverse-not-is") ?? 0)
  const notIsThreshold = profile.notIsBlockingThreshold(scale)

  const gatedFindings: AiPatternFinding[] = []
  for (const f of findings) {
    let escalate: boolean | null = null
    if (f.type === "not-is-comparison" || f.type === "reverse-not-is") {
      if (notIsCombined < profile.notIsAdvisoryMinHits) continue
      escalate = notIsCombined >= notIsThreshold
    } else if (f.type === "voice-contrast") {
      const vcCount = countsByType.get("voice-contrast") ?? 0
      if (vcCount < profile.voiceContrastAdvisoryMinHits) continue
      escalate = vcCount >= VOICE_CONTRAST_BLOCKING_MIN_HITS * scale
    } else if (f.type === "calm-simile") {
      escalate = (countsByType.get("calm-simile") ?? 0) >= CALM_SIMILE_BLOCKING_MIN_HITS * scale
    } else if (f.type === "negation-parade") {
      const npCount = countsByType.get("negation-parade") ?? 0
      if (npCount < profile.negationParadeAdvisoryMinHits) continue
      escalate = npCount >= NEGATION_PARADE_BLOCKING_MIN_HITS * scale
    } else if (f.type === "trailer-ending") {
      escalate = !profile.trailer.scanSpoilerAsReview
        ? !shortSpoilerSet.has(f) && trailerClicheCount >= TRAILER_ENDING_BLOCKING_MIN_HITS
        : (countsByType.get("trailer-ending") ?? 0) >= TRAILER_ENDING_BLOCKING_MIN_HITS
    }

    if (escalate === true) {
      f.severity = "review_required"
      f.review = "mechanical"
    } else if (escalate === false) {
      f.severity = "advisory"
      f.review = "semantic"
    }
    gatedFindings.push(f)
  }

  // 6. Optional deterministic degeneration & leakage guards (never exempted by 去味:跳过)
  const degenFindings = includeDegeneration ? detectDegeneration(proseLines) : []

  const finalStyleFindings = exempt
    ? gatedFindings.map((f) =>
        f.severity === "blocking" || f.severity === "review_required"
          ? { ...f, severity: "advisory" as const, exempted: "去味:跳过" }
          : f,
      )
    : gatedFindings

  const allFindings = [...finalStyleFindings, ...degenFindings].sort(
    (a, b) => a.line - b.line || a.column - b.column || a.offset - b.offset,
  )

  const blocking = allFindings.filter((f) => f.severity === "blocking").length
  const reviewRequired = allFindings.filter((f) => f.severity === "review_required").length
  const advisory = allFindings.filter((f) => f.severity === "advisory").length

  return {
    mode,
    totalChars,
    narrativeChars,
    panelCount,
    findings: allFindings,
    counts: {
      blocking,
      review_required: reviewRequired,
      advisory,
      total: allFindings.length,
    },
    passed: blocking === 0,
    needsReview: reviewRequired > 0,
    exemptedBySkipMarker: exempt,
  }
}

export function detectAiPatternsFile(filePath: string, options: AiPatternOptions = {}): AiPatternReport {
  const fullPath = path.resolve(filePath)
  const content = fs.readFileSync(fullPath, "utf-8")
  const whitelist = options.whitelist ?? loadStyleWhitelist(fullPath)
  const mode = resolveRequestedMode(content, options, fullPath)
  return detectAiPatterns(content, { ...options, mode, whitelist })
}

/**
 * Single-line summary format matching oh-story v0.14.0+ `check-ai-patterns.js --summary`
 * (used by decoupled `story-review` to surface count without prose S1-S4 grading).
 */
export function formatAiPatternsSummaryLine(report: AiPatternReport): string {
  const byType = new Map<AiPatternType, number>()
  for (const f of report.findings) {
    byType.set(f.type, (byType.get(f.type) ?? 0) + 1)
  }
  const top = [...byType.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([k, v]) => `${k}:${v}`)
    .join(", ")
  const suffix = top ? ` (${top})` : ""
  return `summary: mode=${report.mode} total=${report.counts.total} blocking=${report.counts.blocking} review_required=${report.counts.review_required} advisory=${report.counts.advisory}${suffix}`
}
