import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { ScanResult, Settings } from '@shared/types'
import type { CachedComicDetail } from './scanner'

export interface ScanCache {
  version: 1
  libraryKey: string
  scannedAt: number
  scan: ScanResult
  comics: Record<string, CachedComicDetail>
}

export function libraryCacheKey(settings: Settings): string {
  return JSON.stringify({
    shelves: settings.shelves.map((shelf) => shelf.rootPath),
    singles: settings.singleComics
  })
}

export async function readScanCache(
  filePath: string,
  key: string
): Promise<ScanCache | null> {
  try {
    const raw = await readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw) as Partial<ScanCache>
    if (
      parsed.version !== 1 ||
      parsed.libraryKey !== key ||
      !parsed.scan ||
      !parsed.comics ||
      !Array.isArray(parsed.scan.shelves) ||
      !Array.isArray(parsed.scan.singles)
    ) {
      return null
    }
    return parsed as ScanCache
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') {
      console.warn('[scan-cache] 读取缓存失败，将重新扫描', error)
    }
    return null
  }
}

export async function writeScanCache(
  filePath: string,
  cache: ScanCache
): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.tmp`
  await writeFile(tmpPath, JSON.stringify(cache), 'utf8')
  try {
    await rename(tmpPath, filePath)
  } catch {
    await unlink(filePath).catch(() => undefined)
    await rename(tmpPath, filePath)
  }
}
