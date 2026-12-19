/**
 * @opentrope/story-core — Zero-Dependency Standards-Compliant ZIP Archive Codec
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Implements PKWARE ZIP (STORE / DEFLATE, UTF-8 bit 11, IEEE 802.3 CRC-32)
 * using Node/Bun built-ins (`node:zlib`) with strict zip-slip, symlink,
 * entry-count, and decompression-bomb safeguards.
 */

import { deflateRawSync, inflateRawSync } from "node:zlib"

const LOCAL_FILE_HEADER_SIG = 0x04034b50
const CENTRAL_DIR_HEADER_SIG = 0x02014b50
const EOCD_SIG = 0x06054b50

const ZIP_VERSION = 20
const VERSION_MADE_BY_UNIX = (3 << 8) | ZIP_VERSION
const FLAG_ENCRYPTED = 0x0001
const FLAG_DATA_DESCRIPTOR = 0x0008
const FLAG_UTF8 = 0x0800
const METHOD_STORE = 0
const METHOD_DEFLATE = 8
const UNIX_REGULAR_FILE_ATTR = (0o100644 << 16) >>> 0
const UNIX_FILE_TYPE_MASK = 0o170000
const UNIX_SYMLINK_MODE = 0o120000

const MAX_EOCD_SEARCH = 65_557
const WINDOWS_DRIVE_RE = /^[A-Za-z]:/
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/

const encoder = new TextEncoder()
const decoder = new TextDecoder("utf-8", { fatal: true })

export const DEFAULT_ZIP_MAX_FILES = 5_000
export const DEFAULT_ZIP_MAX_TOTAL_BYTES = 256 * 1024 * 1024
export const DEFAULT_ZIP_MAX_ENTRY_BYTES = 128 * 1024 * 1024

export interface ZipArchiveEntry {
  readonly name: string
  readonly data: Uint8Array
  readonly mtime?: Date
}

export interface ZipReadLimits {
  readonly maxFiles?: number
  readonly maxTotalBytes?: number
  readonly maxEntryBytes?: number
}

export class ZipSecurityError extends Error {
  readonly code:
    | "INVALID_ARCHIVE"
    | "UNSAFE_PATH"
    | "SYMLINK_FORBIDDEN"
    | "TOO_MANY_FILES"
    | "SIZE_LIMIT_EXCEEDED"
    | "DUPLICATE_ENTRY"
    | "HEADER_MISMATCH"
    | "CRC_MISMATCH"
    | "UNSUPPORTED_FEATURE"

  constructor(code: ZipSecurityError["code"], message: string) {
    super(message)
    this.name = "ZipSecurityError"
    this.code = code
  }
}

const CRC32_TABLE = buildCrc32Table()

function buildCrc32Table(): Uint32Array {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let crc = i
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
    }
    table[i] = crc >>> 0
  }
  return table
}

export function computeCrc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function toDosDateTime(date: Date): { readonly time: number; readonly date: number } {
  const year = Math.min(2107, Math.max(1980, date.getUTCFullYear()))
  const month = date.getUTCMonth() + 1
  const day = date.getUTCDate()
  const hours = date.getUTCHours()
  const minutes = date.getUTCMinutes()
  const seconds = Math.floor(date.getUTCSeconds() / 2)
  return {
    time: ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f),
    date: (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f),
  }
}

/**
 * Validates that a ZIP archive path is strictly relative, uses POSIX `/` separators,
 * contains no `..`, `.`, null/control chars, backslashes, or drive prefixes.
 */
export function validateArchiveEntryPath(
  rawPath: string,
  options?: { readonly allowTrailingSlash?: boolean },
): string {
  if (!rawPath) {
    throw new ZipSecurityError("UNSAFE_PATH", "Archive entry path must not be empty")
  }
  if (CONTROL_CHAR_RE.test(rawPath)) {
    throw new ZipSecurityError("UNSAFE_PATH", `Archive entry path contains control characters: ${JSON.stringify(rawPath)}`)
  }
  if (rawPath.includes("\\")) {
    throw new ZipSecurityError("UNSAFE_PATH", `Archive entry path must not contain backslashes: ${rawPath}`)
  }
  if (rawPath.startsWith("/")) {
    throw new ZipSecurityError("UNSAFE_PATH", `Archive entry path must not be absolute: ${rawPath}`)
  }
  if (WINDOWS_DRIVE_RE.test(rawPath)) {
    throw new ZipSecurityError("UNSAFE_PATH", `Archive entry path must not contain a drive prefix: ${rawPath}`)
  }

  const trimmed = options?.allowTrailingSlash && rawPath.endsWith("/") ? rawPath.slice(0, -1) : rawPath
  if (!trimmed) {
    throw new ZipSecurityError("UNSAFE_PATH", `Archive entry path resolves to root: ${rawPath}`)
  }
  if (trimmed.endsWith("/")) {
    throw new ZipSecurityError("UNSAFE_PATH", `Archive entry path must not end with '/': ${rawPath}`)
  }

  const segments = trimmed.split("/")
  for (const segment of segments) {
    if (!segment || segment === "." || segment === "..") {
      throw new ZipSecurityError("UNSAFE_PATH", `Archive entry path contains unsafe segment: ${rawPath}`)
    }
    if (WINDOWS_DRIVE_RE.test(segment)) {
      throw new ZipSecurityError("UNSAFE_PATH", `Archive entry path contains drive segment: ${rawPath}`)
    }
  }

  return trimmed
}

/**
 * Encodes entries into a standard PKWARE ZIP archive with UTF-8 filenames and DEFLATE compression.
 */
export function createZipArchive(entries: readonly ZipArchiveEntry[]): Uint8Array {
  if (entries.length > 0xffff) {
    throw new ZipSecurityError("TOO_MANY_FILES", `ZIP archive exceeds 65,535 entry limit (${entries.length})`)
  }

  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let localOffset = 0
  let centralSize = 0
  const fallbackDate = new Date()

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name)
    if (nameBytes.length > 0xffff) {
      throw new ZipSecurityError("INVALID_ARCHIVE", `Archive entry name too long: ${entry.name}`)
    }

    const rawData = entry.data
    const crc = computeCrc32(rawData)
    const deflated = rawData.byteLength > 0 ? new Uint8Array(deflateRawSync(rawData)) : rawData
    const useDeflate = rawData.byteLength > 0 && deflated.byteLength < rawData.byteLength
    const payload = useDeflate ? deflated : rawData
    const method = useDeflate ? METHOD_DEFLATE : METHOD_STORE
    const dos = toDosDateTime(entry.mtime ?? fallbackDate)

    if (rawData.byteLength > 0xffffffff || payload.byteLength > 0xffffffff || localOffset > 0xffffffff) {
      throw new ZipSecurityError("SIZE_LIMIT_EXCEEDED", "Archive exceeds standard 32-bit ZIP size limit")
    }

    const localHeader = new Uint8Array(30 + nameBytes.length)
    const localView = new DataView(localHeader.buffer)
    localView.setUint32(0, LOCAL_FILE_HEADER_SIG, true)
    localView.setUint16(4, ZIP_VERSION, true)
    localView.setUint16(6, FLAG_UTF8, true)
    localView.setUint16(8, method, true)
    localView.setUint16(10, dos.time, true)
    localView.setUint16(12, dos.date, true)
    localView.setUint32(14, crc, true)
    localView.setUint32(18, payload.byteLength, true)
    localView.setUint32(22, rawData.byteLength, true)
    localView.setUint16(26, nameBytes.length, true)
    localView.setUint16(28, 0, true)
    localHeader.set(nameBytes, 30)

    localParts.push(localHeader, payload)

    const centralHeader = new Uint8Array(46 + nameBytes.length)
    const centralView = new DataView(centralHeader.buffer)
    centralView.setUint32(0, CENTRAL_DIR_HEADER_SIG, true)
    centralView.setUint16(4, VERSION_MADE_BY_UNIX, true)
    centralView.setUint16(6, ZIP_VERSION, true)
    centralView.setUint16(8, FLAG_UTF8, true)
    centralView.setUint16(10, method, true)
    centralView.setUint16(12, dos.time, true)
    centralView.setUint16(14, dos.date, true)
    centralView.setUint32(16, crc, true)
    centralView.setUint32(20, payload.byteLength, true)
    centralView.setUint32(24, rawData.byteLength, true)
    centralView.setUint16(28, nameBytes.length, true)
    centralView.setUint16(30, 0, true)
    centralView.setUint16(32, 0, true)
    centralView.setUint16(34, 0, true)
    centralView.setUint16(36, 0, true)
    centralView.setUint32(38, UNIX_REGULAR_FILE_ATTR, true)
    centralView.setUint32(42, localOffset, true)
    centralHeader.set(nameBytes, 46)

    centralParts.push(centralHeader)
    localOffset += localHeader.byteLength + payload.byteLength
    centralSize += centralHeader.byteLength
  }

  const eocd = new Uint8Array(22)
  const eocdView = new DataView(eocd.buffer)
  eocdView.setUint32(0, EOCD_SIG, true)
  eocdView.setUint16(4, 0, true)
  eocdView.setUint16(6, 0, true)
  eocdView.setUint16(8, entries.length, true)
  eocdView.setUint16(10, entries.length, true)
  eocdView.setUint32(12, centralSize, true)
  eocdView.setUint32(16, localOffset, true)
  eocdView.setUint16(20, 0, true)

  const totalLength = localOffset + centralSize + eocd.byteLength
  const output = new Uint8Array(totalLength)
  let cursor = 0
  for (const part of localParts) {
    output.set(part, cursor)
    cursor += part.byteLength
  }
  for (const part of centralParts) {
    output.set(part, cursor)
    cursor += part.byteLength
  }
  output.set(eocd, cursor)
  return output
}

function findEocdOffset(bytes: Uint8Array, view: DataView): number {
  if (bytes.byteLength < 22) {
    throw new ZipSecurityError("INVALID_ARCHIVE", "Archive is too small to be a valid ZIP file")
  }
  const minPos = Math.max(0, bytes.byteLength - MAX_EOCD_SEARCH)
  for (let pos = bytes.byteLength - 22; pos >= minPos; pos -= 1) {
    if (view.getUint32(pos, true) !== EOCD_SIG) continue
    const commentLen = view.getUint16(pos + 20, true)
    if (pos + 22 + commentLen === bytes.byteLength) return pos
  }
  throw new ZipSecurityError("INVALID_ARCHIVE", "ZIP End of Central Directory record not found")
}

function decodeZipName(bytes: Uint8Array): string {
  try {
    return decoder.decode(bytes)
  } catch {
    throw new ZipSecurityError("INVALID_ARCHIVE", "Archive entry name is not valid UTF-8")
  }
}

/**
 * Decodes and validates a ZIP archive in memory with strict zip-slip, symlink,
 * entry-count, decompression-bomb, header-consistency, and CRC-32 checks.
 */
export function readZipArchive(bytes: Uint8Array, limits?: ZipReadLimits): ZipArchiveEntry[] {
  const maxFiles = limits?.maxFiles ?? DEFAULT_ZIP_MAX_FILES
  const maxTotalBytes = limits?.maxTotalBytes ?? DEFAULT_ZIP_MAX_TOTAL_BYTES
  const maxEntryBytes = limits?.maxEntryBytes ?? DEFAULT_ZIP_MAX_ENTRY_BYTES

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const eocdOffset = findEocdOffset(bytes, view)

  const diskNumber = view.getUint16(eocdOffset + 4, true)
  const cdDisk = view.getUint16(eocdOffset + 6, true)
  const entriesOnDisk = view.getUint16(eocdOffset + 8, true)
  const totalEntries = view.getUint16(eocdOffset + 10, true)
  const cdSize = view.getUint32(eocdOffset + 12, true)
  const cdOffset = view.getUint32(eocdOffset + 16, true)

  if (diskNumber !== 0 || cdDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw new ZipSecurityError("UNSUPPORTED_FEATURE", "Multi-disk ZIP archives are not supported")
  }
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new ZipSecurityError("UNSUPPORTED_FEATURE", "ZIP64 archives are not supported")
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new ZipSecurityError("INVALID_ARCHIVE", "Central Directory extends beyond archive bounds")
  }
  if (totalEntries > maxFiles) {
    throw new ZipSecurityError(
      "TOO_MANY_FILES",
      `Archive contains ${totalEntries} entries, exceeding cap of ${maxFiles}`,
    )
  }

  const results: ZipArchiveEntry[] = []
  const seenNames = new Set<string>()
  let totalUncompressedBytes = 0
  let cursor = cdOffset

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > cdOffset + cdSize) {
      throw new ZipSecurityError("INVALID_ARCHIVE", "Truncated Central Directory entry")
    }
    if (view.getUint32(cursor, true) !== CENTRAL_DIR_HEADER_SIG) {
      throw new ZipSecurityError("INVALID_ARCHIVE", "Invalid Central Directory header signature")
    }

    const versionMadeBy = view.getUint16(cursor + 4, true)
    const flags = view.getUint16(cursor + 8, true)
    const method = view.getUint16(cursor + 10, true)
    const crcExpected = view.getUint32(cursor + 16, true)
    const compressedSize = view.getUint32(cursor + 20, true)
    const uncompressedSize = view.getUint32(cursor + 24, true)
    const nameLen = view.getUint16(cursor + 28, true)
    const extraLen = view.getUint16(cursor + 30, true)
    const commentLen = view.getUint16(cursor + 32, true)
    const externalAttr = view.getUint32(cursor + 38, true)
    const localHeaderOffset = view.getUint32(cursor + 42, true)

    const entryEnd = cursor + 46 + nameLen + extraLen + commentLen
    if (entryEnd > cdOffset + cdSize) {
      throw new ZipSecurityError("INVALID_ARCHIVE", "Central Directory variable fields exceed bounds")
    }

    if ((flags & FLAG_ENCRYPTED) !== 0) {
      throw new ZipSecurityError("UNSUPPORTED_FEATURE", "Encrypted ZIP entries are not supported")
    }

    const hostOs = versionMadeBy >> 8
    const unixMode = (externalAttr >>> 16) & UNIX_FILE_TYPE_MASK
    if (hostOs === 3 && unixMode === UNIX_SYMLINK_MODE) {
      throw new ZipSecurityError("SYMLINK_FORBIDDEN", "Symbolic links are forbidden inside .otpack archives")
    }

    const rawName = decodeZipName(bytes.subarray(cursor + 46, cursor + 46 + nameLen))
    cursor = entryEnd

    const isDirectory = rawName.endsWith("/")
    const safeName = validateArchiveEntryPath(rawName, { allowTrailingSlash: isDirectory })

    if (isDirectory) {
      if (uncompressedSize !== 0 || compressedSize !== 0) {
        throw new ZipSecurityError("INVALID_ARCHIVE", `Directory entry carries non-zero data: ${rawName}`)
      }
      continue
    }

    if (seenNames.has(safeName)) {
      throw new ZipSecurityError("DUPLICATE_ENTRY", `Duplicate archive entry: ${safeName}`)
    }
    seenNames.add(safeName)

    if (uncompressedSize > maxEntryBytes) {
      throw new ZipSecurityError(
        "SIZE_LIMIT_EXCEEDED",
        `Archive entry "${safeName}" (${uncompressedSize} bytes) exceeds per-entry cap of ${maxEntryBytes} bytes`,
      )
    }
    if (totalUncompressedBytes + uncompressedSize > maxTotalBytes) {
      throw new ZipSecurityError(
        "SIZE_LIMIT_EXCEEDED",
        `Archive total uncompressed size exceeds cap of ${maxTotalBytes} bytes`,
      )
    }

    if (localHeaderOffset + 30 > cdOffset) {
      throw new ZipSecurityError("INVALID_ARCHIVE", `Local file header offset out of bounds for "${safeName}"`)
    }
    if (view.getUint32(localHeaderOffset, true) !== LOCAL_FILE_HEADER_SIG) {
      throw new ZipSecurityError("INVALID_ARCHIVE", `Invalid Local File Header signature for "${safeName}"`)
    }

    const localFlags = view.getUint16(localHeaderOffset + 6, true)
    const localMethod = view.getUint16(localHeaderOffset + 8, true)
    const localNameLen = view.getUint16(localHeaderOffset + 26, true)
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const dataEnd = dataStart + compressedSize

    if (dataEnd > cdOffset) {
      throw new ZipSecurityError("INVALID_ARCHIVE", `Compressed payload exceeds bounds for "${safeName}"`)
    }

    const localRawName = decodeZipName(
      bytes.subarray(localHeaderOffset + 30, localHeaderOffset + 30 + localNameLen),
    )
    if (localRawName !== rawName) {
      throw new ZipSecurityError(
        "HEADER_MISMATCH",
        `Local header filename "${localRawName}" does not match Central Directory "${rawName}"`,
      )
    }
    if (localMethod !== method) {
      throw new ZipSecurityError("HEADER_MISMATCH", `Compression method mismatch for "${safeName}"`)
    }
    if ((localFlags & FLAG_DATA_DESCRIPTOR) === 0) {
      const localUncompressed = view.getUint32(localHeaderOffset + 22, true)
      if (localUncompressed !== uncompressedSize) {
        throw new ZipSecurityError("HEADER_MISMATCH", `Uncompressed size mismatch for "${safeName}"`)
      }
    }

    const compressedSlice = bytes.subarray(dataStart, dataEnd)
    const remainingBudget = Math.min(maxEntryBytes, maxTotalBytes - totalUncompressedBytes)
    let data: Uint8Array

    if (method === METHOD_STORE) {
      if (compressedSlice.byteLength !== uncompressedSize || compressedSlice.byteLength > remainingBudget) {
        throw new ZipSecurityError("SIZE_LIMIT_EXCEEDED", `Stored size mismatch or cap exceeded for "${safeName}"`)
      }
      data = new Uint8Array(compressedSlice)
    } else if (method === METHOD_DEFLATE) {
      try {
        const inflated = inflateRawSync(compressedSlice, { maxOutputLength: remainingBudget })
        data = new Uint8Array(inflated.buffer, inflated.byteOffset, inflated.byteLength)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (/larger than|buffer|maxOutputLength|limit/i.test(msg)) {
          throw new ZipSecurityError(
            "SIZE_LIMIT_EXCEEDED",
            `Decompression bomb or size cap exceeded while inflating "${safeName}"`,
          )
        }
        throw new ZipSecurityError("INVALID_ARCHIVE", `Failed to inflate "${safeName}": ${msg}`)
      }
    } else {
      throw new ZipSecurityError("UNSUPPORTED_FEATURE", `Unsupported ZIP compression method ${method} for "${safeName}"`)
    }

    if (data.byteLength !== uncompressedSize) {
      throw new ZipSecurityError(
        "SIZE_LIMIT_EXCEEDED",
        `Inflated length (${data.byteLength}) does not match declared size (${uncompressedSize}) for "${safeName}"`,
      )
    }

    const actualCrc = computeCrc32(data)
    if (actualCrc !== crcExpected) {
      throw new ZipSecurityError(
        "CRC_MISMATCH",
        `CRC-32 mismatch for "${safeName}": expected ${crcExpected.toString(16)}, got ${actualCrc.toString(16)}`,
      )
    }

    totalUncompressedBytes += data.byteLength
    results.push({ name: safeName, data })
  }

  return results
}
