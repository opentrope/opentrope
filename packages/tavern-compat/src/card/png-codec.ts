/**
 * OpenTrope Tavern Compatibility Engine — CCv2 / CCv3 PNG & JSON Codec
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 * Copyright (C) 2026 OpenTrope Contributors
 *
 * PNG text chunk (`tEXt`/`zTXt`/`iTXt`) encoding and Character Card V2/V3
 * normalization logic is adapted for compatibility with SillyTavern (AGPL-3.0)
 * and the Character Card V2/V3 specifications.
 */

import { deflateSync, inflateSync } from "node:zlib"
import type {
  CharacterBook,
  CharacterBookEntry,
  CharacterCardData,
  CharacterCardExtensions,
  CharacterCardV2,
  CharacterCardV3,
  DecodedCardResult,
  EncodePngOptions,
} from "../types.ts"

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])

// Precompute IEEE 802.3 CRC-32 table (standard PNG chunk CRC)
const CRC_TABLE = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  CRC_TABLE[n] = c >>> 0
}

function crc32(typeBytes: Uint8Array, data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < typeBytes.length; i++) {
    crc = CRC_TABLE[(crc ^ typeBytes[i]) & 0xff] ^ (crc >>> 8)
  }
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function readUint32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] << 24) |
      (buf[offset + 1] << 16) |
      (buf[offset + 2] << 8) |
      buf[offset + 3]) >>>
    0
  )
}

function writeUint32BE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = (value >>> 24) & 0xff
  buf[offset + 1] = (value >>> 16) & 0xff
  buf[offset + 2] = (value >>> 8) & 0xff
  buf[offset + 3] = value & 0xff
}

function assertPngSignature(buf: Uint8Array): void {
  if (buf.length < 8) {
    throw new Error("Invalid PNG buffer: too short")
  }
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== PNG_SIGNATURE[i]) {
      throw new Error("Invalid PNG signature")
    }
  }
}

interface RawPngChunk {
  type: string
  data: Uint8Array
}

function parsePngChunks(buf: Uint8Array): RawPngChunk[] {
  assertPngSignature(buf)
  const chunks: RawPngChunk[] = []
  let offset = 8
  while (offset + 12 <= buf.length) {
    const length = readUint32BE(buf, offset)
    const type = String.fromCharCode(
      buf[offset + 4],
      buf[offset + 5],
      buf[offset + 6],
      buf[offset + 7],
    )
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > buf.length) {
      throw new Error(`Truncated PNG chunk "${type}" at offset ${offset}`)
    }
    const data = buf.subarray(dataStart, dataEnd)
    chunks.push({ type, data })
    offset = dataEnd + 4
    if (type === "IEND") {
      break
    }
  }
  return chunks
}

function serializePngChunks(chunks: RawPngChunk[]): Uint8Array {
  let totalLength = 8
  for (const chunk of chunks) {
    totalLength += 12 + chunk.data.length
  }
  const out = new Uint8Array(totalLength)
  out.set(PNG_SIGNATURE, 0)
  let offset = 8
  for (const chunk of chunks) {
    const typeBytes = new Uint8Array(4)
    for (let i = 0; i < 4; i++) {
      typeBytes[i] = chunk.type.charCodeAt(i) & 0xff
    }
    writeUint32BE(out, offset, chunk.data.length)
    out.set(typeBytes, offset + 4)
    out.set(chunk.data, offset + 8)
    const crc = crc32(typeBytes, chunk.data)
    writeUint32BE(out, offset + 8 + chunk.data.length, crc)
    offset += 12 + chunk.data.length
  }
  return out
}

function findNullByte(buf: Uint8Array, start: number): number {
  for (let i = start; i < buf.length; i++) {
    if (buf[i] === 0) return i
  }
  return -1
}

function decodeLatin1(bytes: Uint8Array): string {
  let result = ""
  for (let i = 0; i < bytes.length; i++) {
    result += String.fromCharCode(bytes[i])
  }
  return result
}

function encodeLatin1(str: string): Uint8Array {
  const out = new Uint8Array(str.length)
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff
  }
  return out
}

const textDecoderUtf8 = new TextDecoder("utf-8")
const textEncoderUtf8 = new TextEncoder()

interface DecodedTextChunk {
  type: "tEXt" | "zTXt" | "iTXt"
  keyword: string
  text: string
}

function decodeTextChunk(chunk: RawPngChunk): DecodedTextChunk | null {
  const { type, data } = chunk
  if (type === "tEXt") {
    const nul = findNullByte(data, 0)
    if (nul < 0) return null
    const keyword = decodeLatin1(data.subarray(0, nul))
    const text = decodeLatin1(data.subarray(nul + 1))
    return { type, keyword, text }
  }

  if (type === "zTXt") {
    const nul = findNullByte(data, 0)
    if (nul < 0 || nul + 2 > data.length) return null
    const keyword = decodeLatin1(data.subarray(0, nul))
    const compressionMethod = data[nul + 1]
    if (compressionMethod !== 0) {
      throw new Error(`Unsupported zTXt compression method: ${compressionMethod}`)
    }
    const inflated = inflateSync(data.subarray(nul + 2))
    const text = decodeLatin1(inflated)
    return { type, keyword, text }
  }

  if (type === "iTXt") {
    const nul = findNullByte(data, 0)
    if (nul < 0 || nul + 3 > data.length) return null
    const keyword = decodeLatin1(data.subarray(0, nul))
    const compressionFlag = data[nul + 1]
    const compressionMethod = data[nul + 2]
    const langEnd = findNullByte(data, nul + 3)
    if (langEnd < 0) return null
    const translatedEnd = findNullByte(data, langEnd + 1)
    if (translatedEnd < 0) return null
    const rawPayload = data.subarray(translatedEnd + 1)
    let textBytes: Uint8Array
    if (compressionFlag === 1) {
      if (compressionMethod !== 0) {
        throw new Error(
          `Unsupported iTXt compression method: ${compressionMethod}`,
        )
      }
      textBytes = new Uint8Array(inflateSync(rawPayload))
    } else {
      textBytes = rawPayload
    }
    const text = textDecoderUtf8.decode(textBytes)
    return { type, keyword, text }
  }

  return null
}

function encodeTextChunk(
  type: "tEXt" | "zTXt" | "iTXt",
  keyword: string,
  text: string,
): RawPngChunk {
  const keyBytes = encodeLatin1(keyword)
  if (type === "tEXt") {
    const textBytes = encodeLatin1(text)
    const data = new Uint8Array(keyBytes.length + 1 + textBytes.length)
    data.set(keyBytes, 0)
    data[keyBytes.length] = 0
    data.set(textBytes, keyBytes.length + 1)
    return { type: "tEXt", data }
  }

  if (type === "zTXt") {
    const compressed = new Uint8Array(deflateSync(encodeLatin1(text)))
    const data = new Uint8Array(keyBytes.length + 2 + compressed.length)
    data.set(keyBytes, 0)
    data[keyBytes.length] = 0
    data[keyBytes.length + 1] = 0 // zlib deflate
    data.set(compressed, keyBytes.length + 2)
    return { type: "zTXt", data }
  }

  // iTXt (uncompressed UTF-8 for universal readability)
  const utf8Bytes = textEncoderUtf8.encode(text)
  // keyword + \0 + compFlag(0) + compMethod(0) + langTag(\0) + translatedKey(\0) + text
  const data = new Uint8Array(keyBytes.length + 5 + utf8Bytes.length)
  data.set(keyBytes, 0)
  data[keyBytes.length] = 0
  data[keyBytes.length + 1] = 0
  data[keyBytes.length + 2] = 0
  data[keyBytes.length + 3] = 0
  data[keyBytes.length + 4] = 0
  data.set(utf8Bytes, keyBytes.length + 5)
  return { type: "iTXt", data }
}

function decodeBase64Utf8(base64Str: string): string {
  const cleaned = base64Str.replace(/\s+/g, "")
  return Buffer.from(cleaned, "base64").toString("utf-8")
}

function encodeBase64Utf8(utf8Str: string): string {
  return Buffer.from(utf8Str, "utf-8").toString("base64")
}

// ---------------------------------------------------------------------------
// Character Book & Card Normalization (Lossless Preservation)
// ---------------------------------------------------------------------------

function normalizeCharacterBookEntry(
  raw: Record<string, unknown>,
  fallbackIndex: number,
): CharacterBookEntry {
  const keys = Array.isArray(raw.keys)
    ? raw.keys.map((k) => String(k))
    : Array.isArray(raw.key)
      ? raw.key.map((k) => String(k))
      : []

  const secondaryKeys = Array.isArray(raw.secondary_keys)
    ? raw.secondary_keys.map((k) => String(k))
    : Array.isArray(raw.keysecondary)
      ? raw.keysecondary.map((k) => String(k))
      : []

  // Preserve exact numeric insertion_order (including negative integers!)
  const rawOrder =
    typeof raw.insertion_order === "number"
      ? raw.insertion_order
      : typeof raw.order === "number"
        ? raw.order
        : fallbackIndex

  const enabled =
    typeof raw.enabled === "boolean"
      ? raw.enabled
      : typeof raw.disable === "boolean"
        ? !raw.disable
        : true

  const extensions =
    raw.extensions && typeof raw.extensions === "object" && !Array.isArray(raw.extensions)
      ? { ...(raw.extensions as Record<string, unknown>) }
      : {}

  const entry: CharacterBookEntry = {
    ...raw,
    id:
      raw.id !== undefined
        ? (raw.id as number | string)
        : raw.uid !== undefined
          ? (raw.uid as number | string)
          : fallbackIndex,
    keys,
    secondary_keys: secondaryKeys,
    comment: typeof raw.comment === "string" ? raw.comment : typeof raw.name === "string" ? raw.name : "",
    content: typeof raw.content === "string" ? raw.content : "",
    constant: Boolean(raw.constant),
    selective: raw.selective !== undefined ? Boolean(raw.selective) : true,
    insertion_order: rawOrder,
    enabled,
    position:
      raw.position !== undefined
        ? (raw.position as CharacterBookEntry["position"])
        : "before_char",
    extensions,
  }

  return entry
}

function normalizeCharacterBook(raw: unknown): CharacterBook | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const obj = raw as Record<string, unknown>
  const rawEntries = obj.entries
  let entries: CharacterBookEntry[] = []

  if (Array.isArray(rawEntries)) {
    entries = rawEntries
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item, idx) => normalizeCharacterBookEntry(item, idx))
  } else if (rawEntries && typeof rawEntries === "object") {
    entries = Object.entries(rawEntries as Record<string, unknown>)
      .filter(([, item]) => Boolean(item && typeof item === "object"))
      .map(([key, item], idx) => {
        const rec = item as Record<string, unknown>
        const fallbackId = Number.isNaN(Number(key)) ? idx : Number(key)
        return normalizeCharacterBookEntry(
          rec.id === undefined && rec.uid === undefined ? { id: fallbackId, ...rec } : rec,
          idx,
        )
      })
  }

  return {
    ...obj,
    name: typeof obj.name === "string" ? obj.name : undefined,
    description: typeof obj.description === "string" ? obj.description : undefined,
    scan_depth: typeof obj.scan_depth === "number" ? obj.scan_depth : undefined,
    token_budget: typeof obj.token_budget === "number" ? obj.token_budget : undefined,
    recursive_scanning:
      typeof obj.recursive_scanning === "boolean"
        ? obj.recursive_scanning
        : undefined,
    extensions:
      obj.extensions && typeof obj.extensions === "object"
        ? { ...(obj.extensions as Record<string, unknown>) }
        : {},
    entries,
  }
}

function normalizeExtensions(raw: unknown): CharacterCardExtensions {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {}
  }
  // Shallow clone preserving all custom & standard fields (opentrope, regex_scripts, tavern_helper, depth_prompt, etc.)
  return { ...(raw as CharacterCardExtensions) }
}

function normalizeCardData(raw: Record<string, unknown>): CharacterCardData {
  const extensions = normalizeExtensions(raw.extensions)
  const characterBook = normalizeCharacterBook(raw.character_book)

  const data: CharacterCardData = {
    ...raw,
    name: typeof raw.name === "string" ? raw.name : "",
    description: typeof raw.description === "string" ? raw.description : "",
    personality: typeof raw.personality === "string" ? raw.personality : "",
    scenario: typeof raw.scenario === "string" ? raw.scenario : "",
    first_mes: typeof raw.first_mes === "string" ? raw.first_mes : "",
    mes_example: typeof raw.mes_example === "string" ? raw.mes_example : "",
    creator_notes:
      typeof raw.creator_notes === "string"
        ? raw.creator_notes
        : typeof raw.creatorcomment === "string"
          ? raw.creatorcomment
          : "",
    system_prompt: typeof raw.system_prompt === "string" ? raw.system_prompt : "",
    post_history_instructions:
      typeof raw.post_history_instructions === "string"
        ? raw.post_history_instructions
        : "",
    alternate_greetings: Array.isArray(raw.alternate_greetings)
      ? raw.alternate_greetings.map((g) => String(g))
      : [],
    tags: Array.isArray(raw.tags) ? raw.tags.map((t) => String(t)) : [],
    creator: typeof raw.creator === "string" ? raw.creator : "",
    character_version:
      typeof raw.character_version === "string" ? raw.character_version : "",
    extensions,
  }

  if (characterBook) {
    data.character_book = characterBook
  }

  return data
}

/**
 * Normalize any CCv1, CCv2, or CCv3 card object to canonical `CharacterCardV3`
 * while losslessly preserving all extensions (`opentrope`, `regex_scripts`,
 * `tavern_helper`, `depth_prompt`, `character_book`) and unknown fields.
 */
export function normalizeToV3(raw: unknown): CharacterCardV3 {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Invalid character card payload: expected object")
  }
  const obj = raw as Record<string, unknown>

  if (obj.data && typeof obj.data === "object" && !Array.isArray(obj.data)) {
    const data = normalizeCardData(obj.data as Record<string, unknown>)
    return {
      ...obj,
      spec: "chara_card_v3",
      spec_version:
        obj.spec === "chara_card_v3" && typeof obj.spec_version === "string"
          ? obj.spec_version
          : "3.0",
      data,
    }
  }

  // Legacy V1 flat format
  const data = normalizeCardData(obj)
  return {
    spec: "chara_card_v3",
    spec_version: "3.0",
    data,
  }
}

/**
 * Export a `CharacterCardV3` as a SillyTavern-compatible `CharacterCardV2`
 * while preserving all `data.extensions` (including `opentrope`, `regex_scripts`,
 * `tavern_helper`, `depth_prompt`) and `character_book` losslessly.
 */
export function exportAsV2(card: CharacterCardV3): CharacterCardV2 {
  return {
    spec: "chara_card_v2",
    spec_version: "2.0",
    data: structuredClone(card.data),
  }
}

// ---------------------------------------------------------------------------
// Public JSON & PNG Codec Functions
// ---------------------------------------------------------------------------

export function decodeCardFromJson(
  raw: string | Record<string, unknown>,
): CharacterCardV3 {
  const parsed = typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw
  return normalizeToV3(parsed)
}

export function encodeCardToJson(
  card: CharacterCardV3 | CharacterCardV2,
  pretty = true,
): string {
  const normalized = normalizeToV3(card)
  return JSON.stringify(normalized, null, pretty ? 2 : undefined)
}

/**
 * Decode a CCv2 / CCv3 Character Card from a PNG image buffer.
 * Supports `tEXt`, `zTXt`, and `iTXt` chunks; prefers `ccv3` over `chara`.
 */
export function decodeCardFromPng(pngBuffer: Uint8Array): DecodedCardResult {
  const chunks = parsePngChunks(pngBuffer)
  const textChunks: DecodedTextChunk[] = []

  for (const chunk of chunks) {
    if (chunk.type === "tEXt" || chunk.type === "zTXt" || chunk.type === "iTXt") {
      const decoded = decodeTextChunk(chunk)
      if (decoded) {
        textChunks.push(decoded)
      }
    }
  }

  const ccv3Chunk = textChunks.find(
    (c) => c.keyword.toLowerCase() === "ccv3",
  )
  const charaChunk = textChunks.find(
    (c) => c.keyword.toLowerCase() === "chara",
  )
  const chosen = ccv3Chunk ?? charaChunk

  if (!chosen) {
    throw new Error(
      'PNG does not contain a "ccv3" or "chara" character card metadata chunk',
    )
  }

  const jsonText = decodeBase64Utf8(chosen.text)
  const parsed = JSON.parse(jsonText) as Record<string, unknown>

  let sourceFormat: "ccv3" | "ccv2" | "v1" = "v1"
  if (parsed.spec === "chara_card_v3") {
    sourceFormat = "ccv3"
  } else if (parsed.spec === "chara_card_v2") {
    sourceFormat = "ccv2"
  }

  const card = normalizeToV3(parsed)

  return {
    card,
    sourceFormat,
    chunkType: chosen.type,
    chunkKeyword: chosen.keyword.toLowerCase() === "ccv3" ? "ccv3" : "chara",
    rawChunks: textChunks.map((c) => ({ type: c.type, keyword: c.keyword })),
  }
}

/**
 * Embed a Character Card into a PNG buffer, preserving all image chunks
 * while replacing any prior `chara`/`ccv3` metadata chunks.
 */
export function encodeCardToPng(
  pngBuffer: Uint8Array,
  card: CharacterCardV3 | CharacterCardV2,
  opts: EncodePngOptions = {},
): Uint8Array {
  const {
    writeBothChunks = true,
    chunkType = "tEXt",
    includeLegacyTopLevel = false,
  } = opts

  const v3 = normalizeToV3(card)
  const chunks = parsePngChunks(pngBuffer)

  // Keep all non-card chunks, removing existing `chara` and `ccv3` text chunks
  const preserved: RawPngChunk[] = []
  let iendChunk: RawPngChunk | null = null

  for (const chunk of chunks) {
    if (chunk.type === "IEND") {
      iendChunk = chunk
      continue
    }
    if (chunk.type === "tEXt" || chunk.type === "zTXt" || chunk.type === "iTXt") {
      const decoded = decodeTextChunk(chunk)
      if (
        decoded &&
        (decoded.keyword.toLowerCase() === "chara" ||
          decoded.keyword.toLowerCase() === "ccv3")
      ) {
        continue
      }
    }
    preserved.push(chunk)
  }

  const v3PayloadObj: Record<string, unknown> = includeLegacyTopLevel
    ? {
        name: v3.data.name,
        description: v3.data.description,
        personality: v3.data.personality,
        scenario: v3.data.scenario,
        first_mes: v3.data.first_mes,
        mes_example: v3.data.mes_example,
        creatorcomment: v3.data.creator_notes,
        tags: v3.data.tags,
        ...v3,
      }
    : v3

  const ccv3Encoded = encodeBase64Utf8(JSON.stringify(v3PayloadObj))

  if (writeBothChunks) {
    const v2 = exportAsV2(v3)
    const v2PayloadObj: Record<string, unknown> = includeLegacyTopLevel
      ? {
          name: v2.data.name,
          description: v2.data.description,
          personality: v2.data.personality,
          scenario: v2.data.scenario,
          first_mes: v2.data.first_mes,
          mes_example: v2.data.mes_example,
          creatorcomment: v2.data.creator_notes,
          tags: v2.data.tags,
          ...v2,
        }
      : v2
    const charaEncoded = encodeBase64Utf8(JSON.stringify(v2PayloadObj))
    preserved.push(encodeTextChunk(chunkType, "chara", charaEncoded))
    preserved.push(encodeTextChunk(chunkType, "ccv3", ccv3Encoded))
  } else {
    preserved.push(encodeTextChunk(chunkType, "ccv3", ccv3Encoded))
  }

  preserved.push(iendChunk ?? { type: "IEND", data: new Uint8Array(0) })
  return serializePngChunks(preserved)
}

/**
 * Create a valid minimal 1x1 transparent PNG image buffer (useful for exporting
 * pure-JSON cards to PNG without a custom avatar, or for synthetic testing).
 */
export function createMinimalPng(): Uint8Array {
  // 1x1 RGBA (bit depth 8, color type 6)
  const ihdr = new Uint8Array(13)
  writeUint32BE(ihdr, 0, 1) // width = 1
  writeUint32BE(ihdr, 4, 1) // height = 1
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // interlace

  // Single scanline: filter byte 0 + 4 RGBA bytes
  const rawScanline = new Uint8Array([0, 0, 0, 0, 0])
  const idat = new Uint8Array(deflateSync(rawScanline))

  return serializePngChunks([
    { type: "IHDR", data: ihdr },
    { type: "IDAT", data: idat },
    { type: "IEND", data: new Uint8Array(0) },
  ])
}
