import { useEffect, useState } from 'react'
import { toImageUrl } from '@shared/image-url'
import {
  getDisplayImageUrl,
  peekDisplayImageUrl,
  type ImageSource
} from '../utils/display-image'

/**
 * 读取降采样后的显示图。缓存是模块级的，组件重新挂载时不会重新读原图。
 * enabled 用于书架卡片和滚动模式的懒加载；reloadKey 用于失败重试。
 */
export function useDisplayImage(
  source: ImageSource | null | undefined,
  maxWidth: number,
  enabled = true,
  reloadKey = 0,
  defer = false
): string | null {
  const [src, setSrc] = useState<string | null>(() =>
    source && enabled && !defer ? peekDisplayImageUrl(source, maxWidth) : null
  )

  useEffect(() => {
    if (!source || !enabled) return

    const cached = peekDisplayImageUrl(source, maxWidth)
    if (cached) {
      setSrc(cached)
      return
    }

    if (defer) return

    let alive = true
    setSrc(null)
    void getDisplayImageUrl(source, maxWidth)
      .then((url) => {
        if (alive) setSrc(url)
      })
      .catch(() => {
        // 缩略图失败时回退到原图，至少还能显示。
        if (alive) setSrc(toImageUrl(source.path, source.version))
      })

    return () => {
      alive = false
    }
  }, [source?.path, source?.version, maxWidth, enabled, defer, reloadKey])

  return src
}
