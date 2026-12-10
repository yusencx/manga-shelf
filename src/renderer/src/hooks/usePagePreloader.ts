import { useEffect, useRef } from 'react'
import type { ComicPage, ReadingMode, Settings } from '@shared/types'
import { getDisplayImageUrl, READER_IMAGE_WIDTH } from '../utils/display-image'

interface Params {
  pages: ComicPage[]
  current: number
  mode: ReadingMode
  settings: Settings
  totalBytes: number
}

function computePreloadCount(
  pageCount: number,
  totalBytes: number,
  settings: Settings
): number {
  const remaining = Math.max(0, pageCount - 1)
  if (settings.preloadMode === 'all') return remaining
  if (settings.preloadMode === 'count') {
    return Math.min(remaining, Math.max(1, Math.round(settings.preloadCount)))
  }

  const averageBytes = pageCount > 0 ? totalBytes / pageCount : 512 * 1024
  // 高分辨率图片即使文件只有 10–20 MB，解码后也可能占几百 MB。
  // 这里按显示图（2048px 宽）估算，并限制自动预加载的页数，避免一次性生成过多缩略图。
  const estimatedDecodedBytes = Math.max(averageBytes * 3.2, 24 * 1024 * 1024)
  const budgetBytes = settings.memoryBudgetMB * 1024 * 1024
  const estimatedCount = Math.floor(budgetBytes / estimatedDecodedBytes)
  return Math.min(remaining, Math.max(4, Math.min(estimatedCount, 8)))
}

function buildIndices(
  pageCount: number,
  current: number,
  count: number,
  mode: ReadingMode,
  preloadAll: boolean
): number[] {
  const indices: number[] = []
  const end = Math.min(pageCount - 1, current + count)

  indices.push(current)

  for (let index = current + 1; index <= end; index += 1) {
    indices.push(index)
  }

  const behind = mode === 'scroll' ? 3 : 2
  for (let offset = 1; offset <= behind; offset += 1) {
    const index = current - offset
    if (index >= 0) indices.push(index)
  }

  if (preloadAll) {
    for (let index = 0; index < current - behind; index += 1) {
      indices.push(index)
    }
  }

  return indices
}

/**
 * 后台预生成显示图（降采样后的 blob），并预热接下来两页的解码。
 * 不产生 React 状态更新，避免预加载反过来触发阅读器重渲染。
 */
export function usePagePreloader({
  pages,
  current,
  mode,
  settings,
  totalBytes
}: Params): void {
  const generationRef = useRef(0)

  useEffect(() => {
    return () => {
      generationRef.current += 1
    }
  }, [])

  useEffect(() => {
    if (pages.length === 0) return

    const generation = generationRef.current + 1
    generationRef.current = generation
    const count = computePreloadCount(pages.length, totalBytes, settings)
    const indices = buildIndices(
      pages.length,
      current,
      count,
      mode,
      settings.preloadMode === 'all'
    )

    const queue = indices
      .map((index) => ({ page: pages[index], index }))
      .filter((item): item is { page: ComicPage; index: number } => Boolean(item.page))

    if (queue.length === 0) return

    let active = 0
    let cursor = 0

    const pump = (): void => {
      if (generationRef.current !== generation) return

      while (active < 2 && cursor < queue.length) {
        const item = queue[cursor]
        cursor += 1
        if (!item) continue

        const source = {
          path: item.page.path,
          version: `${item.page.modifiedAt}-${item.page.size}`
        }

        active += 1
        void getDisplayImageUrl(source, READER_IMAGE_WIDTH)
          .then(async (url) => {
            if (generationRef.current !== generation) return
            // 只预热最近两页的解码；更远的页保留 blob，翻到时再解码。
            if (item.index <= current + 2) {
              const image = new Image()
              image.src = url
              await image.decode().catch(() => undefined)
            }
          })
          .catch(() => undefined)
          .finally(() => {
            active -= 1
            pump()
          })
      }
    }

    pump()

    return () => {
      if (generationRef.current === generation) {
        generationRef.current += 1
      }
    }
  }, [
    pages,
    current,
    mode,
    settings,
    settings.preloadMode,
    settings.preloadCount,
    settings.memoryBudgetMB,
    totalBytes
  ])
}
