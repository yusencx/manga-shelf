import { useEffect, useState } from 'react'
import type {
  FitMode,
  LibraryShelf,
  PagedLayout,
  PreloadMode,
  ReadingDirection,
  ReadingMode,
  Settings
} from '@shared/types'
import { api } from '../api'
import { errorMessage } from '../utils/format'
import { Icon } from './Icon'

interface SettingsDialogProps {
  settings: Settings
  comicCount: number
  onClose: () => void
  onApply: (patch: Partial<Settings>) => Promise<void>
  onRescan: () => Promise<void>
}

type BusyState = 'idle' | 'pick-shelf' | 'pick-single' | 'apply' | 'rescan'

interface Option<T extends string> {
  value: T
  label: string
}

function sameLibrary(a: Settings, b: Settings): boolean {
  if (a.shelves.length !== b.shelves.length) return false
  if (!a.shelves.every((shelf, index) => shelf.rootPath === b.shelves[index]?.rootPath)) {
    return false
  }
  if (a.singleComics.length !== b.singleComics.length) return false
  return a.singleComics.every((comicPath, index) => comicPath === b.singleComics[index])
}

function folderName(folderPath: string): string {
  return folderPath.split(/[\\/]/).filter(Boolean).pop() ?? folderPath
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
  disabled = false
}: {
  value: T
  options: Option<T>[]
  onChange: (value: T) => void
  disabled?: boolean
}) {
  return (
    <div className="segmented" role="group">
      {options.map((option) => (
        <button
          key={option.value}
          className={option.value === value ? 'active' : ''}
          onClick={() => onChange(option.value)}
          aria-pressed={option.value === value}
          disabled={disabled}
          type="button"
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

const MODE_OPTIONS: Option<ReadingMode>[] = [
  { value: 'paged', label: '左右翻页' },
  { value: 'scroll', label: '上下滚动' }
]

const DIRECTION_OPTIONS: Option<ReadingDirection>[] = [
  { value: 'ltr', label: '从左到右' },
  { value: 'rtl', label: '从右到左' }
]

const FIT_OPTIONS: Option<FitMode>[] = [
  { value: 'contain', label: '适应页面' },
  { value: 'width', label: '适应宽度' },
  { value: 'height', label: '适应高度' }
]

const PAGED_LAYOUT_OPTIONS: Option<PagedLayout>[] = [
  { value: 'matte', label: '黑边' },
  { value: 'adjacent', label: '相邻页' }
]

const PRELOAD_OPTIONS: Option<PreloadMode>[] = [
  { value: 'auto', label: '智能' },
  { value: 'count', label: '固定页数' },
  { value: 'all', label: '全部' }
]

function formatMemory(megabytes: number): string {
  if (megabytes >= 1024) return `${(megabytes / 1024).toFixed(1)} GB`
  return `${megabytes} MB`
}

export function SettingsDialog({
  settings,
  comicCount,
  onClose,
  onApply,
  onRescan
}: SettingsDialogProps) {
  const [draft, setDraft] = useState<Settings>(settings)
  const [busy, setBusy] = useState<BusyState>('idle')
  const [localError, setLocalError] = useState<string | null>(null)

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && busy === 'idle') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [busy, onClose])

  const update = <K extends keyof Settings>(key: K, value: Settings[K]): void => {
    setDraft((current) => ({ ...current, [key]: value }))
  }

  const pickShelf = async (): Promise<void> => {
    setBusy('pick-shelf')
    setLocalError(null)
    try {
      const root = await api.pickLibraryFolder()
      if (!root) return
      setDraft((current) => {
        if (
          current.shelves.some(
            (shelf) => shelf.rootPath.toLowerCase() === root.toLowerCase()
          )
        ) {
          return current
        }
        const shelf: LibraryShelf = {
          id: root,
          name: folderName(root),
          rootPath: root
        }
        return { ...current, shelves: [...current.shelves, shelf] }
      })
    } catch (error) {
      setLocalError(errorMessage(error))
    } finally {
      setBusy('idle')
    }
  }

  const pickSingle = async (): Promise<void> => {
    setBusy('pick-single')
    setLocalError(null)
    try {
      const roots = await api.pickLibraryFolders()
      if (roots.length === 0) return
      const result = await api.inspectComics(roots)
      const paths = result.comics.map((comic) => comic.folderPath)
      if (paths.length === 0) {
        setLocalError('所选文件夹及其子文件夹里没有支持的图片')
        return
      }
      setDraft((current) => {
        const existing = new Set(
          current.singleComics.map((item) => item.toLowerCase())
        )
        const next = [...current.singleComics]
        for (const folderPath of paths) {
          const key = folderPath.toLowerCase()
          if (existing.has(key)) continue
          existing.add(key)
          next.push(folderPath)
        }
        return next.length === current.singleComics.length
          ? current
          : { ...current, singleComics: next }
      })
    } catch (error) {
      setLocalError(errorMessage(error))
    } finally {
      setBusy('idle')
    }
  }

  const renameShelf = (id: string, name: string): void => {
    setDraft((current) => ({
      ...current,
      shelves: current.shelves.map((shelf) =>
        shelf.id === id ? { ...shelf, name } : shelf
      )
    }))
  }

  const removeShelf = (id: string): void => {
    setDraft((current) => ({
      ...current,
      shelves: current.shelves.filter((shelf) => shelf.id !== id)
    }))
  }

  const removeSingle = (comicPath: string): void => {
    setDraft((current) => ({
      ...current,
      singleComics: current.singleComics.filter((item) => item !== comicPath)
    }))
  }

  const openFolder = (folderPath: string): void => {
    void api
      .openFolder(folderPath)
      .catch((error) => setLocalError(errorMessage(error)))
  }

  const rescan = async (): Promise<void> => {
    setBusy('rescan')
    setLocalError(null)
    try {
      await onRescan()
    } catch (error) {
      setLocalError(errorMessage(error))
    } finally {
      setBusy('idle')
    }
  }

  const apply = async (): Promise<void> => {
    setBusy('apply')
    setLocalError(null)
    try {
      await onApply(draft)
      onClose()
    } catch (error) {
      setLocalError(errorMessage(error))
      setBusy('idle')
    }
  }

  const libraryChanged = !sameLibrary(draft, settings)
  const busyNow = busy !== 'idle'

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busyNow) onClose()
      }}
    >
      <div
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="settings-head">
          <h2 id="settings-title">设置</h2>
          <button
            className="icon-button"
            onClick={onClose}
            disabled={busyNow}
            aria-label="关闭设置"
            type="button"
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="settings-body">
          <section className="settings-section">
            <div className="section-title">
              <h3>漫画库</h3>
              <span>{comicCount} 本漫画</span>
            </div>

            <div className="settings-subhead">
              <span>书架</span>
              <button
                className="text-button"
                onClick={() => void pickShelf()}
                disabled={busyNow}
                type="button"
              >
                + 添加书架
              </button>
            </div>

            <div className="shelf-setting-list">
              {draft.shelves.length === 0 && (
                <div className="library-empty-line">未添加书架</div>
              )}
              {draft.shelves.map((shelf) => (
                <div className="shelf-setting-row" key={shelf.id}>
                  <Icon name="book" size={13} />
                  <input
                    className="shelf-name-input"
                    value={shelf.name}
                    onChange={(event) => renameShelf(shelf.id, event.target.value)}
                    placeholder="书架名称"
                    aria-label="书架名称"
                  />
                  <span className="folder-path" title={shelf.rootPath}>
                    {shelf.rootPath}
                  </span>
                  <button
                    className="folder-action"
                    onClick={() => openFolder(shelf.rootPath)}
                    title="打开目录"
                    type="button"
                  >
                    <Icon name="external" size={13} />
                  </button>
                  <button
                    className="folder-action"
                    onClick={() => removeShelf(shelf.id)}
                    title="移除书架"
                    type="button"
                  >
                    <Icon name="close" size={13} />
                  </button>
                </div>
              ))}
            </div>

            <div className="settings-subhead">
              <span>单本漫画</span>
              <button
                className="text-button"
                onClick={() => void pickSingle()}
                disabled={busyNow}
                type="button"
              >
                + 添加单本漫画
              </button>
            </div>

            <div className="shelf-setting-list">
              {draft.singleComics.length === 0 && (
                <div className="library-empty-line">未添加单本漫画</div>
              )}
              {draft.singleComics.map((comicPath) => (
                <div className="single-setting-row" key={comicPath}>
                  <Icon name="image" size={13} />
                  <span className="folder-path" title={comicPath}>
                    {comicPath}
                  </span>
                  <button
                    className="folder-action"
                    onClick={() => openFolder(comicPath)}
                    title="打开目录"
                    type="button"
                  >
                    <Icon name="external" size={13} />
                  </button>
                  <button
                    className="folder-action"
                    onClick={() => removeSingle(comicPath)}
                    title="移除单本漫画"
                    type="button"
                  >
                    <Icon name="close" size={13} />
                  </button>
                </div>
              ))}
            </div>

            <div className="button-row settings-actions">
              <button
                className="ghost-button"
                onClick={() => void rescan()}
                disabled={busyNow || libraryChanged}
                title={libraryChanged ? '保存后会重新扫描' : undefined}
                type="button"
              >
                <Icon name="refresh" size={14} className={busy === 'rescan' ? 'spin' : ''} />
                {busy === 'rescan' ? '扫描中' : '重新扫描'}
              </button>
            </div>

            <p className="field-hint">
              每个书架会递归扫描根文件夹下的所有层级，包含图片的文件夹视为一本漫画；单本漫画会递归扫描所选文件夹及其子文件夹，每个含图片的文件夹作为一本漫画。
            </p>
          </section>

          <section className="settings-section">
            <div className="section-title">
              <h3>阅读</h3>
            </div>

            <div className="field-row">
              <div className="field-label">阅读模式</div>
              <Segmented
                value={draft.defaultMode}
                options={MODE_OPTIONS}
                onChange={(value) => update('defaultMode', value)}
              />
            </div>

            <div className="field-row">
              <div className="field-label">翻页方向</div>
              <Segmented
                value={draft.direction}
                options={DIRECTION_OPTIONS}
                onChange={(value) => update('direction', value)}
              />
            </div>

            <div className="field-row">
              <div className="field-label">页面适应</div>
              <Segmented
                value={draft.fitMode}
                options={FIT_OPTIONS}
                onChange={(value) => update('fitMode', value)}
              />
            </div>

            <div className="field-row">
              <div className="field-label">左右翻页样式</div>
              <Segmented
                value={draft.pagedLayout}
                options={PAGED_LAYOUT_OPTIONS}
                onChange={(value) => update('pagedLayout', value)}
              />
            </div>

            <p className="field-hint">
              黑边：两侧保持黑色，翻页内容裁切在页面区域内；相邻页：两侧显示前后漫画页。
            </p>

            <div className="field-block">
              <div className="field-line">
                <span>上下渐变遮罩</span>
                <strong>
                  {Math.round((draft.chromeGradientOpacity ?? 1) * 100)}%
                </strong>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={Math.round((draft.chromeGradientOpacity ?? 1) * 100)}
                onChange={(event) =>
                  update('chromeGradientOpacity', Number(event.target.value) / 100)
                }
                aria-label="上下渐变遮罩强度"
              />
              <p className="field-hint">
                控制阅读器顶部和底部渐变遮罩的强度，0% 为完全透明，100% 为默认。
              </p>
            </div>
          </section>

          <section className="settings-section">
            <div className="section-title">
              <h3>预加载</h3>
            </div>

            <div className="field-row">
              <div className="field-label">策略</div>
              <Segmented
                value={draft.preloadMode}
                options={PRELOAD_OPTIONS}
                onChange={(value) => update('preloadMode', value)}
              />
            </div>

            {draft.preloadMode === 'auto' && (
              <div className="field-block">
                <div className="field-line">
                  <span>内存预算</span>
                  <strong>{formatMemory(draft.memoryBudgetMB)}</strong>
                </div>
                <input
                  type="range"
                  min={256}
                  max={4096}
                  step={256}
                  value={draft.memoryBudgetMB}
                  onChange={(event) => update('memoryBudgetMB', Number(event.target.value))}
                  aria-label="预加载内存预算"
                />
                <p className="field-hint">
                  按图片体积估算预加载页数。预算越大，预加载越多。
                </p>
              </div>
            )}

            {draft.preloadMode === 'count' && (
              <div className="field-block">
                <div className="field-line">
                  <span>页数</span>
                  <strong>{draft.preloadCount} 页</strong>
                </div>
                <input
                  type="range"
                  min={3}
                  max={80}
                  step={1}
                  value={draft.preloadCount}
                  onChange={(event) => update('preloadCount', Number(event.target.value))}
                  aria-label="预加载页数"
                />
                <p className="field-hint">优先加载当前页之后的内容，并保留前两页。</p>
              </div>
            )}

            {draft.preloadMode === 'all' && (
              <div className="warning-box">
                <Icon name="warning" size={18} />
                <span>整本漫画会读入内存，页数较多时可能占用数 GB。</span>
              </div>
            )}
          </section>

          {localError && <div className="form-error">{localError}</div>}
        </div>

        <div className="settings-footer">
          <button
            className="ghost-button"
            onClick={onClose}
            disabled={busy === 'apply'}
            type="button"
          >
            取消
          </button>
          <button
            className="primary-button"
            onClick={() => void apply()}
            disabled={busyNow}
            type="button"
          >
            {busy === 'apply' ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  )
}
