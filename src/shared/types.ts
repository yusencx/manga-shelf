export const IMAGE_EXTENSIONS = [
  '.jpg',
  '.jpeg',
  '.jfif',
  '.png',
  '.webp',
  '.gif',
  '.avif',
  '.bmp'
] as const

export interface ComicSummary {
  id: string
  folderPath: string
  title: string
  coverPath: string
  pageCount: number
  updatedAt: number
  totalBytes: number
}

export interface ComicPage {
  path: string
  name: string
  size: number
  modifiedAt: number
}

export interface ComicDetail {
  summary: ComicSummary
  pages: ComicPage[]
}

export interface LibraryShelf {
  id: string
  name: string
  rootPath: string
}

export interface ShelfScan {
  shelf: LibraryShelf
  comics: ComicSummary[]
  unavailable: boolean
}

export interface ScanResult {
  shelves: ShelfScan[]
  singles: ComicSummary[]
  unavailableSingles: string[]
  scannedAt: number
  skippedFolders: number
  failedFolders: number
}

export interface InspectComicsFailure {
  folderPath: string
  reason: string
}

export interface InspectComicsResult {
  comics: ComicSummary[]
  invalid: InspectComicsFailure[]
}

export type ReadingMode = 'paged' | 'scroll'
export type ReadingDirection = 'ltr' | 'rtl'
export type FitMode = 'contain' | 'width' | 'height'
export type PreloadMode = 'auto' | 'count' | 'all'
export type PagedLayout = 'matte' | 'adjacent'

export interface Settings {
  shelves: LibraryShelf[]
  singleComics: string[]
  defaultMode: ReadingMode
  direction: ReadingDirection
  fitMode: FitMode
  pagedLayout: PagedLayout
  preloadMode: PreloadMode
  preloadCount: number
  memoryBudgetMB: number
  chromeGradientOpacity: number
  keyboardScrollStep: number
  keyboardScrollSpeed: number
  pagedZoom: number
  scrollZoom: number
  comicsPerPage: number
}

export interface ReadingProgress {
  page: number
  total: number
  ratio: number
  /** 滚动模式下当前页内的相对位置，0 为页首，1 为页尾。旧进度没有该字段时按 0 处理。 */
  pageRatio?: number
  updatedAt: number
}

export type ProgressMap = Record<string, ReadingProgress>

export interface ElectronAPI {
  pickShelfFolders: () => Promise<string[]>
  pickLibraryFolders: () => Promise<string[]>
  expandShelfRoots: (folderPaths: string[]) => Promise<{
    shelves: string[]
    singles: string[]
  }>
  scanLibrary: (force?: boolean) => Promise<ScanResult>
  getCachedScan: () => Promise<ScanResult | null>
  inspectComic: (folderPath: string) => Promise<ComicSummary>
  inspectComics: (folderPaths: string[]) => Promise<InspectComicsResult>
  getPathForFile: (file: unknown) => string
  getComic: (folderPath: string) => Promise<ComicDetail>
  getSettings: () => Promise<Settings>
  updateSettings: (patch: Partial<Settings>) => Promise<Settings>
  getProgress: () => Promise<ProgressMap>
  saveProgress: (folderPath: string, progress: ReadingProgress) => Promise<void>
  resetProgress: () => Promise<void>
  openFolder: (folderPath: string) => Promise<void>
  revealInFolder: (filePath: string) => Promise<void>
}
