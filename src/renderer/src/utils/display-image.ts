import { toImageUrl } from '@shared/image-url'

export const COVER_IMAGE_WIDTH = 480
export const READER_IMAGE_WIDTH = 2048

export interface ImageSource {
  path: string
  version: string | number
}

export interface ImageSize {
  width: number
  height: number
}

const pending = new Map<string, Promise<string>>()
const resolved = new Map<string, string>()
const sizes = new Map<string, ImageSize>()

function keyOf(source: ImageSource, maxWidth: number): string {
  return `${maxWidth}|${source.path}|${source.version}`
}

function isGif(filePath: string): boolean {
  return filePath.toLowerCase().endsWith('.gif')
}

export function peekDisplayImageUrl(
  source: ImageSource | null | undefined,
  maxWidth: number
): string | null {
  if (!source) return null
  return resolved.get(keyOf(source, maxWidth)) ?? null
}

export function peekDisplayImageSize(
  source: ImageSource | null | undefined,
  maxWidth: number
): ImageSize | null {
  if (!source) return null
  return sizes.get(keyOf(source, maxWidth)) ?? null
}

export function rememberDisplayImageSize(
  source: ImageSource,
  maxWidth: number,
  size: ImageSize
): void {
  if (size.width > 0 && size.height > 0) {
    sizes.set(keyOf(source, maxWidth), size)
  }
}

export function invalidateDisplayImage(source: ImageSource, maxWidth: number): void {
  const key = keyOf(source, maxWidth)
  pending.delete(key)
  sizes.delete(key)
  const url = resolved.get(key)
  if (url) {
    resolved.delete(key)
    URL.revokeObjectURL(url)
  }
}

export function getDisplayImageUrl(source: ImageSource, maxWidth: number): Promise<string> {
  const key = keyOf(source, maxWidth)
  const ready = resolved.get(key)
  if (ready) return Promise.resolve(ready)

  const inFlight = pending.get(key)
  if (inFlight) return inFlight

  const task = loadDisplayImage(source, maxWidth)
    .then((loaded) => {
      if (loaded.size) sizes.set(key, loaded.size)
      resolved.set(key, loaded.url)
      pending.delete(key)
      return loaded.url
    })
    .catch((error) => {
      pending.delete(key)
      throw error
    })

  pending.set(key, task)
  return task
}

interface LoadedDisplayImage {
  url: string
  size?: ImageSize
}

/**
 * 把原图降采样成显示用的 WebP blob。
 * 高分辨率漫画（10–20 MB）直接交给 <img> 会解码出几百 MB 的位图，
 * 这里在 createImageBitmap 阶段就缩到目标宽度，避免整本预加载时爆内存。
 */
async function loadDisplayImage(
  source: ImageSource,
  maxWidth: number
): Promise<LoadedDisplayImage> {
  // GIF 保留原图，避免把动图变成第一帧。
  if (isGif(source.path)) {
    return { url: toImageUrl(source.path, source.version) }
  }

  const response = await fetch(toImageUrl(source.path, source.version))
  if (!response.ok) {
    throw new Error(`图片读取失败: ${response.status}`)
  }

  const blob = await response.blob()
  const bitmap = await createImageBitmap(blob, {
    resizeWidth: maxWidth,
    resizeQuality: 'high',
    imageOrientation: 'from-image'
  })

  try {
    const size = { width: bitmap.width, height: bitmap.height }
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('无法创建图片画布')
    context.drawImage(bitmap, 0, 0)

    const output = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (value) => (value ? resolve(value) : reject(new Error('图片缩略图生成失败'))),
        'image/webp',
        0.9
      )
    })

    return { url: URL.createObjectURL(output), size }
  } finally {
    bitmap.close()
  }
}
