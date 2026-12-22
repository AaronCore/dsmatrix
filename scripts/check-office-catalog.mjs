/**
 * The vendored office starter catalog, end to end: the checked-in snapshot is
 * hash-verified against its manifest, the admin API seeds exactly once, seeded
 * skills reach the signed desired-state content, and same-name customisations
 * are never overwritten.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateProfileSpec } from '@dsmatrix/protocol'
import { createApp } from '../apps/server/src/app.ts'
import { loadConfig } from '../apps/server/src/config.ts'
import { openDb } from '../apps/server/src/db.ts'
import { OFFICE_SKILLS_CATALOG_VERSION, OFFICE_SKILLS_SOURCE, OFFICE_STARTER_SKILLS } from '../apps/server/src/office-catalog.ts'

const root = fileURLToPath(new URL('../apps/server/office-skills/', import.meta.url))
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'))
assert.equal(manifest.schema, 'dsmatrix/office-skill-snapshot')
assert.equal(manifest.version, 1)
assert.equal(manifest.source.commit, OFFICE_SKILLS_SOURCE.commit)
assert.equal(manifest.source.license, OFFICE_SKILLS_SOURCE.license)

const utf8 = new TextDecoder('utf-8', { fatal: true })
function walk(dir, base = dir, out = {}) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = join(dir, entry.name)
    assert.equal(entry.isSymbolicLink(), false, 'office skill snapshots must not contain links: ' + file)
    if (entry.isDirectory()) {
      walk(file, base, out)
      continue
    }
    assert.ok(entry.isFile(), 'office skill snapshots contain regular files only: ' + file)
    const name = relative(base, file).split(sep).join('/')
    assert.notEqual(name, '.dsh-market-pro.json', 'the installer provenance marker is not part of the upstream skill')
    const body = readFileSync(file)
    out[name] = { hash: createHash('sha256').update(body).digest('hex'), text: utf8.decode(body) }
  }
  return out
}

for (const item of OFFICE_STARTER_SKILLS) {
  const expected = manifest.skills[item.id]?.files
  assert.ok(expected, 'manifest lists ' + item.id)
  const actual = walk(join(root, item.id))
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), item.id + ' file set matches the manifest')
  for (const [path, entry] of Object.entries(actual)) assert.equal(entry.hash, expected[path], item.id + '/' + path + ' hash matches the manifest')
  assert.ok(Object.hasOwn(actual, 'SKILL.md'), item.id + ' has SKILL.md')
  assert.ok(Object.hasOwn(actual, 'LICENSE.txt'), item.id + ' carries the upstream license')
  const checked = validateProfileSpec({ skills: [{ name: item.id, files: Object.fromEntries(Object.entries(actual).map(([path, entry]) => [path, entry.text])) }] })
  assert.ok(checked.ok, item.id + ' satisfies the desired-state skill rules: ' + (checked.ok ? '' : checked.path + ' ' + checked.reason))
}
console.log('✓ vendored office skills match the pinned manifest, carry licenses, and satisfy protocol limits')

const work = mkdtempSync(join(tmpdir(), 'dsh-office-catalog-'))
const config = loadConfig({
  DSMATRIX_PUBLIC_URL: 'http://127.0.0.1', DSMATRIX_SERVER_SECRET: 'm'.repeat(40), PORT: '0', HOST: '127.0.0.1',
  DSMATRIX_TENANT_ID: 'acme', DSMATRIX_TENANT_NAME: 'Acme', DSMATRIX_DEV_LOGIN: '1', DSMATRIX_BOOTSTRAP_TOKEN: 'bootstrap-secret',
})
const app = await createApp({ config, db: await openDb(process.env.DSMATRIX_CHECK_DATABASE_URL ?? 'sqlite:' + join(work, 'server.sqlite')) })
const base = await app.listen()
config.publicUrl = base
let cookie = ''
async function admin(method, path, body) {
  const response = await fetch(base + path, { method, headers: { cookie, ...body !== undefined && { 'content-type': 'application/json' } }, ...body !== undefined && { body: JSON.stringify(body) } })
  const text = await response.text()
  let data = null
  try { data = text === '' ? null : JSON.parse(text) } catch { data = null }
  return { status: response.status, body: data }
}
function payloadFiles(item) {
  return item.files
}

try {
  const login = await fetch(base + '/admin/api/session', { method: 'POST', body: JSON.stringify({ token: 'bootstrap-secret' }) })
  cookie = login.headers.get('set-cookie').split(';')[0]

  let catalog = (await admin('GET', '/admin/api/office-skills')).body
  assert.equal(catalog.catalogVersion, OFFICE_SKILLS_CATALOG_VERSION)
  assert.deepEqual(catalog.skills.map(item => [item.id, item.status]), OFFICE_STARTER_SKILLS.map(item => [item.id, 'missing']))
  assert.equal(Object.hasOwn(catalog.skills[0], 'files'), false, 'the catalog listing never exposes file contents')

  const race = await Promise.all([admin('POST', '/admin/api/office-skills/seed'), admin('POST', '/admin/api/office-skills/seed')])
  assert.deepEqual(race.map(result => result.status), [200, 200], 'concurrent seed requests both succeed')
  assert.deepEqual(race.flatMap(result => result.body.created).sort(), OFFICE_STARTER_SKILLS.map(item => item.id).sort(), 'concurrent seeds create each skill exactly once')
  const seeded = race.find(result => result.body.created.length > 0)?.body ?? race[0].body
  assert.deepEqual(seeded.skills.map(item => item.status), OFFICE_STARTER_SKILLS.map(() => 'installed'))
  console.log('✓ concurrent one-click seeds are atomic and create each office skill exactly once')

  const again = (await admin('POST', '/admin/api/office-skills/seed')).body
  assert.deepEqual(again.created, [])
  assert.deepEqual(again.skipped, OFFICE_STARTER_SKILLS.map(item => item.id))
  assert.equal((await admin('GET', '/admin/api/skills/docx')).body.version, 1, 're-running seed does not touch the installed copy')
  const replacement = await admin('PUT', '/admin/api/skills/docx', {
    createOnly: true, title: 'Replacement', distribution: 'optional', files: { 'SKILL.md': '# Replacement' },
  })
  assert.deepEqual([replacement.status, replacement.body.error], [409, 'skill_id_taken'])
  const original = (await admin('GET', '/admin/api/skills/docx')).body
  assert.equal(original.distribution, 'everyone')
  assert.deepEqual(original.files, OFFICE_STARTER_SKILLS.find(item => item.id === 'docx').files)
  console.log('✓ seeding is idempotent and does not silently update installed skills')

  const detail = (await admin('GET', '/admin/api/skills/pdf')).body
  const expectedPdf = OFFICE_STARTER_SKILLS.find(item => item.id === 'pdf')
  assert.deepEqual(payloadFiles(detail), expectedPdf.files, 'the stored skill is byte-identical to the vendored snapshot')
  assert.equal(detail.distribution, 'everyone')
  assert.equal(await app.market.createSkill('pdf', { title: 'Overwrite PDF', distribution: 'everyone', files: { 'SKILL.md': '# overwrite\n' } }, 'test'), false, 'insert-only creation reports an existing ID')
  assert.equal((await admin('GET', '/admin/api/skills/pdf')).body.title, expectedPdf.title, 'an existing same-name skill is not overwritten')
  console.log('✓ insert-only creation never overwrites an existing same-name skill')

  const alice = (await admin('POST', '/admin/api/users', { name: 'Alice', email: 'alice@acme.example' })).body
  const person = (await app.store.users()).find(user => user.id === alice.id)
  const state = await app.composer.compose(person)
  assert.deepEqual(state.skills.map(skill => skill.name).sort(), ['docx', 'pdf', 'pptx', 'xlsx'], 'all core skills are composed for everyone')
  assert.equal(state.skills.find(skill => skill.name === 'docx').files['SKILL.md'], OFFICE_STARTER_SKILLS.find(item => item.id === 'docx').files['SKILL.md'])
  console.log('✓ seeded skills are delivered as managed desired-state skills')

  const previewResponse = await fetch(base + '/admin/api/users/' + alice.id + '/desired-state', { headers: { cookie, 'accept-encoding': 'gzip' } })
  assert.equal(previewResponse.status, 200)
  const previewText = await previewResponse.text()
  assert.ok(previewText.length < 4096, 'protocol 10 desired-state preview stays compact via skill bundles')
  const preview = JSON.parse(previewText)
  assert.equal(preview.skills.some(skill => skill.name === 'docx' && skill.bundle?.sha256 && skill.files === undefined), true, 'desired-state preview carries bundle pointers')
  const presetGzipRes = await fetch(base + '/admin/api/preset-skills', { headers: { cookie, 'accept-encoding': 'gzip' } })
  assert.equal(presetGzipRes.status, 200)
  assert.equal(presetGzipRes.headers.get('content-encoding'), 'gzip', 'large payloads use gzip when accepted')
  assert.ok((await presetGzipRes.json()).skills.length > 0, 'compressed JSON is decoded transparently')
  console.log('✓ protocol 10 desired-state stays compact and large payloads are gzip compressed')

  const bob = (await admin('POST', '/admin/api/users', { name: 'Bob', email: 'bob@acme.example' })).body
  const bobPerson = (await app.store.users()).find(user => user.id === bob.id)
  const sharedKey = 'office-catalog-test'
  const aliceMarket = await app.market.forPerson(person, sharedKey)
  const bobMarket = await app.market.forPerson(bobPerson, sharedKey)
  assert.equal(aliceMarket.skillsById.get('docx').files, bobMarket.skillsById.get('docx').files, 'one revision shares parsed library content across people')
  console.log('✓ market snapshots share large library content across people within one revision')

  const expectedXlsx = OFFICE_STARTER_SKILLS.find(item => item.id === 'xlsx')
  await admin('PUT', '/admin/api/skills/xlsx', { title: expectedXlsx.title, description: expectedXlsx.description, distribution: 'optional', files: expectedXlsx.files })
  catalog = (await admin('GET', '/admin/api/office-skills')).body
  const xlsxEntry = catalog.skills.find(item => item.id === 'xlsx')
  assert.equal(xlsxEntry.status, 'customized', 'a distribution-only change is not reported as installed')
  assert.equal(xlsxEntry.currentDistribution, 'optional')
  const revisedState = await app.composer.compose(person)
  assert.equal(revisedState.skills.some(skill => skill.name === 'xlsx'), false, 'a revision change invalidates cached desired state')
  console.log('✓ distribution and metadata changes are surfaced as customised rather than installed')

  await admin('DELETE', '/admin/api/skills/pdf')
  await admin('PUT', '/admin/api/skills/pdf', { title: 'Custom PDF', distribution: 'optional', files: { 'SKILL.md': '# Company PDF workflow\n' } })
  const customSeed = (await admin('POST', '/admin/api/office-skills/seed')).body
  assert.deepEqual(customSeed.created, [])
  assert.ok(customSeed.skipped.includes('pdf'))
  assert.equal((await admin('GET', '/admin/api/skills/pdf')).body.files['SKILL.md'], '# Company PDF workflow\n', 'a same-name customised skill is never overwritten')
  catalog = (await admin('GET', '/admin/api/office-skills')).body
  assert.equal(catalog.skills.find(item => item.id === 'pdf').status, 'customized')
  console.log('✓ same-name customisations win and are reported instead of overwritten')

  const officeEvents = (await admin('GET', '/admin/api/audit?limit=200')).body.filter(event => event.action === 'office-skills.seeded')
  assert.equal(officeEvents.length, 1, 'only the seed that changed content is audited')
  assert.deepEqual(officeEvents[0].detail.created, OFFICE_STARTER_SKILLS.map(item => item.id))
  assert.equal((await admin('GET', '/admin/api/audit/verify')).body.ok, true)
  console.log('✓ office catalog seeding is audited with the tenant hash chain intact')
} finally {
  await app.close()
  rmSync(work, { recursive: true, force: true })
}
