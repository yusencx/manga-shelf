import { dialog, ipcMain, shell } from 'electron'
import type { BrowserWindow, OpenDialogOptions } from 'electron'
import { basename, isAbsolute, resolve } from 'node:path'
import type {
  FitMode,
  LibraryShelf,
  PagedLayout,
  PreloadMode,
  ReadingDirection,
  ReadingMode,
  ReadingProgress,
  Settings
} from '@shared/types'
import {
  clearLibraryCache,
  expandShelfRoots,
  getComicDetail,
  getLibraryRoots,
  inspectComic,
  inspectComics,
  isPathInsideAny,
  scanLibrary,
  seedDetailCache
} from './scanner'
import { libraryCacheKey, readScanCache, writeScanCache } from './scan-cache'
import type { Stores } from './store'

const READING_MODES: readonly ReadingMode[] = ['paged', 'scroll']
const READING_DIRECTIONS: readonly ReadingDirection[] = ['ltr', 'rtl']
const FIT_MODES: readonly FitMode[] = ['contain', 'width', 'height']
const PAGED_LAYOUTS: readonly PagedLayout[] = ['matte', 'adjacent']
const PRELOAD_MODES: readonly PreloadMode[] = ['auto', 'count', 'all']

function isOneOf<T extends string>(value: unknown, options: readonly T[]): value is T {
  return typeof value === 'string' && options.includes(value as T)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function sameLibrary(a: Settings, b: Settings): boolean {
  if (a.shelves.length !== b.shelves.length) return false
  for (let index = 0; index < a.shelves.length; index += 1) {
    if (a.shelves[index].rootPath !== b.shelves[index].rootPath) return false
  }
  if (a.singleComics.length !== b.singleComics.length) return false
  return a.singleComics.every((comicPath, index) => comicPath === b.singleComics[index])
}

function requireAbsolutePath(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim() || !isAbsolute(value)) {
    throw new Error(`${label}无效`)
  }
  return resolve(value)
}

function sanitizeSettingsPatch(input: unknown): Partial<Settings> {
  if (!input || typeof input !== 'object') return {}
  const raw = input as Record<string, unknown>
  const patch: Partial<Settings> = {}

  if ('shelves' in raw && Array.isArray(raw.shelves)) {
    const shelves: LibraryShelf[] = []
    const seen = new Set<string>()

    for (const item of raw.shelves) {
      if (!item || typeof item !== 'object') continue
      const record = item as Record<string, unknown>
      if (
        typeof record.rootPath !== 'string' ||
        !record.rootPath.trim() ||
        !isAbsolute(record.rootPath)
      ) {
        continue
      }

      const rootPath = resolve(record.rootPath)
      const key = process.platform === 'win32' ? rootPath.toLowerCase() : rootPath
      if (seen.has(key)) continue
      seen.add(key)

      const name =
        typeof record.name === 'string' && record.name.trim()
          ? record.name.trim().slice(0, 80)
          : basename(rootPath)
      shelves.push({ id: rootPath, name, rootPath })
    }

    patch.shelves = shelves.slice(0, 100)
  }

  if ('singleComics' in raw && Array.isArray(raw.singleComics)) {
    const singles: string[] = []
    const seen = new Set<string>()

    for (const value of raw.singleComics) {
      if (typeof value !== 'string' || !value.trim() || !isAbsolute(value)) continue
      const resolved = resolve(value)
      const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved
      if (seen.has(key)) continue
      seen.add(key)
      singles.push(resolved)
    }

    patch.singleComics = singles.slice(0, 5000)
  }

  if (isOneOf(raw.defaultMode, READING_MODES)) patch.defaultMode = raw.defaultMode
  if (isOneOf(raw.direction, READING_DIRECTIONS)) patch.direction = raw.direction
  if (isOneOf(raw.fitMode, FIT_MODES)) patch.fitMode = raw.fitMode
  if (isOneOf(raw.pagedLayout, PAGED_LAYOUTS)) patch.pagedLayout = raw.pagedLayout
  if (isOneOf(raw.preloadMode, PRELOAD_MODES)) patch.preloadMode = raw.preloadMode

  if (typeof raw.preloadCount === 'number' && Number.isFinite(raw.preloadCount)) {
    patch.preloadCount = clamp(Math.round(raw.preloadCount), 1, 200)
  }

  if (typeof raw.memoryBudgetMB === 'number' && Number.isFinite(raw.memoryBudgetMB)) {
    patch.memoryBudgetMB = clamp(Math.round(raw.memoryBudgetMB), 256, 8192)
  }

  if (
    typeof raw.chromeGradientOpacity === 'number' &&
    Number.isFinite(raw.chromeGradientOpacity)
  ) {
    patch.chromeGradientOpacity =
      Math.round(clamp(raw.chromeGradientOpacity, 0, 1) * 100) / 100
  }

  if (
    typeof raw.keyboardScrollStep === 'number' &&
    Number.isFinite(raw.keyboardScrollStep)
  ) {
    patch.keyboardScrollStep =
      Math.round(clamp(raw.keyboardScrollStep, 0.05, 0.9) * 100) / 100
  }

  if (
    typeof raw.keyboardScrollSpeed === 'number' &&
    Number.isFinite(raw.keyboardScrollSpeed)
  ) {
    patch.keyboardScrollSpeed =
      Math.round(clamp(raw.keyboardScrollSpeed, 0.2, 2) * 100) / 100
  }

  if (typeof raw.pagedZoom === 'number' && Number.isFinite(raw.pagedZoom)) {
    patch.pagedZoom = Math.round(clamp(raw.pagedZoom, 0.25, 2) * 100) / 100
  }
  if (typeof raw.scrollZoom === 'number' && Number.isFinite(raw.scrollZoom)) {
    patch.scrollZoom = Math.round(clamp(raw.scrollZoom, 0.25, 2) * 100) / 100
  }

  if (typeof raw.comicsPerPage === 'number' && Number.isFinite(raw.comicsPerPage)) {
    patch.comicsPerPage = clamp(Math.round(raw.comicsPerPage), 6, 120)
  }

  return patch
}

function sanitizeProgress(input: unknown): ReadingProgress | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Record<string, unknown>
  const total =
    typeof raw.total === 'number' && Number.isFinite(raw.total)
      ? Math.max(1, Math.floor(raw.total))
      : 0
  if (!total) return null

  const pageValue = typeof raw.page === 'number' && Number.isFinite(raw.page) ? raw.page : 0
  const ratioValue =
    typeof raw.ratio === 'number' && Number.isFinite(raw.ratio) ? raw.ratio : 0
  const pageRatioValue =
    typeof raw.pageRatio === 'number' && Number.isFinite(raw.pageRatio)
      ? raw.pageRatio
      : 0

  return {
    page: clamp(Math.floor(pageValue), 0, total - 1),
    total,
    ratio: clamp(ratioValue, 0, 1),
    pageRatio: clamp(pageRatioValue, 0, 1),
    updatedAt: Date.now()
  }
}

export function registerIpcHandlers(
  stores: Stores,
  getWindow: () => BrowserWindow | null
): void {
  ipcMain.handle('library:pickShelves', async () => {
    const window = getWindow()
    const options: OpenDialogOptions = {
      title: '选择书架文件夹（可多选）',
      buttonLabel: '添加',
      defaultPath: stores.settings.get().shelves[0]?.rootPath ?? undefined,
      properties: ['openDirectory', 'multiSelections']
    }
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? [] : result.filePaths
  })

  ipcMain.handle('library:pickMany', async () => {
    const window = getWindow()
    const settings = stores.settings.get()
    const options: OpenDialogOptions = {
      title: '选择漫画文件夹（可多选）',
      buttonLabel: '导入',
      defaultPath:
        settings.singleComics[0] ?? settings.shelves[0]?.rootPath ?? undefined,
      properties: ['openDirectory', 'multiSelections']
    }
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? [] : result.filePaths
  })

  ipcMain.handle('library:expandShelfRoots', async (_event, input: unknown) => {
    if (!Array.isArray(input)) throw new Error('文件夹列表无效')
    const folderPaths: string[] = []
    for (const value of input) {
      if (typeof value !== 'string' || !value.trim() || !isAbsolute(value)) continue
      folderPaths.push(resolve(value))
    }
    return expandShelfRoots(folderPaths)
  })

  ipcMain.handle('library:inspectComics', async (_event, input: unknown) => {
    if (!Array.isArray(input)) throw new Error('漫画文件夹列表无效')
    const folderPaths: string[] = []
    for (const value of input) {
      if (typeof value !== 'string' || !value.trim() || !isAbsolute(value)) continue
      folderPaths.push(resolve(value))
    }
    return inspectComics(folderPaths, { recursive: true })
  })

  ipcMain.handle('library:cachedScan', async () => {
    const key = libraryCacheKey(stores.settings.get())
    const cache = await readScanCache(stores.scanCachePath, key)
    if (!cache) return null
    seedDetailCache(cache.comics)
    return cache.scan
  })

  ipcMain.handle('library:scan', async (_event, forceInput: unknown) => {
    const settings = stores.settings.get()
    const key = libraryCacheKey(settings)
    const cache = await readScanCache(stores.scanCachePath, key)
    const output = await scanLibrary(settings, {
      previous: cache?.comics,
      force: forceInput === true
    })
    await writeScanCache(stores.scanCachePath, {
      version: 2,
      libraryKey: key,
      scannedAt: output.result.scannedAt,
      scan: output.result,
      comics: output.comics
    }).catch((error) => {
      console.warn('[scan-cache] 写入失败', error)
    })
    return output.result
  })

  ipcMain.handle('library:inspectComic', async (_event, folderPathInput: unknown) => {
    const folderPath = requireAbsolutePath(folderPathInput, '漫画路径')
    return inspectComic(folderPath)
  })

  ipcMain.handle('library:getComic', async (_event, folderPathInput: unknown) => {
    const folderPath = requireAbsolutePath(folderPathInput, '漫画路径')
    return getComicDetail(stores.settings.get(), folderPath)
  })

  ipcMain.handle('settings:get', () => stores.settings.get())

  ipcMain.handle('settings:update', (_event, input: unknown) => {
    const previous = stores.settings.get()
    const patch = sanitizeSettingsPatch(input)
    const next = stores.settings.set(patch)
    if (!sameLibrary(previous, next)) {
      clearLibraryCache()
    }
    return next
  })

  ipcMain.handle('progress:get', () => stores.progress.get())

  ipcMain.handle('progress:reset', () => {
    stores.progress.clear()
  })

  ipcMain.handle('progress:save', (_event, folderPathInput: unknown, input: unknown) => {
    const settings = stores.settings.get()
    const roots = getLibraryRoots(settings)
    if (roots.length === 0) return
    const folderPath = requireAbsolutePath(folderPathInput, '漫画路径')
    if (!isPathInsideAny(roots, folderPath)) {
      throw new Error('漫画路径不在当前书架或单本漫画中')
    }
    const progress = sanitizeProgress(input)
    if (!progress) return
    stores.progress.set({ [folderPath]: progress })
  })

  ipcMain.handle('shell:openFolder', async (_event, folderPathInput: unknown) => {
    const folderPath = requireAbsolutePath(folderPathInput, '文件夹路径')
    const error = await shell.openPath(folderPath)
    if (error) throw new Error(error)
  })

  ipcMain.handle('shell:reveal', (_event, filePathInput: unknown) => {
    const filePath = requireAbsolutePath(filePathInput, '文件路径')
    shell.showItemInFolder(filePath)
  })
}
