/**
 * End-to-end browser test for batch uploading a folder of skills in the console:
 * signs in via bootstrap token, seeds one pre-existing skill, selects a real
 * disk folder containing multiple skill subfolders (with nested scripts, .git
 * metadata, node_modules, and a non-skill directory), previews and uploads them,
 * and verifies persisted files in the skill detail view.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { createApp } from '../apps/server/src/app.ts'
import { loadConfig } from '../apps/server/src/config.ts'
import { openDb } from '../apps/server/src/db.ts'
import { sanitizedElectronEnv } from './lib/electron-env.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const work = mkdtempSync(join(tmpdir(), 'dsmatrix-console-skills-batch-'))
const config = loadConfig({
  DSMATRIX_PUBLIC_URL: 'http://127.0.0.1',
  DSMATRIX_SERVER_SECRET: 'd'.repeat(40),
  PORT: '0',
  HOST: '127.0.0.1',
  DSMATRIX_TENANT_ID: 'skills-batch-e2e',
  DSMATRIX_TENANT_NAME: 'Skills Batch E2E',
  DSMATRIX_GATEWAY: 'none',
  DSMATRIX_BOOTSTRAP_TOKEN: 'boot-skills-batch',
  DSMATRIX_DEV_LOGIN: '1',
})
const server = await createApp({ config, db: await openDb('sqlite:' + join(work, 'server.sqlite')) })
let browser

try {
  const base = await server.listen()
  config.publicUrl = base

  // Prepare real skill folders on disk
  const bundleDir = join(work, 'skill-bundle')
  const write = (rel, content) => {
    const file = join(bundleDir, rel)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, content)
  }
  write('code-review/SKILL.md', '---\nname: code-review\ndescription: Automated PR checklist\n---\n\n# Code Review\n')
  write('code-review/scripts/lint.py', 'print("lint ok")\n')
  write('code-review/.git/config', '[core]\n\trepositoryformatversion = 0\n')
  write('sql-audit/SKILL.md', '---\nname: sql-audit\ndescription: Check SQL migrations\n---\n\n# SQL Audit\n')
  write('sql-audit/scripts/check.sh', '#!/usr/bin/env bash\necho ok\n')
  write('existing-skill/SKILL.md', '---\nname: existing-skill\ndescription: Newer version\n---\n\n# Existing Updated\n')
  write('notes/readme.txt', 'not a skill directory\n')
  write('.git/HEAD', 'ref: refs/heads/main\n')
  write('node_modules/ignored-pkg/SKILL.md', '# Ignored\n')

  const main = join(work, 'main.cjs')
  writeFileSync(main, `const { app, BrowserWindow } = require('electron');
app.setPath('userData', ${JSON.stringify(join(work, 'chromium'))});
app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1280, height: 900, show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.loadURL(process.env.CONSOLE_URL);
});
`)

  const headlessLinux = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY
  browser = await electron.launch({
    args: headlessLinux ? ['--ozone-platform=headless', main] : [main],
    env: sanitizedElectronEnv({ CONSOLE_URL: base + '/console/' }),
    cwd: root,
  })
  const page = await browser.firstWindow()
  const pageErrors = []
  page.on('pageerror', (error) => { pageErrors.push(error) })

  await page.locator('#bootstrap-token').waitFor({ timeout: 30_000 })
  await page.locator('#bootstrap-token').fill('boot-skills-batch')
  await page.getByRole('button', { name: /登录并开始初始化|Sign in to start setup/ }).click()
  await page.locator('.shell').waitFor()

  // Seed one pre-existing skill via console session fetch so conflict detection triggers
  await page.evaluate(async () => {
    const res = await fetch('/admin/api/skills/existing-skill', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Existing Skill',
        distribution: 'optional',
        files: { 'SKILL.md': '# Existing Old\n' },
      }),
    })
    if (!res.ok) throw new Error('seed failed: ' + res.status)
  })

  await page.evaluate(() => { location.hash = '#/skills' })
  const batchBtn = page.getByRole('button', { name: /批量导入文件夹|Batch import folder/ })
  await batchBtn.waitFor()

  const chooserPromise = page.waitForEvent('filechooser')
  await batchBtn.click()
  const chooser = await chooserPromise
  await chooser.setFiles(bundleDir)

  const dialog = page.locator('dialog').last()
  await dialog.waitFor()
  const dialogText = await dialog.innerText()
  assert.match(dialogText, /code-review/)
  assert.match(dialogText, /sql-audit/)
  assert.match(dialogText, /existing-skill/)
  assert.match(dialogText, /\.git/)
  assert.match(dialogText, /notes/)

  // Expand file list of the first item to confirm script is included and .git is excluded
  const firstDetails = dialog.locator('.skill-batch-files').first()
  await firstDetails.locator('summary').click()
  const fileListText = await firstDetails.innerText()
  assert.match(fileListText, /scripts\/lint\.py/)
  assert.equal(fileListText.includes('.git'), false)

  // Default selection only picks the 2 new skills (skipping existing-skill)
  const uploadBtn = dialog.getByRole('button', { name: /上传 2 个 Skill|Upload 2 skill\(s\)/ })
  await uploadBtn.waitFor()
  await uploadBtn.click()
  await page.locator('dialog').waitFor({ state: 'detached' })

  // Verify the newly created skills appear on the list and carry scripts
  await page.getByText('code-review').waitFor()
  await page.getByText('sql-audit').waitFor()

  await page.evaluate(() => { location.hash = '#/skills/code-review' })
  await page.getByRole('tab', { name: 'scripts/lint.py' }).waitFor()
  await page.getByRole('tab', { name: 'scripts/lint.py' }).click()
  const editorVal = await page.locator('textarea.skill').inputValue()
  assert.equal(editorVal, 'print("lint ok")\n')
  assert.equal(await page.getByRole('tab', { name: '.git/config' }).count(), 0)

  // Verify existing-skill was not overwritten
  const existingDetail = await page.evaluate(async () => {
    const res = await fetch('/admin/api/skills/existing-skill', { credentials: 'same-origin' })
    return res.json()
  })
  assert.equal(existingDetail.files['SKILL.md'], '# Existing Old\n')

  assert.deepEqual(pageErrors, [], 'console must not emit uncaught page errors')
  console.log('console-skills-batch: PASS')
} finally {
  if (browser !== undefined) await browser.close().catch(() => undefined)
  await server.close()
  rmSync(work, { recursive: true, force: true })
}
