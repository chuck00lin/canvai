import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { api, type BoardInfo } from './api'
import { useT } from './i18n'

/**
 * VS Code-style explorer for the board list. Boards ARE .canvas files in the
 * user's repo — the header names the root (and its full path on this
 * machine), the tree shows folders with indent guides, one line per file.
 * Rows support open, set-active, rename, delete, copy path (hover icons +
 * right-click menu), and move (drag onto a folder / swipe on touch).
 */

interface Props {
  boards: BoardInfo[]
  active: string | null
  current: string | null
  coarse: boolean
  rootName: string
  rootPath?: string
  onOpen: (path: string) => void
  onNewBoard: (folder?: string) => void
  onNewFolder: () => void
  onDelete: (path: string) => void
  onRename: (from: string, to: string) => void
}

interface Folder {
  name: string
  path: string
  folders: Folder[]
  boards: BoardInfo[]
}

function buildTree(boards: BoardInfo[]): Folder {
  const root: Folder = { name: '', path: '', folders: [], boards: [] }
  const dirOf = (segments: string[]): Folder => {
    let cursor = root
    let acc = ''
    for (const segment of segments) {
      acc = acc ? `${acc}/${segment}` : segment
      let next = cursor.folders.find((f) => f.path === acc)
      if (!next) {
        next = { name: segment, path: acc, folders: [], boards: [] }
        cursor.folders.push(next)
      }
      cursor = next
    }
    return cursor
  }
  for (const board of boards) {
    const segments = board.path.split('/')
    dirOf(segments.slice(0, -1)).boards.push(board)
  }
  const sortAll = (folder: Folder) => {
    folder.folders.sort((a, b) => a.name.localeCompare(b.name))
    folder.boards.sort((a, b) => a.path.localeCompare(b.path))
    folder.folders.forEach(sortAll)
  }
  sortAll(root)
  return root
}

const COLLAPSE_KEY = 'ps-tree-collapsed'
function readCollapsed(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(COLLAPSE_KEY) ?? '{}') as Record<string, boolean>
  } catch {
    return {}
  }
}

const dirOfPath = (p: string) => {
  const i = p.lastIndexOf('/')
  return i < 0 ? '' : p.slice(0, i)
}
const baseOfPath = (p: string) =>
  p
    .split('/')
    .pop()!
    .replace(/\.canvas$/, '')

// row geometry: each depth level indents by STEP; guides sit under the chevron
const STEP = 16
const PAD = 6
const indent = (depth: number) => PAD + depth * STEP

// header action icons — emoji glyphs (🗀) don't exist in every system font
const Icon = ({ d }: { d: string }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden>
    <path d={d} strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)
const NEW_FILE = 'M9 2.5H4.5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V6M9 2.5 12.5 6M9 2.5V6h3.5M8 8v4M6 10h4'
const NEW_FOLDER = 'M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1zM8 7.5v4M6 9.5h4'
const COLLAPSE = 'M3 3.5h10v9H3zM5.5 8h5'

const Chevron = ({ open }: { open: boolean }) => (
  <svg className={`ps-chevron${open ? ' is-open' : ''}`} width="16" height="16" viewBox="0 0 16 16" aria-hidden>
    <path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)
const FolderIcon = ({ open }: { open: boolean }) => (
  <svg className="ps-foldericon" width="16" height="16" viewBox="0 0 16 16" aria-hidden>
    {open ? (
      <path d="M1.5 4a1 1 0 0 1 1-1h3.3l1.4 1.4H12a1 1 0 0 1 1 1V6H4.2a1 1 0 0 0-.95.68L1.5 12zM3.4 6.9A1 1 0 0 1 4.35 6.2H14a.6.6 0 0 1 .57.79l-1.7 5.3a1 1 0 0 1-.95.71H2.2a.6.6 0 0 1-.57-.79z" />
    ) : (
      <path d="M1.5 4a1 1 0 0 1 1-1h3.3l1.4 1.4h6.3a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" />
    )}
  </svg>
)
// a .canvas file: a card sheet with two linked nodes
const BoardIcon = () => (
  <svg className="ps-fileicon" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
    <rect x="2" y="2.5" width="12" height="11" rx="2" stroke="currentColor" strokeWidth="1.2" />
    <rect x="4.2" y="5" width="3.2" height="2.4" rx="0.6" fill="currentColor" />
    <rect x="8.6" y="8.6" width="3.2" height="2.4" rx="0.6" fill="currentColor" />
    <path d="M7.4 6.2h1.6v2.4" stroke="currentColor" strokeWidth="1" />
  </svg>
)

const countBoards = (folder: Folder): number =>
  folder.boards.length + folder.folders.reduce((n, f) => n + countBoards(f), 0)

function BoardRow({
  board,
  active,
  current,
  depth,
  coarse,
  onOpen,
  onDelete,
  onRename,
  onDragBoard,
}: {
  board: BoardInfo
  active: string | null
  current: string | null
  depth: number
  coarse: boolean
  onOpen: (path: string) => void
  onDelete: (path: string) => void
  onRename: (from: string, to: string) => void
  onDragBoard: (path: string | null) => void
}) {
  const t = useT()
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState('')
  const [swipe, setSwipe] = useState(0) // px the row is slid left (touch)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const swipeStart = useRef<{ x: number; y: number } | null>(null)
  const base = baseOfPath(board.path)
  const isActive = board.path === active

  const beginRename = () => {
    setDraft(base)
    setRenaming(true)
    setSwipe(0)
    setMenu(null)
  }
  const commitRename = () => {
    const name = draft.trim()
    setRenaming(false)
    if (!name || name === base) return
    const dir = dirOfPath(board.path)
    onRename(board.path, `${dir ? dir + '/' : ''}${name}.canvas`)
  }

  // touch swipe-left reveals rename/delete; a mostly-vertical drag is a scroll
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!coarse || renaming) return
    swipeStart.current = { x: event.clientX, y: event.clientY }
  }
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const s = swipeStart.current
    if (!s) return
    const dx = event.clientX - s.x
    const dy = event.clientY - s.y
    if (Math.abs(dy) > Math.abs(dx)) {
      swipeStart.current = null // vertical → let it scroll
      return
    }
    setSwipe(Math.max(0, Math.min(132, -dx)))
  }
  const onPointerUp = () => {
    swipeStart.current = null
    setSwipe((s) => (s > 66 ? 132 : 0)) // snap open or closed
  }

  const menuAction = (fn: () => void) => () => {
    setMenu(null)
    fn()
  }

  return (
    <div className="ps-boardrow">
      {coarse && swipe > 0 && (
        <div className="ps-swipe-actions">
          <button className="ps-swipe-rename" onClick={beginRename}>
            {t('board.rename')}
          </button>
          <button className="ps-swipe-delete" onClick={() => onDelete(board.path)}>
            {t('toolbar.delete')}
          </button>
        </div>
      )}
      <div
        className={`ps-boarditem${board.path === current ? ' is-current' : ''}`}
        style={{ paddingLeft: indent(depth) + 20, transform: swipe ? `translateX(-${swipe}px)` : undefined }}
        title={`${board.path} · ${board.nodes} nodes · ${board.edges} edges`}
        draggable={!coarse && !renaming}
        onDragStart={(event) => {
          event.dataTransfer.setData('text/canvai-board', board.path)
          event.dataTransfer.effectAllowed = 'move'
          onDragBoard(board.path)
        }}
        onDragEnd={() => onDragBoard(null)}
        onClick={() => !renaming && swipe === 0 && onOpen(board.path)}
        onContextMenu={(event) => {
          if (renaming) return
          event.preventDefault()
          setMenu({ x: event.clientX, y: event.clientY })
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      >
        <BoardIcon />
        {renaming ? (
          <input
            className="ps-rename-input"
            autoFocus
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onClick={(event) => event.stopPropagation()}
            onBlur={commitRename}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitRename()
              if (event.key === 'Escape') setRenaming(false)
            }}
          />
        ) : (
          <span className="ps-boardname">
            {base}
            <span className="ps-ext">.canvas</span>
          </span>
        )}
        {!coarse && !renaming && (
          <span className="ps-row-actions">
            <button
              title={t('board.rename')}
              onClick={(event) => {
                event.stopPropagation()
                beginRename()
              }}
            >
              ✎
            </button>
            <button
              className="ps-row-delete"
              title={t('toolbar.delete')}
              onClick={(event) => {
                event.stopPropagation()
                onDelete(board.path)
              }}
            >
              🗑
            </button>
          </span>
        )}
        <button
          className={`ps-activedot${isActive ? ' is-active' : ''}${coarse ? ' is-coarse' : ''}`}
          title={isActive ? t('board.activeTitle') : t('board.setActive')}
          aria-label={isActive ? t('board.activeTitle') : t('board.setActive')}
          aria-pressed={isActive}
          onClick={(event) => {
            event.stopPropagation()
            if (!isActive) void api.setActive(board.path)
          }}
        />
      </div>
      {menu && (
        <>
          <div
            className="ps-ctxmenu-backdrop"
            onClick={() => setMenu(null)}
            onContextMenu={(event) => {
              event.preventDefault()
              setMenu(null)
            }}
          />
          <div
            className="ps-ctxmenu"
            style={{ left: Math.min(menu.x, window.innerWidth - 180), top: Math.min(menu.y, window.innerHeight - 200) }}
            role="menu"
          >
            <button onClick={menuAction(() => onOpen(board.path))}>{t('board.open')}</button>
            {!isActive && (
              <button onClick={menuAction(() => void api.setActive(board.path))}>{t('board.setActive')}</button>
            )}
            <button onClick={menuAction(beginRename)}>{t('board.rename')}</button>
            <button onClick={menuAction(() => void navigator.clipboard?.writeText(board.path).catch(() => {}))}>
              {t('board.copyPath')}
            </button>
            <button className="ps-toolbar-danger" onClick={menuAction(() => onDelete(board.path))}>
              {t('toolbar.delete')}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

export function BoardTree({
  boards,
  active,
  current,
  coarse,
  rootName,
  rootPath,
  onOpen,
  onNewBoard,
  onNewFolder,
  onDelete,
  onRename,
}: Props) {
  const t = useT()
  const tree = useMemo(() => buildTree(boards), [boards])
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(readCollapsed)
  const [dragging, setDragging] = useState<string | null>(null)
  const [dropFolder, setDropFolder] = useState<string | null>(null)

  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSE_KEY, JSON.stringify(collapsed))
    } catch {
      // private mode — collapse state just won't persist
    }
  }, [collapsed])

  const toggle = useCallback((path: string) => {
    setCollapsed((prev) => ({ ...prev, [path]: !prev[path] }))
  }, [])

  const collapseAll = () => {
    const all: Record<string, boolean> = {}
    const walk = (folder: Folder) => {
      for (const f of folder.folders) {
        all[f.path] = true
        walk(f)
      }
    }
    walk(tree)
    setCollapsed(all)
  }

  // the open board's folders unfold, so the highlighted row is never hidden
  useEffect(() => {
    if (!current) return
    setCollapsed((prev) => {
      let next = prev
      let dir = dirOfPath(current)
      while (dir) {
        if (next[dir]) next = { ...next, [dir]: false }
        dir = dirOfPath(dir)
      }
      return next
    })
  }, [current])

  // drop a board onto a folder = move it there (rename to folder/base.canvas)
  const dropOnFolder = (folderPath: string) => {
    const from = dragging
    setDragging(null)
    setDropFolder(null)
    if (!from) return
    if (dirOfPath(from) === folderPath) return // already here
    const base = from.split('/').pop()!
    onRename(from, `${folderPath ? folderPath + '/' : ''}${base}`)
  }

  const renderBoard = (board: BoardInfo, depth: number) => (
    <BoardRow
      key={board.path}
      board={board}
      active={active}
      current={current}
      depth={depth}
      coarse={coarse}
      onOpen={onOpen}
      onDelete={onDelete}
      onRename={onRename}
      onDragBoard={setDragging}
    />
  )

  const renderFolder = (folder: Folder, depth: number) => {
    const isCollapsed = !!collapsed[folder.path]
    // the open board lives somewhere below: its guide line lights up (VS Code's active indent guide)
    const onTrail = !!current && current.startsWith(folder.path + '/')
    return (
      <div key={folder.path}>
        <div
          className={`ps-folder${dropFolder === folder.path ? ' is-droptarget' : ''}${onTrail ? ' is-trail' : ''}`}
          style={{ paddingLeft: indent(depth) }}
          onClick={() => toggle(folder.path)}
          title={`${folder.path}/`}
          onDragOver={(event) => {
            if (!dragging) return
            event.preventDefault()
            event.stopPropagation()
            setDropFolder(folder.path)
          }}
          onDragLeave={() => setDropFolder((f) => (f === folder.path ? null : f))}
          onDrop={(event) => {
            event.preventDefault()
            event.stopPropagation()
            dropOnFolder(folder.path)
          }}
        >
          <Chevron open={!isCollapsed} />
          <FolderIcon open={!isCollapsed} />
          <span className="ps-folder-name">{folder.name}</span>
          <span className="ps-folder-count">{countBoards(folder)}</span>
          <button
            className="ps-folder-add"
            title={t('board.newIn')}
            onClick={(event) => {
              event.stopPropagation()
              onNewBoard(folder.path)
            }}
          >
            ＋
          </button>
        </div>
        {!isCollapsed && (
          // the indent guide: a hairline under this folder's chevron
          <div
            className={`ps-tree-children${onTrail ? ' is-trail' : ''}`}
            style={{ ['--guide' as string]: `${indent(depth) + 8}px` }}
          >
            {folder.folders.map((f) => renderFolder(f, depth + 1))}
            {folder.boards.map((b) => renderBoard(b, depth + 1))}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="ps-explorer">
      <div
        className={`ps-explorer-head${dropFolder === '' ? ' is-droptarget' : ''}`}
        onDragOver={(event) => {
          if (!dragging) return
          event.preventDefault()
          setDropFolder('')
        }}
        onDragLeave={() => setDropFolder((f) => (f === '' ? null : f))}
        onDrop={(event) => {
          event.preventDefault()
          dropOnFolder('')
        }}
      >
        <div className="ps-explorer-title" title={t('sidebar.repoTitle')}>
          {rootName || 'canvai'}
        </div>
        <div className="ps-explorer-actions">
          <button title={t('board.new')} aria-label={t('board.new')} onClick={() => onNewBoard()}>
            <Icon d={NEW_FILE} />
          </button>
          <button title={t('explorer.newFolder')} aria-label={t('explorer.newFolder')} onClick={onNewFolder}>
            <Icon d={NEW_FOLDER} />
          </button>
          <button title={t('explorer.collapseAll')} aria-label={t('explorer.collapseAll')} onClick={collapseAll}>
            <Icon d={COLLAPSE} />
          </button>
        </div>
      </div>
      {rootPath && (
        <div
          className="ps-explorer-path"
          title={`${rootPath} — ${t('board.copyPath')}`}
          onClick={() => void navigator.clipboard?.writeText(rootPath).catch(() => {})}
        >
          {/* ltr island inside the rtl box: ellipsis lands on the left, slashes stay put */}
          <bdi dir="ltr">{rootPath}</bdi>
        </div>
      )}
      <div
        className={`ps-tree${dropFolder === '' ? ' is-droptarget' : ''}`}
        onDragOver={(event) => {
          if (dragging) {
            event.preventDefault()
            setDropFolder('')
          }
        }}
        onDrop={(event) => {
          // dropped on tree background = move to repo root (not on a file row)
          if (dragging && event.target === event.currentTarget) {
            event.preventDefault()
            dropOnFolder('')
          }
        }}
      >
        {tree.folders.map((f) => renderFolder(f, 0))}
        {tree.boards.map((b) => renderBoard(b, 0))}
      </div>
    </div>
  )
}
