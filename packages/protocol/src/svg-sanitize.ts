/**
 * Strict whitelist SVG & raster brand logo sanitizer shared by the protocol
 * validator, management server, and workbench UI.
 * @module @dsmatrix/protocol/svg-sanitize
 */

import { fail } from './validation.ts'

export const MAX_LOGO_SVG_LENGTH = 16_384
export const MAX_LOGO_DATA_URL_LENGTH = 65_536
export const SAFE_RASTER_DATA_URL = /^data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/]+=*$/

const SVG_NS = 'http://www.w3.org/2000/svg'
export const MAX_SVG_DEPTH = 32

export const ALLOWED_SVG_ELEMENTS = new Set([
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
  'mask',
])

export const ALLOWED_SVG_ATTRS = new Set([
  'id',
  'class',
  'viewbox',
  'width',
  'height',
  'preserveaspectratio',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-opacity',
  'opacity',
  'transform',
  'color',
  'vector-effect',
  'shape-rendering',
  'd',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'points',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'gradienttransform',
  'spreadmethod',
  'fx',
  'fy',
  'fr',
  'clip-path',
  'clip-rule',
  'clippathunits',
  'mask',
  'maskunits',
  'maskcontentunits',
  'aria-hidden',
  'focusable',
  'role',
])

const SAFE_FRAGMENT_URL = /^url\(\s*#[A-Za-z_][\w-]*\s*\)$/
const UNSAFE_ATTR_VALUE = /&#|&(?!(?:amp|lt|gt|quot|apos);)|(?:javascript|vbscript|data|https?)\s*:|\/\/|@import\b|\bexpression\s*\(|[<>]/i

function assertSafeAttributeValue(attrName: string, attrValue: string, tagName: string, path: string): void {
  if (attrName === 'xmlns') {
    if (tagName !== 'svg' || attrValue !== SVG_NS) {
      fail(path, 'contains disallowed SVG namespace')
    }
    return
  }
  if (!ALLOWED_SVG_ATTRS.has(attrName)) {
    fail(path, 'contains disallowed SVG attribute')
  }
  if (UNSAFE_ATTR_VALUE.test(attrValue)) {
    fail(path, 'contains disallowed SVG attribute value')
  }
  if (/\burl\s*\(/i.test(attrValue) && !SAFE_FRAGMENT_URL.test(attrValue.trim())) {
    fail(path, 'contains disallowed url() reference in SVG attribute')
  }
}

function scanAttributes(
  svg: string,
  startPos: number,
  tagName: string,
  path: string,
): { nextPos: number; selfClosing: boolean } {
  let pos = startPos
  const len = svg.length
  const wsRe = /\s+/y
  const attrNameRe = /[A-Za-z_:][A-Za-z0-9_.:-]*/y

  while (pos < len) {
    wsRe.lastIndex = pos
    const ws = wsRe.exec(svg)
    if (ws !== null) pos = ws.index + ws[0].length

    if (pos >= len) fail(path, 'malformed SVG opening tag')
    if (svg[pos] === '>') return { nextPos: pos + 1, selfClosing: false }
    if (svg.startsWith('/>', pos)) return { nextPos: pos + 2, selfClosing: true }

    attrNameRe.lastIndex = pos
    const nameMatch = attrNameRe.exec(svg)
    if (nameMatch === null) fail(path, 'malformed SVG attribute')
    const attrName = nameMatch[0].toLowerCase()
    pos = nameMatch.index + nameMatch[0].length

    wsRe.lastIndex = pos
    const wsAfterName = wsRe.exec(svg)
    if (wsAfterName !== null) pos = wsAfterName.index + wsAfterName[0].length

    if (svg[pos] !== '=') fail(path, 'SVG attributes must have explicit quoted values')
    pos += 1

    wsRe.lastIndex = pos
    const wsAfterEq = wsRe.exec(svg)
    if (wsAfterEq !== null) pos = wsAfterEq.index + wsAfterEq[0].length

    const quote = svg[pos]
    if (quote !== '"' && quote !== "'") fail(path, 'SVG attribute values must be quoted')
    pos += 1
    const closeQuote = svg.indexOf(quote, pos)
    if (closeQuote === -1) fail(path, 'unterminated SVG attribute string')
    const attrValue = svg.slice(pos, closeQuote)
    pos = closeQuote + 1

    assertSafeAttributeValue(attrName, attrValue, tagName, path)
  }
  fail(path, 'unterminated SVG opening tag')
}

function validateStrictSvgMarkup(trimmed: string, path: string): void {
  if (trimmed.includes('<!') || trimmed.includes('<?')) {
    fail(path, 'contains disallowed XML declarations or comments')
  }
  const len = trimmed.length
  const wsRe = /\s+/y
  const closeTagRe = /<\/([A-Za-z][A-Za-z0-9:-]*)\s*>/y
  const openTagNameRe = /<([A-Za-z][A-Za-z0-9:-]*)/y

  const stack: string[] = []
  let rootSeen = false
  let pos = 0

  while (pos < len) {
    wsRe.lastIndex = pos
    const ws = wsRe.exec(trimmed)
    if (ws !== null) pos = ws.index + ws[0].length
    if (pos >= len) break

    if (trimmed[pos] !== '<') {
      fail(path, 'contains disallowed text content inside SVG')
    }

    if (trimmed.startsWith('</', pos)) {
      closeTagRe.lastIndex = pos
      const closeMatch = closeTagRe.exec(trimmed)
      if (closeMatch === null) fail(path, 'malformed SVG closing tag')
      const closeName = (closeMatch[1] ?? '').toLowerCase()
      const expected = stack.pop()
      if (expected !== closeName) fail(path, 'mismatched SVG closing tag')
      pos = closeMatch.index + closeMatch[0].length
      if (stack.length === 0 && pos < len) {
        wsRe.lastIndex = pos
        const tail = wsRe.exec(trimmed)
        const afterTail = tail === null ? pos : tail.index + tail[0].length
        if (afterTail < len) fail(path, 'contains trailing content after closing </svg>')
        pos = afterTail
      }
      continue
    }

    if (rootSeen && stack.length === 0) {
      fail(path, 'must contain a single root <svg> element')
    }

    openTagNameRe.lastIndex = pos
    const openMatch = openTagNameRe.exec(trimmed)
    if (openMatch === null) fail(path, 'malformed SVG tag')
    const tagName = (openMatch[1] ?? '').toLowerCase()
    if (!ALLOWED_SVG_ELEMENTS.has(tagName)) {
      fail(path, 'contains disallowed SVG element')
    }
    if (!rootSeen) {
      if (tagName !== 'svg') fail(path, 'root element must be <svg>')
      rootSeen = true
    }

    pos = openMatch.index + openMatch[0].length
    const { nextPos, selfClosing } = scanAttributes(trimmed, pos, tagName, path)
    pos = nextPos
    if (!selfClosing) {
      stack.push(tagName)
      if (stack.length > MAX_SVG_DEPTH) fail(path, 'exceeds maximum SVG nesting depth')
    }
  }

  if (!rootSeen || stack.length > 0) {
    fail(path, 'must be a balanced standalone <svg>...</svg> document')
  }
}

/** Validate and normalize an inline SVG logo or safe raster square data URL; rejects active content and external references. */
export function validateSafeLogoSvg(value: unknown, path = '$.branding.logoSvg'): string {
  if (typeof value !== 'string') fail(path, 'must be a logo SVG or image data URL')
  const trimmed = value.trim()
  if (trimmed === '') fail(path, 'must not be empty')
  if (SAFE_RASTER_DATA_URL.test(trimmed)) {
    if (trimmed.length > MAX_LOGO_DATA_URL_LENGTH) fail(path, 'is larger than 64 KB')
    return trimmed
  }
  if (trimmed.length > MAX_LOGO_SVG_LENGTH) fail(path, 'is larger than 16 KB')
  if (!/^<svg(?:\s|>)/i.test(trimmed) || !/<\/svg>$/i.test(trimmed)) {
    fail(path, 'must be a standalone <svg>...</svg> or PNG/JPEG/WebP data URL')
  }
  validateStrictSvgMarkup(trimmed, path)
  return trimmed
}

/** Convert a validated SVG or raster brand logo into a safe `<img>` data URL; returns null on invalid input. */
export function logoToSafeImageUrl(value: unknown): string | null {
  try {
    const validated = validateSafeLogoSvg(value)
    if (SAFE_RASTER_DATA_URL.test(validated)) return validated
    const openEnd = validated.indexOf('>')
    const openTag = openEnd === -1 ? validated : validated.slice(0, openEnd)
    const withNs = /\bxmlns\s*=/i.test(openTag)
      ? validated
      : validated.replace(/^<svg/i, `<svg xmlns="${SVG_NS}"`)
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(withNs)}`
  } catch {
    return null
  }
}
