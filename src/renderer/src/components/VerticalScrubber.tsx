import { useEffect, useRef, useState } from 'react'

interface VerticalScrubberProps {
  /** 0–1，当前页或滚动位置。 */
  value: number
  /** 0–1，滑块占轨道的比例。 */
  thumbRatio: number
  /** 点击/拖动时回调 0–1 的目标位置。 */
  onSeek: (value: number) => void
  label: string
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function thumbSize(trackHeight: number, ratio: number): number {
  return Math.max(1, Math.min(trackHeight || 48, Math.max(48, trackHeight * clamp01(ratio))))
}

/** Chrome 风格的垂直快速翻页条，左右翻页和上下滚动共用。 */
export function VerticalScrubber({
  value,
  thumbRatio,
  onSeek,
  label
}: VerticalScrubberProps): React.JSX.Element {
  const trackRef = useRef<HTMLDivElement>(null)
  const [trackHeight, setTrackHeight] = useState(0)
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{
    pointerId: number
    startY: number
    startValue: number
  } | null>(null)

  useEffect(() => {
    const track = trackRef.current
    if (!track) return

    const update = (): void => setTrackHeight(track.clientHeight)
    update()

    const observer = new ResizeObserver(update)
    observer.observe(track)
    return () => observer.disconnect()
  }, [])

  const height = thumbSize(trackHeight, thumbRatio)
  const travel = Math.max(1, trackHeight - height)
  const top = clamp01(value) * travel

  const ratioFromPointer = (clientY: number, track: HTMLDivElement): number => {
    const rect = track.getBoundingClientRect()
    const thumb = thumbSize(rect.height, thumbRatio)
    const maxTop = Math.max(1, rect.height - thumb)
    return clamp01((clientY - rect.top - thumb / 2) / maxTop)
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    const track = trackRef.current
    if (!track) return

    event.preventDefault()
    const rect = track.getBoundingClientRect()
    const thumb = thumbSize(rect.height, thumbRatio)
    const maxTop = Math.max(1, rect.height - thumb)
    const thumbTop = clamp01(value) * maxTop
    const localY = event.clientY - rect.top
    const onThumb = localY >= thumbTop && localY <= thumbTop + thumb
    const next = onThumb ? clamp01(value) : ratioFromPointer(event.clientY, track)

    if (!onThumb) onSeek(next)

    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startValue: next
    }
    track.setPointerCapture(event.pointerId)
    setDragging(true)
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    const track = trackRef.current
    if (!drag || !track) return

    const rect = track.getBoundingClientRect()
    const thumb = thumbSize(rect.height, thumbRatio)
    const maxTop = Math.max(1, rect.height - thumb)
    const delta = (event.clientY - drag.startY) / maxTop
    onSeek(clamp01(drag.startValue + delta))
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
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamp01(value) * 100)}
    >
      <div className="scroll-scrubber-rail" />
      <div
        className="scroll-scrubber-thumb"
        style={{ height: `${height}px`, transform: `translate(-50%, ${top}px)` }}
      />
    </div>
  )
}
