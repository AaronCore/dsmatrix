import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import {
  listInventorySources,
  runInventoryGate,
  syntaxFingerprint,
  verifyInventory,
} from './lib/baseline-inventory.mjs'

const ROOT_DIR = resolve(import.meta.dirname, '..')

function assertsUnknown(typeNode) {
  if (ts.isParenthesizedTypeNode(typeNode)) return assertsUnknown(typeNode.type)
  if (typeNode.kind === ts.SyntaxKind.UnknownKeyword) return true
  return ts.isUnionTypeNode(typeNode) && typeNode.types.some(assertsUnknown)
}

export function findUnknownCasts(file, text) {
  const normalized = file.replaceAll('\\', '/')
  const source = ts.createSourceFile(normalized, text, ts.ScriptTarget.Latest, true)
  const findings = []
  const visit = (node) => {
    if ((ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) && assertsUnknown(node.type)) {
      findings.push({
        file: normalized,
        line: source.getLineAndCharacterOfPosition(node.type.getStart(source)).line + 1,
        fingerprint: syntaxFingerprint(node, source),
      })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return findings
}

export function scanUnknownCasts(repoRoot) {
  return listInventorySources(repoRoot, 'check:no-unknown-casts')
    .flatMap((file) => findUnknownCasts(file, readFileSync(resolve(repoRoot, file), 'utf8')))
}

const gate = {
  name: 'check:no-unknown-casts',
  baselinePath: 'scripts/no-unknown-casts.baseline.json',
  scan: scanUnknownCasts,
  rejection: 'new assertions to unknown are forbidden; use a typed value or narrow the input (see docs/core-guidelines.md).',
  describe: (item) => `${item.file}:${item.line} (${item.fingerprint.slice(0, 12)})`,
  success: (count) => `✓ no-unknown-casts verified (new=0, baselineRemaining=${count})`,
}

export function checkNoUnknownCasts(repoRoot = ROOT_DIR, options = {}) {
  return verifyInventory(gate, repoRoot, options)
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  runInventoryGate(gate, ROOT_DIR)
}
