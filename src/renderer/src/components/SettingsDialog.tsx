import { useEffect, useState } from 'react'
import type {
  FitMode,
  PagedLayout,
  PreloadMode,
  ReadingDirection,
  ReadingMode,
  Settings
} from '@shared/types'
import { errorMessage } from '../utils/format'
import { Icon } from './Icon'

interface SettingsDialogProps {
  settings: Settings
  onClose: () => void
  onApply: (patch: Partial<Settings>) => Promise<void>
  onResetProgress: () => Promise<void>
}

type BusyState = 'idle' | 'apply'

interface Option<T extends string> {
  value: T
  label: string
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
  onClose,
  onApply,
  onResetProgress
}: SettingsDialogProps) {
  const [draft, setDraft] = useState<Settings>(settings)
  const [busy, setBusy] = useState<BusyState>('idle')
  const [localError, setLocalError] = useState<string | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const [resetting, setResetting] = useState(false)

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

  const resetProgress = async (): Promise<void> => {
    setResetting(true)
    setLocalError(null)
    try {
      await onResetProgress()
      onClose()
    } catch (error) {
      setLocalError(errorMessage(error))
      setResetting(false)
    }
  }

  const busyNow = busy !== 'idle' || resetting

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

            <div className="field-block">
              <div className="field-line">
                <span>键盘滚动步长</span>
                <strong>
                  {Math.round((draft.keyboardScrollStep ?? 0.3) * 100)}%
                </strong>
              </div>
              <input
                type="range"
                min={5}
                max={90}
                step={5}
                value={Math.round((draft.keyboardScrollStep ?? 0.3) * 100)}
                onChange={(event) =>
                  update('keyboardScrollStep', Number(event.target.value) / 100)
                }
                aria-label="键盘滚动步长"
              />
              <p className="field-hint">
                上下滚动模式下方向键和空格每次滚动的视口比例，越小越平滑。
              </p>
            </div>

            <div className="field-block">
              <div className="field-line">
                <span>键盘长按速度</span>
                <strong>
                  {Math.round((draft.keyboardScrollSpeed ?? 1) * 100)}%
                </strong>
              </div>
              <input
                type="range"
                min={20}
                max={200}
                step={10}
                value={Math.round((draft.keyboardScrollSpeed ?? 1) * 100)}
                onChange={(event) =>
                  update('keyboardScrollSpeed', Number(event.target.value) / 100)
                }
                aria-label="键盘长按速度"
              />
              <p className="field-hint">
                长按方向键或空格时的持续滚动速度，按视口高度的百分比每秒。
              </p>
            </div>
          </section>

          <section className="settings-section">
            <div className="section-title">
              <h3>书架</h3>
            </div>

            <div className="field-block">
              <div className="field-line">
                <span>每页漫画数</span>
                <strong>{draft.comicsPerPage} 本</strong>
              </div>
              <input
                type="range"
                min={6}
                max={120}
                step={1}
                value={draft.comicsPerPage}
                onChange={(event) =>
                  update('comicsPerPage', Number(event.target.value))
                }
                aria-label="每页漫画数"
              />
              <p className="field-hint">
                “全部”“书架”和“单本漫画”列表都按这个数量分页。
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

          <section className="settings-section">
            <div className="section-title">
              <h3>数据</h3>
            </div>

            <div className="field-block">
              <p className="field-hint">
                清除所有漫画的阅读进度和继续阅读入口，不会删除漫画文件。
              </p>
              {confirmReset ? (
                <div className="button-row">
                  <button
                    className="ghost-button"
                    onClick={() => setConfirmReset(false)}
                    disabled={busyNow}
                    type="button"
                  >
                    取消
                  </button>
                  <button
                    className="danger-button"
                    onClick={() => void resetProgress()}
                    disabled={busyNow}
                    type="button"
                  >
                    {resetting ? '正在重置…' : '确认重置'}
                  </button>
                </div>
              ) : (
                <button
                  className="danger-button"
                  onClick={() => setConfirmReset(true)}
                  disabled={busyNow}
                  type="button"
                >
                  重置所有阅读进度
                </button>
              )}
            </div>
          </section>

          {localError && <div className="form-error">{localError}</div>}
        </div>

        <div className="settings-footer">
          <button
            className="ghost-button"
            onClick={onClose}
            disabled={busyNow}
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
