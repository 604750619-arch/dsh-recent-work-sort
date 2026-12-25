const packageName = 'dsh-recent-work-sort'

export function watchHostReady(ctx, activate) {
  let generation = 0
  let deactivate
  let disposed = false

  function stop() {
    const cleanup = deactivate
    deactivate = undefined
    cleanup?.()
  }

  async function refresh() {
    const requested = ++generation
    let ready = false
    try {
      const result = await ctx.remote.pluginInventory.list()
      if (result.ok) {
        const ownRows = result.value.entries.filter(row => row.moduleName === packageName)
        ready = ownRows.length === 1 && ownRows[0].enabled && ownRows[0].fiberPhase === 'active'
      }
    } catch {
      // A missing or inaccessible inventory cannot attest to Host readiness.
    }
    if (disposed || requested !== generation) return
    if (!ready) stop()
    else if (!deactivate) {
      try {
        deactivate = activate()
      } catch (error) {
        console.warn('Recent work sort: the built-in sidebar was retained', error)
      }
    }
  }

  const unsubscribeInventory = ctx.remote.$on('plugin-manager/changed', refresh)
  const unsubscribeConnection = ctx.on('connection/reset', refresh)
  void refresh()
  return () => {
    disposed = true
    unsubscribeConnection()
    unsubscribeInventory()
    stop()
  }
}
