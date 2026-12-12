import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  ComicDetail,
  FitMode,
  ReadingDirection,
  ReadingMode,
  ReadingProgress,
  Settings
} from '@shared/types'
import { api } from '../api'
import { usePagePreloader } from '../hooks/usePagePreloader'
import { clamp } from '../utils/format'
import { Icon } from './Icon'
import { PagedReader } from './PagedReader'
import { ScrollReader, type ScrollReaderHandle } from './ScrollReader'

interface ReaderProps {
  detail: ComicDetail
  settings: Settings
  initialProgress?: ReadingProgress
  hasNext: boolean
  hasPrevious: boolean
  nextLoading: boolean
  onZoomChange: (zoom: { paged: number; scroll: number }) => void
  onSettingsChange: (patch: Partial<Settings>) => void
  onNext: (progress: ReadingProgress) => void
  onPrevious: (progress: ReadingProgress) => void
  onClose: (progress: ReadingProgress) => void
}

const FIT_ORDER: FitMode[] = ['contain', 'width', 'height']

const ZOOM_MIN = 0.25
const ZOOM_MAX = 2
const ZOOM_STEP = 0.05
const ZOOM_PERCENT_MIN = ZOOM_MIN * 100
const ZOOM_PERCENT_MAX = ZOOM_MAX * 100
const ZOOM_PERCENT_BASE = 100

// 顶部横幅高 52px、底部 48px；各留 4px 容错。
const CHROME_HOVER_TOP = 56
const CHROME_HOVER_BOTTOM = 52

function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value * 100) / 100))
}

/** 100% 对应滑条中点，左半边 25%–100%，右半边 100%–200%。 */
function percentToSlider(percent: number): number {
  const clamped = Math.min(ZOOM_PERCENT_MAX, Math.max(ZOOM_PERCENT_MIN, percent))
  if (clamped <= ZOOM_PERCENT_BASE) {
    return (
      ((clamped - ZOOM_PERCENT_BASE) / (ZOOM_PERCENT_BASE - ZOOM_PERCENT_MIN)) * 100
    )
  }
  return (
    ((clamped - ZOOM_PERCENT_BASE) / (ZOOM_PERCENT_MAX - ZOOM_PERCENT_BASE)) * 100
  )
}

function sliderToPercent(value: number): number {
  if (value <= 0) {
    return (
      ZOOM_PERCENT_BASE +
      (value / 100) * (ZOOM_PERCENT_BASE - ZOOM_PERCENT_MIN)
    )
  }
  return (
    ZOOM_PERCENT_BASE + (value / 100) * (ZOOM_PERCENT_MAX - ZOOM_PERCENT_BASE)
  )
}

const FIT_LABELS: Record<FitMode, string> = {
  contain: '适应页面',
  width: '适应宽度',
  height: '适应高度'
}

export function Reader({
  detail,
  settings,
  initialProgress,
  hasNext,
  hasPrevious,
  nextLoading,
  onZoomChange,
  onSettingsChange,
  onNext,
  onPrevious,
  onClose
}: ReaderProps): React.JSX.Element {
  const total = detail.pages.length
  const savedPage = clamp(initialProgress?.page ?? 0, 0, Math.max(0, total - 1))
  const initialPagedZoom = clampZoom(settings.pagedZoom ?? 1)
  const initialScrollZoom = clampZoom(settings.scrollZoom ?? 1)

  const [mode, setMode] = useState<ReadingMode>(settings.defaultMode)
  const [direction, setDirection] = useState<ReadingDirection>(settings.direction)
  const [fitMode, setFitMode] = useState<FitMode>(settings.fitMode)
  const [page, setPage] = useState(savedPage)
  const [scrollStart, setScrollStart] = useState<{ page: number; pageRatio?: number }>({
    page: savedPage,
    pageRatio: settings.defaultMode === 'scroll' ? initialProgress?.pageRatio : undefined
  })
  const [jumpPage, setJumpPage] = useState(savedPage)
  const [jumpToken, setJumpToken] = useState(0)
  const [uiVisible, setUiVisible] = useState(true)
  const [fullscreen, setFullscreen] = useState(false)
  const [zoom, setZoom] = useState(
    settings.defaultMode === 'paged' ? initialPagedZoom : initialScrollZoom
  )
  const keyboardScrollStep = clamp(settings.keyboardScrollStep ?? 0.3, 0.05, 0.9)
  const keyboardScrollSpeed = clamp(settings.keyboardScrollSpeed ?? 1, 0.2, 2)

  const rootRef = useRef<HTMLDivElement>(null)
  const zoomByModeRef = useRef({ paged: initialPagedZoom, scroll: initialScrollZoom })
  const scrollRef = useRef<ScrollReaderHandle>(null)
  const hideTimerRef = useRef<number | undefined>(undefined)
  const pointerInChromeRef = useRef(false)
  const wheelZoomAtRef = useRef(0)
  const zoomSaveTimerRef = useRef<number | undefined>(undefined)
  const scrollRatioRef = useRef(initialProgress?.ratio ?? 0)
  const scrollPageRatioRef = useRef(initialProgress?.pageRatio ?? 0)
  const progressRef = useRef<ReadingProgress>({
    page: savedPage,
    total,
    ratio: initialProgress?.ratio ?? 0,
    pageRatio: initialProgress?.pageRatio ?? 0,
    updatedAt: Date.now()
  })

  const clearHideTimer = useCallback((): void => {
    if (hideTimerRef.current !== undefined) {
      window.clearTimeout(hideTimerRef.current)
      hideTimerRef.current = undefined
    }
  }, [])

  const scheduleHide = useCallback((): void => {
    clearHideTimer()
    hideTimerRef.current = window.setTimeout(() => {
      setUiVisible(false)
    }, 2800)
  }, [clearHideTimer])

  useEffect(() => {
    if (!uiVisible) {
      clearHideTimer()
      return
    }
    if (pointerInChromeRef.current) {
      clearHideTimer()
      return
    }
    scheduleHide()
    return clearHideTimer
  }, [uiVisible, scheduleHide, clearHideTimer])

  useEffect(() => {
    return clearHideTimer
  }, [clearHideTimer])

  const toggleUi = useCallback((): void => {
    setUiVisible((visible) => !visible)
  }, [])

  const buildProgress = useCallback((): ReadingProgress => {
    const ratio =
      mode === 'scroll'
        ? scrollRatioRef.current
        : total > 1
          ? page / (total - 1)
          : 0
    return {
      page,
      total,
      ratio: clamp(ratio, 0, 1),
      pageRatio:
        mode === 'scroll' ? clamp(scrollPageRatioRef.current, 0, 1) : 0,
      updatedAt: Date.now()
    }
  }, [mode, page, total])

  useEffect(() => {
    const progress = buildProgress()
    progressRef.current = progress
    const timer = window.setTimeout(() => {
      void api.saveProgress(detail.summary.folderPath, progress).catch(() => undefined)
    }, 700)
    return () => window.clearTimeout(timer)
  }, [buildProgress, detail.summary.folderPath])

  useEffect(() => {
    return () => {
      void api
        .saveProgress(detail.summary.folderPath, progressRef.current)
        .catch(() => undefined)
    }
  }, [detail.summary.folderPath])

  useEffect(() => {
    const handleBeforeUnload = (): void => {
      void api
        .saveProgress(detail.summary.folderPath, progressRef.current)
        .catch(() => undefined)
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [detail.summary.folderPath])

  const handleVisiblePage = useCallback((index: number, ratio: number, pageRatio: number): void => {
    scrollRatioRef.current = ratio
    scrollPageRatioRef.current = pageRatio
    setPage((current) => (current === index ? current : index))
  }, [])

  const seek = useCallback(
    (index: number): void => {
      const next = clamp(index, 0, Math.max(0, total - 1))
      setPage(next)
      if (mode === 'scroll') {
        setJumpPage(next)
        setJumpToken((token) => token + 1)
      }
    },
    [mode, total]
  )

  const navigate = useCallback(
    (delta: number): void => {
      if (mode === 'paged') {
        seek(page + delta)
      } else {
        scrollRef.current?.scrollByViewport(delta > 0 ? 1 : -1)
      }
    },
    [mode, page, seek]
  )

  const changeMode = useCallback(
    (next: ReadingMode): void => {
      if (next === mode) return
      if (next === 'scroll') {
        setScrollStart({ page, pageRatio: scrollPageRatioRef.current })
      }
      setMode(next)
      setZoom(zoomByModeRef.current[next])
      onSettingsChange({ defaultMode: next })
    },
    [mode, onSettingsChange, page]
  )

  const cycleFit = useCallback((): void => {
    const index = FIT_ORDER.indexOf(fitMode)
    const next = FIT_ORDER[(index + 1) % FIT_ORDER.length]
    setFitMode(next)
    onSettingsChange({ fitMode: next })
  }, [fitMode, onSettingsChange])

  const toggleDirection = useCallback((): void => {
    const next = direction === 'ltr' ? 'rtl' : 'ltr'
    setDirection(next)
    onSettingsChange({ direction: next })
  }, [direction, onSettingsChange])

  const prepareZoom = useCallback((): void => {
    if (mode === 'scroll') {
      scrollRef.current?.prepareZoom()
    }
  }, [mode])

  const flushZoom = useCallback((): void => {
    if (zoomSaveTimerRef.current !== undefined) {
      window.clearTimeout(zoomSaveTimerRef.current)
      zoomSaveTimerRef.current = undefined
    }
    onZoomChange({
      paged: clampZoom(zoomByModeRef.current.paged),
      scroll: clampZoom(zoomByModeRef.current.scroll)
    })
  }, [onZoomChange])

  const scheduleZoomSave = useCallback((): void => {
    if (zoomSaveTimerRef.current !== undefined) {
      window.clearTimeout(zoomSaveTimerRef.current)
    }
    zoomSaveTimerRef.current = window.setTimeout(() => {
      zoomSaveTimerRef.current = undefined
      flushZoom()
    }, 300)
  }, [flushZoom])

  useEffect(() => {
    return () => {
      if (zoomSaveTimerRef.current !== undefined) {
        window.clearTimeout(zoomSaveTimerRef.current)
        zoomSaveTimerRef.current = undefined
        onZoomChange({
          paged: clampZoom(zoomByModeRef.current.paged),
          scroll: clampZoom(zoomByModeRef.current.scroll)
        })
      }
    }
  }, [onZoomChange])

  const applyZoom = useCallback(
    (next: number): void => {
      const value = clampZoom(next)
      zoomByModeRef.current[mode] = value
      setZoom(value)
      scheduleZoomSave()
    },
    [mode, scheduleZoomSave]
  )

  const zoomIn = useCallback((): void => {
    prepareZoom()
    applyZoom(zoomByModeRef.current[mode] + ZOOM_STEP)
  }, [applyZoom, mode, prepareZoom])

  const zoomOut = useCallback((): void => {
    prepareZoom()
    applyZoom(zoomByModeRef.current[mode] - ZOOM_STEP)
  }, [applyZoom, mode, prepareZoom])

  const resetZoom = useCallback((): void => {
    prepareZoom()
    applyZoom(1)
  }, [applyZoom, prepareZoom])

  const applyZoomPercent = useCallback(
    (percent: number): void => {
      prepareZoom()
      const snapped = Math.min(
        ZOOM_MAX * 100,
        Math.max(ZOOM_MIN * 100, Math.round(percent / 5) * 5)
      )
      applyZoom(snapped / 100)
    },
    [applyZoom, prepareZoom]
  )

  useEffect(() => {
    const element = rootRef.current
    if (!element) return

    const handleWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey) return
      event.preventDefault()
      event.stopPropagation()

      const now = performance.now()
      if (now - wheelZoomAtRef.current < 50) return
      wheelZoomAtRef.current = now

      const delta =
        Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
      if (Math.abs(delta) < 0.5) return

      prepareZoom()
      const current = zoomByModeRef.current[mode]
      applyZoom(delta < 0 ? current + ZOOM_STEP : current - ZOOM_STEP)
    }

    element.addEventListener('wheel', handleWheel, { passive: false, capture: true })
    return () =>
      element.removeEventListener('wheel', handleWheel, { capture: true })
  }, [applyZoom, mode, prepareZoom])

  const toggleFullscreen = useCallback(async (): Promise<void> => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen()
      } else {
        await rootRef.current?.requestFullscreen()
      }
    } catch (error) {
      console.warn('[reader] 切换全屏失败', error)
    }
  }, [])

  useEffect(() => {
    const syncFullscreen = (): void => {
      setFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener('fullscreenchange', syncFullscreen)
    syncFullscreen()
    return () => document.removeEventListener('fullscreenchange', syncFullscreen)
  }, [])

  const close = useCallback((): void => {
    flushZoom()
    const progress: ReadingProgress = { ...buildProgress(), updatedAt: Date.now() }
    progressRef.current = progress
    void api.saveProgress(detail.summary.folderPath, progress).catch(() => undefined)
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined)
    }
    onClose(progress)
  }, [buildProgress, detail.summary.folderPath, flushZoom, onClose])

  const goNextComic = useCallback((): void => {
    if (!hasNext || nextLoading) return
    flushZoom()
    const progress: ReadingProgress = { ...buildProgress(), updatedAt: Date.now() }
    progressRef.current = progress
    void api.saveProgress(detail.summary.folderPath, progress).catch(() => undefined)
    onNext(progress)
  }, [buildProgress, detail.summary.folderPath, flushZoom, hasNext, nextLoading, onNext])

  const goPreviousComic = useCallback((): void => {
    if (!hasPrevious || nextLoading) return
    flushZoom()
    const progress: ReadingProgress = { ...buildProgress(), updatedAt: Date.now() }
    progressRef.current = progress
    void api.saveProgress(detail.summary.folderPath, progress).catch(() => undefined)
    onPrevious(progress)
  }, [buildProgress, detail.summary.folderPath, flushZoom, hasPrevious, nextLoading, onPrevious])

  useEffect(() => {
    const handleKeyUp = (event: KeyboardEvent): void => {
      if (
        event.key === 'ArrowLeft' ||
        event.key === 'ArrowRight' ||
        event.key === 'ArrowUp' ||
        event.key === 'ArrowDown' ||
        event.key === ' '
      ) {
        scrollRef.current?.stopKeyboardScroll()
      }
    }
    const handleBlur = (): void => {
      scrollRef.current?.stopKeyboardScroll()
    }

    window.addEventListener('keyup', handleKeyUp)
    window.addEventListener('blur', handleBlur)
    return () => {
      window.removeEventListener('keyup', handleKeyUp)
      window.removeEventListener('blur', handleBlur)
    }
  }, [])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      const isFormField = Boolean(
        target?.closest('input, textarea, select, [contenteditable="true"]')
      )
      if (isFormField) return
      if (event.ctrlKey || event.metaKey || event.altKey) return

      switch (event.key) {
        case 'Escape':
          event.preventDefault()
          if (document.fullscreenElement) {
            void document.exitFullscreen().catch(() => undefined)
          } else {
            close()
          }
          break
        case 'ArrowLeft':
          event.preventDefault()
          if (mode === 'paged') {
            navigate(direction === 'ltr' ? -1 : 1)
          } else {
            scrollRef.current?.startKeyboardScroll(
              -1,
              keyboardScrollStep,
              keyboardScrollSpeed
            )
          }
          break
        case 'ArrowRight':
          event.preventDefault()
          if (mode === 'paged') {
            navigate(direction === 'ltr' ? 1 : -1)
          } else {
            scrollRef.current?.startKeyboardScroll(
              1,
              keyboardScrollStep,
              keyboardScrollSpeed
            )
          }
          break
        case 'ArrowUp':
          event.preventDefault()
          if (mode === 'paged') navigate(-1)
          else scrollRef.current?.startKeyboardScroll(
            -1,
            keyboardScrollStep,
            keyboardScrollSpeed
          )
          break
        case 'ArrowDown':
          event.preventDefault()
          if (mode === 'paged') navigate(1)
          else scrollRef.current?.startKeyboardScroll(
            1,
            keyboardScrollStep,
            keyboardScrollSpeed
          )
          break
        case ' ':
          event.preventDefault()
          if (mode === 'paged') navigate(1)
          else scrollRef.current?.startKeyboardScroll(
            event.shiftKey ? -1 : 1,
            keyboardScrollStep,
            keyboardScrollSpeed
          )
          break
        case 'PageDown':
          event.preventDefault()
          if (mode === 'paged') navigate(1)
          else scrollRef.current?.scrollByViewport(1)
          break
        case 'PageUp':
          event.preventDefault()
          if (mode === 'paged') navigate(-1)
          else scrollRef.current?.scrollByViewport(-1)
          break
        case 'Home':
          event.preventDefault()
          if (mode === 'paged') seek(0)
          else scrollRef.current?.scrollToEdge('top')
          break
        case 'End':
          event.preventDefault()
          if (mode === 'paged') seek(total - 1)
          else scrollRef.current?.scrollToEdge('bottom')
          break
        case 'f':
        case 'F':
          void toggleFullscreen()
          break
        case 'h':
        case 'H':
          toggleUi()
          break
        case 'm':
        case 'M':
          changeMode(mode === 'paged' ? 'scroll' : 'paged')
          break
        case 'd':
        case 'D':
          toggleDirection()
          break
        case '+':
        case '=':
          event.preventDefault()
          zoomIn()
          break
        case '-':
          event.preventDefault()
          zoomOut()
          break
        case '0':
          event.preventDefault()
          resetZoom()
          break
        default:
          break
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    changeMode,
    close,
    direction,
    keyboardScrollSpeed,
    keyboardScrollStep,
    mode,
    navigate,
    resetZoom,
    seek,
    toggleDirection,
    toggleFullscreen,
    toggleUi,
    total,
    zoomIn,
    zoomOut
  ])

  usePagePreloader({
    pages: detail.pages,
    current: page,
    mode,
    settings,
    totalBytes: detail.summary.totalBytes
  })

  const handleMouseMove = (event: React.MouseEvent<HTMLDivElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect()
    const y = event.clientY - rect.top
    const overTop = y <= CHROME_HOVER_TOP
    const overBottom = y >= rect.height - CHROME_HOVER_BOTTOM
    const inChrome = overTop || overBottom
    const wasInChrome = pointerInChromeRef.current
    pointerInChromeRef.current = inChrome

    if (!inChrome) {
      if (wasInChrome && uiVisible) scheduleHide()
      return
    }

    clearHideTimer()
    if (!uiVisible) setUiVisible(true)
  }

  const pauseHide = (): void => {
    pointerInChromeRef.current = true
    clearHideTimer()
  }

  const resumeHide = (): void => {
    pointerInChromeRef.current = false
    if (uiVisible) scheduleHide()
  }

  return (
    <div
      ref={rootRef}
      className={`reader ${uiVisible ? '' : 'ui-hidden'} ${fullscreen ? 'is-fullscreen' : ''}`}
      style={
        {
          '--reader-chrome-alpha': `${0.72 * (settings.chromeGradientOpacity ?? 1)}`
        } as React.CSSProperties
      }
      onMouseMove={handleMouseMove}
    >
      {mode === 'paged' ? (
        <PagedReader
          pages={detail.pages}
          page={page}
          direction={direction}
          fitMode={fitMode}
          pagedLayout={settings.pagedLayout}
          zoom={zoom}
          onNavigate={navigate}
          onSeekPage={seek}
          onToggleUi={toggleUi}
        />
      ) : (
        <ScrollReader
          ref={scrollRef}
          pages={detail.pages}
          initialPage={scrollStart.page}
          initialPageRatio={scrollStart.pageRatio}
          currentPage={page}
          jumpPage={jumpPage}
          jumpToken={jumpToken}
          zoom={zoom}
          onVisiblePage={handleVisiblePage}
          onToggleUi={toggleUi}
        />
      )}

      <header
        className={`reader-top reader-chrome ${uiVisible ? '' : 'is-hidden'}`}
        onMouseEnter={pauseHide}
        onMouseLeave={resumeHide}
      >
        <button
          className="reader-icon-button"
          onClick={close}
          title="返回书架（Esc）"
          aria-label="返回书架"
          type="button"
        >
          <Icon name="back" size={18} />
        </button>

        <div className="reader-title-block">
          <h2 title={detail.summary.title}>{detail.summary.title}</h2>
          <span>
            {page + 1} / {total}
          </span>
        </div>

        <div className="reader-actions">
          <div className="reader-segmented" role="group" aria-label="阅读模式">
            <button
              className={mode === 'paged' ? 'active' : ''}
              onClick={() => changeMode('paged')}
              title="左右翻页（M）"
              aria-label="左右翻页"
              type="button"
            >
              <Icon name="paged" size={15} />
            </button>
            <button
              className={mode === 'scroll' ? 'active' : ''}
              onClick={() => changeMode('scroll')}
              title="上下滚动（M）"
              aria-label="上下滚动"
              type="button"
            >
              <Icon name="scroll" size={15} />
            </button>
          </div>

          {mode === 'paged' && (
            <>
              <button
                className="reader-pill"
                onClick={toggleDirection}
                title={`阅读方向：${direction === 'ltr' ? '从左到右' : '从右到左'}（D）`}
                aria-label="切换阅读方向"
                type="button"
              >
                <Icon name={direction === 'ltr' ? 'ltr' : 'rtl'} size={15} />
              </button>

              <button
                className="reader-pill"
                onClick={cycleFit}
                title={`页面适应：${FIT_LABELS[fitMode]}`}
                aria-label="切换页面适应"
                type="button"
              >
                <Icon name="fit" size={15} />
              </button>
            </>
          )}

          <button
            className="reader-icon-button"
            onClick={() => void toggleFullscreen()}
            title={fullscreen ? '退出全屏（F）' : '全屏（F）'}
            aria-label={fullscreen ? '退出全屏' : '全屏'}
            type="button"
          >
            <Icon name={fullscreen ? 'shrink' : 'expand'} size={16} />
          </button>
        </div>

        <button
          className="reader-icon-button reader-next-button"
          onClick={goNextComic}
          disabled={!hasNext || nextLoading}
          title={hasNext ? '下一本漫画' : '已经是最后一本'}
          aria-label="下一本漫画"
          type="button"
        >
          <Icon name="chevronRight" size={18} />
        </button>
      </header>

      <footer
        className={`reader-bottom reader-chrome ${uiVisible ? '' : 'is-hidden'}`}
        onMouseEnter={pauseHide}
        onMouseLeave={resumeHide}
      >
        <div className="reader-bottom-left">
          <button
            className="reader-icon-button reader-nav-arrow"
            onClick={goPreviousComic}
            disabled={!hasPrevious || nextLoading}
            title={hasPrevious ? '上一本漫画' : '已经是第一本'}
            aria-label="上一本漫画"
            type="button"
          >
            <Icon name="chevronLeft" size={18} />
          </button>
          <span className="page-indicator">
            {page + 1} / {total}
          </span>
        </div>
        <div className="reader-bottom-right">
          <div className="reader-zoom">
            <ZoomControl
              percent={Math.round(zoom * 100)}
              onChange={applyZoomPercent}
              onZoomOut={zoomOut}
              onZoomIn={zoomIn}
              canZoomOut={zoom > ZOOM_MIN}
              canZoomIn={zoom < ZOOM_MAX}
            />
          </div>
          <button
            className="reader-icon-button reader-nav-arrow"
            onClick={goNextComic}
            disabled={!hasNext || nextLoading}
            title={hasNext ? '下一本漫画' : '已经是最后一本'}
            aria-label="下一本漫画"
            type="button"
          >
            <Icon name="chevronRight" size={18} />
          </button>
        </div>
      </footer>
    </div>
  )
}

function ZoomControl({
  percent,
  onChange,
  onZoomOut,
  onZoomIn,
  canZoomOut,
  canZoomIn
}: {
  percent: number
  onChange: (percent: number) => void
  onZoomOut: () => void
  onZoomIn: () => void
  canZoomOut: boolean
  canZoomIn: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(String(percent))
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!editing) return
    const input = inputRef.current
    input?.focus()
    input?.select()
  }, [editing])

  const beginEditing = (): void => {
    setDraft(String(percent))
    setEditing(true)
  }

  const commit = (): void => {
    const parsed = Number(draft)
    if (Number.isFinite(parsed) && draft.trim()) {
      onChange(parsed)
    }
    setEditing(false)
  }

  return (
    <div className="zoom-control">
      {editing ? (
        <span className="zoom-input-wrap">
          <input
            ref={inputRef}
            className="zoom-input"
            type="number"
            min={25}
            max={200}
            step={5}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                event.stopPropagation()
                commit()
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                setEditing(false)
              }
            }}
            aria-label="输入缩放百分比"
          />
          <span>%</span>
        </span>
      ) : (
        <button
          className="zoom-value"
          onClick={beginEditing}
          title="点击输入缩放比例"
          type="button"
        >
          {percent}%
        </button>
      )}

      <div className="zoom-slider-row">
        <button
          className="zoom-step"
          onClick={onZoomOut}
          disabled={!canZoomOut}
          title="缩小（-）"
          aria-label="缩小"
          type="button"
        >
          <Icon name="zoomOut" size={14} />
        </button>

        <input
          className="zoom-slider"
          type="range"
          min={-100}
          max={100}
          step={1}
          value={Math.round(percentToSlider(percent))}
          onChange={(event) => onChange(sliderToPercent(Number(event.target.value)))}
          aria-label="缩放比例"
          aria-valuetext={`${percent}%`}
          title="拖动调整缩放，100% 居中"
        />

        <button
          className="zoom-step"
          onClick={onZoomIn}
          disabled={!canZoomIn}
          title="放大（+）"
          aria-label="放大"
          type="button"
        >
          <Icon name="zoomIn" size={14} />
        </button>
      </div>
    </div>
  )
}
