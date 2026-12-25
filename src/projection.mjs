export const projectionKey = 'dshRecentWorkSortLastStartAt'

export function foldWorkStart(current, event) {
  if (event.type !== 'step/start' || event.data.step !== 1) return current
  return Number.isFinite(event.time) ? Math.max(current ?? 0, event.time) : current
}
