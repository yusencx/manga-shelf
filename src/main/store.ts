import { app } from 'electron'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import type { LibraryShelf, ProgressMap, Settings } from '@shared/types'

export const DEFAULT_SETTINGS: Settings = {
  shelves: [],
  singleComics: [],
  defaultMode: 'paged',
  direction: 'ltr',
  fitMode: 'contain',
  pagedLayout: 'matte',
  preloadMode: 'auto',
  preloadCount: 12,
  memoryBudgetMB: 1024,
  chromeGradientOpacity: 1,
  keyboardScrollStep: 0.3,
  keyboardScrollSpeed: 1,
  pagedZoom: 1,
  scrollZoom: 1,
  comicsPerPage: 24
}

export class JsonFile<T extends object> {
  private data: T
  private writeChain: Promise<void> = Promise.resolve()

  constructor(
    private readonly filePath: string,
    private readonly defaults: T
  ) {
    this.data = { ...defaults }
  }

  async load(): Promise<void> {
    try {
      const raw = await readFile(this.filePath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<T>
      this.data = { ...this.defaults, ...parsed }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT') {
        console.warn(`[store] 读取 ${this.filePath} 失败，已使用默认值`, error)
      }
      this.data = { ...this.defaults }
    }
  }

  get(): T {
    return this.data
  }

  set(patch: Partial<T>): T {
    this.data = { ...this.data, ...patch }
    this.queueWrite()
    return this.data
  }

  clear(): T {
    this.data = { ...this.defaults }
    this.queueWrite()
    return this.data
  }

  private queueWrite(): void {
    const snapshot = JSON.stringify(this.data, null, 2)
    this.writeChain = this.writeChain
      .then(async () => {
        await mkdir(dirname(this.filePath), { recursive: true })
        const tmpPath = `${this.filePath}.tmp`
        await writeFile(tmpPath, snapshot, 'utf8')
        try {
          await rename(tmpPath, this.filePath)
        } catch {
          await unlink(this.filePath).catch(() => undefined)
          await rename(tmpPath, this.filePath)
        }
      })
      .catch((error) => {
        console.error(`[store] 写入 ${this.filePath} 失败`, error)
      })
  }
}

export interface Stores {
  settings: JsonFile<Settings>
  progress: JsonFile<ProgressMap>
  scanCachePath: string
}

export async function createStores(): Promise<Stores> {
  const dataDir = app.getPath('userData')
  const settings = new JsonFile<Settings>(join(dataDir, 'settings.json'), DEFAULT_SETTINGS)
  const progress = new JsonFile<ProgressMap>(join(dataDir, 'progress.json'), {})

  await Promise.all([settings.load(), progress.load()])

  // 兼容旧版本的单文件夹 / 多根目录设置，并迁移为书架。
  const loadedSettings = settings.get() as Settings & {
    libraryRoot?: unknown
    libraryRoots?: unknown
  }

  const normalizeShelf = (root: string, name?: unknown): LibraryShelf => {
    const rootPath = resolve(root)
    const displayName =
      typeof name === 'string' && name.trim() ? name.trim() : basename(rootPath)
    return { id: rootPath, name: displayName, rootPath }
  }

  const shelvesByPath = new Map<string, LibraryShelf>()
  if (Array.isArray(loadedSettings.shelves)) {
    for (const shelf of loadedSettings.shelves) {
      if (!shelf || typeof shelf !== 'object') continue
      if (typeof shelf.rootPath !== 'string' || !shelf.rootPath.trim()) continue
      const normalized = normalizeShelf(shelf.rootPath, shelf.name)
      shelvesByPath.set(normalized.rootPath.toLowerCase(), normalized)
    }
  }

  if (shelvesByPath.size === 0) {
    const legacyRoots = [
      ...(Array.isArray(loadedSettings.libraryRoots) ? loadedSettings.libraryRoots : []),
      ...(typeof loadedSettings.libraryRoot === 'string' ? [loadedSettings.libraryRoot] : [])
    ]
    for (const root of legacyRoots) {
      if (typeof root !== 'string' || !root.trim()) continue
      const normalized = normalizeShelf(root)
      shelvesByPath.set(normalized.rootPath.toLowerCase(), normalized)
    }
  }

  const singlesByPath = new Map<string, string>()
  if (Array.isArray(loadedSettings.singleComics)) {
    for (const comicPath of loadedSettings.singleComics) {
      if (typeof comicPath !== 'string' || !comicPath.trim()) continue
      const resolved = resolve(comicPath)
      singlesByPath.set(resolved.toLowerCase(), resolved)
    }
  }

  settings.set({
    shelves: Array.from(shelvesByPath.values()),
    singleComics: Array.from(singlesByPath.values())
  })

  // 仅用于自动化测试 / 临时指定漫画库。
  const overrideRoot = process.env.MANGASHELF_LIBRARY
  if (overrideRoot) {
    const rootPath = resolve(overrideRoot)
    settings.set({
      shelves: [{ id: rootPath, name: basename(rootPath), rootPath }],
      singleComics: []
    })
  }

  return { settings, progress, scanCachePath: join(dataDir, 'scan-cache.json') }
}
