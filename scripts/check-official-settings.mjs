/** Desktop Workbench and official Settings coexist on a fresh bundled profile. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import { sanitizedElectronEnv } from './lib/electron-env.mjs'
import { openOfficialSettings, settleFirstRunDialogs } from './lib/open-official-settings.mjs'
import { requiredPlatformKeys } from './release-artifacts.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const updatePayload = Buffer.alloc(256 * 1024, 1)
const updateHash = createHash('sha256').update(updatePayload).digest('hex')
for (const language of ['zh', 'en']) {
const home = mkdtempSync(join(tmpdir(), 'dsh-official-settings-'))
let app
let downloadResponse
const updateServer = createServer((req, res) => {
  if (req.url === '/latest.json') {
    const url = `http://127.0.0.1:${updateServer.address().port}/installer.bin`
    const platforms = Object.fromEntries(requiredPlatformKeys().map(key => [key, { url, sha256: updateHash }]))
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ version: '99.0.0', notes: '### Release highlights\n- **Updated** `dsh`.', platforms }))
  } else if (req.url === '/installer.bin') {
    downloadResponse = res
    res.writeHead(200, { 'content-length': updatePayload.length })
    res.write(updatePayload.subarray(0, updatePayload.length / 4))
  } else {
    res.writeHead(404).end()
  }
})
try {
  await new Promise((resolve, reject) => {
    updateServer.once('error', reject)
    updateServer.listen(0, '127.0.0.1', resolve)
  })
  const desktopHome = join(home, 'desktop')
  mkdirSync(desktopHome)
  writeFileSync(join(desktopHome, 'settings.json'), JSON.stringify({ connectionMode: 'smart', smartRuntimes: ['bundled'], localWebPort: 0 }))
  mkdirSync(join(home, 'dsh'))
  writeFileSync(join(home, 'dsh/settings.yaml'), 'locale:\n  preference: ' + language + '\n')
  app = await electron.launch({ args: [join(root, '.build/main.mjs'), '--user-data-dir=' + join(home, 'chromium')],
    env: { ...sanitizedElectronEnv(), DSH_HOME: join(home, 'dsh'), DSH_DESKTOP_HOME: desktopHome,
      DSH_DESKTOP_SKIP_PROBE: '1', DSH_DESKTOP_SKIP_INSTALLED_DSH: '1', DSH_DESKTOP_SKIP_UPDATE_PROMPT: '1',
      DSH_DESKTOP_SKIP_UPDATE_CHECK: '1', DSH_DESKTOP_UPDATE_DRY_RUN: '1', DSH_DESKTOP_UPDATE_GITHUB_API: '',
      DSH_DESKTOP_UPDATE_FEED: `http://127.0.0.1:${updateServer.address().port}/latest.json` } })
  const page = await app.firstWindow()
  // Hosted Windows display scaling can leave the 1280-DIP BrowserWindow below
  // the official UI's desktop breakpoint. Pin a desktop CSS viewport so the
  // account-menu Settings entry is the wide layout, not the collapsed rail.
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.waitForFunction(() => document.querySelector('#root')?.children.length > 0, null, { timeout: 60000 }).catch(async error => {
    console.error('Official UI did not load:', (await page.locator('body').innerText()).slice(0, 1500))
    throw error
  })
  // #root can render a loading screen before onboarding arrives. Finish
  // onboarding here; the modal dialogs that follow it (preview notice, then the
  // signed-out Get started dialog) are cleared by openOfficialSettings, which
  // waits for them to stop arriving instead of for a fixed time.
  await page.waitForTimeout(3_000)
  for (let step = 0; step < 8; step += 1) {
    const onboarding = page.locator('[class*="onboardingOverlay"]').last()
    if (!await onboarding.isVisible().catch(() => false)) break
    const buttons = onboarding.getByRole('button')
    const count = await buttons.count()
    if (count === 0) break
    await buttons.nth(count - 1).click()
    await page.waitForTimeout(500)
  }
  await page.waitForFunction(() => document.querySelector('[class*="onboardingOverlay"]') === null, null, { timeout: 60_000 })
  const labels = language === 'en'
    ? { settings: 'Desktop Settings', connection: 'Connection & Data', installed: 'Installed', npx: 'npx cache', undo: 'Undo changes', updates: 'Client Updates', updateHeading: 'Desktop Client Updates' }
    : { settings: '桌面设置', connection: '连接与环境', installed: '本机已安装', npx: 'npx 缓存', undo: '撤销更改', updates: '客户端更新', updateHeading: '桌面客户端更新' }
  const workbench = page.getByRole('button', { name: labels.settings, exact: true })
  const connection = page.getByRole('tab', { name: labels.connection, exact: true })
  for (let attempt = 1; ; attempt += 1) {
    await settleFirstRunDialogs(page)
    try {
      if (!await connection.isVisible().catch(() => false)) {
        await workbench.click({ timeout: 5_000 })
      }
      await connection.click({ timeout: 5_000 })
      break
    } catch (error) {
      if (attempt >= 3) throw error
    }
  }
  await page.waitForFunction(async () => (await window.desktop.connection.getStatus()).workbenchMounted === true)
  const status = await page.evaluate(() => window.desktop.connection.getStatus())
  assert.equal(status.runtimeSource, 'bundled')
  assert.equal(status.settingsIntegration.state, 'mounted')

  const installed = page.getByRole('button', { name: labels.installed, exact: true })
  const npx = page.getByRole('button', { name: labels.npx, exact: true })
  await installed.click()
  await npx.click()
  assert.equal(await installed.getAttribute('aria-pressed'), 'true')
  assert.equal(await npx.getAttribute('aria-pressed'), 'true')
  const pendingStatus = await page.evaluate(() => window.desktop.connection.getStatus())
  assert.equal(pendingStatus.childPid, status.childPid, 'editing sources must not restart the runtime')
  assert.deepEqual(pendingStatus.smartRuntimes, ['bundled'], 'draft must not persist before apply')
  await page.getByRole('button', { name: labels.undo, exact: true }).click()
  assert.equal(await installed.getAttribute('aria-pressed'), 'false')
  assert.equal(await npx.getAttribute('aria-pressed'), 'false')

  await page.getByRole('tab', { name: labels.updates, exact: true }).click()
  await page.getByRole('heading', { name: labels.updateHeading, exact: true }).waitFor()
  const notes = page.getByRole('region', { name: language === 'en' ? "What's new" : '本次更新', exact: true })
  assert.equal(await notes.count(), 0)
  await page.getByRole('button', { name: language === 'en' ? 'Check for Updates' : '检查更新', exact: true }).click()
  await notes.getByRole('heading', { name: 'Release highlights' }).waitFor({ timeout: 10_000 })
  assert.equal(await notes.locator('li strong').textContent(), 'Updated')
  assert.equal(await notes.locator('li code').textContent(), 'dsh')
  const install = page.getByRole('button', { name: language === 'en' ? 'Download & Install' : '下载并安装', exact: true })
  await install.click()
  await page.getByText(language === 'en' ? 'Downloading update 25%…' : '正在下载更新 25%…', { exact: true }).waitFor()
  assert.ok(await notes.isVisible())
  downloadResponse.end(updatePayload.subarray(updatePayload.length / 4))
  await install.waitFor()

  await openOfficialSettings(page)
  const general = page.getByRole('dialog').getByText(/^(通用设置|General|General Settings)$/).first()
  await general.click()
  assert.equal(await page.locator('#dsh-desktop-tab, #dsh-desktop-panel').count(), 0, 'the Workbench replaces the injected settings panel')
  await page.keyboard.press('Escape')
  await general.waitFor({ state: 'hidden' })
  await page.getByRole('heading', { name: labels.updateHeading, exact: true }).waitFor()
  console.log('official-settings: PASS; bundled DSH ' + status.dshVersion + '; ' + language + '; Workbench, source draft, update notes during download, and official settings')
} finally {
  await app?.close()
  updateServer.closeAllConnections()
  await new Promise(resolve => updateServer.close(resolve))
  rmSync(home, { recursive: true, force: true })
}
}
