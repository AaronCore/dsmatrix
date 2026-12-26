import { deflateRawSync } from 'node:zlib'

export interface ZipEntry {
  readonly name: string
  readonly data: string | Uint8Array
}

export interface CreateZipOptions {
  readonly maxTotalBytes?: number
}

const DEFAULT_MAX_ZIP_BYTES = 5 * 1024 * 1024
const UTF8_FLAG = 0x0800

let crcTable: Uint32Array | undefined

function getCrcTable(): Uint32Array {
  if (crcTable !== undefined) return crcTable
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let j = 0; j < 8; j += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  crcTable = table
  return table
}

function crc32(data: Uint8Array): number {
  const table = getCrcTable()
  let crc = 0xffffffff
  for (let i = 0; i < data.byteLength; i += 1) {
    const byte = data[i] ?? 0
    crc = (table[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function encodeEntryPayload(raw: Buffer): { method: number; body: Buffer; checksum: number } {
  const checksum = crc32(raw)
  if (raw.byteLength < 32) {
    return { method: 0, body: raw, checksum }
  }
  const deflated = deflateRawSync(raw, { level: 6 })
  if (deflated.byteLength < raw.byteLength) {
    return { method: 8, body: deflated, checksum }
  }
  return { method: 0, body: raw, checksum }
}

interface PreparedEntry {
  nameBuf: Buffer
  rawLen: number
  method: number
  body: Buffer
  checksum: number
}

function prepareEntry(entry: ZipEntry): PreparedEntry {
  if (entry.name.includes('\0')) {
    throw new Error(`Invalid ZIP entry name containing NUL byte: ${entry.name}`)
  }
  const cleanName = entry.name.replaceAll('\\', '/').replace(/^\/+/u, '')
  const segments = cleanName.split('/')
  if (cleanName === '' || segments.some((segment) => segment === '..')) {
    throw new Error(`Invalid ZIP entry name: ${entry.name}`)
  }
  const nameBuf = Buffer.from(cleanName, 'utf8')
  const raw = typeof entry.data === 'string' ? Buffer.from(entry.data, 'utf8') : Buffer.from(entry.data)
  const { method, body, checksum } = encodeEntryPayload(raw)
  return { nameBuf, rawLen: raw.byteLength, method, body, checksum }
}

function entryArchiveCost(entry: PreparedEntry): number {
  return (30 + entry.nameBuf.byteLength + entry.body.byteLength) + (46 + entry.nameBuf.byteLength)
}

export function createDeflatedZip(entries: readonly ZipEntry[], options: CreateZipOptions = {}): Buffer {
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_ZIP_BYTES
  const entryBudget = maxTotalBytes >= 512 ? maxTotalBytes - 256 : maxTotalBytes
  const included: PreparedEntry[] = []
  let runningBytes = 22 // End of central directory record
  let omittedCount = 0

  for (const entry of entries) {
    const prepared = prepareEntry(entry)
    const cost = entryArchiveCost(prepared)
    if (runningBytes + cost > entryBudget) {
      omittedCount += 1
      continue
    }
    included.push(prepared)
    runningBytes += cost
  }

  if (omittedCount > 0) {
    const notice = prepareEntry({
      name: 'logs/_truncated.txt',
      data: `Omitted ${String(omittedCount)} archive entries to respect the ${String(maxTotalBytes)}-byte bundle cap.\n`,
    })
    if (runningBytes + entryArchiveCost(notice) <= maxTotalBytes) {
      included.push(notice)
    }
  }

  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const item of included) {
    const localHeader = Buffer.allocUnsafe(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(UTF8_FLAG, 6)
    localHeader.writeUInt16LE(item.method, 8)
    localHeader.writeUInt16LE(0, 10)
    localHeader.writeUInt16LE(0, 12)
    localHeader.writeUInt32LE(item.checksum, 14)
    localHeader.writeUInt32LE(item.body.byteLength, 18)
    localHeader.writeUInt32LE(item.rawLen, 22)
    localHeader.writeUInt16LE(item.nameBuf.byteLength, 26)
    localHeader.writeUInt16LE(0, 28)

    localParts.push(localHeader, item.nameBuf, item.body)

    const centralHeader = Buffer.allocUnsafe(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(UTF8_FLAG, 8)
    centralHeader.writeUInt16LE(item.method, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0, 14)
    centralHeader.writeUInt32LE(item.checksum, 16)
    centralHeader.writeUInt32LE(item.body.byteLength, 20)
    centralHeader.writeUInt32LE(item.rawLen, 24)
    centralHeader.writeUInt16LE(item.nameBuf.byteLength, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(0, 38)
    centralHeader.writeUInt32LE(offset, 42)

    centralParts.push(centralHeader, item.nameBuf)
    offset += localHeader.byteLength + item.nameBuf.byteLength + item.body.byteLength
  }

  const centralBuf = Buffer.concat(centralParts)
  const eocd = Buffer.allocUnsafe(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(included.length, 8)
  eocd.writeUInt16LE(included.length, 10)
  eocd.writeUInt32LE(centralBuf.byteLength, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralBuf, eocd])
}
