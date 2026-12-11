import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject
} from 'react'
import { useDisplayImage } from '../hooks/useDisplayImage'
import {
  READER_IMAGE_WIDTH,
  peekDisplayImageSize,
  rememberDisplayImageSize
} from '../utils/display-image'
import type { ComicPage } from '@shared/types'
import { clamp } from '../utils/format'

function pageSource(page: ComicPage): { path: string; version: string } {
  return { path: page.path, version: `${page.modifiedAt}-${page.size}` }
}

interface ScrollReaderProps {
  pages: ComicPage[]
  initialPage: number
  initialRatio?: number
  jumpPage: number
  jumpToken: number
  zoom: number
  onVisiblePage: (index: number, ratio: number) => void
  onToggleUi: () => void
}

export interface ScrollReaderHandle {
  scrollByViewport: (direction: 1 | -1) => void
  scrollToEdge: (edge: 'top' | 'bottom') => void
  prepareZoom: () => void
}

export const ScrollReader = forwardRef<ScrollReaderHandle, ScrollReaderProps>(
  function ScrollReader(
    {
      pages,
      initialPage,
      initialRatio,
      jumpPage,
      jumpToken,
      zoom,
      onVisiblePage,
      onToggleUi
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement>(null)
    const contentRef = useRef<HTMLDivElement>(null)
    const pageRefs = useRef<Array<HTMLDivElement | null>>([])
    const visibleIndexRef = useRef(initialPage)
    const lastReportRef = useRef(0)
    const scrollFrameRef = useRef<number | null>(null)
    const restoredRef = useRef(false)
    const zoomAnchorRef = useRef<{ index: number; ratio: number } | null>(null)
    const [firstAspect, setFirstAspect] = useState<number | null>(null)
    const [containerWidth, setContainerWidth] = useState(0)
    const [nearPages, setNearPages] = useState<Set<number>>(
      () => new Set([initialPage])
    )
    const [loadedPages, setLoadedPages] = useState<Set<number>>(() => new Set())

    const report = useCallback(
      (index: number, force = false): void => {
        const container = containerRef.current
        if (!container) return
        const now = performance.now()
        if (!force && now - lastReportRef.current < 180) return
        lastReportRef.current = now
        const maxScroll = Math.max(1, container.scrollHeight - container.clientHeight)
        const ratio = clamp(container.scrollTop / maxScroll, 0, 1)
        onVisiblePage(index, ratio)
      },
      [onVisiblePage]
    )

    const captureZoomAnchor = useCallback((): void => {
      const container = containerRef.current
      if (!container) return

      const centerY = container.scrollTop + container.clientHeight / 2
      let index = -1

      for (let cursor = 0; cursor < pageRefs.current.length; cursor += 1) {
        const element = pageRefs.current[cursor]
        if (!element) continue
        if (element.offsetTop <= centerY && element.offsetTop + element.offsetHeight >= centerY) {
          index = cursor
          break
        }
      }

      if (index < 0) index = visibleIndexRef.current
      const element = pageRefs.current[index]
      if (!element || element.offsetHeight <= 0) return

      zoomAnchorRef.current = {
        index,
        ratio: clamp((centerY - element.offsetTop) / element.offsetHeight, 0, 1)
      }
    }, [])

    useEffect(() => {
      const container = containerRef.current
      if (!container) return

      const updateWidth = (): void => {
        setContainerWidth(container.clientWidth)
      }
      updateWidth()

      const observer = new ResizeObserver(updateWidth)
      observer.observe(container)
      return () => observer.disconnect()
    }, [])

    useEffect(() => {
      const fallback = window.setTimeout(() => {
        setFirstAspect((current) => current ?? 0.7)
      }, 2500)
      return () => window.clearTimeout(fallback)
    }, [])

    useEffect(() => {
      const container = containerRef.current
      if (!container) return

      const observer = new IntersectionObserver(
        (entries) => {
          let best: IntersectionObserverEntry | null = null
          for (const entry of entries) {
            if (!entry.isIntersecting) continue
            if (!best || entry.intersectionRatio > best.intersectionRatio) {
              best = entry
            }
          }
          if (!best) return
          const index = Number((best.target as HTMLElement).dataset.index)
          if (!Number.isFinite(index)) return
          visibleIndexRef.current = index
          report(index, true)
        },
        {
          root: container,
          rootMargin: '-45% 0px -45% 0px',
          threshold: [0, 0.01]
        }
      )

      for (const element of pageRefs.current) {
        if (element) observer.observe(element)
      }

      return () => observer.disconnect()
    }, [pages, report])

    useEffect(() => {
      const container = containerRef.current
      if (!container) return

      const observer = new IntersectionObserver(
        (entries) => {
          setNearPages((current) => {
            let changed = false
            const next = new Set(current)
            for (const entry of entries) {
              if (!entry.isIntersecting) continue
              const index = Number((entry.target as HTMLElement).dataset.index)
              if (Number.isFinite(index) && !next.has(index)) {
                next.add(index)
                changed = true
              }
            }
            return changed ? next : current
          })
        },
        { root: container, rootMargin: '150% 0px', threshold: 0 }
      )

      for (const element of pageRefs.current) {
        if (element) observer.observe(element)
      }

      return () => observer.disconnect()
    }, [pages])

    useEffect(() => {
      if (restoredRef.current || firstAspect === null) return
      const container = containerRef.current
      if (!container) return
      restoredRef.current = true

      const frame = requestAnimationFrame(() => {
        if (initialRatio !== undefined && initialRatio > 0) {
          const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight)
          container.scrollTop = initialRatio * maxScroll
        } else if (initialPage > 0) {
          const element = pageRefs.current[initialPage]
          if (element) container.scrollTop = Math.max(0, element.offsetTop - 12)
        }
        visibleIndexRef.current = initialPage
        report(initialPage, true)
      })

      return () => cancelAnimationFrame(frame)
    }, [firstAspect, initialPage, initialRatio, report])

    useEffect(() => {
      if (jumpToken <= 0) return
      const container = containerRef.current
      const element = pageRefs.current[jumpPage]
      if (!container || !element) return
      container.scrollTo({ top: Math.max(0, element.offsetTop - 12), behavior: 'auto' })
      visibleIndexRef.current = jumpPage
      report(jumpPage, true)
    }, [jumpPage, jumpToken, report])

    useLayoutEffect(() => {
      const anchor = zoomAnchorRef.current
      if (!anchor) return

      const container = containerRef.current
      const element = pageRefs.current[anchor.index]
      if (!container || !element) return

      const targetCenter = element.offsetTop + element.offsetHeight * anchor.ratio
      container.scrollTop = Math.max(0, targetCenter - container.clientHeight / 2)

      if (element.offsetWidth > container.clientWidth) {
        container.scrollLeft = Math.max(
          0,
          element.offsetLeft + (element.offsetWidth - container.clientWidth) / 2
        )
      } else {
        container.scrollLeft = 0
      }

      visibleIndexRef.current = anchor.index
      zoomAnchorRef.current = null
      report(anchor.index, true)
    }, [zoom, report])

    useEffect(() => {
      return () => {
        if (scrollFrameRef.current !== null) {
          cancelAnimationFrame(scrollFrameRef.current)
        }
      }
    }, [])

    const handleScroll = (): void => {
      if (scrollFrameRef.current !== null) return
      scrollFrameRef.current = requestAnimationFrame(() => {
        scrollFrameRef.current = null
        report(visibleIndexRef.current)
      })
    }

    useImperativeHandle(
      ref,
      () => ({
        scrollByViewport: (direction: 1 | -1) => {
          const container = containerRef.current
          if (!container) return
          container.scrollBy({
            top: direction * container.clientHeight * 0.9,
            behavior: 'smooth'
          })
        },
        scrollToEdge: (edge: 'top' | 'bottom') => {
          const container = containerRef.current
          if (!container) return
          container.scrollTo({
            top: edge === 'top' ? 0 : container.scrollHeight,
            behavior: 'smooth'
          })
        },
        prepareZoom: captureZoomAnchor
      }),
      [captureZoomAnchor]
    )

    // 每页用自己的宽高比占位；图片加载完成后撤掉 minHeight，避免矮页留下大片黑边。
    const placeholderHeightFor = (index: number): string | undefined => {
      if (loadedPages.has(index)) return undefined
      const page = pages[index]
      const size = page
        ? peekDisplayImageSize(pageSource(page), READER_IMAGE_WIDTH)
        : null
      const aspect =
        size && size.width > 0 && size.height > 0
          ? size.width / size.height
          : firstAspect
      if (!aspect || aspect <= 0 || containerWidth <= 0) return '72vh'
      return `${(Math.min(containerWidth, 900) * zoom) / aspect}px`
    }

    const handlePageLoaded = (index: number, image: HTMLImageElement): void => {
      const page = pages[index]
      if (page && image.naturalWidth > 0 && image.naturalHeight > 0) {
        rememberDisplayImageSize(pageSource(page), READER_IMAGE_WIDTH, {
          width: image.naturalWidth,
          height: image.naturalHeight
        })
        if (index === initialPage) {
          setFirstAspect(image.naturalWidth / image.naturalHeight)
        }
      }
      setLoadedPages((current) => {
        if (current.has(index)) return current
        const next = new Set(current)
        next.add(index)
        return next
      })
    }

    return (
      <>
        <div
          className="scroll-reader"
          ref={containerRef}
          onScroll={handleScroll}
          onClick={onToggleUi}
        >
          <div className="scroll-reader-content" ref={contentRef}>
            {pages.map((page, index) => (
              <div
                className="scroll-page"
                key={page.path}
                data-index={index}
                ref={(element) => {
                  pageRefs.current[index] = element
                }}
                style={{
                  minHeight: placeholderHeightFor(index),
                  width: `${zoom * 100}%`,
                  maxWidth: `${900 * zoom}px`
                }}
              >
                <ScrollPageImage
                  page={page}
                  index={index}
                  enabled={nearPages.has(index)}
                  onLoaded={handlePageLoaded}
                />
              </div>
            ))}
          </div>
        </div>
        <ScrollPageScrubber containerRef={containerRef} contentRef={contentRef} />
      </>
    )
  }
)

function ScrollPageImage({
  page,
  index,
  enabled,
  onLoaded
}: {
  page: ComicPage
  index: number
  enabled: boolean
  onLoaded?: (index: number, image: HTMLImageElement) => void
}): React.JSX.Element | null {
  const src = useDisplayImage(pageSource(page), READER_IMAGE_WIDTH, enabled)

  if (!src) return null

  return (
    <img
      src={src}
      alt={`第 ${index + 1} 页：${page.name}`}
      loading="lazy"
      decoding="async"
      draggable={false}
      onLoad={
        onLoaded ? (event) => onLoaded(index, event.currentTarget) : undefined
      }
    />
  )
}

function ScrollPageScrubber({
  containerRef,
  contentRef
}: {
  containerRef: RefObject<HTMLDivElement | null>
  contentRef: RefObject<HTMLDivElement | null>
}): React.JSX.Element {
  const trackRef = useRef<HTMLDivElement>(null)
  const [metrics, setMetrics] = useState({ ratio: 0, thumb: 1, trackHeight: 0 })
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{
    pointerId: number
    startY: number
    startScrollTop: number
  } | null>(null)

  useEffect(() => {
    const container = containerRef.current
    const content = contentRef.current
    const track = trackRef.current
    if (!container || !content || !track) return

    let frame = 0
    const update = (): void => {
      frame = 0
      const maxScroll = Math.max(1, container.scrollHeight - container.clientHeight)
      const ratio = clamp(container.scrollTop / maxScroll, 0, 1)
      const thumb = clamp(
        container.clientHeight / Math.max(1, container.scrollHeight),
        0.08,
        1
      )
      setMetrics({ ratio, thumb, trackHeight: track.clientHeight })
    }
    const schedule = (): void => {
      if (frame) return
      frame = requestAnimationFrame(update)
    }

    update()
    container.addEventListener('scroll', schedule, { passive: true })
    const observer = new ResizeObserver(schedule)
    observer.observe(container)
    observer.observe(content)
    observer.observe(track)

    return () => {
      if (frame) cancelAnimationFrame(frame)
      container.removeEventListener('scroll', schedule)
      observer.disconnect()
    }
  }, [containerRef, contentRef])

  const trackHeight = metrics.trackHeight
  const thumbHeight = Math.max(
    1,
    Math.min(trackHeight || 48, Math.max(48, trackHeight * metrics.thumb))
  )
  const travel = Math.max(1, trackHeight - thumbHeight)
  const thumbTop = metrics.ratio * travel

  const seekFromPointer = (clientY: number, track: HTMLDivElement): void => {
    const container = containerRef.current
    if (!container) return
    const rect = track.getBoundingClientRect()
    const height = Math.max(
      1,
      Math.min(rect.height || 48, Math.max(48, rect.height * metrics.thumb))
    )
    const maxTop = Math.max(1, rect.height - height)
    const ratio = clamp((clientY - rect.top - height / 2) / maxTop, 0, 1)
    container.scrollTop =
      ratio * Math.max(0, container.scrollHeight - container.clientHeight)
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    const container = containerRef.current
    const track = trackRef.current
    if (!container || !track) return

    event.preventDefault()
    const rect = track.getBoundingClientRect()
    const height = Math.max(
      1,
      Math.min(rect.height || 48, Math.max(48, rect.height * metrics.thumb))
    )
    const maxTop = Math.max(1, rect.height - height)
    const thumbTopNow = metrics.ratio * maxTop
    const localY = event.clientY - rect.top
    const onThumb = localY >= thumbTopNow && localY <= thumbTopNow + height

    if (!onThumb) seekFromPointer(event.clientY, track)

    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startScrollTop: container.scrollTop
    }
    track.setPointerCapture(event.pointerId)
    setDragging(true)
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    const container = containerRef.current
    const track = trackRef.current
    if (!drag || !container || !track) return

    const rect = track.getBoundingClientRect()
    const height = Math.max(
      1,
      Math.min(rect.height || 48, Math.max(48, rect.height * metrics.thumb))
    )
    const maxTop = Math.max(1, rect.height - height)
    const delta = event.clientY - drag.startY
    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight)
    container.scrollTop = clamp(
      drag.startScrollTop + (delta / maxTop) * maxScroll,
      0,
      maxScroll
    )
  }

  const endDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag) return
    const track = trackRef.current
    if (track?.hasPointerCapture(drag.pointerId)) {
      track.releasePointerCapture(drag.pointerId)
    }
    dragRef.current = null
    setDragging(false)
  }

  return (
    <div
      ref={trackRef}
      className={`scroll-scrubber ${dragging ? 'is-dragging' : ''}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      role="scrollbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(metrics.ratio * 100)}
    >
      <div className="scroll-scrubber-rail" />
      <div
        className="scroll-scrubber-thumb"
        style={{ height: `${thumbHeight}px`, transform: `translate(-50%, ${thumbTop}px)` }}
      />
    </div>
  )
}
