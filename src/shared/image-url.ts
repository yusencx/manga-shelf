export const IMAGE_SCHEME = 'comic'
export const IMAGE_HOST = 'local'

/** 把本地绝对路径转换成渲染进程可访问的图片 URL。version 用于缓存失效。 */
export function toImageUrl(filePath: string, version?: string | number): string {
  const base = `${IMAGE_SCHEME}://${IMAGE_HOST}/${encodeURIComponent(filePath)}`
  if (version === undefined) return base
  return `${base}?v=${encodeURIComponent(String(version))}`
}

/** 从自定义协议 URL 还原本地绝对路径。 */
export function parseImageUrl(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl)
    if (url.protocol !== `${IMAGE_SCHEME}:` || url.host !== IMAGE_HOST) return null
    const filePath = decodeURIComponent(url.pathname.replace(/^\//, ''))
    return filePath || null
  } catch {
    return null
  }
}
