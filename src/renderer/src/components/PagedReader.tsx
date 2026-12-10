import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toImageUrl } from '../api'
import { useDisplayImage } from '../hooks/useDisplayImage'
import { VerticalScrubber } from './VerticalScrubber'
import {
  READER_IMAGE_WIDTH,
  invalidateDisplayImage,
  peekDisplayImageSize,
  peekDisplayImageUrl,
  rememberDisplayImageSize
} from '../utils/display-image'
import type {
  ComicPage,
  FitMode,
  PagedLayout,
  ReadingDirection
} from '@shared/types'

function pageSource(page: ComicPage): { path: string; version: string } {
  return { path: page.path, version: `${page.modifiedAt}-${page.size}` }
}

function computeDisplaySize(
  natural: NaturalSize,
  viewport: NaturalSize,
  fitMode: FitMode,
  zoom: number
): NaturalSize {
  const { width: naturalWidth, height: naturalHeight } = natural
  let baseWidth: number
  let baseHeight: number

  if (fitMode === 'width') {
    baseWidth = Math.min(viewport.width, 1500)
    baseHeight = (naturalHeight / naturalWidth) * baseWidth
  } else if (fitMode === 'height') {
    baseHeight = viewport.height
    baseWidth = (naturalWidth / naturalHeight) * baseHeight
    if (baseWidth > viewport.width) {
      const scale = viewport.width / baseWidth
      baseWidth *= scale
      baseHeight *= scale
    }
  } else {
    const scale = Math.min(
      viewport.width / naturalWidth,
      viewport.height / naturalHeight
    )
    baseWidth = naturalWidth * scale
    baseHeight = naturalHeight * scale
  }

  return {
    width: Math.round(baseWidth * zoom),
    height: Math.round(baseHeight * zoom)
  }
}

interface PagedReaderProps {
  pages: ComicPage[]
  page: number
  direction: ReadingDirection
  fitMode: FitMode
  pagedLayout: PagedLayout
  zoom: number
  onNavigate: (delta: number) => void
  onSeekPage: (page: number) => void
  onToggleUi: () => void
}

interface NaturalSize {
  width: number
  height: number
}

interface DragState {
  pointerId: number
  startX: number
  startY: number
  scrollLeft: number
  scrollTop: number
  moved: boolean
}

interface MatteSlide {
  from: number
  to: number
  fromRight: boolean
  width: number
  height: number
}

interface PageFade {
  from: number
  to: number
  fromWidth: number
  fromHeight: number
  toWidth: number
  toHeight: number
}

interface StripAnimation {
  base: number
  target: number
}

export function PagedReader({
  pages,
  page,
  direction,
  fitMode,
  pagedLayout,
  zoom,
  onNavigate,
  onSeekPage,
  onToggleUi
}: PagedReaderProps): React.JSX.Element {
  const pageData = pages[page]
  const stageRef = useRef<HTMLDivElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const wheelAtRef = useRef(0)
  const dragRef = useRef<DragState | null>(null)
  const suppressClickUntilRef = useRef(0)
  const previousPageRef = useRef(page)
  const animationTimerRef = useRef<number | null>(null)

  const [matteSlide, setMatteSlide] = useState<MatteSlide | null>(null)
  const [fade, setFade] = useState<PageFade | null>(null)
  const [stripPage, setStripPage] = useState(page)
  const [stripAnim, setStripAnim] = useState<StripAnimation | null>(null)
  const [frameSize, setFrameSize] = useState<NaturalSize | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [natural, setNatural] = useState<NaturalSize | null>(null)
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  const [dragging, setDragging] = useState(false)
  const [retryToken, setRetryToken] = useState(0)
  const mainSrc = useDisplayImage(
    pageData ? pageSource(pageData) : null,
    READER_IMAGE_WIDTH,
    true,
    retryToken
  )

  useLayoutEffect(() => {
    setLoaded(false)
    setFailed(false)
    setNatural(null)
    const image = imageRef.current
    if (image?.complete && image.naturalWidth > 0) {
      setLoaded(true)
      setNatural({ width: image.naturalWidth, height: image.naturalHeight })
    }
  }, [pageData?.path])

  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage) return

    const updateViewport = (): void => {
      setViewport({ width: stage.clientWidth, height: stage.clientHeight })
    }
    updateViewport()

    const observer = new ResizeObserver(updateViewport)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [])

  const displaySize = useMemo(() => {
    if (!natural || viewport.width <= 0 || viewport.height <= 0) return null
    return computeDisplaySize(natural, viewport, fitMode, zoom)
  }, [fitMode, natural, viewport, zoom])

  useLayoutEffect(() => {
    if (!displaySize) return
    setFrameSize({ width: displaySize.width, height: displaySize.height })
  }, [displaySize?.height, displaySize?.width])

  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage || !displaySize) return
    stage.scrollLeft = Math.max(0, (stage.scrollWidth - stage.clientWidth) / 2)
    stage.scrollTop = Math.max(0, (stage.scrollHeight - stage.clientHeight) / 2)
  }, [displaySize?.height, displaySize?.width, page])

  useLayoutEffect(() => {
    const previous = previousPageRef.current
    previousPageRef.current = page
    if (previous === page) return

    if (animationTimerRef.current !== null) {
      window.clearTimeout(animationTimerRef.current)
      animationTimerRef.current = null
    }

    const distance = page - previous
    const targetPage = pages[page]
    const targetNatural = targetPage
      ? peekDisplayImageSize(pageSource(targetPage), READER_IMAGE_WIDTH)
      : null
    const targetSize =
      targetNatural && viewport.width > 0 && viewport.height > 0
        ? computeDisplaySize(targetNatural, viewport, fitMode, zoom)
        : null

    const canAnimate =
      Math.abs(distance) === 1 &&
      zoom === 1 &&
      fitMode === 'contain' &&
      frameSize !== null &&
      targetSize !== null

    if (!canAnimate || !targetSize || !frameSize) {
      setMatteSlide(null)
      setFade(null)
      setStripAnim(null)
      setStripPage(page)
      return
    }

    const fromRight = distance > 0 ? direction === 'ltr' : direction === 'rtl'
    const sameFrame =
      Math.abs(targetSize.width - frameSize.width) <= 1 &&
      Math.abs(targetSize.height - frameSize.height) <= 1

    if (!sameFrame) {
      setMatteSlide(null)
      setStripAnim(null)
      setStripPage(page)
      setFade({
        from: previous,
        to: page,
        fromWidth: frameSize.width,
        fromHeight: frameSize.height,
        toWidth: targetSize.width,
        toHeight: targetSize.height
      })
      animationTimerRef.current = window.setTimeout(() => {
        animationTimerRef.current = null
        setFade(null)
      }, 220)
      return
    }

    setFade(null)
    if (pagedLayout === 'adjacent') {
      setMatteSlide(null)
      setStripPage(previous)
      setStripAnim({ base: previous, target: page })
      animationTimerRef.current = window.setTimeout(() => {
        animationTimerRef.current = null
        setStripPage(page)
        setStripAnim(null)
      }, 250)
    } else {
      setStripAnim(null)
      setStripPage(page)
      setMatteSlide({
        from: previous,
        to: page,
        fromRight,
        width: targetSize.width,
        height: targetSize.height
      })
      animationTimerRef.current = window.setTimeout(() => {
        animationTimerRef.current = null
        setMatteSlide(null)
      }, 250)
    }

    return () => {
      if (animationTimerRef.current !== null) {
        window.clearTimeout(animationTimerRef.current)
        animationTimerRef.current = null
      }
    }
    // 只在页码变化时启动一次过渡；自然尺寸等变化不重置动画。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page])

  if (!pageData) {
    return (
      <div className="paged-stage">
        <div className="page-error">
          <p>页面不存在</p>
        </div>
      </div>
    )
  }

  const adjacentMode =
    pagedLayout === 'adjacent' &&
    zoom === 1 &&
    fitMode === 'contain' &&
    frameSize !== null &&
    !fade &&
    !matteSlide

  const hideMainImage = Boolean(matteSlide) || Boolean(fade) || adjacentMode
  const canPan = Boolean(
    !adjacentMode &&
      !matteSlide &&
      !fade &&
      displaySize &&
      (displaySize.width > viewport.width + 1 ||
        displaySize.height > viewport.height + 1)
  )

  const handleClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (performance.now() < suppressClickUntilRef.current) {
      suppressClickUntilRef.current = 0
      return
    }

    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = (event.clientX - rect.left) / rect.width

    if (ratio < 0.32) {
      onNavigate(direction === 'ltr' ? -1 : 1)
    } else if (ratio > 0.68) {
      onNavigate(direction === 'ltr' ? 1 : -1)
    } else {
      onToggleUi()
    }
  }

  const handleWheel = (event: React.WheelEvent<HTMLDivElement>): void => {
    if (event.ctrlKey) return
    if (zoom > 1 && !adjacentMode) return
    const stage = stageRef.current
    if (
      !adjacentMode &&
      stage &&
      (stage.scrollWidth > stage.clientWidth + 1 ||
        stage.scrollHeight > stage.clientHeight + 1)
    ) {
      return
    }

    const delta =
      Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
    if (Math.abs(delta) < 12) return

    const now = performance.now()
    if (now - wheelAtRef.current < 340) return
    wheelAtRef.current = now
    onNavigate(delta > 0 ? 1 : -1)
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (adjacentMode || matteSlide || event.button !== 0) return
    const stage = stageRef.current
    if (!stage) return
    if (
      stage.scrollWidth <= stage.clientWidth + 1 &&
      stage.scrollHeight <= stage.clientHeight + 1
    ) {
      return
    }

    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: stage.scrollLeft,
      scrollTop: stage.scrollTop,
      moved: false
    }
    stage.setPointerCapture(event.pointerId)
    setDragging(true)
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    const stage = stageRef.current
    if (!drag || !stage) return

    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      drag.moved = true
    }
    stage.scrollLeft = drag.scrollLeft - dx
    stage.scrollTop = drag.scrollTop - dy
  }

  const endDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag) return
    const stage = stageRef.current
    if (stage?.hasPointerCapture(drag.pointerId)) {
      stage.releasePointerCapture(drag.pointerId)
    }
    if (drag.moved) {
      suppressClickUntilRef.current = performance.now() + 250
    }
    dragRef.current = null
    setDragging(false)
  }

  const retry = (): void => {
    if (!pageData) return
    invalidateDisplayImage(pageSource(pageData), READER_IMAGE_WIDTH)
    setLoaded(false)
    setFailed(false)
    setNatural(null)
    setRetryToken((token) => token + 1)
  }

  const cachedPageSrc = (page: ComicPage): string =>
    peekDisplayImageUrl(pageSource(page), READER_IMAGE_WIDTH) ??
    toImageUrl(page.path, `${page.modifiedAt}-${page.size}`)

  let stripView: React.JSX.Element | null = null
  if (adjacentMode && frameSize) {
    const base = stripAnim ? stripAnim.base : stripPage
    const pageWidth = frameSize.width
    const pageHeight = frameSize.height
    const neighbors = Math.min(
      6,
      Math.max(2, Math.ceil(viewport.width / 2 / pageWidth) + 1)
    )
    const start = Math.max(0, base - neighbors)
    const end = Math.min(pages.length - 1, base + neighbors)

    const indices: number[] = []
    if (direction === 'ltr') {
      for (let index = start; index <= end; index += 1) indices.push(index)
    } else {
      for (let index = end; index >= start; index -= 1) indices.push(index)
    }

    const baseRow = indices.indexOf(base)
    const targetRow = stripAnim ? indices.indexOf(stripAnim.target) : baseRow
    const restX = viewport.width / 2 - (baseRow * pageWidth + pageWidth / 2)
    const endX = viewport.width / 2 - (targetRow * pageWidth + pageWidth / 2)

    stripView = (
      <div
        className={`page-strip ${stripAnim ? 'is-shifting' : ''}`}
        style={
          {
            '--strip-rest-x': `${restX}px`,
            '--strip-end-x': `${endX}px`
          } as React.CSSProperties
        }
      >
        {indices.map((index) => {
          const stripPageData = pages[index]
          return (
            <div
              className="page-strip-cell"
              key={stripPageData.path}
              style={{ width: `${pageWidth}px`, height: `${pageHeight}px` }}
            >
              <StripPageImage page={stripPageData} />
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <>
      <div
        ref={stageRef}
      className={`paged-stage ${canPan ? 'is-pannable' : ''} ${dragging ? 'is-dragging' : ''} ${adjacentMode ? 'adjacent-mode' : ''}`}
      onClick={handleClick}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {mainSrc && (
        <img
          key={page}
          ref={imageRef}
          className={`page-image ${loaded ? 'is-loaded' : ''} ${failed ? 'is-failed' : ''} ${hideMainImage ? 'is-slide-hidden' : ''}`}
          src={mainSrc}
          alt={`第 ${page + 1} 页：${pageData.name}`}
          draggable={false}
          style={
            displaySize
              ? {
                  width: `${displaySize.width}px`,
                  height: `${displaySize.height}px`,
                  maxWidth: 'none',
                  maxHeight: 'none'
                }
              : { visibility: 'hidden' }
          }
          onLoad={(event) => {
            const image = event.currentTarget
            setLoaded(true)
            setFailed(false)
            if (image.naturalWidth > 0 && image.naturalHeight > 0) {
              setNatural({
                width: image.naturalWidth,
                height: image.naturalHeight
              })
              rememberDisplayImageSize(
                pageSource(pageData),
                READER_IMAGE_WIDTH,
                { width: image.naturalWidth, height: image.naturalHeight }
              )
            }
          }}
          onError={() => {
            setFailed(true)
            setLoaded(false)
          }}
        />
      )}

      {stripView}

      {matteSlide && pages[matteSlide.from] && pages[matteSlide.to] && (
        <div
          className="page-slide-window"
          style={{ width: `${matteSlide.width}px`, height: `${matteSlide.height}px` }}
        >
          <div
            className={`page-slide outgoing ${matteSlide.fromRight ? 'to-left' : 'to-right'}`}
            style={
              {
                '--slide-distance': `${matteSlide.width}px`
              } as React.CSSProperties
            }
          >
            <img
              src={cachedPageSrc(pages[matteSlide.from])}
              alt=""
              draggable={false}
            />
          </div>
          <div
            className={`page-slide incoming ${matteSlide.fromRight ? 'from-right' : 'from-left'}`}
            style={
              {
                '--slide-distance': `${matteSlide.width}px`
              } as React.CSSProperties
            }
          >
            <img
              src={cachedPageSrc(pages[matteSlide.to])}
              alt=""
              draggable={false}
            />
          </div>
        </div>
      )}

      {fade && pages[fade.from] && pages[fade.to] && (
        <div className="page-fade-layer">
          <img
            className="page-fade-image page-fade-out"
            src={cachedPageSrc(pages[fade.from])}
            alt=""
            draggable={false}
            style={{ width: `${fade.fromWidth}px`, height: `${fade.fromHeight}px` }}
          />
          <img
            className="page-fade-image page-fade-in"
            src={cachedPageSrc(pages[fade.to])}
            alt=""
            draggable={false}
            style={{ width: `${fade.toWidth}px`, height: `${fade.toHeight}px` }}
          />
        </div>
      )}

      {!hideMainImage && (!loaded || !displaySize) && !failed && (
        <div className="page-loading">
          <span className="spinner" />
        </div>
      )}

      {!hideMainImage && failed && (
        <div className="page-error">
          <p>无法加载图片</p>
          <span>{pageData.name}</span>
          <button className="ghost-button" onClick={retry} type="button">
            重试
          </button>
        </div>
      )}
    </div>

      {pages.length > 1 && (
        <VerticalScrubber
          value={page / (pages.length - 1)}
          thumbRatio={1 / pages.length}
          onSeek={(value) => onSeekPage(Math.round(value * (pages.length - 1)))}
          label="快速翻页"
        />
      )}
    </>
  )
}

function StripPageImage({ page }: { page: ComicPage }): React.JSX.Element | null {
  const src = useDisplayImage(pageSource(page), READER_IMAGE_WIDTH)
  if (!src) return null
  return <img src={src} alt="" draggable={false} />
}
