import { net, protocol } from 'electron'
import { extname, isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import { IMAGE_SCHEME, parseImageUrl } from '@shared/image-url'
import { getLibraryRoots, isImageFile, isPathInsideAny } from './scanner'
import type { Stores } from './store'

const CONTENT_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jfif': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp'
}

export function registerImageProtocol(stores: Stores): void {
  protocol.handle(IMAGE_SCHEME, async (request) => {
    const filePath = parseImageUrl(request.url)
    if (!filePath || !isAbsolute(filePath)) {
      return new Response('Bad request', { status: 400 })
    }

    const roots = getLibraryRoots(stores.settings.get())
    if (!isPathInsideAny(roots, filePath)) {
      return new Response('Forbidden', { status: 403 })
    }

    if (!isImageFile(filePath)) {
      return new Response('Unsupported file type', { status: 415 })
    }

    if (process.env.MANGASHELF_IMAGE_LOG) {
      console.log(`[image] ${filePath}`)
    }

    try {
      const response = await net.fetch(pathToFileURL(filePath).toString())
      if (!response.ok) {
        return new Response('Not found', { status: 404 })
      }

      const headers = new Headers(response.headers)
      headers.set('cache-control', 'public, max-age=31536000, immutable')
      headers.set('access-control-allow-origin', '*')
      if (!headers.has('content-type')) {
        const contentType = CONTENT_TYPES[extname(filePath).toLowerCase()]
        if (contentType) headers.set('content-type', contentType)
      }

      const body = response.body ?? (await response.arrayBuffer())
      return new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}
