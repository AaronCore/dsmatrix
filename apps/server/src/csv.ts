import type { ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

/** RFC 4180 CSV, enough for member imports exported from spreadsheets or HR systems. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const source = text.replace(/^﻿/, '')
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') { field += '"'; index += 1 }
      else if (char === '"') quoted = false
      else field += char
    } else if (char === '"') quoted = true
    else if (char === ',') { row.push(field); field = '' }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1
      row.push(field); field = ''
      if (row.some(cell => cell.trim() !== '')) rows.push(row)
      row = []
    } else field += char
  }
  row.push(field)
  if (row.some(cell => cell.trim() !== '')) rows.push(row)
  return rows
}

export function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value)
  const safe = /^[\t\r\n]|^\s*[=+\-@]/.test(text) ? "'" + text : text
  return safe !== text || /[",\n\r]/.test(text) ? '"' + safe.replace(/"/g, '""') + '"' : safe
}

/** Stream the selected range in keyset order without keeping the CSV in memory. */
export async function sendCsv(
  res: ServerResponse, file: string, header: string[],
  readPage: (size: number, cursor?: { at: number; id: string }) => Promise<Array<Record<string, unknown>>>,
  cells: (row: Record<string, unknown>) => unknown[], onExport: (count: number) => Promise<void>,
): Promise<void> {
  const pageSize = 1_000
  const first = await readPage(pageSize)
  async function* chunks(): AsyncGenerator<string> {
    let rows = first
    let count = 0
    yield '\ufeff' + header.join(',') + '\r\n'
    while (rows.length > 0) {
      yield rows.map(row => cells(row).map(csvCell).join(',')).join('\r\n') + '\r\n'
      count += rows.length
      const last = rows.at(-1)
      if (rows.length < pageSize || last === undefined) break
      rows = await readPage(pageSize, { at: Number(last['started_at']), id: String(last['id']) })
    }
    await onExport(count)
  }
  res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="' + file + '"' })
  await pipeline(Readable.from(chunks()), res)
}
