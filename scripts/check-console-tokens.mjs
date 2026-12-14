/**
 * The console's tokens.css is a formatted transcription of hostTokensCss() in
 * src/pro/shell-pages/tokens.ts. They must carry the same declarations; this check
 * compares both after normalising the formatting, so a tokens.ts edit that
 * never reaches the console fails here instead of drifting silently.
 */
import { readFileSync } from 'node:fs'
import { hostTokensCss } from '../src/pro/shell-pages/tokens.ts'

/**
 * Formatting is not meaningful in CSS: whitespace around punctuation, and a
 * semicolon closing a block's last declaration. Value separators stay intact.
 */
function normalize(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s*([{}():;,>!])\s*/g, '$1')
    .replace(/;}/g, '}')
    .replace(/\s+/g, ' ')
    .trim()
}

const host = normalize(hostTokensCss())
const consoleTokens = normalize(readFileSync('apps/console/tokens.css', 'utf8'))
if (host !== consoleTokens) {
  const at = [...host].findIndex((char, index) => char !== consoleTokens[index])
  const around = (value) => JSON.stringify(value.slice(Math.max(0, at - 40), at + 40))
  console.error('tokens.css drifted from hostTokensCss() — first difference near index ' + String(at) + ':')
  console.error('  tokens.ts: …' + around(host) + '…')
  console.error('  tokens.css: …' + around(consoleTokens) + '…')
  process.exit(1)
}
console.log('console-tokens: PASS (tokens.css matches hostTokensCss)')
