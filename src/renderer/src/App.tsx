import { useCallback, useEffect, useState } from 'react'
import type {
  ComicDetail,
  ComicSummary,
  LibraryShelf,
  ProgressMap,
  ReadingProgress,
  ScanResult,
  Settings
} from '@shared/types'
import { api } from './api'
import { Bookshelf } from './components/Bookshelf'
import { Icon } from './components/Icon'
import { Reader } from './components/Reader'
import { SettingsDialog } from './components/SettingsDialog'
import { errorMessage } from './utils/format'

type View = { kind: 'shelf' } | { kind: 'reader'; detail: ComicDetail }

function sameLibrary(a: Settings, b: Settings): boolean {
  if (a.shelves.length !== b.shelves.length) return false
  for (let index = 0; index < a.shelves.length; index += 1) {
    if (a.shelves[index].rootPath !== b.shelves[index].rootPath) return false
  }
  if (a.singleComics.length !== b.singleComics.length) return false
  return a.singleComics.every((comicPath, index) => comicPath === b.singleComics[index])
}

function folderName(folderPath: string): string {
  return folderPath.split(/[\\/]/).filter(Boolean).pop() ?? folderPath
}

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [progress, setProgress] = useState<ProgressMap>({})
  const [scan, setScan] = useState<ScanResult | null>(null)
  const [scanning, setScanning] = useState(false)
  const [ready, setReady] = useState(false)
  const [view, setView] = useState<View>({ kind: 'shelf' })
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [openingPath, setOpeningPath] = useState<string | null>(null)
  const [readerQueue, setReaderQueue] = useState<ComicSummary[]>([])
  const [nextLoading, setNextLoading] = useState(false)
  const [importingSingles, setImportingSingles] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const scanCurrentLibrary = useCallback(async (force = false): Promise<void> => {
    setScanning(true)
    try {
      const result = await api.scanLibrary(force)
      setScan(result)
    } catch (error) {
      setScan(null)
      setNotice(errorMessage(error))
    } finally {
      setScanning(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const [loadedSettings, loadedProgress, cachedScan] = await Promise.all([
          api.getSettings(),
          api.getProgress(),
          api.getCachedScan()
        ])
        if (cancelled) return
        setSettings(loadedSettings)
        setProgress(loadedProgress)
        if (cachedScan) setScan(cachedScan)
        setReady(true)
        if (
          loadedSettings.shelves.length > 0 ||
          loadedSettings.singleComics.length > 0
        ) {
          await scanCurrentLibrary()
        }
      } catch (error) {
        if (cancelled) return
        setNotice(errorMessage(error))
        setReady(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [scanCurrentLibrary])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 6500)
    return () => window.clearTimeout(timer)
  }, [notice])

  const addShelfPaths = useCallback(
    async (roots: string[]): Promise<void> => {
      const candidates = roots.filter((root) => typeof root === 'string' && root.trim())
      if (candidates.length === 0) return

      try {
        const current = settings?.shelves ?? []
        const existing = new Set(current.map((shelf) => shelf.rootPath.toLowerCase()))
        const seen = new Set<string>()
        const added: LibraryShelf[] = []

        for (const root of candidates) {
          const key = root.toLowerCase()
          if (existing.has(key) || seen.has(key)) continue
          seen.add(key)
          added.push({ id: root, name: folderName(root), rootPath: root })
        }

        if (added.length === 0) {
          setNotice('这些书架已经添加')
          return
        }

        const next = await api.updateSettings({
          shelves: [...current, ...added]
        })
        setSettings(next)
        setScan(null)
        await scanCurrentLibrary()

        const skipped = candidates.length - added.length
        setNotice(
          skipped > 0
            ? `已添加 ${added.length} 个书架，跳过 ${skipped} 个已存在的`
            : `已添加 ${added.length} 个书架`
        )
      } catch (error) {
        setNotice(errorMessage(error))
      }
    },
    [scanCurrentLibrary, settings?.shelves]
  )

  const addShelfRootsFromDrop = useCallback(
    async (roots: string[]): Promise<void> => {
      try {
        const expanded = await api.expandShelfRoots(roots)
        const currentShelves = settings?.shelves ?? []
        const currentSingles = settings?.singleComics ?? []
        const shelfKeys = new Set(
          currentShelves.map((shelf) => shelf.rootPath.toLowerCase())
        )
        const singleKeys = new Set(
          currentSingles.map((comicPath) => comicPath.toLowerCase())
        )

        const newShelves = expanded.shelves.filter(
          (root) => !shelfKeys.has(root.toLowerCase())
        )
        const newSingles = expanded.singles.filter(
          (folderPath) => !singleKeys.has(folderPath.toLowerCase())
        )

        if (newShelves.length === 0 && newSingles.length === 0) {
          setNotice('没有新的书架或单本漫画可添加')
          return
        }

        const next = await api.updateSettings({
          shelves: [
            ...currentShelves,
            ...newShelves.map((root) => ({
              id: root,
              name: folderName(root),
              rootPath: root
            }))
          ],
          singleComics: [...currentSingles, ...newSingles]
        })
        setSettings(next)
        setScan(null)
        await scanCurrentLibrary()
        setNotice(
          `已添加 ${newShelves.length} 个书架、${newSingles.length} 本单本漫画`
        )
      } catch (error) {
        setNotice(errorMessage(error))
      }
    },
    [scanCurrentLibrary, settings?.shelves, settings?.singleComics]
  )

  const addShelf = useCallback(async (): Promise<void> => {
    try {
      const roots = await api.pickShelfFolders()
      await addShelfPaths(roots)
    } catch (error) {
      setNotice(errorMessage(error))
    }
  }, [addShelfPaths])

  const importSingleComics = useCallback(
    async (folders: string[]): Promise<void> => {
      const current = settings?.singleComics ?? []
      const existing = new Set(current.map((comicPath) => comicPath.toLowerCase()))
      const seen = new Set<string>()
      const candidates: string[] = []
      for (const folder of folders) {
        if (!folder) continue
        const key = folder.toLowerCase()
        if (existing.has(key) || seen.has(key)) continue
        seen.add(key)
        candidates.push(folder)
      }

      if (candidates.length === 0) {
        setNotice('这些文件夹已经在单本漫画中')
        return
      }

      setImportingSingles(true)
      try {
        const result = await api.inspectComics(candidates)
        const fresh = result.comics.filter(
          (comic) => !existing.has(comic.folderPath.toLowerCase())
        )

        if (fresh.length > 0) {
          const addedPaths = fresh.map((comic) => comic.folderPath)
          const next = await api.updateSettings({
            singleComics: [...current, ...addedPaths]
          })
          setSettings(next)
          setScan((currentScan) => {
            if (!currentScan) return currentScan
            const singles = new Map(
              currentScan.singles.map((comic) => [comic.folderPath, comic])
            )
            for (const comic of fresh) singles.set(comic.folderPath, comic)
            const unavailable = new Set(currentScan.unavailableSingles)
            for (const comic of fresh) unavailable.delete(comic.folderPath)
            return {
              ...currentScan,
              singles: Array.from(singles.values()).sort((a, b) =>
                a.title.localeCompare(b.title, 'zh-Hans-CN', { numeric: true })
              ),
              unavailableSingles: Array.from(unavailable)
            }
          })
          if (!scan) await scanCurrentLibrary()
        }

        const skipped = result.invalid.length
        if (fresh.length === 0) {
          if (result.comics.length > 0) {
            setNotice('这些文件夹里的漫画都已经在单本漫画中')
          } else {
            setNotice(
              skipped > 0
                ? `没有可导入的漫画：${result.invalid[0]?.reason ?? '文件夹里没有支持的图片'}`
                : '没有可导入的漫画'
            )
          }
        } else if (skipped > 0) {
          setNotice(`已添加 ${fresh.length} 本，跳过 ${skipped} 个没有图片的文件夹`)
        } else {
          setNotice(`已添加 ${fresh.length} 本漫画`)
        }
      } catch (error) {
        setNotice(errorMessage(error))
      } finally {
        setImportingSingles(false)
      }
    },
    [scan, scanCurrentLibrary, settings?.singleComics]
  )

  const addSingleComic = useCallback(async (): Promise<void> => {
    try {
      const folders = await api.pickLibraryFolders()
      if (folders.length === 0) return
      await importSingleComics(folders)
    } catch (error) {
      setNotice(errorMessage(error))
    }
  }, [importSingleComics])

  const removeSingleComic = useCallback(
    async (comic: ComicSummary): Promise<void> => {
      try {
        const current = settings?.singleComics ?? []
        const nextSingles = current.filter(
          (comicPath) => comicPath !== comic.folderPath
        )
        if (nextSingles.length === current.length) return

        const next = await api.updateSettings({ singleComics: nextSingles })
        setSettings(next)
        setScan((currentScan) =>
          currentScan
            ? {
                ...currentScan,
                singles: currentScan.singles.filter(
                  (item) => item.folderPath !== comic.folderPath
                )
              }
            : currentScan
        )
      } catch (error) {
        setNotice(errorMessage(error))
      }
    },
    [settings?.singleComics]
  )

  const renameShelf = useCallback(
    async (shelf: LibraryShelf, name: string): Promise<void> => {
      const trimmed = name.trim()
      if (!trimmed || !settings) return
      const current = settings.shelves.find((item) => item.id === shelf.id)
      if (!current || current.name === trimmed) return

      try {
        const next = await api.updateSettings({
          shelves: settings.shelves.map((item) =>
            item.id === shelf.id ? { ...item, name: trimmed } : item
          )
        })
        setSettings(next)
        setScan((currentScan) =>
          currentScan
            ? {
                ...currentScan,
                shelves: currentScan.shelves.map((entry) =>
                  entry.shelf.id === shelf.id
                    ? { ...entry, shelf: { ...entry.shelf, name: trimmed } }
                    : entry
                )
              }
            : currentScan
        )
      } catch (error) {
        setNotice(errorMessage(error))
      }
    },
    [settings]
  )

  const removeShelf = useCallback(
    async (shelf: LibraryShelf): Promise<void> => {
      if (!settings) return
      try {
        const next = await api.updateSettings({
          shelves: settings.shelves.filter((item) => item.id !== shelf.id)
        })
        setSettings(next)
        setScan((currentScan) => {
          if (!currentScan) return currentScan
          const shelves = currentScan.shelves.filter(
            (entry) => entry.shelf.id !== shelf.id
          )
          if (shelves.length === 0 && next.singleComics.length === 0) {
            return null
          }
          return { ...currentScan, shelves }
        })
      } catch (error) {
        setNotice(errorMessage(error))
      }
    },
    [settings]
  )

  const rescan = useCallback(async (): Promise<void> => {
    if ((settings?.shelves.length ?? 0) === 0 && (settings?.singleComics.length ?? 0) === 0) {
      return
    }
    await scanCurrentLibrary(true)
  }, [scanCurrentLibrary, settings?.shelves.length, settings?.singleComics.length])

  const openComic = useCallback(
    async (comic: ComicSummary, queue: ComicSummary[] = [comic]): Promise<void> => {
      if (openingPath) return
      setOpeningPath(comic.folderPath)
      try {
        const detail = await api.getComic(comic.folderPath)
        const nextQueue = queue.some((item) => item.folderPath === comic.folderPath)
          ? queue
          : [comic]
        setReaderQueue(nextQueue)
        setView({ kind: 'reader', detail })
      } catch (error) {
        setNotice(errorMessage(error))
      } finally {
        setOpeningPath(null)
      }
    },
    [openingPath]
  )

  const closeReader = useCallback(
    (finalProgress: ReadingProgress): void => {
      if (view.kind === 'reader') {
        const folderPath = view.detail.summary.folderPath
        setProgress((current) => ({ ...current, [folderPath]: finalProgress }))
      }
      setReaderQueue([])
      setNextLoading(false)
      setView({ kind: 'shelf' })
    },
    [view]
  )

  const openNextComic = useCallback(
    async (finalProgress: ReadingProgress): Promise<void> => {
      if (view.kind !== 'reader' || nextLoading) return
      const currentPath = view.detail.summary.folderPath
      setProgress((current) => ({ ...current, [currentPath]: finalProgress }))
      try {
        await api.saveProgress(currentPath, finalProgress)
      } catch {
        // 进度保存失败不阻塞切书
      }

      const index = readerQueue.findIndex((item) => item.folderPath === currentPath)
      const next = index >= 0 ? readerQueue[index + 1] : undefined
      if (!next) return

      setNextLoading(true)
      try {
        const detail = await api.getComic(next.folderPath)
        setProgress((current) => {
          if (!(next.folderPath in current)) return current
          const updated = { ...current }
          delete updated[next.folderPath]
          return updated
        })
        setView({ kind: 'reader', detail })
        window.scrollTo({ top: 0 })
      } catch (error) {
        setNotice(errorMessage(error))
      } finally {
        setNextLoading(false)
      }
    },
    [nextLoading, readerQueue, view]
  )

  const openPreviousComic = useCallback(
    async (finalProgress: ReadingProgress): Promise<void> => {
      if (view.kind !== 'reader' || nextLoading) return
      const currentPath = view.detail.summary.folderPath
      setProgress((current) => ({ ...current, [currentPath]: finalProgress }))
      try {
        await api.saveProgress(currentPath, finalProgress)
      } catch {
        // 进度保存失败不阻塞切书
      }

      const index = readerQueue.findIndex((item) => item.folderPath === currentPath)
      const previous = index > 0 ? readerQueue[index - 1] : undefined
      if (!previous) return

      setNextLoading(true)
      try {
        const detail = await api.getComic(previous.folderPath)
        setProgress((current) => {
          if (!(previous.folderPath in current)) return current
          const updated = { ...current }
          delete updated[previous.folderPath]
          return updated
        })
        setView({ kind: 'reader', detail })
        window.scrollTo({ top: 0 })
      } catch (error) {
        setNotice(errorMessage(error))
      } finally {
        setNextLoading(false)
      }
    },
    [nextLoading, readerQueue, view]
  )

  const readerIndex =
    view.kind === 'reader'
      ? readerQueue.findIndex(
          (item) => item.folderPath === view.detail.summary.folderPath
        )
      : -1
  const hasNext = readerIndex >= 0 && readerIndex < readerQueue.length - 1
  const hasPrevious = readerIndex > 0

  const applySettings = useCallback(
    async (patch: Partial<Settings>): Promise<void> => {
      const previous = settings
      const next = await api.updateSettings(patch)
      setSettings(next)

      const libraryChanged = !previous || !sameLibrary(previous, next)
      if (libraryChanged) {
        setScan(null)
        if (next.shelves.length > 0 || next.singleComics.length > 0) {
          await scanCurrentLibrary()
        }
      }
    },
    [scanCurrentLibrary, settings]
  )

  const saveReaderSettings = useCallback(
    (patch: Partial<Settings>): void => {
      void applySettings(patch).catch((error) => setNotice(errorMessage(error)))
    },
    [applySettings]
  )

  const saveZoom = useCallback(
    async (zoom: { paged: number; scroll: number }): Promise<void> => {
      setSettings((current) =>
        current
          ? { ...current, pagedZoom: zoom.paged, scrollZoom: zoom.scroll }
          : current
      )
      try {
        const next = await api.updateSettings({
          pagedZoom: zoom.paged,
          scrollZoom: zoom.scroll
        })
        setSettings(next)
      } catch (error) {
        setNotice(errorMessage(error))
      }
    },
    []
  )

  const handleZoomChange = useCallback(
    (zoom: { paged: number; scroll: number }): void => {
      void saveZoom(zoom)
    },
    [saveZoom]
  )

  const resetProgress = useCallback(async (): Promise<void> => {
    await api.resetProgress()
    setProgress({})
    setNotice('已重置所有漫画的阅读进度')
  }, [])

  if (!ready) {
    return (
      <div className="boot-screen">
        <div className="boot-title">漫画书架</div>
        <div className="boot-spinner" />
      </div>
    )
  }

  return (
    <div className="app-root">
      <Bookshelf
        settings={settings}
        scan={scan}
        scanning={scanning}
        progress={progress}
        openingPath={openingPath}
        onOpenComic={(comic, queue) => void openComic(comic, queue)}
        onAddShelf={() => void addShelf()}
        onAddShelves={(folders) => void addShelfPaths(folders)}
        onAddShelfRoots={(folders) => void addShelfRootsFromDrop(folders)}
        onAddSingleComic={() => void addSingleComic()}
        onImportSingleComics={(folders) => void importSingleComics(folders)}
        importingSingles={importingSingles}
        onRemoveSingleComic={(comic) => void removeSingleComic(comic)}
        onRenameShelf={(shelf, name) => void renameShelf(shelf, name)}
        onRemoveShelf={(shelf) => void removeShelf(shelf)}
        onRescan={() => void rescan()}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {view.kind === 'reader' && settings && (
        <Reader
          key={view.detail.summary.folderPath}
          detail={view.detail}
          settings={settings}
          initialProgress={progress[view.detail.summary.folderPath]}
          hasNext={hasNext}
          hasPrevious={hasPrevious}
          nextLoading={nextLoading}
          onZoomChange={handleZoomChange}
          onSettingsChange={saveReaderSettings}
          onNext={(progressValue) => void openNextComic(progressValue)}
          onPrevious={(progressValue) => void openPreviousComic(progressValue)}
          onClose={closeReader}
        />
      )}

      {settingsOpen && settings && (
        <SettingsDialog
          settings={settings}
          onClose={() => setSettingsOpen(false)}
          onApply={applySettings}
          onResetProgress={resetProgress}
        />
      )}

      {notice && (
        <div className="toast" role="alert">
          <Icon name="warning" size={18} />
          <span>{notice}</span>
          <button
            className="toast-close"
            onClick={() => setNotice(null)}
            aria-label="关闭提示"
            type="button"
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      )}
    </div>
  )
}
