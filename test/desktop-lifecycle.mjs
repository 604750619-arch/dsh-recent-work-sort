/** Verify the packed Recent work bundle through the signed rc.1 desktop plugin manager. */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { copyFile, cp, mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { assertBackgroundApp, backgroundGuardModule, backgroundGuardScript } from './background-window.mjs'
import { connectInspector, timeout } from './desktop-inspector.mjs'

const [appArg, tarballArg, playwrightArg, fusesArg] = process.argv.slice(2)
assert.ok(appArg && tarballArg && playwrightArg && fusesArg,
  'Usage: node test/desktop-lifecycle.mjs <signed 0.4.0-rc.1 App copy> <bundle.tgz|--baseline> <Playwright entry> <@electron/fuses entry>')
assert.equal(process.platform, 'darwin')
const appSource = await realpath(resolve(appArg))
assert.equal(basename(appSource), 'DeepSeek Harness.app', 'Use a signed 0.4.0-rc.1 copy with its original name')
assert.ok(!appSource.startsWith('/Applications/') && !appSource.startsWith(join(homedir(), 'Applications') + '/'),
  'Pass a separate, untouched copy of the official app')
const baselineOnly = tarballArg === '--baseline'
const archiveSource = baselineOnly ? undefined : await realpath(resolve(tarballArg))
assert.ok(baselineOnly || archiveSource.endsWith('.tgz'))
execFileSync('/usr/bin/codesign', ['--verify', '--strict', appSource])
const require = createRequire(import.meta.url)
const { chromium } = require(resolve(playwrightArg))
const version = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', join(appSource, 'Contents/Info.plist')], { encoding: 'utf8' }).trim()
assert.equal(version, '0.4.0-rc.1')
const { FuseV1Options, getCurrentFuseWire } = require(resolve(fusesArg))
const fuses = await getCurrentFuseWire(appSource)
assert.equal(fuses[FuseV1Options.EnableNodeCliInspectArguments], 49, 'Desktop must pause before running its packaged entry')
const defaultHandler = () => execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e',
  'ObjC.import("AppKit"); var app = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString("dsh://open")); app.isNil() ? "(none)" : ObjC.unwrap(app.path)',
], { encoding: 'utf8' }).trim()
const handlerBefore = defaultHandler()
const keep = process.argv.includes('--keep')
const extended = process.argv.includes('--extended')
const reconnect = process.argv.includes('--reconnect')
const cancellation = process.argv.includes('--expect-cancellation')
const incompatible = process.argv.includes('--expect-incompatible')
const fault = ['host', 'client', 'render'].find(kind => process.argv.includes(`--expect-${kind}-error`))
const oldOverrideArg = process.argv.find(argument => argument.startsWith('--old-override='))
const oldOverride = oldOverrideArg === undefined ? undefined : await realpath(oldOverrideArg.slice('--old-override='.length))
const state = await mkdtemp('/private/tmp/dsh-recent-work-')
const bundle = join(state, basename(appSource))
execFileSync('/usr/bin/ditto', [appSource, bundle])
execFileSync('/usr/bin/codesign', ['--verify', '--strict', bundle])
const executable = join(bundle, 'Contents/MacOS/DeepSeek Harness')
assert.equal(await realpath(executable), executable)
const paths = Object.fromEntries(['home', 'dsh', 'agents', 'electron', 'session', 'logs', 'tmp', 'appData', 'Alpha', 'Beta', 'Extra'].map(name => [name, join(state, name)]))
await Promise.all(Object.values(paths).map(path => mkdir(path)))
paths.Nested = join(paths.Alpha, 'Nested')
await mkdir(paths.Nested)
const profile = join(paths.dsh, 'profiles', 'desktop')
const archive = join(state, 'recent-work.tgz')
const guardModule = join(state, 'background-window.mjs')
await writeFile(guardModule, backgroundGuardModule)
if (archiveSource) await copyFile(archiveSource, archive)
if (oldOverride) {
  await mkdir(profile, { recursive: true })
  await copyFile(join(oldOverride, 'installed-work-overlay.yml'), join(profile, 'cordis.patch.yml'))
  await cp(join(oldOverride, 'installed-work-plugin'), join(profile, 'installed-work-plugin'), { recursive: true })
}
const escapedHome = JSON.stringify(homedir())
const isolationPolicy = `(version 1)
  (allow default)
  (deny file-read* file-write* (subpath ${escapedHome}))
  (deny network-outbound)
  (allow network-outbound (remote ip "localhost:*") (remote unix-socket))`
execFileSync('/usr/bin/sandbox-exec', ['-p', isolationPolicy, '/usr/bin/true'])
console.log('QA environment: macOS', execFileSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim(), process.arch, version)
let releaseHeldRequest
let holdPrompt
let responseCount = 0
let requestedFixture = false
const server = createServer(async (request, response) => {
  if (cancellation && request.method === 'GET' && request.url === '/slow-archive.tgz') {
    requestedFixture = true
    // Keep the download outstanding until the plugin manager cancels it.
    return
  }
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  if (request.method !== 'POST' || !new URL(request.url, 'http://127.0.0.1').pathname.endsWith('/messages')) {
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ data: [{ id: 'deepseek-v4-flash', type: 'model', display_name: 'DeepSeek V4 Flash' }], has_more: false }))
    return
  }
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  const last = input.messages.at(-1)
  const prompt = typeof last?.content === 'string' ? last.content : last?.content?.filter(block => block.type === 'text').map(block => block.text).join(' ')
  const sequence = ++responseCount
  const held = holdPrompt !== undefined && (prompt === holdPrompt || prompt?.startsWith(`${holdPrompt} <system-reminder>`))
  const streamTest = reconnect && held && holdPrompt === 'Resume older Beta session QA4'
  const answer = `Fixture response ${sequence}`
  const start = [
    { type: 'message_start', message: { id: `fixture-${sequence}`, type: 'message', role: 'assistant', content: [], model: input.model, usage: { input_tokens: 3, output_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: streamTest ? '' : answer } },
  ]
  const encode = events => events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('')
  if (streamTest) {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    response.write(encode([...start, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Fixture response ' } }]))
  }
  if (held) {
    await new Promise(release => { releaseHeldRequest = release })
    releaseHeldRequest = undefined
  }
  const events = [
    ...streamTest ? [{ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: String(sequence) } }] : start,
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } },
    { type: 'message_stop' },
  ]
  if (!streamTest) response.writeHead(200, { 'Content-Type': 'text/event-stream' })
  response.end(encode(events))
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = `http://127.0.0.1:${server.address().port}`

async function until(action, label, milliseconds = 18_000) {
  const end = Date.now() + milliseconds
  let error
  while (Date.now() < end) {
    try { return await action() } catch (failure) { error = failure }
    await delay(100)
  }
  throw new Error(label, { cause: error })
}

let renderFallbacks = 0
async function launch(pickedNames = ['Beta', 'Alpha', 'Extra']) {
  const environment = {
    HOME: paths.home, USERPROFILE: paths.home, CFFIXED_USER_HOME: paths.home, ZDOTDIR: paths.home, TMPDIR: `${paths.tmp}/`,
    XDG_CONFIG_HOME: paths.home, XDG_CACHE_HOME: paths.home, XDG_STATE_HOME: paths.home,
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', DSH_HOME: paths.dsh, DSH_AGENTS_HOME: paths.agents,
    DSH_TELEMETRY_MODE: 'DISABLED', DSH_TELEMETRY_OTLP_URL: origin + '/v1/logs',
    DEEPSEEK_API_KEY: 'dsh-recent-work-local-fixture', DEEPSEEK_BASE_URL: origin,
    pnpm_config_offline: cancellation ? 'false' : 'true', pnpm_config_userconfig: '/dev/null', pnpm_config_globalconfig: '/dev/null',
    pnpm_config_store_dir: join(paths.home, 'pnpm-store'), pnpm_config_cache_dir: join(paths.home, 'pnpm-cache'),
  }
  // Chromium cannot install its nested profile inside Seatbelt. The test app and all of its
  // subprocesses inherit the outer file and network restrictions above.
  const processHandle = spawn('/usr/bin/sandbox-exec', ['-p', isolationPolicy, executable,
    '--inspect-brk=127.0.0.1:0', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${paths.electron}`, '--no-sandbox', '--use-mock-keychain', '--password-store=basic', '--lang=en-US'],
  { cwd: paths.home, env: environment, stdio: ['ignore', 'pipe', 'pipe'] })
  const exit = once(processHandle, 'exit')
  const stderr = []
  const endpoints = new Map()
  let stdout = ''
  processHandle.stdout.on('data', chunk => { stdout += chunk.toString() })
  processHandle.stderr.on('data', chunk => {
    stderr.push(chunk.toString())
    for (const match of stderr.join('').matchAll(/^(Debugger|DevTools) listening on (ws:\/\/[^\r\n]+)\r?$/gm)) endpoints.set(match[1], match[2])
  })
  let inspector
  let browser
  try {
    const getEndpoint = (name) => until(() => { assert.ok(endpoints.has(name)); return endpoints.get(name) }, `Missing ${name} endpoint`)
    const asarPath = join(bundle, 'Contents/Resources/app.asar')
    const bundleURL = pathToFileURL(asarPath).href
    const shimURL = pathToFileURL(guardModule).href
    const inspect = await getEndpoint('Debugger')
    inspector = await connectInspector(inspect, async evaluate => {
      const guard = backgroundGuardScript(paths, pickedNames.map(name => paths[name]), bundleURL, shimURL)
      assert.equal(await evaluate(guard), true)
    })
    assert.ok(inspector.entryScript === `${bundleURL}/lib/main.js` || inspector.entryScript === shimURL,
      'Expected the debugger to stop at the linked window guard or App entry')
    let isolation = await inspector.evaluate('globalThis.dshTestBackgroundIsolation')
    if (isolation === undefined) {
      assert.equal(inspector.entryScript, shimURL, 'Only the window guard may execute before isolation is verified')
      assert.equal(await inspector.resumeToPause(), shimURL, 'The window guard must pause again before the App entry runs')
      isolation = await inspector.evaluate('globalThis.dshTestBackgroundIsolation')
    }
    assert.deepEqual(isolation, { packaged: true, appPath: asarPath,
      home: paths.home, appData: paths.appData, userData: paths.electron, sessionData: paths.session, logs: paths.logs },
      'The packaged main entry must be linked to the window guard before it can execute')
    assertBackgroundApp(processHandle.pid)
    await inspector.send('Debugger.resume')
    browser = await chromium.connectOverCDP(await getEndpoint('DevTools'))
    const context = browser.contexts()[0]
    const page = await until(async () => {
      const page = context.pages().find(page => page.url().startsWith('dsh-app://app/'))
      assert.ok(page, context.pages().map(page => page.url()).join(', '))
      return page
    }, 'Desktop application window did not load', 55_000)
    assert.ok(await inspector.evaluate('globalThis.dshTestBackgroundGuards.windows') > 0)
    assertBackgroundApp(processHandle.pid)
    console.log('PASS: the signed test App started with no on-screen window or foreground activation')
    page.setDefaultTimeout(12_000)
    page.on('pageerror', error => console.error('Renderer error:', error))
    page.on('console', entry => {
      if (entry.text().includes('Recent work sort: restored the built-in sidebar')) renderFallbacks++
      if (entry.type() === 'error') console.error('Renderer console:', entry.text().slice(0, 800))
    })
    async function close() {
      let visibilityError
      try { assertBackgroundApp(processHandle.pid) } catch (error) { visibilityError = error }
      await browser.close().catch(() => {})
      if (inspector.socket.readyState === WebSocket.OPEN && processHandle.exitCode === null && processHandle.signalCode === null) {
        try { await inspector.evaluate("process.getBuiltinModule('module').createRequire(process.execPath)('electron').app.quit()") } catch (error) {
          if (processHandle.exitCode === null) console.error('Quit request:', error.message)
        }
      }
      inspector.socket.close()
      const status = await timeout(exit, 'Desktop exit', 8_000).catch(async () => {
        processHandle.kill('SIGTERM')
        return timeout(exit, 'Desktop exit after termination', 6_000)
      })
      assert.match(stdout, /Prevented protocol registration for test instance/)
      assert.deepEqual(status, [0, null])
      if (visibilityError) throw visibilityError
      console.log('PASS: app exited cleanly after suppressing dsh:// registration')
    }
    return { page, close }
  } catch (error) {
    inspector?.socket.close()
    await browser?.close().catch(() => {})
    processHandle.kill('SIGTERM')
    await timeout(exit, 'failed startup exit', 5_000).catch(() => processHandle.kill('SIGKILL'))
    if (keep) console.error(stderr.join('').replace(/(?:token=)[^\s&#]+/giu, 'token=[redacted]'))
    throw error
  }
}

const options = /^(View options|视图选项)$/i
const modeWork = /^(Recent work|最近工作)$/i
const modeManual = /^(Manual|手动排序)$/i
const markRead = /^(Mark as read|标为已读|标记为已读)$/i
const markUnread = /^(Mark as unread|标为未读|标记为未读)$/i
let app
let page
try {
  app = await launch()
  page = app.page
  const viewButton = () => page.getByRole('button', { name: options })
  const mode = async name => {
    await viewButton().click()
    await page.getByRole('menuitem', { name }).click()
  }
  const tree = () => page.getByRole('tree', { name: /^(Sessions|会话)$/i })
  const workRow = name => tree().locator('[data-row-key^="workspace:"]').filter({ hasText: name })
  const sessionRow = key => tree().locator(`[data-row-key="${key}"]`)
  const rank = keys => tree().locator('[data-row-key]').evaluateAll((rows, keys) => rows.map(row => row.getAttribute('data-row-key')).filter(key => keys.includes(key)), keys)
  const expectRank = (expected, label) => until(async () => assert.deepEqual(await rank(expected), expected), label)
  const waitMenu = (row, action) => row.click({ button: 'right' }).then(() => page.getByRole('menuitem', { name: action }).waitFor())
  const startTask = async (prompt) => {
    holdPrompt = prompt
    const input = page.locator('[data-composer-input][contenteditable="true"]').first()
    await input.fill(prompt)
    await page.getByRole('button', { name: /^(Send message|发送消息)$/i }).click()
    await until(() => assert.equal(typeof releaseHeldRequest, 'function'), `Model never received ${prompt}`)
  }
  const finishTask = async () => { holdPrompt = undefined; releaseHeldRequest?.(); await until(() => assert.equal(releaseHeldRequest, undefined), 'model release') }
  const createProject = async name => {
    await page.getByRole('button', { name: /^(Add workspace|添加工作区)$/i }).click()
    await workRow(name).waitFor()
    return workRow(name).getAttribute('data-row-key')
  }
  const createSession = async (project, label) => {
    const group = workRow(project)
    const name = new RegExp(`New session in ${project}|在“?${project}”?.*新建会话`, 'i')
    await group.hover()
    await group.getByRole('button', { name }).click()
    await page.getByText(/^(Into the Unknown|探索未至之境)$/i).waitFor()
    await startTask(label)
    const key = await tree().locator('[data-row-key^="session:"][aria-selected="true"]').getAttribute('data-row-key')
    assert.ok(key)
    await finishTask()
    await page.getByText(/^Fixture response \d+$/).last().waitFor()
    await page.getByRole('button', { name: /^(Stop|Stop response|停止|停止生成)$/i }).first().waitFor({ state: 'hidden' })
    return key
  }
  let capturedWorkMenu = false
  const assertMenu = async work => {
    await viewButton().waitFor({ timeout: 60_000 })
    const manual = page.getByRole('menuitem', { name: modeManual })
    const recent = page.getByRole('menuitem', { name: modeWork })
    try {
      // Client sync can replace the official sidebar after its menu first opens.
      await until(async () => {
        if (!await manual.isVisible()) await viewButton().click({ timeout: 2_000 })
        await manual.waitFor({ timeout: 2_000 })
        assert.equal(await recent.count(), Number(work))
      }, work ? 'Recent work menu did not appear' : 'Recent work menu did not go away')
      await page.getByRole('menuitem', { name: /^(Last updated|Recent updates?|Recently updated|最近更新)$/i }).waitFor()
      if (work && keep && !capturedWorkMenu) {
        await page.screenshot({ path: join(state, 'recent-work-menu.png') })
        capturedWorkMenu = true
      }
    } finally {
      await page.keyboard.press('Escape')
    }
  }
  await assertMenu(Boolean(oldOverride))
  console.log(oldOverride ? 'PASS: synthetic profile loads the legacy local sidebar' : 'PASS: clean desktop loads the official sidebar')
  if (!baselineOnly) {
    const packageName = 'dsh-recent-work-sort'
    const packageManifest = join(profile, 'package.json')
    const installedSpec = async () => JSON.parse(await readFile(packageManifest, 'utf8')).dependencies?.[packageName]
    const pluginButtons = () => page.getByRole('button', { name: /^(Plugins|插件)$/i, exact: true })
    const panel = () => page.locator('[data-plugin-panel]')
    const pluginCard = () => panel().locator(`[data-plugin-package="${packageName}"]`)
    const detail = () => panel().locator(`[data-plugin-detail="${packageName}"]`)
    const openPanel = async () => {
      if (!await panel().isVisible()) await pluginButtons().first().click()
      await panel().waitFor()
    }
    const closePanel = async () => {
      if (await panel().isVisible()) await page.getByRole('button', { name: /^(New session|新建会话|新会话)$/i }).first().click()
      await panel().waitFor({ state: 'hidden' })
    }
    const openDetail = async () => {
      await openPanel()
      if (!await detail().isVisible()) await pluginCard().getByRole('button').click()
      await detail().waitFor()
    }
    const switchBundle = async enabled => {
      await openDetail()
      const toggle = detail().getByRole('switch').first()
      assert.equal(await toggle.getAttribute('aria-checked'), String(!enabled))
      await toggle.click()
      await until(async () => assert.equal(await toggle.getAttribute('aria-checked'), String(enabled)), 'Bundle switch did not settle')
      await closePanel()
    }
    const submitInstall = async (spec = `file:${archive}`) => {
      await openPanel()
      await panel().getByRole('button', { name: /^(Add plugin|添加插件)$/i }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('textbox', { name: /^(Package name or address|包名或地址)$/i }).fill(spec)
      await dialog.getByRole('button', { name: /^(Install|安装)$/i, exact: true }).click()
      return dialog
    }
    const install = async () => {
      const dialog = await submitInstall()
      await dialog.getByRole('button', { name: /^(Enable now|立即启用)$/i }).click({ timeout: 45_000 })
      await dialog.waitFor({ state: 'detached' })
      await until(async () => assert.match(await installedSpec(), /\.tgz$/), 'Profile did not record a tarball installation')
      await closePanel()
    }
    const uninstall = async () => {
      await openDetail()
      await detail().locator('button[aria-haspopup="menu"]').first().click()
      await page.getByRole('menuitem', { name: /^(Uninstall|卸载)$/i, exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: /^(Uninstall|卸载)$/i, exact: true }).click()
      await until(async () => assert.equal(await installedSpec(), undefined), 'Plugin dependency remains after uninstall')
      await closePanel()
    }
    const assertRetainedSession = async key => {
      await sessionRow(key).click()
      await page.getByText(/^Fixture response \d+$/).first().waitFor()
    }

    if (cancellation) {
      const dialog = await submitInstall(`${origin}/slow-archive.tgz`)
      await until(() => assert.equal(requestedFixture, true), 'The package manager never began the blocked tarball download')
      await dialog.getByRole('button', { name: /^(Cancel (installation )?and close|取消安装并关闭)$/i }).click()
      await dialog.waitFor({ state: 'detached' })
      await page.getByText(/已取消安装，插件未启用|Installation cancelled; the plugin is not enabled/i).first().waitFor({ timeout: 45_000 })
      assert.equal(await installedSpec(), undefined)
      await closePanel()
      await assertMenu(false)
      await install()
      await assertMenu(true)
      await uninstall()
      await assertMenu(false)
      console.log('PASS: cancelling a blocked tarball download leaves the official sidebar and allows a later install')
    } else if (incompatible) {
      const dialog = await submitInstall()
      await dialog.getByText(/兼容|incompatible|compatible with this DSH/i).first().waitFor({ timeout: 45_000 })
      assert.equal(await dialog.getByRole('button', { name: /^(Enable now|立即启用)$/i }).count(), 0)
      assert.equal(await installedSpec(), undefined)
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'detached' })
      await closePanel()
      await assertMenu(false)
      console.log('PASS: plugin manager rejected the incompatible tarball and kept the official sidebar')
    } else if (fault) {
      let retained
      if (fault === 'render') {
        await createProject('Beta')
        retained = await createSession('Beta', 'Create a session before the render failure')
      }
      const dialog = await submitInstall()
      await dialog.getByRole('button', { name: /^(Enable now|立即启用)$/i }).click({ timeout: 45_000 })
      if (fault === 'host') {
        await page.getByText(/启用失败|Could not enable|activating the plugin failed/i).last().waitFor({ timeout: 45_000 })
        await page.keyboard.press('Escape')
      }
      await dialog.waitFor({ state: 'detached' })
      await closePanel()
      if (fault === 'render') await until(() => assert.ok(renderFallbacks > 0), 'Expected the replacement component error boundary to handle the injected render error')
      await assertMenu(false)
      if (retained) await assertRetainedSession(retained)
      await app.close()
      app = undefined
      app = await launch()
      page = app.page
      await assertMenu(false)
      if (retained) {
        await until(() => assert.ok(renderFallbacks > 1), 'Expected another render fallback after restart')
        await assertRetainedSession(retained)
      }
      console.log(`PASS: injected ${fault} failure leaves the official sidebar present before and after restart`)
      if (retained) console.log('PASS: the official sidebar opens a retained test session after render fallback')
    } else if (oldOverride) {
      await install()
      await assertMenu(true)
      await mode(modeWork)
      const prefs = () => page.evaluate(() => ({
        shared: JSON.parse(localStorage.getItem('dsh.workspace.view.v5') ?? '{}').orderBy,
        bundle: localStorage.getItem('dsh-recent-work-sort.order.v1'),
      }))
      await until(async () => assert.deepEqual(await prefs(), { shared: 'work', bundle: null }),
        'Local sidebar no longer controls Recent work after bundle install')
      assert.match(await readFile(join(profile, 'cordis.patch.yml'), 'utf8'), /ui-workspace-recent-work-local/u)
      await uninstall()
      await assertMenu(true)
      console.log('PASS: the bundle leaves the legacy override and its single sorting option in control')
    } else {
      await install()
      await assertMenu(true)
      console.log('PASS: plugin manager installed the actual tarball and enabled the new menu item')
      const beta = await createProject('Beta')
      const old = await createSession('Beta', 'Create older Beta session QA1')
      const middle = await createSession('Beta', 'Create newer Beta session QA2')
      const alpha = await createProject('Alpha')
      const latest = await createSession('Alpha', 'Create Alpha session QA3')
      const keys = [alpha, latest, beta, middle, old]
      await mode(modeManual)
      await sessionRow(old).dragTo(sessionRow(middle), { targetPosition: { x: 40, y: 3 } })
      await expectRank([old, middle], 'Manual drag did not reorder Beta sessions')
      const manualBefore = await rank(keys)
      await mode(modeWork)
      await expectRank(keys, 'Initial work order')
      await sessionRow(old).click()
      await expectRank(keys, 'Opening a session changed order')
      await startTask('Resume older Beta session QA4')
      const promoted = [beta, old, middle, alpha, latest]
      await expectRank(promoted, 'Old session and its workspace did not move on the first step')
      if (reconnect) {
        await page.getByText(/^Fixture response$/).last().waitFor()
        await page.reload({ waitUntil: 'domcontentloaded' })
        await assertMenu(true)
        await expectRank(promoted, 'Renderer reconnect during streaming changed first-step rank')
        console.log('PASS: reloading the renderer during a held partial model stream preserves first-step rank')
      }
      await sessionRow(latest).click()
      await until(async () => assert.equal(await sessionRow(latest).getAttribute('aria-selected'), 'true'), 'Alpha is not selected')
      await finishTask()
      await sessionRow(old).locator('[data-state="done"]').waitFor({ state: 'attached' })
      await waitMenu(sessionRow(old), markRead)
      await page.keyboard.press('Escape')
      await expectRank(promoted, 'Completion changed ordering')
      await sessionRow(old).click()
      await sessionRow(old).locator('[data-state="done"]').waitFor({ state: 'detached' })
      await waitMenu(sessionRow(old), markUnread)
      await page.keyboard.press('Escape')
      await expectRank(promoted, 'Reading changed ordering')
      console.log('PASS: first step promotes both the workspace and the session. Open, completion and read leave order stable')
      await sessionRow(latest).click()
      await startTask('Resume Alpha after Beta QA5')
      const nextRank = [alpha, latest, beta, old, middle]
      await expectRank(nextRank, 'Later work in Alpha did not promote it')
      await finishTask()
      await page.getByText(/^Fixture response \d+$/).last().waitFor()
      await mode(modeManual)
      await expectRank(manualBefore, 'Automatic work ordering changed the saved manual order')
      await mode(modeWork)
      await expectRank(nextRank, 'Switching modes changed work order')
      const pin = /^(Pin session|置顶会话)$/i
      const unpin = /^(Unpin session|取消置顶)$/i
      await waitMenu(sessionRow(middle), pin)
      await page.getByRole('menuitem', { name: pin }).click()
      await expectRank([alpha, latest, beta, middle, old], 'Pinned session lost priority')
      await waitMenu(sessionRow(middle), unpin)
      await page.getByRole('menuitem', { name: unpin }).click()
      await expectRank(nextRank, 'Unpin did not restore work order')
      if (keep) await page.screenshot({ path: join(state, 'recent-work.png') })
      console.log('PASS: manual order survives work sorting, and native pin and unpin still work')

      if (extended) {
        const search = /^(Search sessions|搜索会话)$/i
        await page.getByRole('button', { name: search }).click()
        const input = page.getByPlaceholder(search)
        await input.fill('QA4')
        const results = page.getByRole('tree', { name: /^(Search results|搜索结果)$/i })
        await results.getByRole('treeitem').filter({ hasText: /Beta session QA4/ }).waitFor({ timeout: 45_000 })
        await input.press('Escape')
        await results.waitFor({ state: 'hidden' })
        await expectRank(nextRank, 'Searching session content changed work order')
        console.log('PASS: streaming search returns a match from the body of another session')

        const edit = /^(Edit workspace|编辑工作区)(?:…|\.\.\.)?$/i
        const addFolder = /^(Add folder|添加文件夹)$/i
        const betaRow = workRow('Beta')
        const openWorkspaceEditor = async () => {
          await waitMenu(betaRow, edit)
          await page.getByRole('menuitem', { name: edit }).click()
          const editor = page.getByRole('dialog', { name: edit })
          await editor.waitFor()
          return editor
        }
        let editor = await openWorkspaceEditor()
        await editor.getByRole('button', { name: addFolder }).click()
        await editor.getByRole('button', { name: /^(Remove Extra|移除 Extra)$/i }).waitFor()
        await editor.getByRole('button', { name: /^(Save|保存)$/i }).click()
        await editor.waitFor({ state: 'hidden' })
        editor = await openWorkspaceEditor()
        await editor.getByRole('button', { name: /^(Remove Extra|移除 Extra)$/i }).waitFor()
        await editor.getByRole('button', { name: /^(Cancel|取消)$/i }).click()
        await editor.waitFor({ state: 'hidden' })
        await expectRank(nextRank, 'Editing workspace folders changed work order')
        console.log('PASS: the native workspace editor saves and reloads a second folder while Recent work is selected')
      }

      await app.close()
      app = undefined
      app = await launch(extended ? ['Nested'] : [])
      page = app.page
      await assertMenu(true)
      await expectRank(nextRank, 'Restart did not restore work order')
      console.log('PASS: work order persisted across an isolated desktop restart')

      if (extended) {
        await sessionRow(old).click()
        await startTask('Prepare Beta as most recent before nested test')
        await expectRank([beta, alpha], 'Beta did not move ahead before nested test')
        await finishTask()
        await page.getByText(/^Fixture response \d+$/).last().waitFor()
        const nested = await createProject('Nested')
        const groupTree = /^(Workspace Tree|按工作区树)$/i
        const groupFlat = /^(In one list|单列表)$/i
        await mode(groupTree)
        await expectRank([beta, alpha, nested], 'Nested display did not retain initial ancestry')
        const nestedSession = await createSession('Nested', 'Run inside nested Alpha workspace')
        await expectRank([alpha, nested, beta], 'New work in a child workspace did not promote its parent')
        const alphaRow = tree().locator(`[data-row-key="${alpha}"]`)
        await sessionRow(old).click()
        await alphaRow.click()
        assert.equal(await alphaRow.getAttribute('aria-expanded'), 'false')
        await sessionRow(nested).waitFor({ state: 'hidden' })
        await expectRank([alpha, beta], 'Collapsing a parent changed its recent work rank')
        await alphaRow.click()
        await expectRank([alpha, nested, beta], 'Expanding the parent lost the child workspace or changed rank')
        console.log('PASS: child work raises the parent and its rank survives collapsing and expanding the tree')
        await mode(groupFlat)
        await expectRank([nestedSession, old, latest, middle], 'Flat view did not order sessions by work')
        assert.deepEqual(await rank([alpha, nested, beta]), [])
        console.log('PASS: flat view sorts sessions directly and omits workspace rows')
        await mode(groupTree)
        const archiveAction = /^(Archive session|归档会话)$/i
        const restoreAction = /^(Unarchive session|取消归档)$/i
        await waitMenu(sessionRow(nestedSession), archiveAction)
        await page.getByRole('menuitem', { name: archiveAction }).click()
        await sessionRow(nestedSession).waitFor({ state: 'hidden' })
        await expectRank([beta, alpha, nested], 'Archived child session still raises its parent')
        await mode(/^(All conversations \(show archived\)|全部对话（显示已归档）)$/i)
        await sessionRow(nestedSession).waitFor()
        await expectRank([beta, alpha, nested], 'Visible archived child still raises its parent')
        await waitMenu(sessionRow(nestedSession), restoreAction)
        await page.getByRole('menuitem', { name: restoreAction }).click()
        await expectRank([alpha, nested, beta], 'Unarchiving did not restore the parent rank')
        console.log('PASS: archived work is excluded from parent rank even when shown; unarchiving restores it')
      }

      await switchBundle(false)
      await assertMenu(false)
      await assertRetainedSession(old)
      console.log('PASS: disabling restores official menu and retains the test session')
      await switchBundle(true)
      await assertMenu(true)
      await uninstall()
      await assertMenu(false)
      await assertRetainedSession(old)
      console.log('PASS: uninstalling restores official menu and retains the test session')

      await app.close()
      app = undefined
      app = await launch()
      page = app.page
      await assertMenu(false)
      await assertRetainedSession(old)
      console.log('PASS: official sidebar and retained test session survive restart after uninstall')
    }
  }
} catch (error) {
  if (page) {
    if (keep) await page.screenshot({ path: join(state, 'failure.png'), timeout: 4000 }).catch(() => {})
    console.error('Current desktop:', (await page.locator('body').innerText({ timeout: 4000 }).catch(() => '')).slice(0, 1800))
  }
  throw error
} finally {
  releaseHeldRequest?.()
  try {
    await app?.close()
  } finally {
    server.closeAllConnections()
    server.close()
    const handlerAfter = defaultHandler()
    if (keep) console.log('Synthetic test artifacts:', state)
    else await rm(state, { recursive: true, force: true })
    assert.equal(handlerAfter, handlerBefore, 'The account’s default dsh:// application changed')
    console.log('PASS: account dsh:// handler matches the pre-test value')
  }
}
