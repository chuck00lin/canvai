import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clipFromPasteEvent, clipRead, clipWrite, fromObsidianCanvas, OBSIDIAN_MIME } from '../src/board/clipboard'

// verbatim shape of what Obsidian Canvas puts on the clipboard for ⌘C
const OBSIDIAN = JSON.stringify({
  nodes: [
    { id: 'a', type: 'text', text: '履歷', x: 2630, y: 1440, width: 140, height: 60 },
    { id: 'b', type: 'text', text: '', x: 2810, y: 1440, width: 250, height: 60, color: '4' },
    { id: 'f', type: 'file', file: 'notes/plan.md', x: 2630, y: 1600, width: 400, height: 300 },
    { id: 'l', type: 'link', url: 'https://example.com', x: 3100, y: 1600, width: 400, height: 300 },
    { id: 'g', type: 'group', label: 'Stage', x: 2500, y: 1300, width: 1200, height: 800 },
  ],
  edges: [
    { id: 'e1', fromNode: 'a', toNode: 'b', fromSide: 'right', toSide: 'left', label: 'then' },
    { id: 'e2', fromNode: 'a', toNode: 'g' },
  ],
  center: { x: 2950, y: 1540 },
})

function store(): Storage {
  const m = new Map<string, string>()
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null,
    get length() {
      return m.size
    },
  }
}

function transfer(types: Record<string, string>): DataTransfer {
  return { getData: (t: string) => types[t] ?? '' } as DataTransfer
}

beforeEach(() => {
  vi.stubGlobal('localStorage', store())
  vi.stubGlobal('navigator', {})
})

describe('fromObsidianCanvas', () => {
  it('keeps text/file/link cards with colors and inner edges, drops groups', () => {
    const p = fromObsidianCanvas(OBSIDIAN)!
    expect(p.canvai).toBe(1)
    expect(p.cards.map((c) => c.id)).toEqual(['a', 'b', 'f', 'l'])
    expect(p.cards[1]).toMatchObject({ type: 'text', text: '', color: '4', x: 2810, width: 250 })
    expect(p.cards[2]).toMatchObject({ type: 'file', file: 'notes/plan.md' })
    expect(p.cards[3]).toMatchObject({ type: 'link', url: 'https://example.com' })
    expect(p.edges).toEqual([{ from: 'a', to: 'b', fromSide: 'right', toSide: 'left', label: 'then' }])
  })

  it('rejects junk and group-only selections', () => {
    expect(fromObsidianCanvas('not json')).toBeNull()
    expect(fromObsidianCanvas('{"foo":1}')).toBeNull()
    expect(fromObsidianCanvas(JSON.stringify({ nodes: [{ id: 'g', type: 'group', x: 0, y: 0, width: 1, height: 1 }] }))).toBeNull()
  })
})

describe('clipFromPasteEvent', () => {
  it('prefers Obsidian cards over plain text', () => {
    const out = clipFromPasteEvent(transfer({ [OBSIDIAN_MIME]: OBSIDIAN, 'text/plain': 'x' }))
    expect(typeof out).toBe('object')
  })

  it('does not resurrect a stale canvai copy when the clipboard holds no text', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: async () => {} } })
    await clipWrite('{"canvai":1,"cards":[]}')
    expect(clipFromPasteEvent(transfer({}))).toBe('')
    expect(clipFromPasteEvent(transfer({ 'text/plain': 'hello' }))).toBe('hello')
  })

  it('uses the mirror while canvai copies never reach the system clipboard (plain http)', async () => {
    await clipWrite('mine')
    expect(clipFromPasteEvent(transfer({ 'text/plain': 'old system text' }))).toBe('mine')
  })
})

describe('clipRead', () => {
  it('returns empty system text instead of the stale mirror', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: async () => {}, readText: async () => '' } })
    await clipWrite('stale')
    expect(await clipRead()).toBe('')
  })

  it('falls back to the mirror on plain http', async () => {
    await clipWrite('mine')
    expect(await clipRead()).toBe('mine')
  })
})
