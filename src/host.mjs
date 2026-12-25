import { z } from 'zod'
import { foldWorkStart, projectionKey } from './projection.mjs'

export const inject = ['sessionProjections']

export async function apply(ctx) {
  const timestamp = z.number().nullable()
  await ctx.sessionProjections.register({
    key: projectionKey,
    stateSchema: timestamp,
    init: () => null,
    apply: foldWorkStart,
    wire: { viewSchema: timestamp, view: value => value },
    stateVersion: 1,
  })
}
