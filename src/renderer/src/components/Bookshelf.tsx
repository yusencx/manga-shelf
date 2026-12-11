import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  ComicSummary,
  LibraryShelf,
  ProgressMap,
  ReadingProgress,
  ScanResult,
  Settings
} from '@shared/types'
import { api } from '../api'
import { useDisplayImage } from '../hooks/useDisplayImage'
import { COVER_IMAGE_WIDTH } from '../utils/display-image'
import { formatBytes, formatCount, formatDate } from '../utils/format'
import { ComicCard } from './ComicCard'
import { Icon, type IconName } from './Icon'

interface BookshelfProps {
  settings: Settings | null
  scan: ScanResult | null
  scanning: boolean
  progress: ProgressMap
  openingPath: string | null
  importingSingles: boolean
  onOpenComic: (comic: ComicSummary, queue: ComicSummary[]) => void
  onAddShelf: () => void
  onAddShelves: (folders: string[]) => void
  onAddShelfRoots: (folders: string[]) => void
  onAddSingleComic: () => void
  onImportSingleComics: (folders: string[]) => void
  onRemoveSingleComic: (comic: ComicSummary) => void
  onRenameShelf: (shelf: LibraryShelf, name: string) => void
  onRemoveShelf: (shelf: LibraryShelf) => void
  onRescan: () => void
  onOpenSettings: () => void
}

type SortMode = 'title' | 'updated' | 'progress'
type Selection = 'all' | 'singles' | string
type ShelfDialogKind = 'rename' | 'properties' | 'remove'

interface ContinueItem {
  comic: ComicSummary
  progress: ReadingProgress
}

interface ShelfContextMenu {
  shelfId: string
  x: number
  y: number
}

interface ShelfDialogState {
  kind: ShelfDialogKind
  shelf: LibraryShelf
}

export function Bookshelf({
  settings,
  scan,
  scanning,
  progress,
  openingPath,
  importingSingles,
  onOpenComic,
  onAddShelf,
  onAddShelves,
  onAddShelfRoots,
  onAddSingleComic,
  onImportSingleComics,
  onRemoveSingleComic,
  onRenameShelf,
  onRemoveShelf,
  onRescan,
  onOpenSettings
}: BookshelfProps) {
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<SortMode>('title')
  const [selection, setSelection] = useState<Selection>('all')
  const [contextMenu, setContextMenu] = useState<ShelfContextMenu | null>(null)
  const [dialog, setDialog] = useState<ShelfDialogState | null>(null)
  const [dragActive, setDragActive] = useState(false)
  const [shelfDragActive, setShelfDragActive] = useState(false)
  const [page, setPage] = useState(1)
  const shelfScrollRef = useRef<HTMLDivElement>(null)

  const shelves = settings?.shelves ?? []
  const singles = settings?.singleComics ?? []
  const hasLibrary = shelves.length > 0 || singles.length > 0

  const contextShelf = contextMenu
    ? shelves.find((shelf) => shelf.id === contextMenu.shelfId)
    : undefined
  const dialogShelf = dialog
    ? (shelves.find((shelf) => shelf.id === dialog.shelf.id) ?? dialog.shelf)
    : null

  useEffect(() => {
    if (!contextMenu) return

    const closeMenu = (): void => setContextMenu(null)
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setContextMenu(null)
    }

    document.addEventListener('mousedown', closeMenu)
    document.addEventListener('contextmenu', closeMenu)
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', closeMenu)
    window.addEventListener('blur', closeMenu)

    return () => {
      document.removeEventListener('mousedown', closeMenu)
      document.removeEventListener('contextmenu', closeMenu)
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', closeMenu)
      window.removeEventListener('blur', closeMenu)
    }
  }, [contextMenu])

  const openShelfMenu = (
    event: React.MouseEvent<HTMLButtonElement>,
    shelf: LibraryShelf
  ): void => {
    event.preventDefault()
    event.stopPropagation()
    const width = 168
    const height = 124
    setContextMenu({
      shelfId: shelf.id,
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8))
    })
  }

  const shelfScans = useMemo(
    () => new Map((scan?.shelves ?? []).map((entry) => [entry.shelf.id, entry])),
    [scan]
  )

  useEffect(() => {
    if (selection === 'all' || selection === 'singles') return
    if (!shelves.some((shelf) => shelf.id === selection)) {
      setSelection('all')
    }
  }, [selection, shelves])

  useEffect(() => {
    if (selection !== 'singles') setDragActive(false)
  }, [selection])

  useEffect(() => {
    const prevent = (event: DragEvent): void => {
      event.preventDefault()
    }
    window.addEventListener('dragover', prevent)
    window.addEventListener('drop', prevent)
    return () => {
      window.removeEventListener('dragover', prevent)
      window.removeEventListener('drop', prevent)
    }
  }, [])

  const handleDragOver = (event: React.DragEvent<HTMLElement>): void => {
    if (selection !== 'singles') return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setDragActive(true)
  }

  const handleDragLeave = (event: React.DragEvent<HTMLElement>): void => {
    if (selection !== 'singles') return
    const next = event.relatedTarget as Node | null
    if (next && event.currentTarget.contains(next)) return
    setDragActive(false)
  }

  const handleDrop = (event: React.DragEvent<HTMLElement>): void => {
    if (selection !== 'singles') return
    event.preventDefault()
    setDragActive(false)

    const paths: string[] = []
    for (const file of Array.from(event.dataTransfer.files)) {
      try {
        const path = api.getPathForFile(file)
        if (path) paths.push(path)
      } catch {
        // 忽略不是磁盘文件的拖入项
      }
    }
    if (paths.length > 0) onImportSingleComics(paths)
  }

  const handleShelfDragOver = (event: React.DragEvent<HTMLElement>): void => {
    if (!Array.from(event.dataTransfer.types).includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setShelfDragActive(true)
  }

  const handleShelfDragLeave = (event: React.DragEvent<HTMLElement>): void => {
    const next = event.relatedTarget as Node | null
    if (next && event.currentTarget.contains(next)) return
    setShelfDragActive(false)
  }

  const handleShelfDrop = (event: React.DragEvent<HTMLElement>): void => {
    event.preventDefault()
    event.stopPropagation()
    setShelfDragActive(false)

    const paths: string[] = []
    for (const file of Array.from(event.dataTransfer.files)) {
      try {
        const path = api.getPathForFile(file)
        if (path) paths.push(path)
      } catch {
        // 忽略不是磁盘文件夹的拖入项
      }
    }
    if (paths.length > 0) onAddShelfRoots(paths)
  }

  const allComics = useMemo(() => {
    if (!scan) return []
    const unique = new Map<string, ComicSummary>()
    for (const shelf of scan.shelves) {
      for (const comic of shelf.comics) unique.set(comic.folderPath, comic)
    }
    for (const comic of scan.singles) unique.set(comic.folderPath, comic)
    return Array.from(unique.values())
  }, [scan])

  const selectedShelf = shelves.find((shelf) => shelf.id === selection)
  const selectedShelfScan =
    selection !== 'all' && selection !== 'singles' ? shelfScans.get(selection) : undefined

  const currentComics = useMemo(() => {
    if (selection === 'all') return allComics
    if (selection === 'singles') return scan?.singles ?? []
    return selectedShelfScan?.comics ?? []
  }, [allComics, scan?.singles, selectedShelfScan, selection])

  const continueItem = useMemo((): ContinueItem | null => {
    let latest: ContinueItem | null = null
    for (const comic of currentComics) {
      const entry = progress[comic.folderPath]
      if (!entry) continue
      if (!latest || entry.updatedAt > latest.progress.updatedAt) {
        latest = { comic, progress: entry }
      }
    }
    return latest
  }, [currentComics, progress])

  const totalPages = useMemo(
    () => currentComics.reduce((total, comic) => total + comic.pageCount, 0),
    [currentComics]
  )

  const filteredComics = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('zh-CN')
    const list = currentComics.filter((comic) => {
      if (!needle) return true
      return (
        comic.title.toLocaleLowerCase('zh-CN').includes(needle) ||
        comic.folderPath.toLocaleLowerCase('zh-CN').includes(needle)
      )
    })

    switch (sort) {
      case 'updated':
        return [...list].sort((a, b) => b.updatedAt - a.updatedAt)
      case 'progress':
        return [...list].sort((a, b) => {
          const aTime = progress[a.folderPath]?.updatedAt ?? 0
          const bTime = progress[b.folderPath]?.updatedAt ?? 0
          if (aTime !== bTime) return bTime - aTime
          return a.title.localeCompare(b.title, 'zh-Hans-CN', { numeric: true })
        })
      default:
        return [...list].sort((a, b) =>
          a.title.localeCompare(b.title, 'zh-Hans-CN', { numeric: true })
        )
    }
  }, [currentComics, progress, query, sort])

  const pageSize = Math.max(1, settings?.comicsPerPage ?? 24)
  const listPageCount = Math.max(1, Math.ceil(filteredComics.length / pageSize))
  const currentPage = Math.min(page, listPageCount)
  const pagedComics = useMemo(
    () =>
      filteredComics.slice(
        (currentPage - 1) * pageSize,
        currentPage * pageSize
      ),
    [currentPage, filteredComics, pageSize]
  )

  useEffect(() => {
    setPage(1)
  }, [selection, query, sort, pageSize])

  const changePage = (next: number): void => {
    const value = Math.min(Math.max(1, next), listPageCount)
    setPage(value)
    requestAnimationFrame(() => {
      shelfScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
    })
  }

  const openFromList = (comic: ComicSummary): void => {
    onOpenComic(comic, filteredComics)
  }

  const queueForContinue = (comic: ComicSummary): ComicSummary[] => {
    if (filteredComics.some((item) => item.folderPath === comic.folderPath)) {
      return filteredComics
    }
    return currentComics
  }

  const select = (next: Selection): void => {
    setSelection(next)
    setQuery('')
  }

  const sectionTitle =
    selection === 'all'
      ? '全部漫画'
      : selection === 'singles'
        ? '单本漫画'
        : (selectedShelf?.name ?? '书架')

  const renderContent = () => {
    if (!scan) {
      return scanning ? (
        <SkeletonGrid />
      ) : (
        <EmptyState
          icon="warning"
          title="无法读取漫画库"
          description="请检查书架根目录是否存在，或重新扫描。"
        >
          <button className="primary-button" onClick={onRescan} type="button">
            重新扫描
          </button>
          <button className="ghost-button" onClick={onOpenSettings} type="button">
            设置
          </button>
        </EmptyState>
      )
    }

    if (selection === 'singles') {
      return (
        <>
          {listPageCount > 1 && (
            <PaginationBar
              page={currentPage}
              totalPages={listPageCount}
              onChange={changePage}
            />
          )}
          <div className="comic-grid">
            {currentPage === 1 && (
              <AddComicCard onClick={onAddSingleComic} busy={importingSingles} />
            )}
            {pagedComics.map((comic) => (
              <ComicCard
                key={comic.folderPath}
                comic={comic}
                progress={progress[comic.folderPath]}
                opening={openingPath === comic.folderPath}
                onOpen={openFromList}
                onRemove={() => onRemoveSingleComic(comic)}
              />
            ))}
          </div>
          {listPageCount > 1 && (
            <PaginationBar
              page={currentPage}
              totalPages={listPageCount}
              onChange={changePage}
            />
          )}
          {filteredComics.length === 0 && query && (
            <p className="grid-empty-note">没有找到包含“{query}”的漫画。</p>
          )}
        </>
      )
    }

    if (selectedShelfScan?.unavailable) {
      return (
        <EmptyState
          icon="warning"
          title="书架不可用"
          description="根文件夹不存在或无法访问。请检查路径，或重新选择文件夹。"
        >
          <button className="primary-button" onClick={onRescan} type="button">
            重新扫描
          </button>
          <button className="ghost-button" onClick={onOpenSettings} type="button">
            设置
          </button>
        </EmptyState>
      )
    }

    if (currentComics.length === 0) {
      return (
        <EmptyState
          icon="folder"
          title={selection === 'all' ? '没有找到漫画' : '这个书架里没有漫画'}
          description="书架根目录下需要有包含图片的文件夹，支持多层嵌套。"
        >
          <button className="primary-button" onClick={onRescan} type="button">
            重新扫描
          </button>
          <button className="ghost-button" onClick={onOpenSettings} type="button">
            设置
          </button>
        </EmptyState>
      )
    }

    if (filteredComics.length === 0) {
      return (
        <EmptyState
          icon="search"
          title="没有匹配结果"
          description={`没有找到包含“${query}”的漫画。`}
        >
          <button className="ghost-button" onClick={() => setQuery('')} type="button">
            清除搜索
          </button>
        </EmptyState>
      )
    }

    return (
      <>
        {listPageCount > 1 && (
          <PaginationBar
            page={currentPage}
            totalPages={listPageCount}
            onChange={changePage}
          />
        )}
        <div className="comic-grid">
          {pagedComics.map((comic) => (
            <ComicCard
              key={comic.folderPath}
              comic={comic}
              progress={progress[comic.folderPath]}
              opening={openingPath === comic.folderPath}
              onOpen={openFromList}
            />
          ))}
        </div>
        {listPageCount > 1 && (
          <PaginationBar
            page={currentPage}
            totalPages={listPageCount}
            onChange={changePage}
          />
        )}
      </>
    )
  }

  return (
    <div className="shelf">
      <header className="shelf-header">
        <div className="brand">
          <Icon name="book" size={15} />
          <span>漫画书架</span>
        </div>

        <div className="header-actions">
          <label className="search-box">
            <Icon name="search" size={14} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索"
              spellCheck={false}
              disabled={!hasLibrary}
            />
            {query && (
              <button
                className="search-clear"
                onClick={() => setQuery('')}
                type="button"
                aria-label="清除搜索"
              >
                <Icon name="close" size={12} />
              </button>
            )}
          </label>

          <button
            className="icon-button"
            title="重新扫描"
            onClick={onRescan}
            disabled={!hasLibrary || scanning}
            type="button"
          >
            <Icon name="refresh" size={15} className={scanning ? 'spin' : ''} />
          </button>

          <button
            className="icon-button"
            title="设置"
            onClick={onOpenSettings}
            type="button"
          >
            <Icon name="settings" size={15} />
          </button>
        </div>
      </header>

      {!hasLibrary ? (
        <main
          className={`shelf-scroll ${shelfDragActive ? 'is-drop-target' : ''}`}
          onDragOver={handleShelfDragOver}
          onDragLeave={handleShelfDragLeave}
          onDrop={handleShelfDrop}
        >
          {shelfDragActive && (
            <div className="drop-overlay">
              <div className="drop-overlay-inner">
                <Icon name="folder" size={28} />
                <strong>松开添加书架</strong>
                <span>会把该文件夹添加为书架，并递归扫描子文件夹</span>
              </div>
            </div>
          )}
          <div className="shelf-content">
            <WelcomePanel onAddShelf={onAddShelf} />
          </div>
        </main>
      ) : (
        <div className="library-layout">
          <aside
            className={`shelf-sidebar ${shelfDragActive ? 'is-drop-target' : ''}`}
            onDragOver={handleShelfDragOver}
            onDragLeave={handleShelfDragLeave}
            onDrop={handleShelfDrop}
          >
            {shelfDragActive && (
              <div className="shelf-drop-hint">
                <Icon name="folder" size={16} />
                <span>松开添加为书架</span>
              </div>
            )}
            <nav className="shelf-nav">
              <button
                className={`shelf-nav-item ${selection === 'all' ? 'active' : ''}`}
                onClick={() => select('all')}
                type="button"
              >
                <Icon name="grid" size={14} />
                <span>全部</span>
                <em>{scan ? allComics.length : '—'}</em>
              </button>

              <div className="shelf-nav-label-row">
                <span className="shelf-nav-label">书架</span>
                <button
                  className="shelf-add-button"
                  onClick={onAddShelf}
                  title="添加书架文件夹（可多选）"
                  aria-label="添加书架文件夹"
                  type="button"
                >
                  <Icon name="plus" size={12} />
                </button>
              </div>

              {shelves.map((shelf) => {
                const result = shelfScans.get(shelf.id)
                return (
                  <button
                    key={shelf.id}
                    className={`shelf-nav-item ${selection === shelf.id ? 'active' : ''} ${result?.unavailable ? 'is-unavailable' : ''}`}
                    onClick={() => select(shelf.id)}
                    onContextMenu={(event) => openShelfMenu(event, shelf)}
                    title={shelf.rootPath}
                    type="button"
                  >
                    <Icon name="book" size={14} />
                    <span>{shelf.name}</span>
                    {result?.unavailable && <span className="nav-dot" />}
                    <em>{result ? result.comics.length : '—'}</em>
                  </button>
                )
              })}

              {shelves.length === 0 && <div className="shelf-nav-empty">未添加书架</div>}

              <div className="shelf-nav-label-row">
                <span className="shelf-nav-label">单独添加</span>
                <button
                  className="shelf-add-button"
                  onClick={onAddSingleComic}
                  title="添加单本漫画文件夹"
                  aria-label="添加单本漫画文件夹"
                  type="button"
                >
                  <Icon name="plus" size={12} />
                </button>
              </div>

              <button
                className={`shelf-nav-item ${selection === 'singles' ? 'active' : ''}`}
                onClick={() => select('singles')}
                type="button"
              >
                <Icon name="image" size={14} />
                <span>单本漫画</span>
                <em>{scan ? scan.singles.length : '—'}</em>
              </button>
            </nav>

            <button className="shelf-manage" onClick={onOpenSettings} type="button">
              <Icon name="settings" size={13} />
              阅读设置
            </button>
          </aside>

          <main
            className="shelf-main"
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            {selection === 'singles' && dragActive && (
              <div className="drop-overlay">
                <div className="drop-overlay-inner">
                  <Icon name="folder" size={28} />
                  <strong>松开以导入漫画</strong>
                  <span>会递归扫描文件夹及其子文件夹，每个含图片的文件夹作为一本漫画</span>
                </div>
              </div>
            )}
            <div className="shelf-scroll" ref={shelfScrollRef}>
              <div className="shelf-content">
                {continueItem && (
                  <ContinueRow
                    comic={continueItem.comic}
                    progress={continueItem.progress}
                    onOpen={(comic) =>
                      onOpenComic(comic, queueForContinue(comic))
                    }
                  />
                )}

                <section>
                  <div className="section-heading">
                    <div className="section-title">
                      <h2>{sectionTitle}</h2>
                      <p>
                        {scan
                          ? `${formatCount(currentComics.length)} 本 · ${formatCount(totalPages)} 页`
                          : '正在读取漫画库'}
                        {scanning && scan ? ' · 扫描中' : ''}
                        {selectedShelfScan?.unavailable ? ' · 根文件夹不可用' : ''}
                        {scan && scan.unavailableSingles.length > 0
                          ? ` · ${scan.unavailableSingles.length} 个单本路径不可用`
                          : ''}
                      </p>
                    </div>

                    <div className="section-tools">
                      <select
                        className="sort-select"
                        value={sort}
                        onChange={(event) => setSort(event.target.value as SortMode)}
                        aria-label="排序"
                      >
                        <option value="title">按名称</option>
                        <option value="updated">按更新时间</option>
                        <option value="progress">按最近阅读</option>
                      </select>
                    </div>
                  </div>

                  {renderContent()}
                </section>
              </div>
            </div>
          </main>
        </div>
      )}

      {contextMenu && contextShelf && (
        <div
          className="shelf-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          role="menu"
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button
            onClick={() => {
              setContextMenu(null)
              setDialog({ kind: 'rename', shelf: contextShelf })
            }}
            type="button"
            role="menuitem"
          >
            重命名
          </button>
          <button
            onClick={() => {
              setContextMenu(null)
              setDialog({ kind: 'properties', shelf: contextShelf })
            }}
            type="button"
            role="menuitem"
          >
            属性
          </button>
          <div className="context-separator" />
          <button
            className="danger"
            onClick={() => {
              setContextMenu(null)
              setDialog({ kind: 'remove', shelf: contextShelf })
            }}
            type="button"
            role="menuitem"
          >
            移除书架
          </button>
        </div>
      )}

      {dialog?.kind === 'rename' && dialogShelf && (
        <RenameShelfDialog
          shelf={dialogShelf}
          onClose={() => setDialog(null)}
          onSave={(name) => {
            void onRenameShelf(dialogShelf, name)
            setDialog(null)
          }}
        />
      )}

      {dialog?.kind === 'properties' && dialogShelf && (
        <ShelfPropertiesDialog
          shelf={dialogShelf}
          scan={scan}
          onClose={() => setDialog(null)}
        />
      )}

      {dialog?.kind === 'remove' && dialogShelf && (
        <RemoveShelfDialog
          shelf={dialogShelf}
          onClose={() => setDialog(null)}
          onConfirm={() => {
            if (selection === dialogShelf.id) setSelection('all')
            void onRemoveShelf(dialogShelf)
            setDialog(null)
          }}
        />
      )}
    </div>
  )
}

function PaginationBar({
  page,
  totalPages,
  onChange
}: {
  page: number
  totalPages: number
  onChange: (page: number) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(String(page))
  const inputRef = useRef<HTMLInputElement>(null)
  const cancelledRef = useRef(false)

  useEffect(() => {
    if (!editing) return
    const input = inputRef.current
    input?.focus()
    input?.select()
  }, [editing])

  const beginEditing = (): void => {
    setDraft(String(page))
    cancelledRef.current = false
    setEditing(true)
  }

  const commit = (): void => {
    if (cancelledRef.current) {
      cancelledRef.current = false
      return
    }
    const parsed = Number(draft)
    if (Number.isFinite(parsed) && draft.trim()) {
      onChange(Math.min(totalPages, Math.max(1, Math.round(parsed))))
    }
    setEditing(false)
  }

  const cancel = (): void => {
    cancelledRef.current = true
    setEditing(false)
  }

  const pageButtonCount = Math.min(7, totalPages)
  const maxStart = Math.max(1, totalPages - pageButtonCount + 1)
  const start = Math.min(
    Math.max(1, page - Math.floor(pageButtonCount / 2)),
    maxStart
  )
  const pageButtons = Array.from(
    { length: pageButtonCount },
    (_, index) => start + index
  )
  const end = start + pageButtonCount - 1
  const showFirst = start > 1
  const showLast = end < totalPages

  return (
    <div className="pagination">
      <button
        className="ghost-button"
        onClick={() => onChange(page - 1)}
        disabled={page <= 1}
        type="button"
      >
        上一页
      </button>
      {showFirst && (
        <button
          className="pagination-page"
          onClick={() => onChange(1)}
          type="button"
        >
          1
        </button>
      )}
      {start > 2 && <span className="pagination-ellipsis">…</span>}
      {pageButtons.map((value) => (
        <button
          key={value}
          className={`pagination-page${value === page ? ' is-active' : ''}`}
          onClick={() => onChange(value)}
          aria-current={value === page ? 'page' : undefined}
          type="button"
        >
          {value}
        </button>
      ))}
      {end < totalPages - 1 && <span className="pagination-ellipsis">…</span>}
      {showLast && (
        <button
          className="pagination-page"
          onClick={() => onChange(totalPages)}
          type="button"
        >
          {totalPages}
        </button>
      )}
      {editing ? (
        <span className="pagination-edit">
          <span>第</span>
          <input
            ref={inputRef}
            className="pagination-input"
            type="number"
            min={1}
            max={totalPages}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                commit()
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                cancel()
              }
            }}
            aria-label="输入页码"
          />
          <span>/ {totalPages} 页</span>
        </span>
      ) : (
        <button
          className="pagination-info pagination-jump"
          onClick={beginEditing}
          title="点击输入页码"
          type="button"
        >
          第 {page} / {totalPages} 页
        </button>
      )}
      <button
        className="ghost-button"
        onClick={() => onChange(page + 1)}
        disabled={page >= totalPages}
        type="button"
      >
        下一页
      </button>
    </div>
  )
}

function ContinueRow({
  comic,
  progress,
  onOpen
}: {
  comic: ComicSummary
  progress: ReadingProgress
  onOpen: (comic: ComicSummary) => void
}) {
  const cover = useDisplayImage(
    { path: comic.coverPath, version: comic.updatedAt },
    COVER_IMAGE_WIDTH
  )

  return (
    <button className="continue-row" onClick={() => onOpen(comic)} type="button">
      {cover ? (
        <img className="continue-thumb" src={cover} alt="" draggable={false} />
      ) : (
        <div className="continue-thumb" />
      )}
      <div className="continue-info">
        <h2>{comic.title}</h2>
        <p>
          第 {progress.page + 1} 页 / 共 {comic.pageCount} 页
        </p>
      </div>
      <span className="continue-side">
        继续阅读
        <Icon name="chevronRight" size={13} />
      </span>
    </button>
  )
}

function AddComicCard({ onClick, busy }: { onClick: () => void; busy: boolean }) {
  return (
    <button
      className={`comic-add-card ${busy ? 'is-busy' : ''}`}
      onClick={onClick}
      disabled={busy}
      type="button"
    >
      {busy ? <span className="spinner" /> : <Icon name="plus" size={22} />}
      <span>{busy ? '导入中…' : '添加漫画'}</span>
      {!busy && <small>点击选择，或拖入多个文件夹</small>}
    </button>
  )
}

function WelcomePanel({ onAddShelf }: { onAddShelf: () => void }) {
  return (
    <section className="empty-panel">
      <div className="empty-icon">
        <Icon name="folder" size={20} />
      </div>
      <h2>未添加书架</h2>
      <p>添加一个书架文件夹，应用会递归扫描其中的子文件夹作为漫画。</p>
      <button className="primary-button" onClick={onAddShelf} type="button">
        <Icon name="folder" size={14} />
        添加书架
      </button>
      <p className="empty-note">单本漫画可在主界面添加</p>
    </section>
  )
}

function EmptyState({
  icon,
  title,
  description,
  children
}: {
  icon: IconName
  title: string
  description: string
  children: React.ReactNode
}) {
  return (
    <div className="empty-panel">
      <div className="empty-icon">
        <Icon name={icon} size={20} />
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
      <div className="button-row">{children}</div>
    </div>
  )
}

function SkeletonGrid() {
  return (
    <div className="comic-grid skeleton-grid" aria-hidden="true">
      {Array.from({ length: 12 }, (_, index) => (
        <div className="skeleton-card" key={index}>
          <div className="skeleton-cover" />
          <div className="skeleton-line w70" />
          <div className="skeleton-line w40" />
        </div>
      ))}
    </div>
  )
}

function RenameShelfDialog({
  shelf,
  onClose,
  onSave
}: {
  shelf: LibraryShelf
  onClose: () => void
  onSave: (name: string) => void
}) {
  const [name, setName] = useState(shelf.name)

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const submit = (): void => {
    const value = name.trim()
    if (!value) return
    onSave(value)
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="shelf-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rename-shelf-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="rename-shelf-title">重命名书架</h2>
        <input
          className="dialog-input"
          value={name}
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') submit()
            if (event.key === 'Escape') onClose()
          }}
          aria-label="书架名称"
        />
        <p className="field-hint">只修改显示名称，不会改变源文件夹。</p>
        <div className="dialog-actions">
          <button className="ghost-button" onClick={onClose} type="button">
            取消
          </button>
          <button
            className="primary-button"
            onClick={submit}
            disabled={!name.trim()}
            type="button"
          >
            保存
          </button>
        </div>
      </div>
    </div>
  )
}

function ShelfPropertiesDialog({
  shelf,
  scan,
  onClose
}: {
  shelf: LibraryShelf
  scan: ScanResult | null
  onClose: () => void
}) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const entry = scan?.shelves.find((item) => item.shelf.id === shelf.id)
  const comics = entry?.comics ?? []
  const available = Boolean(entry && !entry.unavailable)
  const pageCount = comics.reduce((total, comic) => total + comic.pageCount, 0)
  const totalBytes = comics.reduce((total, comic) => total + comic.totalBytes, 0)
  const lastUpdated = comics.reduce(
    (latest, comic) => Math.max(latest, comic.updatedAt),
    0
  )
  const status = !entry
    ? '未扫描'
    : entry.unavailable
      ? '源文件夹不可用'
      : '正常'

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="shelf-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shelf-properties-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="shelf-properties-title">书架属性</h2>
        <dl className="property-list">
          <dt>书架名称</dt>
          <dd>{shelf.name}</dd>
          <dt>源文件夹</dt>
          <dd className="dialog-path">{shelf.rootPath}</dd>
          <dt>状态</dt>
          <dd>{status}</dd>
          <dt>漫画数量</dt>
          <dd>{available ? `${formatCount(comics.length)} 本` : '—'}</dd>
          <dt>图片文件</dt>
          <dd>{available ? `${formatCount(pageCount)} 个` : '—'}</dd>
          <dt>总大小</dt>
          <dd>{available ? formatBytes(totalBytes) : '—'}</dd>
          <dt>最近更新</dt>
          <dd>{available && lastUpdated > 0 ? formatDate(lastUpdated) : '—'}</dd>
        </dl>
        <div className="dialog-actions">
          <button className="primary-button" onClick={onClose} type="button">
            关闭
          </button>
        </div>
      </div>
    </div>
  )
}

function RemoveShelfDialog({
  shelf,
  onClose,
  onConfirm
}: {
  shelf: LibraryShelf
  onClose: () => void
  onConfirm: () => void
}) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="shelf-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="remove-shelf-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="remove-shelf-title">移除书架</h2>
        <p className="dialog-text">
          从应用中移除“{shelf.name}”？不会删除源文件夹中的任何文件。
        </p>
        <div className="dialog-actions">
          <button className="ghost-button" onClick={onClose} type="button">
            取消
          </button>
          <button className="danger-button" onClick={onConfirm} type="button">
            移除
          </button>
        </div>
      </div>
    </div>
  )
}
