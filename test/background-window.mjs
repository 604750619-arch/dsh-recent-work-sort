import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

const nativeState = `
ObjC.import('AppKit');
ObjC.import('CoreGraphics');
function run(args) {
  const pid = Number(args[0]);
  const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
  const frontmost = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  const windows = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(17, 0)));
  return JSON.stringify({
    alive: !app.isNil(),
    activationPolicy: app.isNil() ? null : Number(app.activationPolicy),
    frontmost: Number(frontmost.processIdentifier) === pid,
    onScreenWindows: windows.filter(window => Number(window.kCGWindowOwnerPID) === pid).length,
  });
}`

export function assertBackgroundApp(pid) {
  const result = execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', nativeState, String(pid)], { encoding: 'utf8' })
  assert.deepEqual(JSON.parse(result), { alive: true, activationPolicy: 2, frontmost: false, onScreenWindows: 0 })
}

// The forced import applies these guards before the packaged main module executes.
function installBackgroundGuards(electron, paths, picked) {
  const { app, BrowserWindow, dialog, Menu, shell } = electron
  if (app.isReady()) throw new Error('Background guards must load before App startup')

  app.setActivationPolicy('prohibited')
  const noop = () => {}
  app.setActivationPolicy = policy => { if (policy !== 'prohibited') throw new Error('Test App cannot activate') }
  for (const name of ['focus', 'show', 'relaunch']) app[name] = noop
  // The isolated App should never signal an already-running App.
  app.requestSingleInstanceLock = () => true
  app.releaseSingleInstanceLock = noop
  app.hasSingleInstanceLock = () => true

  app.setPath('home', paths.home)
  app.setPath('appData', paths.appData)
  app.setPath('userData', paths.electron)
  app.setPath('sessionData', paths.session)
  const setAppLogsPath = app.setAppLogsPath.bind(app)
  app.setAppLogsPath = () => setAppLogsPath(paths.logs)
  app.setAppLogsPath()
  dialog.showOpenDialog = async () => ({ canceled: picked.length === 0, filePaths: picked.splice(0, 1) })
  for (const name of ['showOpenDialogSync', 'showSaveDialog', 'showSaveDialogSync', 'showMessageBox', 'showMessageBoxSync', 'showErrorBox']) {
    dialog[name] = () => { throw new Error('Unexpected native test dialog: ' + name) }
  }
  for (const name of ['openExternal', 'openPath', 'showItemInFolder']) shell[name] = noop
  Menu.setApplicationMenu = noop
  const denyProtocolRegistration = () => { console.log('Prevented protocol registration for test instance'); return false }
  app.setAsDefaultProtocolClient = denyProtocolRegistration
  app.removeAsDefaultProtocolClient = () => false

  for (const name of ['show', 'showInactive', 'focus', 'moveTop', 'maximize', 'restore', 'setAlwaysOnTop', 'setFullScreen', 'setKiosk']) {
    BrowserWindow.prototype[name] = noop
  }
  const guards = {
    windows: 0,
    BrowserWindow: new Proxy(BrowserWindow, {
      construct(target, args, prototype) {
        const source = args[0] ?? {}
        const options = { ...source, show: false, focusable: false, paintWhenInitiallyHidden: true,
          webPreferences: { ...source.webPreferences, backgroundThrottling: false } }
        const window = Reflect.construct(target, [options], prototype)
        if (window.isVisible() || window.isFocused()) throw new Error('Test window escaped its background policy')
        guards.windows++
        return window
      },
    }),
    Tray: class { constructor() { throw new Error('Unexpected tray icon in the test App') } },
    Notification: class {
      static isSupported() { return false }
      show() {}
    },
  }
  if (app.setAsDefaultProtocolClient !== denyProtocolRegistration || BrowserWindow.prototype.show !== noop) {
    throw new Error('Could not isolate protocol registration or window display')
  }
  return { ...guards, guards, isolation: { packaged: app.isPackaged, appPath: app.getAppPath(), home: app.getPath('home'),
    appData: app.getPath('appData'), userData: app.getPath('userData'),
    sessionData: app.getPath('sessionData'), logs: app.getPath('logs') } }
}

// Register the isolation import before continuing Node's bootstrap. Electron's modules
// are not available yet, so only the linked import calls the native guard installer.
function registerBackgroundGuards(prepare, paths, picked, bundleURL, shimURL) {
  const { registerHooks } = process.getBuiltinModule('module')
  if (typeof registerHooks !== 'function') throw new Error('This Node version cannot link the background guard')
  globalThis.dshTestPrepareBackground = electron => prepare(electron, paths, picked)
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === 'electron' && context.parentURL === bundleURL + '/lib/main.js') {
        return { url: shimURL, format: 'module', shortCircuit: true }
      }
      return nextResolve(specifier, context)
    },
  })

  return true
}

export const backgroundGuardModule = `
import * as electron from 'electron';
export * from 'electron';
const guarded = globalThis.dshTestPrepareBackground(electron);
globalThis.dshTestBackgroundGuards = guarded.guards;
globalThis.dshTestBackgroundIsolation = guarded.isolation;
export const { BrowserWindow, Tray, Notification } = guarded;
debugger;
`

export function backgroundGuardScript(paths, picked, bundleURL, shimURL) {
  return `(${registerBackgroundGuards.toString()})(${installBackgroundGuards.toString()}, ${JSON.stringify(paths)}, ${JSON.stringify(picked)}, ${JSON.stringify(bundleURL)}, ${JSON.stringify(shimURL)})`
}
