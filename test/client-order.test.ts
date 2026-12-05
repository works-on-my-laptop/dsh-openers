import { describe, expect, it } from 'vitest'
import { movedIds } from '../src/client/order'

describe('opener row movement (R01.8)', () => {
  it('swaps one id with its neighbour', () => {
    expect(movedIds(['fork', 'vscode', 'terminal'], 0, 1)).toEqual(['vscode', 'fork', 'terminal'])
    expect(movedIds(['fork', 'vscode', 'terminal'], 2, -1)).toEqual(['fork', 'terminal', 'vscode'])
    expect(movedIds(['fork', 'vscode', 'terminal'], 1, 1)).toEqual(['fork', 'terminal', 'vscode'])
  })

  it('returns undefined instead of moving the first row up or the last row down', () => {
    expect(movedIds(['fork', 'vscode'], 0, -1)).toBeUndefined()
    expect(movedIds(['fork', 'vscode'], 1, 1)).toBeUndefined()
  })

  it('never changes the id set or length', () => {
    const ids = ['fork', 'vscode', 'terminal']
    const moved = movedIds(ids, 0, 1)
    expect(moved).toHaveLength(ids.length)
    expect(new Set(moved)).toEqual(new Set(ids))
    expect(ids).toEqual(['fork', 'vscode', 'terminal'])
  })

  it('returns undefined for an out-of-range row', () => {
    expect(movedIds(['fork'], 1, -1)).toBeUndefined()
    expect(movedIds([], 0, 1)).toBeUndefined()
  })
})
