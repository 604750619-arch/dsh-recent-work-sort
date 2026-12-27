import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { inject, apply } from '../dist/host.js'
import { watchHostReady } from '../src/host-readiness.mjs'
import { attachSidebar } from '../src/sidebar-adapter.mjs'
import {
  orderSessionsByWork,
  workspaceWorkRanks,
  orderWorkspaceSiblings,
} from '../src/vendor/workspace/work-recency.ts'

test('Host projects only the first admitted step and preserves the newest start', async () => {
  assert.deepEqual(inject, ['sessionProjections'])
  let definition
  await apply({ sessionProjections: { register(value) { definition = value } } })
  assert.equal(definition.key, 'dshRecentWorkSortLastStartAt')
  assert.equal(definition.init(), null)
  const first = { type: 'step/start', data: { step: 1 }, time: 10 }
  assert.equal(definition.apply(null, first), 10)
  for (const event of [
    { type: 'step/start', data: { step: 2 }, time: 30 },
    { type: 'turn/end', data: {}, time: 30 },
    { type: 'user/message', data: {}, time: 30 },
    { ...first, time: 9 },
  ]) assert.equal(definition.apply(10, event), 10)
  assert.equal(definition.apply(10, { ...first, time: 40 }), 40)
  assert.equal(definition.wire.view(40), 40)
  assert.equal(definition.stateSchema.safeParse(null).success, true)
  assert.equal(definition.wire.viewSchema.safeParse('40').success, false)
})

function row(time, extra) {
  return { blank: false, projectionValues: { dshRecentWorkSortLastStartAt: time }, ...extra }
}

test('session sort preserves the baseline for cold sessions and tied starts', () => {
  const ids = ['cold1', 'older', 'cold2', 'newer1', 'newer2', 'blank']
  const rows = {
    cold1: { blank: false, updatedAt: 1000 },
    older: row(10),
    cold2: row(null),
    newer1: row(30),
    newer2: row(30),
    blank: row(75, { blank: true }),
  }
  assert.deepEqual(orderSessionsByWork(ids, rows), ['newer1', 'newer2', 'older', 'cold1', 'cold2', 'blank'])
})

test('tree rank bubbles eligible starts to ancestors and leaves sibling ties stable', () => {
  const workspaces = [
    { workspaceId: 'rootA', sessionIds: [] },
    { workspaceId: 'childA', sessionIds: ['recent', 'archive', 'side', 'subagent'] },
    { workspaceId: 'rootB', sessionIds: ['older'] },
    { workspaceId: 'rootC', sessionIds: [] },
    { workspaceId: 'rootD', sessionIds: [] },
  ]
  const rows = {
    recent: row(30), older: row(10), archive: row(100),
    side: row(500, { origin: 'side' }), subagent: row(1000, { origin: 'subagent' }),
  }
  const parents = new Map([['childA', 'rootA']])
  const ranks = workspaceWorkRanks(workspaces, parents, rows, new Set(['archive']))
  assert.deepEqual([...ranks], [['childA', 30], ['rootA', 30], ['rootB', 10]])
  const groups = ['rootC', 'rootB', 'rootD', 'rootA'].map(key => ({ key }))
  assert.deepEqual(orderWorkspaceSiblings(groups, ranks).map(group => group.key), ['rootA', 'rootB', 'rootC', 'rootD'])
  assert.equal(parents.get('childA'), 'rootA')
})

function officialEntry() {
  function WorkspaceBrowser(orderBy) {
    const baseOrder=orderBy==='updated'
    return baseOrder ? ['data-sidebar-workspace-header', 'sidebar.workspaces.header.action'] : null
  }
  const children = Object.fromEntries([
    'sidebar.workspaces.directoryFlow', 'sidebar.workspaces.header.action',
    'sidebar.workspaces.session.row.action', 'sidebar.session.row.leading',
    'sidebar.session.row.trailing', 'sidebar.session.row.hover',
  ].map(key => [key, { kind: key.endsWith('directoryFlow') ? 'single' : 'list', scope: 'root' }]))
  return {
    component: WorkspaceBrowser,
    module: '@deepseek-ai/dsh-client-ui-workspace',
    options: {},
    inject() {},
    children,
    store: {},
    locale: 'workspace',
  }
}

function ledger(entry) {
  const rows = [entry]
  let listener
  let notifications = 0
  const slots = {
    entries: () => rows,
    entriesOfSlot: () => rows.slice(0, 1),
    register(options, component) {
      const row = { options, component }
      rows.push(row)
      notifications++
      return () => { rows.splice(rows.indexOf(row), 1) }
    },
    subscribe(_key, callback) {
      listener = callback
      return () => { listener = undefined }
    },
  }
  return { slots, rows, refresh: () => listener?.(), notifications: () => notifications }
}

test('adapter retains the official registration and restores its component on unload', () => {
  const entry = officialEntry()
  const official = entry.component
  const { slots, rows, notifications } = ledger(entry)
  const decorate = () => function RecentWorkSidebar() {}
  const dispose = attachSidebar(slots, decorate)
  assert.equal(entry.component.name, 'RecentWorkSidebar')
  assert.deepEqual(rows, [entry])
  assert.equal(notifications(), 1)
  dispose()
  assert.equal(entry.component, official)
  assert.deepEqual(rows, [entry])
  assert.equal(notifications(), 2)
})

test('adapter skips legacy entries, releases on competing entries and rolls back failed registration', () => {
  const entry = officialEntry()
  const official = entry.component
  const { slots, rows, refresh } = ledger(entry)
  const decorate = () => function RecentWorkSidebar() {}
  const dispose = attachSidebar(slots, decorate)
  rows.push({})
  refresh()
  assert.equal(entry.component, official)
  dispose()
  rows.pop()
  slots.register = () => { throw new Error('inactive slot') }
  assert.throws(() => attachSidebar(slots, decorate), /inactive slot/)
  assert.equal(entry.component, official)
  entry.component = function WorkspaceBrowser() { return 'orderSessionsByWork' }
  const previous = entry.component
  attachSidebar(slots, decorate)()
  assert.equal(entry.component, previous)
})

test('adapter leaves the official sidebar when its child contract differs', () => {
  const decorate = () => function RecentWorkSidebar() {}
  for (const change of [
    children => { delete children['sidebar.workspaces.header.action'] },
    children => { children['sidebar.unfamiliar'] = { kind: 'list', scope: 'root' } },
    children => { children['sidebar.workspaces.directoryFlow'].kind = 'list' },
  ]) {
    const entry = officialEntry()
    const official = entry.component
    change(entry.children)
    const { slots, notifications } = ledger(entry)
    attachSidebar(slots, decorate)()
    assert.equal(entry.component, official)
    assert.equal(notifications(), 0)
  }
})

test('Host readiness rejects a failed Host and ignores stale and post-disposal RPC responses', async () => {
  const requests = []
  const events = new Map()
  const subscribe = (name, fn) => {
    events.set(name, fn)
    return () => { events.delete(name) }
  }
  const ctx = {
    on: subscribe,
    remote: {
      $on: subscribe,
      pluginInventory: { list: () => new Promise(resolve => { requests.push(resolve) }) },
    },
  }
  let activated = 0
  let deactivated = 0
  const active = phase => ({
    ok: true,
    value: { entries: [{ moduleName: 'dsh-recent-work-sort', enabled: true, fiberPhase: phase }] },
  })
  const dispose = watchHostReady(ctx, () => {
    activated++
    return () => { deactivated++ }
  })
  const failed = events.get('plugin-manager/changed')()
  requests[1](active('failed'))
  await failed
  requests[0](active('active'))
  await Promise.resolve()
  assert.equal(activated, 0)
  const ready = events.get('connection/reset')()
  requests[2](active('active'))
  await ready
  assert.equal(activated, 1)
  const settle = events.get('plugin-manager/changed')()
  dispose()
  requests[3](active('active'))
  await settle
  assert.equal(deactivated, 1)
  assert.equal(activated, 1)
  assert.equal(events.size, 0)
})

test('prebuilt Client registers the exact manifest package ID without loading code eagerly', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url)))
  const client = await readFile(new URL('../dist/client.js', import.meta.url), 'utf8')
  let registered
  runInNewContext(client, { window: { __ModuleLoader__: { load(row) { registered = row } } } })
  assert.equal(registered.id, pkg.name)
  assert.equal(typeof registered.factory, 'function')
  assert.deepEqual(pkg.engines, { dsh: '0.4.0-rc.1' })
  assert.equal(Object.keys(pkg.scripts).some(name => /^(pre|post)?install$/.test(name)), false)
})
