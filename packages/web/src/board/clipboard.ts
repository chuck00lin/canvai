/**
 * Clipboard with an in-app fallback. navigator.clipboard exists only in
 * secure contexts (https / localhost) — over plain http (VPN/LAN IPs, the
 * primary self-hosted path) it is undefined and every call would silently
 * do nothing. localStorage mirrors every copy, so canvai→canvai copy/paste
 * (including across boards) works on any origin; the system clipboard is
 * used on top whenever the browser allows it.
 */

const KEY = 'canvai-clipboard'
/** set while the latest canvai copy reached only the mirror (system write failed) */
const LOCAL_ONLY = 'canvai-clipboard-local-only'
/** MIME type Obsidian Canvas puts on the clipboard for ⌘C — JSON Canvas nodes/edges */
export const OBSIDIAN_MIME = 'obsidian/canvas'

export interface ClipCard {
  id: string
  type: string
  text?: string
  file?: string
  url?: string
  color?: string
  x: number
  y: number
  width: number
  height: number
}

export interface ClipPayload {
  canvai: number
  cards: ClipCard[]
  edges?: { from: string; to: string; fromSide?: string; toSide?: string; label?: string }[]
}

export async function clipWrite(text: string): Promise<void> {
  localStorage.setItem(KEY, text)
  let reached = false
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text)
      reached = true
    }
  } catch {
    // non-secure context or permission denied — the mirror above covers us
  }
  if (reached) localStorage.removeItem(LOCAL_ONLY)
  else localStorage.setItem(LOCAL_ONLY, '1')
}

/** The mirror is authoritative only while the system clipboard never got our
 *  latest copy; otherwise the system clipboard is the truth, even when it holds
 *  no text (an image, Obsidian cards) — never resurrect a stale canvai copy. */
function mirrorIsAuthoritative(): boolean {
  return localStorage.getItem(LOCAL_ONLY) === '1' && !!localStorage.getItem(KEY)
}

/** Text for a paste triggered outside a `paste` event (toolbar, context menu). */
export async function clipRead(): Promise<string> {
  if (mirrorIsAuthoritative()) return localStorage.getItem(KEY) ?? ''
  try {
    if (navigator.clipboard) return await navigator.clipboard.readText()
  } catch {
    // permission denied — fall through to the mirror
  }
  return localStorage.getItem(KEY) ?? ''
}

/** Payload for a native `paste` event (⌘V). Its DataTransfer also carries
 *  custom types that navigator.clipboard cannot read — Obsidian Canvas cards
 *  among them — and works on plain-http origins too. */
export function clipFromPasteEvent(data: DataTransfer | null): string | ClipPayload {
  const obsidian = data?.getData(OBSIDIAN_MIME)
  if (obsidian) {
    const payload = fromObsidianCanvas(obsidian)
    if (payload) return payload
  }
  if (mirrorIsAuthoritative()) return localStorage.getItem(KEY) ?? ''
  return data?.getData('text/plain') ?? ''
}

export function parsePayload(text: string): ClipPayload | null {
  try {
    const parsed = JSON.parse(text) as ClipPayload
    if (parsed && parsed.canvai === 1 && Array.isArray(parsed.cards) && parsed.cards.length > 0) return parsed
  } catch {
    // not ours
  }
  return null
}

interface ObsidianNode {
  id: string
  type: string
  text?: string
  file?: string
  url?: string
  color?: string
  x: number
  y: number
  width: number
  height: number
}

interface ObsidianEdge {
  fromNode: string
  toNode: string
  fromSide?: string
  toSide?: string
  label?: string
}

/** Obsidian Canvas clipboard JSON ({nodes, edges, center}) → a canvai payload.
 *  Text/file/link cards come across with their colors and inner edges; groups
 *  are dropped (canvai paste materializes cards only). */
export function fromObsidianCanvas(text: string): ClipPayload | null {
  let parsed: { nodes?: ObsidianNode[]; edges?: ObsidianEdge[] }
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!parsed || !Array.isArray(parsed.nodes)) return null
  const cards: ClipCard[] = parsed.nodes
    .filter((n) => n && (n.type === 'text' || n.type === 'file' || n.type === 'link'))
    .map((n) => ({
      id: n.id,
      type: n.type,
      text: n.text,
      file: n.file,
      url: n.url,
      color: n.color,
      x: n.x,
      y: n.y,
      width: n.width,
      height: n.height,
    }))
  if (cards.length === 0) return null
  const ids = new Set(cards.map((c) => c.id))
  const edges = (Array.isArray(parsed.edges) ? parsed.edges : [])
    .filter((e) => e && ids.has(e.fromNode) && ids.has(e.toNode))
    .map((e) => ({ from: e.fromNode, to: e.toNode, fromSide: e.fromSide, toSide: e.toSide, label: e.label }))
  return { canvai: 1, cards, edges }
}
