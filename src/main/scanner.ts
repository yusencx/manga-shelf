import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  IMAGE_EXTENSIONS,
  type ComicDetail,
  type ComicPage,
  type ComicSummary,
  type InspectComicsResult,
  type LibraryShelf,
  type ScanResult,
  type Settings,
  type ShelfScan
} from '@shared/types'

const IMAGE_EXTENSION_SET = new Set<string>(IMAGE_EXTENSIONS)
const IGNORED_FOLDER_NAMES = new Set([
  '@eaDir',
  '#recycle',
  '$RECYCLE.BIN',
  'System Volume Information'
])

const collator = new Intl.Collator('zh-Hans-CN', {
  numeric: true,
  sensitivity: 'base'
})

const detailCache = new Map<string, ComicDetail>()

export interface CachedComicDetail {
  dirMtimeMs: number
  detail: ComicDetail
}

export interface ScanOptions {
  previous?: Record<string, CachedComicDetail>
  force?: boolean
}

export interface ScanOutput {
  result: ScanResult
  comics: Record<string, CachedComicDetail>
}

export function seedDetailCache(comics: Record<string, CachedComicDetail>): void {
  for (const cached of Object.values(comics)) {
    detailCache.set(cached.detail.summary.folderPath, cached.detail)
  }
}

interface ScanCounters {
  skippedFolders: number
  failedFolders: number
}

export function isImageFile(filePath: string): boolean {
  return IMAGE_EXTENSION_SET.has(extname(filePath).toLowerCase())
}

export function isPathInside(parent: string, child: string): boolean {
  const normalizedParent =
    process.platform === 'win32' ? resolve(parent).toLowerCase() : resolve(parent)
  const normalizedChild =
    process.platform === 'win32' ? resolve(child).toLowerCase() : resolve(child)
  const rel = relative(normalizedParent, normalizedChild)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

export function isPathInsideAny(roots: string[], child: string): boolean {
  return roots.some((root) => isPathInside(root, child))
}

export interface ExpandedShelfRoots {
  shelves: string[]
  singles: string[]
}

export async function expandShelfRoots(roots: string[]): Promise<ExpandedShelfRoots> {
  const shelves = new Map<string, string>()
  const singles = new Map<string, string>()

  const addPath = (map: Map<string, string>, path: string): void => {
    const key = process.platform === 'win32' ? path.toLowerCase() : path
    if (!map.has(key)) map.set(key, path)
  }

  const visit = async (path: string, depth: number): Promise<void> => {
    if (depth > MAX_SCAN_DEPTH) return
    const entries = await readdir(path, { withFileTypes: true }).catch(() => null)
    if (!entries) return

    const subdirs = entries.filter(
      (entry) =>
        entry.isDirectory() &&
        !entry.name.startsWith('.') &&
        !IGNORED_FOLDER_NAMES.has(entry.name)
    )
    const hasImages = entries.some(
      (entry) => entry.isFile() && !entry.name.startsWith('.') && isImageFile(entry.name)
    )

    // 2 个以上子文件夹的分支点作为书架；整棵子树交给书架扫描。
    if (subdirs.length >= 2) {
      addPath(shelves, path)
      return
    }

    // 单子目录链上的图片文件夹作为单本漫画。
    if (hasImages) addPath(singles, path)

    if (subdirs.length === 1) {
      await visit(join(path, subdirs[0].name), depth + 1)
    }
  }

  for (const root of roots) {
    const entries = await readdir(root, { withFileTypes: true }).catch(() => null)
    if (!entries) continue
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (entry.name.startsWith('.') || IGNORED_FOLDER_NAMES.has(entry.name)) continue
      await visit(join(root, entry.name), 1)
    }
  }

  return {
    shelves: Array.from(shelves.values()),
    singles: Array.from(singles.values())
  }
}

export function getLibraryRoots(
  settings: Pick<Settings, 'shelves' | 'singleComics'>
): string[] {
  return [
    ...settings.shelves.map((shelf) => shelf.rootPath),
    ...settings.singleComics
  ]
}

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let cursor = 0
  const workers = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    async () => {
      while (true) {
        const index = cursor
        cursor += 1
        if (index >= items.length) return
        results[index] = await task(items[index], index)
      }
    }
  )
  await Promise.all(workers)
  return results
}

async function readComicDetail(folderPath: string): Promise<ComicDetail | null> {
  const entries = await readdir(folderPath, { withFileTypes: true })
  const metadataEntry = entries.find(
    (entry) => entry.isFile() && entry.name.toLowerCase() === 'metadata.json'
  )
  const metadataTitle = metadataEntry
    ? await readMetadataTitle(folderPath, metadataEntry.name)
    : null
  const title = metadataTitle ?? basename(folderPath)
  const imageNames = entries
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.') && isImageFile(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => collator.compare(a, b))

  if (imageNames.length === 0) return null

  const pages = await mapLimit(imageNames, 16, async (name) => {
    const fullPath = join(folderPath, name)
    const info = await stat(fullPath)
    return {
      path: fullPath,
      name,
      size: info.size,
      modifiedAt: info.mtimeMs
    } satisfies ComicPage
  })

  const summary: ComicSummary = {
    id: folderPath,
    folderPath,
    title,
    coverPath: pages[0].path,
    pageCount: pages.length,
    updatedAt: pages.reduce((latest, page) => Math.max(latest, page.modifiedAt), 0),
    totalBytes: pages.reduce((total, page) => total + page.size, 0)
  }

  return { summary, pages }
}

async function readMetadataTitle(
  folderPath: string,
  metadataName: string
): Promise<string | null> {
  const metadataPath = join(folderPath, metadataName)
  try {
    const raw = await readFile(metadataPath, 'utf8')
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, '')) as Record<string, unknown>
    const value = parsed['漫画名']
    return typeof value === 'string' && value.trim() ? value.trim() : null
  } catch (error) {
    console.warn(`[scanner] 读取 metadata 失败: ${metadataPath}`, error)
    return null
  }
}

async function readComicDetailCached(
  folderPath: string,
  previous?: CachedComicDetail,
  force = false
): Promise<CachedComicDetail | null> {
  const info = await stat(folderPath).catch(() => null)
  if (!info?.isDirectory()) return null

  if (!force && previous && Math.abs(previous.dirMtimeMs - info.mtimeMs) < 1) {
    detailCache.set(previous.detail.summary.folderPath, previous.detail)
    return previous
  }

  const detail = await readComicDetail(folderPath)
  if (!detail) return null
  return { dirMtimeMs: info.mtimeMs, detail }
}

const MAX_SCAN_DEPTH = 64

interface DirectoryTask {
  path: string
  depth: number
}

async function collectShelfComics(
  rootPath: string,
  counters: ScanCounters,
  options: ScanOptions,
  collected: Map<string, CachedComicDetail>
): Promise<ComicSummary[]> {
  const comics = new Map<string, ComicSummary>()
  let frontier: DirectoryTask[] = [{ path: rootPath, depth: 0 }]

  while (frontier.length > 0) {
    const batch = frontier
    frontier = []

    const results = await mapLimit(batch, 8, async (task) => {
      const entries = await readdir(task.path, { withFileTypes: true }).catch((error) => {
        counters.failedFolders += 1
        console.warn(`[scanner] 跳过无法读取的文件夹: ${task.path}`, error)
        return null
      })
      if (!entries) return { summaries: [] as ComicSummary[], dirs: [] as DirectoryTask[] }

      const imageFiles = entries.filter(
        (entry) =>
          entry.isFile() &&
          !entry.name.startsWith('.') &&
          isImageFile(entry.name)
      )
      const subdirs = entries.filter(
        (entry) =>
          entry.isDirectory() &&
          !entry.name.startsWith('.') &&
          !IGNORED_FOLDER_NAMES.has(entry.name)
      )

      // 书架根目录只作为容器；下面任意层级中，直接包含图片的文件夹视为一本漫画。
      // 即使该文件夹本身是漫画，也继续扫描子目录，避免系列目录封面图导致嵌套漫画被漏掉。
      let summary: ComicSummary | null = null
      if (imageFiles.length > 0 && task.depth > 0) {
        try {
          const stamped = await readComicDetailCached(
            task.path,
            options.previous?.[task.path],
            options.force
          )
          if (stamped) {
            collected.set(stamped.detail.summary.folderPath, stamped)
            summary = stamped.detail.summary
          } else {
            counters.skippedFolders += 1
          }
        } catch (error) {
          counters.failedFolders += 1
          console.warn(`[scanner] 跳过无法读取的漫画: ${task.path}`, error)
        }
      }

      if (subdirs.length === 0) {
        if (!summary) counters.skippedFolders += 1
        return {
          summaries: summary ? [summary] : [],
          dirs: [] as DirectoryTask[]
        }
      }

      if (task.depth >= MAX_SCAN_DEPTH) {
        if (!summary) counters.skippedFolders += 1
        return {
          summaries: summary ? [summary] : [],
          dirs: [] as DirectoryTask[]
        }
      }

      return {
        summaries: summary ? [summary] : [],
        dirs: subdirs.map((entry) => ({
          path: join(task.path, entry.name),
          depth: task.depth + 1
        }))
      }
    })

    for (const result of results) {
      for (const summary of result.summaries) {
        comics.set(summary.folderPath, summary)
      }
      frontier.push(...result.dirs)
    }
  }

  return Array.from(comics.values())
}

async function scanShelf(
  shelf: LibraryShelf,
  counters: ScanCounters,
  options: ScanOptions,
  collected: Map<string, CachedComicDetail>
): Promise<ShelfScan> {
  const info = await stat(shelf.rootPath).catch(() => null)
  if (!info?.isDirectory()) {
    return { shelf, comics: [], unavailable: true }
  }

  const entries = await readdir(shelf.rootPath, { withFileTypes: true }).catch(() => null)
  if (!entries) {
    return { shelf, comics: [], unavailable: true }
  }

  const comics = await collectShelfComics(shelf.rootPath, counters, options, collected)
  comics.sort((a, b) => collator.compare(a.title, b.title))

  return { shelf, comics, unavailable: false }
}

export async function scanLibrary(
  settings: Settings,
  options: ScanOptions = {}
): Promise<ScanOutput> {
  detailCache.clear()
  const collected = new Map<string, CachedComicDetail>()
  const counters: ScanCounters = { skippedFolders: 0, failedFolders: 0 }
  const unavailableSingles: string[] = []

  const [shelves, singleSummaries] = await Promise.all([
    mapLimit(settings.shelves, 4, (shelf) =>
      scanShelf(shelf, counters, options, collected)
    ),
    mapLimit(settings.singleComics, 8, async (comicPath) => {
      const resolved = resolve(comicPath)
      try {
        const stamped = await readComicDetailCached(
          resolved,
          options.previous?.[resolved],
          options.force
        )
        if (!stamped) {
          unavailableSingles.push(comicPath)
          return null
        }
        collected.set(stamped.detail.summary.folderPath, stamped)
        return stamped.detail.summary
      } catch (error) {
        unavailableSingles.push(comicPath)
        console.warn(`[scanner] 无法读取单本漫画: ${comicPath}`, error)
        return null
      }
    })
  ])

  const singles = singleSummaries
    .filter((summary): summary is ComicSummary => summary !== null)
    .sort((a, b) => collator.compare(a.title, b.title))

  return {
    result: {
      shelves,
      singles,
      unavailableSingles,
      scannedAt: Date.now(),
      skippedFolders: counters.skippedFolders,
      failedFolders: counters.failedFolders
    },
    comics: Object.fromEntries(collected)
  }
}

export async function getComicDetail(
  settings: Settings,
  folderPathInput: string
): Promise<ComicDetail> {
  const folderPath = resolve(folderPathInput)

  if (!isPathInsideAny(getLibraryRoots(settings), folderPath)) {
    throw new Error('漫画路径不在当前书架或单本漫画中')
  }

  const cached = detailCache.get(folderPath)
  if (cached) return cached

  const info = await stat(folderPath).catch(() => null)
  if (!info?.isDirectory()) {
    throw new Error('漫画文件夹不存在或无法访问')
  }

  const detail = await readComicDetail(folderPath)
  if (!detail) {
    throw new Error('这个文件夹里没有支持的图片')
  }
  detailCache.set(folderPath, detail)
  return detail
}

export async function inspectComic(folderPathInput: string): Promise<ComicSummary> {
  const folderPath = resolve(folderPathInput)
  const info = await stat(folderPath).catch(() => null)
  if (!info?.isDirectory()) {
    throw new Error('文件夹不存在或无法访问')
  }

  const detail = await readComicDetail(folderPath)
  if (!detail) {
    throw new Error('这个文件夹里没有支持的图片')
  }
  detailCache.set(detail.summary.folderPath, detail)
  return detail.summary
}

async function collectComicDetails(
  rootPath: string,
  counters: ScanCounters
): Promise<ComicDetail[]> {
  const details = new Map<string, ComicDetail>()
  let frontier: DirectoryTask[] = [{ path: rootPath, depth: 0 }]

  while (frontier.length > 0) {
    const batch = frontier
    frontier = []

    const results = await mapLimit(batch, 8, async (task) => {
      const entries = await readdir(task.path, { withFileTypes: true }).catch((error) => {
        counters.failedFolders += 1
        console.warn(`[scanner] 跳过无法读取的文件夹: ${task.path}`, error)
        return null
      })
      if (!entries) return { details: [] as ComicDetail[], dirs: [] as DirectoryTask[] }

      const imageFiles = entries.filter(
        (entry) =>
          entry.isFile() &&
          !entry.name.startsWith('.') &&
          isImageFile(entry.name)
      )
      const subdirs = entries.filter(
        (entry) =>
          entry.isDirectory() &&
          !entry.name.startsWith('.') &&
          !IGNORED_FOLDER_NAMES.has(entry.name)
      )

      let detail: ComicDetail | null = null
      if (imageFiles.length > 0) {
        try {
          detail = await readComicDetail(task.path)
          if (detail) {
            detailCache.set(detail.summary.folderPath, detail)
          } else {
            counters.skippedFolders += 1
          }
        } catch (error) {
          counters.failedFolders += 1
          console.warn(`[scanner] 跳过无法读取的漫画: ${task.path}`, error)
        }
      } else if (subdirs.length === 0) {
        counters.skippedFolders += 1
      }

      if (subdirs.length > 0 && task.depth >= MAX_SCAN_DEPTH) {
        counters.skippedFolders += 1
        return { details: detail ? [detail] : [], dirs: [] as DirectoryTask[] }
      }

      return {
        details: detail ? [detail] : [],
        dirs: subdirs.map((entry) => ({
          path: join(task.path, entry.name),
          depth: task.depth + 1
        }))
      }
    })

    for (const result of results) {
      for (const detail of result.details) {
        details.set(detail.summary.folderPath, detail)
      }
      frontier.push(...result.dirs)
    }
  }

  return Array.from(details.values())
}

export async function inspectComics(
  folderPathsInput: string[],
  options: { recursive?: boolean } = {}
): Promise<InspectComicsResult> {
  const unique = new Map<string, string>()
  for (const input of folderPathsInput) {
    if (typeof input !== 'string' || !input.trim()) continue
    const resolved = resolve(input)
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved
    if (!unique.has(key)) unique.set(key, resolved)
  }

  const folderPaths = Array.from(unique.values()).slice(0, 500)
  const comics: ComicSummary[] = []
  const invalid: InspectComicsResult['invalid'] = []

  await mapLimit(folderPaths, 8, async (folderPath) => {
    try {
      const info = await stat(folderPath)
      if (!info.isDirectory()) {
        invalid.push({ folderPath, reason: '不是文件夹' })
        return
      }

      if (options.recursive) {
        const details = await collectComicDetails(folderPath, {
          skippedFolders: 0,
          failedFolders: 0
        })
        if (details.length === 0) {
          invalid.push({ folderPath, reason: '没有支持的图片（包括子文件夹）' })
          return
        }
        for (const detail of details) comics.push(detail.summary)
        return
      }

      const detail = await readComicDetail(folderPath)
      if (!detail) {
        invalid.push({ folderPath, reason: '没有支持的图片' })
        return
      }
      detailCache.set(detail.summary.folderPath, detail)
      comics.push(detail.summary)
    } catch (error) {
      invalid.push({
        folderPath,
        reason: error instanceof Error ? error.message : '无法读取文件夹'
      })
    }
  })

  const uniqueComics = new Map<string, ComicSummary>()
  for (const comic of comics) uniqueComics.set(comic.folderPath, comic)
  const resultComics = Array.from(uniqueComics.values())
    .sort((a, b) => collator.compare(a.title, b.title))
    .slice(0, 500)

  invalid.sort((a, b) => collator.compare(a.folderPath, b.folderPath))
  return { comics: resultComics, invalid }
}

export function clearLibraryCache(): void {
  detailCache.clear()
}
