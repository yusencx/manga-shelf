import { useState } from 'react'
import type { ComicSummary, ReadingProgress } from '@shared/types'
import { useDisplayImage } from '../hooks/useDisplayImage'
import { useNearViewport } from '../hooks/useNearViewport'
import { COVER_IMAGE_WIDTH } from '../utils/display-image'
import { progressPercent } from '../utils/format'
import { Icon } from './Icon'

interface ComicCardProps {
  comic: ComicSummary
  progress?: ReadingProgress
  opening: boolean
  onOpen: (comic: ComicSummary) => void
  onRemove?: () => void
}

export function ComicCard({
  comic,
  progress,
  opening,
  onOpen,
  onRemove
}: ComicCardProps) {
  const [coverFailed, setCoverFailed] = useState(false)
  const [cardRef, near] = useNearViewport<HTMLDivElement>()
  const cover = useDisplayImage(
    { path: comic.coverPath, version: comic.updatedAt },
    COVER_IMAGE_WIDTH,
    near
  )
  const percent = progress ? progressPercent(progress.page, comic.pageCount) : 0

  return (
    <div className="comic-card" ref={cardRef}>
      <button
        className="comic-card-button"
        onClick={() => onOpen(comic)}
        title={comic.folderPath}
        aria-busy={opening}
        type="button"
      >
        <div className="comic-cover">
          {coverFailed || !cover ? (
            <div className="cover-placeholder">
              <Icon name="book" size={20} />
            </div>
          ) : (
            <img
              src={cover}
              alt={`${comic.title} 封面`}
              loading="lazy"
              decoding="async"
              draggable={false}
              onError={() => setCoverFailed(true)}
            />
          )}

          {progress && (
            <div className="cover-progress" aria-hidden="true">
              <span style={{ width: `${percent}%` }} />
            </div>
          )}

          {opening && (
            <div className="cover-loading">
              <span className="spinner" />
            </div>
          )}
        </div>

        <div className="comic-meta">
          <h3>{comic.title}</h3>
          <p>
            {progress
              ? `第 ${progress.page + 1} 页 / ${comic.pageCount} 页`
              : `${comic.pageCount} 页`}
          </p>
        </div>
      </button>

      {onRemove && (
        <button
          className="comic-remove"
          onClick={(event) => {
            event.stopPropagation()
            onRemove()
          }}
          title="移除这本漫画"
          aria-label={`移除 ${comic.title}`}
          type="button"
        >
          <Icon name="close" size={12} />
        </button>
      )}
    </div>
  )
}
