const sidebarSlot = 'sidebar.workspaces'
const officialModule = '@deepseek-ai/dsh-client-ui-workspace'
const childSlots = [
  'sidebar.workspaces.directoryFlow',
  'sidebar.workspaces.session.row.action',
  'sidebar.session.row.leading',
  'sidebar.session.row.trailing',
  'sidebar.session.row.hover',
]

function isCompatible(entry) {
  if (entry?.module !== officialModule || (entry.options.priority ?? 0) !== 0) return false
  if (!entry.store || entry.locale !== 'workspace' || typeof entry.inject !== 'function') return false
  if (!childSlots.every(key => Object.hasOwn(entry.children ?? {}, key))) return false
  const component = Object.getOwnPropertyDescriptor(entry, 'component')
  if (!component?.writable || component.value?.name !== 'WorkspaceBrowser') return false
  const source = Function.prototype.toString.call(component.value)
  return source.includes('data-sidebar-workspace-header') && source.includes('const baseOrder=orderBy===')
    && !source.includes('orderSessionsByWork') && !source.includes('workOrder')
}

function invalidate(slots) {
  // rc.5 has no public component-update method. A transient losing entry
  // advances the slot version without changing which sidebar renders.
  const priority = Math.max(0, ...slots.entries(sidebarSlot).map(entry => entry.options.priority ?? 0)) + 1
  const dispose = slots.register({ name: sidebarSlot, priority }, () => null)
  dispose()
}

export function attachSidebar(slots, decorate) {
  let attached
  const restore = (notify = true) => {
    if (!attached) return
    const { entry, official, decorated } = attached
    attached = undefined
    if (entry.component !== decorated) return
    entry.component = official
    if (notify && slots.entries(sidebarSlot).includes(entry)) invalidate(slots)
  }

  const refresh = () => {
    const entries = slots.entries(sidebarSlot)
    if (attached && entries.length === 1 && entries[0] === attached.entry) return
    restore(false)
    // Leave slots already composed by a second contributor alone.
    const [entry] = entries
    if (entries.length !== 1 || slots.entriesOfSlot(sidebarSlot)[0] !== entry || !isCompatible(entry)) return
    const official = entry.component
    const decorated = decorate(official)
    attached = { entry, official, decorated }
    entry.component = decorated
    try {
      invalidate(slots)
    } catch (error) {
      restore(false)
      throw error
    }
  }

  const unsubscribe = slots.subscribe(sidebarSlot, refresh)
  try {
    refresh()
  } catch (error) {
    unsubscribe()
    restore(false)
    throw error
  }
  return () => {
    unsubscribe()
    restore()
  }
}
