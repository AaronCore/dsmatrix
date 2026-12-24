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

function hasReasonComment(clause, source) {
  const hasCommentAt = (pos) =>
    (ts.getLeadingCommentRanges(source.text, pos)?.length ?? 0) > 0
    || (ts.getTrailingCommentRanges(source.text, pos)?.length ?? 0) > 0
  const visit = (node) => {
    if (ts.isJSDoc(node)) return true
    if (ts.isToken(node)) return hasCommentAt(node.pos)
    return node.getChildren(source).some(visit)
  }
  return visit(clause) || (ts.getTrailingCommentRanges(source.text, clause.end)?.length ?? 0) > 0
}

function collectBoundNames(name, out) {
  if (ts.isIdentifier(name)) {
    out.push(name.text)
    return
  }
  for (const element of name.elements) {
    if (!ts.isOmittedExpression(element)) collectBoundNames(element.name, out)
  }
}

function bindingNames(clause) {
  if (clause.variableDeclaration === undefined) return []
  const names = []
  collectBoundNames(clause.variableDeclaration.name, names)
  return names
}

function nonEmptyStatements(block) {
  return block.statements.filter((stmt) => !ts.isEmptyStatement(stmt))
}

export function findEmptyCatchViolations(file, text) {
  const normalized = file.replaceAll('\\', '/')
  const source = ts.createSourceFile(normalized, text, ts.ScriptTarget.Latest, true)
  const findings = []
  const visit = (node) => {
    if (ts.isCatchClause(node) && nonEmptyStatements(node.block).length === 0) {
      const defects = []
      if (!bindingNames(node).some((name) => name !== '_')) defects.push('unnamed')
      if (!hasReasonComment(node, source)) defects.push('unexplained')
      if (!ts.isTryStatement(node.parent) || nonEmptyStatements(node.parent.tryBlock).length !== 1) {
        defects.push('wide-try')
      }
      if (defects.length > 0) {
        findings.push({
          file: normalized,
          line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
          defects,
          fingerprint: syntaxFingerprint(ts.isTryStatement(node.parent) ? node.parent : node, source),
        })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return findings
}

export function scanEmptyCatch(repoRoot) {
  return listInventorySources(repoRoot, 'check:empty-catch')
    .flatMap((file) => findEmptyCatchViolations(file, readFileSync(resolve(repoRoot, file), 'utf8')))
}

const gate = {
  name: 'check:empty-catch',
  baselinePath: 'scripts/empty-catch.baseline.json',
  scan: scanEmptyCatch,
  rejection: 'an empty catch must name the discarded error (e.g. _cleanupFailed), explain why in a comment, and keep its try block to one statement (see docs/defensive-patterns.md).',
  describe: (item) => `${item.file}:${item.line} [${item.defects.join(', ')}] (${item.fingerprint.slice(0, 12)})`,
  success: (count) => `✓ empty-catch verified (new=0, baselineRemaining=${count})`,
}

export function checkEmptyCatch(repoRoot = ROOT_DIR, options = {}) {
  return verifyInventory(gate, repoRoot, options)
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  runInventoryGate(gate, ROOT_DIR)
}
