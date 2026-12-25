/** Session summary fields used by the Workspace browser's Recent work order. */
export interface WorkRow {
  readonly blank: boolean
  readonly origin?: string | undefined
  readonly projectionValues?: { readonly dshRecentWorkSortLastStartAt?: number | null | undefined } | undefined
}

function workTime(row: WorkRow | undefined): number {
  if (row === undefined || row.blank) return 0
  // Older, unopened histories may not have a checkpoint yet. A human prompt
  // alone is not work, so keep those rows in their baseline relative order.
  return row.projectionValues?.dshRecentWorkSortLastStartAt ?? 0
}

/**
 * Order known Sessions by first-step time, keeping the supplied order for ties.
 * @param ids - Session ids in baseline order.
 * @param rows - available Session summaries.
 * @returns Session ids in descending work order.
 */
export function orderSessionsByWork<Id extends string>(
  ids: readonly Id[],
  rows: Readonly<Partial<Record<Id, WorkRow>>>,
): Id[] {
  return ids.filter(id => rows[id] !== undefined).sort((a, b) => workTime(rows[b]) - workTime(rows[a]))
}

/**
 * Rank each Workspace and its ancestors by the newest eligible Session.
 * @param workspaces - Workspace memberships.
 * @param parents - parent ids in the active grouping mode.
 * @param rows - available Session summaries.
 * @param archived - Session ids excluded from Workspace ranks.
 * @returns nonzero ranks by Workspace id.
 */
export function workspaceWorkRanks<Id extends string, SessionId extends string>(
  workspaces: readonly { readonly workspaceId: Id; readonly sessionIds: readonly SessionId[] }[],
  parents: ReadonlyMap<string, Id | undefined>,
  rows: Readonly<Partial<Record<SessionId, WorkRow>>>,
  archived: ReadonlySet<SessionId>,
): ReadonlyMap<string, number> {
  const ranks = new Map<string, number>()
  for (const workspace of workspaces) {
    let rank = 0
    for (const id of workspace.sessionIds) {
      const row = rows[id]
      if (row === undefined || row.origin === 'subagent' || row.origin === 'side' || archived.has(id)) continue
      rank = Math.max(rank, workTime(row))
    }
    for (let key: Id | undefined = workspace.workspaceId; key !== undefined; key = parents.get(key)) {
      if (rank <= (ranks.get(key) ?? 0)) break
      ranks.set(key, rank)
    }
  }
  return ranks
}

/**
 * Sort a sibling list by work rank, preserving baseline order for ties.
 * @param siblings - groups owned by the same parent.
 * @param ranks - ranks of real Workspaces; Ungrouped is not ranked.
 * @returns the reordered sibling list.
 */
export function orderWorkspaceSiblings<T extends { readonly key: string }>(
  siblings: readonly T[], ranks: ReadonlyMap<string, number>,
): T[] {
  return [...siblings].sort((a, b) => (ranks.get(b.key) ?? 0) - (ranks.get(a.key) ?? 0))
}
